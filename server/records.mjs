import { albumKey, dayMs, matches, ranking } from "./core.mjs";
import { calendarDay } from "./atlas.mjs";

const monthOf = (r) => r.day.slice(0, 7);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / dayMs;
const allowed = (raw, choices, fallback) =>
  choices.includes(Number(raw)) ? Number(raw) : fallback;
const sameMonth = (day, n) => {
  const [year, month, date] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + n, 0)).getUTCDate();
  return iso(Date.UTC(year, month - 1 + n, Math.min(date, last)));
};
function pageOf(rows, requested, size = 10) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = /^[1-9]\d*$/.test(requested)
    ? Math.min(pages, Number(requested))
    : 1;
  return {
    page,
    pages,
    total: rows.length,
    items: rows.slice((page - 1) * size, page * size),
  };
}

function coverCalendar(ctx, opt) {
  const { from, to, history, rows, filters, evidence } = ctx;
  if (from > to) return null;
  const start = from.slice(0, 7),
    end = to.slice(0, 7);
  const month =
    /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(opt.calendarMonth) &&
    start <= opt.calendarMonth &&
    opt.calendarMonth <= end
      ? opt.calendarMonth
      : rows.at(-1)?.day.slice(0, 7) || end;
  const first = month + "-01";
  const next = sameMonth(first, 1).slice(0, 7);
  const current = rows.filter((r) => monthOf(r) === month);
  const groups = Map.groupBy(current, (r) => r.day);
  const days = [];
  for (let ms = Date.parse(first); ms < Date.parse(next + "-01"); ms += dayMs) {
    const day = iso(ms),
      plays = groups.get(day) || [];
    const date = calendarDay(day);
    const outside =
      day < from ||
      day > to ||
      ["month", "weekday", "week"].some(
        (k) =>
          filters[k] && filters[k] !== "all" && String(date[k]) !== filters[k],
      );
    if (!plays.length) {
      days.push({
        day,
        state: outside
          ? "outside"
          : !history.length || day < history[0].day
            ? "unknown"
            : "empty",
      });
      continue;
    }
    const ranked = ranking(plays, "album"),
      top = ranked[0];
    const tied = ranked.filter((t) => t.count === top.count);
    days.push({
      day,
      state: "played",
      count: plays.length,
      album: top.label,
      artist: top.artist,
      image: top.image,
      top: top.count,
      ties: tied.length,
      evidence: evidence("Daily soundtrack · " + day, plays),
    });
  }
  return {
    month,
    days,
    offset: calendarDay(first).weekday,
    previous: month > start ? sameMonth(first, -1).slice(0, 7) : null,
    next: month < end ? next : null,
    active: groups.size,
    plays: current.length,
    evidence: evidence("Cover calendar · " + month, current),
  };
}

const normalized = (text) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
function verifiedEdition(ctx, id, plays) {
  const list = ctx.tracklists?.get(id);
  if (
    !list?.verified ||
    !list.tracks?.length ||
    list.tracks.length !== list.expected
  )
    return false;
  const keys = new Set(list.tracks.map((t) => t.trackId));
  return (
    keys.size === list.expected &&
    plays.every((p) => p.albumId === id && keys.has(p.trackId))
  );
}
function catalog(ctx, opt, albums) {
  const search = (opt.recordSearch || "").trim().slice(0, 120),
    query = normalized(search);
  const key = albums ? albumKey : (r) => r.artist;
  const groups = Map.groupBy(ctx.rows, key);
  const journeys = albums ? journeyIndex(ctx, groups) : null;
  const summary = albums
    ? { completedOnly: opt.completedOnly === "1", editions: 0, runs: 0 }
    : null;
  const choices = [];
  for (const [id, plays] of groups) {
    const r = plays[0],
      label = albums ? r.album : r.artist;
    if (
      !id ||
      !label ||
      !normalized(albums ? label + " " + r.artist + " " + id : label).includes(
        query,
      )
    )
      continue;
    const journey = journeys?.get(id);
    const complete = journey?.list.expected > 1 ? journey.complete.length : 0;
    if (complete) {
      summary.editions++;
      summary.runs += complete;
    } else if (summary?.completedOnly) continue;
    choices.push({
      id,
      label,
      artist: r.artist,
      image: r.image || null,
      count: plays.length,
      verified: !!journey,
      ...(journey?.list.expected > 1 && { complete }),
    });
  }
  choices.sort(
    (a, b) =>
      (summary?.completedOnly && b.complete - a.complete) ||
      Number(b.verified) - Number(a.verified) ||
      b.count - a.count ||
      a.label.localeCompare(b.label, "en") ||
      a.id.localeCompare(b.id, "en"),
  );
  const wanted = albums ? opt.albumId : opt.artistId;
  const index = choices.findIndex((c) => c.id === wanted);
  const page = pageOf(
    choices,
    index < 0 ? opt.recordPage : 1 + Math.floor(index / 8),
    8,
  );
  const selected = choices[index] || page.items[0];
  return {
    picker: { search, ...page, selected: selected?.id },
    selected,
    plays: groups.get(selected?.id),
    summary,
    detail: journeys?.get(selected?.id),
  };
}

function point(ctx, label, row) {
  return {
    at: row.at,
    track: row.track,
    profile: row.profile,
    evidence: ctx.evidence(label, [row]),
  };
}

function artistDetail(ctx, opt) {
  const { picker, selected, plays } = catalog(ctx, opt, false);
  if (!selected) return { picker };
  const all = ctx.history.filter((r) => r.artist === selected.id),
    label = selected.label;
  const months = [...Map.groupBy(plays, monthOf).entries()].sort(
    (a, b) => b[1].length - a[1].length,
  );
  const [month, best] = months[0];
  const byAlbum = Map.groupBy(plays, albumKey);
  const albums = ranking(plays, "album")
    .slice(0, 6)
    .map((a) => ({
      id: a.value,
      label: a.label,
      image: a.image,
      count: a.count,
      evidence: ctx.evidence(label + " · " + a.label, byAlbum.get(a.value)),
    }));
  let gap = null;
  for (let i = 1; i < all.length; i++) {
    const ms = all[i].ms - all[i - 1].ms;
    if (!gap || ms > gap.ms) gap = { ms, before: all[i - 1], after: all[i] };
  }
  return {
    picker,
    artist: {
      ...selected,
      evidence: ctx.evidence(label + " · selected plays", plays),
      albums,
      peak: {
        month,
        count: best.length,
        ties: months.filter(([, g]) => g.length === best.length).length,
        evidence: ctx.evidence(label + " · " + month, best),
      },
      first: point(ctx, "First recorded play · " + label, all[0]),
      tied: all[1]?.ms === all[0].ms,
      gap: gap && {
        seconds: gap.ms / 1000,
        before: point(ctx, "Before the gap · " + label, gap.before),
        after: point(ctx, "After the gap · " + label, gap.after),
      },
    },
  };
}

function forgotten(ctx, opt) {
  const cutoff = allowed(opt.cutoff, [1, 3, 6, 9, 12, 18, 24], 6);
  const threshold = sameMonth(ctx.to, -cutoff);
  const { artist, genre, album, primaryGenre, trackId, zone } = ctx.filters;
  const catalogFilters = { artist, genre, album, primaryGenre, trackId, zone };
  // Apply catalog filters only for eligibility. A more recent play anywhere
  // in this listener's history must prevent a false absence.
  const history =
    ctx.from <= ctx.to ? ctx.history.filter((r) => r.day <= ctx.to) : [];
  const candidates = [];
  for (const [id, plays] of Map.groupBy(history, (r) => r.trackId)) {
    if (
      !id ||
      plays.length < 3 ||
      plays.at(-1).day > threshold ||
      !plays.some((r) => matches(r, catalogFilters))
    )
      continue;
    candidates.push(plays);
  }
  candidates.sort(
    (a, b) =>
      b.length - a.length ||
      a.at(-1).ms - b.at(-1).ms ||
      a[0].track.localeCompare(b[0].track),
  );
  const page = pageOf(candidates, opt.recordPage);
  return {
    ...page,
    cutoff,
    threshold,
    through: ctx.to,
    earliest: history[0]?.day,
    items: page.items.map((plays) => {
      const last = plays.at(-1);
      return {
        id: last.trackId,
        track: last.track,
        artist: last.artist,
        image: last.image || null,
        count: plays.length,
        last: last.day,
        days: daysBetween(last.day, ctx.to),
        evidence: ctx.evidence(
          last.track + " · history through " + ctx.to,
          plays,
        ),
      };
    }),
  };
}

function discoveries(ctx, opt) {
  const followup = allowed(opt.followup, [30, 90], 30);
  const selected = new Set(ctx.rows.map((r) => r.id));
  const groups = new Map();
  for (const [artist, plays] of Map.groupBy(ctx.history, (r) => r.artist)) {
    if (!artist || artist === "Unknown artist") continue;
    const first = plays[0];
    if (!selected.has(first.id)) continue;
    const deadline = iso(Date.parse(first.day) + followup * dayMs);
    const again = plays.find((r) => r.day > first.day && r.day <= deadline);
    // A recorded return settles a positive outcome immediately. Today is
    // still in progress, so a negative needs its final full day to pass.
    const status = again
      ? "returned"
      : deadline >= ctx.asOf
        ? "pending"
        : "unseen";
    const month = monthOf(first);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push({ artist, first, again, deadline, status });
  }
  const cohorts = [...groups].reverse().map(([month, rows]) => {
    const returned = rows.filter((r) => r.status === "returned").length;
    const pending = rows.filter((r) => r.status === "pending").length;
    return {
      month,
      returned,
      pending,
      known: rows.length - pending,
      total: rows.length,
      evidence: ctx.evidence(
        "Artist debuts · " + month,
        rows.map((r) => r.first),
      ),
    };
  });
  const cohort = groups.has(opt.cohort) ? opt.cohort : cohorts[0]?.month;
  const page = pageOf(groups.get(cohort) || [], opt.recordPage);
  return {
    followup,
    cohorts,
    cohort,
    ...page,
    items: page.items.map(({ artist, first, again, deadline, status }) => ({
      artist,
      image: first.image || null,
      day: first.day,
      track: first.track,
      again: again?.day,
      deadline,
      status,
      evidence: ctx.evidence(
        artist + " · debut and follow-up",
        again ? [first, again] : [first],
      ),
    })),
  };
}

// Scan sessions once for the whole picker, including the selected detail.
function journeyIndex(ctx, groups) {
  const editions = new Map();
  for (const [id, plays] of groups) {
    if (!verifiedEdition(ctx, id, plays)) continue;
    editions.set(id, {
      list: ctx.tracklists.get(id),
      complete: [],
      stops: new Map(),
      uncertain: 0,
    });
  }
  if (!editions.size) return editions;
  const selectedIds = new Set(ctx.rows.map((p) => p.id));
  // Sessions are built before filtering. Never splice in a missing song from
  // a different profile, zone, session, edition or filtered-out interlude.
  for (const { rows } of ctx.sessions) {
    for (let i = 0; i < rows.length; i++) {
      const id = rows[i].albumId;
      const edition = editions.get(id);
      if (
        !edition ||
        !selectedIds.has(rows[i].id) ||
        rows[i].trackId !== edition.list.tracks[0].trackId
      )
        continue;
      const { list, complete, stops } = edition;
      const run = [];
      let ambiguous = false;
      for (let j = 0; j < list.expected; j++) {
        const k = i + j,
          r = rows[k];
        if (!r || r.albumId !== id || r.trackId !== list.tracks[j].trackId)
          break;
        if (
          !selectedIds.has(r.id) ||
          !(r.seconds > 0) ||
          rows[k - 1]?.ms === r.ms ||
          rows[k + 1]?.ms === r.ms
        ) {
          ambiguous = true;
          break;
        }
        run.push(r);
      }
      if (ambiguous) {
        edition.uncertain++;
        continue;
      }
      if (run.length === list.expected) complete.push(run);
      else {
        const last = run.at(-1);
        if (!stops.has(last.trackId)) stops.set(last.trackId, []);
        stops.get(last.trackId).push(last);
      }
    }
  }
  return editions;
}

function journeys(ctx, opt) {
  const { picker, selected, plays, summary, detail } = catalog(ctx, opt, true);
  if (!selected) return { picker, summary };
  const { label } = selected;
  const album = {
    ...selected,
    evidence: ctx.evidence(label + " · selected plays", plays),
  };
  if (!detail) return { picker, summary, album };
  const { list, complete, stops, uncertain } = detail;
  const heard = Map.groupBy(plays, (p) => p.trackId);
  return {
    picker,
    summary,
    album,
    journey: {
      expected: list.expected,
      verified: list.verified,
      source: list.source,
      heard: heard.size,
      complete: complete.length,
      uncertain,
      evidence: ctx.evidence("Ordered album runs · " + label, complete.flat()),
      runs: complete
        .slice(-5)
        .reverse()
        .map((run) => ({
          at: run[0].at,
          profile: run[0].profile,
          evidence: ctx.evidence("Ordered run · " + label, run),
        })),
      tracks: list.tracks.map((track) => {
        const history = heard.get(track.trackId) || [],
          endpoints = stops.get(track.trackId) || [];
        return {
          ...track,
          count: history.length,
          stops: endpoints.length,
          evidence: ctx.evidence(label + " · " + track.title, history),
          stopEvidence: ctx.evidence(
            "Last in sequence · " + track.title,
            endpoints,
          ),
        };
      }),
    },
  };
}

const panels = new Map([
  ["calendar", coverCalendar],
  ["artist", artistDetail],
  ["forgotten", forgotten],
  ["discoveries", discoveries],
  ["journeys", journeys],
]);
export function records(ctx, opt = {}) {
  const panel = panels.has(opt.panel) ? opt.panel : "calendar";
  return { panel, asOf: ctx.asOf, [panel]: panels.get(panel)(ctx, opt) };
}
