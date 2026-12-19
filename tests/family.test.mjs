import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection } from "../server/core.mjs";
import { family } from "../server/family.mjs";

function play(id, day, album, custom = {}) {
  return {
    id: String(id),
    at: day + "T18:00:00Z",
    album: "Record " + album,
    artist: "Artist " + album,
    track: "Song " + album,
    trackId: "track-" + album,
    image: "cover-" + album,
    genre: "Style " + album,
    release: 1980 + album,
    seconds: 190,
    profile: "Alex",
    ...custom,
  };
}

function run(rows, panel, options = {}, filters = {}, artKeys = new Set()) {
  const data = prepare({ rows, asOf: "2025-03-10" });
  return family(
    {
      ...selection(data, { year: "all", ...filters }),
      all: data.rows,
      indexes: data.indexes,
      asOf: data.asOf,
      artKeys,
      evidence: (_, list) => (list.length ? list.map((r) => r.id) : null),
    },
    { panel, ...options },
  );
}
const library = Array.from({ length: 12 }, (_, i) =>
  Array.from({ length: i + 1 }, (_, j) =>
    play(i + "-" + j, "2024-01-" + String(j + 1).padStart(2, "0"), i),
  ),
).flat();

test("37 deals exactly one false statement, two true statements and reproducible proof", () => {
  const { rounds } = run(library, "truths");
  assert.ok(rounds.length >= 3);
  assert.deepEqual(rounds, run(library, "truths").rounds);
  assert.notDeepEqual(rounds, run(library, "truths", { deal: "2" }).rounds);
  for (const round of rounds) {
    assert.equal(round.choices.length, 3);
    const guesses = round.choices.map(({ label, feedback, evidence }) => {
      const evidenceRows = library.filter((r) => evidence.includes(r.id));
      assert.ok(evidenceRows.length);
      const plays = label.match(/played on (\d+)/);
      if (plays) {
        assert.equal(evidenceRows.length, evidence.length);
        return (
          new Set(evidenceRows.map((r) => r.at.slice(0, 10))).size ===
          Number(plays[1])
        );
      }
      const [, left, right] = feedback.match(
        / had (\d+) plays?\. .* had (\d+)\.$/,
      );
      assert.equal(Number(left) + Number(right), evidenceRows.length);
      assert.notEqual(left, right);
      return Number(left) > Number(right);
    });
    assert.equal(guesses.filter((v) => v).length, 2);
    assert.ok(!guesses[round.answer]);
  }
});

test("38 serves only cached, unambiguous artwork and distinct answer options", () => {
  assert.deepEqual(run(library, "sleeve").rounds, []);
  const rows = [
    ...library,
    play("dup", "2024-01-21", 18, { image: "cover-1" }),
  ];
  const cached = new Set(["cover-1", "cover-3", "cover-7", "cover-8"]);
  const { rounds } = run(rows, "sleeve", {}, {}, cached);
  assert.equal(rounds.length, 3);
  for (const q of rounds) {
    assert.ok(cached.has(q.image));
    assert.notEqual(q.image, "cover-1");
    assert.equal(q.choices[q.answer].label, "Record " + q.image.split("-")[1]);
    assert.deepEqual(
      q.tiles.slice().sort((a, b) => a - b),
      Array.from({ length: 16 }, (_, i) => i),
    );
    assert.equal(q.choices.length, new Set(q.choices.map((c) => c.label)).size);
  }
});

test("39 a ballot covers distinct songs across all profiles for one local calendar year", () => {
  const rows = [
    ...library,
    play("other", "2024-03-01", 19, { profile: "Sam" }),
    play("other-year", "2025-01-01", 1, { profile: "Robin" }),
  ];
  const { chart } = run(
    rows,
    "chart",
    { chartYear: "2024" },
    { year: "2025", profile: "Robin", genre: "Style 1" },
  );
  assert.deepEqual(chart.profiles, ["Alex", "Robin", "Sam"]);
  assert.equal(chart.year, "2024");
  assert.equal(chart.songs.length, 13);
  assert.equal(chart.songs[0].count, 12);
  assert.deepEqual(chart.songs.find((s) => s.trackId === "track-19").evidence, [
    "other",
  ]);
  assert.deepEqual(
    run(
      rows,
      "chart",
      { chartYear: "unknown" },
      { year: "2025" },
    ).chart.songs.map((s) => s.evidence),
    [["other-year"]],
  );
});

test("40 offers five distinct chronological clues and rejects ambiguous or too-short days", () => {
  const rows = [1, 2, 3, 4].flatMap((d) =>
    Array.from({ length: d === 4 ? 4 : 6 }, (_, i) =>
      play(d + "-" + i, "2024-01-0" + d, (i % 5) + (d === 3 ? 5 : 0), {
        at: "2024-01-0" + d + "T13:0" + i + ":00Z",
      }),
    ),
  );
  const { rounds } = run(rows, "mystery");
  assert.equal(rounds.length, 3);
  for (const { evidence, choices, answer, tracks } of rounds) {
    const date = choices[answer].label;
    assert.equal(evidence.length, 6);
    assert.equal(new Set(tracks.map((t) => t.label)).size, 5);
    assert.deepEqual(
      tracks.map((t) => t.label),
      rows
        .filter((r) => r.at.startsWith(date))
        .slice(0, 5)
        .map((r) => r.track),
    );
    for (const c of choices.filter((c) => c.label !== date)) {
      assert.notEqual(c.label, "2024-01-04");
      assert.ok(
        tracks.some(
          (t) =>
            !rows.some((r) => r.at.startsWith(c.label) && r.track === t.label),
        ),
      );
    }
  }
  assert.equal(run(rows.slice(0, 12), "mystery").rounds.length, 0);
});

test("46 counts album plays once, skips ties and deals narrower gaps without duplicates", () => {
  const { rounds } = run(
    [...library, play("match", "2024-01-01", 45)],
    "higher",
  );
  assert.equal(rounds.length, 6);
  const seen = new Set();
  let width = Infinity;
  for (const {
    pair: [a, b],
    answer,
  } of rounds) {
    assert.equal(a.evidence.length, a.count);
    assert.equal(b.evidence.length, b.count);
    const diff = Math.abs(a.count - b.count);
    assert.ok(diff > 0 && diff <= width);
    assert.equal(answer, b.count > a.count ? 0 : 1);
    width = diff;
    seen.add([a.label, b.label].sort().join("/"));
  }
  assert.equal(seen.size, rounds.length);
  assert.deepEqual(
    run([play("a", "2024-01-01", 1), play("b", "2024-01-01", 2)], "higher")
      .rounds,
    [],
  );
});

test("47 crowns transfer on the exact play beating the record and stay put on ties", () => {
  const rows = [
    play("a", "2024-01-01", 0),
    play("b", "2024-01-01", 5, { at: "2024-01-01T19:00Z" }),
    play("c", "2024-01-02", 1, { profile: "Sam" }),
    play("d", "2024-01-02", 6, { profile: "Sam", at: "2024-01-02T18:01Z" }),
    play("e", "2024-01-02", 8, { profile: "Sam", at: "2024-01-02T18:02Z" }),
    play("f", "2024-01-02", 9, {
      profile: "Sam",
      at: "2024-01-02T18:03Z",
      release: 2050,
    }),
    play("g", "2024-01-01", 15, { at: "2024-01-01T08:03Z" }),
  ];
  const [span, artists, genres, hours] = run(rows, "trophies").trophies;
  assert.deepEqual(
    span.records.map((r) => [r.score, r.profile, r.at, r.evidence]),
    [
      [7, "Sam", rows[4].at, ["c", "d", "e"]],
      [5, "Alex", rows[1].at, ["a", "b"]],
    ],
  );
  assert.equal(artists.records[0].score, 4);
  assert.equal(genres.records[0].score, 4);
  assert.equal(hours.records[0].score, 3);
  assert.equal(
    run(rows, "trophies", {}, { profile: "Alex" }).trophies[0].records[0].score,
    5,
  );
});

test("51 scrapbook links a date, album and song to filtered evidence and adjacent days", () => {
  const rows = [
    play("one", "2024-02-28", 2),
    play("two", "2024-02-29", 2),
    play("three", "2024-02-29", 2, { track: "B-side", trackId: "other" }),
    play("four", "2024-03-01", 3),
    play("five", "2024-03-02", 3),
    play("sam", "2024-02-29", 4, { profile: "Sam" }),
  ];
  const filters = { profile: "Alex", year: "2024" };
  const { scrapbook } = run(
    rows,
    "scrapbook",
    { scrapDay: "2024-02-29" },
    filters,
  );
  assert.deepEqual(scrapbook.evidence, ["three", "two"]);
  assert.deepEqual(scrapbook.around, ["one", "three", "two", "four"]);
  assert.equal(scrapbook.attachments.length, 3);
  assert.deepEqual(
    scrapbook.attachments.find((a) => a.kind === "album").evidence,
    ["three", "two"],
  );
  assert.deepEqual(
    scrapbook.attachments.find((a) => a.id === "other").evidence,
    ["three"],
  );
  assert.equal(
    run(rows, "scrapbook", { scrapDay: "2024-02-30" }, filters).scrapbook.day,
    "2024-03-02",
  );
  assert.equal(
    run(rows, "scrapbook", { scrapDay: "2024-03-03" }, filters).scrapbook.total,
    0,
  );
});
test("family panels handle empty periods and malformed panel selectors", () => {
  for (const p of [
    "truths",
    "sleeve",
    "mystery",
    "higher",
    "__proto__",
    "constructor",
  ]) {
    assert.deepEqual(run([], p).rounds, []);
  }
  assert.equal(run([], "chart").chart.songs.length, 0);
  assert.equal(run([], "scrapbook").scrapbook.total, 0);
  assert.ok(run([], "trophies").trophies.every((t) => !t.records.length));
});

test("47 simultaneous trophy holders share the award and unnamed artists cannot win it", () => {
  const rows = [
    play("z", "2024-01-03", 1),
    play("a", "2024-01-03", 2, { profile: "Jo" }),
    play("b", "2024-01-03", 3, { artist: "Unknown artist" }),
  ];
  const winner = run(rows, "trophies").trophies[1].records[0];
  assert.equal(winner.profile, "Alex & Jo");
  assert.equal(winner.score, 1);
  assert.deepEqual(winner.evidence.sort(), ["a", "z"]);
});
test("37 explain primary genres on relevant answers only", () => {
  const { rounds } = run(library, "truths");
  const choices = rounds.flatMap((r) => r.choices);
  assert.ok(choices.some((c) => c.genre));
  for (const choice of choices)
    assert.equal(Boolean(choice.genre), choice.label.includes("Style "));
});
