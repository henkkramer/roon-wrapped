import { addedTrack, reviewTracks } from "./edition-tracks.mjs";
import { albumKey, basis } from "./core.mjs";
import { SubmissionError } from "./submission.mjs";

// A play can be displayed under a different album after grouping or automatic
// relinking. Keep its original identity for review without serialising that
// extra copy in dashboard responses. The key never includes a listener.
const sourceSong = Symbol("source song");
export const originalSong = (row) => row[sourceSong] ?? row;
export const albumAssigned = Symbol("album assignment");
export const batchAssignment = Symbol("legacy album batch");
export const formerAssignment = Symbol("converted album link");
export function rememberSong(before, after) {
  if (before === after) return after;
  return { ...after, [sourceSong]: before[sourceSong] ?? before };
}
export function songKey(r) {
  const source = originalSong(r);
  return JSON.stringify([albumKey(source), source.trackId || source.track]);
}

const fail = (message) => {
  throw new SubmissionError(400, message);
};
const fold = (s) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase();
const missing = (s) =>
  !s?.trim() || /^unknown( album| artist)?$/i.test(s.trim());
const matches = (q, labels) =>
  !q ||
  q
    .split(/\s+/)
    .every((word) => labels.some((s) => s && fold(s).includes(word)));
function params({ page = 1, search = "" }) {
  if (
    typeof search !== "string" ||
    search.length > 256 ||
    !Number.isSafeInteger(page) ||
    page < 1
  )
    fail("Check your search and page.");
  return { page, q: fold(search) };
}
// Older clients omit pageSize and expect their original page boundaries.
export function matchPageSize(value, fallback) {
  if (value === undefined) return fallback;
  if (![10, 25, 50, 100].includes(value))
    fail("Choose 10, 25, 50 or 100 rows per page.");
  return value;
}

function paginate(items, page, key) {
  const size = 12,
    total = items.length,
    pages = Math.max(1, Math.ceil(total / size));
  page = Math.min(page, pages);
  return {
    page,
    pages,
    total,
    [key]: items.slice((page - 1) * size, page * size),
  };
}
const byCount = (a, b) =>
  b.count - a.count ||
  (a.album || "").localeCompare(b.album || "") ||
  a.id.localeCompare(b.id);
const songCache = new WeakMap();
export function songs(data) {
  if (songCache.has(data)) return songCache.get(data);
  const verified = new Map();
  for (const [id, list] of data.tracklists || [])
    if (list.verified && list.tracks?.length === list.expected)
      verified.set(id, new Set(list.tracks.map((t) => t.trackId)));
  const results = Array.from(Map.groupBy(data.rows, songKey), ([id, rows]) => {
    const first = rows[0],
      { track, artist, album, image } = first;
    const source = first[sourceSong];
    const mapped = !!first.reviewed;
    const reasons = [];
    if (!mapped) {
      if (
        rows.some(
          (r) =>
            r.archived &&
            !r.relinked &&
            !r.grouped &&
            !data.catalog?.get(albumKey(r))?.inLibrary,
        )
      )
        reasons.push("archive");
      if (rows.some((r) => missing(r.artist) || missing(r.album)))
        reasons.push("metadata");
      if (
        rows.some(
          (r) =>
            !r.autoMatched &&
            (r.unmatchedEdition ||
              verified.get(albumKey(r))?.has(r.trackId) === false),
        )
      )
        reasons.push("mismatch");
    }
    return {
      id,
      track,
      artist,
      album,
      image: image ?? null,
      count: rows.length,
      first: first.day,
      last: rows.at(-1).day,
      mapped,
      reasons,
      ...(source && {
        original: {
          artist: source.artist,
          album: source.album,
          track: source.track,
        },
      }),
    };
  }).sort(byCount);
  songCache.set(data, results);
  return results;
}

export function reviewSummary(data) {
  let count = 0,
    plays = 0;
  for (const s of songs(data))
    if (s.reasons.length) {
      count++;
      plays += s.count;
    }
  return { songs: count, plays };
}

export function listSongs(data, input) {
  const { page, q } = params(input),
    { filter = "review" } = input;
  if (
    !["review", "archive", "metadata", "mismatch", "mapped", "all"].includes(
      filter,
    )
  )
    fail("Choose a song filter.");
  const tracks = songs(data).filter((t) => {
    const inView =
      filter === "all" ||
      (filter === "review"
        ? t.reasons.length
        : filter === "mapped"
          ? t.mapped
          : t.reasons.includes(filter));
    return (
      inView &&
      matches(q, [
        t.track,
        t.artist,
        t.album,
        t.original?.artist,
        t.original?.album,
        t.original?.track,
      ])
    );
  });
  return {
    ...paginate(tracks, page, "tracks"),
    plays: tracks.reduce((n, t) => n + t.count, 0),
  };
}

const albumCache = new WeakMap();
export function destinations(data) {
  if (albumCache.has(data)) return albumCache.get(data);
  const groups = Map.groupBy(data.rows, albumKey);
  for (const [id, meta] of data.catalog || [])
    if (meta.inLibrary && !groups.has(id)) groups.set(id, []);
  const albums = new Map();
  for (const [id, rows] of groups) {
    const meta = data.catalog?.get(id),
      first = rows[0];
    const artist = meta?.artist || first?.artist || "Unknown artist";
    const album = meta?.album || first?.album;
    if (!album) continue;
    const context = data[basis];
    const group = context?.plan.groups.get(id);
    const heard = new Map();
    const additions = new Map();
    for (const r of rows) {
      if (r[addedTrack]) additions.set(songKey(r), r[addedTrack]);
      if (
        r.trackId &&
        !r.grouped &&
        !r.unmatchedEdition &&
        !heard.has(r.trackId) &&
        (!r.remapped || songKey(r) === JSON.stringify([id, r.trackId]))
      )
        heard.set(r.trackId, r);
    }
    const { complete, items } = reviewTracks(
      context?.editions.get(id) ?? data.tracklists?.get(id),
      heard,
      group,
      context?.editions,
      additions,
    );
    const tracks = items.map((t) => ({
      id: t.trackId,
      title: t.track,
      artist: t.artist === "Unknown artist" ? artist : t.artist,
      disc: t.disc,
      number: t.number,
      otherAlbum: t.otherAlbum,
      partial: t.partial,
      ...(t.added && { added: true }),
      ...(t.concert && { isLive: true }),
    }));
    albums.set(id, {
      id,
      artist,
      album,
      library: !!meta?.inLibrary,
      grouped: !!group,
      verified: complete,
      image: meta?.image || first?.image || null,
      release: meta?.release ?? first?.release ?? null,
      count: rows.length,
      tracks,
    });
  }
  albumCache.set(data, albums);
  return albums;
}

export function listDestinations(data, input, suggested) {
  const { page, q } = params(input);
  const albums = [...destinations(data).values()].filter((a) =>
    matches(q, [
      a.album,
      a.artist,
      ...a.tracks.flatMap((t) => [t.title, t.artist]),
    ]),
  );
  albums.sort((a, b) => Number(b.library) - Number(a.library) || byCount(a, b));
  if (suggested) {
    const index = albums.findIndex((a) => a.id === suggested.id);
    if (index >= 0) albums.splice(index, 1);
    albums.unshift({
      ...destinations(data).get(suggested.id),
      reason: suggested.reason,
    });
  }
  return paginate(albums, page, "albums");
}

function text(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 512 ||
    /[\u0000-\u001f]/.test(value)
  )
    fail("Enter a valid song artist and album title.");
  return value.trim();
}
export function songChange(
  data,
  change,
  item = songs(data).find((t) => t.id === change.source),
) {
  if (!item || item.id !== change.source)
    fail("Choose a song from your listening history.");
  const base = { kind: "track", source: item.id, count: item.count };
  if (change.keep === true) {
    if (
      item.mapped ||
      !item.reasons.length ||
      ["target", "trackId", "album", "artist"].some((k) => k in change)
    )
      fail("Choose a song awaiting review.");
    return {
      ...base,
      keep: true,
      label: "Kept " + item.track + " by " + item.artist,
    };
  }
  if ("keep" in change) fail("Choose how to review this song.");
  const artist = text(change.artist);
  let dest, track;
  if ("target" in change) {
    dest = destinations(data).get(change.target);
    if (!dest || "album" in change) fail("Choose an existing album.");
    if ("trackId" in change) {
      track = dest.tracks.find((t) => t.id === change.trackId);
      if (!track) fail("Choose a track from the selected album.");
    }
  } else if ("trackId" in change) fail("Choose the album for this track.");
  const album = dest?.album ?? text(change.album);
  return {
    ...base,
    artist,
    album,
    target: dest?.id ?? "wrapped:" + JSON.stringify([artist, album]),
    image: dest?.image ?? null,
    ...(dest && !track && { albumOnly: true }),
    ...(track && { trackId: track.id, track: track.title }),
    ...(track?.otherAlbum && { otherAlbum: track.otherAlbum }),
    ...(track?.partial && { partial: true }),
    ...(track?.added && { added: true }),
    label:
      item.track +
      " · " +
      item.artist +
      " → " +
      artist +
      " · " +
      album +
      (track ? " · " + track.title : ""),
  };
}

export function songMapper(changes) {
  const rules = new Map(),
    replaced = new Set();
  // Single corrections and batches share one newest-first priority order.
  for (const change of changes) {
    if (change.kind === "track" && !rules.has(change.source))
      rules.set(change.source, change);
    if (change.kind === "albums" && change.replaces)
      for (const key of change.replaces) replaced.add(key);
    if (change.kind === "songAlbums")
      for (const decision of change.decisions)
        if (!rules.has(decision.source))
          rules.set(decision.source, { ...decision, id: change.id });
    if (change.kind === "assignments")
      for (const decision of change.decisions)
        if (!rules.has(decision.source))
          rules.set(
            decision.source,
            replaced.has(decision.source)
              ? { [formerAssignment]: change.id }
              : { ...decision, id: change.id, [batchAssignment]: true },
          );
  }
  return (row) => {
    if (!rules.size) return row;
    const rule = rules.get(songKey(row));
    if (!rule) return row;
    // A group supersedes only the batch links included in its preview.
    // Undo restores them. Dissolving the group releases the original plays.
    if (rule[formerAssignment])
      return { ...row, [formerAssignment]: rule[formerAssignment] };
    if (rule.keep) return { ...row, reviewed: true };
    const assigned =
      !rule.trackId && (rule.albumOnly || !rule.target.startsWith("wrapped:"));
    const next = {
      ...row,
      artist: rule.artist,
      album: rule.album,
      albumId: rule.target,
      image: rule.image,
      reviewed: true,
      remapped: true,
      // An album choice alone cannot certify track order or supply evidence
      // for another match. Existing album-only rules enter the same queue.
      unmatchedEdition:
        !!rule.otherAlbum ||
        !!rule.partial ||
        !!rule.added ||
        (!rule.trackId &&
          (assigned ||
            albumKey(row) !== rule.target ||
            !!row.unmatchedEdition)),
      ...(assigned && { [albumAssigned]: rule.id || "legacy" }),
      ...(rule[batchAssignment] && { [batchAssignment]: rule.target }),
    };
    if (assigned && row.relinked) {
      // A late automated relink must not silently approve a different
      // recording while the listener is still reviewing this assignment.
      next.trackId = originalSong(row).trackId;
      delete next.relinked;
    }
    if (rule.trackId) {
      next.recordingId = originalSong(row).trackId;
      next.trackId = rule.trackId;
      next.track = rule.track;
    }
    return rememberSong(row, next);
  };
}
