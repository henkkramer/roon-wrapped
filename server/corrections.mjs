import { albumKey, basis } from "./core.mjs";
import { groupPlan } from "./grouping.mjs";
import { songMapper, rememberSong } from "./track-review.mjs";
import { linkGroupedSongs } from "./track-links.mjs";
import { withGenres } from "./genre-review.mjs";
import { applyArtwork } from "./artwork.mjs";
import { catalogFor } from "./catalog.mjs";
import { relinkArchived } from "./edition-links.mjs";

// Loom can replace a track key (and hence a play ID) on a re-index.
// Use the original stored finish time even when working with prepared rows.
export function moment(row) {
  const at = row.endedAt ?? row.at;
  return row.sourceScope && at && Number.isFinite(row.seconds)
    ? JSON.stringify([row.sourceScope, at, row.seconds])
    : null;
}

export function uniqueIndex(rows, keyOf, valueOf) {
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

// Only the projected target follows a group. Dissolving the group restores
// a genre or cover choice to its original edition.
function followGroup(changes, aliases) {
  return changes.map((c) => {
    const edition =
      (c.kind === "genre" || c.kind === "artwork") && aliases.get(c.target);
    return edition ? { ...c, target: edition.target } : c;
  });
}

function correctSongs(rows, changes) {
  const mapSong = songMapper(changes);
  const profiles = assignments(rows, changes);
  return rows.map((original) => {
    const profile = profiles.get(original.id);
    return mapSong(profile ? { ...original, ...profile } : original);
  });
}

function combine(mapped, changes, editions, info, aliases) {
  const grouped = aliases.size
    ? linkGroupedSongs(mapped, aliases, editions, changes)
    : mapped;
  return withGenres(grouped, changes, info);
}

export function applyCorrections(rows, corrections, editions = [], info) {
  const changes = corrections?.changes ?? [];
  const { aliases } = groupPlan(changes);
  return combine(
    correctSongs(rows, changes),
    followGroup(changes, aliases),
    editions,
    info,
    aliases,
  );
}

// Keep the original snapshot private to this report. A preview uses precisely
// the same projection as a reload, without touching Roon or copying play history
// into the journal. Symbols survive prepare() but never enter a JSON response.
export function projectLibrary(original, changes) {
  const { rows, editions, owned, info, ...data } = original;
  const plan = groupPlan(changes);
  const { groups, aliases } = plan;
  const rules = followGroup(changes, aliases);
  let input = rows;
  if (owned) {
    const manual = new Set([...groups.keys(), ...aliases.keys()]);
    const linked = relinkArchived(rows, editions, owned, manual);
    input = linked.map((r, i) => rememberSong(rows[i], r));
  }
  const mapped = correctSongs(input, rules);
  const history = combine(
    mapped,
    rules,
    editions ?? data.tracklists,
    info,
    aliases,
  );
  if (editions) {
    const relevant = new Set([...owned, ...history.map(albumKey)]);
    for (const source of aliases.keys()) relevant.delete(source);
    const known = editions.filter((e) => relevant.has(e.key));
    data.catalog = catalogFor(known, owned);
    data.tracklists = new Map(
      known
        .filter((e) => e.verified && e.tracks?.length === e.expected)
        .map(({ key, details, ...edition }) => [key, edition]),
    );
  } else if (aliases.size) {
    data.catalog = new Map(data.catalog);
    data.tracklists = new Map(data.tracklists);
    for (const source of aliases.keys()) {
      data.catalog.delete(source);
      data.tracklists.delete(source);
    }
  }
  const result = applyArtwork({ ...data, rows: history }, rules);
  result[basis] = {
    original,
    plan,
    rows: mapped,
    owned,
    catalog: original.catalog,
    editions: editions
      ? new Map(editions.map((e) => [e.key, e]))
      : (original.tracklists ?? new Map()),
  };
  return result;
}
