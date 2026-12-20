import { basis } from "./core.mjs";
import { SubmissionError } from "./submission.mjs";
import {
  credit,
  liveEvidence,
  title,
  verified as verifiedTracks,
} from "./edition-tracks.mjs";
import {
  destinations,
  matchPageSize,
  songChange,
  songs,
} from "./track-review.mjs";

const pending = (song) => !song.mapped && song.reasons.length > 0;
const fold = (s) =>
  (s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
const name = (base) =>
  /^unknown( album| track| song| title)?$/.test(base) ? "" : base;
const performer = (s) => credit(fold(s));
function fail(message) {
  throw new SubmissionError(400, message);
}

function evidence(data, id) {
  const edition = data[basis]?.editions?.get(id) ?? data.tracklists?.get(id);
  const meta =
    edition?.details ?? data.catalog?.get(id) ?? data[basis]?.catalog?.get(id);
  return {
    meta,
    live: liveEvidence({ details: meta, tracks: edition?.tracks }),
  };
}

// A title is only a way to find candidates. Compare the performer and the
// performance before suggesting one, especially on compilations and live sets.
const cache = new WeakMap();
function lookup(data) {
  if (cache.has(data)) return cache.get(data);
  const albums = new Map(),
    titles = new Map();
  function add(index, key, item) {
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(item);
  }
  for (const album of destinations(data).values()) {
    const normalized = title(fold(album.album));
    if (!name(normalized.base)) continue;
    const { meta, live } = evidence(data, album.id);
    const list = verifiedTracks(data.tracklists?.get(album.id));
    const credits = new Map(
      meta?.recordings?.map((t) => [t.trackId, t.artist]),
    );
    const artist = performer(album.artist);
    const entry = {
      album,
      artist,
      verified: !!list,
      name: normalized.base,
      live: !!meta?.live || normalized.concert,
      tracks: [],
    };
    add(albums, entry.name, entry);
    // Played tracks can help find an album but cannot verify their own position.
    // Use independent track credits before the display artist from play history.
    const source = list ?? album.tracks;
    for (const t of source) {
      if (t.otherAlbum || t.added) continue;
      const id = list ? t.trackId : t.id;
      const { base, concert } = title(fold(t.title));
      const key = name(base);
      const credit =
        performer(t.artist) ||
        performer(credits.get(id)) ||
        (meta?.compilation ? "" : artist);
      entry.tracks.push({
        id,
        key,
        credit,
        live: entry.live || live(id) || !!t.isLive || concert,
        disc: t.disc,
        number: t.number,
      });
      add(titles, key, entry);
    }
  }
  const index = { albums, titles };
  cache.set(data, index);
  return index;
}

function score(entry, song) {
  const { album, artist, verified, tracks } = entry;
  const sameAlbum = song.albums.has(entry.name);
  const sameArtist = !!song.artist && song.artist === artist;
  const sameTitle = song.track
    ? tracks.filter((t) => t.key === song.track)
    : [];
  const matches = sameTitle.filter(
    (t) =>
      t.live === song.live &&
      !(song.artist && t.credit && song.artist !== t.credit),
  );
  if (sameTitle.length && !matches.length) return;
  if (
    !matches.length &&
    (entry.live !== song.live ||
      (tracks.length && !tracks.some((t) => t.live === song.live)))
  )
    return;
  if (verified && tracks.some((t) => t.id === song.id && !matches.includes(t)))
    return;
  const exact = verified && matches.find((t) => t.id === song.id);
  const track = exact || (matches.length === 1 && matches[0]);
  const singer = !!song.artist && matches.some((t) => t.credit === song.artist);
  if (!sameArtist && !singer && artist && song.artist) return;
  // A common title alone is not evidence that the two recordings belong together.
  if (!sameAlbum && !exact && !singer) return;
  if (!matches.length && !sameArtist) return;

  // Without a verified list this can simply be the same archived play.
  const independent = verified || album.id !== song.source;
  const listed = independent && matches.length > 0;
  const strong = !!(
    verified &&
    track &&
    track.credit &&
    track.credit === song.artist &&
    (sameAlbum || exact)
  );
  const reasons = [];
  if (exact) reasons.push("Verified track ID");
  else if (listed)
    reasons.push(verified ? "Song on verified tracklist" : "Same song title");
  if (!independent) reasons.push("Album from this play’s saved credits");
  else if (sameAlbum && sameArtist) reasons.push("Album and artist match");
  else if (sameAlbum && singer) reasons.push("Album and performer match");
  else if (sameAlbum) reasons.push("Album title matches");
  else if (singer) reasons.push("Same performer on a different album");
  if (!verified) reasons.push("No verified tracklist");
  else if (!listed) reasons.push("Song missing from tracklist");
  else if (!track) reasons.push("Several tracks share this title");
  const { id, artist: credit, image, release, count, library } = album;
  return {
    rank: [
      !!exact,
      strong,
      sameAlbum,
      listed && verified,
      singer || sameArtist,
      listed,
    ],
    result: {
      id,
      artist: credit,
      album: album.album,
      image,
      release,
      count,
      library,
      strong,
      reason: reasons.join(" · "),
      ...(verified && track && { disc: track.disc, number: track.number }),
    },
  };
}

function compare(a, b) {
  for (const [i, field] of a.rank.entries())
    if (field !== b.rank[i]) return Number(b.rank[i]) - Number(field);
  return 0;
}
function suggestions(data, song) {
  const { albums, titles } = lookup(data);
  const [source, id] = JSON.parse(song.id);
  const original = song.original ?? song;
  const labels = new Set(
    [
      name(title(fold(song.album)).base),
      name(title(fold(original.album)).base),
    ].filter(Boolean),
  );
  const { base, concert } = title(fold(original.track), original.album);
  const track = name(base);
  const query = {
    id,
    source,
    track,
    albums: labels,
    artist: performer(original.artist),
    live: concert || evidence(data, source).live(id),
  };
  const pool = new Set(titles.get(track));
  for (const label of labels)
    for (const entry of albums.get(label) ?? []) pool.add(entry);
  const ranked = Array.from(pool, (entry) => score(entry, query)).filter(
    Boolean,
  );
  ranked.sort(
    (a, b) =>
      compare(a, b) ||
      Number(b.result.library) - Number(a.result.library) ||
      b.result.count - a.result.count ||
      a.result.id.localeCompare(b.result.id),
  );
  const tie = ranked.length > 1 && compare(ranked[0], ranked[1]) === 0;
  return ranked.slice(0, 5).map(({ result }, i) => ({
    ...result,
    strong: i === 0 && !tie && result.strong,
    ...(tie &&
      i === 0 && { reason: result.reason + " · Several editions match" }),
  }));
}

export function listSongAlbums(data, { search = "", page = 1, pageSize } = {}) {
  const size = matchPageSize(pageSize, 10);
  if (
    typeof search !== "string" ||
    search.length > 256 ||
    !Number.isSafeInteger(page) ||
    page < 1
  )
    fail("Check your search and page.");
  const terms = fold(search).split(/\s+/).filter(Boolean);
  const rows = songs(data).filter((song) => {
    if (!pending(song)) return false;
    if (!terms.length) return true;
    const labels = fold(
      [
        song.track,
        song.album,
        song.artist,
        song.original?.track,
        song.original?.album,
        song.original?.artist,
      ].join(" "),
    );
    return terms.every((t) => labels.includes(t));
  });
  const total = rows.length,
    pages = Math.max(1, Math.ceil(total / size));
  page = Math.min(page, pages);
  return {
    total,
    page,
    pages,
    songs: rows.slice((page - 1) * size, page * size).map((song) => ({
      id: song.id,
      track: song.track || "Unknown track",
      artist: song.artist || "Unknown artist",
      album: song.album || "Unknown album",
      count: song.count,
      image: song.image,
      reasons: song.reasons,
      candidates: suggestions(data, song),
    })),
  };
}

export function songAlbumChanges(data, input) {
  const decisions = input?.decisions;
  if (
    input?.kind !== "songAlbums" ||
    Object.keys(input).some((k) => k !== "kind" && k !== "decisions") ||
    !Array.isArray(decisions) ||
    !decisions.length ||
    decisions.length > 100
  )
    fail("Choose between 1 and 100 songs.");
  const queue = new Map(
    songs(data)
      .filter(pending)
      .map((song) => [song.id, song]),
  );
  const albums = destinations(data);
  const changes = decisions.map((d) => {
    const song = queue.get(d?.source);
    if (!song || Object.keys(d).some((k) => k !== "source" && k !== "target"))
      fail("Choose each song awaiting review only once.");
    queue.delete(song.id);
    const album = albums.get(d.target);
    if (!album) fail("Choose an album from the list.");
    const artist = performer(song.artist) ? song.artist : album.artist;
    return songChange(
      data,
      { source: song.id, target: album.id, artist },
      song,
    );
  });
  return {
    kind: "songAlbums",
    decisions: changes,
    count: changes.reduce((sum, c) => sum + c.count, 0),
    label:
      changes.length === 1
        ? "Linked 1 song to an album"
        : "Linked " + changes.length + " songs to albums",
  };
}
