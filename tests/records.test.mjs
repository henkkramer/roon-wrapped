import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection } from "../server/core.mjs";
import { buildSessions } from "../server/sessions.mjs";
import { insights } from "../server/insights.mjs";
import { records } from "../server/records.mjs";
import { applyCorrections } from "../server/admin.mjs";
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
  assert.deepEqual(a.artist.favorite.evidence, ["b", "d", "e"]);
  assert.equal(a.artist.favorite.title, "Opener");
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
  assert.equal(result.items[0].months, 6);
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
test("Loom completion times preserve a full album with short and long tracks and split on a real break", () => {
  const album = [
    song(2, 1, { source: "Loom", seconds: 120 }),
    song(12, 2, { source: "Loom", seconds: 600 }),
    song(15, 3, { source: "Loom", seconds: 180 }),
  ];
  assert.equal(journey(album).complete, 1);
  assert.deepEqual(journey(album).evidence, ["p2", "p12", "p15"]);
  assert.equal(
    journey([
      ...album.slice(0, 2),
      song(17, 3, { source: "Loom", seconds: 180 }),
    ]).complete,
    0,
  );
});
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
test("grouping another pressing preserves real runs but never joins tracks across an unmatched play", () => {
  const other = { albumId: "core/51", archived: true };
  const rows = applyCorrections(
    [
      song(0, 1),
      song(1, 2),
      song(2, 3),
      song(3, 4, other),
      song(4, 1),
      song(5, 2, other), // Shared track ID, unverified pressing.
      song(6, 2),
      song(7, 3),
      song(8, 1, other),
      song(9, 2),
      song(10, 3),
    ],
    {
      changes: [
        {
          kind: "albums",
          sources: [other.albumId],
          target: "core/50",
          album: "Home",
        },
      ],
    },
    lists,
  );
  const {
    album,
    journey: j,
    summary,
  } = run(rows, "journeys", {}, {}, lists).journeys;
  assert.equal(album.count, 11);
  assert.equal(album.unmatched, 3);
  assert.deepEqual(album.unmatchedEvidence, ["p3", "p5", "p8"]);
  assert.equal(summary.runs, 1);
  assert.deepEqual(j.evidence, ["p0", "p1", "p2"]);
  assert.equal(j.heard, 3);
  assert.deepEqual(
    j.tracks.map((t) => t.count),
    [2, 3, 3],
  );
  assert.deepEqual(
    j.attempts.map((a) => a.reason),
    ["edition"],
  );
  assert.deepEqual(j.attempts[0].evidence, ["p4", "p5"]);
  assert.equal(journey(rows.filter((r) => r.archived)), undefined);

  const data = prepare({ rows, tracklists: lists, asOf: "2024-12-31" });
  const shelf = insights(data, {
    view: "crates",
    year: "all",
    "opt.panel": "second",
  }).result;
  assert.equal(shelf.total, 1);
  assert.equal(shelf.items[0].run.count, 3);
});
test("matched groups can complete a run and a single only credits its matched plays", () => {
  const rows = [song(0, 1), song(1, 2), song(2, 3)].map((r) => ({
    ...r,
    grouped: true,
  }));
  assert.equal(journey(rows).complete, 1);
  const singles = new Map([
    ["core/50", { ...verified, expected: 1, tracks: ordered.slice(0, 1) }],
  ]);
  const { album, journey: j } = run(
    [rows[0], { ...rows[1], unmatchedEdition: true }],
    "journeys",
    {},
    {},
    singles,
  ).journeys;
  assert.equal(album.count, 2);
  assert.equal(j.tracks[0].count, 1);
  assert.deepEqual(j.tracks[0].evidence, ["p0"]);
  assert.deepEqual(album.unmatchedEvidence, ["p1"]);
});
test("completed albums count whole multi-track runs within the selection and preserve single-track details", () => {
  const away = { albumId: "core/51", album: "Away", profile: "Ben" };
  const single = { albumId: "core/52", album: "Solo" };
  const rows = [
    song(0, 1),
    song(1, 2),
    song(2, 3),
    song(3, 1),
    song(4, 2),
    song(5, 3),
    song(6, 1, away),
    song(7, 2, away),
    song(8, 1, single),
    song(9, 1, { albumId: "core/53" }), // Unverified
    song(10, 1, { albumId: "core/54" }), // Unfinished
  ];
  const shorter = (expected) => ({
    ...verified,
    expected,
    tracks: ordered.slice(0, expected),
  });
  const tracklists = new Map([
    ...lists,
    ["core/51", shorter(2)],
    ["core/52", shorter(1)],
    ["core/54", verified],
  ]);
  const get = (opt, filters) =>
    run(rows, "journeys", opt, filters, tracklists).journeys;
  const normal = get({ albumId: single.albumId });
  assert.equal(normal.picker.total, 5);
  assert.equal(normal.journey.complete, 0);
  assert.equal(normal.journey.heard, 1);
  assert.deepEqual(normal.journey.attempts, []);
  assert.equal(normal.journey.tracks[0].count, 1);
  assert.deepEqual(normal.summary, {
    completedOnly: false,
    editions: 2,
    runs: 3,
  });
  const only = { completedOnly: "1" };
  const filtered = get({ ...only, albumId: away.albumId });
  assert.equal(filtered.picker.total, 2);
  assert.deepEqual(
    filtered.picker.items.map((x) => [x.label, x.complete]),
    [
      ["Home", 2],
      ["Away", 1],
    ],
  );
  assert.deepEqual(filtered.journey.evidence, ["p6", "p7"]);
  assert.equal(get(only, { profile: "Ana" }).summary.runs, 2);
  assert.equal(get({ ...only, recordSearch: "away" }).summary.runs, 1);
  assert.equal(get(only, { trackId: "core/1" }).picker.total, 0);
});
test("completed album pagination includes all pages in the total and opens the selected run", () => {
  const tracklists = new Map();
  const rows = [];
  for (let i = 0; i < 10; i++) {
    const meta = { albumId: "core/" + (60 + i), album: "Record " + i };
    tracklists.set(meta.albumId, verified);
    for (const n of [1, 2, 3]) rows.push(song(i * 3 + n, n, meta));
  }
  const data = prepare({ rows, tracklists, asOf: "2024-12-31" });
  const params = {
    view: "records",
    "opt.panel": "journeys",
    "opt.completedOnly": "1",
    "opt.recordPage": "2",
  };
  const { summary, picker, journey } = insights(data, params).result.journeys;
  assert.deepEqual(summary, { completedOnly: true, editions: 10, runs: 10 });
  assert.equal(picker.page, 2);
  assert.equal(picker.items.length, 2);
  const { proof } = insights(data, {
    ...params,
    inspect: journey.runs[0].evidence,
  });
  assert.deepEqual(
    proof.rows.map((r) => r.id),
    ["p25", "p26", "p27"],
  );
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

test("household discoveries identify the first and returning listeners", () => {
  const rows = [
    play("one", "2024-01-02"),
    play("two", "2024-01-05", { profile: "Bob" }),
  ];
  const { discoveries, listener } = run(rows, "discoveries");
  assert.equal(listener, "Your household");
  assert.equal(discoveries.items[0].by, "Ana");
  assert.equal(discoveries.items[0].againBy, "Bob");
  assert.equal(
    run(rows, "discoveries", {}, { profile: "Ana" }).discoveries.items[0]
      .againBy,
    undefined,
  );
});
test("closest attempt shows a repeated or split entry before the expected track and keeps both pieces", () => {
  const { attempts, complete } = journey([
    song(0, 1),
    song(1, 3),
    song(2, 1),
    song(3, 2),
    song(4, 2),
    song(5, 3),
  ]);
  assert.equal(complete, 0);
  assert.deepEqual(
    attempts.map((a) => [a.reason, a.matched, a.actual]),
    [
      ["repeat", 2, 2],
      ["order", 1, 3],
    ],
  );
  assert.deepEqual(attempts[0].evidence, ["p2", "p3", "p4", "p5"]);
});
test("one minute is allowed, longer gaps and unmeasured plays start separate sessions", () => {
  const set = (s) => [
    song(0, 1),
    song(2, 2, { at: new Date(Date.UTC(2024, 0, 1, 18, 2, s)).toISOString() }),
    song(3, 3),
  ];
  assert.equal(journey(set(0)).complete, 1);
  const { attempts } = journey(set(1));
  assert.equal(attempts[0].reason, "gap");
  assert.equal(attempts[0].gap, 61);
  for (const [changes, reason] of [
    [{ seconds: null }, "duration"],
    [{ seconds: 0 }, "duration"],
    [{ genre: "Pop" }, "filter"],
    [{ albumId: "core/51" }, "edition"],
    [{ album: "Different", albumId: "core/52" }, "album"],
    [{ at: song(0, 1).at }, "tie"],
  ]) {
    const r = journey([song(0, 1), song(1, 2, changes), song(2, 3)], {
      genre: "Soul",
    });
    assert.equal(r.complete, 0);
    assert.equal(r.attempts[0].reason, reason);
    assert.deepEqual(r.attempts[0].evidence, ["p0", "p1"]);
  }
});
test("brief plays and unknown rooms qualify for order only and keep confidence visible", () => {
  const rows = [song(0, 1), song(1, 2), song(2, 3)].map((r) => ({
    ...r,
    seconds: 1,
  }));
  const j = journey(rows);
  assert.equal(j.complete, 1);
  assert.equal(j.short, 3);
  assert.equal(j.unknownRoom, true);
  assert.equal(j.runs[0].short, true);
  assert.equal(
    journey(rows.map((r) => ({ ...r, zone: "Desk" }))).unknownRoom,
    false,
  );
});
