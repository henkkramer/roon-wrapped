import { catalogDetail } from "./catalog.mjs";
// Loom exposes the album edition's track keys, not the history row's play IDs
// or the internal track OIDs. Never infer the missing end of a record from plays.
const validKey = (key) => typeof key === "string" && /^[1-9]\d*$/.test(key);
const position = (n) => Number.isSafeInteger(n) && n > 0;

export function orderedTracks(core, key, album) {
  if (
    !validKey(key) ||
    album?.key !== key ||
    album.status !== "Loaded" ||
    album._incomplete ||
    album.missingTracks !== false ||
    !position(album.discs) ||
    !Array.isArray(album.tracks) ||
    !album.tracks.length ||
    album.tracks.length > 5000
  )
    return null;

  const tracks = [],
    seen = new Set();
  let seconds = 0;
  for (const t of album.tracks) {
    // A single-disc album normally has disc:null. Never guess on a box set.
    const disc = t?.disc == null && album.discs === 1 ? 1 : t?.disc;
    if (
      !position(disc) ||
      disc > album.discs ||
      !position(t?.number) ||
      t._incomplete ||
      !validKey(t.key) ||
      t.albumKey !== key ||
      seen.has(t.key) ||
      typeof t.title !== "string" ||
      !t.title.trim()
    )
      return null;
    seen.add(t.key);
    tracks.push({
      trackId: core + "/" + t.key,
      disc,
      number: t.number,
      title: t.title.trim(),
    });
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

  tracks.sort((a, b) => a.disc - b.disc || a.number - b.number);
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

// A visible album view can request tracklists and catalog details. Genre
// checks run separately, even when the tracklist response contains tags.
export async function albumWork(db, { albums = false, artwork = [] } = {}) {
  if (!albums) return [];
  const { rows } = await db.query(
    `
    WITH editions AS (
      SELECT body->>'albumId' AS key, count(*) AS plays, count(DISTINCT body->>'trackId') AS heard,
        bool_or(body->>'image'=ANY($1::text[])) AS visible
      FROM plays
      WHERE body->>'source'='Loom' AND body->>'albumId' ~ '^[^/]+/[1-9][0-9]*$'
      GROUP BY 1
    ), library AS (
      SELECT jsonb_array_elements_text(body->'albums') AS key
      FROM metadata WHERE key='libraryIndex'
    ), candidates AS (
      SELECT key, e.heard, e.plays, l.key IS NOT NULL AS owned,
        coalesce(e.visible,false) OR coalesce(t.details->>'image'=ANY($1::text[]),false) AS visible,
        t.key IS NULL AS fresh, t.checked AS last_check,
        t.key IS NULL OR t.checked < now() - CASE
          WHEN t.status='verified' AND (t.details IS NOT NULL OR NOT EXISTS (SELECT 1 FROM library))
          THEN interval '30 days' ELSE interval '1 day' END AS tracks
      FROM editions e FULL JOIN library l USING (key)
      LEFT JOIN album_tracklists t USING (key)
      WHERE coalesce((SELECT body #>> '{}' FROM metadata WHERE key='historyProvider'),'Loom')='Loom'
    )
    SELECT key, tracks FROM candidates WHERE tracks
    ORDER BY visible DESC, fresh DESC, row_number() OVER (
      PARTITION BY visible, fresh, owned
      ORDER BY last_check NULLS FIRST, plays DESC, heard DESC, key
    ), owned DESC LIMIT 40`,
    [artwork],
  );
  return rows;
}

async function saveTracks(db, key, album, tracks) {
  const status = tracks ? "verified" : album ? "incomplete" : "unavailable";
  const [core, edition] = key.split("/");
  const details = catalogDetail(core, edition, album, tracks);
  // Status and checked describe the last attempt. A failed refresh leaves
  // the last verified edition intact, including its original verified time.
  await db.query(
    `
    INSERT INTO album_tracklists AS old(key, source, status, expected, tracks, verified,details)
    VALUES ($1,'Loom',$2,$3,$4,CASE WHEN $2='verified' THEN now() END,${details ? "$5" : "NULL"})
    ON CONFLICT(key) DO UPDATE SET
      checked=excluded.checked, status=excluded.status,
      tracks=coalesce(excluded.tracks,old.tracks),
      details=CASE WHEN old.verified IS NOT NULL AND excluded.tracks IS NULL AND old.details IS NOT NULL
                   THEN old.details ELSE coalesce(excluded.details,old.details) END,
      expected=coalesce(excluded.expected,old.expected),
      verified=coalesce(excluded.verified,old.verified)`,
    [
      key,
      status,
      tracks?.length ?? null,
      tracks ? JSON.stringify(tracks) : null,
      ...(details ? [JSON.stringify(details)] : []),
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
