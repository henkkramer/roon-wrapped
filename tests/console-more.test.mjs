import test from "node:test";
import assert from "node:assert/strict";
import { prepare, dayMs } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";
import { projectLibrary } from "../server/corrections.mjs";

const base = Date.parse("2025-01-06T10:00:00Z");
let serial = 0;
function play(track, day = 0, seconds = 60, extra = {}) {
  return {
    id: "id" + ++serial,
    at: new Date(base + day * dayMs).toISOString(),
    trackId: track,
    track,
    artist: track,
    profile: "Vic",
    album: "Sleeve",
    albumId: "a",
    seconds,
    genre: "Folk",
    ...extra,
  };
}
function query(panel, rows, options = {}, filters = {}, extra = {}) {
  const data = prepare({ rows, mode: "demo", asOf: "2026-03-01", ...extra });
  const params = {
    year: "all",
    view: "consoleMore",
    ...filters,
    "opt.panel": String(panel),
    ...Object.fromEntries(
      Object.entries(options).map(([k, v]) => ["opt." + k, String(v)]),
    ),
  };
  const { result } = insights(data, params);
  return {
    ...result,
    proof: ({ evidence }) => {
      assert.ok(evidence);
      const { proof } = insights(data, { ...params, inspect: evidence });
      assert.ok(!proof.expired);
      return proof;
    },
  };
}

test("Console handles empty matches and unknown or hostile option values", () => {
  for (let n = 127; n <= 140; n++) {
    const result = query(
      n,
      [play("Song")],
      {
        page: -3,
        date: "constructor",
        metric: "prototype",
        order: "__proto__",
      },
      { profile: "Nobody" },
    );
    assert.equal(result.panel, n);
    assert.doesNotMatch(JSON.stringify(result), /NaN|Infinity/);
  }
  assert.equal(query("__proto__", []).panel, 127);
});

test("127 distinct dates, plays and measured listening ranks use ties and omit unknown artists", () => {
  const result = query(127, [
    play("A", 0, 15),
    play("A", 0, 15, { profile: "J" }),
    play("B", 1, 100),
    play("B", 0, 100),
    play("C", 1, null),
    play("Unknown artist"),
  ]);
  assert.equal(result.total, 3);
  assert.deepEqual(result.items[0].positions, { plays: 1, time: 2, days: 2 });
  assert.deepEqual(result.items[2].positions, {
    plays: 3,
    time: null,
    days: 2,
  });
  assert.equal(result.proof(result.items[0]).plays, 2);
  assert.equal(result.missing, 1);
});

test("128 removing each day agrees with exhaustive reranking, even on ties for fifth", () => {
  const rows = Array.from({ length: 380 }, (_, i) =>
    play("Track " + ((i * i) % 23), i % 17),
  );
  const result = query(128, rows);
  const baseline = Map.groupBy(rows, (r) => r.track);
  const points = (all, n) =>
    n
      ? Math.max(0, 5 - [...all.values()].filter((rs) => rs.length > n).length)
      : 0;
  for (const { day, impact } of result.dates) {
    const after = Map.groupBy(
      rows.filter((r) => !r.at.startsWith(day)),
      (r) => r.track,
    );
    let score = 0;
    for (const [name, rs] of baseline)
      score += Math.abs(
        points(baseline, rs.length) -
          points(after, after.get(name)?.length ?? 0),
      );
    assert.equal(impact, score);
  }
  assert.equal(result.day, result.dates[0].day);
  assert.ok(
    result.proof(result.removed).rows.every((r) => r.at.startsWith(result.day)),
  );
  assert.equal(query(128, [play("A")]).items[0].after, null);
});

test("129 equal votes include zero shares, even when a listener has only one play", () => {
  const result = query(129, [
    play("A"),
    play("A"),
    play("B"),
    play("B", 0, 20, { profile: "Jay" }),
  ]);
  assert.equal(result.items[0].name, "B");
  assert.ok(Math.abs(result.items[0].equal - 2 / 3) < 1e-10);
  assert.equal(result.items[1].rank, 1);
  assert.equal(result.items[1].adjusted, 2);
});

test("130 minimum keeps exact boundary, hides short and missing durations independently and never mutates plays", () => {
  const rows = [play("A", 0, null), play("A", 0, 2), play("B", 0, 30)];
  const result = query(130, rows, { minimum: 30 });
  assert.equal(result.proof(result.shorter).seconds, 2);
  assert.equal(result.proof(result.missing).known, 0);
  assert.equal(result.kept.plays, 1);
  assert.equal(result.items[0].after.label, "B");
  assert.equal(result.items[1].after, null);
  assert.equal(query(130, rows, { minimum: 0 }).kept.plays, 3);
  assert.equal(query(130, rows, { minimum: 900 }).minimum, 0);
});

test("131 compare editions by saved play ID after corrections, retaining selected profile", () => {
  const rows = [
    play("One", 2),
    play("One", 1, 30, { albumId: "b", album: "Expanded" }),
    play("Two", 3, 40, { profile: "Other" }),
  ];
  const projected = projectLibrary({ rows }, [
    { kind: "albums", target: "a", album: "Sleeve", sources: ["b"] },
  ]);
  const result = query(
    131,
    rows,
    {},
    { profile: "Vic", album: "a" },
    projected,
  );
  assert.equal(result.editions, 2);
  assert.equal(result.groups, 1);
  const part = result.items[0].parts.find((p) => p.label === "Expanded");
  assert.equal(result.proof(part).rows[0].id, rows[1].id);
  const expanded = query(
    131,
    rows,
    { copies: "yes" },
    { profile: "Vic" },
    projected,
  );
  assert.equal(expanded.total, 2);
  assert.deepEqual(
    expanded.items.map((t) => t.rank),
    [1, 1],
  );
  assert.equal(expanded.items[0].parts[0].plays, 1);
});

test("132 100-play blocks start per person, exclude leftovers and expose the repeats", () => {
  const rows = Array.from({ length: 201 }, (_, i) =>
    play(i < 100 ? "Loop" : "Song " + i, i),
  );
  rows.push(play("Other", 0, 20, { profile: "Anna" }));
  const result = query(132, rows);
  assert.equal(result.items.length, 2);
  assert.deepEqual(
    result.items.map((t) => t.distinct),
    [1, 100],
  );
  assert.equal(result.profiles[0].mean, 50.5);
  assert.equal(result.profiles[1].blocks, 0);
  assert.equal(result.proof(result.items[0].repeats[0]).plays, 100);
});

test("133 weekday benchmarks keep selection scope for date and profile but see prior matching days", () => {
  const rows = [
    play("A", 0),
    play("B", 7, 61),
    play("C", 14),
    play("D", 15, 90),
    play("F", 0, 50, { profile: "Jay" }),
  ];
  const result = query(
    133,
    rows,
    {},
    { profile: "Vic", from: "2025-01-20", to: "2025-01-20" },
  );
  assert.equal(result.day.day, "2025-01-20");
  assert.equal(result.total, 3);
  assert.equal(result.tied, 1);
  assert.equal(result.more, 1);
  assert.equal(result.proof(result.closest[0]).rows[0].track, "A");
});

test("134 calendar milestones distinguish listening seconds, plays and first appearances", () => {
  const rows = [
    play("A", -5, 10),
    play("A", 0, 20),
    play("B", 1, 200),
    play("C", 2, 10),
    play("A", 365, 30),
  ];
  const r = query(134, rows, {}, { year: "2026" });
  assert.equal(r.years.length, 2);
  assert.ok(r.years[0].partial);
  const complete = r.years[1];
  assert.equal(complete.partial, false);
  assert.equal(complete.count.day, "2025-01-06");
  assert.equal(complete.time.day, "2025-01-07");
  assert.equal(complete.unique.day, "2025-01-07");
  assert.equal(r.proof(complete.unique).rows[0].artist, "B");
});

test("135 a new month resets the curve and the 50th artist's own duration is excluded", () => {
  const rows = Array.from({ length: 50 }, (_, i) =>
    play("Artist " + i, i / 1440, 60),
  );
  rows.push(play("Artist 0", 31));
  const r = query(135, rows);
  assert.equal(r.reached, 1);
  assert.equal(r.items[0].target, null);
  assert.equal(r.items[1].target.seconds, 49 * 60);
  assert.equal(r.proof(r.items[1].target).rows[0].artist, "Artist 49");
});

test("136 exclude incomplete calendar weeks and rank by distance from three medians", () => {
  const rows = [
    play("A", 0, 30),
    play("B", 7, 50),
    play("C", 14, 70),
    play("D", 21, 999),
  ];
  const r = query(136, rows, {}, { to: "2025-01-28" });
  assert.equal(r.total, 3);
  assert.deepEqual(r.middle, { days: 1, artists: 1, seconds: 50 });
  assert.equal(r.typical.week, "2025-01-13");
  assert.equal(r.proof(r.busiest).seconds, 70);
});

test("137 primary genres count each play once and unknown seconds can close the gap", () => {
  const result = query(137, [
    play("A", 0, 80, { genres: ["Folk", "Jazz"] }),
    play("B", 0, 30, { genre: "Jazz" }),
    play("C", 0, 50, { genre: "Unknown" }),
    play("D", 0, null, { genre: "" }),
  ]);
  assert.deepEqual(
    result.leaders.map((r) => r.seconds),
    [80, 30],
  );
  assert.equal(result.unknown.seconds, 50);
  assert.equal(result.proof(result.items[0]).plays, 2);
  assert.equal(result.missing, 1);
});

test("138 unmeasured plays are distinct from a measured zero in each listener month", () => {
  const r = query(138, [
    play("A", 0, null),
    play("B", 0, 0),
    play("C", 40),
    play("D", 0, 30, { profile: "Bea" }),
  ]);
  assert.equal(r.total, 3);
  assert.equal(r.items[0].known, 1);
  assert.equal(r.items[0].plays, 2);
  assert.equal(r.proof({ evidence: r.items[0].gaps }).rows[0].track, "A");
});

test("139 an archived-only song disappears but a surviving song keeps its own nonarchive count", () => {
  const r = query(139, [
    play("A", 0, 30, { archived: true, relinked: true }),
    play("B", 0, 30, { archived: true }),
    play("B"),
  ]);
  assert.equal(r.archive.plays, 2);
  assert.equal(r.rescued, 1);
  assert.equal(r.relinked.plays, 1);
  assert.equal(r.proof(r.items[0].after).plays, 1);
  assert.equal(r.items[1].after, null);
  const grouped = query(139, [
    play("A", 0, 30, { archived: true, relinked: true, grouped: true }),
    play("B", 0, 30, { archived: true }),
  ]);
  assert.equal(grouped.relinked.plays, 0);
  assert.equal(grouped.proof(grouped.corrected).rows[0].track, "A");
  assert.equal(grouped.proof(grouped.original).rows[0].track, "B");
});

test("140 one vote per estimated session for each missing list, verified and unlinked editions separate", () => {
  const tracklists = new Map([
    [
      "complete",
      {
        verified: true,
        expected: 1,
        tracks: [{ disc: 1, number: 1, title: "D", trackId: "D" }],
      },
    ],
  ]);
  const rows = [
    play("A"),
    play("B", 1 / 1440),
    play("C", 1),
    play("X", 1, 60, { albumId: null }),
    play("D", 2, 20, { albumId: "complete" }),
  ];
  const r = query(140, rows, {}, {}, { tracklists });
  assert.equal(r.total, 1);
  assert.equal(r.items[0].visits.total, 2);
  assert.equal(r.proof(r.items[0].visits.items[0]).plays, 2);
  assert.equal(r.unlinked.plays, 1);
});

test("140 a popular album's visits page independently of the album chart", () => {
  const rows = Array.from({ length: 21 }, (_, i) => play("Visit " + i, i));
  const r = query(140, rows, { visitsFor: "a", visitPage: 2 });
  assert.equal(r.page, 1);
  const visits = r.items[0].visits;
  assert.equal(visits.total, 21);
  assert.equal(visits.page, 2);
  assert.equal(visits.items.length, 1);
  assert.equal(r.proof(visits.items[0]).rows[0].track, "Visit 20");
});
