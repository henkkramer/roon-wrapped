import { albumKey, dayMs, hasArtist, measures, ranking } from "./core.mjs";
import { listeningSlices, mergeSlices } from "./hours.mjs";
import { calendarDay } from "./atlas.mjs";
import { comeback } from "./stories.mjs";

function validDate(value) {
  return (
    /^[1-9]\d{3}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
const shift = (day, n) =>
  new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);
const sunday = (day) => shift(day, 6 - calendarDay(day).weekday);
const evidence = (ctx, label, rows) =>
  rows.length ? ctx.evidence(label, rows) : null;
const earlier = (a, b) => (a < b ? a : b);
const later = (a, b) => (a > b ? a : b);

// Replace calendar boundaries for lookbacks, retaining catalog, listener,
// weekday and time-of-day filters. All arithmetic uses local day labels.
function lookbackRows(ctx) {
  const keep = { ...ctx.filters };
  for (const key of [
    "year",
    "month",
    "week",
    "atlasDay",
    "atlasWeek",
    "from",
    "to",
  ])
    delete keep[key];
  return listeningSlices({ rows: ctx.history, asOf: ctx.asOf }, keep);
}

// Attribute listening to the local day it actually happened on. A song
// already playing at midnight adds time, but no second play or discovery.
function timing(ctx, label, slices) {
  const rows = mergeSlices(slices);
  const starts = rows.filter((r) => r.first);
  return {
    ...measures(starts),
    seconds: measures(rows).seconds,
    continued: rows.length - starts.length,
    evidence: evidence(ctx, label, rows),
  };
}

function discovery(ctx, rows) {
  const firsts = new Map();
  for (const r of ctx.history) {
    if (hasArtist(r) && !firsts.has(r.artist)) firsts.set(r.artist, r);
  }
  const inWeek = new Set(rows.map((r) => r.id));
  const candidates = ranking(rows, "artist").filter((a) =>
    inWeek.has(firsts.get(a.value)?.id),
  );
  if (!candidates.length) return null;
  const winner = candidates[0];
  const first = firsts.get(winner.value);
  const hits = rows.filter((r) => r.artist === winner.value);
  return {
    artist: winner.value,
    track: first.track,
    image: first.image || null,
    day: first.day,
    count: winner.count,
    artists: candidates.length,
    tied: candidates[1]?.count === winner.count,
    firstEvidence: ctx.evidence("First recorded play · " + first.artist, [
      first,
    ]),
    evidence: ctx.evidence("Biggest discovery · " + first.artist, hits),
  };
}

function datesInWeek(end, from, to, filters) {
  const days = [];
  for (let i = -6; i <= 0; i++) {
    const date = shift(end, i);
    if (date < from || date > to) continue;
    const local = calendarDay(date);
    if (
      ["month", "week", "weekday"].every(
        (k) =>
          !filters[k] ||
          filters[k] === "all" ||
          String(local[k]) === filters[k],
      )
    )
      days.push(date);
  }
  return days;
}

function recap(ctx, rows, coverage, requested) {
  const from = ctx.from,
    to = earlier(ctx.to, ctx.asOf);
  if (from > to) return null;
  const earliest = sunday(from),
    latest = sunday(to);
  const selected = validDate(requested)
    ? later(earliest, earlier(sunday(requested), latest))
    : latest;
  function find(start, direction) {
    for (
      let d = start;
      d >= earliest && d <= latest;
      d = shift(d, direction * 7)
    ) {
      if (datesInWeek(d, from, to, ctx.filters).length) return d;
    }
    return null;
  }
  const end = find(selected, -1) || find(selected, 1);
  if (!end) return null;
  const selectedDates = datesInWeek(end, from, to, ctx.filters);
  const inProgress = selectedDates.at(-1) === ctx.asOf;
  // There is no complete comparison until at least one selected day has
  // finished. Still let someone revisit today's music on its own.
  const onlyToday = inProgress && selectedDates.length === 1;
  const dates =
    inProgress && !onlyToday ? selectedDates.slice(0, -1) : selectedDates;
  function period(days, label) {
    const events = rows.filter((r) => days.includes(r.day));
    const groups = Map.groupBy(events, (r) => r.day);
    const late = coverage.filter((p) => p.from > days[0]).map((p) => p.profile);
    const available = coverage.some((p) => p.from <= days.at(-1));
    return {
      from: days[0],
      to: days.at(-1),
      available,
      late,
      ...timing(ctx, label, events),
      days: days.map((day) => {
        const plays = groups.get(day) || [];
        return {
          day,
          available: coverage.some((p) => p.from <= day),
          ...timing(ctx, label + " · " + day, plays),
        };
      }),
    };
  }
  // With a partial week, use the same local weekdays from the week before.
  const current = period(dates, "Sunday recap");
  const prior = period(
    dates.map((d) => shift(d, -7)),
    "Preceding week",
  );
  const comparable =
    !onlyToday &&
    current.available &&
    prior.available &&
    !current.late.length &&
    !prior.late.length;
  const selectedRows = ctx.rows.filter((r) => dates.includes(r.day));

  return {
    end,
    current,
    prior,
    previous: find(shift(end, -7), -1),
    next: find(shift(end, 7), 1),
    from,
    to,
    partial:
      dates.length !== 7 ||
      inProgress ||
      current.late.length > 0 ||
      !current.available,
    inProgress,
    onlyToday,
    selectedDate: selectedDates.at(-1),
    deltaPlays: comparable ? current.plays - prior.plays : null,
    deltaSeconds:
      comparable &&
      current.known === current.plays &&
      prior.known === prior.plays
        ? current.seconds - prior.seconds
        : null,
    discovery: discovery(ctx, selectedRows),
    returning: comeback({
      history: ctx.history,
      rows: selectedRows,
      evidence: ctx.evidence,
    }),
  };
}

function onThisDay(ctx, rows, coverage, requested) {
  const anchor =
    validDate(requested) && requested <= ctx.asOf ? requested : ctx.asOf;
  const monthDay = anchor.slice(4),
    year = Number(anchor.slice(0, 4));
  const groups = Map.groupBy(rows, (r) => r.day);
  const dates = [];
  const first = ctx.history[0]?.day;
  const start = first ? Number(first.slice(0, 4)) : year;
  let nonLeap = 0;
  for (let y = year - 1; y >= start; y--) {
    const day = y + monthDay;
    if (!validDate(day)) {
      nonLeap++;
      continue;
    }
    const slices = groups.get(day) || [];
    const plays = slices.filter((r) => r.first);
    const [album, nextAlbum] = ranking(plays, "album");
    const [track, nextTrack] = ranking(plays, "trackId");
    dates.push({
      day,
      ...timing(ctx, "On this day · " + day, slices),
      available: day >= first,
      late: coverage.filter((p) => p.from > day).map((p) => p.profile),
      album: album
        ? {
            title: album.label,
            tied: album.count === nextAlbum?.count,
            artist: album.artist,
            image: album.image,
            count: album.count,
            evidence: ctx.evidence(
              "Most played album · " + day,
              plays.filter((r) => albumKey(r) === album.value),
            ),
          }
        : null,
      track: track
        ? {
            title: track.label,
            tied: track.count === nextTrack?.count,
            artist: track.artist,
            count: track.count,
            evidence: ctx.evidence(
              "Most played track · " + day,
              plays.filter((r) => r.trackId === track.value),
            ),
          }
        : null,
    });
  }
  // Offer a real date that has history, avoiding February 29 rollovers.
  let suggested = null;
  if (!dates.some((d) => d.plays || d.seconds)) {
    for (const r of rows) {
      const target = ctx.asOf.slice(0, 4) + r.day.slice(4);
      const option =
        target <= ctx.asOf
          ? target
          : Number(target.slice(0, 4)) - 1 + target.slice(4);
      if (
        validDate(option) &&
        option > r.day &&
        (!suggested || option > suggested)
      )
        suggested = option;
    }
  }
  return { anchor, dates, nonLeap, suggested };
}

export function capsules(ctx, options = {}) {
  const rows = lookbackRows(ctx);
  const coverage = [...Map.groupBy(ctx.history, (r) => r.profile)].map(
    ([profile, events]) => ({
      profile,
      from: events[0].day,
      to: events.at(-1).day,
    }),
  );
  return {
    asOf: ctx.asOf,
    coverage,
    week: recap(ctx, rows, coverage, options.sunday),
    anniversary: onThisDay(ctx, rows, coverage, options.anniversary),
  };
}
