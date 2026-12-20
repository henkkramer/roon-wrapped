import { catalogDetail } from "./catalog.mjs";
import { readCorrections } from "../server/admin.mjs";
import { groupPlan } from "../server/grouping.mjs";
// Loom exposes the album edition's track keys, not the history row's play IDs
// or the internal track OIDs. Never infer the missing end of a record from plays.
const validKey = (key) => typeof key === "string" && /^[1-9]\d*$/.test(key);
const position = (n) => Number.isSafeInteger(n) && n > 0;

function hasRows(key, album) {
  return (
    validKey(key) &&
    album?.key === key &&
    album.status === "Loaded" &&
    !album._incomplete &&
    position(album.discs) &&
    Array.isArray(album.tracks) &&
    album.tracks.length > 0 &&
    album.tracks.length <= 5000
  );
}

function listedTrack(core, album, t) {
  // A single-disc album normally has disc:null. Never guess on a box set.
  const disc = t?.disc == null && album.discs === 1 ? 1 : t?.disc;
  if (
    !position(disc) ||
    disc > album.discs ||
    !position(t?.number) ||
    t._incomplete ||
    !validKey(t.key) ||
    t.albumKey !== album.key ||
    typeof t.title !== "string" ||
    !t.title.trim()
  )
    return null;
  return {
    trackId: core + "/" + t.key,
    disc,
    number: t.number,
    title: t.title.trim(),
  };
}
const byPosition = (a, b) => a.disc - b.disc || a.number - b.number;

export function orderedTracks(core, key, album) {
  if (!hasRows(key, album) || album.missingTracks !== false) return null;

  const tracks = [],
    seen = new Set();
  let seconds = 0;
  for (const t of album.tracks) {
    const track = listedTrack(core, album, t);
    if (!track || seen.has(t.key)) return null;
    seen.add(t.key);
    tracks.push(track);
    seconds += Number.isFinite(t.length) && t.length > 0 ? t.length : NaN;
  }
  // The installed reader returns missingTracks, discs and lengthSeconds. Its
  // per-track lengths are rounded to seconds. Check against the independent
  // album duration when no exact track count is provided.
  if (album.trackCount != null) {
    if (album.trackCount !== tracks.length) return null;
  } else if (
    !Number.isFinite(seconds) ||
    !Number.isFinite(album.lengthSeconds) ||
    album.lengthSeconds <= 0 ||
    Math.abs(seconds - album.lengthSeconds) > tracks.length
  )
    return null;

  tracks.sort(byPosition);
  let disc = 1,
    number = 0;
  for (const track of tracks) {
    if (track.disc !== disc) {
      if (!number || track.disc !== disc + 1) return null;
      disc++;
      number = 0;
    }
    if (track.number !== ++number) return null;
  }
  return disc === album.discs ? tracks : null;
}

// An incomplete edition can still offer choices for manual matching. Never
// promote these to a verified tracklist, or pick a side in a duplicate pair.
function partialTracks(core, key, album) {
  if (!hasRows(key, album)) return [];
  const choices = [],
    ids = new Map(),
    slots = new Map();
  const slot = (t) => t.disc + "/" + t.number;
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  for (const t of album.tracks) {
    const track = listedTrack(core, album, t);
    if (!track) continue;
    ids.set(track.trackId, (ids.get(track.trackId) ?? 0) + 1);
    slots.set(slot(track), (slots.get(slot(track)) ?? 0) + 1);
    const artist =
      text(t.artist) ||
      (t.mainPerformers?.length === 1 ? text(t.mainPerformers[0]?.name) : "");
    if (artist) track.artist = artist;
    if (typeof t.isLive === "boolean") track.isLive = t.isLive;
    choices.push(track);
  }
  return choices
    .filter((t) => ids.get(t.trackId) === 1 && slots.get(slot(t)) === 1)
    .sort(byPosition);
}

// A visible album view can pick up overdue metadata in a small batch.
// The separate nightly queue also includes unplayed group members.
export async function albumWork(db, { albums = false, artwork = [] } = {}) {
  if (!albums) return [];
  const { changes } = await readCorrections(db);
  const mains = [...groupPlan(changes).groups.keys()].filter((id) =>
    /^[^/]+\/[1-9]\d*$/.test(id),
  );
  const { rows } = await db.query(
    `
    WITH history AS (
      SELECT body FROM plays
      UNION ALL
      SELECT body FROM play_archive
      WHERE cardinality($2::text[])>0 AND body->>'albumId'=ANY($2::text[])
    ), editions AS (
      SELECT body->>'albumId' AS key, count(*) AS plays, count(DISTINCT body->>'trackId') AS heard,
        bool_or(body->>'image'=ANY($1::text[])) AS visible
      FROM history
      WHERE body->>'source'='Loom' AND body->>'albumId' ~ '^[^/]+/[1-9][0-9]*$'
      GROUP BY 1
    ), library AS (
      SELECT jsonb_array_elements_text(body->'albums') AS key
      FROM metadata WHERE key='libraryIndex'
    ), candidates AS (
      SELECT key, e.heard, e.plays, l.key IS NOT NULL AS owned,
        key=ANY($2::text[]) AND t.verified IS NULL AS priority,
        coalesce(e.visible,false) OR coalesce(t.details->>'image'=ANY($1::text[]),false) AS visible,
        t.key IS NULL AS fresh, t.checked AS last_check,
        t.key IS NULL OR t.checked < now() - CASE
          WHEN t.status='verified' AND (t.details IS NOT NULL OR NOT EXISTS (SELECT 1 FROM library))
          THEN interval '30 days'
          WHEN t.status='incomplete' AND t.track_scan_id IS NOT NULL THEN interval '7 days'
          ELSE interval '1 day' END AS tracks
      FROM editions e FULL JOIN library l USING (key)
      LEFT JOIN album_tracklists t USING (key)
      WHERE coalesce((SELECT body #>> '{}' FROM metadata WHERE key='historyProvider'),'Loom')='Loom'
    )
    SELECT key, tracks FROM candidates WHERE tracks
    ORDER BY priority DESC, visible DESC, fresh DESC, row_number() OVER (
      PARTITION BY priority, visible, fresh, owned
      ORDER BY last_check NULLS FIRST, plays DESC, heard DESC, key
    ), owned DESC LIMIT 40`,
    [artwork, mains],
  );
  return rows;
}

export async function saveTracks(db, key, album, tracks, scan) {
  const status = tracks ? "verified" : album ? "incomplete" : "unavailable";
  const [core, edition] = key.split("/");
  let details = catalogDetail(core, edition, album, tracks);
  if (!tracks) {
    const choices = partialTracks(core, edition, album);
    if (choices.length) details = { ...details, partialTracks: choices };
  }
  // Checkpoint the scan and edition together. A daytime lookup has no
  // job and must leave the cursor and membership fingerprint untouched.
  const progress = scan
    ? `WITH progress AS (
      UPDATE metadata SET body=$6 WHERE key='trackJob'
        AND body->>'id'=$7 AND body->>'state'='running'
      RETURNING 1
    )`
    : "";
  // Status and checked describe the last attempt. A failed refresh leaves
  // the last verified edition intact, including its original verified time.
  return db.query(
    `${progress}
    INSERT INTO album_tracklists AS old(key, source, status, expected, tracks, verified, details
      ${scan ? ", track_scan_id, track_group" : ""})
    SELECT $1,'Loom',$2,$3,$4,CASE WHEN $2='verified' THEN now() END,${details || scan ? "$5" : "NULL"}
      ${scan ? ", $7::text::uuid, $8 FROM progress" : ""}
    ON CONFLICT(key) DO UPDATE SET
      checked=excluded.checked, status=excluded.status,
      ${scan ? "track_scan_id=excluded.track_scan_id, track_group=excluded.track_group," : ""}
      tracks=coalesce(excluded.tracks,old.tracks),
      details=CASE
        WHEN excluded.tracks IS NOT NULL THEN coalesce(excluded.details, nullif(old.details - 'partialTracks','{}'::jsonb))
        WHEN old.verified IS NOT NULL THEN coalesce(old.details, nullif(excluded.details - 'partialTracks','{}'::jsonb))
        WHEN jsonb_array_length(old.details->'partialTracks') >
             coalesce(jsonb_array_length(excluded.details->'partialTracks'),0)
          THEN old.details || coalesce(excluded.details - 'partialTracks','{}'::jsonb)
        ELSE coalesce(excluded.details,old.details) END,
      expected=coalesce(excluded.expected,old.expected),
      verified=coalesce(excluded.verified,old.verified)`,
    [
      key,
      status,
      tracks?.length ?? null,
      tracks ? JSON.stringify(tracks) : null,
      ...(details ? [JSON.stringify(details)] : scan ? [null] : []),
      ...(scan ? [scan.job, scan.job.id, scan.group] : []),
    ],
  );
}

export async function enrichAlbums(
  db,
  reader,
  work,
  { limit = 6, shouldYield = () => false } = {},
) {
  const stop = Date.now() + 12000;
  const requested = new Set();
  for (const { key, tracks } of work) {
    if (!tracks) continue;
    const [core, album] = key.split("/");
    if (core !== reader.core || !validKey(album) || requested.has(album))
      continue;
    if (requested.size >= limit || shouldYield()) break;
    // Reserve the reader's full timeout before starting another request.
    if (Date.now() + 10000 > stop) break;
    requested.add(album);
    let result;
    try {
      result = await reader.albumDetails(album, true);
    } catch (error) {
      if (error.code === "SYNC_PAUSED" || shouldYield()) throw error;
      await saveTracks(db, key, null, null);
      throw error;
    }
    if (shouldYield()) break;
    await saveTracks(db, key, result, orderedTracks(core, album, result));
  }
  return requested.size;
}
