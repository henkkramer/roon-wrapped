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

// Each minute fetch a small independent batch. Existing genre entries, including
// everyone already enriched before the upgrade, are eligible for tracklists.
export async function albumWork(db) {
  const { rows } = await db.query(`
    WITH editions AS (
      SELECT body->>'albumId' AS key, count(*) AS plays, count(DISTINCT body->>'trackId') AS heard
      FROM plays
      WHERE body->>'source'='Loom' AND body->>'albumId' ~ '^[^/]+/[1-9][0-9]*$'
        AND coalesce((SELECT body #>> '{}' FROM metadata WHERE key='historyProvider'),'Loom')='Loom'
      GROUP BY 1
    ), library AS (
      SELECT jsonb_array_elements_text(body->'albums') AS key
      FROM metadata WHERE key='libraryIndex'
    ), pending_genres AS (
      SELECT e.key FROM editions e LEFT JOIN album_info a USING (key)
      WHERE a.key IS NULL OR (a.genres='[]' AND a.checked < now()-interval '1 day')
      ORDER BY e.plays DESC,e.key LIMIT 25
    ), pending_tracks AS (
      SELECT e.key FROM editions e LEFT JOIN album_tracklists t USING (key)
      WHERE t.key IS NULL OR t.checked < now() - CASE WHEN t.status='verified'
        THEN interval '30 days' ELSE interval '1 day' END
      ORDER BY t.checked NULLS FIRST,e.heard DESC,e.plays DESC,e.key LIMIT 8
    ), catalog_work AS (
      SELECT key FROM (
        SELECT key FROM library UNION SELECT key FROM editions
      ) candidates LEFT JOIN album_tracklists t USING(key)
      WHERE (t.key IS NULL OR (t.details IS NULL AND t.status='verified') OR
        t.checked < now() - CASE WHEN t.status='verified' THEN interval '30 days' ELSE interval '1 day' END)
      AND EXISTS (SELECT 1 FROM library)
      ORDER BY (key IN (SELECT key FROM library)) DESC, (t.verified IS NOT NULL) DESC, t.checked NULLS FIRST, key LIMIT 8
    ), all_tracks AS (SELECT key FROM pending_tracks UNION SELECT key FROM catalog_work)
    SELECT key,g.key IS NOT NULL AS genres,t.key IS NOT NULL AS tracks
    FROM pending_genres g FULL JOIN all_tracks t USING (key)
    ORDER BY tracks DESC,key`);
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

export async function enrichAlbums(db, reader, work) {
  const stop = Date.now() + 25000;
  for (const { key, genres, tracks } of work) {
    const [core, album] = key.split("/");
    if (core !== reader.core || !validKey(album)) continue;
    // Cap the new tracklist work even when a streaming service times out.
    if (tracks && Date.now() >= stop) continue;
    let result;
    try {
      result = await reader.albumDetails(album, tracks);
    } catch (error) {
      if (tracks) await saveTracks(db, key, null, null);
      if (genres)
        await db.query(
          "INSERT INTO album_info(key,genres) VALUES($1,'[]') ON CONFLICT(key) DO UPDATE SET checked=now()",
          [key],
        );
      throw error;
    }
    if (tracks)
      await saveTracks(db, key, result, orderedTracks(core, album, result));
    // Tracklist lookups can also fill missing tags without another request.
    // Preserve the established primary genre on subsequent reads.
    const tags =
      result?.key === album &&
      result.status === "Loaded" &&
      !result._incomplete &&
      Array.isArray(result.genres)
        ? result.genres
            .filter((g) => typeof g === "string" && g.trim())
            .map((g) => g.trim())
        : [];
    if (genres || tags.length) {
      await db.query(
        `INSERT INTO album_info(key,genres) VALUES($1,$2)
         ON CONFLICT(key) DO UPDATE SET genres=excluded.genres,checked=now()
         WHERE album_info.genres='[]'`,
        [key, JSON.stringify(tags)],
      );
    }
  }
}
