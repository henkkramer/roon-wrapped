import { albumKey } from "./core.mjs";
import { title } from "./track-links.mjs";
import { destinations, songs, songChange } from "./track-review.mjs";
import { SubmissionError } from "./submission.mjs";

const fail = (message) => {
  throw new SubmissionError(400, message);
};
const fold = (s) =>
  (s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase();
const unconfirmed = (song) => song.reasons.includes("archive");
const sourceAlbum = (song) => JSON.parse(song.id)[0];
const groupCache = new WeakMap();

function groups(data) {
  if (groupCache.has(data)) return groupCache.get(data);
  const items = Map.groupBy(songs(data).filter(unconfirmed), sourceAlbum);
  const result = Array.from(items, ([source, rows]) => {
    const meta = data.catalog?.get(source),
      first = rows[0];
    return {
      source,
      album:
        first.original?.album || first.album || meta?.album || "Unknown album",
      artist:
        meta?.artist ||
        first.original?.artist ||
        first.artist ||
        "Unknown artist",
      image: first.image || meta?.image || null,
      count: rows.reduce((sum, s) => sum + s.count, 0),
      songs: rows.map(({ id, track, artist, count }) => ({
        id,
        track: track || "Unknown track",
        artist: artist || "Unknown artist",
        count,
      })),
    };
  }).sort(
    (a, b) =>
      b.count - a.count ||
      a.album.localeCompare(b.album) ||
      a.source.localeCompare(b.source),
  );
  groupCache.set(data, result);
  return result;
}

export const albumMatchCount = (data) => groups(data).length;

// Compare edition labels using the same recording and concert rules as Match songs.
// Live flags can also be present only on individual tracks in a mixed edition.
function signature(data, id, album, artist, tracks) {
  const meta = data.catalog?.get(id);
  const name = title(fold(album));
  const liveIds = new Set(meta?.liveTrackIds);
  for (const t of data.tracklists?.get(id)?.tracks ?? [])
    if (t.isLive) liveIds.add(t.trackId);
  const concert = !!meta?.live || name.concert;
  const titles = new Set();
  let allLive = tracks.length > 0;
  for (const t of tracks) {
    const song = title(fold(t.title));
    const isLive = concert || song.concert || liveIds.has(t.id);
    if (!isLive) allLive = false;
    if (song.base && !/^unknown( track| song)?$/.test(song.base))
      titles.add(JSON.stringify([song.base, isLive]));
  }
  const credit = fold(artist)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return {
    album: /^unknown( album)?$/.test(name.base) ? "" : name.base,
    artist: /^(unknown( artist)?|various( artists)?)$/.test(credit)
      ? ""
      : credit,
    concert: concert || allLive,
    titles,
  };
}

// Build the lookup only when opening this page. The admin overview needs just
// the group count, and historical orphans should not suggest each other.
const indexCache = new WeakMap();
function index(data) {
  if (indexCache.has(data)) return indexCache.get(data);
  const current = new Set(data.rows.filter((r) => !r.archived).map(albumKey));
  const entries = [];
  for (const { tracks, ...album } of destinations(data).values()) {
    if (!album.library && !current.has(album.id)) continue;
    entries.push({
      ...signature(data, album.id, album.album, album.artist, tracks),
      destination: album,
    });
  }
  const lookup = {
    albums: Map.groupBy(entries, (e) => e.album),
    artists: Map.groupBy(entries, (e) => e.artist),
  };
  indexCache.set(data, lookup);
  return lookup;
}

function candidates(data, group) {
  const lookup = index(data);
  const source = signature(
    data,
    group.source,
    group.album,
    group.artist,
    group.songs.map((s) => ({ id: JSON.parse(s.id)[1], title: s.track })),
  );
  const pool = new Set([
    ...((source.album && lookup.albums.get(source.album)) || []),
    ...((source.artist && lookup.artists.get(source.artist)) || []),
  ]);
  const ranked = [];
  for (const other of pool) {
    if (
      other.destination.id === group.source ||
      source.concert !== other.concert
    )
      continue;
    const album = source.album && source.album === other.album;
    const artist = source.artist && source.artist === other.artist;
    const overlap = source.titles.intersection(other.titles).size;
    if (!artist && source.artist && other.artist) continue;
    if (!(artist && album) && !overlap) continue;
    const reasons = [];
    if (album && artist) reasons.push("Same album and artist");
    else if (album) reasons.push("Same album title");
    else reasons.push("Same artist");
    if (overlap)
      reasons.push(
        overlap + " matching song " + (overlap === 1 ? "title" : "titles"),
      );
    ranked.push({
      album: !!album,
      artist: !!artist,
      overlap,
      item: { ...other.destination, reason: reasons.join(" · ") },
    });
  }
  return ranked
    .sort(
      (a, b) =>
        Number(b.album) - Number(a.album) ||
        Number(b.artist) - Number(a.artist) ||
        b.overlap - a.overlap ||
        Number(b.item.library) - Number(a.item.library) ||
        b.item.count - a.item.count ||
        a.item.id.localeCompare(b.item.id),
    )
    .slice(0, 5)
    .map((r) => r.item);
}

// Reuse the same ranking in the title search when a listener selects a
// single unconfirmed song. An explicit search always uses its own terms.
export function suggestedAlbum(data, source) {
  const group = groups(data).find((g) => g.songs.some((s) => s.id === source));
  if (!group) fail("Choose a song awaiting an album.");
  return candidates(data, group)[0];
}

export function listAlbumMatches(data, { search = "", page = 1 } = {}) {
  if (
    typeof search !== "string" ||
    search.length > 256 ||
    !Number.isSafeInteger(page) ||
    page < 1
  )
    fail("Check your search and page.");
  const terms = fold(search).split(/\s+/).filter(Boolean);
  const matches = groups(data).filter((group) => {
    if (!terms.length) return true;
    const labels = fold(
      [
        group.artist,
        group.album,
        ...group.songs.flatMap((s) => [s.track, s.artist]),
      ].join(" "),
    );
    return terms.every((term) => labels.includes(term));
  });
  const total = matches.length,
    pages = Math.max(1, Math.ceil(total / 8));
  page = Math.min(page, pages);
  return {
    page,
    pages,
    total,
    groups: matches
      .slice((page - 1) * 8, page * 8)
      .map((group) => ({ ...group, candidates: candidates(data, group) })),
  };
}

export function albumAssignments(data, input) {
  if (
    input?.kind !== "assignments" ||
    !Array.isArray(input.decisions) ||
    !input.decisions.length ||
    input.decisions.length > 500
  )
    fail("Choose between 1 and 500 songs.");
  const pending = new Map(
    songs(data)
      .filter(unconfirmed)
      .map((s) => [s.id, s]),
  );
  const albums = destinations(data);
  const decisions = input.decisions.map((choice) => {
    const song = pending.get(choice?.source);
    if (
      !song ||
      Object.keys(choice).some((key) => key !== "source" && key !== "target")
    )
      fail("Choose each song awaiting an album only once.");
    pending.delete(song.id);
    const album = albums.get(choice.target);
    if (!album || album.id === sourceAlbum(song))
      fail("Choose a different album from the list.");
    const artist =
      !song.artist?.trim() || /^unknown( artist)?$/i.test(song.artist.trim())
        ? album.artist
        : song.artist;
    return songChange(
      data,
      { source: song.id, target: album.id, artist },
      song,
    );
  });
  const n = decisions.length,
    albumsCount = new Set(decisions.map((d) => d.target)).size;
  return {
    kind: "assignments",
    decisions,
    count: decisions.reduce((sum, d) => sum + d.count, 0),
    label:
      "Assigned " +
      n +
      (n === 1 ? " song" : " songs") +
      " to " +
      (albumsCount === 1 ? decisions[0].album : albumsCount + " albums"),
  };
}
