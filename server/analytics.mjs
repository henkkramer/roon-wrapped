import { buildAtlas } from "./atlas.mjs";
import { buildSessions } from "./sessions.mjs";
import {
  calendar,
  dayMs,
  hasRelease,
  matches,
  maxBy,
  musicAge,
  ranking,
  selection,
} from "./core.mjs";
export { calendar, prepare } from "./core.mjs";
function genreCoverage(checks, rows) {
  if (!checks?.size) return;
  const seen = new Set();
  let checked = 0,
    tagged = 0;
  for (const { albumId } of rows) {
    if (!checks.has(albumId) || seen.has(albumId)) continue;
    seen.add(albumId);
    const tags = checks.get(albumId);
    if (tags != null) checked++;
    if (tags > 0) tagged++;
  }
  if (seen.size) return { total: seen.size, checked, tagged };
}

function streak(rows) {
  const days = [...new Set(rows.map((r) => r.day))];
  let current = [],
    best = [];
  for (const day of days) {
    if (Date.parse(day) - Date.parse(current.at(-1)) !== dayMs) current = [];
    current.push(day);
    if (current.length > best.length) best = current;
  }
  return best.length
    ? {
        value: best.length,
        ids: rows
          .filter((r) => r.day >= best[0] && r.day <= best.at(-1))
          .map((r) => r.id),
      }
    : null;
}
function intervals(rows, coverage, filter) {
  let longest = null,
    quiet = null,
    last = null;
  for (const r of rows) {
    if (!r.interval || !(r.seconds > 0)) continue;
    const end = r.ms + r.seconds * 1000;
    if (last && r.ms <= last.end) {
      if (end > last.end) {
        last.end = end;
        last.lastId = r.id;
      }
      last.ids.push(r.id);
    } else {
      if (
        last &&
        coverage.some(
          (c) =>
            (c.profile === null || c.profile === filter.profile) &&
            c.start <= last.end &&
            c.end >= r.ms,
        )
      ) {
        const gap = {
          value: (r.ms - last.end) / 1000,
          ids: [last.lastId, r.id],
        };
        if (!quiet || gap.value > quiet.value) quiet = gap;
      }
      last = { start: r.ms, end, lastId: r.id, ids: [r.id] };
    }

    const value = (last.end - last.start) / 1000;
    if (!longest || value > longest.value) longest = { value, ids: last.ids };
  }
  return { continuous: longest, quiet };
}
export function query(data, f = {}) {
  const showAtlas = f.tab === "Rhythm Atlas" || f.tab === "Wrapped";
  if (showAtlas && !f.year)
    f = {
      ...f,
      year: f.from || f.to ? "all" : data.asOf.slice(0, 4),
    };
  const { periodRows, rows, to } = selection(data, f);
  // The searchable Record Room and external clients retain complete rankings.
  // A phone opening Wrapped only needs the leaders for its cards.
  const compact = f.format === "dashboard" && f.tab !== "Record Room";
  const ranked = Object.fromEntries(
    ["trackId", "artist", "album", "genre", "profile"].map((key) => [
      key,
      compact &&
      !(f.tab === "Listening Console" && ["genre", "artist"].includes(key))
        ? ranking(rows, key).slice(0, 5)
        : ranking(rows, key),
    ]),
  );
  const age = musicAge(rows, Number(to.slice(0, 4)));
  const periods = {};
  for (const [key, n, base] of [
    ["hour", 24, 0],
    ["weekday", 7, 0],
    ["week", 53, 1],
    ["month", 12, 1],
  ]) {
    const bins = Array.from({ length: n }, () => ({ plays: 0, seconds: 0 }));
    for (const r of rows) {
      const b = bins[r[key] - base];
      b.plays++;
      b.seconds += r.seconds || 0;
    }
    periods[key] = bins;
  }
  const yearly = new Map();
  for (const r of rows) {
    const b = yearly.get(r.year) || { year: r.year, plays: 0, seconds: 0 };
    b.plays++;
    b.seconds += r.seconds || 0;
    yearly.set(r.year, b);
  }
  periods.year = [...yearly.values()].sort((a, b) => a.year - b.year);
  const weekly = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ plays: 0, seconds: 0, known: 0 })),
  );
  for (const r of rows) {
    const slot = weekly[r.weekday][r.hour];
    slot.plays++;
    if (r.seconds != null) {
      slot.seconds += r.seconds;
      slot.known++;
    }
  }
  const heat = weekly.map((day) => day.map((slot) => slot.plays));
  const stories = {
    age: age.count
      ? { ...age, ids: rows.filter(hasRelease).map((r) => r.id) }
      : null,
    streak: streak(rows),
    ...intervals(rows, data.coverage, f),
  };
  // Transport observations supply clock-accurate household intervals independently of play counts.
  if (
    data.segments?.length &&
    ![
      "profile",
      "artist",
      "album",
      "genre",
      "primaryGenre",
      "trackId",
      "zone",
      "weekday",
      "hour",
      "week",
      "month",
    ].some((k) => f[k] && f[k] !== "all")
  ) {
    const observations = data.segments.filter((r) => {
      const start = calendar(r.at);
      return start.day <= data.asOf && matches(start, f);
    });
    const measured = intervals(observations, data.coverage, f);
    Object.assign(stories, measured);
  }
  // A historical gap describes the time between records, even without precise playback boundaries.
  // Time-of-day and catalogue filters would create artificial gaps by hiding intervening plays.
  const sessionScope = ![
    "genre",
    "primaryGenre",
    "album",
    "artist",
    "trackId",
    "week",
    "weekday",
    "hour",
    "zone",
  ].some((k) => f[k]);
  // A month repeated across multiple years hides intervening history for gaps.
  const temporalScope =
    sessionScope && (!f.month || (f.year && f.year !== "all"));
  if (!temporalScope) stories.quiet = null;
  if (!stories.quiet && temporalScope && rows.length > 1) {
    let best = null;
    for (let i = 1; i < rows.length; i++) {
      const value = (rows[i].ms - rows[i - 1].ms) / 1000;
      if (!best || value > best.value)
        best = {
          value,
          ids: [rows[i - 1].id, rows[i].id],
          kind: "Between recorded plays",
        };
    }
    stories.quiet = best;
  }
  // Live observations may cover only the last few minutes of a long history.
  // Keep the longer result and mark it as an estimate when history wins.
  if (sessionScope && rows.length) {
    const selected = new Set(rows.map((r) => r.id));
    const best = maxBy(
      buildSessions(data.rows).filter(
        (s) => s.seconds > 0 && selected.has(s.rows[0].id),
      ),
      (s) => s.seconds,
    );
    if (best && best.seconds > (stories.continuous?.value ?? 0))
      stories.continuous = {
        value: best.seconds,
        ids: best.rows.map((r) => r.id),
        kind: "Estimated session",
      };
  }
  const evidence = {};
  for (const [key, s] of Object.entries(stories)) if (s) evidence[key] = s.ids;
  let detail = rows;
  if (f.evidence) {
    const ids = new Set(evidence[f.evidence] || []);
    detail = [
      ...new Map(
        [...data.rows, ...(data.segments || [])]
          .filter((r) => ids.has(r.id))
          .map((r) => [r.id, r]),
      ).values(),
    ].sort((a, b) => a.ms - b.ms);
  }
  const pageSize = 30,
    pages = Math.max(1, Math.ceil(detail.length / pageSize)),
    page = Math.min(pages, Math.max(1, parseInt(f.page) || 1));
  return {
    mode: data.mode,
    timeZone: data.timeZone,
    revision: data.revision,
    asOf: data.asOf,
    allTime: data.rows.length,
    genreCoverage: genreCoverage(
      data.genreChecks,
      showAtlas ? periodRows : rows,
    ),
    ...(showAtlas && { atlas: buildAtlas(f, data.rows, periodRows, rows) }),
    status: data.status,
    profiles: [...new Set(data.rows.map((r) => r.profile))].sort(),
    years: [
      ...new Set([
        Number(data.asOf.slice(0, 4)),
        ...data.rows.map((r) => r.year),
      ]),
    ].sort((a, b) => b - a),
    count: rows.length,
    seconds: rows.reduce((s, r) => s + (r.seconds || 0), 0),
    known: rows.filter((r) => r.seconds != null).length,
    ranked,
    periods,
    weekly,
    heat,
    stories: Object.fromEntries(
      Object.entries(stories).map(([k, s]) => [
        k,
        s
          ? {
              value: s.value,
              median: s.median,
              year: s.year,
              kind: s.kind,
              count: s.ids.length,
            }
          : null,
      ]),
    ),
    peak: (() => {
      const r = maxBy(rows, (r) => heat[r.weekday][r.hour]);
      return r
        ? { weekday: r.weekday, hour: r.hour, count: heat[r.weekday][r.hour] }
        : null;
    })(),
    page,
    pages,
    total: detail.length,
    plays: detail
      .slice()
      .reverse()
      .slice((page - 1) * pageSize, page * pageSize),
    first: rows[0]?.day,
    last: rows.at(-1)?.day,
  };
}
