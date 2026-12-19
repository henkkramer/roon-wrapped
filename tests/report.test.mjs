import test from "node:test";
import assert from "node:assert/strict";
import { calendar, prepare, query } from "../server/analytics.mjs";
import { insights } from "../server/insights.mjs";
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
test("Console and counts explain saved history for the selected listener and year, without double counting matches", () => {
  const d = prepare({
    asOf: "2026-12-31",
    rows: [
      make("Imported", 0),
      make("Original", 1, { archived: true }),
      make("Matched", 2, { archived: true, relinked: true }),
      make("Other listener", 3, { profile: "B", archived: true }),
      make("Earlier", 4, { at: "2025-12-01T10:00:00Z", archived: true }),
    ],
  });
  const filters = { tab: "Listening Console", profile: "A", year: "2026" };
  const report = query(d, filters);
  assert.equal(report.count, 3);
  assert.deepEqual(report.archive, { imported: 1, archived: 2, relinked: 1 });
  assert.deepEqual(query(d, { year: "all" }).archive, {
    imported: 1,
    archived: 4,
    relinked: 1,
  });
  const params = { ...filters, view: "counts" };
  const { importedEvidence, originalEvidence, relinkedEvidence, ...counts } =
    insights(d, params).result.archive;
  assert.deepEqual(counts, report.archive);
  const ids = (inspect) =>
    insights(d, { ...params, inspect }).proof.rows.map((r) => r.id);
  assert.deepEqual(ids(importedEvidence), ["id0"]);
  assert.deepEqual(ids(originalEvidence), ["id1"]);
  assert.deepEqual(ids(relinkedEvidence), ["id2"]);
  assert.deepEqual(
    insights(d, { ...params, artist: "Imported" }).result.archive,
    {
      imported: 1,
      archived: 0,
      relinked: 0,
    },
  );
});
test("a manual archived album overrides automatic matching in the Console", () => {
  const d = prepare({
    asOf: "2026-12-31",
    rows: [
      make("Grouped", 0, { archived: true, grouped: true, relinked: true }),
    ],
  });
  const archive = insights(d, { year: "all", view: "counts" }).result.archive;
  assert.equal(archive.grouped, 1);
  assert.equal(archive.relinked, 0);
  assert.ok(archive.groupedEvidence);
  assert.ok(!archive.originalEvidence);
});
test("Console choices include the whole song contributing across midnight, counted once", () => {
  const d = prepare({
    asOf: "2026-01-03",
    rows: [
      make("Midnight", 0, {
        at: "2026-01-01T22:59:00Z",
        seconds: 720,
        archived: true,
      }),
    ],
  });
  const f = { tab: "Listening Console", from: "2026-01-02", timeline: "time" };
  const q = query(d, f);
  assert.equal(q.count, 0);
  assert.equal(q.archive.archived, 0);
  assert.equal(q.plays[0].archived, true);
  assert.equal(q.total, 1);
  assert.equal(q.seconds, 660);
  assert.deepEqual(q.choices.artist, [{ value: "Midnight", count: 1 }]);
  assert.deepEqual(q.choices.genre, [{ value: "Indie", count: 1 }]);
  const [row] = query(d, { ...f, trackId: q.plays[0].trackId }).plays;
  assert.equal(row.contribution, 660);
  assert.equal(row.seconds, 720);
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
    "Estimated gap",
  );
});
test("estimated gaps begin at the furthest end and never bridge missing duration", () => {
  const detail = (rows) =>
    query(
      prepare({
        coverage: [],
        rows: rows.map((r) => ({ ...r, interval: false })),
      }),
    ).stories;
  const consecutive = [
    make("A", 0, { seconds: 1800 }),
    make("B", 30, { seconds: 600 }),
  ];
  assert.equal(detail(consecutive).continuous.value, 2400);
  assert.equal(detail(consecutive).quiet, null);
  const overlapping = [...consecutive, make("C", 32), make("D", 42)];
  assert.equal(detail(overlapping).quiet.value, 120);
  assert.equal(
    detail([
      ...consecutive,
      make("unknown", 40, { seconds: null }),
      make("D", 140),
    ]).quiet,
    null,
  );
});
test("console menus retain alternatives, story totals remain explicitly separate and missing artists cannot win", () => {
  const d = prepare({
    ...data,
    rows: rows.map((r, i) => (i < 3 ? { ...r, artist: "Unknown artist" } : r)),
  });
  const q = query(d, { artist: "A", tab: "Listening Console" });
  assert.equal(q.choices.artist.length, 3);
  assert.equal(q.ranked.artist.length, 1);
  assert.equal(query(d).topArtist.label, "A");
  const proof = query(d, { evidence: "quiet", order: "asc" });
  assert.equal(proof.count, 5);
  assert.equal(proof.total, 2);
  assert.equal(proof.detailFrom, rows[3].at);
  assert.equal(proof.detailTo, rows[4].at);
  assert.deepEqual(
    proof.plays.map((p) => p.id),
    ["id3", "id7"],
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
