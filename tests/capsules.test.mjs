import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection } from "../server/core.mjs";
import { capsules } from "../server/capsules.mjs";

function event(id, day, extra = {}) {
  return {
    id: String(id),
    at: day.includes("T") ? day : day + "T11:00:00Z",
    profile: "A",
    track: "Lost",
    trackId: "L",
    artist: "Mira",
    album: "Glass",
    genre: "Jazz",
    seconds: 120,
    ...extra,
  };
}
function run(events, asOf, filters = {}, options = {}) {
  const data = prepare({ rows: events, asOf });
  const proof = new Map();
  const result = capsules(
    {
      ...selection(data, { year: asOf.slice(0, 4), ...filters }),
      asOf,
      evidence: (label, rows) => {
        proof.set(
          label,
          rows.map((r) => r.id),
        );
        return label;
      },
    },
    options,
  );
  return { ...result, ids: (handle) => proof.get(handle) };
}

test("a partial Sunday recap compares matching dates across year boundaries and uses unfiltered history for discoveries", () => {
  const events = [
    event(1, "2025-03-01"),
    event(2, "2025-12-25"),
    event(3, "2025-12-26"),
    event(4, "2025-12-31T23:15:00Z", { artist: "New", seconds: 300 }),
    event(5, "2026-01-02", { artist: "New" }),
    event(6, "2026-01-03"),
    event(7, "2026-01-04"),
    event(8, "2026-01-04", { profile: "B" }),
  ];
  const r = run(events, "2026-01-03", { profile: "A" });
  const w = r.week;
  assert.equal(w.end, "2026-01-04");
  assert.ok(w.partial && w.inProgress);
  assert.deepEqual(
    w.current.days.map((d) => d.day),
    ["2026-01-01", "2026-01-02"],
  );
  assert.deepEqual(
    w.prior.days.map((d) => d.day),
    ["2025-12-25", "2025-12-26"],
  );
  assert.deepEqual([w.deltaPlays, w.deltaSeconds], [0, 180]);
  assert.deepEqual(r.ids(w.current.evidence), ["4", "5"]);
  assert.equal(w.discovery.artist, "New");
  assert.equal(w.discovery.artists, 1);
  assert.deepEqual(r.ids(w.discovery.firstEvidence), ["4"]);
  assert.equal(w.next, null);
  assert.equal(w.previous, null);
});

test("a complete week over spring DST includes only local starts, with comeback and null time handling", () => {
  const events = [
    event(1, "2025-09-11"),
    event(2, "2025-10-12"),
    event(3, "2026-03-22T23:10:00Z"),
    event(4, "2026-03-29T21:59:59Z", { seconds: null }),
    event(5, "2026-03-29T22:00:00Z"),
  ];
  const r = run(events, "2026-04-04", {}, { sunday: "2026-03-26" });
  const w = r.week;
  assert.deepEqual(
    [w.previous, w.end, w.next],
    ["2026-03-22", "2026-03-29", "2026-04-05"],
  );
  assert.equal(w.partial, false);
  assert.equal(w.current.days.length, 7);
  assert.deepEqual(r.ids(w.current.evidence), ["3", "4"]);
  assert.deepEqual(
    [w.current.known, w.deltaSeconds, w.deltaPlays],
    [1, null, 2],
  );
  assert.equal(w.returning.track, "Lost");
  assert.deepEqual(r.ids(w.returning.evidence), ["2", "3", "4"]);
  assert.equal(w.discovery, null);
});

test("a profile with a late first play discloses coverage and suppresses unsupported change", () => {
  const r = run(
    [event(1, "2025-04-01"), event(2, "2026-05-04", { profile: "B" })],
    "2026-05-11",
    {},
    { sunday: "2026-05-10" },
  );
  assert.deepEqual(r.week.prior.late, ["B"]);
  assert.equal(r.week.deltaPlays, null);
  assert.equal(r.week.deltaSeconds, null);
  const none = run([], "2026-05-11");
  assert.equal(none.week.current.available, false);
  assert.equal(none.week.partial, true);
  assert.equal(none.anniversary.dates.length, 0);
  assert.equal(none.anniversary.suggested, null);
  assert.equal(run([], "2026-05-11", { year: "2027" }).week, null);
});

test("On this day handles leap years without rounding to March and includes chronological, filtered evidence", () => {
  const events = [
    event(1, "2020-02-28T23:10:00Z"),
    event(2, "2020-02-29"),
    event(3, "2020-02-29", { profile: "B" }),
    event(4, "2021-03-01"),
    event(5, "2023-02-28"),
    event(6, "2024-02-29"),
    event(7, "2020-02-29", { genre: "Pop" }),
  ];
  const r = run(events, "2024-02-29", { profile: "A", genre: "Jazz" });
  const a = r.anniversary;
  assert.equal(a.nonLeap, 3);
  assert.deepEqual(
    a.dates.map((d) => d.day),
    ["2020-02-29"],
  );
  const day = a.dates[0];
  assert.deepEqual(r.ids(day.evidence), ["1", "2"]);
  assert.equal(day.track.count, 2);
  assert.equal(day.album.title, "Glass");
  assert.deepEqual(r.ids(day.album.evidence), ["1", "2"]);
  assert.deepEqual(r.ids(day.track.evidence), ["1", "2"]);
});

test("valid alternative dates with earlier history are offered and future anchors are capped", () => {
  const events = [event(1, "2025-06-14"), event(2, "2026-06-14")];
  const r = run(events, "2026-06-18", {}, { anniversary: "2028-03-09" });
  assert.equal(r.anniversary.anchor, "2026-06-18");
  assert.equal(r.anniversary.suggested, "2026-06-14");
  const target = run(
    events,
    "2026-06-18",
    {},
    { anniversary: r.anniversary.suggested },
  );
  assert.equal(target.anniversary.dates[0].plays, 1);
  assert.equal(target.anniversary.dates[0].day, "2025-06-14");
});

test("an unfinished day never competes against a full day, and artist placeholders cannot be discoveries", () => {
  const rows = [
    event(1, "2025-12-01"),
    event(2, "2025-12-29"),
    event(3, "2026-01-05", { artist: "Unknown artist" }),
    event(4, "2026-01-06", { artist: "Unknown" }),
  ];
  const monday = run(rows, "2026-01-05").week;
  assert.equal(monday.onlyToday, true);
  assert.equal(monday.current.plays, 1);
  assert.equal(monday.deltaPlays, null);
  assert.equal(monday.deltaSeconds, null);
  assert.equal(monday.discovery, null);
  const wed = run(rows, "2026-01-07").week;
  assert.equal(wed.current.to, "2026-01-06");
  assert.equal(wed.prior.to, "2025-12-30");
  assert.equal(wed.discovery, null);
});

test("a track crossing into a new recap week brings minutes but not a second start", () => {
  const rows = [
    event(1, "2026-03-01"),
    event(2, "2026-03-29T21:59:00Z", { seconds: 720 }),
  ];
  const w = run(rows, "2026-04-06", {}, { sunday: "2026-04-05" }).week;
  assert.equal(w.current.seconds, 660);
  assert.equal(w.current.plays, 0);
  assert.equal(w.current.continued, 1);
  assert.equal(w.prior.seconds, 60);
  assert.equal(w.prior.plays, 1);
  assert.equal(w.deltaSeconds, 600);
  assert.equal(w.deltaPlays, -1);
});
