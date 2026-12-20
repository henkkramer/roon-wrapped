import {
  listSongs,
  listDestinations,
  rememberSong,
  reviewSummary,
  songChange,
  songMapper,
} from "./track-review.mjs";
import { listGenres, genreChange, withGenres } from "./genre-review.mjs";
import { genreScanRequest } from "./genre-scan.mjs";
import { randomUUID } from "node:crypto";
import { albumKey } from "./core.mjs";
import { submission, SubmissionError } from "./submission.mjs";

// A single versioned stack is independent of every imported history table.
// Undo removes the newest change and advances the version, even back to empty.
export const adminSchema = `
  CREATE TABLE IF NOT EXISTS wrapped_corrections (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    version integer NOT NULL CHECK (version > 0),
    changes jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'array')
  );
`;
const empty = () => ({ version: 0, changes: [] });
let memory = empty();

export async function readCorrections(client) {
  if (!client) return memory;
  const result = await client.query(
    "SELECT version,changes FROM wrapped_corrections",
  );
  return result.rows[0] ?? empty();
}

function conflict() {
  throw new SubmissionError(
    409,
    "History or corrections changed. Reload and review your selection.",
  );
}
async function save(db, version, changes) {
  if (!db) {
    if (memory.version !== version) conflict();
    memory = { version: version + 1, changes };
    return;
  }
  const body = JSON.stringify(changes);
  const updated =
    version === 0
      ? await db.query(
          "INSERT INTO wrapped_corrections(version,changes) VALUES(1,$1) ON CONFLICT DO NOTHING",
          [body],
        )
      : await db.query(
          "UPDATE wrapped_corrections SET version=version+1, changes=$1 WHERE version=$2",
          [body, version],
        );
  if (updated.rowCount !== 1) conflict();
}

// Grouping editions is a listener's choice. Only substitute actual track
// IDs when both complete, verified tracklists agree at every position.
function sameTracks(before, after) {
  for (const list of [before, after]) {
    if (
      !list?.verified ||
      !list.tracks?.length ||
      list.expected !== list.tracks.length ||
      new Set(list.tracks.map((t) => t.trackId)).size !== list.expected
    )
      return;
  }
  if (before.expected !== after.expected) return;
  const links = new Map();
  for (const [i, track] of before.tracks.entries()) {
    const target = after.tracks[i];
    if (
      !track.title?.trim() ||
      !track.trackId ||
      !target.trackId ||
      !track.disc ||
      !track.number ||
      track.disc !== target.disc ||
      track.number !== target.number ||
      track.title.trim().normalize() !== target.title?.trim().normalize()
    )
      return;
    links.set(track.trackId, target.trackId);
  }
  return links;
}

// Loom can replace a track key (and hence a play ID) on a re-index.
// Use the original stored finish time even when working with prepared rows.
function moment(row) {
  const at = row.endedAt ?? row.at;
  return row.sourceScope && at && Number.isFinite(row.seconds)
    ? JSON.stringify([row.sourceScope, at, row.seconds])
    : null;
}

function uniqueIndex(rows, keyOf, valueOf) {
  const index = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (key == null) continue;
    const value = valueOf(row);
    if (!index.has(key)) index.set(key, value);
    else if (index.get(key) !== value) index.set(key, undefined);
  }
  return index;
}

function assignments(rows, changes) {
  const profiles = new Map();
  if (!changes.some((c) => c.kind === "profile")) return profiles;
  const ids = new Set(rows.map((r) => r.id));
  const names = uniqueIndex(
    rows,
    (r) => r.profileId,
    (r) => r.profile,
  );
  let alternatives;
  for (const change of changes) {
    if (change.kind !== "profile") continue;
    const profileId = change.profileId;
    const profile = names.get(profileId) ?? change.target;
    for (const [i, id] of change.ids.entries()) {
      // Older corrections have only IDs. Never guess when the original
      // survives, or when either snapshot contains simultaneous repeats.
      let current = id;
      if (!ids.has(id)) {
        const key = change.moments?.[i];
        if (!key) continue;
        alternatives ??= uniqueIndex(rows, moment, (r) => r.id);
        current = alternatives.get(key);
      }
      if (current && !profiles.has(current))
        profiles.set(current, { profile, profileId });
    }
  }
  return profiles;
}

export function applyCorrections(rows, corrections, editions = [], info) {
  if (!corrections?.changes.length) return withGenres(rows, [], info);
  const mapSong = songMapper(corrections.changes);
  const albums = new Map(),
    profiles = assignments(rows, corrections.changes);
  // Walk newest first to flatten A → B → C, and let the last reassignment
  // win without changing a play's stable ID, original source or timestamp.
  for (const change of corrections.changes) {
    if (change.kind === "albums") {
      const target = albums.get(change.target) ?? change;
      for (const source of change.sources) albums.set(source, target);
    }
  }
  const links = new Map();
  if (albums.size) {
    const byId =
      editions instanceof Map
        ? editions
        : new Map(editions.map((e) => [e.key, e]));
    for (const [source, change] of albums)
      links.set(source, sameTracks(byId.get(source), byId.get(change.target)));
  }
  const projected = rows.map((original) => {
    const profile = profiles.get(original.id);
    const row = mapSong(profile ? { ...original, ...profile } : original);
    const source = albumKey(row),
      album = albums.get(source);
    if (!album) return row;
    const trackId = links.get(source)?.get(row.trackId);
    return rememberSong(row, {
      ...row,
      grouped: true,
      ...(!trackId && { unmatchedEdition: true }),
      albumId: album.target,
      album: album.album,
      image: album.image,
      trackId: trackId ?? row.trackId,
    });
  });
  return withGenres(projected, corrections.changes, info);
}

function requireValid(value, message = "Check your selection and try again.") {
  if (!value) throw new SubmissionError(400, message);
}

function listeners(rows, changes) {
  const people = uniqueIndex(
    rows,
    (r) => r.profile,
    (r) => r.profileId ?? null,
  );
  const ids = new Set(rows.map((r) => r.profileId));
  // An empty profile must still be a valid destination after moving its last play.
  for (const change of changes)
    for (const [name, id] of change.people ?? [])
      if (!people.has(name) && (id == null || !ids.has(id))) {
        people.set(name, id);
        ids.add(id);
      }
  return people;
}

function overview(data, state, people) {
  const albums = Array.from(Map.groupBy(data.rows, albumKey), ([id, rows]) => {
    const first = rows[0],
      meta = data.catalog?.get(id);
    return {
      id,
      album: first.album,
      artist: meta?.artist || first.artist,
      count: rows.length,
      image: meta?.image || first.image || null,
      first: first.day,
      last: rows.at(-1).day,
      tracks: new Set(rows.map((r) => r.trackId)).size,
      release: meta?.release ?? first.release ?? null,
    };
  }).sort((a, b) => b.count - a.count || a.album.localeCompare(b.album));
  return {
    version: state.version,
    revision: data.revision,
    timeZone: data.timeZone,
    review: reviewSummary(data),
    profiles: [...people.keys()].sort(),
    albums,
    changes: state.changes.map(({ id, label, at, count }) => ({
      id,
      label,
      at,
      count,
    })),
  };
}

function plays(
  { rows, revision },
  people,
  { profile, from = "", to = "", search = "", page = 1 },
) {
  requireValid(people.has(profile), "Choose a listener.");
  for (const day of [from, to])
    requireValid(
      day === "" ||
        (typeof day === "string" &&
          /^[1-9]\d{3}-\d\d-\d\d$/.test(day) &&
          Number.isFinite(Date.parse(day)) &&
          new Date(day).toISOString().slice(0, 10) === day),
      "Choose a valid date.",
    );
  requireValid(
    !from || !to || from <= to,
    "The end date must be on or after the start.",
  );
  requireValid(
    Number.isSafeInteger(page) &&
      page > 0 &&
      typeof search === "string" &&
      search.length <= 256,
  );
  const query = search.trim().toLowerCase();
  const matches = rows.filter(
    (r) =>
      r.profile === profile &&
      (!from || r.day >= from) &&
      (!to || r.day <= to) &&
      (!query ||
        [r.track, r.artist, r.album].some((s) =>
          s?.toLowerCase().includes(query),
        )),
  );
  const pageSize = 50;
  const total = matches.length,
    pages = Math.max(1, Math.ceil(total / pageSize));
  page = Math.min(page, pages);
  return {
    page,
    pageSize,
    pages,
    total,
    revision,
    plays: matches
      .reverse()
      .slice(pageSize * (page - 1), pageSize * page)
      .map(({ id, at, track, artist, album, profile, archived }) => ({
        id,
        at,
        track,
        artist,
        album,
        profile,
        archived,
      })),
  };
}

function changeFor(rows, people, change) {
  requireValid(change && typeof change.target === "string");
  const { kind, target } = change;
  const values = kind === "albums" ? change.sources : change.ids;
  requireValid(
    Array.isArray(values) &&
      values.length &&
      values.every((v) => typeof v === "string" && v.length),
  );
  const selected = new Set(values);
  requireValid(selected.size === values.length, "Select each item only once.");
  if (kind === "albums") {
    const groups = Map.groupBy(rows, albumKey);
    requireValid(
      groups.has(target) &&
        !selected.has(target) &&
        values.every((id) => groups.has(id)),
      "Choose separate source editions and a destination album.",
    );
    const { album, image, artist } = groups.get(target)[0];
    const count = values.reduce((n, id) => n + groups.get(id).length, 0);
    const source = values.length === 1 ? groups.get(values[0])[0].album : null;
    return {
      kind,
      target,
      album,
      image: image ?? null,
      sources: values,
      count,
      label:
        source && source !== album
          ? source + " → " + album
          : values.length + 1 + " editions of " + album + " by " + artist,
    };
  }
  requireValid(kind === "profile");
  requireValid(
    people.get(target) !== undefined,
    "Choose an existing, unambiguous listener.",
  );
  const found = rows.filter((r) => selected.has(r.id));
  requireValid(
    found.length === selected.size && found.every((r) => r.profile !== target),
    "Choose plays belonging to another listener.",
  );
  const names = new Set(found.map((r) => r.profile));
  const unique = uniqueIndex(rows, moment, (r) => r.id);
  const source =
    names.size === 1 ? found[0].profile : names.size + " listeners";
  return {
    kind,
    target,
    ids: found.map((r) => r.id),
    moments: found.map((r) => {
      const key = moment(r);
      return unique.get(key) === r.id ? key : null;
    }),
    count: found.length,
    profileId: people.get(target),
    people: [...names, target].map((name) => [name, people.get(name)]),
    label: source + " → " + target,
  };
}

export function createAdmin({ pool, report, invalidate, demo }) {
  const db = demo ? null : pool;
  let lastProgress;
  async function run(input) {
    if (input?.action === "genreStatus" || input?.action === "genreScan") {
      // Status polling reads only a few metadata rows, never the full report.
      const status = await genreScanRequest(db, input);
      if (status.job) {
        const progress = status.job.id + "/" + status.job.done;
        if (progress !== lastProgress && status.job.done) invalidate();
        lastProgress = progress;
      }
      return status;
    }
    requireValid(
      [
        "overview",
        "plays",
        "tracks",
        "destinations",
        "genres",
        "preview",
        "apply",
        "undo",
      ].includes(input?.action),
    );
    const data = await report();
    const state = await readCorrections(db);
    if (data.correctionVersion !== state.version) {
      invalidate();
      conflict();
    }
    const { action, version, revision } = input;
    const people = listeners(data.rows, state.changes);
    if (action === "overview") return overview(data, state, people);
    if (action === "plays") return plays(data, people, input);
    if (version !== state.version || revision !== data.revision) conflict();
    if (action === "genres") return listGenres(data, input);
    if (action === "tracks") return listSongs(data, input);
    if (action === "destinations") return listDestinations(data, input);
    let changes;
    if (action === "undo") {
      requireValid(state.changes.length, "There are no corrections to undo.");
      changes = state.changes.slice(1);
    } else {
      const change =
        input.change?.kind === "genre"
          ? genreChange(data, input.change)
          : input.change?.kind === "track"
            ? songChange(data, input.change)
            : changeFor(data.rows, people, input.change);
      const { label, count } = change;
      if (action === "preview") return { label, count };
      changes = [
        { ...change, id: randomUUID(), at: new Date().toISOString() },
        ...state.changes,
      ];
    }
    await save(db, version, changes);
    invalidate();
    return { ok: true };
  }
  return async (req, res) => {
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    try {
      if (req.method !== "POST") {
        res.setHeader("allow", "POST");
        throw new SubmissionError(405, "Use POST.");
      }
      const input = await submission(
        req,
        "1",
        4 * 1024 * 1024,
        "x-wrapped-admin",
      );
      res.end(JSON.stringify(await run(input)));
    } catch (e) {
      const known = e instanceof SubmissionError;
      res.statusCode = known ? e.status : 503;
      res.end(
        JSON.stringify({
          error: known ? e.message : "Corrections unavailable. Try again.",
        }),
      );
    }
  };
}
