import { pendingAssigned } from "./track-links.mjs";
import { albumKey } from "./core.mjs";
import { SubmissionError } from "./submission.mjs";

// Reconstruct groups in edit order. A membership edit replaces one particular
// set, so switching A → B back to A can never create a pair of aliases.
export function groupPlan(changes) {
  const groups = new Map(),
    aliases = new Map();
  function install(keys, main, change) {
    if (keys.length < 2) return;
    const sources = keys.filter((key) => key !== main);
    const group = {
      target: main,
      album: change.album,
      image: change.image,
      sources,
    };
    groups.set(main, group);
    for (const key of sources) aliases.set(key, group);
  }
  for (let i = changes.length - 1; i >= 0; i--) {
    const c = changes[i];
    if (c.kind === "albums") {
      const selected = [c.target, ...c.sources];
      if (selected.some((id) => aliases.has(id))) conflict(c);
      const keys = selected.flatMap((id) => [
        id,
        ...(groups.get(id)?.sources ?? []),
      ]);
      for (const id of selected) groups.delete(id);
      install(keys, c.target, c);
    } else if (c.kind === "regroup") {
      const group = groups.get(c.target);
      const before = new Set(c.before);
      if (
        !group ||
        before.size !== group.sources.length + 1 ||
        ![c.target, ...group.sources].every((k) => before.has(k))
      )
        conflict(c);
      for (const id of group.sources) aliases.delete(id);
      groups.delete(c.target);
      install(c.members, c.main, c);
    }
  }
  return { groups, aliases };
}

function conflict(c) {
  throw new SubmissionError(
    400,
    "This would conflict with “" +
      c.label +
      "”. Undo that group edit first or restore the group it used.",
  );
}

export function groupSummary(data, context) {
  const { groups } = context.plan;
  if (!groups.size) return [];
  const original = Map.groupBy(context.rows, albumKey);
  const current = Map.groupBy(data.rows, albumKey);
  return [...groups.values()]
    .map((group) => {
      const { target } = group;
      const members = [target, ...group.sources].map((id) => {
        const rows = original.get(id) ?? [];
        const first = rows[0] ?? current.get(id)?.[0];
        const list = context.editions.get(id);
        const meta = list?.details ?? context.catalog?.get(id);
        return {
          id,
          album: meta?.album || first?.album || group.album,
          artist: meta?.artist || first?.artist || "Unknown artist",
          image: meta?.image || first?.image || null,
          tracks: new Set(rows.map((r) => r.trackId)).size,
          count: rows.length,
          verified: !!list?.verified && list.tracks?.length === list.expected,
          expected: list?.expected ?? null,
          release: meta?.release ?? first?.release ?? null,
          archived: !!rows.length && rows.every((r) => r.archived),
          inLibrary: context.owned?.has(id) ?? !!meta?.inLibrary,
          example: rows[0]?.track,
        };
      });
      const combined = current.get(target) ?? [];
      return {
        target,
        album: members[0].album,
        artist: members[0].artist,
        count: combined.length,
        members,
        matched: combined.filter(
          (r) =>
            r.autoMatched ||
            r.approvedMatch ||
            (r.grouped && !r.unmatchedEdition),
        ).length,
        unmatched: combined.filter(needsMatch).length,
      };
    })
    .sort((a, b) => b.count - a.count);
}

export const needsMatch = (r) =>
  pendingAssigned(r) ||
  !!(
    r.grouped &&
    r.unmatchedEdition &&
    !r.reviewed &&
    !r.autoMatched &&
    !r.approvedMatch
  );

export function editGroup(groups, input) {
  const { target, main, members } = input;
  const group = groups.find((g) => g.target === target);
  if (!group || !Array.isArray(members))
    throw new SubmissionError(400, "Choose an existing album group.");
  const byId = new Map(group.members.map((m) => [m.id, m]));
  if (
    members.length === 1 ||
    new Set(members).size !== members.length ||
    members.some((id) => !byId.has(id)) ||
    (members.length && !members.includes(main))
  )
    throw new SubmissionError(
      400,
      "Keep at least two editions including the main one, or dissolve this group.",
    );
  if (members.length === byId.size && main === target)
    throw new SubmissionError(
      400,
      "Choose another main edition or remove an edition.",
    );
  const next = members.length ? byId.get(main) : null;
  const label = !next
    ? "Dissolve group"
    : target !== main
      ? "Change main edition"
      : "Remove editions";
  return {
    kind: "regroup",
    target,
    main: next?.id ?? null,
    members,
    before: [...byId.keys()],
    album: next?.album ?? group.album,
    image: next?.image ?? null,
    label: label + " · " + group.album + " by " + group.artist,
    count: group.count,
  };
}
