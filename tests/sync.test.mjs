import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { genreScanRequest } from "../server/genre-scan.mjs";
import { artworkRequest } from "../server/artwork.mjs";
import {
  updateViews,
  visibleDemand,
  handleSync,
  syncStatus,
} from "../server/sync.mjs";
const tab = { id: "0123456789abcdef".repeat(2), seq: 1, action: "open" };
test("views share a single request, keep it alive without re-opening and close in sequence", () => {
  const a = updateViews(
    {},
    { ...tab, need: "albums", artwork: ["a", "a"] },
    1000,
  );
  const b = updateViews(
    a,
    { ...tab, id: "b".repeat(32), need: "genres", artwork: ["a", "b"] },
    3000,
  );
  const active = updateViews(
    b,
    { ...tab, seq: 2, action: "refresh", need: "albums", artwork: ["a"] },
    4000,
  );
  assert.deepEqual(visibleDemand(active, 4100), {
    visible: true,
    albums: true,
    genres: true,
    manual: 4000,
    opened: 3000,
    artwork: ["a", "b"],
  });
  const h = updateViews(active, { ...tab, seq: 3, action: "heartbeat" }, 31000);
  assert.equal(visibleDemand(h, 39000).opened, 1000);
  const close = updateViews(h, { ...tab, seq: 5, action: "close" }, 41000);
  assert.deepEqual(updateViews(close, { ...tab, seq: 4 }, 42000), close);
  assert.deepEqual(
    updateViews(close, { ...tab, seq: 6, action: "heartbeat" }, 42000),
    close,
  );
  assert.equal(visibleDemand(close, 42000).visible, false);
  assert.equal(visibleDemand(h, 66000).visible, false);
  assert.equal(
    visibleDemand(updateViews(close, { ...tab, seq: 7 }, 42000), 43000).opened,
    42000,
  );
});
test("reject malformed tab data, unbounded payloads and non-keys before admitting any view", () => {
  for (const bad of [
    { id: "__proto__" },
    { seq: 0 },
    { seq: "1" },
    { need: "all" },
    { action: "play" },
    { artwork: ["/image/a"] },
    { artwork: ["../a"] },
    { artwork: Array(33).fill("a") },
    { visibleAlbums: ["/bad/id"] },
    { visibleAlbums: ["room/0"] },
    { visibleAlbums: Array(25).fill("room/1") },
  ]) {
    assert.throws(
      () => updateViews({}, { ...tab, ...bad }, 1000),
      (e) => e.status === 400,
    );
  }
  let views = {};
  for (let i = 0; i < 64; i++)
    views = updateViews(
      views,
      { ...tab, id: String(i).padStart(32, "0") },
      1000,
    );
  assert.throws(
    () => updateViews(views, tab, 1000),
    (e) => e.status === 429,
  );
  assert.equal(Object.keys(updateViews(views, tab, 36000)).length, 1);
});
test("status exposes no tab info and retains the last sync when the collector heartbeat expires", () => {
  const recent = {
    seenAt: 1000,
    connected: true,
    state: "idle",
    lastSyncedAt: 750,
    updatedAt: 800,
    secret: "private",
  };
  assert.equal(syncStatus(recent, 2000).state, "idle");
  assert.equal(
    syncStatus({ ...recent, state: "offline", connected: false }, 2000).state,
    "offline",
  );
  assert.deepEqual(syncStatus(recent, 36000), {
    state: "stale",
    connected: false,
    playing: false,
    quietSeconds: 0,
    lastSyncedAt: 750,
    updatedAt: 800,
  });
});
test("sync activity is limited to known task names and expires with the heartbeat", () => {
  const saved = {
    connected: true,
    seenAt: 1000,
    state: "syncing",
    activeTask: "genres",
    pendingTasks: [
      "history",
      "albums",
      "tracklists",
      "artwork",
      "history",
      "genres",
      "room/2",
      { secret: true },
    ],
    failed: true,
    historyReadyAt: 5000,
    artJob: "private",
  };
  const status = syncStatus(saved, 2000);
  assert.equal(status.activeTask, "genres");
  assert.deepEqual(status.pendingTasks, [
    "history",
    "albums",
    "tracklists",
    "artwork",
  ]);
  assert.equal(status.historyFailed, true);
  assert.equal(status.historyReadyAt, 5000);
  assert.equal(syncStatus(saved, 5001).historyReadyAt, null);
  assert.equal(
    syncStatus({ ...saved, activeTask: "private" }, 2000).activeTask,
    null,
  );
  assert.equal(
    syncStatus({ ...saved, connected: false }, 2000).activeTask,
    null,
  );
  assert.equal(syncStatus(saved, 36000).pendingTasks, undefined);
  assert.equal(syncStatus(saved, 36000).activeTask, undefined);
  assert.doesNotMatch(JSON.stringify(status), /room|secret|private/);
});

test("the history and both recovery panels distinguish playback from the two quiet minutes", async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  const schedule = { enabled: true, start: "03:00", playing: true };
  const syncState = {
    connected: true,
    state: "playing",
    seenAt: now,
    playing: true,
    quietAfter: null,
    genreSchedule: schedule,
    artSchedule: schedule,
  };
  const db = {
    query: async () => ({ rows: [{ key: "syncState", body: syncState }] }),
  };
  const check = async (playing, quietSeconds, state) => {
    const sync = syncStatus(syncState);
    assert.equal(sync.state, state);
    for (const result of [
      sync,
      await artworkRequest(db, null, { action: "artStatus" }),
      await genreScanRequest(db, { action: "genreStatus" }),
    ]) {
      assert.equal(result.playing, playing);
      assert.equal(result.quietSeconds, quietSeconds);
    }
  };
  await check(true, 0, "playing");
  Object.assign(syncState, {
    state: "cooldown",
    playing: false,
    quietAfter: now + 120000,
  });
  await check(false, 120, "cooldown");
  t.mock.timers.tick(1001);
  await check(false, 119, "cooldown");
  Object.assign(syncState, { connected: false, state: "offline" });
  await check(false, 0, "offline");
  Object.assign(syncState, { connected: true, state: "cooldown" });
  t.mock.timers.tick(35000);
  await check(false, 0, "stale");
  t.mock.timers.tick(84000);
  syncState.seenAt = Date.now();
  await check(false, 0, "waiting");
});
test("reading sync status never schedules work, demo is inert and invalid requests never register", async () => {
  let queries = 0;
  const db = {
    async query() {
      queries++;
      return {
        rows: [
          {
            key: "syncState",
            body: {
              seenAt: Date.now(),
              state: "idle",
              connected: true,
              updatedAt: 10,
            },
          },
        ],
      };
    },
  };
  const handler = handleSync(db);
  async function send(method, headers = {}, value = tab, run = handler) {
    const req = Object.assign(
      Readable.from([Buffer.from(JSON.stringify(value))]),
      {
        method,
        headers: {
          host: "home.test:123",
          origin: "https://home.test:123",
          "content-type": "application/json",
          "x-wrapped": "1",
          ...headers,
        },
      },
    );
    const res = {
      setHeader() {},
      end(s) {
        this.body = JSON.parse(s);
      },
      statusCode: 200,
    };
    await run(req, res);
    return res;
  }
  assert.equal((await send("GET")).body.connected, true);
  assert.equal((await send("GET")).statusCode, 200);
  assert.equal(
    (await send("POST", { origin: "https://other.test:123" })).statusCode,
    403,
  );
  assert.equal((await send("POST", { "x-wrapped": "" })).statusCode, 403);
  assert.equal(
    (await send("POST", { "sec-fetch-site": "cross-site" })).statusCode,
    403,
  );
  assert.equal((await send("POST", {}, "a".repeat(13000))).statusCode, 413);
  assert.equal((await send("DELETE")).statusCode, 405);
  assert.equal((await send("POST", {}, tab, handleSync(null))).statusCode, 404);
  for (const action of ["pauseBackground", "continueBackground"]) {
    assert.equal(
      (await send("POST", { origin: "https://other.test" }, { action }))
        .statusCode,
      403,
    );
    assert.equal(
      (await send("POST", { "x-wrapped": "" }, { action })).statusCode,
      403,
    );
    assert.equal(
      (await send("POST", {}, { action }, handleSync(null))).statusCode,
      404,
    );
    assert.equal(
      (await send("POST", {}, { action, extra: true })).statusCode,
      400,
    );
  }
  assert.equal(queries, 2);
});
