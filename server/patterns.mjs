import {
  albumKey,
  dayMs,
  hasRelease,
  hasArtist,
  matches,
  maxBy,
  measures,
} from "./core.mjs";
import { calendarDay, primaryGenre } from "./atlas.mjs";
import { halves, previous, wholeYear } from "./trends.mjs";
import { listeningSlices, mergeSlices } from "./hours.mjs";
import { timeZone } from "./timezone.mjs";

export const patternOptions = [
  "panel",
  "cut",
  "source",
  "date",
  "dimension",
  "threshold",
  "page",
  "pending",
  "baseline",
  "night",
  "search",
];
const datePlus = (day, n) =>
  new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);
const month = (r) => r.day.slice(0, 7);
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs);
const proof = (ctx, label, rows) =>
  rows.length ? ctx.evidence(label, rows) : null;
const summary = (ctx, label, rows) => ({
  ...measures(rows),
  evidence: proof(ctx, label, rows),
});
const value = (n, min, max, fallback) =>
  Number.isInteger(+n) && +n >= min && +n <= max ? +n : fallback;
const group = (list, key) => [...Map.groupBy(list, key)];
const sum = (arr) => arr.reduce((s, n) => s + n, 0);
const average = (arr) => sum(arr) / arr.length;
const highest = (values, score) =>
  values.reduce((a, b) => (a == null || score(b) > score(a) ? b : a), null);
const series = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const quantile = (values, fraction) => {
  const x = (values.length - 1) * fraction,
    i = Math.floor(x);
  return values[i] + (x - i) * (values[Math.ceil(x)] - values[i]);
};
function page(items, o, format) {
  const search = o.search?.trim().slice(0, 100) || "";
  if (search)
    items = items.filter((x) =>
      x.label.toLowerCase().includes(search.toLowerCase()),
    );
  const total = items.length,
    pages = Math.ceil(total / 12),
    page = value(o.page, 1, pages, 1);
  return {
    search,
    total,
    pages,
    page,
    items: items.slice((page - 1) * 12, page * 12).map(format),
  };
}
// Always anchor a session to its true opening play. Never join filtered rows
// into invented sessions, or split one at the end of a reporting period.
function started(ctx, rows = ctx.rows) {
  const scope = new Set(rows);
  return ctx.sessions.filter((s) => s.seconds > 0 && scope.has(s.rows[0]));
}
function outsideDates(ctx) {
  const { year, month, from, to, atlasDay, atlasWeek, week, ...filters } =
    ctx.filters;
  return filters;
}
function slices(ctx, filters = ctx.filters) {
  return listeningSlices({ rows: ctx.all, asOf: ctx.asOf }, filters);
}
function week(ctx) {
  const rowsInRange = slices(ctx);
  const groups = Map.groupBy(rowsInRange, (r) => 24 * r.weekday + r.hour);
  const slots = series(168, (i) => {
    const rows = mergeSlices(groups.get(i) || []);
    return {
      ...summary(
        ctx,
        "Weekly hour · " +
          "Mon Tue Wed Thu Fri Sat Sun".split(" ")[Math.floor(i / 24)] +
          " " +
          (i % 24) +
          ":00",
        rows,
      ),
      starts: rows.filter((r) => r.first).length,
      weeks: new Set(rows.map((r) => r.weekStart)).size,
    };
  });
  return { slots, weeks: new Set(rowsInRange.map((r) => r.weekStart)).size };
}

const minuteFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  minute: "2-digit",
});
function owl(ctx, o) {
  const night = value(o.night, 18, 23, 22);
  const timed = slices(ctx).filter((r) => r.seconds > 0);
  const profiles = group(timed, (r) => r.profile).map(([profile, list]) => ({
    profile,
    months: group(list, month).map(([label, rows]) => {
      const late = rows.filter((r) => r.hour >= night || r.hour < 4);
      const total = measures(rows).seconds;
      const seconds = measures(late).seconds;
      return {
        label,
        total,
        seconds,
        share: seconds / total,
        evidence: proof(
          ctx,
          profile + " · night hours · " + label,
          mergeSlices(late),
        ),
      };
    }),
  }));
  const first = group(started(ctx), (s) => {
    const r = s.rows[0];
    return r.hour < 4 ? datePlus(r.day, -1) : r.day;
  }).map(([day, s]) => ({ ...s[0].rows[0], ...calendarDay(day) }));
  const months = group(first, month).map(([label, rows]) => ({
    label,
    splits: [
      rows,
      rows.filter((r) => r.weekday < 5),
      rows.filter((r) => r.weekday >= 5),
    ].map((list, i) => {
      const times = list
        .map(
          (r) =>
            (r.hour < 4 ? r.hour + 24 : r.hour) * 60 +
            Number(minuteFormat.format(r.ms)),
        )
        .sort((a, b) => a - b);
      return list.length
        ? {
            ...summary(
              ctx,
              ["Daily", "Weekday", "Weekend"][i] + " openers · " + label,
              list,
            ),
            q: [0.25, 0.5, 0.75].map((p) => quantile(times, p)),
          }
        : null;
    }),
  }));
  return { months, profiles, night };
}

function midnight(ctx, o) {
  const cut = value(o.cut, 0, 6, 3);
  const dates = new Map();
  const add = (day, row, side) => {
    if (!dates.has(day)) dates.set(day, [[], []]);
    dates.get(day)[side].push(row);
  };
  for (const r of ctx.rows) add(r.day, r, 0);
  // Re-apply date filters after shifting the calendar. A Jan 1 play at 01:00
  // can belong to Dec 31 even when the previous year alone was selected.
  for (const r of ctx.history) {
    const shifted =
      r.hour < cut ? { ...r, ...calendarDay(datePlus(r.day, -1)) } : r;
    if (matches(shifted, ctx.filters)) add(shifted.day, r, 1);
  }
  const daily = [...dates].map(([label, [a, b]]) => ({
    label,
    a: summary(ctx, label + " · midnight", a),
    b: summary(ctx, label + " · " + cut + ":00", b),
    added: b.filter((r) => r.day !== label).length,
    removed: a.filter((r) => r.hour < cut).length,
  }));
  const peaks = ["a", "b"].map((key) =>
    highest(
      daily.filter((x) => x[key].known),
      (x) => x[key].seconds,
    ),
  );
  const busiest = ["a", "b"].map((key) =>
    highest(
      daily.filter((x) => x[key].plays),
      (x) => x[key].plays,
    ),
  );
  const changes = daily
    .filter((x) => x.added + x.removed)
    .sort(
      (a, b) =>
        Math.abs(b.a.seconds - b.b.seconds) -
          Math.abs(a.a.seconds - a.b.seconds) || b.label.localeCompare(a.label),
    );
  return {
    cut,
    peaks,
    busiest,
    ...page(changes, o, (x) => {
      const out = dates.get(x.label)[0].filter((r) => r.hour < cut);
      const incoming = dates.get(x.label)[1].filter((r) => r.day !== x.label);
      return {
        ...x,
        before: datePlus(x.label, -1),
        after: datePlus(x.label, 1),
        out: proof(ctx, x.label + " → " + datePlus(x.label, -1), out),
        incoming: proof(ctx, datePlus(x.label, 1) + " → " + x.label, incoming),
      };
    }),
  };
}

function flow(ctx, o) {
  // Retain every real neighbour. The origin genre constrains the displayed
  // paths, but not the destination or the baseline for expected counts.
  const { primaryGenre: origin, genre, ...filters } = ctx.filters;
  const scope = new Set(ctx.history.filter((r) => matches(r, filters))),
    next = new Map(),
    edges = new Map();
  let total = 0;
  for (const s of ctx.sessions)
    for (let i = 1; i < s.rows.length; i++) {
      const a = s.rows[i - 1],
        b = s.rows[i];
      // When either endpoint starts in a tie, its immediate neighbor is
      // unknowable even if a stable ID puts it first in the database.
      if (
        !scope.has(a) ||
        !scope.has(b) ||
        a.ms === b.ms ||
        a.ms === s.rows[i - 2]?.ms ||
        b.ms === s.rows[i + 1]?.ms
      )
        continue;
      const from = primaryGenre(a),
        to = primaryGenre(b);
      if ([from, to].includes("Unknown")) continue;
      total++;
      next.set(to, (next.get(to) || 0) + 1);
      if (!edges.has(from)) edges.set(from, []);
      edges.get(from).push({ a, b, to });
    }
  const sources = [...edges]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name]) => name);
  const requested = origin || (genre !== "all" ? genre : "") || "";
  const source =
    o.source === "all" ? "" : edges.has(o.source) ? o.source : requested;
  if (source && !sources.includes(source)) sources.unshift(source);
  const links = [...edges]
    .filter(([name]) => !source || source === name)
    .flatMap(([from, pairs]) =>
      group(pairs, (p) => p.to).map(([to, hits]) => {
        const expected = (pairs.length * next.get(to)) / total;
        return {
          from,
          to,
          count: hits.length,
          expected,
          lift: hits.length / expected,
          evidence: proof(ctx, from + " → " + to, [
            ...new Set(hits.flatMap((p) => [p.a, p.b])),
          ]),
        };
      }),
    );
  return { source, sources, total, links, requested };
}

const named = hasArtist;
function discovery(ctx) {
  const debut = new Set(
    group(ctx.history.filter(named), (r) => r.artist).map(
      ([, plays]) => plays[0],
    ),
  );
  const byHour = Map.groupBy(ctx.rows.filter(named), (r) => r.hour);
  const hours = series(24, (i) => {
    const rows = byHour.get(i) || [];
    return {
      fresh: summary(
        ctx,
        "First recorded artists · " + i + ":00",
        rows.filter((r) => debut.has(r)),
      ),
      known: summary(
        ctx,
        "Returning artists · " + i + ":00",
        rows.filter((r) => !debut.has(r)),
      ),
    };
  });
  return {
    hours,
    household: !ctx.filters.profile || ctx.filters.profile === "all",
    excluded: ctx.rows.filter((r) => !named(r)).length,
  };
}

function artistCounts(rows) {
  const result = new Map();
  for (const r of rows) result.set(r.artist, (result.get(r.artist) || 0) + 1);
  return result;
}
function shifts(ctx, o) {
  const filters = outsideDates(ctx);
  const history = Map.groupBy(
    ctx.history.filter((r) => matches(r, filters) && named(r)),
    (r) => r.weekStart,
  );
  const weeks = group(ctx.rows.filter(named), (r) => r.weekStart);
  const results = [];
  for (const [label, rows] of weeks) {
    const before = datePlus(label, -56);
    if (
      label < ctx.from ||
      datePlus(label, 6) > ctx.to ||
      before < ctx.history[0].day ||
      rows.length < 4
    )
      continue;
    const samples = series(8, (i) =>
      history.get(datePlus(before, i * 7)),
    ).filter(Boolean);
    if (samples.length < 4) continue;
    const base = [].concat(...samples);
    if (base.length < 16) continue;

    // Only artists present this week can have gained share. Keep integer
    // counts until the division so nearly equal shifts sort consistently.
    const a = artistCounts(base),
      b = artistCounts(rows);
    const rising = new Set();
    let gained = 0,
      baseline = 0;
    for (const [name, count] of b) {
      const previous = a.get(name) || 0;
      const change = count * base.length - previous * rows.length;
      if (change > 0) {
        rising.add(name);
        gained += change;
        baseline += previous;
      }
    }
    if (!gained) continue;
    const distance = gained / (base.length * rows.length);
    // Total variation is the gain in the advancing artists' combined share.
    // Measure persistence against that same set and the same baseline.
    const target = baseline / base.length + distance / 2;
    let run = 1;
    while (datePlus(label, run * 7 + 6) <= ctx.to) {
      const after = history.get(datePlus(label, run * 7));
      if (
        !after ||
        after.length < 4 ||
        after.filter((r) => rising.has(r.artist)).length / after.length +
          1e-12 <
          target
      )
        break;
      run++;
    }
    results.push({ label, run, distance, rows, before, samples });
  }
  results.sort(
    (a, b) => Number(b.run > 1) - Number(a.run > 1) || b.distance - a.distance,
  );
  // Rank individual movers and register evidence only for visible weeks.
  return page(results, o, ({ label, run, distance, rows, before, samples }) => {
    const base = [].concat(...samples);
    const grouped = Map.groupBy(base.concat(rows), (r) => r.artist);
    const a = artistCounts(base),
      b = artistCounts(rows);
    const deltas = [...grouped.keys()]
      .map((artist) => ({
        artist,
        before: (a.get(artist) || 0) / base.length,
        after: (b.get(artist) || 0) / rows.length,
      }))
      .sort((x, y) => y.after - y.before - (x.after - x.before));
    const format = (x) => ({
      ...x,
      evidence: proof(
        ctx,
        x.artist + " · " + before + " to " + datePlus(label, 6),
        grouped.get(x.artist),
      ),
    });
    return {
      label,
      run,
      distance,
      continuing: datePlus(label, run * 7 + 6) > ctx.to,
      up: deltas
        .filter((x) => x.after > x.before)
        .slice(0, 5)
        .map(format),
      down: deltas
        .filter((x) => x.after < x.before)
        .reverse()
        .slice(0, 5)
        .map(format),
      a: summary(ctx, "Previous eight weeks · " + before, base),
      b: summary(ctx, "Change week · " + label, rows),
      sustained:
        run > 1
          ? proof(
              ctx,
              "Following weeks · " + label,
              series(run - 1, (i) =>
                history.get(datePlus(label, (i + 1) * 7)),
              ).flat(),
            )
          : null,
    };
  });
}

function affinity(ctx, o) {
  const selected = new Set(ctx.rows);
  const albums = group(
    ctx.history.filter((r) => r.album && r.album !== "Unknown album"),
    albumKey,
  )
    .filter(([, rows]) => selected.has(rows[0]))
    .map(([, rows]) => {
      const first = rows[0],
        age = Math.min(90, days(first.day, ctx.asOf) + 1);
      const plays = rows.filter((r) => days(first.day, r.day) < 90);
      return {
        label: first.album + " · " + first.artist,
        start: first.day,
        plays,
        age,
      };
    })
    .sort((a, b) => b.plays.length - a.plays.length);
  const isPending = (x) => days(x.start, ctx.asOf) < 90;
  const pending = albums.filter(isPending).length;
  const partial =
    o.pending === "1" || (o.pending !== "0" && pending === albums.length);
  return {
    partial,
    pending,
    complete: albums.length - pending,
    ...page(
      albums.filter((x) => partial === isPending(x)),
      o,
      ({ label, start, plays, age }) => {
        const increments = series(age, () => 0);
        for (const r of plays) increments[days(start, r.day)]++;
        const early = sum(increments.slice(0, 7)),
          late = sum(increments.slice(30));
        const active = increments.filter((n) => n > 0).length,
          returned = increments.findIndex((n, i) => i > 0 && n > 0);
        const kind = isPending({ start })
          ? "In progress"
          : active === 1
            ? "One listening date"
            : active >= 3 &&
                returned < 7 &&
                early >= 3 &&
                early >= plays.length / 2
              ? "Instant favorite"
              : active >= 3 && late >= 3 && late > (plays.length - late) * 2
                ? "Slow burner"
                : "Returned";
        let count = 0;
        return {
          label,
          start,
          age,
          kind,
          active,
          returned: returned < 0 ? null : returned,
          firstDay: increments[0],
          early,
          late,
          curve: increments.map((n) => (count += n)),
          evidence: proof(ctx, label + " · first 90 days", plays),
        };
      },
    ),
  };
}

function unusual(ctx, o) {
  const filters = outsideDates(ctx);
  const history = ctx.history.filter(
    (r) => matches(r, filters) && r.seconds > 0,
  );
  const byDay = Map.groupBy(
    slices(ctx, filters).filter((r) => r.seconds > 0),
    (r) => r.day,
  );
  const sessions = Map.groupBy(started(ctx, history), (s) => s.rows[0].day);
  const dates = [
    ...new Set(
      ctx.rows
        .filter((r) => r.seconds > 0 && r.day < ctx.asOf)
        .map((r) => r.day),
    ),
  ].reverse();
  const date = dates.includes(o.date)
    ? o.date
    : (dates.find((day) => datePlus(day, -84) >= ctx.history[0].day) ??
      dates[0]);
  if (!date || datePlus(date, -84) < ctx.history[0].day)
    return { date, dates, comparisons: [], covered: false };
  const days = series(13, (i) => datePlus(date, -7 * i));
  const samples = days.map((day) => {
    const plays = byDay.get(day) || [],
      metrics = new Map();
    for (const [key, list] of [
      ...group(plays, (r) => String(r.hour).padStart(2, "0") + ":00"),
      ...group(plays, (r) => "Genre · " + primaryGenre(r)),
    ])
      metrics.set(key, {
        rows: mergeSlices(list),
        seconds: measures(list).seconds,
      });
    const active = sessions.get(day);
    if (active)
      metrics.set("Mean session", {
        seconds: average(active.map((s) => s.seconds)),
        rows: active.flatMap((s) => s.rows),
      });
    return metrics;
  });
  const comparisons = [...new Set(samples.flatMap((m) => [...m.keys()]))]
    .map((label) => {
      const sessions = label === "Mean session";
      const [current, ...previous] = samples.map(
        (m) => m.get(label) ?? (sessions ? null : { rows: [], seconds: 0 }),
      );
      const prior = previous.filter(Boolean);
      if (!current || !prior.length) return null;
      const avg = average(prior.map((d) => d.seconds));
      const deviation = Math.sqrt(
        average(prior.map((d) => (d.seconds - avg) ** 2)),
      );
      const delta = current.seconds - avg;
      return {
        label,
        today: current.seconds,
        avg,
        deviation,
        n: prior.length,
        exceptional:
          prior.length >= 4 && Math.abs(delta) >= Math.max(300, 2 * deviation),
        evidence: proof(ctx, label + " · " + date, current.rows),
        prior: proof(
          ctx,
          label + " · previous weekdays",
          prior.flatMap((x) => x.rows),
        ),
      };
    })
    .filter(Boolean)
    .sort(
      (a, b) =>
        Number(b.exceptional) - Number(a.exceptional) ||
        Math.abs(b.today - b.avg) - Math.abs(a.today - a.avg),
    );
  return { date, dates, comparisons, covered: true };
}

function growth(ctx, o) {
  const all =
    ctx.filters.year === "all" &&
    !ctx.filters.from &&
    !ctx.filters.to &&
    !ctx.filters.atlasWeek &&
    !ctx.filters.atlasDay;
  const range = all ? halves(ctx.history[0]?.day ?? ctx.from, ctx.to) : null;
  if ((all && !range) || ctx.to < ctx.from) return { sides: [], parts: [] };
  const selectedRange = range
    ? { from: range.bFrom, to: range.bTo }
    : { from: ctx.from, to: ctx.to };
  const length = days(selectedRange.from, selectedRange.to) + 1;
  const equal = o.baseline === "equal";
  const priorRange = range
    ? { from: range.aFrom, to: range.aTo }
    : equal
      ? {
          from: datePlus(selectedRange.from, -length),
          to: datePlus(selectedRange.from, -1),
        }
      : previous(selectedRange, wholeYear(ctx.filters));
  const filters = outsideDates(ctx);
  const sides = [priorRange, selectedRange].map(
    ({ from: start, to: end }, i) => {
      const rows =
        all || i === 1
          ? ctx.rows
          : ctx.history.filter((r) => matches(r, filters));
      const sessions = started(
        ctx,
        rows.filter((r) => r.day >= start && r.day <= end),
      );
      const active = new Set(sessions.map((s) => s.rows[0].day)).size,
        seconds = sum(sessions.map((s) => s.seconds));
      return {
        start,
        end,
        active,
        seconds,
        n: sessions.length,
        partial: !ctx.history.length || ctx.history[0].day > start,
        covered: !!ctx.history.length && ctx.history[0].day <= end,
        evidence: proof(
          ctx,
          start + " to " + end,
          sessions.flatMap((s) => s.rows),
        ),
      };
    },
  );
  if (!sides.every((s) => s.covered))
    return { all, length, equal, sides, parts: [] };
  const [a, b] = sides;
  // Standard sequential decomposition. With an empty period hold the rates
  // of the populated side constant and attribute the shift to active days.
  const frequency = a.active ? a.n / a.active : b.n / (b.active || 1);
  const duration = a.n ? a.seconds / a.n : b.seconds / (b.n || 1);
  const dayLevel = b.active * frequency * duration,
    frequencyLevel = b.n * duration;
  return {
    all,
    equal,
    length,
    sides,
    parts: [
      dayLevel - a.seconds,
      frequencyLevel - dayLevel,
      b.seconds - frequencyLevel,
    ],
  };
}

// Intervals are always compared in real elapsed milliseconds, including DST
// repeats. Merge per listener first so two rooms never duplicate that listener.
function merge(rows) {
  const intervals = [];
  for (const r of rows) {
    const end = r.ms + r.seconds * 1000,
      last = intervals.at(-1);
    if (last && r.ms <= last.end) {
      last.end = Math.max(last.end, end);
      last.rows.push(r);
    } else intervals.push({ start: r.ms, end, rows: [r] });
  }
  return intervals;
}
function lengthOf(intervals) {
  return sum(intervals.map((x) => x.end - x.start)) / 1000;
}
function totals(rows) {
  const listener = sum(
    group(rows, (r) => r.profile).map(([, list]) => lengthOf(merge(list))),
  );
  const union = lengthOf(merge(rows));
  return { listener, union };
}
function parallel(ctx, o) {
  const rows = slices(ctx)
    .filter((r) => r.seconds > 0)
    .sort((a, b) => a.ms - b.ms);
  const days = group(rows, (r) => r.day).map(([label, rows]) => ({
    label,
    rows,
    ...totals(rows),
  }));
  const day =
    days.find((d) => d.label === o.date) ||
    highest(days, (d) => d.listener - d.union);
  const lines = group(day?.rows || [], (r) => r.profile).map(
    ([profile, list]) => {
      const merged = merge(list);
      return {
        profile,
        seconds: lengthOf(merged),
        evidence: proof(ctx, profile + " · " + day.label, mergeSlices(list)),
        bars: merged.map(({ start, end, rows }) => ({
          start,
          end,
          evidence: proof(
            ctx,
            profile + " · " + rows[0].track,
            mergeSlices(rows),
          ),
        })),
      };
    },
  );
  return {
    ...totals(rows),
    evidence: proof(ctx, "Timed plays", mergeSlices(rows)),
    dates: days.map((d) => d.label).reverse(),
    day: day && { label: day.label, listener: day.listener, union: day.union },
    lines,
  };
}

function lasting(ctx, o) {
  const dimension = ["genre", "album", "artist"].includes(o.dimension)
    ? o.dimension
    : "artist";
  const scoped = started(ctx);
  const longest = maxBy(scoped, (s) => s.seconds);
  const last = longest?.rows.at(-1);
  const next =
    last &&
    ctx.history.find(
      (r) =>
        r.ms > last.ms &&
        (r.profileId ?? r.profile) === (last.profileId ?? last.profile) &&
        (r.zone ?? null) === (last.zone ?? null),
    );
  const curve = (label, sessions) =>
    [0, 15, 30, 60, 90, 120, 180].map((minutes) => {
      const hits = sessions.filter((s) => s.seconds >= minutes * 60);
      return {
        minutes,
        n: hits.length,
        evidence: proof(
          ctx,
          label + " · " + (minutes ? minutes + "+ min" : "All starts"),
          hits.flatMap((s) => s.rows),
        ),
      };
    });
  const groups = group(
    scoped.filter((s) => !s.tied),
    (s) => {
      const r = s.rows[0];
      return dimension === "genre"
        ? primaryGenre(r)
        : dimension === "album"
          ? albumKey(r)
          : r.artist;
    },
  )
    .map(([name, sessions]) => {
      const r = sessions[0].rows[0];
      return {
        label: dimension === "album" ? r.album + " · " + r.artist : name,
        sessions,
      };
    })
    .sort((a, b) => b.sessions.length - a.sessions.length);
  return {
    dimension,
    // The full selection includes tied starts. Only comparisons by opener
    // require a unique first track, and only those groups are paginated.
    overall: curve("All sessions", scoped),
    longest: longest && {
      start: new Date(longest.start).toISOString(),
      profile: longest.rows[0].profile,
      seconds: longest.seconds,
      plays: longest.rows.length,
      finalTrack: last.track,
      end: new Date(longest.end).toISOString(),
      next: next
        ? {
            gap: Math.max(0, (next.ms - longest.end) / 1000),
            measured: next.seconds != null,
          }
        : null,
      evidence: proof(ctx, "Longest session", longest.rows),
    },
    tied: scoped.filter((s) => s.tied).length,
    ...page(groups, o, ({ label, sessions }) => ({
      label,
      curve: curve(label, sessions),
    })),
  };
}

function gaps(ctx, o) {
  const dimension = ["artist", "profile", "track"].includes(o.dimension)
    ? o.dimension
    : "track";
  const previous = new Map(),
    events = [],
    scope = new Set(ctx.rows);
  for (const r of ctx.history) {
    const key = JSON.stringify([r.profileId ?? r.profile, r.trackId]);
    const prior = previous.get(key);
    if (prior && scope.has(r))
      events.push({ prior, r, delta: (r.ms - prior.ms) / 1000 });
    previous.set(key, r);
  }
  const buckets = [
    300,
    3600,
    86400,
    7 * 86400,
    30 * 86400,
    365 * 86400,
    5 * 365 * 86400,
  ];
  const seriesFor = (list, label) => {
    const sorted = list.map((e) => e.delta).sort((a, b) => a - b);
    const groups = Map.groupBy(
      list,
      (e) => buckets.filter((max) => max <= e.delta).length,
    );
    return {
      label,
      n: list.length,
      median: sorted.length ? quantile(sorted, 0.5) : null,
      bins: series(buckets.length + 1, (i) => {
        const matches = groups.get(i) || [];
        return {
          n: matches.length,
          outside: matches.filter((e) => !scope.has(e.prior)).length,
          evidence: proof(ctx, label + " · repeat interval " + (i + 1), [
            ...new Set(matches.flatMap((e) => [e.prior, e.r])),
          ]),
        };
      }),
    };
  };
  const groups = group(events, (e) =>
    dimension === "track" ? e.r.trackId : e.r[dimension],
  )
    .map(([name, list]) => ({
      label:
        dimension === "track"
          ? list[0].r.track + " · " + list[0].r.artist
          : name,
      list,
    }))
    .sort((a, b) => b.list.length - a.list.length);
  return {
    dimension,
    overall: seriesFor(events, "All repeats"),
    ...page(groups, o, ({ list, label }) => seriesFor(list, label)),
  };
}

function rotation(ctx, o) {
  const threshold = value(o.threshold, 1, 100, 50);
  const timed = ctx.rows.filter((r) => r.seconds > 0);
  const months = group(timed.filter(hasArtist), month).map(([label, list]) => {
    const sorted = group(list, (r) => r.artist)
      .map(([name, plays]) => ({
        name,
        plays,
        seconds: measures(plays).seconds,
      }))
      .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name));
    const total = measures(list).seconds;
    let count = 0,
      cumulative = 0;
    while (
      count < sorted.length &&
      cumulative + 1e-8 < (total * threshold) / 100
    )
      cumulative += sorted[count++].seconds;
    const chosen = sorted.slice(0, count);
    return {
      label,
      total,
      cumulative,
      count,
      before: cumulative - chosen.at(-1).seconds,
      artists: sorted.length,
      evidence: proof(
        ctx,
        "Rotation · " + label,
        chosen.flatMap((x) => x.plays),
      ),
      chosen,
    };
  });
  const selected = months.find((m) => m.label === o.date) || months.at(-1);
  return {
    threshold,
    excluded: timed.filter((r) => !hasArtist(r)).length,
    months: months.map(({ chosen, ...m }) => m),
    selected: selected?.label,
    artists: (selected?.chosen || []).map((x) => ({
      name: x.name,
      seconds: x.seconds,
      evidence: proof(ctx, x.name + " · " + selected.label, x.plays),
    })),
  };
}

function evening(ctx, o) {
  const dimension = ["genre", "decade", "familiar"].includes(o.dimension)
    ? o.dimension
    : "genre";
  const sessions = started(ctx).filter(
    (s) => s.rows.length >= 3 && s.seconds >= 1800,
  );
  const debut = new Map();
  for (const r of ctx.history) {
    const key = JSON.stringify([r.profileId ?? r.profile, r.trackId]);
    if (!debut.has(key)) debut.set(key, r.ms);
  }
  const buckets = series(5, () => new Map());
  for (const s of sessions) {
    let cursor = s.start,
      elapsed = 0;
    for (const r of s.rows) {
      const end = r.ms + r.seconds * 1000;
      const seconds = Math.max(0, end - Math.max(r.ms, cursor)) / 1000;
      cursor = Math.max(cursor, end);
      const name =
        dimension === "genre"
          ? primaryGenre(r)
          : dimension === "decade"
            ? hasRelease(r)
              ? Math.floor(r.release / 10) * 10 + "s"
              : "Unknown"
            : debut.get(JSON.stringify([r.profileId ?? r.profile, r.trackId])) <
                s.start
              ? "Familiar"
              : "New to listener";
      // Split long tracks across the fifths they cover, sharing the same
      // de-overlapped measured time model used to qualify the session.
      for (const [i, bucket] of buckets.entries()) {
        const weight =
          Math.min(elapsed + seconds, ((i + 1) * s.seconds) / 5) -
          Math.max(elapsed, (i * s.seconds) / 5);
        if (weight <= 1e-8) continue;
        if (!bucket.has(name)) bucket.set(name, { seconds: 0, list: [] });
        bucket.get(name).seconds += weight;
        bucket.get(name).list.push(r);
      }
      elapsed += seconds;
    }
  }
  const labels = new Map();
  for (const bucket of buckets)
    for (const [name, b] of bucket)
      labels.set(name, (labels.get(name) || 0) + b.seconds);
  const names = [...labels].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return {
    dimension,
    n: sessions.length,
    names,
    bands: buckets.map((bucket, i) =>
      names.map((name) => {
        const x = bucket.get(name);
        return {
          seconds: x?.seconds || 0,
          evidence: proof(ctx, name + " · stage " + (i + 1), x?.list || []),
        };
      }),
    ),
  };
}
function eras(ctx, o) {
  const years = o.dimension === "year";
  const rows = ctx.rows.filter(hasRelease);
  const key = (r) => (years ? r.release : Math.floor(r.release / 10) * 10);
  const columns = [...new Set(ctx.rows.map((r) => r.year))];
  const entries = group(rows, key)
    .sort((a, b) => b[0] - a[0])
    .map(([release, list]) => {
      const groups = Map.groupBy(list, (r) => r.year);
      const label = String(release) + (years ? "" : "s");
      return {
        label,
        total: summary(ctx, "Released " + label, list),
        cells: columns.map((y) =>
          summary(ctx, label + " releases · " + y, groups.get(y) || []),
        ),
      };
    });
  return {
    years,
    columns,
    entries,
    excluded: ctx.rows.length - rows.length,
    undated: proof(
      ctx,
      "Missing release dates",
      ctx.rows.filter((r) => !hasRelease(r)),
    ),
  };
}

const reports = {
  week,
  owl,
  midnight,
  flow,
  discovery,
  shifts,
  affinity,
  unusual,
  growth,
  parallel,
  lasting,
  gaps,
  rotation,
  evening,
  eras,
};
export function patterns(ctx, options = {}) {
  const panel = Object.hasOwn(reports, options.panel) ? options.panel : "week";
  return {
    panel,
    missing: ctx.rows.filter((r) => !(r.seconds > 0)).length,
    ...reports[panel](ctx, options),
  };
}
