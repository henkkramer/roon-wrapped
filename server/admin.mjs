import { listSongAlbums, songAlbumChanges } from "./song-albums.mjs";
import {
  listSongs,
  listDestinations,
  reviewSummary,
  songChange,
} from "./track-review.mjs";
import { listGenres, genreChange } from "./genre-review.mjs";
import { trackScanRequest } from "./tracklist-scan.mjs";
import { genreScanRequest } from "./genre-scan.mjs";
import { randomUUID } from "node:crypto";
import { albumKey, basis } from "./core.mjs";
import { submission, SubmissionError } from "./submission.mjs";

import { moment, uniqueIndex } from "./corrections.mjs";
import { groupSummary, groupPlan, editGroup } from "./grouping.mjs";
import {
  encodeJournal,
  readJournal,
  changeLog,
  toggle,
  impactPreview,
} from "./change-history.mjs";
import {
  albumGroups,
  albumMatchCount,
  listAlbumMatches,
  suggestedAlbum,
} from "./album-suggestions.mjs";
import { matchChange, matchSuggestions, matchTracks } from "./track-links.mjs";
import { artworkRequest, artworkChange } from "./artwork.mjs";
export { applyCorrections } from "./corrections.mjs";

// The existing versioned corrections row also holds disabled entries for redo.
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
  if (!client) return readJournal(memory);
  const result = await client.query(
    "SELECT version,changes FROM wrapped_corrections",
  );
  return readJournal(result.rows[0] ?? empty());
}

function conflict() {
  throw new SubmissionError(
    409,
    "History or corrections changed. Reload and review your selection.",
  );
}
async function save(db, version, history) {
  const changes = encodeJournal(history);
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

function managedGroups(data, state) {
  return groupSummary(
    data,
    data[basis] ?? {
      plan: groupPlan(state.changes),
      rows: data.rows,
      editions: data.tracklists ?? new Map(),
      catalog: data.catalog,
    },
  );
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
  }).sort(
    (a, b) => b.count - a.count || (a.album || "").localeCompare(b.album || ""),
  );
  return {
    version: state.version,
    revision: data.revision,
    timeZone: data.timeZone,
    review: reviewSummary(data),
    albumMatches: albumMatchCount(data),
    profiles: [...people.keys()].sort(),
    albums,
    changes: changeLog(data, state.history),
    groups: managedGroups(data, state),
    suggestions: matchSuggestions(data),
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
  async function run(input) {
    if (input?.action === "artStatus" || input?.action === "artScan") {
      return artworkRequest(db, null, input);
    }
    if (input?.action === "trackStatus" || input?.action === "trackScan") {
      return trackScanRequest(db, input);
    }
    if (input?.action === "genreStatus" || input?.action === "genreScan") {
      return genreScanRequest(db, input);
    }
    requireValid(
      [
        "overview",
        "plays",
        "tracks",
        "destinations",
        "albumMatches",
        "songAlbums",
        "matchTracks",
        "genres",
        "artAlbums",
        "artSources",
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
    if (action === "artAlbums" || action === "artSources")
      return artworkRequest(db, data, input);
    if (action === "genres") return listGenres(data, input);
    if (action === "tracks") return listSongs(data, input);
    if (action === "matchTracks") return matchTracks(data, input);
    if (action === "songAlbums") return listSongAlbums(data, input);
    if (action === "albumMatches") return listAlbumMatches(data, input);
    if (action === "destinations")
      return listDestinations(
        data,
        input,
        input.suggestFor === undefined
          ? undefined
          : suggestedAlbum(data, input.suggestFor),
      );
    const inputChange =
      action === "undo"
        ? { kind: "toggle", id: state.changes[0]?.id, active: false }
        : input.change;
    requireValid(inputChange && typeof inputChange.kind === "string");
    let history, item, batch;
    const toggling = inputChange.kind === "toggle";
    if (toggling) {
      history = toggle(state.history, inputChange);
      item = state.history.find((c) => c.id === inputChange.id);
    } else {
      switch (inputChange.kind) {
        case "genre":
          item = genreChange(data, inputChange);
          break;
        case "artwork":
          item = artworkChange(data, inputChange);
          break;
        case "songAlbums":
          item = songAlbumChanges(data, inputChange);
          break;
        case "track":
          item = songChange(data, inputChange);
          break;
        case "groupMatches":
          batch = albumGroups(data, inputChange);
          item = batch[0];
          break;
        case "assignments":
          throw new SubmissionError(
            409,
            "Reload Match albums to preview editable groups.",
          );
        case "matches":
          item = matchChange(data, inputChange);
          break;
        case "regroup":
          item = editGroup(managedGroups(data, state), inputChange);
          break;
        default:
          item = changeFor(data.rows, people, inputChange);
      }
      // Artwork rules are independent. Never copy a manually chosen or
      // borrowed cover into an unrelated album or song correction.
      const ctx = data[basis];
      if (ctx && ["albums", "track", "songAlbums"].includes(item.kind)) {
        const edits = item.decisions ?? batch ?? [item];
        const images = new Map();
        for (const { target } of edits)
          if (target)
            images.set(
              target,
              ctx.editions.get(target)?.details?.image ??
                ctx.catalog?.get(target)?.image ??
                null,
            );
        if ([...images.values()].includes(null))
          for (const row of ctx.original.rows) {
            if (!row.image) continue;
            const key = albumKey(row);
            if (images.get(key) === null) images.set(key, row.image);
          }
        for (const edit of edits)
          if (edit.target) edit.image = images.get(edit.target);
      }
      const edits = batch ?? [item];
      const at = new Date().toISOString();
      for (const edit of edits) Object.assign(edit, { id: randomUUID(), at });
      history = [...edits, ...state.history];
      if (item.kind === "albums" || item.kind === "regroup")
        groupPlan([...edits, ...state.changes]);
    }
    if (
      action === "preview" ||
      (!toggling && (item.kind === "albums" || item.kind === "regroup"))
    ) {
      const preview = impactPreview(
        data,
        history,
        item,
        toggling ? inputChange : null,
        batch,
      );
      if (action === "preview") return preview;
      if (!batch) item.count = preview.count;
    }
    await save(db, version, history);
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
