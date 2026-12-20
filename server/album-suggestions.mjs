import { albumKey, basis } from "./core.mjs";
import { title } from "./edition-tracks.mjs";
import {
  batchAssignment,
  destinations,
  matchPageSize,
  songs,
  songKey,
} from "./track-review.mjs";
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
  // Earlier Match albums versions moved songs individually. Offer those
  // editions for explicit conversion, never infer a group from single edits
  // or from a batch split across different destinations.
  const ctx = data[basis];
  const plan = ctx?.plan;
  const previous = new Map();
  for (const row of data.rows) {
    if (!row[batchAssignment]) continue;
    const key = songKey(row);
    const source = JSON.parse(key)[0];
    const dest = albumKey(row);
    const saved = row[batchAssignment];
    if (!previous.has(source))
      previous.set(source, { dest, saved, keys: new Set() });
    const link = previous.get(source);
    // Separate destinations can currently share a main edition.
    if (saved !== link.saved || dest !== link.dest) link.dest = null;
    link.keys.add(key);
  }
  const result = [];
  for (const [source, edition] of Map.groupBy(songs(data), sourceAlbum)) {
    if (plan?.groups.has(source) || plan?.aliases.has(source)) continue;
    const prior = previous.get(source);
    if (!prior?.dest && !edition.some(unconfirmed)) continue;
    const rows = edition.filter(
      (song) => !song.mapped || (prior?.dest && prior.keys.has(song.id)),
    );
    const meta =
        data.catalog?.get(source) ??
        ctx?.editions.get(source)?.details ??
        ctx?.catalog?.get(source),
      first = rows[0];
    result.push({
      source,
      ...(prior?.dest && {
        previous: true,
        previousTarget: prior.dest,
        replaces: [...prior.keys],
      }),
      album:
        first.original?.album || first.album || meta?.album || "Unknown album",
      artist:
        meta?.artist ||
        first.original?.artist ||
        first.artist ||
        "Unknown artist",
      image: meta?.image || (prior?.dest ? null : first.image) || null,
      count: rows.reduce((sum, s) => sum + s.count, 0),
      songs: rows.map(({ id, track, artist, count, original }) => ({
        id,
        track: original?.track || track || "Unknown track",
        artist: original?.artist || artist || "Unknown artist",
        count,
      })),
    });
  }
  result.sort(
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
    const isLive = concert || song.concert || t.isLive || liveIds.has(t.id);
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
      ...signature(
        data,
        album.id,
        album.album,
        album.artist,
        tracks.filter((t) => !t.otherAlbum && !t.added),
      ),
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
  const result = ranked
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
  const prior =
    group.previousTarget && destinations(data).get(group.previousTarget);
  if (!prior) return result;
  const { tracks, ...album } = prior;
  return [
    { ...album, reason: "Previously linked" },
    ...result.filter((c) => c.id !== prior.id),
  ].slice(0, 5);
}

// Reuse the same ranking in the title search when a listener selects a
// single unconfirmed song. An explicit search always uses its own terms.
export function suggestedAlbum(data, source) {
  const group = groups(data).find((g) => g.songs.some((s) => s.id === source));
  if (!group) {
    // An archived main edition may still need a single credit correction.
    if (songs(data).some((s) => s.id === source && unconfirmed(s))) return;
    fail("Choose a song awaiting an album.");
  }
  return candidates(data, group)[0];
}

export function listAlbumMatches(
  data,
  { search = "", page = 1, pageSize } = {},
) {
  const size = matchPageSize(pageSize, 8);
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
    pages = Math.max(1, Math.ceil(total / size));
  page = Math.min(page, pages);
  return {
    page,
    pages,
    total,
    groups: matches.slice((page - 1) * size, page * size).map((group) => {
      const { replaces, previousTarget, ...summary } = group;
      return { ...summary, candidates: candidates(data, group) };
    }),
  };
}

// Save one ordinary, independently editable group per main edition. Only
// source/target IDs come from the browser, never labels, images or prior rules.
export function albumGroups(data, input) {
  const { decisions } = input;
  if (!Array.isArray(decisions) || !decisions.length || decisions.length > 100)
    fail("Choose between 1 and 100 editions.");
  const pending = new Map(groups(data).map((g) => [g.source, g]));
  const albums = destinations(data);
  const sources = new Set(decisions.map((d) => d?.source));
  const result = new Map();
  for (const choice of decisions) {
    const group = pending.get(choice?.source);
    if (
      !group ||
      Object.keys(choice).some((key) => key !== "source" && key !== "target")
    )
      fail("Choose each edition awaiting a match only once.");
    pending.delete(choice.source);
    const dest = albums.get(choice.target);
    if (
      !dest ||
      sources.has(choice.target) ||
      data[basis]?.plan.aliases.has(choice.target)
    )
      fail(
        "Choose a separate main edition that isn’t being grouped under another album.",
      );
    if (!result.has(dest.id))
      result.set(dest.id, {
        kind: "albums",
        target: dest.id,
        album: dest.album,
        artist: dest.artist,
        image: dest.image,
        sources: [],
        count: 0,
        label: "Group editions · " + dest.album + " by " + dest.artist,
      });
    const item = result.get(dest.id);
    item.sources.push(group.source);
    item.count += group.count;
    if (group.replaces) (item.replaces ??= []).push(...group.replaces);
  }
  return [...result.values()];
}
