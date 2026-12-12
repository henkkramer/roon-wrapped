import test from "node:test";
import assert from "node:assert/strict";
import { collectorSettings, scheduleReads } from "../collector/schedule.mjs";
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
function fixture(settings = defaults, tasks = {}) {
  const calls = [];
  let time = 0;
  const s = scheduleReads(settings, {
    history: async () => calls.push("history"),
    metadata: async ({ limit }) => calls.push("albums " + limit),
    ...tasks,
    now: () => time,
  });
  return {
    calls,
    ...s,
    at(ms) {
      time = ms;
      return s.tick();
    },
  };
}

test("collector defaults are bounded and invalid values cannot create tight polling", () => {
  assert.deepEqual(defaults, {
    historyMs: 30 * minute,
    metadataMs: 15 * minute,
    limit: 4,
  });
  for (const env of [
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

test("one hour without reliable zone observations has two history cycles and at most four metadata batches", async () => {
  const f = fixture();
  for (let t = 0; t < 60 * minute; t += 10000) await f.at(t);
  assert.deepEqual(f.calls, [
    "history",
    "albums 4",
    "albums 4",
    "history",
    "albums 4",
    "albums 4",
  ]);
});

test("a slow or failed reader does not overlap or create catch-up reads", async () => {
  let starts = 0;
  const { promise, resolve } = Promise.withResolvers();
  const f = fixture(defaults, {
    history: async () => {
      starts++;
      await promise;
      throw Error("disconnected");
    },
  });
  const job = f.at(10_000);
  await f.at(40 * minute);
  assert.equal(starts, 1);
  assert.deepEqual(f.calls, []);
  resolve();
  await assert.rejects(job, /disconnected/);
  await f.at(40 * minute + 59_999);
  assert.deepEqual(f.calls, []);
  await f.at(41 * minute);
  assert.deepEqual(f.calls, ["albums 4"]);
  assert.equal(starts, 1);
});

test("metadata yields to playback and waits for two minutes of quiet", async () => {
  let inside;
  const f = fixture(defaults, {
    metadata: async ({ shouldYield }) => {
      inside = shouldYield;
    },
  });
  await f.at(10_000);
  await f.at(2 * minute);
  assert.equal(inside(), false);
  f.observe(true);
  assert.equal(inside(), true);
  await f.at(4 * minute);
  assert.equal(inside(), false);
  const other = fixture();
  await other.at(10_000);
  await other.at(90_000);
  other.observe(true);
  await other.at(2 * minute);
  assert.deepEqual(other.calls, ["history"]);
  await other.at(210_000);
  assert.deepEqual(other.calls, ["history", "albums 4"]);
});

test("continuous playback defers history by at most one interval and suppresses metadata", async () => {
  const f = fixture();
  for (let t = 0; t <= 60 * minute; t += 10_000) {
    f.observe(true);
    await f.at(t);
  }
  assert.deepEqual(f.calls, ["history"]);
});

test("zero metadata interval pauses both artwork and album lookups without disabling history", async () => {
  const f = fixture(collectorSettings({ METADATA_INTERVAL_MINUTES: "0" }));
  for (let t = 0; t < 120 * minute; t += 10_000) await f.at(t);
  assert.deepEqual(f.calls, Array(4).fill("history"));
});

test("continuous quiet skips redundant profile scans but still reconciles every six hours", async () => {
  let t = 0,
    runs = 0;
  const f = scheduleReads(
    { ...defaults, metadataMs: 0 },
    {
      now: () => t,
      history: async () => {
        runs++;
        return true;
      },
    },
  );
  for (; t <= 6 * 60 * minute; t += 10000) {
    f.observe(false);
    await f.tick();
  }
  assert.equal(runs, 1);
  f.observe(false);
  await f.tick();
  assert.equal(runs, 2);
});
test("new activity after a long quiet period waits for silence and then refreshes", async () => {
  let t = 0,
    runs = 0;
  const f = scheduleReads(
    { ...defaults, metadataMs: 0 },
    {
      now: () => t,
      history: async () => {
        runs++;
        return true;
      },
    },
  );
  for (; t <= 120 * minute; t += 10000) {
    f.observe(false);
    await f.tick();
  }
  f.observe(true);
  await f.tick();
  assert.equal(runs, 1);
  for (let i = 0; i < 12; i++) {
    t += 10000;
    f.observe(false);
    await f.tick();
  }
  assert.equal(runs, 2);
});
test("failed syncs and gaps in observation keep normal history checks enabled", async () => {
  for (const gap of [true, false]) {
    let t = 0,
      runs = 0;
    const f = scheduleReads(
      { ...defaults, metadataMs: 0 },
      {
        now: () => t,
        history: async () => {
          runs++;
          return gap;
        },
      },
    );
    for (; t < 31 * minute; t += 10000) {
      if (!gap || t < minute || t > 2 * minute) f.observe(false);
      await f.tick();
    }
    assert.equal(runs, 2);
  }
});
