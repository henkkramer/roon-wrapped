import { albumKey, basis } from "./core.mjs";
import { projectLibrary } from "./corrections.mjs";
import { groupPlan, needsMatch } from "./grouping.mjs";
import { SubmissionError } from "./submission.mjs";

// A disabled rule keeps its ID and original position. An older installation
// that only knows active rule kinds will also ignore a disabled rule.
export function readJournal({ version, changes }) {
  const history = changes.map((c) =>
    c.kind === "inactive"
      ? { ...c.rule, active: false, toggledAt: c.toggledAt }
      : c,
  );
  return {
    version,
    history,
    changes: history.filter((c) => c.active !== false),
  };
}
export function encodeJournal(history) {
  return history.map((c) => {
    if (c.active !== false) return c;
    const { active, toggledAt, ...rule } = c;
    return { kind: "inactive", rule, toggledAt };
  });
}
const groupEdit = (c) => c.kind === "albums" || c.kind === "regroup";
function validateGroups(history) {
  groupPlan(history.filter((c) => c.active !== false && groupEdit(c)));
}
export function toggle(history, { id, active }) {
  const item = history.find((c) => c.id === id);
  if (
    !item ||
    typeof active !== "boolean" ||
    active === (item.active !== false)
  )
    throw new SubmissionError(400, "Choose an available undo or redo action.");
  const next = history.map((c) =>
    c === item ? { ...c, active, toggledAt: new Date().toISOString() } : c,
  );
  if (groupEdit(item)) validateGroups(next);
  return next;
}

const sourceAlbum = (key) => JSON.parse(key)[0];
function editionsOf(c) {
  switch (c.kind) {
    case "profile":
      return [];
    case "track":
      return [sourceAlbum(c.source), c.target];
    case "songAlbums":
    case "assignments":
    case "matches":
      return c.decisions.flatMap((d) => [sourceAlbum(d.source), d.target]);
    case "regroup":
      return c.before;
    case "albums":
      return [c.target, ...c.sources];
    default:
      return [c.target];
  }
}

export function changeLog(data, history) {
  const original = data[basis]?.original.rows ?? data.rows;
  const byId = new Map(original.map((r) => [r.id, r]));
  const albums = Map.groupBy(original, albumKey);
  const grouping = history.filter(groupEdit);
  const touched = new Map();
  for (const rule of grouping)
    if (rule.active !== false)
      for (const id of editionsOf(rule))
        touched.set(id, (touched.get(id) ?? 0) + 1);
  return history.map((c) => {
    // The browser receives searchable credits, never the rule payload or
    // the profile reassignment's private timestamp identifiers.
    const terms = new Set([c.label, c.album, c.artist, c.track, c.genre]);
    function add(row) {
      if (!row) return;
      terms.add(row.album);
      terms.add(row.artist);
      terms.add(row.profile);
    }
    for (const decision of c.decisions ?? []) {
      add(decision);
      terms.add(decision.track);
      terms.add(decision.label);
      terms.add(decision.sourceTrack);
    }
    for (const key of new Set(editionsOf(c)))
      for (const r of albums.get(key) ?? []) add(r);
    for (const id of c.ids ?? []) add(byId.get(id));
    for (const [name] of c.people ?? []) terms.add(name);
    let blocked;
    // Independent groups do not require a replay. Redoing a membership
    // edit always requires the original group to still exist.
    const overlaps =
      groupEdit(c) &&
      editionsOf(c).some(
        (id) => (touched.get(id) ?? 0) > (c.active === false ? 0 : 1),
      );
    if (overlaps || (c.kind === "regroup" && c.active === false)) {
      try {
        toggle(grouping, { id: c.id, active: c.active === false });
      } catch (e) {
        if (!(e instanceof SubmissionError)) throw e;
        blocked = e.message;
      }
    }
    return {
      id: c.id,
      label: c.label,
      at: c.at,
      count: c.count,
      kind: c.kind,
      active: c.active !== false,
      toggledAt: c.toggledAt,
      blocked,
      keywords: [...terms].filter(Boolean).join(" "),
    };
  });
}

function relatedEdits(item, changes, affected) {
  const keys = new Set(editionsOf(item));
  const sources = new Set(
    item.kind === "track"
      ? [item.source]
      : item.decisions?.map((d) => d.source),
  );
  return changes.filter((c) => {
    if (c.id === item.id) return false;
    if (c.kind === "profile") return c.ids.some((id) => affected.has(id));
    if (item.kind === "profile") return false;
    if (sources.size && c.kind === "track") return sources.has(c.source);
    if (
      sources.size &&
      ["matches", "assignments", "songAlbums"].includes(c.kind)
    )
      return c.decisions.some((d) => sources.has(d.source));
    return editionsOf(c).some((id) => id && keys.has(id));
  });
}

export function impactPreview(data, history, item, operation, batch) {
  // Preview the entire batch in one projection. The journal keeps a separate
  // entry for each main edition so one group can be undone independently.
  if (batch?.length > 1)
    item = {
      kind: "albums",
      target: batch[0].target,
      sources: batch.flatMap(editionsOf).slice(1),
      count: batch.reduce((n, g) => n + g.count, 0),
      label: "Group editions under " + batch.length + " main albums",
    };
  const label = operation
    ? (operation.active ? "Redo · " : "Undo · ") + item.label
    : item.label;
  const base = data[basis]?.original;
  if (!base) return { label, count: item.count };
  const active = history.filter((c) => c.active !== false);
  const projected = projectLibrary(base, active);
  const byId = new Map(projected.rows.map((r) => [r.id, r]));
  const affected = new Set();
  const byTarget = new Map(batch?.map((g) => [g.target, g]));
  for (const group of byTarget.values()) group.count = 0;
  const members = new Set(groupEdit(item) ? editionsOf(item) : []);
  const impact = {
    albums: 0,
    tracks: 0,
    genres: 0,
    profiles: 0,
    artwork: 0,
    autoMatched: 0,
    unmatched: 0,
    related: [],
    warnings: [],
  };
  for (const old of data.rows) {
    const row = byId.get(old.id);
    if (!row)
      throw new SubmissionError(
        409,
        "Reload the history before changing this selection.",
      );
    const fields = {
      albums: albumKey(old) !== albumKey(row) || old.album !== row.album,
      tracks:
        old.trackId !== row.trackId ||
        old.track !== row.track ||
        old.artist !== row.artist,
      genres: old.genre !== row.genre,
      profiles: old.profile !== row.profile || old.profileId !== row.profileId,
      artwork: (old.image ?? null) !== (row.image ?? null),
    };
    for (const key in fields) if (fields[key]) impact[key]++;
    if (
      Object.values(fields).some(Boolean) ||
      !!old.reviewed !== !!row.reviewed ||
      !!old.grouped !== !!row.grouped ||
      !!old.unmatchedEdition !== !!row.unmatchedEdition ||
      needsMatch(old) !== needsMatch(row) ||
      !!old.approvedMatch !== !!row.approvedMatch ||
      !!old.autoMatched !== !!row.autoMatched
    ) {
      affected.add(row.id);
      const group = byTarget.get(albumKey(row));
      if (group) group.count++;
    }
    if (
      affected.has(row.id) ||
      members.has(albumKey(row)) ||
      members.has(albumKey(old))
    ) {
      if (row.autoMatched) impact.autoMatched++;
      if (needsMatch(row)) impact.unmatched++;
    }
  }
  const related = relatedEdits(
    item,
    batch ? active.slice(batch.length) : active,
    affected,
  );
  impact.related = related.map((c) => c.label);
  if (groupEdit(item)) {
    const edits = related.filter(
      (c) =>
        (c.kind === "track" && !c.keep) ||
        c.kind === "songAlbums" ||
        (!batch && c.kind === "assignments"),
    ).length;
    if (edits)
      impact.warnings.push(
        edits +
          " manual song " +
          (edits === 1 ? "correction stays" : "corrections stay") +
          " saved. Check the linked songs against the main edition.",
      );
    if (related.some((c) => c.kind === "matches"))
      impact.warnings.push(
        "Approved and declined song matches apply only while the same album link or main edition is in use.",
      );
  }
  if (operation && !affected.size)
    impact.warnings.push(
      "No plays would change right now. A newer edit may take priority, or the original item may be unavailable.",
    );
  return {
    label,
    count: operation || groupEdit(item) ? affected.size : item.count,
    impact,
  };
}
