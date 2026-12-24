import { notificationSchema } from "./notifications.mjs";
import pg from "pg";
import { adminSchema, readCorrections } from "./admin.mjs";
import { projectLibrary } from "./corrections.mjs";
import { artworkSchema, readArtwork } from "./artwork.mjs";
import { knownGenre } from "./genre-review.mjs";
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
  // Reuse a connection across the 20s liveness writes instead of opening
  // a fresh PostgreSQL session for every quiet checkpoint.
  idleTimeoutMillis: 45000,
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
 CREATE TABLE IF NOT EXISTS view_snapshots(
   slot integer PRIMARY KEY CHECK(slot BETWEEN 1 AND 12),
   id uuid NOT NULL UNIQUE, saved timestamptz NOT NULL DEFAULT now(),
   info jsonb NOT NULL, body bytea NOT NULL
 );
 CREATE TABLE IF NOT EXISTS household(
   kind text NOT NULL CHECK(kind IN ('ballot','challenge','scrapbook')),
   scope text NOT NULL, version integer NOT NULL DEFAULT 1 CHECK(version>0),
   body jsonb NOT NULL, PRIMARY KEY(kind,scope)
 );
 CREATE TABLE IF NOT EXISTS import_stage(scope text NOT NULL,id text NOT NULL,body jsonb NOT NULL,PRIMARY KEY(scope,id));
 CREATE TABLE IF NOT EXISTS album_info(key text PRIMARY KEY,genres jsonb NOT NULL,checked timestamptz NOT NULL DEFAULT now());
 ALTER TABLE album_info ADD COLUMN IF NOT EXISTS genre_status text;
 ALTER TABLE album_info ADD COLUMN IF NOT EXISTS genre_scan_id uuid;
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
 ALTER TABLE album_tracklists ADD COLUMN IF NOT EXISTS track_scan_id uuid;
 ALTER TABLE album_tracklists ADD COLUMN IF NOT EXISTS track_group text;
 CREATE TABLE IF NOT EXISTS art(key text PRIMARY KEY, bytes bytea NOT NULL, mime text NOT NULL);
 ${artworkSchema}
 ${notificationSchema}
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
export async function dataset({ forGenreScan = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const p = await client.query(
      `SELECT p.body,p.archived FROM (
          SELECT body,false AS archived FROM plays
          UNION ALL SELECT body,true FROM play_archive
        ) p
        WHERE p.body->>'source'=COALESCE((SELECT body #>> '{}' FROM metadata WHERE key='historyProvider'),'Loom')`,
    );
    const info = new Map(
      (
        await client.query(
          "SELECT key, genres, genre_status, checked, genre_scan_id FROM album_info",
        )
      ).rows.map((r) => [r.key, { ...r, genres: r.genres.filter(knownGenre) }]),
    );
    const corrections = await readCorrections(client);
    const s = await client.query("SELECT body FROM segments");
    const editions = await client.query(
      "SELECT key,tracks,expected,verified,source,details FROM album_tracklists WHERE (verified IS NOT NULL AND jsonb_array_length(tracks)=expected) OR details IS NOT NULL",
    );
    const art = await client.query("SELECT key FROM art");
    const artwork = await readArtwork(client);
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
    const compatible = historyProvider === "Loom";
    const raw = p.rows.map(({ body, archived }) => {
      const genres = compatible && info.get(body.albumId)?.genres;
      return {
        ...body,
        ...(genres?.length ? { genres, genre: genres[0] } : {}),
        ...(archived
          ? {
              archived: true,
              profile: names.get(body.sourceScope) || body.profile,
            }
          : {}),
      };
    });
    const owned = new Set(compatible ? libraryIndex?.albums || [] : []);
    const projected = projectLibrary(
      {
        rows: raw,
        editions: editions.rows,
        owned,
        info: compatible ? info : undefined,
        ...artwork,
        artKeys: new Set(art.rows.map((r) => r.key)),
        mode: "live",
      },
      corrections.changes,
    );
    const history = projected.rows;
    const genreChecks = new Map(),
      genreStatus = new Map();
    let tagCheckedAt = 0;
    if (compatible) {
      for (const row of history) {
        const id = row.albumId;
        if (!/^[^/]+\/[1-9]\d*$/.test(id) || genreChecks.has(id)) continue;
        const check = info.get(id);
        genreChecks.set(id, check?.genres?.length ?? null);
        if (check) {
          genreStatus.set(id, check.genre_status ?? "legacy");
          tagCheckedAt = Math.max(tagCheckedAt, Number(check.checked));
        }
      }
    }
    // Transport segments provide continuity evidence without adding plays.
    return {
      ...projected,
      ...(forGenreScan && { genreAttempts: info }),
      correctionVersion: corrections.version,
      genreChecks,
      genreStatus,
      lastSyncedAt: syncState?.lastSyncedAt || null,
      tagCheckedAt: tagCheckedAt || null,
      libraryNotice: !compatible
        ? "This history provider has no compatible library edition IDs."
        : !owned.size
          ? "Waiting for the album library index."
          : !history.length ||
              !loom ||
              /history pending:|History sync:/i.test(loom)
            ? "Waiting for the household history import to finish."
            : null,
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
