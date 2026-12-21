import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection } from "../server/core.mjs";
import { buildSessions } from "../server/sessions.mjs";
import { wrappedMore } from "../server/wrapped-more.mjs";
import { demoData } from "../server/demo.mjs";

let seq = 0;
function play(track, day = "2026-01-05", profile = "Kai", fields = {}) {
  return {
    id: "r" + ++seq,
    track,
    trackId: track,
    album: "Sky",
    albumId: "sky",
    artist: "Mara",
    release: 1980,
    profile,
    at: day + "T13:00:00Z",
    seconds: 180,
    ...fields,
  };
}
const many = (n, ...args) => Array.from({ length: n }, () => play(...args));
function run(
  rows,
  panel,
  { filters = {}, options = {}, tracklists = new Map(), ballot } = {},
) {
  const data = prepare({ rows, asOf: "2026-06-30" });
  const active = { year: "2026", ...filters };
  return wrappedMore(
    {
      ...selection(data, active),
      household: selection(data, { ...active, profile: "" }).rows,
      all: data.rows,
      sessions: buildSessions(data.rows),
      tracklists,
      asOf: data.asOf,
      ballot,
      evidence: (_title, group) =>
        group.length ? group.map((r) => r.id) : null,
    },
    { ...options, panel: String(panel) },
  );
}
function edition(names) {
  const tracks = names.map((title, i) => ({
    trackId: title,
    title,
    disc: 1,
    number: i + 1,
  }));
  return new Map([
    ["sky", { verified: "now", tracks, expected: tracks.length }],
  ]);
}
test("82 compares the household winner with tied personal firsts across profiles", () => {
  const rows = [
    ...many(2, "A"),
    ...many(2, "A", undefined, "Jo"),
    ...many(3, "B"),
    ...many(3, "C", undefined, "Jo"),
  ];
  const result = run(rows, 82, { filters: { profile: "Kai" } });
  assert.equal(result.qualified, 1);
  assert.deepEqual(
    result.detail.split.map((s) => s.rank),
    [2, 2],
  );
  assert.equal(result.detail.plays, 4);
  assert.equal(run([...rows, play("A")], 82).qualified, 0);
});
test("83 simultaneous starts advance together and a late tie resets the decisive moment", () => {
  const rows = [
    play("B"),
    play("A", "2026-06-24"),
    play("A", "2026-06-25"),
    play("A", "2026-06-26"),
    play("B", "2026-06-26"),
    play("B", "2026-06-28"),
    play("A", "2026-06-30"),
  ];
  const { race } = run(rows, 83);
  assert.deepEqual(race.initial, [0, 1]);
  assert.equal(race.steps[2].plays, 2);
  assert.equal(race.decisive, 4);
  assert.equal(run(rows.slice(0, -1), 83).race.tied, true);
  assert.equal(run(rows.slice(0, -1), 83).race.decisive, null);
});
test("84 earlier editions lead and tied songs share the same side", () => {
  const older = play("Opener", undefined, "Kai", {
    album: "Dawn",
    albumId: "early",
    release: 1972,
  });
  const result = run([...many(2, "A"), ...many(2, "B"), play("C"), older], 84);
  assert.equal(result.records[0].release, 1972);
  assert.deepEqual(
    result.records[1].top.map((t) => t.title),
    ["A", "B"],
  );
  assert.deepEqual(
    result.records[1].next.map((t) => t.title),
    ["C"],
  );
});
test("85 the real day with the matching distribution leads and unknown artists stay outside", () => {
  const records = (n, day, artist) => many(n, "A", day, "Kai", { artist });
  const rows = [
    ...records(5, "2026-04-04", "Mara"),
    ...records(5, "2026-04-06", "Moon"),
    ...records(3, "2026-04-05", "Moon"),
    ...records(3, "2026-04-05", "Mara"),
    ...records(7, "2026-04-06", "Unknown artist"),
  ];
  const result = run(rows, 85);
  assert.equal(result.best.date, "2026-04-05");
  assert.equal(result.best.overlap, 10000);
  assert.equal(result.best.sequence.length, 6);
  assert.equal(result.excluded, 7);
});
test("86 streaks stop at absent weeks and a tied fifth", () => {
  const week = (date, n) => [
    play("Slow", date),
    ...Array.from({ length: n }, (_, i) => many(2, "Hit " + i, date)).flat(),
  ];
  const r = run(
    [
      ...week("2026-01-05", 5),
      ...week("2026-01-12", 5),
      ...week("2026-01-19", 4),
      play("Peer", "2026-01-19"),
      ...week("2026-01-26", 5),
      ...week("2026-02-09", 5),
    ],
    86,
  );
  assert.equal(r.longest, 2);
  assert.deepEqual(
    r.detail.points.map((p) => p.inside),
    [true, true, false, false, false],
  );
  assert.equal(r.detail.points[0].winner.ties, 5);
  assert.equal(r.detail.points[2].rank, 5);
  assert.equal(r.detail.points[2].tied, true);
});
test("87 full household coverage needs a verified edition, no solo finisher and trusted IDs", () => {
  const tracklists = edition(["A", "B", "C"]);
  const rows = [
    play("A"),
    play("B"),
    play("A", undefined, "Jo"),
    play("C", "2026-01-06", "Jo"),
  ];
  const { detail } = run(rows, 87, { tracklists });
  assert.deepEqual(detail.tracks[0].profiles, ["Jo", "Kai"]);
  assert.equal(detail.finishers[0].profile, "Jo");
  assert.equal(run([...rows, play("C")], 87, { tracklists }).detail, null);
  assert.equal(run(rows, 87).detail, null);
  rows[3].unmatchedEdition = true;
  assert.equal(run(rows, 87, { tracklists }).detail, null);
});
test("88 different listening dates outrank high counts, ties count as shared favorites", () => {
  const rows = [
    ...many(8, "A"),
    play("B"),
    play("B", "2026-01-06"),
    play("A", undefined, "Jo"),
  ];
  assert.equal(run(rows, 88).distinct, 1);
  const result = run([...rows, play("A", "2026-01-06")], 88);
  assert.equal(result.distinct, 0);
  assert.equal(result.detail.fans[0].picks.length, 2);
});
test("89 nearest pair per song on each date excludes overlaps and unknown lengths", () => {
  const timed = (profile, minutes, seconds = 180) =>
    play("A", undefined, profile, {
      at: "2026-04-17T14:" + minutes + ":00Z",
      seconds,
    });
  const a = timed("Kai", "00"),
    b = timed("Jo", "01"),
    c = timed("Jo", "04"),
    d = timed("Kai", "07"),
    e = timed("Sam", "12", null);
  const result = run([a, b, c, d, e], 89);
  assert.equal(result.total, 1);
  assert.equal(result.calendar[0].pairs[0].distance, 180);
  assert.deepEqual(result.calendar[0].pairs[0].evidence, [c.id, d.id]);
});
test("90 two consecutive clear leads in complete months confirm a change", () => {
  const rows = [
    play("A"),
    play("A", "2026-02-02", "Jo"),
    play("A", "2026-03-01", "Jo"),
  ];
  assert.equal(run(rows, 90).total, 1);
  assert.equal(run(rows, 90, { filters: { to: "2026-03-30" } }).total, 0);
  assert.equal(run([...rows, play("A", "2026-02-12")], 90).total, 0);
  assert.equal(
    run([rows[0], rows[2], play("A", "2026-04-01", "Jo")], 90).total,
    0,
  );
});
test("91 hidden scores remain hidden and annual vote ranks join with whole household play ranks", () => {
  const rows = [play("A"), play("B"), play("B", undefined, "Jo")];
  const ballot = {
    participants: ["Kai", "Jo"],
    voted: ["Kai"],
    catalog: [{ trackId: "C", label: "Prior title" }],
    scores: [{ trackId: "C", points: 10 }],
  };
  const open = run(rows, 91, { ballot });
  assert.deepEqual(open.chart, []);
  assert.doesNotMatch(JSON.stringify(open), /Prior title|points/);
  ballot.results = [
    { trackId: "A", points: 20, rank: 1 },
    { trackId: "C", points: 16, rank: 2 },
  ];
  const closed = run(rows, 91, {
    ballot,
    filters: { profile: "Kai", album: "other" },
  });
  assert.deepEqual(
    closed.chart.map((s) => [s.track, s.rank, s.voteRank]),
    [
      ["A", 2, 1],
      ["Prior title", null, 2],
      ["B", 1, null],
    ],
  );
});
test("92 verified neighbors, unique choices and a repeatable answer", () => {
  const rows = [play("B"), play("C")],
    tracklists = edition(["A", "B", "C", "D"]);
  const game = run(rows, 92, { tracklists });
  assert.deepEqual(game, run(rows, 92, { tracklists }));
  assert.equal(game.rounds.length, 2);
  for (const round of game.rounds) {
    const answer = round.choices[round.answer].name;
    assert.equal(new Set(round.choices.map((c) => c.name)).size, 4);
    assert.equal(answer.charCodeAt(0), round.clue[0].title.charCodeAt(0) + 1);
    assert.equal(round.plays, 1);
  }
  assert.equal(run(rows, 92).rounds.length, 0);
});
test("93 splits always have the same total and a unique answer", () => {
  const { rounds } = run([play("A"), play("A", undefined, "Jo")], 93, {
    filters: { profile: "Kai" },
  });
  assert.equal(rounds.length, 1);
  const r = rounds[0];
  assert.equal(r.choices[r.answer].name, "Jo × 1 · Kai × 1");
  assert.equal(new Set(r.choices.map((c) => c.name)).size, 3);
  for (const c of r.choices)
    assert.equal(
      [...c.name.matchAll(/× (\d+)/g)].reduce((a, m) => a + Number(m[1]), 0),
      2,
    );
});
test("94 debut year comes from all recorded dates for the selected profile, never a later revisit", () => {
  const rows = ["A", "B", "C"].flatMap((album) =>
    ["2025-03-01", "2026-01-02"].map((d) =>
      play("A", d, "Kai", { album, albumId: album }),
    ),
  );
  const { rounds } = run(rows, 94);
  assert.equal(rounds[0].choices[rounds[0].answer].name, "2025");
  assert.equal(rounds[0].covers[0].age, 45);
});
test("95 each count has evidence and can count distinct songs across repeated plays", () => {
  const rows = [...many(2, "A"), play("B")];
  const { rounds } = run(rows, 95);
  const t = rounds.find((r) => r.question.includes("different songs"));
  assert.equal(t.answer, 2);
  assert.equal(t.evidence.length, 3);
});
test("96 a separate album from a different day sits outside the three-sleeve session", () => {
  const rows = ["A", "B", "C", "D"].map((album, i) =>
    play("A", undefined, "Kai", {
      album,
      albumId: album,
      at: new Date(
        Date.parse("2026-03-01T14:00:00Z") + (i === 3 ? 86400000 : i * 180000),
      ).toISOString(),
    }),
  );
  const [r] = run(rows, 96).rounds;
  assert.equal(r.choices[r.answer].name, "D");
  assert.deepEqual(
    r.sequence.map((s) => s.album),
    ["A", "B", "C"],
  );
  assert.deepEqual(r.visitor.evidence, [rows[3].id]);
  assert.equal(run(rows, 96, { filters: { album: "D" } }).rounds.length, 0);
});
test("all 15 panels tolerate empty history and generate JSON from a demo snapshot", () => {
  const demo = demoData(new Date("2026-06-30T12:00:00Z"));
  for (let panel = 82; panel <= 96; panel++) {
    assert.equal(run([], panel).panel, panel);
    const output = run(demo.rows, panel, { tracklists: demo.tracklists });
    assert.equal(JSON.parse(JSON.stringify(output)).panel, panel);
    if (panel >= 92) assert.ok(output.rounds.length > 0);
  }
});
