import { test } from "node:test";
import assert from "node:assert/strict";
import { reportCache, nextDay } from "../server/reports.mjs";

function setup(t, load) {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout"],
    now: Date.parse("2026-03-29T12:00Z"),
  });
  const cache = reportCache(load, () => {});
  t.after(cache.close);
  return cache;
}

test("unchanged tabs share one report until a change or listening midnight", async (t) => {
  let count = 0;
  const cache = setup(t, async () => ({ count: ++count }));
  const [a, b] = await Promise.all([cache.get(), cache.get()]);
  assert.equal(a, b);
  const old = cache.revision();
  t.mock.timers.tick(60 * 60000);
  assert.equal(cache.revision(), old);
  assert.equal(await cache.get(), a);
  cache.changed("household");
  assert.notEqual(cache.revision(), old);
  assert.equal(await cache.get(), a);
  cache.synced(10);
  assert.equal((await cache.get()).lastSyncedAt, 10);
  assert.equal(count, 1);
  const midnight = nextDay(Date.now());
  assert.equal(midnight, Date.parse("2026-03-29T22:00Z"));
  assert.equal(
    nextDay(Date.parse("2026-10-24T22:00Z")),
    Date.parse("2026-10-25T23:00Z"),
  );
  t.mock.timers.tick(midnight - Date.now());
  assert.equal((await cache.get()).count, 2);
});

test("album and transport writes share a bounded refresh with early completion", async (t) => {
  let count = 0;
  const cache = setup(t, async () => ({ count: ++count }));
  await cache.get();
  for (let i = 0; i < 60; i++) {
    cache.changed("batch");
    cache.changed("evidence");
    assert.equal((await cache.get()).count, 1);
    t.mock.timers.tick(1000);
  }
  assert.equal((await cache.get()).count, 2);
  cache.changed("batch");
  cache.flush();
  assert.equal((await cache.get()).count, 3);
  cache.flush();
  t.mock.timers.tick(60000);
  assert.equal((await cache.get()).count, 3);
});

test("a change during a slow load supersedes stale work and covers listener recovery", async (t) => {
  let count = 0;
  const wait = Promise.withResolvers();
  const cache = setup(t, async () =>
    ++count === 1 ? wait.promise : { count },
  );
  const old = cache.get();
  cache.changed("report");
  const fresh = cache.get();
  cache.synced(42);
  wait.resolve({ count: 1 });
  assert.equal(await old, await fresh);
  assert.deepEqual(await fresh, { count: 2, lastSyncedAt: 42 });
  cache.availability(false);
  assert.equal((await cache.get()).count, 3);
  assert.equal((await cache.get()).count, 4);
  cache.availability(true);
  assert.equal((await cache.get()).count, 5);
  assert.equal((await cache.get()).count, 5);
});
