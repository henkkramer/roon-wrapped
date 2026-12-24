import { albumKey } from "./core.mjs";
import { verified } from "./edition-tracks.mjs";

export const habitOptions = ["panel", "query", "page", "albumId", "window"];
const fold = (text) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const position = (album, r) =>
  r.unmatchedEdition ? undefined : album.positions.get(r.trackId);

// Identify boundaries in the actual listener stream before looking at filters.
// Otherwise hiding an intervening track could turn two visits into one, invent
// a pair, or make a middle track look like an opener.
function visitsFor(ctx, albums, selected, panel) {
  const previous = new Map();
  for (const session of ctx.sessions) {
    const rows = session.rows;
    const linked = new Set();
    for (let i = 0, j; i < rows.length; i = j) {
      const first = rows[i];
      j = i + 1;
      while (j < rows.length && rows[j].albumId === first.albumId) j++;
      const a = albums.get(first.albumId);
      if (!a) continue;
      const visit = rows.slice(i, j),
        last = visit.at(-1);
      const stream = JSON.stringify([
        first.profileId ?? first.profile,
        first.albumId,
        first.zone ?? null,
      ]);
      // Ties at either edge can also change the order within this visit.
      const certain = visit.every(
        (r, k) =>
          r.seconds != null &&
          r.ms !== rows[i + k - 1]?.ms &&
          r.ms !== rows[i + k + 1]?.ms,
      );
      if (!certain) {
        a.uncertain += visit.filter((r) => selected.has(r.id)).length;
        previous.delete(stream);
        continue;
      }
      const start = position(a, first);
      if (panel === 97 && start != null && selected.has(first.id)) {
        (a.entries[start].starts ??= []).push(first);
        a.score++;
      }
      if (panel === 100) {
        const prior = previous.get(stream);
        if (
          prior &&
          start != null &&
          start > 0 &&
          prior.day < first.day &&
          prior.ms + prior.seconds * 1000 <= first.ms &&
          position(a, prior) === start - 1 &&
          selected.has(prior.id) &&
          selected.has(first.id)
        ) {
          a.bridges.push([prior, first]);
          a.score++;
        }
        // An overlapping visit cannot establish a clear return order.
        if (prior && prior.ms + prior.seconds * 1000 > first.ms)
          previous.delete(stream);
        else previous.set(stream, last);
      }
      if (panel !== 99 && panel !== 101) continue;
      for (const [k, r] of visit.entries()) {
        const at = position(a, r);
        if (at == null || !selected.has(r.id)) continue;
        const before = k ? position(a, visit[k - 1]) : null;
        const after = k < visit.length - 1 ? position(a, visit[k + 1]) : null;
        if (
          panel === 99 &&
          before != null &&
          Math.abs(before - at) > 1 &&
          selected.has(visit[k - 1].id)
        ) {
          const key = JSON.stringify([a.id, before, at]);
          if (linked.has(key)) continue;
          linked.add(key);
          const pair = a.pairs.get(key) ?? { from: before, to: at, plays: [] };
          pair.plays.push(visit[k - 1], r);
          if (pair.plays.length >= 4) a.score++;
          a.pairs.set(key, pair);
        }
        if (panel === 101) {
          const entry = a.entries[at];
          if (visit.length === 1) {
            (entry.alone ??= []).push(r);
            a.score++;
          } else if (before === at - 1 && after === at + 1)
            (entry.between ??= []).push(r);
          else (entry.other ??= []).push(r);
        }
      }
    }
  }
}

function discovery(ctx, a, selectedOnly) {
  const rows = selectedOnly
    ? a.rows
    : ctx.indexes.album
        .get(a.id)
        .filter(
          (r) =>
            r.day <= ctx.to &&
            (!ctx.filters.profile ||
              ctx.filters.profile === "all" ||
              r.profile === ctx.filters.profile),
        );
  const seen = new Set(),
    days = new Set(),
    steps = [];
  for (const r of rows) {
    const index = position(a, r);
    if (index == null) continue;
    days.add(r.day);
    if (seen.has(index)) continue;
    seen.add(index);
    if (steps.at(-1)?.ms !== r.ms)
      steps.push({
        ms: r.ms,
        day: r.day,
        visit: days.size,
        rows: [],
        tracks: [],
      });
    const step = steps.at(-1);
    step.tracks.push(a.entries[index].title);
    step.rows.push(r);
    step.reached = seen.size;
    if (seen.size === a.entries.length) break;
  }
  return {
    selectedOnly,
    days: days.size,
    steps: steps.map(({ rows, ms, ...step }) => ({
      ...step,
      evidence: ctx.evidence("New tracks · " + step.day, rows),
    })),
  };
}

function details(ctx, a, panel, options) {
  const proof = (label, rows) => ctx.evidence(a.label + " · " + label, rows);
  const album = {
    id: a.id,
    label: a.label,
    artist: a.artist,
    image: a.image,
    count: a.rows.length,
    excluded: a.rows.filter((r) => position(a, r) == null).length,
    uncertain: a.uncertain,
    evidence: proof("Selected plays", a.rows),
    tracks: a.entries.map(({ title, disc, number }) => ({
      title,
      disc,
      number,
    })),
  };
  if (panel === 97)
    return {
      ...album,
      kind: 97,
      starts: a.entries.map(({ title, starts = [] }) => ({
        count: starts.length,
        evidence: proof("Starting on " + title, starts),
      })),
    };
  if (panel === 98)
    return {
      ...album,
      kind: 98,
      ...discovery(ctx, a, options.window === "selection"),
    };
  if (panel === 99)
    return {
      ...album,
      kind: 99,
      pairs: [...a.pairs.values()]
        .filter((p) => p.plays.length >= 4)
        .sort((a, b) => b.plays.length - a.plays.length)
        .map(({ from, to, plays }) => ({
          from,
          to,
          count: plays.length / 2,
          evidence: proof(
            a.entries[from].title + " → " + a.entries[to].title,
            plays,
          ),
        })),
    };
  if (panel === 100)
    return {
      ...album,
      kind: 100,
      bridges: a.bridges.map(([left, right]) => ({
        profile: left.profile,
        from: left.day,
        to: right.day,
        index: position(a, right),
        evidence: proof("Picked up on " + right.day, [left, right]),
      })),
    };
  const portion = (title, rows = []) => ({
    count: rows.length,
    evidence: proof(title, rows),
  });
  return {
    ...album,
    kind: 101,
    escapes: a.entries.map(({ title, alone, between, other }) => ({
      alone: portion(title + " on its own", alone),
      between: portion(title + " between neighbors", between),
      other: portion(title + " in another sequence", other),
    })),
  };
}

export function albumHabits(ctx, options = {}) {
  const panel = [97, 98, 99, 100, 101].includes(+options.panel)
    ? +options.panel
    : 97;
  const query = (options.query || "").trim().slice(0, 120),
    needle = fold(query);
  const albums = new Map();
  const byAlbum = Map.groupBy(ctx.rows, albumKey);
  let unavailable = 0;
  for (const [id, rows] of byAlbum) {
    const { album: label, artist, image } = rows[0];
    const list = ctx.tracklists.get(id);
    if (!list || list.expected < 2 || !verified(list)) {
      unavailable++;
      continue;
    }
    const positions = new Map(list.tracks.map((t, i) => [t.trackId, i]));
    const eligible = rows.filter(
      (r) =>
        !r.unmatchedEdition && r.albumId === id && positions.has(r.trackId),
    );
    if (!eligible.length) {
      unavailable++;
      continue;
    }
    if (!fold(label + " " + artist).includes(needle)) continue;
    const entries = list.tracks.map((t) => ({
      title: t.title,
      disc: t.disc,
      number: t.number,
    }));
    albums.set(id, {
      id,
      label,
      artist,
      image,
      rows,
      positions,
      entries,
      pairs: new Map(),
      bridges: [],
      uncertain: 0,
      score: panel === 98 ? new Set(eligible.map((r) => r.trackId)).size : 0,
    });
  }
  if (panel !== 98 && albums.size)
    visitsFor(ctx, albums, new Set(ctx.rows.map((r) => r.id)), panel);
  const sorted = [...albums.values()].sort(
    (a, b) =>
      b.score - a.score ||
      b.rows.length - a.rows.length ||
      a.id.localeCompare(b.id),
  );
  const pages = Math.max(1, Math.ceil(sorted.length / 7));
  const index = sorted.findIndex((a) => a.id === options.albumId);
  const page =
    index >= 0
      ? Math.floor(index / 7) + 1
      : Math.min(pages, Math.max(1, parseInt(options.page, 10) || 1));
  const items = sorted.slice((page - 1) * 7, page * 7);
  const active = sorted[index] ?? items[0];
  return {
    panel,
    query,
    page,
    pages,
    unavailable,
    total: sorted.length,
    items: items.map(({ id, label, artist, image, rows, score }) => ({
      id,
      label,
      artist,
      image,
      count: rows.length,
      score,
    })),
    album: active ? details(ctx, active, panel, options) : null,
  };
}
