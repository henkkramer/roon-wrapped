import test from "node:test";
import assert from "node:assert/strict";
import { prepare, calendar, dayMs } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";

const monday = Date.parse("2026-01-05T12:00:00Z");
let serial = 0;
function play(day = 0, minutes = 0, fields = {}) {
  const id = String(++serial);
  return {
    id,
    artist: "Mara",
    trackId: "a",
    track: "Sky",
    profile: "Alex",
    album: "Clouds",
    albumId: "c",
    genre: "Folk",
    seconds: 180,
    at: new Date(monday + day * dayMs + minutes * 60000).toISOString(),
    release: 1988,
    ...fields,
  };
}
function run(panel, rows, options = {}, filters = {}) {
  const data = prepare({ rows, asOf: "2027-06-30" });
  const params = {
    year: "all",
    view: "atlasMore",
    "opt.panel": String(panel),
    ...filters,
  };
  for (const [k, v] of Object.entries(options)) params["opt." + k] = String(v);
  const { result } = insights(data, params);
  const proof = (inspect) => {
    assert.ok(inspect);
    const p = insights(data, { ...params, inspect }).proof;
    assert.ok(!p.expired);
    return p;
  };
  return {
    ...result,
    proof,
    ids: (x) => proof(x.evidence).rows.map((r) => r.id),
  };
}
test("Atlas extras support empty filters, missing tags and unrecognized options", () => {
  for (let panel = 112; panel <= 126; panel++) {
    for (const rows of [
      [],
      [
        play(0, 0, {
          seconds: null,
          release: null,
          artist: "Unknown",
          genre: null,
        }),
      ],
    ]) {
      const r = run(panel, rows, {
        slot: "-1",
        gap: 99,
        order: "constructor",
        page: 900,
        genreA: "__proto__",
      });
      assert.equal(r.panel, panel);
      const validate = (x) => {
        if (typeof x === "number") assert.ok(Number.isFinite(x));
        if (x && typeof x === "object") Object.values(x).forEach(validate);
      };
      validate(r);
    }
  }
  assert.equal(run("prototype", []).panel, 112);
});
test("112 counts a weekday once per matching calendar week and exposes misses and all starts", () => {
  const a = play(),
    b = play(0, 13),
    c = play(14, 14);
  const r = run(
    112,
    [a, b, play(7, 15), play(7, 1, { profile: "Other" }), c],
    {},
    { profile: "Alex" },
  );
  assert.equal(r.total, 1);
  assert.equal(r.items[0].hitCount, 2);
  assert.deepEqual(
    r.items[0].weeks.map((x) => !!x.evidence),
    [true, false, true],
  );
  assert.deepEqual(r.ids(r.items[0].weeks[0]), [a.id, b.id]);
  assert.deepEqual(r.ids(r.items[0]), [a.id, b.id, c.id]);
});
test("113 splits measured listening across hours, counts distinct dates and retains one calendar denominator", () => {
  const hour = calendar(monday).hour;
  const r = run(
    113,
    [
      play(0, 59, { seconds: 120 }),
      play(0, 60, { profile: "Taylor" }),
      play(3, 60),
      play(3, 62, { seconds: null }),
    ],
    { slot: hour + 1 },
  );
  assert.equal(r.slots[hour].seconds, 60);
  assert.equal(r.slots[hour + 1].seconds, 420);
  assert.equal(r.slots[hour + 1].days, 2);
  assert.equal(r.missing, 1);
  assert.equal(r.days, 4);
  assert.equal(r.proof(r.calendar[0].evidence).seconds, 240);
  const narrow = run(113, [play(0, 0), play(21, 0)], {}, { weekday: "0" });
  assert.equal(narrow.days, 4);
});
test("114 finds excess half-hour share over the whole selected day across at least three dates", () => {
  const a = Array.from({ length: 3 }, (_, i) => play(i, 30));
  const b = Array.from({ length: 3 }, (_, i) => play(i, 60, { artist: "Ivo" }));
  const r = run(114, [...a, ...b, play(4, 31, { artist: "Guest" })], {
    slot: calendar(monday).hour * 2 + 1,
  });
  assert.equal(r.total, 7);
  assert.equal(r.artists.length, 1);
  assert.equal(r.artists[0].lift, 3 / 4 - 3 / 7);
  assert.deepEqual(
    r.ids(r.artists[0]),
    a.map((x) => x.id),
  );
});
test("115 requires two consecutive Friday advantages compared to the same weekday slots", () => {
  const regular = [
    play(5),
    play(6),
    ...[0, 1, 7, 8].flatMap((d) => [
      play(d, 0, { artist: "Ivo" }),
      play(d, 30, { artist: "Ivo" }),
    ]),
  ];
  const slots = [play(4), play(11), play(4, 30)];
  assert.equal(run(115, [...regular, ...slots]).first, null);
  const r = run(115, [...regular, ...slots, play(11, 30)]);
  assert.equal(r.first, calendar(monday).hour * 2);
  assert.equal(r.slots[r.first - 24].friday.hits, 2);
  assert.equal(r.slots[r.first - 24].other.hits, 0);
});
test("116 overlapping windows clip evidence independently even for one track, including across midnight", () => {
  const slot = calendar(monday).hour * 4;
  const r = run(116, [play(0, 14, { seconds: 120 })]);
  assert.equal(r.proof(r.slots[slot + 1].evidence).seconds, 60);
  assert.equal(r.proof(r.slots[slot].evidence).seconds, 120);
  assert.notEqual(r.slots[slot].evidence, r.slots[slot + 1].evidence);
  const crossing = run(116, [
    play(0, 60 * (23 - slot / 4) + 55, { seconds: 600 }),
  ]);
  assert.equal(crossing.slots[95].active, 1);
  assert.equal(crossing.slots[95].days, 1);
  assert.equal(crossing.slots[95].seconds, 600);
  assert.equal(crossing.proof(crossing.slots[95].evidence).plays, 1);
});
test(
  "113 and 116 assign autumn's double hour once per date without losing either interval",
  { skip: process.env.LISTENING_TIMEZONE !== "Europe/Berlin" },
  () => {
    const r = play(0, 0, { at: "2026-10-25T00:00:00Z", seconds: 7200 });
    for (const slot of [run(113, [r]).slots[2], run(116, [r]).slots[8]]) {
      assert.equal(slot.days, 1);
      assert.equal(slot.seconds, 7200);
    }
  },
);
test("117 each encore run counts once, interrupted rows and ties cannot manufacture repeats", () => {
  const r = run(117, [
    play(),
    play(0, 3),
    play(0, 6),
    play(0, 9, { trackId: "b" }),
    play(0, 12),
    play(0, 15),
  ]);
  assert.equal(r.items[0].runs, 2);
  assert.equal(r.items[0].longest, 3);
  assert.equal(r.items[0].plays, 5);
  assert.equal(
    run(
      117,
      [play(), play(0, 3, { genre: "Pop" }), play(0, 6)],
      {},
      { genre: "Folk" },
    ).total,
    0,
  );
  assert.equal(run(117, [play(), play(), play(0, 3)]).total, 0);
  assert.equal(run(117, [play(), play(0, 3, { zone: "Kitchen" })]).total, 0);
  assert.equal(
    run(117, [play(), play(0, 3, { seconds: null }), play(0, 6)]).total,
    0,
  );
});
test("118 groups consecutive editions, preserving revisits and switch rates", () => {
  const r = run(118, [
    play(),
    play(0, 3),
    play(0, 6, { albumId: "b" }),
    play(0, 9),
  ]);
  assert.deepEqual(
    r.items[0].visits.map((x) => x.color),
    [0, 1, 0],
  );
  assert.equal(r.items[0].longest, 2);
  assert.equal(r.items[0].changes, 2 / 3);
});
test("119 breaks use session ends, per listener and room, without jumping over hidden sessions", () => {
  const a = play(),
    b = play(0, 13),
    c = play(2);
  const r = run(119, [
    a,
    play(0, 3, { profile: "Taylor" }),
    b,
    play(0, 50, { zone: "Office" }),
    c,
  ]);
  assert.deepEqual(r.buckets[1], { total: 1, same: 1 });
  assert.deepEqual(r.buckets[4], { total: 1, same: 1 });
  assert.deepEqual(r.ids(r.items[0]), [a.id, b.id]);
  assert.equal(
    run(119, [a, play(0, 20, { artist: "Ivo" }), c], {}, { artist: "Mara" })
      .total,
    0,
  );
});
test("120 finds jumps in either direction and never connects across missing years", () => {
  const a = play(),
    b = play(0, 3, { release: 1960 }),
    c = play(0, 6, { release: 1980 });
  const rows = [
    a,
    b,
    c,
    play(0, 9, { release: null }),
    play(0, 12, { release: 2024 }),
  ];
  const r = run(120, rows);
  assert.equal(r.total, 2);
  assert.equal(r.items[0].years, 28);
  assert.deepEqual(r.items[0].path, [1988, 1960, 1980]);
  assert.deepEqual(r.ids(r.items[0]), [a.id, b.id]);
  assert.equal(run(120, rows, { direction: "future" }).items[0].years, 20);
  assert.equal(run(120, rows, { direction: "past" }).total, 1);
});
test("121 searches past a repeat for the longest distinct stretch, revealing its breaker", () => {
  const r = run(
    121,
    ["A", "B", "A", "C", "D", "C"].map((artist, i) =>
      play(0, i * 3, { artist }),
    ),
  );
  assert.deepEqual(
    r.items[0].tracks.map((t) => t.artist),
    ["B", "A", "C", "D"],
  );
  assert.equal(r.items[0].repeat.artist, "C");
  assert.equal(r.proof(r.items[0].next).plays, 1);
});
test("122 genre shares use the primary tag, named artists and ties", () => {
  const r = run(122, [
    play(),
    play(1, 0, { artist: "Unknown" }),
    play(1, 3, { artist: "Ivo", genres: ["Folk", "Rock"] }),
    play(3, 0, { genre: "Unknown" }),
  ]);
  assert.equal(r.total, 1);
  assert.equal(r.items[0].named, 2);
  assert.equal(r.items[0].plays, 3);
  assert.deepEqual(
    r.items[0].artists.map((a) => a.plays),
    [1, 1],
  );
  assert.equal(r.proof(r.items[0].artists[1].evidence).plays, 1);
});
test("123 starts before the selected period, then measures three return dates and five artists without looking ahead", () => {
  const rows = [
    play(-10),
    play(-10, 3, { artist: "Opal" }),
    play(0, 0, { artist: "Eddy" }),
    play(1, 0, { artist: "Gold" }),
    play(2, 0, { artist: "June" }),
  ];
  const r = run(123, rows, {}, { year: "2026" });
  assert.equal(r.items[0].first.day, "2025-12-26");
  assert.equal(r.items[0].returns.days, 12);
  assert.equal(r.items[0].range.days, 12);
  assert.equal(
    run(123, rows, {}, { year: "2026", to: "2026-01-06" }).items[0].returns,
    null,
  );
});
test("124 matches the main age calculation and compares across profiles with identical date and music filters", () => {
  const r = run(
    124,
    [
      play(),
      play(0, 10, { release: 2000 }),
      play(0, 5, { profile: "Taylor", release: 1979 }),
      play(3, 0, { release: 2027 }),
      play(1, 0, { profile: "Taylor", genre: "Rock" }),
    ],
    {},
    { profile: "Alex", genre: "Folk", year: "2026" },
  );
  assert.equal(r.selected, "Alex");
  assert.deepEqual(
    r.people.map((p) => p.value),
    [54, 54, 63],
  );
  assert.equal(r.people[1].excluded, 1);
  assert.equal(r.people[2].count, 1);
  assert.equal(
    r.proof(r.people[2].years[0].evidence).rows[0].profile,
    "Taylor",
  );
});
test("125 counts each grouped album once even when both tags recur, skipping manual fallback genres", () => {
  const rows = [
    play(0, 0, { genres: ["Rock", "Folk", "Rock"] }),
    play(1, 0, { genres: ["Rock", "Folk"] }),
    play(2, 0, {
      genreOverride: true,
      genres: ["Rock", "Folk"],
      albumId: "other",
    }),
    play(3, 0, { genres: ["Jazz"], albumId: "jazz" }),
  ];
  const r = run(125, rows, { genreA: "Rock" });
  assert.equal(r.second, "Folk");
  assert.equal(r.total, 1);
  assert.equal(r.items[0].plays, 2);
  assert.deepEqual(r.items[0].tags, ["Rock", "Folk"]);
  assert.equal(run(125, rows, { genreA: "Rock", genreB: "Jazz" }).total, 0);
});
test("126 separates same-year time, older material, undated plays, and returns beyond the period", () => {
  const rows = [
    play(0, 0, { release: 2026 }),
    play(0, 4, { release: 1976, albumId: "d", seconds: 120 }),
    play(0, 6, { release: null, albumId: "e", seconds: 60 }),
    play(364),
    play(365, 0, { profile: "Other" }),
    play(366),
  ];
  const r = run(126, rows, {}, { profile: "Alex", year: "2026" });
  const y = r.years[0];
  assert.equal(y.recent, 180);
  assert.equal(y.older, 120);
  assert.equal(y.unknown, 60);
  assert.equal(y.total, 360);
  assert.equal(y.returns.length, 1);
  assert.equal(y.returns[0].back, "2027-01-06");
  assert.deepEqual(r.ids(y.returns[0]), [rows[5].id]);
});
