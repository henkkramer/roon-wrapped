import pg from "pg";
import { relinkArchived } from "./edition-links.mjs";
import { adminSchema, readCorrections, applyCorrections } from "./admin.mjs";
import { catalogFor } from "./catalog.mjs";
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
});
export async function schema() {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(28476211)");
    await c.query(`
 CREATE TABLE IF NOT EXISTS plays(id text PRIMARY KEY, body jsonb NOT NULL);
 CREATE TABLE IF NOT EXISTS play_archive(
   id text PRIMARY KEY, body jsonb NOT NULL,
   archived_at timestamptz NOT NULL DEFAULT now(),
   CHECK (body->>'id'=id)
 );
 CREATE INDEX IF NOT EXISTS play_archive_scope ON play_archive ((body->>'sourceScope'));
 ${adminSchema}
 CREATE TABLE IF NOT EXISTS segments(id text PRIMARY KEY, body jsonb NOT NULL);
 CREATE TABLE IF NOT EXISTS metadata(key text PRIMARY KEY, body jsonb NOT NULL);
 CREATE TABLE IF NOT EXISTS household(
   kind text NOT NULL CHECK(kind IN ('ballot','challenge','scrapbook')),
   scope text NOT NULL, version integer NOT NULL DEFAULT 1 CHECK(version>0),
   body jsonb NOT NULL, PRIMARY KEY(kind,scope)
 );
 CREATE TABLE IF NOT EXISTS import_stage(scope text NOT NULL,id text NOT NULL,body jsonb NOT NULL,PRIMARY KEY(scope,id));
 CREATE TABLE IF NOT EXISTS album_info(key text PRIMARY KEY,genres jsonb NOT NULL,checked timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS album_tracklists(
   key text PRIMARY KEY, tracks jsonb, expected integer,
   status text NOT NULL CHECK (status IN ('verified','incomplete','unavailable')),
   source text NOT NULL, checked timestamptz NOT NULL DEFAULT now(), verified timestamptz,
   CHECK (status <> 'verified' OR verified IS NOT NULL),
   CHECK ((verified IS NULL AND tracks IS NULL AND expected IS NULL) OR
          (verified IS NOT NULL AND tracks IS NOT NULL AND expected IS NOT NULL AND
           expected > 0 AND jsonb_typeof(tracks)='array' AND jsonb_array_length(tracks)=expected))
 );
 CREATE TABLE IF NOT EXISTS art_misses(key text PRIMARY KEY,checked timestamptz NOT NULL DEFAULT now());
 ALTER TABLE album_tracklists ADD COLUMN IF NOT EXISTS details jsonb;
 CREATE TABLE IF NOT EXISTS art(key text PRIMARY KEY, bytes bytea NOT NULL, mime text NOT NULL);
 `);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function saveBatch(table, rows) {
  if (!["plays", "segments"].includes(table)) throw Error("Unknown table");
  if (!rows.length) return;
  await pool.query(
    "INSERT INTO " +
      table +
      "(id,body) SELECT x->>'id',x FROM jsonb_array_elements($1::jsonb) x ON CONFLICT(id) DO UPDATE SET body=excluded.body",
    [JSON.stringify(rows)],
  );
}
export const putMeta = (k, v) =>
  pool.query(
    "INSERT INTO metadata VALUES($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
    [k, JSON.stringify(v)],
  );
export async function getMeta(k) {
  return (await pool.query("SELECT body FROM metadata WHERE key=$1", [k]))
    .rows[0]?.body;
}
export async function dataset() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const p = await client.query(
      `SELECT p.body,p.archived,a.genres,a.checked FROM (
          SELECT body,false AS archived FROM plays
          UNION ALL SELECT body,true FROM play_archive
        ) p LEFT JOIN album_info a ON a.key=p.body->>'albumId'
        WHERE p.body->>'source'=COALESCE((SELECT body #>> '{}' FROM metadata WHERE key='historyProvider'),'Loom')`,
    );
    const corrections = await readCorrections(client);
    const s = await client.query("SELECT body FROM segments");
    const editions = await client.query(
      "SELECT key,tracks,expected,verified,source,details FROM album_tracklists WHERE (verified IS NOT NULL AND jsonb_array_length(tracks)=expected) OR details IS NOT NULL",
    );
    const art = await client.query("SELECT key FROM art");
    const metadata = await client.query(
      "SELECT key,body FROM metadata WHERE key IN ('official','coverage','loom','libraryIndex','historyProvider','syncState')",
    );
    const {
      official: state,
      coverage: cov,
      syncState,
      loom,
      libraryIndex,
      historyProvider = "Loom",
    } = Object.fromEntries(metadata.rows.map((r) => [r.key, r.body]));
    await client.query("COMMIT");
    const segments = s.rows
      .map((r) => ({ ...r.body, ms: Date.parse(r.body.at) }))
      .sort((a, b) => a.ms - b.ms);
    const names = new Map();
    for (const { body, archived } of p.rows)
      if (!archived && body.sourceScope)
        names.set(body.sourceScope, body.profile);
    const raw = p.rows.map(({ body, genres, archived }) => ({
      ...body,
      ...(genres?.length ? { genres, genre: genres[0] } : {}),
      ...(archived
        ? {
            archived: true,
            profile: names.get(body.sourceScope) || body.profile,
          }
        : {}),
    }));
    // Browse history lacks comparable Loom edition keys. Never classify the
    // whole library as untouched just because a provider changed.
    const compatible = historyProvider === "Loom";
    // Distinguish an album that has never been requested (NULL from the
    // left join) from one already checked but still without tags ([]).
    const genreChecks = new Map();
    if (compatible) {
      for (const { body, genres } of p.rows) {
        if (/^[^/]+\/[1-9]\d*$/.test(body.albumId))
          genreChecks.set(body.albumId, genres?.length ?? null);
      }
    }
    const owned = new Set(compatible ? libraryIndex?.albums || [] : []);
    // An explicit choice takes priority if better match evidence arrives later.
    const manual = new Set(
      corrections.changes.flatMap((c) =>
        c.kind === "albums" ? [c.target, ...c.sources] : [],
      ),
    );
    const linked = relinkArchived(raw, editions.rows, owned, manual);
    const history = applyCorrections(linked, corrections, editions.rows);
    const relevant = new Set([...owned, ...history.map((r) => r.albumId)]);
    // A grouped edition must not reappear as an unplayed record in Rediscover.
    for (const change of corrections.changes)
      if (change.kind === "albums") {
        for (const source of change.sources) relevant.delete(source);
      }
    const known = editions.rows.filter((e) => relevant.has(e.key));
    // Transport segments provide continuity evidence without adding plays.
    return {
      rows: history,
      correctionVersion: corrections.version,
      genreChecks,
      lastSyncedAt: syncState?.lastSyncedAt || null,
      tagCheckedAt:
        p.rows.reduce(
          (latest, r) => Math.max(latest, Number(r.checked) || 0),
          0,
        ) || null,
      artKeys: new Set(art.rows.map((r) => r.key)),
      catalog: catalogFor(known, owned),
      libraryNotice: !compatible
        ? "This history provider has no compatible library edition IDs."
        : !owned.size
          ? "Waiting for the album library index."
          : !history.length ||
              !loom ||
              /history pending:|History sync:/i.test(loom)
            ? "Waiting for the household history import to finish."
            : null,
      tracklists: new Map(
        known
          .filter((e) => e.verified && e.tracks?.length === e.expected)
          .map(({ key, details, ...edition }) => [key, edition]),
      ),
      segments,
      status: [state || "Waiting for the read-only collector.", loom]
        .filter(Boolean)
        .join(" · "),
      mode: "live",
      coverage: cov || [],
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
