import { measures } from "./core.mjs";

const transitionSeconds = 60;

// Only use the prepared history. Its order is timestamp, then stable play ID.
// Transport intervals can span profiles and must never become opening votes.
export function buildSessions(rows, gap = transitionSeconds) {
  const streams = new Map();
  const sessions = [];
  for (const row of rows) {
    const key = JSON.stringify([
      row.profileId ?? row.profile,
      row.zone ?? null,
    ]);
    const start = row.ms;
    const end = start + (row.seconds ?? 0) * 1000;
    let current = streams.get(key);
    // Keep an unmeasured event by itself. It cannot prove uninterrupted
    // listening or be used as a bridge to the next measured track.
    if (!current || row.seconds == null || start > current.end + gap * 1000) {
      current = { rows: [], start, end: start, seconds: 0, tied: false };
      sessions.push(current);
      if (row.seconds == null) streams.delete(key);
      else streams.set(key, current);
    }
    if (current.rows.length && start === current.start) current.tied = true;
    current.rows.push(row);
    // Exclude transition gaps and any seconds already covered by another play.
    current.seconds += Math.max(0, end - Math.max(start, current.end)) / 1000;
    current.end = Math.max(current.end, end);
  }
  return sessions;
}

function track(row) {
  return {
    trackId: row.trackId,
    track: row.track,
    artist: row.artist,
    image: row.image || null,
  };
}

function firstPlay(ctx, index, label) {
  const row = ctx.rows[index];
  return {
    ...track(row),
    at: row.at,
    profile: row.profile,
    tied:
      row.ms === ctx.rows[index - 1]?.ms || row.ms === ctx.rows[index + 1]?.ms,
    evidence: ctx.evidence(label, [row]),
  };
}

// Keep the 10,000-play and 1,000-hour goals visible in a short selection.
// Longer histories get the latest multiple and the next goal as well.
function targets(unit, total) {
  const marks =
    unit === "plays"
      ? [1, 10, 100, 500, 1000, 2500, 5000, 10000]
      : [1, 10, 50, 100, 250, 500, 1000].map((h) => h * 3600);
  const increment = marks.at(-1);
  if (total < increment) {
    const pending = marks.find((target) => target > total);
    return marks.filter((target) => target <= pending || target === increment);
  }
  const latest = Math.floor(total / increment) * increment;
  if (latest > increment) marks.push(latest);
  marks.push(latest + increment);
  return marks;
}

function milestones(ctx, unit, total) {
  const results = [];
  let i = 0;
  let before = 0;
  let after = 0;
  for (const target of targets(unit, total)) {
    while (i < ctx.rows.length && after < target) {
      before = after;
      after += unit === "plays" ? 1 : (ctx.rows[i].seconds ?? 0);
      i++;
    }
    if (after >= target) {
      const label =
        unit === "plays"
          ? "Play " + target.toLocaleString("en-GB")
          : "Hour " + (target / 3600).toLocaleString("en-GB");
      results.push({
        unit,
        target,
        before,
        after,
        song: firstPlay(ctx, i - 1, label),
      });
    } else {
      results.push({ unit, target, before: total, after: total, song: null });
    }
  }
  return results;
}

function firstOfMonth(ctx, filtered) {
  const { rows, history, from, to } = ctx;
  if (!from || !to || from > to) return [];
  const label = filtered ? "First matching play · " : "First recorded play · ";
  const first = new Map();
  for (const [i, row] of rows.entries()) {
    const month = row.day.slice(0, 7);
    if (!first.has(month)) first.set(month, i);
  }
  const earliest = history[0]?.day;
  const months = [];
  const start = new Date(from.slice(0, 7) + "-01T00:00:00Z");
  const limit = Date.parse(to);
  while (start.getTime() <= limit) {
    const day = start.toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    start.setUTCMonth(start.getUTCMonth() + 1);
    const last = new Date(start.getTime() - 86400000)
      .toISOString()
      .slice(0, 10);
    if (
      ctx.filters.month &&
      ctx.filters.month !== "all" &&
      Number(ctx.filters.month) !== Number(month.slice(5))
    )
      continue;
    const index = first.get(month);
    const available = !!earliest && earliest <= last && earliest <= to;
    months.push({
      month,
      available,
      partial: from > day || to < last || (available && earliest > day),
      first: index == null ? null : firstPlay(ctx, index, label + month),
    });
  }
  return months;
}

function option(raw, fallback, min, max) {
  const n = Number(raw);
  return /^\d+$/.test(String(raw)) && n >= min && n <= max ? n : fallback;
}

function qualifyingSessions(ctx, options) {
  const minutes = option(options.sessionMinutes, 30, 1, 1440);
  const tracks = option(options.sessionTracks, 3, 1, 1000);
  const gap = option(options.sessionGap, transitionSeconds, 0, 3600);
  const sessions =
    gap === transitionSeconds && ctx.sessions
      ? ctx.sessions
      : buildSessions(ctx.all, gap);
  const selected = new Set(ctx.rows.map((row) => row.id));
  // Attribute the entire session to its real opener, including sessions that
  // cross midnight, span the selection edge or include filtered-out tracks.
  const qualifying = sessions.filter(
    (s) =>
      s.seconds >= minutes * 60 &&
      s.rows.length >= tracks &&
      selected.has(s.rows[0].id),
  );
  const matching = qualifying.filter((s) => !s.tied);
  const ambiguous = qualifying.length - matching.length;
  const groups = Map.groupBy(matching, (s) => s.rows[0].trackId);
  const ranked = [...groups.values()].sort(
    (a, b) =>
      b.length - a.length ||
      a[0].rows[0].track.localeCompare(b[0].rows[0].track, "en") ||
      String(a[0].rows[0].trackId).localeCompare(
        String(b[0].rows[0].trackId),
        "en",
      ),
  );
  const wins = ranked[0]?.length ?? 0;
  const ties = ranked.filter((group) => group.length === wins).length;
  return { minutes, tracks, gap, matching, ranked, wins, ties, ambiguous };
}

function openers(ctx, options) {
  const { minutes, tracks, gap, matching, ranked, wins, ties, ambiguous } =
    qualifyingSessions(ctx, options);
  return {
    minutes,
    tracks,
    gap,
    total: matching.length,
    ambiguous,
    distinct: ranked.length,
    wins,
    ties,
    evidence: matching.length
      ? ctx.evidence(
          "All qualifying session starts",
          matching.map((s) => s.rows[0]),
        )
      : null,
    ranking: ranked.slice(0, Math.max(10, ties)).map((group) => {
      const song = track(group[0].rows[0]);
      return {
        ...song,
        count: group.length,
        share: group.length / matching.length,
        evidence: ctx.evidence(
          "Opening plays · " + song.track,
          group.map((s) => s.rows[0]),
        ),
        sessions: group.map((s) => {
          const opener = s.rows[0];
          return {
            start: opener.at,
            end: new Date(s.end).toISOString(),
            profile: opener.profile,
            seconds: s.seconds,
            plays: s.rows.length,
            tied: s.tied,
            openerEvidence: ctx.evidence("Session opener · " + song.track, [
              opener,
            ]),
            evidence: ctx.evidence(
              "Full estimated session · " + opener.profile,
              s.rows,
            ),
          };
        }),
      };
    }),
  };
}

export function firsts(ctx, options = {}) {
  const { rows, filters } = ctx;
  const stats = measures(rows);
  const filtered = [
    "trackId",
    "artist",
    "album",
    "genre",
    "primaryGenre",
    "zone",
    "hour",
    "weekday",
    "week",
  ].some((key) => !!filters[key] && filters[key] !== "all");
  return {
    ...stats,
    milestones: [
      ...milestones(ctx, "plays", stats.plays),
      ...milestones(ctx, "seconds", stats.seconds),
    ],
    filtered,
    months: firstOfMonth(ctx, filtered),
    openers: openers(ctx, options),
  };
}

// Recap cards share thresholds and winners but only register their own evidence.
export function recapOpener(ctx) {
  const { ranked, wins, ties, matching } = qualifyingSessions(ctx, {});
  if (!wins) return null;
  const rows = ranked[0].map((s) => s.rows[0]);
  return {
    ...track(rows[0]),
    count: wins,
    qualified: matching.length,
    tied: ties > 1,
    evidence: ctx.evidence("Opening plays · " + rows[0].track, rows),
  };
}

export function recapMilestone(ctx) {
  const total = ctx.rows.length;
  const count = targets("plays", total).findLast((n) => n <= total);
  if (!count) return null;
  return {
    ...firstPlay(ctx, count - 1, "Play " + count.toLocaleString("en-GB")),
    count,
  };
}
