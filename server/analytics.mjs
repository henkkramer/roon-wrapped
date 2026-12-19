import { listeningSlices } from "./hours.mjs";
import { archiveCounts } from "./foundations.mjs";
import { buildAtlas, calendarDay } from "./atlas.mjs";
import { buildSessions } from "./sessions.mjs";
import {
  calendar,
  dayMs,
  hasRelease,
  hasArtist,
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
        from: best[0],
        to: best.at(-1),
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
        (coverage || []).some(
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
// A missing duration breaks the chain of evidence. A start inside a
// longer overlapping play cannot move the end of playback backwards.
function historicalGap(rows) {
  let edge,
    best = null;
  for (const r of rows) {
    if (edge && r.ms > edge.end) {
      const value = (r.ms - edge.end) / 1000;
      if (!best || value > best.value)
        best = {
          value,
          ids: [edge.id, r.id],
          kind: "Estimated gap",
          from: new Date(edge.end).toISOString(),
          to: r.at,
        };
    }
    if (!(r.seconds > 0)) {
      edge = undefined;
      continue;
    }
    const end = r.ms + r.seconds * 1000;
    if (!edge || end > edge.end) edge = { end, id: r.id };
  }
  return best;
}

function timeSeries(slices, from, to) {
  const stat = () => ({ plays: 0, seconds: 0, known: 0 });
  const periods = {
    hour: Array.from({ length: 24 }, stat),
    weekday: Array.from({ length: 7 }, stat),
    month: Array.from({ length: 12 }, stat),
  };
  const weekly = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, stat),
  );
  const weeks = new Map(),
    years = new Map();
  function add(bin, r) {
    if (r.first) {
      bin.plays++;
      if (r.seconds != null) bin.known++;
    }
    bin.seconds += r.seconds ?? 0;
  }
  for (const r of slices) {
    if (!years.has(r.year)) years.set(r.year, { year: r.year, ...stat() });
    if (!weeks.has(r.weekStart)) weeks.set(r.weekStart, stat());
    add(years.get(r.year), r);
    add(weeks.get(r.weekStart), r);
    add(periods.hour[r.hour], r);
    add(periods.weekday[r.weekday], r);
    add(periods.month[r.month - 1], r);
    add(weekly[r.weekday][r.hour], r);
  }
  periods.year = [...years.values()].sort((a, b) => a.year - b.year);
  // One bin per Monday, including quiet weeks. Keep extreme date ranges bounded.
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  if (from <= to && Date.parse(to) - Date.parse(from) < dayMs * 366 * 100) {
    for (
      let ms = Date.parse(calendarDay(from).weekStart);
      ms <= Date.parse(to);
      ms += 7 * dayMs
    ) {
      if (!weeks.has(iso(ms))) weeks.set(iso(ms), stat());
    }
  }
  periods.week = [...weeks.keys()].sort().map((start) => {
    const end = iso(Date.parse(start) + 6 * dayMs);
    return {
      weekStart: start,
      from: start < from ? from : start,
      to: end > to ? to : end,
      ...weeks.get(start),
    };
  });
  return { periods, weekly };
}

function timeContributors(data, slices) {
  const contributions = new Map();
  for (const r of slices) {
    if (!contributions.has(r.id)) contributions.set(r.id, r.seconds);
    else contributions.set(r.id, contributions.get(r.id) + r.seconds);
  }
  return data.rows
    .filter((r) => contributions.has(r.id))
    .map((r) => ({ ...r, contribution: contributions.get(r.id) }));
}

function sessionInfo(s) {
  let end = s.start,
    pause = 0;
  for (const r of s.rows) {
    pause = Math.max(pause, r.ms - end);
    end = Math.max(end, r.ms + r.seconds * 1000);
  }
  return {
    from: s.rows[0].at,
    to: new Date(s.end).toISOString(),
    listener: s.rows[0].profile,
    room: s.rows[0].zone,
    pause: pause / 1000,
  };
}

export function query(data, f = {}) {
  const showAtlas = f.tab === "Rhythm Atlas" || f.tab === "Wrapped";
  if (showAtlas && !f.year)
    f = {
      ...f,
      year: f.from || f.to ? "all" : data.asOf.slice(0, 4),
    };
  const { rows, from, to } = selection(data, f);
  const allSlices = listeningSlices(data, { ...f, primaryGenre: undefined });
  const slices = f.primaryGenre
    ? allSlices.filter((r) => matches(r, f))
    : allSlices;
  const { periods, weekly } = timeSeries(slices, from, to);
  const choices = {};
  if (f.tab === "Listening Console") {
    for (const key of ["artist", "genre"]) {
      const other = { ...f, [key]: undefined };
      const candidates =
        f.timeline === "time"
          ? timeContributors(data, listeningSlices(data, other))
          : selection(data, other).rows;
      choices[key] = ranking(candidates, key).map(({ value, count }) => ({
        value,
        count,
      }));
    }
  }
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
  const topTrack = ranked.trackId[0]?.value;
  const topDays = new Set(
    rows.filter((r) => r.trackId === topTrack).map((r) => r.day),
  ).size;
  const topArtist = ranked.artist.find((g) => hasArtist({ artist: g.label }));
  const heat = weekly.map((day) => day.map((slot) => slot.plays));
  const peak = maxBy(rows, (r) => heat[r.weekday][r.hour]);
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
  if (!stories.quiet && temporalScope) stories.quiet = historicalGap(rows);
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
        ...sessionInfo(best),
      };
  }
  const evidence = {};
  for (const [key, s] of Object.entries(stories)) if (s) evidence[key] = s.ids;
  let detail = f.timeline === "time" ? timeContributors(data, slices) : rows;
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
      showAtlas || f.timeline === "time" ? allSlices : rows,
    ),
    ...(showAtlas && { atlas: buildAtlas(f, data.rows, allSlices, slices) }),
    status: data.status,
    profiles: [...new Set(data.rows.map((r) => r.profile))].sort(),
    years: [
      ...new Set([
        Number(data.asOf.slice(0, 4)),
        ...data.rows.map((r) => r.year),
      ]),
    ].sort((a, b) => b - a),
    count: rows.length,
    archive: archiveCounts(rows),
    seconds: slices.reduce((s, r) => s + (r.seconds || 0), 0),
    choices,
    topDays,
    topArtist,
    selectedFrom: from,
    selectedTo: to,
    detailFrom: detail[0]?.at,
    detailTo: detail.at(-1)?.at,
    lastSyncedAt: data.lastSyncedAt,
    tagCheckedAt: data.tagCheckedAt,
    known: rows.filter((r) => r.seconds != null).length,
    ranked,
    periods,
    weekly,
    heat,
    stories: Object.fromEntries(
      Object.entries(stories).map(([key, result]) => {
        if (!result) return [key, null];
        const { ids, ...story } = result;
        return [key, { ...story, count: ids.length }];
      }),
    ),
    activeWeeks: new Set(rows.map((r) => r.weekStart)).size,
    peakWeeks: peak
      ? new Set(
          rows
            .filter((r) => r.weekday === peak.weekday && r.hour === peak.hour)
            .map((r) => r.weekStart),
        ).size
      : 0,
    peak: peak
      ? {
          weekday: peak.weekday,
          hour: peak.hour,
          count: heat[peak.weekday][peak.hour],
        }
      : null,
    page,
    pages,
    total: detail.length,
    plays: detail
      .slice()
      .sort((a, b) => (f.order === "asc" ? a.ms - b.ms : b.ms - a.ms))
      .slice((page - 1) * pageSize, page * pageSize),
    first: rows[0]?.day,
    last: rows.at(-1)?.day,
  };
}
