import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection, matches } from "../server/core.mjs";
import { stories } from "../server/stories.mjs";
import { buildSessions } from "../server/sessions.mjs";

function event(id, day, track = "Lost", extra = {}) {
  return {
    id: String(id),
    at: day.includes("T") ? day : day + "T11:00:00Z",
    trackId: track,
    track,
    artist: track + " artist",
    album: "Record " + track,
    seconds: 360,
    profile: "A",
    release: 1990,
    ...extra,
  };
}
function run(rows, filters = {}, options = {}) {
  const data = prepare({ rows, asOf: "2026-12-10" });
  const f = { year: "2026", ...filters };
  const evidence = new Map();
  const result = stories(
    {
      ...selection(data, f),
      all: data.rows,
      indexes: data.indexes,
      asOf: data.asOf,
      household: data.rows.filter((r) =>
        matches(r, { ...f, profile: undefined }),
      ),
      sessions: buildSessions(data.rows),
      evidence: (title, list) => {
        const key = title + "#" + evidence.size;
        evidence.set(
          key,
          list.map((r) => r.id),
        );
        return key;
      },
    },
    options,
  );
  return { ...result, ids: (key) => evidence.get(key) };
}

test("seven-local-day share spans a month and a DST change with exactly 20 plays and two measured hours", () => {
  const rows = Array.from({ length: 20 }, (_, i) =>
    event(i, i < 13 ? "2026-03-26" : "2026-04-01", i < 15 ? "A" : "B"),
  );
  const r = run(rows);
  assert.deepEqual(
    [r.week.from, r.week.to, r.week.seconds, r.week.total, r.week.share],
    ["2026-03-26", "2026-04-01", 5400, 7200, 0.75],
  );
  assert.equal(r.ids(r.week.artistEvidence).length, 15);
  assert.equal(r.ids(r.week.evidence).length, 20);
  assert.equal(r.ego.title, "The Matinée Archivist");
  assert.equal(r.ego.facts.length, 3);
  assert.equal(run(rows.slice(1)).week, null);
  assert.equal(run(rows, { from: "2026-03-27", to: "2026-04-01" }).week, null);
  assert.equal(
    run([{ ...rows[0], seconds: null }, ...rows.slice(1)]).week,
    null,
  );
});

test("comebacks require two prior plays, a real 90-day gap, and a matching new run", () => {
  const events = [
    event(1, "2025-11-30"),
    event(2, "2025-12-01"),
    event(3, "2026-03-01"),
    event(4, "2026-03-02"),
    event(5, "2026-11-15"),
  ];
  const r = run(events);
  assert.equal(r.returning.gap, 90);
  assert.equal(r.returning.renewed, 2);
  assert.deepEqual(r.ids(r.returning.evidence), ["2", "3", "4"]);
  assert.deepEqual(r.ids(r.returning.priorEvidence), ["1", "2"]);
  assert.equal(run(events.slice(1)).returning, null);
  assert.equal(run(events.slice(0, 3)).returning, null);
  // A play outside the chosen month interrupts the supposed gap.
  assert.equal(
    run([...events, event(6, "2026-02-20")], { month: "3" }).returning,
    null,
  );
});

test("anthem favors the minimum distinct day count, then total listener-days, across chosen profiles", () => {
  const events = [];
  for (const [name, counts] of [
    ["Heavy", [5, 1]],
    ["Both", [2, 2]],
    ["Winner", [2, 3]],
  ]) {
    counts.forEach((n, j) => {
      for (let d = 1; d <= n; d++)
        events.push(
          event(events.length, "2026-02-0" + d, name, {
            profile: j ? "B" : "A",
          }),
        );
    });
  }
  events.push(event("duplicate", "2026-02-01", "Heavy", { profile: "B" }));
  events.push(event("other", "2024-12-31", "Solo", { profile: "C" }));
  const all = run(events);
  assert.equal(all.anthems.length, 0);
  assert.deepEqual(all.inactive, ["C"]);
  const r = run(events, { profile: "B" }, { people: '["B","A"]' });
  assert.deepEqual(
    r.anthems.map((s) => s.track),
    ["Winner", "Both", "Heavy"],
  );
  assert.deepEqual(
    r.anthems[0].listeners.map((l) => l.days),
    [2, 3],
  );
  assert.equal(r.ids(r.anthems[0].evidence).length, 5);
  assert.equal(r.ids(r.anthems[2].listeners[1].evidence).length, 2);
  assert.equal(r.original.plays, 7);
  const tie = r.quiz.find((q) => q.title === "Both");
  assert.deepEqual(tie.winners, ["A", "B"]);
  assert.equal(r.ids(tie.evidence).length, 4);
  assert.deepEqual(
    new Set(r.quiz.map((q) => q.kind)),
    new Set(["Song", "Album", "Habit"]),
  );
  assert.equal(run(events, {}, { people: '["A"]' }).quiz.length, 0);
});

test("first play search looks across profiles and the whole history, with timestamp ties and absences", () => {
  const rows = [
    event(3, "2025-04-01", "Lost", { profile: "C" }),
    event(2, "2025-04-01", "Lost", { profile: "B" }),
    event(1, "2026-03-03"),
    event(4, "2026-03-04", "Other", { profile: "D" }),
  ];
  const r = run(
    rows,
    { profile: "A" },
    { song: "Lost", search: "OTH", people: '["A","D"]' },
  );
  assert.equal(r.firsts.choices[0].track, "Other");
  assert.deepEqual(
    r.firsts.selected.history.map((x) => [x.profile, x.tied]),
    [
      ["B", true],
      ["C", true],
      ["A", false],
    ],
  );
  assert.deepEqual(r.ids(r.firsts.selected.evidence), ["2", "3", "1"]);
  assert.deepEqual(r.firsts.selected.absent, ["D"]);
  assert.equal(run(rows, {}, { song: "missing" }).firsts.selected, null);
  const many = Array.from({ length: 21 }, (_, i) =>
    event(i, "2026-04-01", "Song " + i),
  );
  assert.equal(run(many, {}, { searchPage: "3" }).firsts.choices.length, 1);
});

test("the original five stay frozen in a local scenario and the shared age changes", () => {
  const rows = Array.from({ length: 7 }, (_, i) =>
    event(i, "2026-05-04", "Song " + i, { release: i >= 5 ? 2015 : 1991 }),
  );
  const r = run(rows);
  assert.equal(r.original.plays, 7);
  assert.equal(r.original.age.value, 51);
  assert.equal(r.alternative.age.value, 27);
  assert.equal(r.alternative.tracks[0].label, "Song 5");
  assert.equal(r.alternative.seconds, 720);
  assert.deepEqual(r.ids(r.alternative.evidence), ["5", "6"]);
  assert.deepEqual(r.ids(r.alternative.ageEvidence), ["5", "6"]);
  assert.equal(rows.length, 7);
});

test("recaps include only supported cards with shared opener and milestone records", () => {
  const empty = run([]);
  assert.equal(empty.cards.length, 0);
  assert.equal(empty.ego.title, "The opening act");
  assert.equal(
    empty.cards.every((c) => !c.evidence),
    true,
  );
  const events = Array.from({ length: 10 }, (_, i) =>
    event(
      i,
      "2026-06-02T18:" + String(6 * i).padStart(2, "0") + ":00Z",
      "Song " + i,
    ),
  );
  const r = run(events);
  assert.equal(r.cards.length, 7);
  assert.ok(r.cards.every((c) => r.ids(c.evidence).length > 0));
  assert.deepEqual(
    r.ids(r.cards.find((c) => c.title === "Opening act").evidence),
    ["0"],
  );
  assert.deepEqual(
    r.ids(r.cards.find((c) => c.title === "Milestone").evidence),
    ["9"],
  );
  assert.equal(r.cards[1].headline, "20:00");
});

test("habit questions ask about song starts and include the whole hour", () => {
  const r = run([
    event(1, "2026-12-07T08:01:00Z", "A", { seconds: 60 }),
    event(2, "2026-12-07T08:02:00Z", "B", { seconds: 60 }),
    event(3, "2026-12-07T08:01:00Z", "C", { profile: "B", seconds: 2700 }),
  ]);
  const q = r.quiz.find((q) => q.kind === "Habit");
  assert.deepEqual(q.winners, ["A"]);
  assert.equal(
    q.question,
    "Who started the most songs on Mondays between 09:00 and 10:00?",
  );
});
test("later first-play ties share second place, not first", () => {
  const r = run(
    ["A", "B", "C", "D"].map((profile, i) =>
      event(i, "2026-01-0" + [1, 2, 2, 3][i], "Track", { profile }),
    ),
  );
  assert.deepEqual(
    r.firsts.selected.history.map((x) => [x.rank, x.tied]),
    [
      [1, false],
      [2, true],
      [2, true],
      [4, false],
    ],
  );
});
test("unknown artists cannot win stories and a play crossing the hour only contributes elapsed time", () => {
  const r = run([
    event(1, "2026-04-04T11:59:00Z", "A", {
      artist: "Unknown artist",
      seconds: 720,
    }),
  ]);
  assert.equal(r.original.plays, 1);
  assert.equal(r.original.artists.length, 0);
  assert.ok(!r.cards.some((c) => c.headline === "Unknown artist"));
  assert.equal(r.cards[1].headline, "14:00");
  assert.match(r.cards[1].text, /11m/);
  assert.doesNotMatch(JSON.stringify(r.cards), /1 minutes|1 plays|1 have /);
});

test("seven-day stories stop counting time at the end of the last selected day", () => {
  const rows = Array.from({ length: 19 }, (_, i) => event(i, "2026-03-02"));
  rows.push(event(19, "2026-03-08T22:59:00Z", "Lost", { seconds: 720 }));
  const r = run(rows, { from: "2026-03-02", to: "2026-03-08" });
  assert.equal(r.original.plays, 20);
  assert.equal(r.original.seconds, 19 * 360 + 60);
  assert.equal(r.week, null);
});
