import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection } from "../server/core.mjs";
import { trends } from "../server/trends.mjs";

function play(id, day, seconds = 60, extra = {}) {
  return {
    id,
    track: id,
    trackId: id,
    artist: "Band",
    genre: "Pop",
    profile: "A",
    seconds,
    at: day.length === 10 ? day + "T12:00:00Z" : day,
    ...extra,
  };
}
function run(
  rows,
  options = {},
  filters = { year: "2026" },
  asOf = "2026-03-31",
) {
  const source = prepare({ asOf, rows });
  const evidence = new Map();
  const data = trends(
    {
      ...selection(source, filters),
      asOf,
      all: source.rows,
      indexes: source.indexes,
      evidence(label, list) {
        assert.ok(label);
        assert.ok(list.length);
        const key = String(evidence.size);
        evidence.set(
          key,
          list.map((r) => r.id),
        );
        return key;
      },
    },
    options,
  );
  return { ...data, proof: (value) => evidence.get(value.evidence) };
}
test("comparison aligns year to date, calendar months, leap days and custom spans", () => {
  const dates = (data) => data.sides.map((s) => [s.from, s.to]);
  assert.deepEqual(dates(run([])), [
    ["2025-01-01", "2025-03-31"],
    ["2026-01-01", "2026-03-31"],
  ]);
  assert.deepEqual(dates(run([], {}, { year: "2024", month: "3" })), [
    ["2024-02-01", "2024-02-29"],
    ["2024-03-01", "2024-03-31"],
  ]);
  assert.deepEqual(dates(run([], {}, { year: "2024" }, "2024-02-29"))[0], [
    "2023-01-01",
    "2023-02-28",
  ]);
  assert.deepEqual(
    dates(run([], { bFrom: "2025-12-29", bTo: "2026-01-05" }))[0],
    ["2025-12-21", "2025-12-28"],
  );
  assert.deepEqual(
    dates(
      run(
        [],
        {},
        {
          year: "2026",
          month: "3",
          atlasWeek: "2026-02-23",
          atlasDay: "2026-03-01",
        },
      ),
    ),
    [
      ["2026-02-28", "2026-02-28"],
      ["2026-03-01", "2026-03-01"],
    ],
  );
  const invalid = run([], {
    aFrom: "2025-02-30",
    bTo: "2028-04-04",
    panel: "junk",
  });
  assert.equal(invalid.warnings.length, 2);
  assert.equal(invalid.panel, "change");
  assert.equal(invalid.sides[1].to, "2026-03-31");
  assert.ok(invalid.sides.every((s) => !s.covered));
});

test("period and listener overrides preserve primary genre, hour, artist and weekday filters on both sides", () => {
  const rows = [
    play("first", "2026-01-05"),
    play("second", "2026-01-05", 240, { profile: "B" }),
    play("other-hour", "2026-01-05T10:00:00Z"),
    play("other-weekday", "2026-01-06", 180, { profile: "B" }),
    play("other-artist", "2026-01-05", 60, { artist: "Other" }),
    play("other-genre", "2026-01-05", 100, {
      genre: "Rock",
      genres: ["Rock", "Pop"],
    }),
  ];
  const options = { aFrom: "2026-01-01", aTo: "2026-01-31", bProfile: "B" };
  const filters = {
    year: "2026",
    month: "1",
    profile: "A",
    primaryGenre: "Pop",
    artist: "Band",
    weekday: "0",
    hour: "13",
  };
  const result = run(rows, options, filters);
  assert.deepEqual(result.sides.map(result.proof), [["first"], ["second"]]);
  assert.equal(result.difference, 180);
  assert.deepEqual(result.steps[0].values.map(result.proof), [
    ["first"],
    ["second"],
  ]);
  assert.equal(result.sides[0].start, "2026-01-05");
});

test("waterfall preserves every signed second and event including a tail, new artists and missing durations", () => {
  const rows = [];
  for (let i = 0; i < 12; i++) {
    const info = {
      artist: "Artist " + i,
      genre: "Genre " + i,
      genres: ["Genre " + i, "Pop"],
    };
    rows.push(play("a" + i, "2025-01-02", i * i, info));
    if (i < 11)
      rows.push(play("b" + i, "2026-01-05", 40, { ...info, profile: "B" }));
  }
  rows.push(play("new", "2026-01-11", null, { artist: "New", genre: null }));
  for (const dimension of ["artist", "genre", "profile"]) {
    const result = run(rows, { dimension });
    const { steps, sides, proof } = result;
    if (dimension !== "profile") {
      assert.equal(steps.length, 9);
      assert.match(steps.at(-1).label, /Other/);
    }
    let level = sides[0].seconds;
    for (const step of steps) {
      assert.equal(step.before, level);
      assert.equal(step.delta, step.values[1].seconds - step.values[0].seconds);
      level += step.delta;
      assert.equal(step.after, level);
    }
    assert.equal(level, sides[1].seconds);
    for (const [i, s] of sides.entries()) {
      assert.deepEqual(
        steps.flatMap((step) => proof(step.values[i]) || []).sort(),
        [...proof(s)].sort(),
      );
    }
  }
});

test("wheels have 24 shared hours and seven Monday-first spokes, including both repeated autumn hours", () => {
  const rows = [
    play("a", "2025-10-26T00:15:00Z", 250),
    play("b", "2025-10-26T01:15:00Z", 260),
    play("c", "2026-10-25T01:15:00Z", 350),
    play("d", "2026-10-26T01:15:00Z", 480),
  ];
  const { clocks, maximum, peak, proof } = run(
    rows,
    { panel: "wheels" },
    { year: "2026" },
    "2026-12-01",
  );
  assert.equal(maximum, 510);
  assert.equal(peak, 2);
  assert.equal(clocks[0][2].weekdays[6], 510);
  assert.deepEqual(proof(clocks[0][2]), ["a", "b"]);
  assert.equal(clocks[1][2].weekdays[0], 480);
  assert.deepEqual(proof(clocks[1][2]), ["c", "d"]);
  for (const clock of clocks) {
    assert.equal(clock.length, 24);
    for (const h of clock) {
      assert.equal(h.weekdays.length, 7);
      assert.equal(
        h.weekdays.reduce((a, b) => a + b),
        h.seconds,
      );
    }
  }
});

test("artist race has stable competition ranks and proof for a rise from outside the top ten", () => {
  const rows = Array.from("ABCDEFGHIJK", (artist) =>
    play(artist, "2026-01-10", 100, { artist }),
  );
  rows.push(play("extra", "2026-01-11", null, { artist: "A" }));
  rows.push(play("newLeader", "2026-02-06", 20, { artist: "K" }));
  const result = run(rows.reverse(), { panel: "race" });
  const [jan, feb, mar] = result.races[1];
  assert.ok(jan.partial);
  assert.equal(jan.top.length, 10);
  assert.equal(jan.cutTie, true);
  assert.deepEqual(
    jan.top.map((row) => row.artist),
    Array.from("ABCDEFGHIJ"),
  );
  assert.equal(jan.top[0].rank, 1);
  assert.equal(jan.top[0].plays, 2);
  assert.equal(jan.top[2].rank, 2);
  assert.equal(jan.top[2].tied, true);
  assert.equal(feb.top[0].artist, "K");
  assert.equal(feb.top[0].previous.rank, 2);
  assert.deepEqual(result.proof(feb.top[0]), ["newLeader"]);
  assert.deepEqual(result.proof(feb.top[0].previous), ["K"]);
  assert.deepEqual(mar.top, []);
});

test("monthly primary genre bands reconcile to measured totals with Unknown, Other, empty and undated durations", () => {
  const rows = Array.from({ length: 14 }, (_, i) =>
    play("a" + i, "2026-01-01", i + 1, {
      genre: String(i),
      genres: [String(i), "Pop"],
    }),
  );
  rows.push(play("u", "2026-01-02", 50, { genre: null }));
  rows.push(play("n", "2026-03-04", null));
  const result = run(rows, { panel: "genres" });
  const [jan, feb, mar] = result.currents[1];
  assert.equal(result.maximum, 155);
  assert.deepEqual(result.proof(jan.bands[result.labels.indexOf("Unknown")]), [
    "u",
  ]);
  assert.equal(jan.bands[result.labels.indexOf(null)].plays, 5);
  assert.ok(Math.abs(jan.bands.reduce((n, b) => n + b.share, 0) - 1) < 1e-10);
  assert.equal(feb.plays, 0);
  assert.equal(feb.evidence, null);
  assert.ok(feb.available);
  assert.equal(mar.plays, 1);
  assert.equal(mar.known, 0);
  assert.ok(mar.bands.every((b) => b.share === null));
  for (const m of result.currents.flat()) {
    assert.equal(
      m.bands.reduce((n, b) => n + b.seconds, 0),
      m.seconds,
    );
    assert.equal(
      m.bands.reduce((n, b) => n + b.plays, 0),
      m.plays,
    );
  }
  const filtered = run(
    rows,
    { panel: "genres" },
    { year: "2026", primaryGenre: "13" },
  );
  assert.deepEqual(filtered.palette, result.palette);
  assert.deepEqual(filtered.labels, ["13"]);
});

test("typical day uses local dates, including zeros across DST and excluding current and pre-history days", () => {
  const rows = [
    play("before", "2026-03-20", 60, { profile: "B" }),
    play("start", "2026-03-22T13:00:00Z", 120),
    play("missing", "2026-03-23", null),
    play("dst", "2026-03-29T21:59:00Z", 360),
    play("today", "2026-03-29T22:09:00Z", 50),
    play("future", "2026-03-31", 600),
  ];
  const options = { panel: "typical", bProfile: "A", bFrom: "2026-03-01" };
  const {
    days: [a, b],
    proof,
  } = run(rows, options, { year: "2026" }, "2026-03-30");
  assert.ok(a.every((bin) => bin.mean === null));
  assert.equal(b[0].mean, null);
  assert.equal(b[1].mean, 0);
  assert.equal(b[5].dates, 1);
  assert.equal(b[6].dates, 2);
  // Only 60s of the 23:59 start belong to Sunday. The remaining 5min
  // land on Monday, still in progress at the end of this snapshot.
  assert.equal(b[6].mean, 90);
  assert.equal(b[7].dates, 5);
  assert.equal(b[8].dates, 3);
  assert.equal(b[8].active, 2);
  assert.equal(b[8].mean, 60);
  assert.deepEqual(proof(b[8]), ["start", "dst"]);
  const filtered = run(
    rows,
    options,
    { year: "2026", weekday: "6" },
    "2026-03-30",
  ).days[1];
  assert.equal(filtered[7].dates, 0);
  assert.equal(filtered[8].dates, 2);
  assert.equal(filtered[8].mean, 90);
});

test("Unknown history or missing measurements cannot be presented as a listening gain", () => {
  const one = run([play("first", "2026-01-12")]);
  assert.equal(one.difference, null);
  assert.deepEqual(one.steps, []);
  assert.equal(one.sides[0].latest, null);
  const partial = run([
    play("old", "2025-01-03"),
    play("new", "2026-01-06", null),
  ]);
  assert.equal(partial.sides[0].latest, "2025-01-03");
  assert.equal(partial.difference, null);
  const split = run(
    [play("early", "2026-01-02"), play("late", "2026-01-09", 150)],
    {},
    { year: "all" },
    "2026-01-09",
  );
  assert.equal(split.split, true);
  assert.equal(split.sides[0].from, "2026-01-02");
  assert.equal(split.sides[1].from, "2026-01-06");
  assert.equal(split.difference, 90);
  assert.equal(
    run([], {}, { year: "2026" }, "2026-01-10").sides[0].to,
    "2025-01-10",
  );
});

test("Compare clocks allocate elapsed minutes to their local hours and avoid duplicate DST evidence", () => {
  const r = run(
    [
      play("cross", "2026-01-05T22:59Z", 720),
      play("dst", "2026-10-25T00:15Z", 5400),
    ],
    { panel: "wheels" },
    { year: "2026" },
    "2026-11-30",
  );
  const [, hours] = r.clocks;
  assert.equal(hours[23].seconds, 60);
  assert.equal(hours[0].seconds, 660);
  assert.equal(hours[0].starts, 0);
  assert.equal(hours[2].seconds, 5400);
  assert.deepEqual(r.proof(hours[2]), ["dst"]);
});

test("A new chart entry need not be an artist's first appearance", () => {
  const r = run(
    [
      play("past", "2025-12-11"),
      play("missing", "2026-01-10", 100, { artist: "Unknown artist" }),
      play("return", "2026-02-02"),
      play("debut", "2026-02-03", 60, { artist: "New" }),
    ],
    { panel: "race" },
  );
  const [jan, feb] = r.races[1];
  assert.equal(jan.excluded, 1);
  assert.equal(jan.top.length, 0);
  assert.equal(feb.top[0].firstMonth, false);
  assert.equal(feb.top[1].firstMonth, true);
});

test("A clock header keeps track starts separate from the plays contributing time", () => {
  const r = run(
    [
      play("before", "2026-01-05T22:59Z", 720),
      play("after", "2026-01-06T22:59Z", 300),
    ],
    { panel: "wheels", bFrom: "2026-01-06", bTo: "2026-01-06" },
  );
  const [a, b] = r.sides;
  assert.equal(a.plays, 1);
  assert.equal(a.seconds, 60);
  assert.equal(b.plays, 1);
  assert.equal(b.contributions, 2);
  assert.equal(b.seconds, 720);
  assert.equal(
    r.clocks[1].reduce((n, x) => n + x.seconds, 0),
    b.seconds,
  );
  assert.deepEqual(r.proof(b), ["before", "after"]);
});
