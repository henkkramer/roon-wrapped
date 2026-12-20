import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import {
  collectorSettings,
  scheduleReads,
  readAlarm,
} from "../collector/schedule.mjs";
import { observations } from "../collector/observe.mjs";

const minute = 60_000;
const day = Date.parse("2026-01-03T11:00Z");
const night = Date.parse("2026-01-04T02:00Z");
const view = (overrides = {}) => ({
  opened: day,
  expires: day + 35_000,
  artwork: [],
  manual: 0,
  ...overrides,
});

test("one deadline wakes a silent collector for each maintenance window, including DST", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: day });
  const calls = [];
  const reads = scheduleReads(collectorSettings({}), {
    history: async ({ full }) => calls.push(full ? "full" : "history"),
    recover: async () => calls.push("genres"),
    recoverArtwork: async () => calls.push("covers"),
  });
  const alarm = readAlarm(reads, assert.fail);
  await reads.observe(false);
  await alarm.run();
  assert.equal(reads.wakeAt(), night);
  t.mock.timers.tick(night - day - 1);
  assert.deepEqual(calls, []);
  for (const ms of [1, 0, 0]) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  assert.deepEqual(calls, ["full", "genres", "covers"]);
  assert.equal(reads.wakeAt(), night + 60 * minute);
  t.mock.timers.tick(60 * minute);
  await setImmediate();
  assert.equal(reads.wakeAt(), night + 24 * 60 * minute);
  for (const [before, after] of [
    ["2026-03-28T22:00Z", "2026-03-29T01:00Z"],
    ["2026-10-24T22:00Z", "2026-10-25T02:00Z"],
  ]) {
    t.mock.timers.setTime(Date.parse(before));
    assert.equal(reads.wakeAt(), Date.parse(after));
  }
});

test("an hour of idle health samples never wakes a worker or rewrites evidence", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: day });
  let saves = 0;
  const reads = scheduleReads(
    collectorSettings({ NIGHTLY_DURATION_MINUTES: "0" }),
    {
      history: assert.fail,
      save: async () => saves++,
    },
  );
  const alarm = readAlarm(reads, assert.fail);
  const seen = observations([], assert.fail, assert.fail);
  await reads.observe(false);
  await alarm.run();
  for (let i = 0; i < 360; i++) {
    t.mock.timers.tick(10_000);
    reads.observe(false);
    await seen.sample(new Map(), true);
    await reads.heartbeat();
  }
  assert.equal(reads.wakeAt(), Infinity);
  assert.equal(saves, 181); // Initial state and 180 local liveness updates.
});

test("lease expiry cancels work, and a quiet deadline survives a disconnect", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: day });
  const calls = [];
  let release;
  const pending = new Promise((ok) => (release = ok));
  const reads = scheduleReads(collectorSettings({}), {
    history: async ({ shouldYield }) => {
      calls.push("start");
      await pending;
      assert.equal(shouldYield(), true);
      throw Object.assign(Error(), { code: "SYNC_PAUSED" });
    },
    recover: async ({ manualId }) => calls.push(manualId),
  });
  const alarm = readAlarm(reads, assert.fail);
  await reads.observe(false);
  reads.setViews({ tab: view() });
  const begin = alarm.run();
  await setImmediate();
  assert.equal(reads.wakeAt(), day + 35_000);
  t.mock.timers.tick(35_000);
  await setImmediate();
  // A late renewal cannot undo cancellation of this task.
  reads.setViews({ tab: view({ expires: day + 36_000 }) });
  release();
  await begin;
  await reads.observe(true);
  reads.setManualScan("requested");
  await alarm.run();
  t.mock.timers.tick(minute);
  await reads.observe(false);
  alarm.arm();
  const resume = Date.now() + 2 * minute;
  assert.equal(reads.wakeAt(), resume);
  await reads.disconnect();
  alarm.arm();
  assert.equal(reads.wakeAt(), Infinity);
  t.mock.timers.tick(minute);
  await reads.observe(false);
  await alarm.run();
  assert.equal(reads.wakeAt(), resume);
  t.mock.timers.tick(minute - 1);
  assert.deepEqual(calls, ["start"]);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.deepEqual(calls, ["start", "requested"]);
  assert.equal(reads.wakeAt(), night);
});

test("unchanged album views share work across tabs, renewals and rate limits", async () => {
  let ms = day;
  const calls = [];
  const reads = scheduleReads(collectorSettings({}), {
    now: () => ms,
    history: async () => calls.push("history"),
    metadata: async () => calls.push("metadata"),
    artwork: async () => calls.push("art"),
  });
  await reads.observe(false);
  const tab = view({ need: "albums", artwork: ["one"] });
  reads.setViews({ tab });
  for (let i = 0; i < 3; i++) await reads.tick();
  assert.deepEqual(calls, ["history", "metadata", "art"]);
  for (let i = 0; i < 180; i++) {
    ms += 20_000;
    const expires = ms + 35_000;
    reads.setViews({
      tab: { ...tab, expires },
      phone: { ...tab, opened: day + 20_000, expires },
    });
    await reads.tick();
    assert.equal(reads.wakeAt(), expires);
  }
  assert.deepEqual(calls, ["history", "metadata", "art"]);
  reads.setViews({
    tab: view({
      expires: ms + 35_000,
      manual: ms,
      need: "albums",
      artwork: ["two"],
    }),
  });
  for (let i = 0; i < 3; i++) await reads.tick();
  assert.deepEqual(calls, [
    "history",
    "metadata",
    "art",
    "history",
    "metadata",
    "art",
  ]);
});

test("retry and rate-limit deadlines do not need a dashboard heartbeat", async () => {
  let ms = day;
  const calls = [];
  const reads = scheduleReads(collectorSettings({}), {
    now: () => ms,
    initial: { historyAfter: day + 2 * minute, artAfter: day + 3 * minute },
    recover: async () => {
      if (calls.push("attempt") === 1) throw Error("offline");
    },
    history: async () => calls.push("history"),
    artwork: async () => calls.push("art"),
  });
  await reads.observe(false);
  reads.setManualScan("queued");
  reads.setViews({ tab: view({ expires: day + 4 * minute, artwork: ["a"] }) });
  await assert.rejects(reads.tick(), /offline/);
  for (let i = 1; i <= 3; i++) {
    ms += minute;
    assert.equal(reads.wakeAt(), ms);
    await reads.tick();
    assert.equal(reads.wakeAt(), ms + minute);
  }
  assert.deepEqual(calls, ["attempt", "attempt", "history", "art"]);
});

test("seeks coalesce, but replay, song change, stop and disconnect preserve exact evidence", async () => {
  const segments = [],
    spans = [];
  const seen = observations(
    [],
    (batch) => segments.push(...batch),
    (all) => spans.push(structuredClone(all)),
  );
  const zone = {
    state: "playing",
    now_playing: { one_line: { line1: "First" }, seek_position: 0 },
  };
  const zones = new Map([["z", zone]]);
  const sample = (sec, checkpoint = false) =>
    seen.sample(zones, checkpoint, day + sec * 1000);
  await sample(0);
  for (let i = 1; i < 10; i++) {
    zone.now_playing.seek_position = i;
    await sample(i);
  }
  assert.deepEqual(segments, []);
  await sample(10, true);
  assert.deepEqual(
    segments.map((p) => p.seconds),
    [10],
  );
  zone.now_playing.seek_position = 0;
  await sample(11);
  zone.now_playing.one_line.line1 = "Second";
  await sample(20);
  zone.state = "paused";
  await sample(22);
  assert.deepEqual(
    segments.map((p) => p.seconds),
    [10, 11, 9, 2],
  );
  assert.equal(segments[0].id, segments[1].id);
  assert.notEqual(segments[1].id, segments[2].id);
  assert.equal(segments[3].track, "Second");
  await sample(32, true);
  await sample(42, true);
  assert.equal(spans.length, 3);
  await seen.reset();
  await sample(45);
  zone.state = "playing";
  await sample(47);
  await sample(52);
  await seen.reset();
  assert.equal(segments.at(-1).seconds, 5);
  assert.deepEqual(spans.at(-1), [
    { start: day, end: day + 42_000, profile: null },
    { start: day + 45_000, end: day + 52_000, profile: null },
  ]);
});

test("failed checkpoint retries final evidence without spanning a stale subscription", async () => {
  let first = true;
  const segments = [],
    spans = [];
  const seen = observations(
    [],
    (batch) => {
      if (first) {
        first = false;
        throw Error("busy");
      }
      segments.push(...batch);
    },
    (all) => spans.push(structuredClone(all)),
  );
  const zones = new Map([
    ["z", { state: "playing", now_playing: { one_line: { line1: "song" } } }],
  ]);
  await seen.sample(zones, true, day);
  await assert.rejects(seen.sample(zones, true, day + 10_000), /busy/);
  await seen.sample(zones, true, day + 35_000);
  await seen.sample(new Map(), false, day + 39_000);
  assert.deepEqual(
    segments.map((p) => p.seconds),
    [10, 4],
  );
  assert.deepEqual(spans.at(-1), [
    { start: day, end: day + 10_000, profile: null },
    { start: day + 35_000, end: day + 39_000, profile: null },
  ]);
});

test("lease notifications extend only known open views and never restart reads", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: day });
  let calls = 0;
  const reads = scheduleReads(collectorSettings({}), {
    history: async () => ++calls,
  });
  const alarm = readAlarm(reads, assert.fail);
  const snapshot = () => ({
    tab: view({ seq: 1 }),
    closed: view({ closed: true, seq: 2, expires: day + 32_000 }),
    expired: view({ expires: day }),
  });
  await reads.observe(false);
  reads.setViews(snapshot());
  await alarm.run();
  assert.equal(calls, 1);
  assert.equal(reads.wakeAt(), day + 35_000);
  t.mock.timers.tick(20_000);
  reads.renewViews({
    ids: ["tab", "closed", "expired", "unknown"],
    expires: day + 55_000,
  });
  alarm.arm();
  assert.equal(reads.wakeAt(), day + 55_000);
  // A stale snapshot and a delayed renewal cannot shorten the lease.
  reads.setViews(snapshot());
  reads.renewViews({ ids: ["tab"], expires: day + 40_000 });
  alarm.arm();
  t.mock.timers.tick(20_000);
  assert.equal(reads.wakeAt(), day + 55_000);
  reads.setViews({ tab: view({ closed: true, seq: 2 }) });
  reads.renewViews({ ids: ["tab"], expires: day + 75_000 });
  alarm.arm();
  assert.equal(reads.wakeAt(), night);
  assert.equal(calls, 1);
});

test("failed cover batches retain demand but respect the same rate limit", async () => {
  let ms = day,
    calls = 0;
  const reads = scheduleReads(collectorSettings({}), {
    now: () => ms,
    initial: { lastSyncedAt: day },
    artwork: async () => {
      if (++calls === 1) throw Error("offline");
    },
  });
  await reads.observe(false);
  reads.setViews({
    tab: view({ expires: day + 60 * minute, artwork: ["one"] }),
  });
  await assert.rejects(reads.tick(), /offline/);
  assert.equal(reads.wakeAt(), day + 15 * minute);
  await reads.tick();
  assert.equal(calls, 1);
  ms += 15 * minute;
  await reads.tick();
  assert.equal(calls, 2);
  assert.equal(reads.wakeAt(), day + 60 * minute);
});
