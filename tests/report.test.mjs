import test from "node:test";
import assert from "node:assert/strict";
import { calendar, prepare, query } from "../server/analytics.mjs";
import { allowedRequest } from "../collector/official.mjs";
import { normalizeLoom } from "../collector/loom.mjs";
import { observer } from "../collector/observe.mjs";

const at = Date.UTC(2026, 0, 1, 18);
const make = (track, n, extra = {}) => ({
  id: "id" + n,
  trackId: track,
  track,
  artist: track,
  album: "Record",
  genre: "Indie",
  at: new Date(at + n * 60000).toISOString(),
  seconds: 60,
  profile: "A",
  zone: "One",
  interval: true,
  release: 1995,
  ...extra,
});
const rows = [
  make("A", 0),
  make("B", 1),
  make("A", 2),
  make("A", 3),
  make("B", 7, { profile: "B", zone: "Two" }),
];
const data = prepare({
  asOf: "2026-12-31",
  rows,
  mode: "demo",
  coverage: [{ start: at, end: at + 86400000, profile: null }],
});
test("calendar bins agree with the contributing plays across DST and ISO week 53", () => {
  assert.equal(calendar("2026-03-29T01:15:00Z").hour, 3);
  assert.equal(calendar("2027-01-01T04:00:00Z").week, 53);
  for (const grain of ["week", "month", "hour", "weekday"]) {
    const a = query(data).periods[grain];
    assert.equal(
      a.reduce((s, b) => s + b.plays, 0),
      rows.length,
    );
  }
});
test("On repeat ranks the top five tracks for the selected period and profile", () => {
  const history = prepare({
    asOf: "2026-12-31",
    coverage: [],
    rows: [
      make("A", 0),
      make("B", 1, { seconds: 900 }),
      make("B", 2),
      make("A", 3, { seconds: null }),
      make("C", 4),
      make("A", 5),
      make("D", 6),
      make("B", 7, { profile: "B" }),
      make("B", 8, { profile: "B" }),
      make("D", 9, { at: "2026-02-01T10:00:00Z" }),
      make("E", 10),
      make("F", 11),
      make("F", 12, { profile: "B" }),
    ],
  });
  const period = { year: "2026", month: "1" };
  const profile = { ...period, profile: "A" };
  const top = (filters) =>
    query(history, filters)
      .ranked.trackId.slice(0, 5)
      .map((track) => [track.value, track.count]);
  assert.deepEqual(top(period), [
    ["B", 4],
    ["A", 3],
    ["F", 2],
    ["C", 1],
    ["D", 1],
  ]);
  assert.deepEqual(top(profile), [
    ["A", 3],
    ["B", 2],
    ["C", 1],
    ["D", 1],
    ["E", 1],
  ]);
  assert.deepEqual(top({ ...profile, month: "2" }), [["D", 1]]);
  assert.deepEqual(top({ ...profile, month: "3" }), []);
  assert.deepEqual(
    query(history, { ...profile, trackId: "A" }).plays.map((p) => p.id),
    ["id5", "id3", "id0"],
  );
});
test("music age keeps the selected tracks as story evidence", () => {
  const f = { artist: "A", year: "2026" };
  assert.equal(query(data, f).stories.age.value, 47);
  assert.equal(query(data, { ...f, evidence: "age" }).total, 3);
});
test("concurrent rooms count once for continuity and unknown gaps stay labelled", () => {
  const d = prepare({
    ...data,
    rows: [...rows, make("C", 0.5, { zone: "Two" })],
  });
  assert.equal(query(d).stories.continuous.value, 240);
  assert.equal(query(data).stories.quiet.value, 180);
  assert.equal(
    query({ ...data, coverage: [] }).stories.quiet.kind,
    "Between recorded plays",
  );
});
test("a short live observation does not mask a longer estimated session in history", () => {
  const history = prepare({
    asOf: data.asOf,
    coverage: [],
    rows: [
      make("opening", 2, { seconds: 120, source: "Loom", interval: false }),
      make("long", 62, { seconds: 3600, source: "Loom", interval: false }),
    ],
    segments: [{ ...make("live", 4), ms: at + 240000 }],
  });
  const q = query(history, { evidence: "continuous" });
  assert.equal(q.stories.continuous.value, 3720);
  assert.equal(q.stories.continuous.kind, "Estimated session");
  assert.deepEqual(
    q.plays.map((r) => r.id),
    ["id62", "id2"],
  );
});
test("compact dashboard requests preserve leaders and searchable choices", () => {
  const d = prepare({
    asOf: "2026-12-31",
    coverage: [],
    rows: Array.from({ length: 14 }, (_, i) => make("Song " + i, i)),
  });
  const options = { year: "all", tab: "Wrapped" };
  const all = query(d, options);
  const reduced = query(d, { ...options, format: "dashboard" });
  assert.equal(all.ranked.trackId.length, 14);
  assert.deepEqual(reduced.ranked.trackId, all.ranked.trackId.slice(0, 5));
  assert.deepEqual(reduced.atlas, all.atlas);
  assert.deepEqual(
    query(d, { ...options, tab: "Record Room", format: "dashboard" }).ranked
      .trackId,
    all.ranked.trackId,
  );
  assert.deepEqual(
    query(d, { ...options, tab: "Listening Console", format: "dashboard" })
      .ranked.artist,
    all.ranked.artist,
  );
});
test("historical estimates stay per listener, exclude transition gaps and retain evidence over period edges", () => {
  const origin = Date.parse("2026-01-31T22:59:30Z");
  const events = [
    make("A", 0),
    make("B", 1, { profile: "B" }),
    make("C", 2),
    make("D", 3, { seconds: null }),
    make("E", 4),
  ].map((r, i) => ({
    ...r,
    interval: false,
    at: new Date(origin + i * 45000).toISOString(),
  }));
  const d = prepare({
    asOf: "2026-02-01",
    coverage: [],
    rows: events,
    segments: [
      { ...make("future", 1), at: "2027-01-01T12:00Z", seconds: 9999 },
    ],
  });
  const q = query(d, { year: "2026", month: "1", evidence: "continuous" });
  assert.equal(q.stories.continuous.value, 120);
  assert.deepEqual(
    q.plays.map((r) => r.id),
    ["id2", "id0"],
  );
  assert.equal(query(d).stories.continuous.value, 120);
});
test("history identities survive reconnects and preserve repeated duplicate timestamps", () => {
  const r = {
    trackKey: "42",
    title: "A",
    playedAt: "2026-08-01T12:15:00.000",
    secondsPlayed: 10,
    playOid: "1",
  };
  const s = { core: "c", profile: "a", profileId: "a" };
  const a = normalizeLoom(r, s, 0);
  assert.equal(a.seconds, 10);
  assert.equal(a.at, "2026-08-01T12:15:00.000Z");
  assert.equal(a.id, normalizeLoom({ ...r, playOid: "55" }, s, 0).id);
  assert.notEqual(a.id, normalizeLoom(r, s, 1).id);
});
test("observation coverage stops at disconnects and history reconciles overlapping observations", () => {
  const o = observer(),
    z = new Map([
      [
        "z",
        {
          state: "playing",
          now_playing: {
            three_line: { line1: "A", line2: "A", line3: "Record" },
          },
        },
      ],
    ]);
  o.update(z, at);
  const result = o.update(z, at + 5000);
  assert.equal(result.updates[0].seconds, 5);
  assert.equal(
    query({
      ...data,
      segments: result.updates.map((r) => ({ ...r, ms: Date.parse(r.at) })),
    }).count,
    rows.length,
  );
  assert.equal(o.update(z, at + 60000).coverage, null);
});
test("official read boundary excludes playback, queue, settings and library mutations", () => {
  for (const method of [
    "get_zones",
    "play",
    "control",
    "change_settings",
    "seek",
    "transfer_zone",
    "group_outputs",
    "set_volume",
  ])
    assert.equal(allowedRequest("com.roonlabs.transport:2/" + method), false);
  assert.ok(allowedRequest("com.roonlabs.transport:2/subscribe_zones"));
});
