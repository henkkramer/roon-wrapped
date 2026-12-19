import assert from "node:assert/strict";
import test from "node:test";
import { calendar, prepare, query } from "../server/analytics.mjs";

const atlas = { tab: "Rhythm Atlas", year: "2026" };
function library(plays) {
  return prepare({
    asOf: "2026-12-31",
    coverage: [],
    rows: plays.map(([at, seconds, extra], index) => ({
      id: String(index),
      track: "Track",
      trackId: "track",
      artist: "Artist",
      album: "Album",
      profile: "Pat",
      genre: "Jazz",
      genres: ["Jazz", "Soul"],
      at,
      seconds,
      ...extra,
    })),
  });
}

const history = library([
  ["2025-12-31T22:59:00Z", 120],
  ["2025-12-31T23:15:00Z", 45],
  ["2026-01-02T18:00:00Z", 900, { genre: "Soul", genres: ["Soul"] }],
  ["2026-01-03T08:30:00Z", null, { genre: "", genres: [] }],
  ["2026-01-04T23:30:00Z", 500, { profile: "Sam" }],
  ["2026-01-31T22:59:00Z", 180],
  ["2026-01-31T23:30:00Z", 60],
]);

test("genre progress counts distinct eligible editions in the visible period, including untagged checks", () => {
  const data = library([
    ["2026-03-01T10:00:00Z", 120, { albumId: "c/1" }],
    ["2026-03-01T11:00:00Z", 120, { albumId: "c/1" }],
    ["2026-03-01T12:00:00Z", 120, { albumId: "c/2", genre: "Unknown" }],
    ["2026-03-01T13:00:00Z", 120, { albumId: "c/3", genre: "Unknown" }],
    ["2026-03-01T14:00:00Z", 120, { albumId: "c/4", profile: "Sam" }],
    ["2025-03-01T11:00:00Z", 120, { albumId: "c/5" }],
    ["2026-03-01T15:00:00Z", 120],
  ]);
  assert.equal(query(data, atlas).genreCoverage, undefined);
  data.genreChecks = new Map([
    ["c/1", 2],
    ["c/2", 0],
    ["c/3", null],
    ["c/4", 1],
    ["c/5", 1],
  ]);
  const filter = { ...atlas, profile: "Pat", primaryGenre: "Unknown" };
  const lookup = query(data, filter);
  assert.equal(lookup.count, 2);
  assert.deepEqual(lookup.genreCoverage, { total: 3, checked: 2, tagged: 1 });
  assert.deepEqual(
    query(data, { ...filter, tab: "Listening Console" }).genreCoverage,
    { total: 2, checked: 1, tagged: 0 },
  );
  assert.deepEqual(query(data, atlas).genreCoverage, {
    total: 4,
    checked: 3,
    tagged: 2,
  });
});

test("the default year drills into January using the actual week start", () => {
  const year = Number(atlas.year);
  const instant = year + "-01-01T10:00:00Z";
  const data = library([
    [year - 1 + "-12-31T10:00:00Z", 1200],
    [instant, 90],
  ]);
  const filters = { tab: "Rhythm Atlas" };
  const annual = query(data, filters);
  assert.equal(annual.atlas.level, "year");
  assert.equal(annual.seconds, 90);
  const month = annual.atlas.buckets[0].key;
  const january = query(data, { ...filters, month });
  const first = january.atlas.buckets[0];
  assert.equal(first.key, calendar(instant).weekStart);
  assert.equal(first.from, year + "-01-01");
  const week = query(data, { ...filters, month, atlasWeek: first.key });
  assert.equal(week.atlas.buckets[0].key, year + "-01-01");
  assert.equal(week.atlas.weekLabel, first.label);
  assert.equal(week.seconds, 90);
});

test("year to hour drilldown preserves primary genre, listener and measured seconds", () => {
  let filters = { ...atlas, profile: "Pat", primaryGenre: "Jazz" };
  for (const [level, count, field, key, total] of [
    ["year", 12, "month", "1", 345],
    ["month", 5, "atlasWeek", "2025-12-29", 165],
    ["week", 4, "atlasDay", "2026-01-01", 105],
    ["day", 24, "hour", "0", 105],
  ]) {
    const report = query(history, filters);
    const { buckets } = report.atlas;
    assert.equal(report.atlas.level, level);
    assert.equal(buckets.length, count);
    assert.equal(report.seconds, total);
    assert.equal(
      buckets.reduce((sum, b) => sum + b.seconds, 0),
      total,
    );
    assert.equal(
      buckets.reduce((sum, b) => sum + b.plays, 0),
      report.count,
    );
    const bucket = buckets.find((b) => b.key === key);
    filters = { ...filters, [field]: key };
    const consoleReport = query(history, {
      ...filters,
      tab: "Listening Console",
    });
    assert.equal(consoleReport.atlas, undefined);
    assert.equal(consoleReport.count, bucket.plays);
    assert.equal(consoleReport.seconds, bucket.seconds);
  }
  assert.deepEqual(
    query(history, filters).plays.map((p) => p.id),
    ["1"],
  );
});

test("each play contributes to one genre while the legend retains alternatives", () => {
  const filters = { ...atlas, month: "1", profile: "Pat" };
  const report = query(history, filters);
  assert.deepEqual(report.atlas.genres, [
    { name: "Soul", seconds: 900, plays: 1 },
    { name: "Jazz", seconds: 165, plays: 2 },
    { name: "Unknown", seconds: 0, plays: 1 },
  ]);
  for (const bucket of report.atlas.buckets) {
    assert.equal(
      bucket.genres.reduce((sum, g) => sum + g.seconds, 0),
      bucket.seconds,
    );
    assert.equal(
      bucket.genres.reduce((sum, g) => sum + g.plays, 0),
      bucket.plays,
    );
  }
  const soul = query(history, { ...filters, primaryGenre: "Soul" });
  assert.deepEqual(soul.atlas.genres, report.atlas.genres);
  assert.equal(soul.seconds, 900);
  assert.equal(query(history, { ...filters, genre: "Soul" }).seconds, 1065);
  assert.equal(
    query(history, { ...filters, primaryGenre: "Unknown" }).known,
    0,
  );
});

test("the palette keeps the nine leading known genres across years and profiles", () => {
  const rows = library(
    Array.from({ length: 12 }, (_, i) => [
      i === 1 ? "2026-02-01T14:00:00Z" : "2025-02-01T14:00:00Z",
      i * 10,
      {
        genre: i === 11 ? "Unknown" : "Genre " + i,
        profile: i === 1 ? "Pat" : "Sam",
      },
    ]),
  );
  const { palette } = query(rows, {
    ...atlas,
    profile: "Pat",
    primaryGenre: "Genre 1",
  }).atlas;
  assert.deepEqual(
    palette,
    Array.from({ length: 9 }, (_, i) => "Genre " + (10 - i)),
  );
});

test("partial weeks retain the Monday key while their date range stays inside the month", () => {
  const jan = query(history, { ...atlas, month: "1" }).atlas.buckets.at(-1);
  const feb = query(history, { ...atlas, month: "2" }).atlas.buckets[0];
  assert.equal(jan.key, "2026-01-26");
  assert.equal(jan.key, feb.key);
  assert.equal(jan.to, "2026-01-31");
  assert.equal(feb.from, "2026-02-01");
  assert.equal(feb.to, "2026-02-01");
  assert.equal(jan.seconds, 60);
  assert.equal(feb.seconds, 180);
  const first = query(history, { ...atlas, year: "2027", month: "1" }).atlas
    .buckets[0];
  assert.equal(first.key, "2026-12-28");
  assert.equal(first.label, "W53");
  assert.equal(first.plays, 0);
});

test("all-time and custom dates show only the applicable years and clipped child dates", () => {
  const filters = {
    ...atlas,
    year: "all",
    from: "2025-12-31",
    to: "2026-01-02",
  };
  const { buckets } = query(history, filters).atlas;
  assert.deepEqual(
    buckets.map((b) => [b.key, b.seconds]),
    [
      ["2025", 60],
      ["2026", 1005],
    ],
  );
  const jan = query(history, { ...filters, year: "2026", month: "1" }).atlas
    .buckets;
  assert.equal(jan.length, 1);
  assert.equal(jan[0].from, "2026-01-01");
  assert.equal(jan[0].to, "2026-01-02");
  assert.equal(jan[0].seconds, 1005);
  assert.deepEqual(
    query(library([]), { ...atlas, year: "all" }).atlas.buckets,
    [],
  );
});

test("the weekly chart assigns plays to starts and minutes to each local hour", () => {
  const data = library([
    ["2026-01-04T23:59:00Z", 120],
    ["2026-01-11T23:10:00Z", null],
    ["2026-01-11T23:20:00Z", 0],
    ["2026-01-11T23:40:00Z", 30, { profile: "Sam" }],
    ["2026-01-11T23:50:00Z", 40, { genre: "Soul" }],
    ["2026-01-16T18:00:00Z", 900],
    ["2026-02-01T23:15:00Z", 300],
  ]);
  const filters = {
    ...atlas,
    month: "1",
    profile: "Pat",
    primaryGenre: "Jazz",
  };
  const { weekly, heat, peak, count, seconds, known } = query(data, filters);
  assert.equal(weekly.length, 7);
  assert.ok(weekly.every((day) => day.length === 24));
  assert.deepEqual(weekly[0][0], { plays: 3, seconds: 60, known: 2 });
  assert.deepEqual(weekly[4][19], { plays: 1, seconds: 900, known: 1 });
  assert.deepEqual(peak, { weekday: 0, hour: 0, count: 3 });
  assert.deepEqual(
    heat,
    weekly.map((day) => day.map((slot) => slot.plays)),
  );
  for (const [field, expected] of Object.entries({
    plays: count,
    seconds,
    known,
  }))
    assert.equal(
      weekly.flat().reduce((sum, slot) => sum + slot[field], 0),
      expected,
    );
  const detail = query(data, {
    ...filters,
    tab: "Listening Console",
    weekday: "0",
    hour: "0",
  });
  assert.equal(detail.count, weekly[0][0].plays);
  assert.equal(detail.seconds, weekly[0][0].seconds);
  assert.equal(detail.known, weekly[0][0].known);
  assert.deepEqual(query(data, atlas).weekly[0][0], {
    plays: 6,
    seconds: 430,
    known: 5,
  });
});

test("Wrapped and Atlas agree on the weekday breakdown and history at each calendar level", () => {
  let filters = { ...atlas, profile: "Pat", primaryGenre: "Jazz" };
  for (const key of ["month", "atlasWeek", "atlasDay", "hour"]) {
    const report = query(history, filters);
    const home = query(history, { ...filters, tab: "Wrapped" });
    assert.deepEqual(home.atlas, report.atlas);
    const first = home.atlas.buckets[0];
    for (const metric of ["plays", "seconds", "known"]) {
      const sum = (slots) => slots.reduce((n, s) => n + s[metric], 0);
      assert.equal(
        sum(home.atlas.buckets.flatMap((b) => b.weekdays)),
        sum(report.weekly.flat()),
      );
    }
    for (const [weekday, slot] of first.weekdays.entries()) {
      const detail = query(history, {
        ...filters,
        [key]: first.key,
        weekday: String(weekday),
        tab: "Listening Console",
      });
      assert.deepEqual(slot, {
        plays: detail.count,
        seconds: detail.seconds,
        known: detail.known,
      });
    }
    filters = { ...filters, [key]: first.key };
  }
});

test("Mondays distinguish two W1s and time drill-downs include just the minutes inside the chosen hour", () => {
  const events = library([
    ["2025-01-01T10:00:00Z", 120],
    ["2025-12-29T10:00:00Z", 120],
    ["2026-01-01T22:59:00Z", 720],
  ]);
  const year = query(events, { ...atlas, year: "2025" });
  const active = year.periods.week.filter((b) => b.plays);
  assert.deepEqual(
    active.map((b) => b.weekStart),
    ["2024-12-30", "2025-12-29"],
  );
  for (const b of active)
    assert.equal(
      query(events, { year: "2025", atlasWeek: b.weekStart }).count,
      1,
    );
  const clock = query(events, atlas);
  assert.deepEqual(clock.weekly[3][23], { plays: 1, seconds: 60, known: 1 });
  assert.deepEqual(clock.weekly[4][0], { plays: 0, seconds: 660, known: 0 });
  const slice = query(events, {
    year: "2026",
    hour: "0",
    weekday: "4",
    timeline: "time",
  });
  assert.equal(slice.count, 0);
  assert.equal(slice.total, 1);
  assert.equal(slice.plays[0].contribution, 660);
  assert.equal(slice.plays[0].seconds, 720);
});
test("a track through a clock change keeps its elapsed duration and a single start", () => {
  const dst = library([
    ["2026-03-29T00:55:00Z", 900],
    ["2026-10-25T00:55:00Z", 900],
  ]);
  const report = query(dst, atlas);
  assert.deepEqual(
    report.periods.hour.slice(1, 4).map((b) => [b.plays, b.seconds]),
    [
      [1, 300],
      [1, 900],
      [0, 600],
    ],
  );
  assert.equal(report.seconds, 1800);
});
test("the day view groups the repeated 02:00 hour and leaves the skipped hour empty", () => {
  const dst = library([
    ["2026-03-29T00:15:00Z", 100],
    ["2026-03-29T01:15:00Z", 300],
    ["2026-10-25T00:15:00Z", 70],
    ["2026-10-25T01:15:00Z", 40],
  ]);
  const spring = query(dst, {
    ...atlas,
    month: "3",
    atlasWeek: "2026-03-23",
    atlasDay: "2026-03-29",
  });
  assert.equal(spring.atlas.buckets[2].seconds, 0);
  assert.equal(spring.atlas.buckets[3].seconds, 300);
  assert.deepEqual(spring.weekly[6][2], { plays: 0, seconds: 0, known: 0 });
  assert.deepEqual(spring.weekly[6][3], { plays: 1, seconds: 300, known: 1 });
  const autumn = query(dst, {
    ...atlas,
    month: "10",
    atlasWeek: "2026-10-19",
    atlasDay: "2026-10-25",
  });
  assert.equal(autumn.atlas.buckets[2].seconds, 110);
  assert.equal(autumn.atlas.buckets[2].plays, 2);
  assert.deepEqual(autumn.weekly[6][2], { plays: 2, seconds: 110, known: 2 });
});
