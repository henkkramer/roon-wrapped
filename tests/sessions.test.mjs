import test from "node:test";
import assert from "node:assert/strict";
import { prepare, selection } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";
import {
  buildSessions,
  firsts,
  recapOpener,
  recapMilestone,
} from "../server/sessions.mjs";

const origin = Date.parse("2026-01-05T13:00:00Z");
function play(id, offset, seconds = 600, extra = {}) {
  const ms =
    typeof offset === "string" ? Date.parse(offset) : origin + offset * 1000;
  return {
    id,
    track: id,
    trackId: id,
    artist: "Artist",
    album: "Album",
    profile: "Pat",
    genre: "Jazz",
    at: new Date(ms).toISOString(),
    seconds,
    ...extra,
  };
}

function fixture(rows, filters = {}, asOf = "2026-03-15") {
  const evidence = new Map();
  const data = prepare({ rows, asOf });
  const ctx = {
    all: data.rows,
    sessions: buildSessions(data.rows),
    ...selection(data, filters),
    evidence(label, plays) {
      assert.ok(label);
      assert.ok(plays.length);
      const key = "test-" + evidence.size;
      evidence.set(key, plays);
      return key;
    },
  };
  return { ctx, ids: (key) => evidence.get(key).map((r) => r.id) };
}

test("Loom ends become starts before session, calendar and opener selection, without moving other sources", () => {
  const loom = { source: "Loom" };
  const rows = [
    play("intro", "2026-01-05T23:01:00Z", 120, loom),
    play("long", "2026-01-05T23:41:15Z", 2400, loom),
    play("last", "2026-01-06T00:01:15Z", 1200, loom),
    play("next", "2026-01-06T00:05:16Z", 180, loom),
    play("unknown", "2026-01-06T00:06:00Z", null, loom),
    play("other", "2026-01-06T00:07:00Z", 300, { source: "Roon History" }),
  ];
  const { ctx } = fixture(rows, { to: "2026-01-05" });
  const s = ctx.sessions[0];
  assert.equal(s.seconds, 3720);
  assert.equal(s.rows.length, 3);
  assert.equal(s.rows[0].at, "2026-01-05T22:59:00.000Z");
  assert.equal(s.end, Date.parse(rows[2].at));
  assert.equal(firsts(ctx, { sessionMinutes: 60 }).openers.total, 1);
  assert.equal(firsts(ctx, { sessionMinutes: 63 }).openers.total, 0);
  assert.equal(rows[0].at, "2026-01-05T23:01:00.000Z");
  assert.equal(ctx.all[4].at, rows[4].at);
  assert.equal(ctx.all[5].at, rows[5].at);
  assert.deepEqual(
    prepare({ rows: ctx.all, asOf: "2026-03-15" }).rows,
    ctx.all,
  );
});
test("sessions partition simultaneous profiles and rooms, merge overlaps and omit transition time", () => {
  const { ctx } = fixture([
    play("b", 0, 300, { profileId: "1", zone: "left" }),
    play("a", 0, 1200, { profileId: "1", zone: "left" }),
    play("c", 0, 1200, { profileId: "2", zone: "left" }),
    play("d", 0, 1200, { profileId: "1", zone: "right" }),
    play("e", 600, 300, { profileId: "1", zone: "left" }),
    play("f", 1260, 600, { profileId: "1", zone: "left" }),
    play("g", 1921, 600, { profileId: "1", zone: "left" }),
  ]);
  assert.deepEqual(
    ctx.sessions.map((s) => s.rows.map((r) => r.id)),
    [["a", "b", "e", "f"], ["c"], ["d"], ["g"]],
  );
  const first = ctx.sessions[0];
  assert.ok(first.tied);
  assert.equal(first.seconds, 1800);
  assert.equal(first.end - first.start, 1860000);
  assert.equal(firsts(ctx).openers.total, 0);
  assert.equal(firsts(ctx).openers.ambiguous, 1);
  assert.equal(recapOpener(ctx), null);
});

test("unknown durations prevent inferred continuity, all events still count toward play milestones", () => {
  const { ctx, ids } = fixture([
    play("a", 0),
    play("b", 600, null),
    play("c", 620),
    play("d", 1220),
  ]);
  const result = firsts(ctx);
  assert.deepEqual(
    ctx.sessions.map((s) => s.rows.length),
    [1, 1, 2],
  );
  assert.equal(result.openers.total, 0);
  assert.equal(result.openers.evidence, null);
  assert.equal(recapOpener(ctx), null);
  assert.equal(result.plays, 4);
  assert.equal(result.known, 3);
  assert.equal(result.seconds, 1800);
  const minutes = firsts(ctx, { sessionMinutes: "20", sessionTracks: "2" });
  assert.deepEqual(ids(minutes.openers.evidence), ["c"]);
});

test("primary genre and date filters cannot promote a later song or cut a session into two", () => {
  const rows = [
    play("start", "2026-01-31T22:52:00Z", 600, { artist: "X" }),
    play("next", "2026-01-31T23:02:00Z", 600, { genre: "Pop", artist: "Y" }),
    play("last", "2026-01-31T23:12:00Z", 600, { genre: "Pop", artist: "Y" }),
  ];
  const january = { year: "2026", month: "1", primaryGenre: "Jazz" };
  const { ctx, ids } = fixture(rows, january);
  const result = firsts(ctx);
  assert.equal(result.plays, 1);
  assert.equal(result.filtered, true);
  assert.equal(result.openers.total, 1);
  const winner = result.openers.ranking[0];
  assert.equal(winner.trackId, "start");
  assert.deepEqual(ids(winner.evidence), ["start"]);
  const session = winner.sessions[0];
  assert.deepEqual(ids(session.evidence), ["start", "next", "last"]);
  assert.deepEqual(ids(session.openerEvidence), ["start"]);
  assert.equal(session.end, "2026-01-31T23:22:00.000Z");
  for (const filters of [
    { ...january, month: "2", primaryGenre: "Pop" },
    { artist: "Y" },
    { hour: "0" },
    { atlasDay: "2026-02-01" },
  ]) {
    const later = fixture(rows, filters);
    const entry = firsts(later.ctx, { sessionTracks: 2, sessionMinutes: 20 });
    assert.equal(entry.openers.total, 0);
    assert.deepEqual(
      later.ids(entry.months.find((m) => m.month === "2026-02").first.evidence),
      ["next"],
    );
  }
});

test("as-of cutoff excludes later events even if they could complete an earlier session", () => {
  const rows = [
    play("a", "2026-03-15T22:43:00Z"),
    play("b", "2026-03-15T22:53:00Z"),
    play("c", "2026-03-15T23:03:00Z"),
  ];
  const filter = { atlasDay: "2026-03-15" };
  const atCutoff = firsts(fixture(rows, filter, "2026-03-15").ctx);
  assert.equal(atCutoff.plays, 2);
  assert.equal(atCutoff.openers.total, 0);
  const later = firsts(fixture(rows, filter, "2026-03-16").ctx);
  assert.equal(later.plays, 2);
  assert.equal(later.openers.total, 1);
});

test("Daylight-saving clock changes do not alter measured coverage or reorder session evidence", () => {
  for (const date of ["2026-03-29", "2026-10-25"]) {
    const data = prepare({
      asOf: date,
      rows: [
        play("last", date + "T01:12:00Z", 600, { artist: "Other" }),
        play("middle", date + "T01:02:00Z", 600, { artist: "Other" }),
        play("opener", date + "T00:52:00Z"),
      ],
    });
    const params = { view: "firsts", atlasDay: date, artist: "Artist" };
    const { result } = insights(data, params);
    const [session] = result.openers.ranking[0].sessions;
    assert.equal(session.seconds, 1800);
    const inspect = (key) => insights(data, { ...params, inspect: key }).proof;
    assert.match(
      inspect(result.months[0].first.evidence).label,
      /First matching play/,
    );
    assert.deepEqual(
      inspect(session.openerEvidence).rows.map((r) => r.id),
      ["opener"],
    );
    assert.deepEqual(
      inspect(session.evidence).rows.map((r) => r.id),
      ["opener", "middle", "last"],
    );
  }
});

test("opening votes count once per qualifying session, with exact evidence and shares", () => {
  function group(prefix, offset, trackId, profile) {
    return [0, 1, 2].map((n) =>
      play(prefix + n, offset + n * 600, 600, {
        trackId,
        track: "Same title on two different recordings",
        profile,
      }),
    );
  }
  const rows = [
    ...group("a", 0, "A", "Pat"),
    ...group("b", 5000, "B", "Pat"),
    ...group("c", 0, "A", "Sam"),
  ];
  const { ctx, ids } = fixture(rows);
  const { openers } = firsts(ctx);
  assert.equal(openers.total, 3);
  assert.equal(openers.distinct, 2);
  assert.equal(openers.wins, 2);
  assert.equal(openers.ties, 1);
  assert.equal(openers.ranking[0].share, 2 / 3);
  assert.deepEqual(ids(openers.evidence), ["a0", "c0", "b0"]);
  assert.deepEqual(ids(openers.ranking[0].evidence), ["a0", "c0"]);
  const recap = recapOpener(ctx);
  assert.equal(recap.count, 2);
  assert.equal(recap.qualified, 3);
  assert.deepEqual(ids(recap.evidence), ["a0", "c0"]);
  const { ctx: pat } = fixture(rows, { profile: "Pat" });
  assert.equal(firsts(pat).openers.ties, 2);
  assert.ok(recapOpener(pat).tied);
  assert.deepEqual(
    firsts(pat).openers.ranking.map((r) => r.trackId),
    ["A", "B"],
  );
});

test("adjusting session options recomputes gaps on complete history without changing cached sessions", () => {
  const { ctx } = fixture([play("a", 0), play("b", 661), play("c", 1261)]);
  assert.equal(firsts(ctx).openers.total, 0);
  const longer = firsts(ctx, {
    sessionGap: "61",
    sessionMinutes: 30,
    sessionTracks: 3,
  });
  assert.equal(longer.openers.total, 1);
  assert.equal(longer.openers.ranking[0].sessions[0].seconds, 1800);
  for (const settings of [
    { sessionMinutes: 31 },
    { sessionTracks: 4 },
    { sessionGap: 0 },
  ]) {
    assert.equal(firsts(ctx, { sessionGap: 61, ...settings }).openers.total, 0);
  }
  const invalid = firsts(ctx, {
    sessionGap: -1,
    sessionMinutes: "5e0",
    sessionTracks: "0",
  });
  assert.deepEqual(
    [invalid.openers.gap, invalid.openers.minutes, invalid.openers.tracks],
    [60, 30, 3],
  );
  assert.equal(ctx.sessions.length, 2);
});

test("monthly firsts use local dates, retain empty and partial months and flag same-time ties", () => {
  const rows = [
    play("q", "2025-12-31T22:57:00Z", 100),
    play("b", "2025-12-31T23:03:00Z", 200, { profile: "Sam" }),
    play("a", "2025-12-31T23:03:00Z", 200, { image: "a.png" }),
    play("c", "2026-03-01T22:00:00Z", 240, { profile: "Sam" }),
  ];
  const { ctx, ids } = fixture(rows, { year: "2026" });
  const result = firsts(ctx);
  assert.deepEqual(
    result.months.map((m) => [
      m.month,
      m.available,
      m.partial,
      m.first?.trackId,
    ]),
    [
      ["2026-01", true, false, "a"],
      ["2026-02", true, false, undefined],
      ["2026-03", true, true, "c"],
    ],
  );
  const first = result.months[0].first;
  assert.equal(first.image, "a.png");
  assert.equal(first.tied, true);
  assert.equal(first.profile, "Pat");
  assert.deepEqual(ids(first.evidence), ["a"]);
  assert.equal(result.milestones[0].song.tied, true);
  const sam = firsts(
    fixture(rows, { profile: "Sam", year: "2026" }).ctx,
  ).months;
  assert.equal(sam[0].first.trackId, "b");
  assert.equal(sam[0].first.tied, false);
  const day = firsts(
    fixture(rows, { year: "2026", atlasDay: "2026-03-01" }).ctx,
  );
  assert.equal(day.months.length, 1);
  assert.equal(day.months[0].partial, true);
  assert.equal(day.months[0].first.trackId, "c");
  const unavailable = firsts(fixture([rows.at(-1)], { year: "2026" }).ctx);
  assert.equal(unavailable.months[0].available, false);
  assert.equal(unavailable.months[0].first, null);
});

test("milestones identify the actual crossing rows, lower and upper totals and pending progress", () => {
  const rows = Array.from({ length: 10002 }, (_, i) =>
    play(String(i + 1), i * 400, 360),
  );
  rows[0].seconds = null;
  rows[10000].seconds = 400;
  const { ctx, ids } = fixture(rows);
  const result = firsts(ctx);
  const at = (unit, target) =>
    result.milestones.find((m) => m.unit === unit && m.target === target);
  const tenK = at("plays", 10000);
  assert.deepEqual([tenK.before, tenK.after], [9999, 10000]);
  assert.deepEqual(ids(tenK.song.evidence), ["10000"]);
  const thousandHours = at("seconds", 3600000);
  assert.deepEqual(
    [thousandHours.before, thousandHours.after],
    [3599640, 3600040],
  );
  assert.deepEqual(ids(thousandHours.song.evidence), ["10001"]);
  assert.equal(at("plays", 20000).song, null);
  assert.equal(at("plays", 20000).after, 10002);
  assert.equal(at("seconds", 7200000).after, 3600400);
  const recap = recapMilestone(ctx);
  assert.equal(recap.count, 10000);
  assert.deepEqual(ids(recap.evidence), ["10000"]);
  const { ctx: empty } = fixture([], { year: "2026" });
  assert.equal(recapMilestone(empty), null);
  assert.equal(
    firsts(empty).milestones.every((m) => !m.song),
    true,
  );
  assert.equal(
    firsts(empty).months.every((m) => !m.available),
    true,
  );
});
