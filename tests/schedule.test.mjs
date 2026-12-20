import test from "node:test";
import assert from "node:assert/strict";
import {
  collectorSettings,
  maintenanceDate,
  scheduleReads,
} from "../collector/schedule.mjs";
import { managedHistory } from "../collector/managed.mjs";
import { importSource } from "../collector/import.mjs";

const minute = 60_000;

test("the initial reader imports its own profile once and the delay holds no connections", async () => {
  const profiles = ["a", "b", "c"].map((id) => ({ id, name: "Family " + id }));
  const events = [];
  let active = false;
  const open = async (id, fn) => {
    assert.equal(active, false);
    active = true;
    events.push(id);
    try {
      return await fn({ core: "room", profileId: id ?? "b", profiles });
    } finally {
      active = false;
    }
  };
  const pause = async (ms) => {
    assert.equal(active, false);
    events.push(ms);
  };
  const sync = async (s, expected) => {
    assert.deepEqual(expected, { core: "room", profileId: s.profileId });
    if (s.profileId === "a") throw Error("offline");
    return "synced " + s.profileId;
  };
  const status = await managedHistory("room", { open, pause, sync });
  assert.equal(
    status,
    "Family a history pending: offline · synced b · synced c",
  );
  assert.deepEqual(events, [null, 15000, "a", 15000, "c"]);
});

test("the reused discovery connection cannot write a different core or profile", async () => {
  const source = {
    core: "room",
    profileId: "1",
    profiles: [{ id: "1", name: "Listener" }],
  };
  await assert.rejects(
    managedHistory("elsewhere", { open: (_, consume) => consume(source) }),
    /different Roon Servers/,
  );
  await assert.rejects(
    importSource(source, { core: "room", profileId: "2" }),
    /different reader scope/,
  );
  await assert.rejects(
    importSource(source, { core: "other", profileId: "1" }),
    /different reader scope/,
  );
});
const defaults = collectorSettings({});

const day = Date.parse("2026-01-03T11:00:00Z");
const night = Date.parse("2026-01-04T02:00:00Z");
function fixture({ time = day, settings = defaults, ...tasks } = {}) {
  const calls = [],
    states = [];
  const s = scheduleReads(settings, {
    history: async ({ full }) => {
      calls.push(full ? "full" : "history");
      return true;
    },
    metadata: async ({ limit, albums, artwork }) =>
      calls.push({ limit, albums, artwork }),
    artwork: async ({ artwork }) => calls.push(artwork),
    save: async (status) => {
      states.push(status);
    },
    ...tasks,
    now: () => time,
  });
  return {
    ...s,
    calls,
    get status() {
      return states.at(-1);
    },
    open(options = {}) {
      s.setViews({
        tab: {
          opened: time,
          manual: 0,
          artwork: [],
          expires: time + 3600000,
          ...options,
        },
      });
    },
    advance(ms) {
      time += ms;
    },
  };
}
test("collector defaults are bounded and invalid values cannot create tight polling", () => {
  assert.deepEqual(defaults, {
    historyMs: 30 * minute,
    metadataMs: 15 * minute,
    limit: 4,
    nightStart: 180,
    nightMinutes: 60,
  });
  for (const env of [
    { NIGHTLY_START: "4:00" },
    { NIGHTLY_START: "24:00" },
    { NIGHTLY_START: "23:61" },
    { NIGHTLY_DURATION_MINUTES: "2" },
    { HISTORY_INTERVAL_MINUTES: "0" },
    { HISTORY_INTERVAL_MINUTES: "oops" },
    { METADATA_INTERVAL_MINUTES: "1" },
    { METADATA_INTERVAL_MINUTES: "-1" },
    { METADATA_INTERVAL_MINUTES: "1441" },
    { METADATA_BATCH_SIZE: "9" },
    { METADATA_BATCH_SIZE: "0" },
    { METADATA_BATCH_SIZE: "2.5" },
  ])
    assert.throws(() => collectorSettings(env));
});

test("idle, unauthorized, closed and expired dashboards perform no Roon reads", async () => {
  const f = fixture();
  f.open({ expires: day + 35000 });
  await f.tick();
  assert.equal(f.status.state, "offline");
  f.advance(35000);
  f.observe(false);
  await f.tick();
  f.open();
  f.setViews({});
  await f.tick();
  f.advance(9 * 60 * minute);
  await f.tick();
  assert.deepEqual(f.calls, []);
  assert.equal(f.status.state, "idle");
});
test("coalesce view opens, respect freshness and manual cooldown, never poll history on heartbeats", async () => {
  const f = fixture();
  f.observe(false);
  f.open();
  await Promise.all([f.tick(), f.tick(), f.tick()]);
  assert.equal(f.status.lastSyncedAt, day);
  f.advance(5000);
  f.open();
  await f.tick();
  f.open({ manual: day + 5000 });
  await f.tick();
  assert.equal(f.status.state, "waiting");
  assert.deepEqual(f.calls, ["history"]);
  f.advance(55000);
  await f.tick();
  f.advance(31 * minute);
  await f.tick();
  assert.deepEqual(f.calls, ["history", "history"]);
  f.open();
  await f.tick();
  assert.deepEqual(f.calls, ["history", "history", "history"]);
});
test("observed playback defers even manual sync for two quiet minutes, and new plays invalidate fresh cache on opening", async () => {
  const f = fixture({ initial: { lastSyncedAt: day - 5000 } });
  f.observe(true);
  f.open({ manual: day });
  await f.tick();
  assert.equal(f.status.state, "playing");
  f.advance(10 * minute);
  await f.tick();
  f.observe(false);
  f.advance(119999);
  await f.tick();
  assert.deepEqual(f.calls, []);
  f.advance(1);
  await f.tick();
  f.setViews({});
  f.advance(2000);
  f.observe(true);
  f.observe(false);
  f.advance(2 * minute);
  await f.tick();
  assert.deepEqual(f.calls, ["history"]);
  f.open();
  await f.tick();
  assert.deepEqual(f.calls, ["history", "history"]);
});
test("pause and disconnect publish immediately without starting a scan or extending the wait", async () => {
  const f = fixture();
  f.open({ manual: day });
  await f.observe(true);
  assert.equal(f.status.state, "playing");
  assert.equal(f.status.playing, true);
  f.advance(1500);
  await f.observe(false);
  assert.equal(f.status.state, "cooldown");
  assert.equal(f.status.playing, false);
  assert.equal(f.status.genreSchedule.playing, false);
  assert.equal(f.status.artSchedule.playing, false);
  const resume = day + 1500 + 2 * minute;
  assert.equal(f.status.quietAfter, resume);
  f.advance(10000);
  await f.observe(false);
  assert.equal(f.status.quietAfter, resume);
  await f.disconnect();
  assert.equal(f.status.state, "offline");
  assert.equal(f.status.quietAfter, null);
  await f.observe(false);
  assert.equal(f.status.quietAfter, resume);
  assert.deepEqual(f.calls, []);
});
test("a paused read cannot overlap, mark a successful sync, or start a retry while hidden", async () => {
  for (const reason of ["closed", "expired", "playing", "disconnect"]) {
    let start, finish;
    const began = new Promise((resolve) => (start = resolve));
    const stop = new Promise((resolve) => (finish = resolve));
    const f = fixture({
      history: async ({ shouldYield }) => {
        assert.equal(shouldYield(), false);
        start();
        await stop;
        assert.equal(shouldYield(), true);
        throw Object.assign(Error(), { code: "SYNC_PAUSED" });
      },
    });
    f.open({ expires: day + 35000 });
    f.observe(false);
    const running = f.tick();
    await began;
    assert.equal(f.status.state, "syncing");
    if (reason === "playing") f.observe(true);
    if (reason === "expired") f.advance(35000);
    if (reason === "disconnect") f.disconnect();
    if (reason === "closed") f.setViews({});
    await f.tick();
    finish();
    await running;
    assert.ok(!f.status.lastSyncedAt);
    assert.ok(!f.status.failed);
  }
});
test("partial failures retain previous successful sync time, no retries without a new request", async () => {
  let n = 0;
  const lastSyncedAt = day - 60 * minute;
  const f = fixture({
    initial: { lastSyncedAt },
    history: async () => ++n === 2,
  });
  f.open();
  f.observe(false);
  await f.tick();
  assert.equal(f.status.state, "error");
  assert.equal(f.status.lastSyncedAt, lastSyncedAt);
  f.advance(2 * minute);
  await f.tick();
  assert.equal(n, 1);
  f.open();
  await f.tick();
  assert.equal(f.status.lastSyncedAt, day + 2 * minute);
});
test("daytime views request artwork and tracklists but never genre lookups", async () => {
  for (const off of [false, true]) {
    const f = fixture({
      settings: off
        ? collectorSettings({ METADATA_INTERVAL_MINUTES: "0" })
        : defaults,
      recover: async () => assert.fail("daytime genre lookup"),
      recoverTracklists: async () => assert.fail("daytime tracklist scan"),
    });
    f.observe(false);
    f.open();
    await f.tick();
    f.advance(5000);
    f.open({ need: "genres", artwork: ["a", "b"] });
    await f.tick();
    await f.tick();
    await f.tick();
    f.open({ need: "albums", artwork: ["c"] });
    await f.tick();
    f.setViews({});
    f.advance(45 * minute);
    await f.tick();
    assert.deepEqual(
      f.calls,
      off
        ? ["history"]
        : ["history", ["a", "b"], { limit: 4, albums: true, artwork: ["c"] }],
    );
  }
});

test("03:00 recovery follows history even without a dashboard and runs once across restarts", async () => {
  const date = "2026-01-04";
  const f = fixture({
    time: night,
    initial: { genresAfter: night + minute * 10 },
    recover: async ({ date: window, artwork, manualId, shouldYield }) => {
      assert.equal(window, date);
      assert.equal(manualId, null);
      assert.deepEqual(artwork, []);
      assert.equal(f.status.state, "maintenance");
      assert.equal(shouldYield(), false);
      f.calls.push("recovered");
      return 2;
    },
  });
  f.observe(false);
  await f.tick();
  assert.deepEqual(f.calls, ["full"]);
  assert.equal(f.status.lastNight, date);
  assert.deepEqual(f.status.genreSchedule, {
    start: "03:00",
    enabled: true,
    playing: false,
  });
  f.advance(5000);
  await Promise.all([f.tick(), f.tick()]);
  assert.deepEqual(f.calls, ["full", "recovered"]);
  assert.equal(f.status.updatedAt, night + 5000);
  assert.equal(f.status.lastGenreNight, date);
  assert.equal(f.status.genresAfter, undefined);
  const restart = fixture({
    time: night + 15 * minute,
    initial: f.status,
    recover: async () => assert.fail("already complete"),
  });
  restart.observe(false);
  await restart.tick();
  assert.deepEqual(restart.calls, []);
});

test("playback pauses nightly recovery and the two quiet minutes survive a restart", async () => {
  const f = fixture({
    time: night,
    recover: async ({ shouldYield }) => {
      f.observe(true);
      assert.ok(shouldYield());
      throw Object.assign(Error(), { code: "SYNC_PAUSED" });
    },
  });
  f.observe(false);
  await f.tick();
  await f.tick();
  assert.equal(f.status.lastGenreNight, undefined);
  assert.equal(f.status.genreSchedule.playing, true);
  const restart = fixture({
    time: night + minute,
    initial: f.status,
    recover: async ({ artwork }) => restart.calls.push(artwork),
  });
  restart.observe(false);
  await restart.tick();
  assert.deepEqual(restart.calls, []);
  assert.equal(restart.status.state, "cooldown");
  assert.equal(restart.status.playing, false);
  assert.equal(restart.status.quietAfter, night + 2 * minute);
  restart.open({ need: "genres", artwork: ["visible"] });
  restart.advance(minute);
  await restart.tick();
  assert.deepEqual(restart.calls, [["visible"]]);
  assert.equal(restart.status.lastGenreNight, "2026-01-04");
  assert.equal(restart.status.genreSchedule.playing, false);
});

test("unfinished nightly genre work waits for the next local window", async () => {
  const f = fixture({
    time: night,
    recover: async ({ date, shouldYield }) => {
      f.calls.push(date);
      f.advance(60 * minute);
      assert.ok(shouldYield());
      return 1;
    },
  });
  f.observe(false);
  await f.tick();
  await f.tick();
  assert.equal(f.status.updatedAt, night + 60 * minute);
  await f.tick();
  f.advance(22 * 60 * minute);
  await f.tick();
  assert.deepEqual(f.calls, ["full", "2026-01-04"]);
  f.advance(60 * minute);
  await f.tick();
  await f.tick();
  assert.deepEqual(f.calls, ["full", "2026-01-04", "full", "2026-01-05"]);
});

test("manual genre recovery survives closing the page and resumes only when connected and quiet", async () => {
  const f = fixture({
    settings: collectorSettings({ NIGHTLY_DURATION_MINUTES: "0" }),
    recover: async ({ date, manualId, artwork, shouldYield }) => {
      assert.equal(date, null);
      assert.equal(f.status.state, "syncing");
      f.calls.push([manualId, artwork]);
      f.setViews({});
      assert.ok(!shouldYield());
      if (f.calls.length === 1) {
        f.observe(true);
        assert.ok(shouldYield());
      }
      return 1;
    },
  });
  f.setManualScan("requested");
  await f.tick();
  assert.equal(f.status.genreSchedule.start, null);
  assert.deepEqual(f.calls, []);
  f.open({ artwork: ["cover"] });
  f.observe(false);
  await f.tick();
  assert.equal(f.status.lastManualScan, undefined);
  f.observe(false);
  f.advance(2 * minute - 1);
  await f.tick();
  assert.deepEqual(f.calls, [["requested", ["cover"]]]);
  f.advance(1);
  await f.tick();
  assert.equal(f.status.lastManualScan, "requested");
  f.setManualScan("requested");
  await f.tick();
  assert.deepEqual(f.calls, [
    ["requested", ["cover"]],
    ["requested", []],
  ]);
});

test("a manual scan makes room for scheduled history and resumes afterwards", async () => {
  const f = fixture({
    time: night - minute,
    recover: async ({ shouldYield, manualId }) => {
      f.calls.push(manualId);
      f.advance(minute);
      assert.equal(shouldYield(), f.calls.length === 1);
    },
  });
  f.observe(false);
  f.setManualScan("all");
  await f.tick();
  await f.tick();
  await f.tick();
  assert.deepEqual(f.calls, ["all", "full", "all"]);
  assert.equal(f.status.lastManualScan, "all");
});

test("disabling metadata or nightly maintenance suppresses automatic scans", async () => {
  for (const env of [
    { METADATA_INTERVAL_MINUTES: "0" },
    { NIGHTLY_DURATION_MINUTES: "0" },
  ]) {
    const f = fixture({
      time: night,
      settings: collectorSettings(env),
      recover: async () => assert.fail("disabled"),
      recoverTracklists: async () => assert.fail("disabled"),
    });
    if (env.METADATA_INTERVAL_MINUTES) {
      f.setManualScan("disabled");
      f.setTrackScan("disabled");
    }
    f.observe(false);
    await f.tick();
    await f.tick();
    assert.equal(
      f.status.genreSchedule.enabled,
      !env.METADATA_INTERVAL_MINUTES,
    );
    assert.deepEqual(f.status.trackSchedule, f.status.genreSchedule);
    assert.deepEqual(f.calls, env.NIGHTLY_DURATION_MINUTES ? [] : ["full"]);
  }
});

test("reader errors do not retry on every tick or invalidate successful history", async () => {
  const f = fixture({
    time: night,
    recover: async ({ manualId }) => {
      f.calls.push(manualId || "automatic");
      throw Error("unavailable");
    },
  });
  f.observe(false);
  await f.tick();
  await assert.rejects(f.tick(), /unavailable/);
  f.advance(minute);
  await f.tick();
  assert.equal(f.status.lastGenreNight, "2026-01-04");
  assert.equal(f.status.lastSyncedAt, night);
  assert.equal(f.status.failed, false);
  f.setManualScan("request-1");
  await assert.rejects(f.tick(), /unavailable/);
  f.advance(5000);
  await f.tick();
  f.setManualScan("request-2");
  await assert.rejects(f.tick(), /unavailable/);
  assert.deepEqual(f.calls, ["full", "automatic", "request-1", "request-2"]);
});
test("nightly history runs once per local window while quiet, across restarts, unless disabled", async () => {
  const f = fixture({ time: night - 1 });
  f.observe(false);
  await f.tick();
  f.advance(1);
  f.observe(true);
  await f.tick();
  assert.deepEqual(f.calls, []);
  f.observe(false);
  f.advance(2 * minute);
  await f.tick();
  assert.deepEqual(f.calls, ["full"]);
  assert.equal(f.status.lastNight, "2026-01-04");
  const restart = fixture({ time: night + 10 * minute, initial: f.status });
  restart.observe(false);
  await restart.tick();
  assert.deepEqual(restart.calls, []);
  restart.advance(24 * 60 * minute);
  await restart.tick();
  assert.deepEqual(restart.calls, ["full"]);
  const off = fixture({
    time: night,
    settings: collectorSettings({ NIGHTLY_DURATION_MINUTES: "0" }),
  });
  off.observe(false);
  await off.tick();
  assert.deepEqual(off.calls, []);
});
test("nightly reads stop when the window closes even if a dashboard is visible", async () => {
  const f = fixture({
    time: night,
    history: async ({ shouldYield, full }) => {
      assert.equal(full, true);
      assert.equal(f.status.lastNight, "2026-01-04");
      f.advance(60 * minute);
      f.open();
      assert.ok(shouldYield());
      return false;
    },
  });
  f.observe(false);
  await f.tick();
  assert.equal(f.status.failed, true);
});
test("overnight windows and the repeated autumn hour belong to the same calendar start date", () => {
  const window = collectorSettings({ NIGHTLY_START: "23:30" });
  assert.equal(
    maintenanceDate(Date.parse("2026-01-03T23:15Z"), window),
    "2026-01-03",
  );
  assert.equal(maintenanceDate(Date.parse("2026-01-03T23:30Z"), window), null);
  const fall = collectorSettings({ NIGHTLY_START: "02:00" });
  for (const hour of ["00", "01"])
    assert.equal(
      maintenanceDate(Date.parse("2026-10-25T" + hour + ":15Z"), fall),
      "2026-10-25",
    );
});

test("full history imports every profile and honours playback interruptions", async () => {
  const profiles = ["a", "b"].map((id) => ({ id, name: "Family " + id }));
  const calls = [];
  let stop = false;
  const options = {
    pause: async () => {},
    open: async (id, consume) =>
      consume({ core: "room", profileId: id ?? "a", profiles }),
    sync: async (s) => {
      calls.push(s.profileId);
      return "ok";
    },
    shouldYield: () => stop,
  };
  await managedHistory("room", options);
  assert.deepEqual(calls, ["a", "b"]);
  calls.length = 0;
  assert.equal(
    await managedHistory("room", { ...options, full: true }),
    "ok · ok",
  );
  assert.deepEqual(calls, ["a", "b"]);
  calls.length = 0;
  await assert.rejects(
    managedHistory("room", {
      ...options,
      full: true,
      sync: async () => {
        stop = true;
        return "ok";
      },
    }),
    { code: "SYNC_PAUSED" },
  );
  assert.deepEqual(calls, []);
});

test("nightly tracklists share quiet time fairly with genre and artwork backlogs", async () => {
  const date = "2026-01-04";
  const worker =
    (name) =>
    async ({ date: window, manualId, shouldYield }) => {
      assert.equal(window, date);
      assert.equal(manualId, null);
      assert.equal(f.status.state, "maintenance");
      const first = !f.calls.includes(name);
      f.calls.push(name);
      if (first) {
        f.advance(2 * minute - 1);
        assert.equal(shouldYield(), false);
        f.advance(1);
        assert.equal(shouldYield(), true);
      }
      return 1;
    };
  const f = fixture({
    time: night,
    recover: worker("genres"),
    recoverArtwork: worker("covers"),
    recoverTracklists: worker("tracklists"),
  });
  await f.observe(false);
  for (let i = 0; i < 4; i++) await f.tick();
  assert.equal(f.status.lastTrackNight, undefined);
  assert.deepEqual(f.status.trackSchedule, {
    start: "03:00",
    enabled: true,
    playing: false,
  });
  for (let i = 0; i < 3; i++) await f.tick();
  assert.deepEqual(f.calls, [
    "full",
    "genres",
    "covers",
    "tracklists",
    "genres",
    "covers",
    "tracklists",
  ]);
  assert.equal(f.status.updatedAt, night + 6 * minute);
  assert.equal(f.status.lastTrackNight, date);
  const restart = fixture({
    time: night + 10 * minute,
    initial: f.status,
    recoverTracklists: async () => assert.fail("already complete"),
  });
  await restart.observe(false);
  await restart.tick();
  assert.deepEqual(restart.calls, []);
  assert.equal(restart.wakeAt(), night + 60 * minute);
});

test("manual tracklists resume after playback and back off on failure without polling", async () => {
  const f = fixture({
    settings: collectorSettings({ NIGHTLY_DURATION_MINUTES: "0" }),
    recoverTracklists: async ({ date, manualId, shouldYield }) => {
      assert.equal(date, null);
      assert.equal(shouldYield(), false);
      f.calls.push(manualId);
      if (f.calls.length === 1) {
        await f.observe(true);
        assert.equal(shouldYield(), true);
        throw Object.assign(Error(), { code: "SYNC_PAUSED" });
      }
      if (f.calls.length === 2) throw Error("offline");
      f.advance(3 * minute);
      assert.equal(shouldYield(), false); // No other scan needs a turn.
      return 2;
    },
  });
  f.setTrackScan("request");
  assert.equal(f.wakeAt(), Infinity);
  await f.observe(false);
  await f.tick();
  assert.equal(f.status.trackSchedule.playing, true);
  assert.equal(f.status.lastManualTrack, undefined);
  await f.observe(false);
  assert.equal(f.wakeAt(), day + 2 * minute);
  f.advance(2 * minute);
  await assert.rejects(f.tick(), /offline/);
  assert.equal(f.wakeAt(), day + 3 * minute);
  f.advance(minute - 1);
  await f.tick();
  assert.equal(f.calls.length, 2);
  f.advance(1);
  await f.tick();
  assert.equal(f.status.lastManualTrack, "request");
  assert.equal(f.wakeAt(), Infinity);
  assert.deepEqual(f.calls, ["request", "request", "request"]);
});
