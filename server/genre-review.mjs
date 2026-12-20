import { albumKey } from "./core.mjs";
import { SubmissionError } from "./submission.mjs";
export const knownGenre = (value) =>
  typeof value === "string" && value.trim() && !/^unknown$/i.test(value.trim());
const reasons = {
  pending:
    "Wrapped hasn’t checked this album yet. It’s eligible for the next scan.",
  failed:
    "The reader couldn’t load the album’s genres. The next nightly scan can try again.",
  empty:
    "Roon returned no usable tags. Wrapped waits a week before checking automatically again.",
  unlinked:
    "No current Roon album is linked for a genre lookup. Check the song mapping first.",
  legacy:
    "An older check saved no tags. It didn’t record whether Roon returned none or the lookup failed.",
};

// Apply after edition and song corrections. The source's Roon tags win,
// then the linked edition's tags, then a local fallback for the album.
export function withGenres(rows, changes, info = new Map()) {
  const fallbacks = new Map();
  for (const c of changes)
    if (c.kind === "genre" && !fallbacks.has(c.target))
      fallbacks.set(c.target, c.genre);
  if (!info.size && !fallbacks.size) return rows;
  return rows.map((row) => {
    if (knownGenre(row.genre)) return row;
    const tags = info.get(row.albumId)?.genres?.filter(knownGenre);
    if (tags?.length) return { ...row, genres: tags, genre: tags[0] };
    const genre = fallbacks.get(albumKey(row));
    return genre
      ? { ...row, genres: [genre], genre, genreOverride: true }
      : row;
  });
}

export function genreReason(data, key, rows) {
  if (
    !data.genreChecks?.has(key) ||
    (rows.every(
      (r) => r.archived && !r.relinked && !r.grouped && !r.remapped,
    ) &&
      !data.catalog?.get(key)?.inLibrary)
  )
    return "unlinked";
  const status = data.genreStatus?.get(key);
  if (status === "failed" || status === "empty") return status;
  return data.genreChecks.get(key) == null ? "pending" : "legacy";
}
const cache = new WeakMap();
function missing(data) {
  if (cache.has(data)) return cache.get(data);
  const albums = new Map(),
    genres = new Set();
  const groups = Map.groupBy(
    data.rows.filter((r) => !knownGenre(r.genre)),
    albumKey,
  );
  for (const r of data.rows) {
    const tags = r.genres?.length ? r.genres : [r.genre];
    for (const g of tags) if (knownGenre(g)) genres.add(g);
  }
  for (const [id, rows] of groups) {
    const first = rows[0],
      meta = data.catalog?.get(id);
    const filter = genreReason(data, id, rows);
    albums.set(id, {
      id,
      album: first.album,
      artist: meta?.artist || first.artist,
      image: meta?.image || first.image || null,
      release: meta?.release ?? first.release ?? null,
      count: rows.length,
      filter,
      reason: reasons[filter],
    });
  }
  const result = {
    albums,
    genres: [...genres].sort((a, b) => a.localeCompare(b)),
  };
  cache.set(data, result);
  return result;
}
const fold = (s) =>
  s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
export function listGenres(data, { filter = "all", page = 1, search = "" }) {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    typeof search !== "string" ||
    search.length > 256 ||
    typeof filter !== "string" ||
    !(filter === "all" || Object.hasOwn(reasons, filter))
  )
    throw new SubmissionError(400, "Check the reason, search and page.");
  const { albums, genres } = missing(data);
  const words = fold(search).split(/\s+/);
  const matches = [...albums.values()]
    .filter((a) => {
      if (filter !== "all" && a.filter !== filter) return false;
      const text = fold(a.artist + " " + a.album);
      return words.every((w) => text.includes(w));
    })
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.album.localeCompare(b.album) ||
        a.id.localeCompare(b.id),
    );
  const total = matches.length,
    pages = Math.max(1, Math.ceil(total / 12));
  page = Math.min(page, pages);
  return {
    albums: matches.slice(12 * (page - 1), 12 * page),
    total,
    plays: matches.reduce((n, a) => n + a.count, 0),
    pages,
    page,
    genres,
  };
}

export function genreChange(data, { target, genre }) {
  const album = missing(data).albums.get(target);
  if (!album)
    throw new SubmissionError(400, "Choose an album with missing genres.");
  if (
    !knownGenre(genre) ||
    genre.trim().length > 80 ||
    /[\u0000-\u001f]/.test(genre)
  )
    throw new SubmissionError(400, "Enter a genre up to 80 characters long.");
  return {
    kind: "genre",
    target,
    genre: genre.trim(),
    count: album.count,
    label: album.album + " · " + album.artist + " → " + genre.trim(),
  };
}
