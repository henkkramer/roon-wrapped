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
// A manual album group may contain another pressing whose tracks could
// not be mapped to the main edition, even if a track ID happens to match.
const editionPlay = (r) => !r.unmatchedEdition;
export function verifiedEdition(ctx, id, plays) {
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
    plays.every(
      (p) => editionPlay(p) && p.albumId === id && keys.has(p.trackId),
    )
  );
}
function catalog(ctx, opt, albums) {
  const search = (opt.recordSearch || "").trim().slice(0, 120),
    query = normalized(search);
  const key = albums ? albumKey : (r) => r.artist;
  const groups = Map.groupBy(ctx.rows, key);
  const journeys = albums
    ? orderedAlbums(ctx, groups, new Set(ctx.rows.map((r) => r.id)))
    : null;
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
      !normalized(albums ? label + " " + r.artist : label).includes(query)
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
  const [favorite, runnerUp] = [
    ...Map.groupBy(plays, (r) => r.trackId).values(),
  ].sort((a, b) => b.length - a.length || a[0].track.localeCompare(b[0].track));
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
      favorite: {
        title: favorite[0].track,
        count: favorite.length,
        tied: favorite.length === runnerUp?.length,
        evidence: ctx.evidence(label + " · " + favorite[0].track, favorite),
      },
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
        months: wholeMonths(last.day, ctx.to),
        evidence: ctx.evidence(
          last.track + " · history through " + ctx.to,
          plays,
        ),
      };
    }),
  };
}

function wholeMonths(from, to) {
  const n =
    (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
    Number(to.slice(5, 7)) -
    Number(from.slice(5, 7));
  return sameMonth(to, -n) < from ? n - 1 : n;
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
    canExpand: ctx.history.some((r) => r.day < ctx.from || r.day > ctx.to),
    cohorts,
    cohort,
    ...page,
    items: page.items.map(({ artist, first, again, deadline, status }) => ({
      artist,
      image: first.image || null,
      day: first.day,
      by: first.profile,
      againBy: again?.profile,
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

// The same rules apply to Album journeys and the rediscovery shelves.
// The former requires selected rows. The latter checks history through ctx.to.
export function orderedAlbums(ctx, groups, selectedIds) {
  const editions = new Map();
  for (const [id, plays] of groups) {
    // Keep every play in the session stream so an incompatible edition
    // interrupts a run without invalidating other runs of the main edition.
    const matched = plays.filter(editionPlay);
    if (!matched.length || !verifiedEdition(ctx, id, matched)) continue;
    editions.set(id, {
      list: ctx.tracklists.get(id),
      complete: [],
      stops: new Map(),
      uncertain: 0,
      attempts: [],
    });
  }
  if (!editions.size) return editions;
  const includes = selectedIds
    ? (r) => selectedIds.has(r.id)
    : (r) => r.day <= ctx.to;
  // Keep the next session in this same listener/room stream for diagnosing
  // gaps and missing durations. Never append its tracks to the current run.
  const next = new Map(),
    tail = new Map();
  for (const session of ctx.sessions) {
    const row = session.rows[0];
    const key = JSON.stringify([
      row.profileId ?? row.profile,
      row.zone ?? null,
    ]);
    if (tail.has(key)) next.set(tail.get(key), row);
    tail.set(key, session);
  }
  for (const session of ctx.sessions) {
    const { rows } = session;
    for (let i = 0; i < rows.length; i++) {
      const first = rows[i],
        edition = editions.get(first.albumId);
      if (
        !edition ||
        edition.list.expected < 2 ||
        !editionPlay(first) ||
        !includes(first) ||
        first.trackId !== edition.list.tracks[0].trackId
      )
        continue;
      const { list, complete, stops } = edition;
      let reason, gap, actual, mismatch;
      const run = [];
      for (const track of list.tracks) {
        const k = i + run.length,
          row = rows[k];
        mismatch = row || next.get(session);
        if (!mismatch) reason = "end";
        else if (
          row &&
          (rows[k - 1]?.ms === row.ms || rows[k + 1]?.ms === row.ms)
        )
          reason = "tie";
        else if (!(mismatch.seconds > 0)) reason = "duration";
        else if (!row) {
          gap = (mismatch.ms - session.end) / 1000;
          reason = "gap";
        } else if (!includes(mismatch)) reason = "filter";
        else if (row.albumId !== first.albumId) {
          reason =
            row.album === first.album && row.artist === first.artist
              ? "edition"
              : "album";
        } else if (!editionPlay(row)) reason = "edition";
        else if (row.trackId !== track.trackId) {
          actual = list.tracks.findIndex((t) => t.trackId === row.trackId) + 1;
          reason = row.trackId === run.at(-1)?.trackId ? "repeat" : "order";
        }
        if (reason) break;
        run.push(row);
      }
      if (!reason) {
        complete.push(run);
        continue;
      }
      if (!selectedIds) continue;
      if (["tie", "filter", "duration"].includes(reason)) edition.uncertain++;
      else if (run.length) {
        const last = run.at(-1);
        if (!stops.has(last.trackId)) stops.set(last.trackId, []);
        stops.get(last.trackId).push(last);
      }
      const evidence = [...run];
      const k = i + run.length;
      if (reason === "tie" && rows[k - 1]?.ms === mismatch.ms && !run.length)
        evidence.push(rows[k - 1]);
      if (mismatch) evidence.push(mismatch);
      if (
        (reason === "tie" && rows[k + 1]?.ms === mismatch.ms) ||
        (reason === "repeat" &&
          rows[k + 1]?.albumId === first.albumId &&
          editionPlay(rows[k + 1]) &&
          rows[k + 1].trackId === list.tracks[run.length].trackId)
      )
        evidence.push(rows[k + 1]);
      edition.attempts.push({
        first,
        reason,
        gap,
        actual,
        matched: run.length,
        evidence,
      });
    }
  }
  return editions;
}

function journeys(ctx, opt) {
  const { picker, selected, plays, summary, detail } = catalog(ctx, opt, true);
  if (!selected) return { picker, summary };
  const { label } = selected;
  const unmatched = plays.filter((p) => p.unmatchedEdition);
  const album = {
    ...selected,
    evidence: ctx.evidence(label + " · selected plays", plays),
    unmatched: unmatched.length,
    unmatchedEvidence: ctx.evidence(label + " · other editions", unmatched),
  };
  if (!detail) return { picker, summary, album };
  const { list, complete, stops, uncertain, attempts } = detail;
  attempts.sort((a, b) => b.matched - a.matched || b.first.ms - a.first.ms);
  const ordered = complete.flat();
  const heard = Map.groupBy(plays.filter(editionPlay), (p) => p.trackId);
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
      evidence: ctx.evidence("Played in order · " + label, ordered),
      unknownRoom: ordered.some((r) => !r.zone),
      short: ordered.filter((r) => r.seconds < 10).length,
      attempts: attempts.map(({ first, evidence, ...a }) => ({
        ...a,
        at: first.at,
        profile: first.profile,
        unknownRoom: !first.zone,
        entries: evidence.length,
        evidence: ctx.evidence("Sequence check · " + label, evidence),
      })),
      runs: complete
        .slice(-5)
        .reverse()
        .map((run) => ({
          at: run[0].at,
          profile: run[0].profile,
          unknownRoom: !run[0].zone,
          short: run.some((r) => r.seconds < 10),
          evidence: ctx.evidence("Played in order · " + label, run),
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
  return {
    panel,
    asOf: ctx.asOf,
    listener:
      ctx.filters.profile && ctx.filters.profile !== "all"
        ? ctx.filters.profile
        : "Your household",
    [panel]: panels.get(panel)(ctx, opt),
  };
}
