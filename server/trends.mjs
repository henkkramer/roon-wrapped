import { calendarDay, primaryGenre } from "./atlas.mjs";
import { listeningSlices, mergeSlices } from "./hours.mjs";
import { dayMs, matches, measures, hasArtist } from "./core.mjs";

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const valid = (day) =>
  /^[1-9]\d{3}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  iso(day) === day;

export function previous({ from, to }, calendarYear = false) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  // A single day or arbitrary range uses the preceding equal number of dates.
  // Align calendar months and years by date, including month/year to date.
  if ((calendarYear || from < to) && from.endsWith("-01")) {
    const y = Number(from.slice(0, 4)),
      m = Number(from.slice(5, 7));
    if (!calendarYear && from.slice(0, 7) === to.slice(0, 7)) {
      const priorEnd = start - dayMs;
      const full = iso(end + dayMs).endsWith("-01");
      return {
        from: iso(Date.UTC(y, m - 2, 1)),
        to: full
          ? iso(priorEnd)
          : iso(Math.min(priorEnd, Date.UTC(y, m - 2, Number(to.slice(-2))))),
      };
    }
    if (m === 1 && to.slice(0, 4) === String(y)) {
      const until = String(y - 1) + to.slice(4);
      return {
        from: String(y - 1) + "-01-01",
        to: valid(until) ? until : String(y - 1) + "-02-28",
      };
    }
  }
  return { from: iso(start - (end - start) - dayMs), to: iso(start - dayMs) };
}

// All time has no preceding history. Compare equal spans inside recorded
// history, dropping the oldest day if the length is odd.
export function halves(from, to) {
  const end = Date.parse(to);
  const half = Math.floor(((end - Date.parse(from)) / dayMs + 1) / 2);
  if (!(half > 0)) return null;
  return {
    aFrom: iso(end - (2 * half - 1) * dayMs),
    aTo: iso(end - half * dayMs),
    bFrom: iso(end - (half - 1) * dayMs),
    bTo: to,
  };
}

export function wholeYear(f) {
  return (
    f.year &&
    f.year !== "all" &&
    !f.month &&
    !f.from &&
    !f.to &&
    !f.atlasDay &&
    !f.atlasWeek
  );
}

function summary(ctx, label, list) {
  return {
    ...measures(list),
    evidence: list.length ? ctx.evidence(label, list) : null,
  };
}

function scope(ctx, options, key, defaults, warnings) {
  const prefix = key.toLowerCase();
  let from = options[prefix + "From"] || defaults.from;
  let to = options[prefix + "To"] || defaults.to;
  if (!valid(from) || !valid(to) || to < from) {
    warnings.push("Invalid dates for " + key + ". Showing its default range.");
    ({ from, to } = defaults);
  }
  if (to > ctx.asOf) {
    warnings.push("Future dates are excluded from " + key + ".");
    to = ctx.asOf;
  }
  const profile = options[prefix + "Profile"] || ctx.filters.profile || "all";
  const history =
    profile === "all" ? ctx.all : ctx.indexes.profile.get(profile) || [];
  const earliest = history[0]?.day ?? null,
    lastSeen = history.at(-1)?.day ?? null;
  // Override the two calendar ranges and profiles independently, retaining
  // day-of-week, hour, room and catalog constraints on both sides.
  const filters = {
    ...ctx.filters,
    profile,
    from,
    to,
    year: undefined,
    atlasWeek: undefined,
    atlasDay: undefined,
    month: ctx.filters.year === "all" ? ctx.filters.month : undefined,
  };
  const rows = history.filter((row) => matches(row, filters));
  const covered = !!earliest && earliest <= to && from <= to;
  const start = covered && earliest > from ? earliest : from;
  // Wheel evidence shows the portion of each track heard inside the
  // selected window. Counts keep their usual meaning of starts in that window.
  const slices =
    options.panel === "wheels"
      ? listeningSlices({ rows: ctx.all, asOf: ctx.asOf }, filters)
      : null;
  const contributors = slices && mergeSlices(slices);
  const label = key + " · " + from + " – " + to;
  const info = {
    key,
    profile,
    from,
    to,
    earliest,
    latest: rows.at(-1)?.day ?? null,
    lastSeen,
    covered,
    start,
    ...(contributors
      ? {
          ...measures(rows),
          seconds: measures(contributors).seconds,
          contributions: contributors.length,
          evidence: contributors.length
            ? ctx.evidence(label + " · time within selection", contributors)
            : null,
        }
      : summary(ctx, label, rows)),
  };
  return { rows, info, filters, slices };
}

function waterfall(ctx, sides, field) {
  const dimension = ["artist", "genre", "profile"].includes(field)
    ? field
    : "artist";
  if (!sides.every(({ info: s }) => s.covered && (!s.plays || s.known))) {
    return { panel: "change", dimension, difference: null, max: 0, steps: [] };
  }
  const key =
    dimension === "genre" ? primaryGenre : (row) => row[dimension] || "Unknown";
  const [a, b] = sides.map((s) => Map.groupBy(s.rows, key));
  const sorted = [...new Set([...a.keys(), ...b.keys()])]
    .map((name) => {
      const lists = [a.get(name) || [], b.get(name) || []];
      return {
        name,
        lists,
        delta: measures(lists[1]).seconds - measures(lists[0]).seconds,
      };
    })
    .sort(
      (x, y) =>
        Math.abs(y.delta) - Math.abs(x.delta) ||
        x.name.localeCompare(y.name, "en"),
    );
  const head = sorted.slice(0, 8),
    tail = sorted.slice(8);
  if (tail.length)
    head.push({
      name: "Other",
      size: tail.length,
      lists: sides.map((_, i) => tail.flatMap((t) => t.lists[i])),
      delta: tail.reduce((n, t) => n + t.delta, 0),
    });
  let level = sides[0].info.seconds;
  const steps = head.map(({ name, lists, delta, size }) => {
    const before = level;
    level += delta;
    const label = name + (size ? " (" + size + " combined)" : "");
    return {
      label,
      before,
      after: level,
      delta,
      values: lists.map((list, i) =>
        summary(ctx, sides[i].info.key + " · " + label, list),
      ),
    };
  });
  return {
    panel: "change",
    dimension,
    steps,
    difference: level - sides[0].info.seconds,
    max: Math.max(sides[0].info.seconds, ...steps.map((s) => s.after)),
  };
}

function clocks(ctx, sides) {
  let maximum = 0,
    peak = 0,
    best = -1;
  const clocks = sides.map(({ info, slices: rows }) => {
    const groups = Map.groupBy(rows, (row) => row.hour);
    return Array.from({ length: 24 }, (_, hour) => {
      const slices = groups.get(hour) || [];
      const list = mergeSlices(slices);
      const bins = Map.groupBy(slices, (row) => row.weekday);
      const weekdays = Array.from(
        { length: 7 },
        (_, i) => measures(bins.get(i) || []).seconds,
      );
      maximum = Math.max(maximum, ...weekdays);
      return {
        weekdays,
        starts: list.filter((r) => r.first).length,
        ...summary(
          ctx,
          info.key + " · " + String(hour).padStart(2, "0") + ":00",
          list,
        ),
      };
    });
  });
  for (let hour = 0; hour < 24; hour++) {
    const total = clocks[0][hour].seconds + clocks[1][hour].seconds;
    if (total > best) {
      best = total;
      peak = hour;
    }
  }
  return { panel: "wheels", maximum, peak, clocks };
}

function months(ctx, side) {
  const { info, rows, filters } = side;
  const groups = Map.groupBy(rows, (row) => row.day.slice(0, 7));
  const result = [];
  // Bound month bins to the local collection, allowing a full empty year
  // before the first import even when a custom date reaches far into the past.
  const cursor = new Date(info.from.slice(0, 7) + "-01T00:00:00Z");
  const floor = Number((ctx.all[0]?.day || ctx.asOf).slice(0, 4)) - 1;
  if (cursor.getUTCFullYear() < floor) cursor.setUTCFullYear(floor, 0, 1);
  while (iso(cursor) <= info.to && info.from <= info.to) {
    const month = iso(cursor).slice(0, 7),
      number = cursor.getUTCMonth() + 1;
    cursor.setUTCMonth(number);
    if (
      filters.month &&
      filters.month !== "all" &&
      Number(filters.month) !== number
    )
      continue;
    const list = groups.get(month) || [];
    const end = iso(cursor.getTime() - dayMs);
    const available = info.covered && info.start <= end;
    const partial =
      info.start > month + "-01" || info.to < end || end >= ctx.asOf;
    result.push({ list, month, partial, available });
  }
  return result;
}

function races(ctx, sides) {
  const races = sides.map((side) => {
    let last = new Map();
    const first = new Map();
    const history =
      side.info.profile === "all"
        ? ctx.all
        : ctx.indexes.profile.get(side.info.profile) || [];
    for (const r of history)
      if (hasArtist(r) && !first.has(r.artist))
        first.set(r.artist, r.day.slice(0, 7));
    return months(ctx, side).map(({ list, month, ...info }) => {
      const named = list.filter(hasArtist);
      const sorted = [...Map.groupBy(named, (r) => r.artist)].sort(
        ([x, xs], [y, ys]) => ys.length - xs.length || x.localeCompare(y, "en"),
      );
      const current = new Map();
      let rank = 0;
      const top = [];
      for (const [index, [artist, plays]] of sorted.entries()) {
        if (!index || sorted[index - 1][1].length !== plays.length)
          rank = index + 1;
        const entry = { artist, rank, plays: plays.length, month, list: plays };
        current.set(artist, entry);
        if (index >= 10) continue;
        const prior = last.get(artist);
        const evidence = (entry) =>
          ctx.evidence(
            side.info.key + " · " + entry.month + " · " + artist,
            entry.list,
          );
        top.push({
          artist,
          rank,
          plays: plays.length,
          evidence: evidence(entry),
          firstMonth: first.get(artist) === month,
          tied:
            index + 1 !== rank ||
            sorted[index + 1]?.[1].length === plays.length,
          previous: prior
            ? {
                month: prior.month,
                rank: prior.rank,
                plays: prior.plays,
                evidence: evidence(prior),
              }
            : null,
        });
      }
      last = current;
      return {
        ...info,
        month,
        top,
        excluded: list.length - named.length,
        cutTie:
          sorted.length > 10 && sorted[9][1].length === sorted[10][1].length,
      };
    });
  });
  return { panel: "race", races };
}

function currents(ctx, sides) {
  const ranking = (rows) =>
    [...Map.groupBy(rows, primaryGenre)]
      .filter(([name]) => name !== "Unknown")
      .map(([name, list]) => ({ name, seconds: measures(list).seconds }))
      .sort(
        (a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name, "en"),
      )
      .slice(0, 9)
      .map((d) => d.name);
  const palette = ranking(ctx.all);
  const selected = sides.flatMap((s) => s.rows);
  const names = ranking(selected);
  // Reserve distinct bins for missing tags and the aggregate tail, even if a
  // real genre happens to be called Other.
  const key = (r) => {
    const name = primaryGenre(r);
    return name === "Unknown" || names.includes(name) ? name : null;
  };
  const labels = [...names];
  if (selected.some((r) => key(r) === null)) labels.push(null);
  if (selected.some((r) => key(r) === "Unknown")) labels.push("Unknown");
  let maximum = 0;
  const currents = sides.map((side) =>
    months(ctx, side).map(({ list, ...info }) => {
      const label = side.info.key + " · " + info.month;
      const total = summary(ctx, label, list);
      maximum = Math.max(maximum, total.seconds);
      const groups = Map.groupBy(list, key);
      const bands = labels.map((name) => {
        const bin = summary(
          ctx,
          label + " · " + (name ?? "Other genres"),
          groups.get(name) || [],
        );
        return {
          ...bin,
          share: total.seconds ? bin.seconds / total.seconds : null,
        };
      });
      return { ...info, ...total, bands };
    }),
  );
  return { panel: "genres", currents, labels, palette, maximum };
}

const dayLabels = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
  "Weekdays",
  "Weekend",
];
function typical(ctx, sides) {
  let maximum = 0;
  const days = sides.map(({ info, filters }) => {
    const counts = Array(9).fill(0);
    const eligible = new Set();
    if (info.covered)
      for (
        let ms = Date.parse(info.start);
        ms <= Date.parse(info.to);
        ms += dayMs
      ) {
        const day = iso(ms);
        if (day >= ctx.asOf) break;
        const date = calendarDay(day);
        if (
          !matches(date, {
            weekday: filters.weekday,
            week: filters.week,
            month: filters.month,
          })
        )
          continue;
        counts[date.weekday]++;
        counts[date.weekday < 5 ? 7 : 8]++;
        eligible.add(day);
      }
    const included = listeningSlices(
      { rows: ctx.all, asOf: ctx.asOf },
      filters,
    ).filter((r) => eligible.has(r.day));
    return counts.map((dates, i) => {
      const label = dayLabels[i];
      const list = included.filter((r) =>
        i < 7 ? r.weekday === i : i === 7 ? r.weekday < 5 : r.weekday >= 5,
      );
      const total = summary(ctx, info.key + " · " + label, mergeSlices(list));
      const active = new Set(list.map((r) => r.day)).size;
      const mean =
        dates && (!total.plays || total.known) ? total.seconds / dates : null;
      maximum = Math.max(maximum, mean ?? 0);
      return { label, dates, active, mean, ...total };
    });
  });
  return { panel: "typical", days, maximum };
}

export function trends(ctx, options = {}) {
  const warnings = [];
  const all =
    ctx.filters.year === "all" &&
    !ctx.filters.from &&
    !ctx.filters.to &&
    !ctx.filters.atlasWeek &&
    !ctx.filters.atlasDay &&
    !options.aFrom &&
    !options.aTo &&
    !options.bFrom &&
    !options.bTo;
  const split = all && halves(ctx.history[0]?.day ?? ctx.from, ctx.to);
  const ranges = split ? { ...options, ...split } : options;
  const b = scope(ctx, ranges, "B", ctx, warnings);
  const a = scope(
    ctx,
    ranges,
    "A",
    b.info.from <= b.info.to
      ? previous(
          b.info,
          wholeYear(ctx.filters) && !options.bFrom && !options.bTo,
        )
      : b.info,
    warnings,
  );
  const sides = [a, b];
  const panels = new Map([
    ["change", waterfall],
    ["wheels", clocks],
    ["race", races],
    ["genres", currents],
    ["typical", typical],
  ]);
  const render = panels.get(options.panel) || waterfall;
  return {
    asOf: ctx.asOf,
    profiles: [...ctx.indexes.profile.keys()].sort(),
    warnings,
    split: !!split,
    suggestion:
      a.info.earliest && b.info.earliest
        ? halves(
            [a.info.earliest, b.info.earliest].sort().at(-1),
            [a.info.lastSeen, b.info.lastSeen].sort()[0],
          )
        : null,
    sides: sides.map((s) => s.info),
    ...render(ctx, sides, options.dimension),
  };
}
