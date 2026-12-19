const dayMs = 86400000;
const monthNames = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const weekdays = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Use UTC arithmetic on local calendar dates so adding a day always advances
// one date, even across daylight-saving transitions.
export function calendarDay(day) {
  const mid = Date.parse(day + "T00:00:00Z");
  const weekday = (new Date(mid).getUTCDay() + 6) % 7;
  const monday = mid - weekday * dayMs;
  const thursday = new Date(monday + 3 * dayMs);
  const week = Math.ceil(
    (thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1) + dayMs) /
      (7 * dayMs),
  );
  return {
    day,
    weekday,
    week,
    weekStart: isoDay(monday),
    month: Number(day.slice(5, 7)),
    year: Number(day.slice(0, 4)),
  };
}

function periods(filters, years) {
  const { year, month, atlasWeek, atlasDay } = filters;
  const buckets = [];
  function add(key, label, from, to) {
    if (filters.from > from) from = filters.from;
    if (filters.to && filters.to < to) to = filters.to;
    if (from <= to) buckets.push({ key: String(key), label, from, to });
  }

  if (year === "all") {
    for (const y of years) add(y, String(y), y + "-01-01", y + "-12-31");
    return { level: "all", field: "year", buckets };
  }
  if (!month || month === "all") {
    if (/^[1-9]\d{3}$/.test(year)) {
      monthNames.forEach((name, i) => {
        add(
          i + 1,
          name,
          isoDay(Date.UTC(year, i, 1)),
          isoDay(Date.UTC(year, i + 1, 0)),
        );
      });
    }
    return { level: "year", field: "month", buckets };
  }

  // Keep the actual Monday as the week identity even for a partial first
  // week. Its visible date extent belongs only to the selected month.
  let weekLabel;
  if (/^[1-9]\d{3}$/.test(year) && /^(?:[1-9]|1[0-2])$/.test(month)) {
    const last = Date.UTC(year, month, 0);
    for (let ms = Date.UTC(year, month - 1, 1); ms <= last; ms += dayMs) {
      const day = isoDay(ms);
      const { weekday, week, weekStart } = calendarDay(day);
      if (!atlasWeek) {
        const end = Math.min(ms + (6 - weekday) * dayMs, last);
        add(weekStart, "W" + String(week).padStart(2, "0"), day, isoDay(end));
        ms = end;
      } else if (weekStart === atlasWeek) {
        weekLabel = "W" + String(week).padStart(2, "0");
        if (!atlasDay) add(day, weekdays[weekday], day, day);
        else if (day === atlasDay) {
          for (let hour = 0; hour < 24; hour++)
            add(hour, String(hour).padStart(2, "0"), day, day);
        }
      }
    }
  }
  if (!atlasWeek) return { level: "month", field: "weekStart", buckets };
  if (!atlasDay) return { level: "week", field: "day", buckets, weekLabel };
  return { level: "day", field: "hour", buckets, weekLabel };
}

export const primaryGenre = (row) => row.genre || "Unknown";

export function groupByGenre(rows) {
  const groups = new Map();
  for (const row of rows) {
    const name = primaryGenre(row);
    if (!groups.has(name)) groups.set(name, { name, seconds: 0, plays: 0 });
    const group = groups.get(name);
    group.seconds += row.seconds ?? 0;
    if (row.first !== false) group.plays++;
  }
  return [...groups.values()].sort(
    (a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name, "en"),
  );
}

export function buildAtlas(filters, libraryRows, periodRows, selectedRows) {
  const years = new Set(periodRows.map((row) => row.year));
  const { level, field, buckets, weekLabel } = periods(filters, years);
  const byKey = Map.groupBy(selectedRows, (row) => String(row[field]));
  return {
    level,
    weekLabel,
    palette: groupByGenre(libraryRows)
      .filter((group) => group.name !== "Unknown")
      .slice(0, 9)
      .map((group) => group.name),
    genres: groupByGenre(periodRows),
    buckets: buckets.map((bucket) => {
      const rows = byKey.get(bucket.key) || [];
      const weekdays = Array.from({ length: 7 }, () => ({
        plays: 0,
        seconds: 0,
        known: 0,
      }));
      for (const row of rows) {
        const day = weekdays[row.weekday];
        if (row.first !== false) day.plays++;
        if (row.seconds != null) {
          day.seconds += row.seconds;
          if (row.first !== false) day.known++;
        }
      }
      return {
        ...bucket,
        weekdays,
        seconds: rows.reduce((total, row) => total + (row.seconds ?? 0), 0),
        plays: rows.reduce((n, r) => n + Number(r.first !== false), 0),
        genres: groupByGenre(rows),
      };
    }),
  };
}
