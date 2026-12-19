import { createHash } from "node:crypto";
import { albumKey, dayMs, matches, measures } from "./core.mjs";

import { orderedAlbums, verifiedEdition } from "./records.mjs";

export const crateOptions = [
  "panel",
  "find",
  "cratePage",
  "deal",
  "decade",
  "mood",
  "minutes",
  "season",
  "shelfGenre",
  "listener",
  "monthOfPicks",
  "pick",
  "allLinks",
];

const monthOf = (r) => r.day.slice(0, 7);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const normalize = (s) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const byCount = (a, b) => b.length - a.length;
const byTitle = (a, b) =>
  a.title.localeCompare(b.title, "en") || a.id.localeCompare(b.id, "en");
const byPlays = (a, b) => byCount(a.selected, b.selected) || byTitle(a, b);
const byNeglect = (a, b) =>
  (a.past.at(-1)?.ms ?? -Infinity) - (b.past.at(-1)?.ms ?? -Infinity) ||
  byTitle(a, b);
function monthsBefore(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return iso(
    Date.UTC(
      y,
      m - 1 - n,
      Math.min(d, new Date(Date.UTC(y, m - n, 0)).getUTCDate()),
    ),
  );
}
function favorite(ctx, plays) {
  const [top, next] = [...Map.groupBy(plays, (r) => r.trackId).values()].sort(
    byCount,
  );
  return {
    title: top[0].track,
    id: top[0].trackId,
    count: top.length,
    tied: top.length === next?.length,
    evidence: ctx.evidence(top[0].track, top),
  };
}
function tracklist(ctx, id, plays) {
  return verifiedEdition(ctx, id, plays) ? ctx.tracklists.get(id).tracks : null;
}

// Keep unfiltered profile history alongside selected plays. A genre, calendar or
// song filter should never make a well-known record look untouched.
function library(ctx) {
  const map = new Map();
  if (ctx.from > ctx.to) return map;
  const selected = Map.groupBy(ctx.rows, albumKey);
  const past = Map.groupBy(
    ctx.history.filter((r) => r.day <= ctx.to),
    albumKey,
  );
  const catalog = ctx.catalog ?? new Map();
  const { artist, genre, album, primaryGenre, trackId, zone } = ctx.filters;
  const scope = { artist, genre, album, primaryGenre, trackId, zone };
  const ids = new Set([...past.keys(), ...catalog.keys()]);
  for (const id of ids) {
    const meta = catalog.get(id) || {};
    const history = past.get(id) || [],
      row = history[0];
    const title = meta.album || row?.album;
    if (!id || !title) continue;
    const artist = meta.artist || row?.artist || "Unknown artist";
    const genres = meta.genres?.length
      ? meta.genres
      : row?.genres || (row?.genre ? [row.genre] : []);
    const eligible = row
      ? history.some((r) => matches(r, scope))
      : matches({ albumId: id, artist, genres, genre: genres[0] }, scope);
    map.set(id, {
      id,
      title,
      artist,
      genres,
      meta,
      eligible,
      image: meta.image || row?.image || null,
      release: meta.release || row?.release || null,
      selected: selected.get(id) || [],
      past: history,
    });
  }
  return map;
}
function cover(ctx, a, plays = a.selected) {
  return {
    id: a.id,
    title: a.title,
    artist: a.artist,
    image: a.image,
    release: a.release,
    count: plays.length,
    last: plays.at(-1)?.day,
    evidence: ctx.evidence(a.title, plays),
  };
}
function shelf(opt, choices, render, size = 6) {
  const total = choices.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const page = /^[1-9]\d*$/.test(opt.cratePage)
    ? Math.min(Number(opt.cratePage), pages)
    : 1;
  return {
    page,
    pages,
    total,
    items: choices.slice((page - 1) * size, page * size).map(render),
  };
}
// A draw must be repeatable for evidence links and browser history.
function draw(list, seed, key) {
  return list
    .map((a) => [
      createHash("sha256")
        .update(seed + "|" + key(a))
        .digest("hex"),
      a,
    ])
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, a]) => a);
}
function trap({ ctx, opt, selected }) {
  // A drill-down to one track must not turn every record into a 100% hit.
  const scope = { ...ctx.filters, trackId: undefined };
  const choices = [];
  for (const a of selected) {
    const rows = ctx.filters.trackId
      ? a.past.filter((r) => matches(r, scope))
      : a.selected;
    const groups = Map.groupBy(rows, (r) => r.trackId);
    const top = [...groups.values()].sort(byCount)[0];
    const share = top.length / rows.length;
    if (share < 0.8 || !a.selected.some((r) => r.trackId === top[0].trackId))
      continue;
    const list = tracklist(ctx, a.id, a.past);
    if (list?.length === 1) continue;
    choices.push({ a, rows, groups, top, share, list });
  }
  choices.sort(
    (a, b) =>
      Number(!!b.list) - Number(!!a.list) ||
      byCount(a.top, b.top) ||
      byPlays(a.a, b.a),
  );
  return shelf(opt, choices, ({ a, rows, groups, top, share, list }) => ({
    ...cover(ctx, a, rows),
    share,
    hit: favorite(ctx, rows),
    flip: list
      ?.filter((t) => t.trackId !== top[0].trackId)
      .map((t) => {
        const rows = groups.get(t.trackId) || [];
        return {
          title: t.title,
          count: rows.length,
          evidence: ctx.evidence(t.title, rows),
        };
      })
      .sort((a, b) => a.count - b.count)
      .slice(0, 3),
  }));
}

function runs(ctx) {
  return orderedAlbums(ctx, ctx.indexes.album);
}
function second({ ctx, opt, eligible, profile }) {
  const ordered = runs(ctx),
    cutoff = monthsBefore(ctx.to, 6),
    choices = [];
  for (const a of eligible) {
    const full = ordered
      .get(a.id)
      ?.complete.filter((run) => !profile || run[0].profile === profile);
    if (full?.length === 1 && full[0].at(-1).day <= cutoff)
      choices.push({ a, rows: full[0] });
  }
  choices.sort((a, b) => a.rows[0].ms - b.rows[0].ms);
  return {
    cutoff,
    ...shelf(opt, choices, ({ a, rows }) => ({
      ...cover(ctx, a, a.past),
      run: {
        day: rows[0].day,
        listener: rows[0].profile,
        laterDay:
          a.past.at(-1).ms > rows.at(-1).ms ? a.past.at(-1).day : undefined,
        count: rows.length,
        evidence: ctx.evidence("Only ordered run · " + a.title, rows),
      },
    })),
  };
}
function lucky({ ctx, opt, selected }) {
  const era = (a) => (a.release ? Math.floor(a.release / 10) * 10 : null);
  const decades = [...new Set(selected.map(era).filter(Boolean))].sort(
    (a, b) => a - b,
  );
  const decade = decades.includes(Number(opt.decade))
    ? Number(opt.decade)
    : null;
  const mood = ["familiar", "adventure"].includes(opt.mood) ? opt.mood : "any";
  let pool = selected.filter((a) => !decade || era(a) === decade).sort(byPlays);
  if (mood === "adventure") pool.reverse();
  if (mood !== "any")
    pool = pool.slice(0, Math.max(3, Math.ceil(pool.length / 2)));
  const deal = draw(pool, opt.deal || ctx.asOf, (a) => a.id).slice(0, 3);
  return {
    decades,
    decade,
    mood,
    ...shelf({}, deal, (a) => {
      const peak = [...Map.groupBy(a.selected, monthOf).values()].sort(
        byCount,
      )[0];
      return {
        ...cover(ctx, a),
        peak: monthOf(peak[0]),
        peakCount: peak.length,
        genre: a.genres[0],
        decade: era(a),
        peakEvidence: ctx.evidence(a.title + " · busiest month", peak),
      };
    }),
  };
}
function pair({ ctx, opt, albums, selected }) {
  const ids = new Set(ctx.rows.map((r) => r.id));
  const next = new Map();
  for (const { rows } of ctx.sessions) {
    const seen = new Set();
    for (let i = 1; i < rows.length; i++) {
      const x = rows[i - 1],
        y = rows[i];
      if (
        !ids.has(x.id) ||
        !ids.has(y.id) ||
        x.ms === y.ms ||
        rows[i - 2]?.ms === x.ms ||
        rows[i + 1]?.ms === y.ms ||
        !(x.seconds > 0 && y.seconds > 0)
      )
        continue;
      const a = albumKey(x),
        b = albumKey(y);
      if (a === b || !albums.has(a) || !albums.has(b)) continue;
      const key = JSON.stringify([a, b]);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!next.has(a)) next.set(a, new Map());
      const map = next.get(a);
      if (!map.has(b)) map.set(b, []);
      map.get(b).push(x, y);
    }
  }
  const choices = selected
    .filter((a) => next.has(a.id))
    .map((a) => {
      const [[id, forward], second] = [...next.get(a.id)].sort((a, b) =>
        byCount(a[1], b[1]),
      );
      return {
        a,
        forward,
        b: albums.get(id),
        reverse: next.get(id)?.get(a.id) || [],
        tied: second?.[1].length === forward.length,
      };
    })
    .sort((a, b) => byCount(a.forward, b.forward) || byPlays(a.a, b.a));
  return shelf(opt, choices, ({ a, b, forward, reverse, tied }) => ({
    ...cover(ctx, a),
    partner: cover(ctx, b),
    tied,
    forward: {
      count: forward.length / 2,
      evidence: ctx.evidence(a.title + " → " + b.title, forward),
    },
    reverse: {
      count: reverse.length / 2,
      evidence: ctx.evidence(b.title + " → " + a.title, reverse),
    },
  }));
}
function steady({ ctx, opt, selected }) {
  const best = new Map();
  for (const rows of Map.groupBy(ctx.rows, monthOf).values()) {
    const rank = [...Map.groupBy(rows, albumKey)].sort((a, b) =>
      byCount(a[1], b[1]),
    );
    let place = 0;
    for (const [i, [id, plays]] of rank.entries()) {
      if (!i || plays.length !== rank[i - 1][1].length) place = i + 1;
      best.set(id, Math.min(best.get(id) ?? Infinity, place));
    }
  }
  const regulars = selected
    .filter((a) => best.get(a.id) > 5)
    .map((a) => ({ a, months: Map.groupBy(a.selected, monthOf) }))
    .filter((r) => r.months.size >= 9)
    .sort((a, b) => b.months.size - a.months.size || byPlays(a.a, b.a));
  return shelf(opt, regulars, ({ a, months }) => ({
    ...cover(ctx, a),
    best: best.get(a.id),
    months: [...months].map(([month, rows]) => ({
      month,
      count: rows.length,
      evidence: ctx.evidence(a.title + " · " + month, rows),
    })),
  }));
}
function middle({ ctx, opt, albums, finds }) {
  const choices = [];
  const grouped = Map.groupBy(
    [...albums.values()].filter(
      (a) =>
        a.eligible &&
        a.release &&
        a.release <= Number(ctx.to.slice(0, 4)) &&
        (a.selected.length ||
          a.past.length ||
          (a.meta.added && a.meta.added <= ctx.to)),
    ),
    (a) => a.artist,
  );
  for (const records of grouped.values()) {
    records.sort((a, b) => a.release - b.release || byTitle(a, b));
    const first = records.find((a) => a.selected.length),
      last = records.findLast((a) => a.selected.length);
    if (!first || !last || !records.some((a) => finds(a))) continue;
    const inner = records.filter(
      (a) => a.release > first.release && a.release < last.release,
    );
    if (!inner.length) continue;
    const useTime = [first, ...inner, last].every((a) =>
      a.selected.every((r) => r.seconds != null),
    );
    const score = (a) =>
      useTime ? measures(a.selected).seconds : a.selected.length;
    const min = Math.min(...inner.map(score));
    choices.push({ first, last, inner, useTime, min, score });
  }
  choices.sort(
    (a, b) => b.inner.length - a.inner.length || byTitle(a.first, b.first),
  );
  return shelf(
    opt,
    choices,
    ({ first, last, inner, useTime, min, score }) => ({
      ...cover(ctx, first),
      useTime,
      timeline: [first, ...inner, last].map((a) => ({
        ...cover(ctx, a),
        score: score(a),
        lastKnown: a.past.at(-1)?.day,
        missing: a.selected.some((r) => r.seconds == null),
        highlight: a !== first && a !== last && score(a) === min,
      })),
    }),
    3,
  );
}
function minutes({ ctx, opt, eligible }) {
  const budget =
    /^\d+$/.test(opt.minutes) && +opt.minutes >= 1 && +opt.minutes <= 1440
      ? +opt.minutes
      : 38;
  const timed = eligible.filter(
    (a) => Number.isFinite(a.meta.seconds) && a.meta.seconds > 0,
  );
  const fits = timed
    .filter((a) => a.meta.seconds <= budget * 60)
    .sort(byNeglect);
  return {
    budget,
    timed: timed.length,
    shortest:
      !fits.length && timed.length
        ? timed.reduce((n, a) => Math.min(n, a.meta.seconds), Infinity)
        : undefined,
    ...shelf(opt, fits, (a) => ({
      ...cover(ctx, a, a.past),
      source: a.meta.source,
      seconds: a.meta.seconds,
    })),
  };
}
function seasons({ ctx, opt, selected }) {
  const season =
    Number(opt.season) >= 1 &&
    Number(opt.season) <= 12 &&
    Number.isInteger(+opt.season)
      ? +opt.season
      : null;
  const choices = [];
  for (const a of selected) {
    const recurring = [...Map.groupBy(a.selected, (r) => r.month)]
      .filter(
        ([m, rows]) =>
          (!season || season === m) && rows[0].year !== rows.at(-1).year,
      )
      .map(([m, rows]) => ({
        m,
        years: Map.groupBy(rows, (r) => r.year),
        rows,
      }))
      .sort((a, b) => b.years.size - a.years.size || byCount(a.rows, b.rows));
    if (recurring.length) choices.push({ a, months: recurring });
  }
  choices.sort(
    (a, b) =>
      b.months[0].years.size - a.months[0].years.size || byPlays(a.a, b.a),
  );
  return {
    season,
    ...shelf(opt, choices, ({ a, months }) => ({
      ...cover(ctx, a),
      months: months.map(({ m, years }) => ({
        month: m,
        years: [...years].map(([year, rows]) => ({
          year,
          count: rows.length,
          evidence: ctx.evidence(a.title + " · " + monthOf(rows[0]), rows),
        })),
      })),
    })),
  };
}

function credits({ ctx, opt, albums, finds }) {
  // Match contributor IDs. A shared display name alone is not a credit.
  const index = new Map(),
    anchors = [];
  for (const a of albums.values()) {
    const people = new Map();
    for (const credit of a.meta.credits || []) {
      if (!credit.id || !credit.name) continue;
      if (!people.has(credit.id))
        people.set(credit.id, { ...credit, roles: new Set() });
      if (credit.role) people.get(credit.id).roles.add(credit.role);
    }
    for (const person of people.values()) {
      const id = person.id;
      if (!index.has(id)) index.set(id, []);
      const entry = {
        a,
        id,
        name: person.name,
        role: [...person.roles].join(", "),
      };
      if (a.meta.added || a.meta.inLibrary) index.get(id).push(entry);
      if (a.selected.length && finds(a, entry.name + " " + entry.role))
        anchors.push(entry);
    }
  }
  const choices = anchors
    .filter(({ id, a }) => index.get(id).some((e) => e.a !== a))
    .sort((a, b) => byPlays(a.a, b.a) || a.name.localeCompare(b.name));
  return {
    people: new Set(choices.map((c) => c.id)).size,
    ...shelf(opt, choices, ({ id, name, role, a }) => ({
      ...cover(ctx, a),
      source: a.meta.source,
      person: { id, name, role },
      others: index
        .get(id)
        .filter((e) => e.a !== a)
        .sort((a, b) => byNeglect(a.a, b.a))
        .map((other) => ({
          ...cover(ctx, other.a, other.a.past),
          role: other.role,
          source: other.a.meta.source,
        })),
    })),
  };
}
function original({ ctx, opt, albums, selected }) {
  // Only surface collector-supplied candidates. Even exact title and artist
  // with similar length can represent different recordings.
  const links = new Map(),
    alternatives = new Map();
  for (const a of albums.values()) {
    for (const link of a.meta.originals || []) {
      if (
        !link.trackId ||
        !link.originalId ||
        !link.originalTrackId ||
        link.originalId === a.id
      )
        continue;
      const key = JSON.stringify([a.id, link.trackId]),
        target = JSON.stringify([link.originalId, link.originalTrackId]);
      if (links.has(key) && links.get(key) !== target) links.set(key, null);
      else links.set(key, target);
    }
  }
  for (const a of albums.values()) {
    for (const row of a.past) {
      const key = JSON.stringify([a.id, row.trackId]);
      const target = links.get(key) || key;
      if (!alternatives.has(target)) alternatives.set(target, []);
      alternatives.get(target).push(row);
    }
  }
  const choices = [];
  for (const a of selected) {
    for (const [id, plays] of Map.groupBy(a.selected, (r) => r.trackId)) {
      const target = links.get(JSON.stringify([a.id, id]));
      if (!target) continue;
      const [originalId, trackId] = JSON.parse(target);
      const b = albums.get(originalId);
      if (!b) continue;
      const tracks = tracklist(ctx, originalId, b.past);
      const i = tracks?.findIndex((t) => t.trackId === trackId) ?? -1;
      if (i < 0) continue;
      const recordings = alternatives.get(target),
        source = recordings.filter((r) => albumKey(r) === a.id);
      if (opt.allLinks !== "1" && source.length <= recordings.length / 2)
        continue;
      choices.push({ a, b, plays, tracks, i, recordings, source });
    }
  }
  choices.sort((a, b) => byCount(a.plays, b.plays) || byTitle(a.a, b.a));
  return {
    matches: links.size,
    ...shelf(
      opt,
      choices,
      ({ a, b, tracks, i, recordings, source, plays }) => ({
        ...cover(ctx, a, plays),
        sourceCount: source.length,
        sourceEvidence: ctx.evidence(
          "Compilation plays through " + ctx.to + " · " + source[0].track,
          source,
        ),
        source: a.meta.source,
        track: source[0].track,
        recordingCount: recordings.length,
        recordingEvidence: ctx.evidence(
          "Linked copies · " + source[0].track,
          recordings,
        ),
        original: cover(ctx, b, b.past),
        tracklist: tracks.slice(Math.max(0, i - 1), i + 2).map((t) => ({
          title: t.title,
          position: t.disc + "." + t.number,
          highlight: t === tracks[i],
          evidence: ctx.evidence(
            b.title + " · " + t.title,
            b.past.filter((r) => r.trackId === t.trackId),
          ),
        })),
      }),
    ),
  };
}
function lending({ ctx, opt, selected, profile }) {
  const ordered = runs(ctx),
    choices = [];
  const listeners = [...new Set(ctx.all.map((r) => r.profile))].sort();
  const listener =
    profile || (listeners.includes(opt.listener) ? opt.listener : "");
  for (const a of selected) {
    const byProfile = Map.groupBy(
      ctx.indexes.album.get(a.id).filter((r) => r.day <= ctx.to),
      (r) => r.profile,
    );
    const runsBy = Map.groupBy(
      ordered.get(a.id)?.complete || [],
      (run) => run[0].profile,
    );
    for (const sampler of new Set(a.selected.map((r) => r.profile))) {
      const tastes = byProfile.get(sampler);
      if (listener && listener !== sampler) continue;
      const sampled = new Set(tastes.map((r) => r.trackId)).size;
      if (
        sampled > 2 ||
        sampled >= ctx.tracklists?.get(a.id)?.expected ||
        runsBy.has(sampler)
      )
        continue;
      for (const [donor, full] of runsBy) {
        if (donor === sampler || full.length < 2) continue;
        choices.push({
          a,
          donor,
          sampler,
          tastes,
          sampled,
          full,
          plays: byProfile.get(donor),
        });
      }
    }
  }
  choices.sort((a, b) => byCount(a.full, b.full) || byPlays(a.a, b.a));
  return {
    listeners,
    listener,
    ...shelf(
      opt,
      choices,
      ({ a, donor, sampler, tastes, sampled, full, plays }) => ({
        ...cover(ctx, a, tastes),
        donor,
        sampler,
        sampled,
        hit: favorite(ctx, plays),
        runs: full.length,
        runEvidence: ctx.evidence(
          donor + " · ordered runs of " + a.title,
          full.flat(),
        ),
      }),
    ),
  };
}
function sealed({ ctx, opt, albums, finds }) {
  const cutoff = monthsBefore(ctx.to, 12);
  const added = [...albums.values()].filter(
    (a) => a.meta.added && a.meta.added <= ctx.to,
  );
  const rows = ctx.all.filter((r) => r.day <= ctx.to);
  const heard = new Set(rows.map(albumKey));
  // A play without an edition key may belong to any pressing of this title.
  const uncertain = new Set(
    rows.filter((r) => !r.albumId).map((r) => normalize(r.album || "")),
  );
  const notice =
    ctx.libraryNotice ||
    (!rows.length
      ? "No household history is available through this date."
      : null);
  const choices = notice
    ? []
    : added.filter(
        (a) =>
          a.eligible &&
          a.meta.added <= cutoff &&
          !heard.has(a.id) &&
          !uncertain.has(normalize(a.title)) &&
          finds(a),
      );
  const genres = [...new Set(choices.flatMap((a) => a.genres))].sort();
  const genre = genres.includes(opt.shelfGenre) ? opt.shelfGenre : "";
  let pool = choices
    .filter((a) => !genre || a.genres.includes(genre))
    .sort((a, b) => a.meta.added.localeCompare(b.meta.added) || byTitle(a, b));
  if (opt.deal) pool = draw(pool, opt.deal, (a) => a.id);
  return {
    genres,
    genre,
    cutoff,
    indexed: added.length,
    historyStart: rows[0]?.day,
    notice,
    ...shelf(opt, pool, (a, i) => ({
      ...cover(ctx, a),
      added: a.meta.added,
      genres: a.genres,
      source: a.meta.source,
      drawn: !!opt.deal && i === 0 && !(+opt.cratePage > 1),
    })),
  };
}
function thenNow({ ctx, opt, selected }) {
  const choices = [];
  for (const a of selected) {
    const first = monthOf(a.past[0]),
      latest = monthOf(a.selected.at(-1));
    if (first === latest) continue;
    const early = a.past.filter((r) => monthOf(r) === first),
      recent = a.past.filter((r) => monthOf(r) === latest);
    const leaders = (rows) =>
      [...Map.groupBy(rows, (r) => r.trackId).values()].sort(byCount);
    const [x, x2] = leaders(early),
      [y, y2] = leaders(recent);
    const changed =
      x[0].trackId !== y[0].trackId &&
      x2?.length !== x.length &&
      y2?.length !== y.length;
    choices.push({ a, early, recent, changed, first, latest });
  }
  choices.sort(
    (a, b) => Number(b.changed) - Number(a.changed) || byPlays(a.a, b.a),
  );
  return shelf(
    opt,
    choices,
    ({ a, early, recent, changed, first, latest }) => ({
      ...cover(ctx, a),
      changed,
      before: { ...favorite(ctx, early), month: first },
      after: {
        ...favorite(ctx, recent),
        month: latest,
        partial:
          ctx.to.slice(0, 7) === latest &&
          iso(Date.parse(ctx.to) + dayMs).slice(0, 7) === latest,
      },
    }),
  );
}
function challenge({ ctx, opt, albums, eligible }) {
  const start = ctx.from.slice(0, 7),
    end = ctx.to.slice(0, 7);
  const month =
    /^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(opt.monthOfPicks) &&
    opt.monthOfPicks >= start &&
    opt.monthOfPicks <= end
      ? opt.monthOfPicks
      : end;
  const pool = eligible
    .map((a) => ({ ...a, past: a.past.filter((r) => monthOf(r) <= month) }))
    .filter((a) => a.past.length)
    .sort(byNeglect);
  const focus = albums.get(opt.pick);
  const sessions = [];
  if (focus) {
    const ids = new Set(
      focus.past.filter((r) => monthOf(r) === month).map((r) => r.id),
    );
    for (const session of ctx.sessions) {
      const rows = session.rows.filter((r) => ids.has(r.id));
      if (!rows.length) continue;
      const first = rows[0];
      sessions.push({
        id: first.id,
        at: first.at,
        profile: first.profile,
        tracks: [...new Set(rows.map((r) => r.track))],
        evidence: ctx.evidence("Challenge · " + focus.title, rows),
      });
    }
  }
  return {
    month,
    start,
    end,
    sessions: sessions.reverse(),
    ...shelf(opt, pool, (a) => cover(ctx, a, a.past)),
  };
}
const nightOf = (r) =>
  r.hour >= 18 ? r.day : r.hour < 3 ? iso(Date.parse(r.day) - dayMs) : null;
function evening({ ctx, opt, selected }) {
  const nights = Map.groupBy(
    ctx.history.filter((r) => nightOf(r) && r.day <= ctx.to),
    (r) => JSON.stringify([r.profile, nightOf(r)]),
  );
  const choices = [];
  for (const a of selected) {
    const byNight = Map.groupBy(
      a.selected.filter((r) => nightOf(r) && r.seconds > 0),
      (r) => JSON.stringify([r.profile, nightOf(r)]),
    );
    let best;
    for (const [k, rows] of byNight) {
      const seconds = measures(rows).seconds;
      if (!best || best.seconds < seconds) best = { rows, seconds, k, a };
    }
    if (best) choices.push(best);
  }
  choices.sort((a, b) => b.seconds - a.seconds || byTitle(a.a, b.a));
  return shelf(
    opt,
    choices,
    ({ a, rows, seconds, k }) => {
      const night = nights.get(k),
        blocks = [];
      for (const r of night) {
        if (
          !blocks.length ||
          albumKey(blocks.at(-1)[0]) !== albumKey(r) ||
          blocks.at(-1)[0].day !== r.day
        )
          blocks.push([]);
        blocks.at(-1).push(r);
      }
      return {
        ...cover(ctx, a, rows),
        seconds,
        day: nightOf(rows[0]),
        tomorrow: iso(Date.parse(nightOf(rows[0])) + dayMs),
        listener: rows[0].profile,
        nightEvidence: ctx.evidence(
          rows[0].profile + " · evening of " + nightOf(rows[0]),
          night,
        ),
        sequence: blocks.map((block) => ({
          at: block[0].at,
          day: block[0].day,
          title: block[0].album,
          artist: block[0].artist,
          highlight: albumKey(block[0]) === a.id,
          count: block.length,
          evidence: ctx.evidence(block[0].album, block),
        })),
      };
    },
    3,
  );
}
const panels = new Map(
  Object.entries({
    trap,
    second,
    lucky,
    pair,
    steady,
    middle,
    minutes,
    seasons,
    credits,
    original,
    lending,
    sealed,
    then: thenNow,
    challenge,
    evening,
  }),
);
export function crates(ctx, opt = {}) {
  const panel = panels.has(opt.panel) ? opt.panel : "trap",
    albums = library(ctx);
  const find = (opt.find || "").trim().slice(0, 120),
    needle = normalize(find);
  const finds = (a, extra = "") =>
    !needle || normalize([a.title, a.artist, extra].join(" ")).includes(needle);
  const profile =
    ctx.filters.profile && ctx.filters.profile !== "all"
      ? ctx.filters.profile
      : "";
  const selected = [],
    eligible = [];
  for (const a of albums.values()) {
    if (!finds(a)) continue;
    if (a.selected.length) selected.push(a);
    if (a.past.length && a.eligible) eligible.push(a);
  }
  return {
    panel,
    find,
    profile,
    through: ctx.to,
    from: ctx.from,
    historyStart: ctx.history[0]?.day,
    trackFilter: !!ctx.filters.trackId,
    canExpand: ctx.history.some((r) => r.day < ctx.from || r.day > ctx.to),
    ...panels.get(panel)({
      ctx,
      opt,
      albums,
      selected,
      eligible,
      finds,
      profile,
    }),
  };
}
