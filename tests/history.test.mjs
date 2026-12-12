import test from "node:test";
import assert from "node:assert/strict";
import {
  importSource,
  importSocket,
  syncLoom,
  SyncPaused,
} from "../collector/import.mjs";
import { managedHistory, withReader } from "../collector/managed.mjs";
import { digest } from "../collector/loom.mjs";
import { pool } from "../server/db.mjs";

const paused = { code: "SYNC_PAUSED" };
const stop = { shouldYield: () => true };

test("paused jobs open no sockets, launch no managed readers and read no pages", async () => {
  const unexpected = () => assert.fail("reader started");
  await assert.rejects(withReader("invalid-profile", unexpected, stop), paused);
  await assert.rejects(
    managedHistory("room", { ...stop, open: unexpected }),
    paused,
  );
  await assert.rejects(syncLoom(stop), paused);
  await assert.rejects(importSocket(null, undefined, stop), paused);
  await assert.rejects(
    importSource({ total: 1, get: unexpected }, undefined, stop),
    paused,
  );
});

test("yield after a page blocks further reads and incomplete pages are rejected", async () => {
  let reads = 0;
  const source = {
    total: 1,
    get: async () => {
      reads++;
      return [];
    },
  };
  await assert.rejects(
    importSource(source, undefined, { shouldYield: () => reads > 0 }),
    paused,
  );
  assert.equal(reads, 1);
  await assert.rejects(importSource(source), /Incomplete Loom history page/);
  await assert.rejects(
    importSource({ ...source, total: -1 }),
    /Invalid Loom history total/,
  );
  assert.equal(reads, 2);
});

test("a pause before committing a multi-page delta rolls back every new play", async (t) => {
  const rows = Array.from({ length: 401 }, (_, n) => ({
    title: "Song",
    trackKey: "1",
    playedAt: new Date(Date.UTC(2026, 0, 1) - n * 60000).toISOString(),
    secondsPlayed: 60,
  }));
  const old = {
    done: true,
    total: 300,
    head: digest(
      rows
        .slice(101, 201)
        .map((r) => [r.trackKey, r.playedAt, r.secondsPlayed]),
    ),
  };
  const reads = [],
    statements = [];
  let inserted;
  t.mock.method(pool, "query", async (_, [key]) => ({
    rows: [
      key.startsWith("sync:")
        ? { body: old }
        : { n: old.total, latest: rows[101].playedAt, same: true },
    ],
  }));
  t.mock.method(pool, "connect", async () => ({
    async query(sql, values) {
      statements.push(sql);
      if (sql.startsWith("INSERT INTO plays")) {
        inserted = JSON.parse(values[0]);
        return { rowCount: inserted.length };
      }
    },
    release() {},
  }));
  const source = {
    core: "room",
    profileId: "a",
    profile: "Listener",
    total: rows.length,
    async get(start, count) {
      reads.push([start, count]);
      return rows.slice(start, start + count);
    },
  };
  await assert.rejects(
    importSource(source, undefined, { shouldYield: () => !!inserted }),
    paused,
  );
  assert.equal(inserted.length, 101);
  assert.deepEqual(reads, [
    [0, 100],
    [100, 100],
    [200, 1],
    [0, 100],
  ]);
  assert.equal(statements.at(-1), "ROLLBACK");
  assert.equal(statements.includes("COMMIT"), false);
});

function household(core, { full = false, brief = false, interrupt } = {}) {
  const profiles = ["a", "b", "c"].map((id) => ({
    id,
    name: "Listener " + id,
  }));
  const events = [];
  let closed = false;
  const shouldYield = () => closed;
  const run = () =>
    managedHistory(core, {
      full,
      shouldYield,
      open: async (id, consume, options) => {
        assert.deepEqual(options, { full, shouldYield });
        events.push(id);
        return consume({ core, profiles, profileId: id ?? "a" });
      },
      sync: async (source, expected, options) => {
        assert.deepEqual(options, { full, shouldYield });
        assert.deepEqual(expected, { core, profileId: source.profileId });
        if (source.profileId === interrupt) throw new SyncPaused();
        return "synced " + source.profileId;
      },
      pause: async (ms) => {
        events.push(ms);
        closed = brief;
      },
    });
  return { run, events };
}

test("successive brief visits start with the pending profile, and a complete visit checks everyone", async () => {
  for (const id of [null, "b"]) {
    const visit = household("brief", { brief: true });
    await assert.rejects(visit.run(), paused);
    assert.deepEqual(visit.events, [id, 15000]);
  }
  const visit = household("brief");
  assert.equal(await visit.run(), "synced a · synced b · synced c");
  assert.deepEqual(visit.events, ["c", 15000, "a", 15000, "b"]);
});

test("a profile pause is never reported as success or resumed under another server or mode", async () => {
  for (const [core, full] of [
    ["different", false],
    ["room", true],
  ]) {
    const first = household("room", { interrupt: "b" });
    await assert.rejects(first.run(), paused);
    assert.deepEqual(first.events, [null, 15000, "b"]);
    const next = household(core, { full });
    assert.equal(await next.run(), "synced a · synced b · synced c");
    assert.deepEqual(next.events, [null, 15000, "b", 15000, "c"]);
  }
});

test("a resumed reader returning a different profile cannot write under the hint", async () => {
  await assert.rejects(household("scope", { brief: true }).run(), paused);
  await assert.rejects(
    managedHistory("scope", {
      open: async (id, consume) => {
        assert.equal(id, "b");
        return consume({ core: "scope", profileId: "a" });
      },
      sync: () => assert.fail("scope changed"),
    }),
    /different reader scope/,
  );
});
