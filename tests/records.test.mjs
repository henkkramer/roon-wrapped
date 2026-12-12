import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection } from "../server/core.mjs";
import { buildSessions } from "../server/sessions.mjs";
import { records } from "../server/records.mjs";
import { orderedTracks } from "../collector/album-metadata.mjs";

const play = (id, at, overrides = {}) => ({
  id,
  trackId: "core/1",
  track: "Opener",
  profile: "Ana",
  seconds: 60,
  artist: "Écho",
  album: "Home",
  albumId: "core/50",
  genre: "Soul",
  at: at.length === 10 ? at + "T12:00:00Z" : at,
  ...overrides,
});
function run(
  rows,
  panel,
  options = {},
  filters = {},
  tracklists = new Map(),
  asOf = "2024-12-31",
) {
  const data = prepare({ rows, asOf });
  return records(
    {
      ...selection(data, { year: "all", ...filters }),
      asOf,
      sessions: buildSessions(data.rows),
      tracklists,
      evidence: (_, plays) => plays.map((p) => p.id),
    },
    { panel, ...options },
  );
}
test("calendar uses local dates, includes leap day and ties, and opens an ordered daily soundtrack", () => {
  const rows = [
    play("b", "2024-02-29T00:01:00Z", { albumId: "core/60", album: "Away" }),
    play("c", "2024-02-29T23:00:00Z"),
    play("a", "2024-02-28T23:00:00Z"),
    play("d", "2024-02-10"),
  ];
  const c = run(
    rows,
    "calendar",
    { calendarMonth: "2024-02" },
    { year: "2024" },
  ).calendar;
  assert.equal(c.days.length, 29);
  assert.equal(c.offset, 3);
  assert.equal(c.previous, "2024-01");
  assert.equal(c.next, "2024-03");
  assert.equal(c.days[0].state, "unknown");
  assert.equal(c.days[20].state, "empty");
  assert.deepEqual(c.days.at(-1), {
    day: "2024-02-29",
    state: "played",
    count: 2,
    album: "Away",
    artist: "Écho",
    image: null,
    top: 1,
    ties: 2,
    evidence: ["a", "b"],
  });
  const clipped = run(
    rows,
    "bad-panel",
    { calendarMonth: "bad" },
    { from: "2024-02-29", to: "2024-02-29" },
  ).calendar;
  assert.equal(clipped.previous, null);
  assert.equal(clipped.next, null);
  assert.equal(clipped.days[27].state, "outside");
  assert.equal(clipped.plays, 2);
});
test("artist peak and favorites respect filters, while first play and gaps use the listener’s complete history", () => {
  const rows = [
    play("a", "2023-12-12"),
    play("b", "2024-01-03"),
    play("c", "2024-02-25", { genre: "Pop" }),
    play("d", "2024-05-01"),
    play("e", "2024-05-30", { album: "Home Deluxe", albumId: "core/51" }),
    play("f", "2024-04-04", { profile: "Bob" }),
    play("g", "2024-06-11", { artist: "Other" }),
  ];
  const a = run(
    rows,
    "artist",
    { recordSearch: "ecHo" },
    { year: "2024", profile: "Ana", genre: "Soul" },
  ).artist;
  assert.equal(a.picker.total, 1);
  assert.deepEqual(a.artist.first.evidence, ["a"]);
  assert.deepEqual(a.artist.peak.evidence, ["d", "e"]);
  assert.deepEqual(a.artist.gap.before.evidence, ["c"]);
  assert.deepEqual(a.artist.gap.after.evidence, ["d"]);
  assert.equal(a.artist.gap.seconds, 66 * 86400);
  assert.deepEqual(
    a.artist.albums.map((t) => t.evidence),
    [["b", "d"], ["e"]],
  );
  assert.equal(
    run(rows, "artist", { recordSearch: "nobody" }).artist.picker.total,
    0,
  );
});
test("forgotten favorites require three plays, use calendar months and reject false gaps from genre or period filtering", () => {
  const rows = [
    play("a", "2024-01-01"),
    play("b", "2024-02-01"),
    play("c", "2024-02-29"),
    play("d", "2024-07-14", { genre: "Pop", profile: "Bob" }),
    play("e", "2024-10-25"),
    play("f", "2024-01-17", { trackId: "core/2" }),
    play("g", "2024-01-18", { trackId: "core/2" }),
  ];
  const filters = { from: "2024-08-01", to: "2024-08-31", genre: "Soul" };
  const result = run(
    rows,
    "forgotten",
    { cutoff: "abc" },
    { ...filters, profile: "Ana" },
  ).forgotten;
  assert.equal(result.cutoff, 6);
  assert.equal(result.threshold, "2024-02-29");
  assert.equal(result.total, 1);
  assert.deepEqual(result.items[0].evidence, ["a", "b", "c"]);
  assert.equal(result.items[0].days, 184);
  assert.equal(run(rows, "forgotten", {}, filters).forgotten.total, 0);
  assert.equal(
    run(rows, "forgotten", { cutoff: "9" }, { ...filters, profile: "Ana" })
      .forgotten.total,
    0,
  );
});
test("discoveries exclude old artists and same-day repeats, include later returns across period and DST boundaries", () => {
  const rows = [
    play("a", "2024-01-01"),
    play("b", "2024-03-15"),
    play("c", "2024-03-30T22:50:00Z", { artist: "New" }),
    play("d", "2024-03-30T23:01:00Z", { artist: "New" }),
    play("e", "2024-03-31", { artist: "At deadline" }),
    play("f", "2024-04-30", { artist: "At deadline", genre: "Pop" }),
    play("g", "2024-03-31", { artist: "After deadline" }),
    play("h", "2024-05-01", { artist: "After deadline" }),
    play("i", "2024-03-01", { artist: "One day" }),
    play("j", "2024-03-01T22:30:00Z", { artist: "One day" }),
    play("k", "2024-03-11", { artist: "Unknown artist" }),
  ];
  const filters = { year: "2024", month: "3", genre: "Soul" };
  const result = run(rows, "discoveries", {}, filters).discoveries;
  assert.deepEqual(result.cohorts, [
    {
      month: "2024-03",
      total: 4,
      known: 4,
      pending: 0,
      returned: 2,
      evidence: ["i", "c", "e", "g"],
    },
  ]);
  assert.deepEqual(result.items.find((t) => t.artist === "New").evidence, [
    "c",
    "d",
  ]);
  assert.equal(
    run(rows, "discoveries", { followup: "90" }, filters).discoveries.cohorts[0]
      .returned,
    3,
  );
  const current = run(rows, "discoveries", {}, filters, new Map(), "2024-04-30")
    .discoveries.cohorts[0];
  assert.equal(current.known, 3);
  assert.equal(current.pending, 1);
  assert.equal(current.returned, 2);
});

const ordered = orderedTracks("core", "50", {
  key: "50",
  status: "Loaded",
  missingTracks: false,
  discs: 2,
  lengthSeconds: 180,
  tracks: [
    ["3", 2, 1],
    ["2", 1, 2],
    ["1", 1, 1],
  ].map(([key, disc, number]) => ({
    key,
    albumKey: "50",
    disc,
    number,
    title: "Track " + key,
    length: 60,
  })),
});
const verified = {
  source: "Loom",
  verified: "2024-11-02",
  expected: 3,
  tracks: ordered,
};
const lists = new Map([["core/50", verified]]);
const song = (minute, n, changes = {}) =>
  play("p" + minute, new Date(Date.UTC(2024, 0, 1, 18, minute)).toISOString(), {
    trackId: "core/" + n,
    track: "Track " + n,
    ...changes,
  });
const journey = (rows, filters = {}) =>
  run(rows, "journeys", { albumId: "core/50" }, filters, lists).journeys
    .journey;
test("verified multi-disc journeys count complete ordered runs, stops and unheard tracks separately", () => {
  const rows = [
    song(0, 1),
    song(1, 2),
    song(2, 3),
    song(3, 1),
    song(4, 2),
    song(5, 1),
    song(6, 3),
    song(7, 1),
    song(8, 2),
    song(9, 3),
  ];
  const j = journey(rows);
  assert.equal(j.complete, 2);
  assert.deepEqual(j.evidence, ["p0", "p1", "p2", "p7", "p8", "p9"]);
  assert.deepEqual(j.runs[0].evidence, ["p7", "p8", "p9"]);
  assert.deepEqual(
    j.tracks.map((t) => t.stops),
    [1, 1, 0],
  );
  assert.deepEqual(j.tracks[0].stopEvidence, ["p5"]);
  assert.deepEqual(j.tracks[1].stopEvidence, ["p4"]);
  assert.equal(journey(rows.slice(0, 2)).tracks[2].count, 0);
  const fragmented = journey([song(0, 1), song(3, 2), song(6, 3)]);
  assert.equal(fragmented.heard, 3);
  assert.equal(fragmented.complete, 0);
});
test("hidden interludes, ambiguous order, missing timing, different sessions or editions cannot complete a journey", () => {
  const interlude = song(1, 1, { albumId: "core/99", genre: "Pop" });
  assert.equal(
    journey([song(0, 1), interlude, song(2, 2), song(3, 3)], { genre: "Soul" })
      .complete,
    0,
  );
  for (const override of [
    { zone: "Lounge" },
    { profile: "Ben" },
    { seconds: null },
    { seconds: 0 },
    { albumId: "core/51" },
    { genre: "Pop" },
    { at: song(0, 1).at },
  ]) {
    const j = journey([song(0, 1), song(1, 2, override), song(2, 3)], {
      genre: "Soul",
    });
    assert.equal(j.complete, 0);
  }
  assert.equal(
    journey([song(0, 1), song(1, 2, { at: song(0, 1).at }), song(2, 3)])
      .uncertain,
    1,
  );
  assert.equal(
    journey([song(0, 1), song(1, 2, { genre: "Pop" }), song(2, 3)], {
      genre: "Soul",
    }).uncertain,
    1,
  );
});
test("no journey is reported for an unavailable, stale or incomplete edition", () => {
  const rows = [song(0, 1), song(1, 2), song(2, 3)];
  assert.equal(run(rows, "journeys").journeys.journey, undefined);
  assert.equal(journey([...rows, song(3, 4)]), undefined);
  for (const override of [
    { verified: null },
    { expected: 4 },
    { tracks: [ordered[0], ordered[0], ordered[2]] },
  ]) {
    const map = new Map([["core/50", { ...verified, ...override }]]);
    assert.equal(
      run(rows, "journeys", {}, {}, map).journeys.journey,
      undefined,
    );
  }
});
test("empty selections and unknown panels remain usable", () => {
  for (const panel of [
    "calendar",
    "artist",
    "forgotten",
    "discoveries",
    "journeys",
    "__proto__",
  ]) {
    const r = run([], panel);
    assert.ok(r[r.panel]);
  }
});
