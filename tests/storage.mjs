// Run from the repository root with DATABASE_URL pointing at a disposable PostgreSQL instance.
import pg from "pg";
import net from "node:net";
import readline from "node:readline";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
assert.ok(
  process.env.DATABASE_URL,
  "Set DATABASE_URL for a disposable database.",
);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const ns = "wrapped_test_" + randomUUID().replaceAll("-", "");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wrapped-check-")),
  socket = path.join(dir, "source.sock");
const rows = Array.from({ length: 104 }, (_, n) => ({
  trackKey: "42",
  title: "Fixture",
  playedAt: new Date(Date.UTC(2026, 1, 1) - n * 3600000).toISOString(),
  secondsPlayed: 30,
}));
rows[99] = { ...rows[100] }; // Two real events with identical keys and timestamps on a page boundary.
let disconnect = true;
const reads = [];
const server = net.createServer((client) => {
  const send = (m) => client.write(JSON.stringify(m) + "\n");
  readline.createInterface({ input: client }).on("line", (line) => {
    const cmd = JSON.parse(line);
    if (cmd.cmd === "hello")
      return send({
        event: "snapshot",
        props: {
          coreId: "test",
          profileId: "f1",
          internalLink: "connected",
          profiles: [{ id: "f1", name: "Fixture listener" }],
        },
        models: {
          "library:history": {
            total: rows.length,
            count: rows.length,
            loading: false,
          },
        },
      });
    assert.equal(cmd.cmd, "fetchRows");
    assert.equal(cmd.id, "library:history");
    reads.push([cmd.start, cmd.count]);
    if (disconnect && cmd.start === 100) {
      client.end();
      return;
    }
    send({
      event: "modelRows",
      id: cmd.id,
      start: cmd.start,
      rows: rows.slice(cmd.start, cmd.start + cmd.count),
    });
  });
});
let pool;
try {
  await db.query("CREATE SCHEMA " + ns);
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set("options", "-c search_path=" + ns);
  process.env.DATABASE_URL = url.href;
  const app = await import(pathToFileURL(path.resolve("server/db.mjs")));
  pool = app.pool;
  await app.schema();
  const { importSocket, importSource, syncLoom } = await import(
    pathToFileURL(path.resolve("collector/import.mjs"))
  );
  await new Promise((resolve) => server.listen(socket, resolve));
  await assert.rejects(importSocket(socket), /disconnected/);
  const n = async (name) =>
    (await pool.query("SELECT count(*)::int AS n FROM " + name)).rows[0].n;
  // Check storage as well as what the dashboard actually receives. A duplicate
  // in both tables must not disappear behind a DISTINCT in the reporting path.
  const history = async (live, archived) => {
    assert.equal(await n("plays"), live);
    assert.equal(await n("play_archive"), archived);
    const { rows: saved } = await app.dataset();
    assert.equal(saved.length, live + archived);
    assert.equal(new Set(saved.map((r) => r.id)).size, saved.length);
    assert.equal(saved.filter((r) => r.archived === true).length, archived);
    return saved;
  };
  assert.equal(await n("plays"), 0);
  assert.equal(await n("import_stage"), 100);
  disconnect = false;
  await importSocket(socket);
  assert.equal(await n("plays"), 104);
  reads.length = 0;
  await importSocket(socket);
  assert.deepEqual(reads, [[0, 100]]);
  assert.equal(await n("plays"), 104);
  assert.equal(await n("import_stage"), 0);

  const trackCount = async (title) =>
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM plays WHERE body->>'track'=$1",
        [title],
      )
    ).rows[0].n;
  const moreRecent = () => ({
    ...rows[0],
    playedAt: new Date(Date.parse(rows[0].playedAt) + 3600000).toISOString(),
  });
  const recent = { ...moreRecent(), title: "Twins" };
  rows.unshift(recent, { ...recent });
  rows.at(-1).title = "Correction below the head";
  reads.length = 0;
  await importSocket(socket);
  assert.deepEqual(reads, [
    [0, 100],
    [100, 2],
    [0, 100],
  ]);
  assert.equal(await n("plays"), 106);
  assert.equal(await trackCount("Twins"), 2);
  assert.equal(await trackCount(rows.at(-1).title), 0);
  // Full reconciliation must bypass even a freshly appended, unchanged head.
  reads.length = 0;
  await importSocket(socket, undefined, { full: true });
  assert.deepEqual(reads, [
    [0, 100],
    [100, 6],
    [0, 100],
  ]);
  assert.equal(await trackCount(rows.at(-1).title), 1);
  assert.equal(await n("plays"), 106);

  // A new play tied with the old head must use the full ordinal sequence.
  rows.unshift({ ...rows[0] });
  reads.length = 0;
  await importSocket(socket);
  assert.ok(reads.some(([start, count]) => start === 100 && count === 7));
  assert.equal(await trackCount("Twins"), 3);
  assert.equal(await n("plays"), 107);

  // Growth with a mismatched anchor or out-of-order prefix must reconcile.
  rows[1].secondsPlayed = 12;
  rows.unshift(moreRecent());
  reads.length = 0;
  await importSocket(socket);
  assert.ok(reads.some(([start, count]) => start === 100 && count === 8));
  assert.equal(await n("plays"), 108);
  rows.unshift(moreRecent());
  rows.splice(1, 0, moreRecent());
  reads.length = 0;
  await importSocket(socket);
  assert.ok(reads.some(([start, count]) => start === 100 && count === 10));
  await history(110, 0);
  const removed = rows.splice(0, 2);
  await importSocket(socket);
  const missing = (saved) =>
    saved
      .filter((r) => r.archived)
      .map((r) => r.at)
      .sort();
  const missingTimes = removed.map((r) => r.playedAt).sort();
  assert.deepEqual(missing(await history(108, 2)), missingTimes);
  await importSocket(socket, undefined, { full: true });
  assert.deepEqual(missing(await history(108, 2)), missingTimes);

  // A pause during staging must leave all previously visible plays in place.
  rows[0].title = "Revised";
  reads.length = 0;
  await assert.rejects(
    importSocket(socket, undefined, {
      full: true,
      shouldYield: () => reads.length >= 2,
    }),
    { code: "SYNC_PAUSED" },
  );
  assert.equal(await n("import_stage"), 100);
  assert.deepEqual(missing(await history(108, 2)), missingTimes);
  assert.equal(await trackCount("Revised"), 0);
  await importSocket(socket);
  assert.equal(await n("import_stage"), 0);
  assert.equal(await trackCount("Revised"), 1);
  assert.deepEqual(missing(await history(108, 2)), missingTimes);

  const sockets = process.env.LOOM_SOCKETS;
  try {
    process.env.LOOM_SOCKETS = JSON.stringify([socket]);
    assert.equal(await syncLoom(), true);
    const retained = rows.splice(0);
    await assert.rejects(importSocket(socket), /empty history/);
    assert.equal(await syncLoom(), false);
    assert.deepEqual(missing(await history(108, 2)), missingTimes);
    rows.push(...retained);
    process.env.LOOM_SOCKETS = "[]";
    assert.equal(await syncLoom(), false);
  } finally {
    if (sockets === undefined) delete process.env.LOOM_SOCKETS;
    else process.env.LOOM_SOCKETS = sockets;
  }

  // The older missing event comes back under a different track and edition
  // key. A verified prefix append must retire its archive copy immediately.
  rows.unshift({ ...removed[1], trackKey: "81", albumKey: "99" });
  reads.length = 0;
  await importSocket(socket);
  assert.deepEqual(reads, [
    [0, 100],
    [100, 1],
    [0, 100],
  ]);
  const appended = await history(109, 1);
  assert.deepEqual(missing(appended), [removed[0].playedAt]);
  const moved = appended.find((r) => r.at === removed[1].playedAt);
  assert.equal(moved.trackId, "test/81");
  assert.equal(moved.albumId, "test/99");
  assert.ok(!moved.archived);

  // Exact IDs beat duration matches. A corrected duration replaces the old
  // value even when an archived copy reports a different listening time.
  rows.unshift({ ...removed[0], secondsPlayed: 19 });
  await importSocket(socket, undefined, { full: true });
  const restored = await history(110, 0);
  assert.equal(restored.find((r) => r.at === removed[0].playedAt).seconds, 19);

  // Three genuine plays share a timestamp. Two get new keys while one is
  // missing. Each new row may retire only one old row of the same duration.
  const first = rows.findIndex((r) => r.playedAt === recent.playedAt);
  const twins = rows.splice(first, 3);
  assert.deepEqual(
    twins.map((r) => r.secondsPlayed),
    [30, 12, 30],
  );
  rows.splice(
    first,
    0,
    { ...twins[0], trackKey: "82" },
    { ...twins[1], trackKey: "83" },
  );
  for (let pass = 0; pass < 2; pass++) {
    await importSocket(socket, undefined, { full: true });
    const saved = await history(109, 1);
    const [left] = saved.filter((r) => r.archived);
    assert.equal(left.at, recent.playedAt);
    assert.equal(left.seconds, 30);
    assert.equal(left.trackId, "test/42");
  }

  // Another listener's simultaneous play cannot consume the missing event.
  await importSource({
    core: "test",
    profileId: "f2",
    profile: "Other listener",
    total: 1,
    get: async () => [{ ...twins[2], trackKey: "82" }],
  });
  assert.equal((await history(110, 1)).find((r) => r.archived).profileId, "f1");

  // Matching a timestamp alone must not erase the old 30-second play.
  rows.splice(first + 2, 0, {
    ...twins[2],
    trackKey: "84",
    secondsPlayed: 25,
  });
  await importSocket(socket, undefined, { full: true });
  assert.equal((await history(111, 1)).find((r) => r.archived).seconds, 30);
  rows.splice(first + 2, 0, { ...twins[2], trackKey: "82" });
  Object.assign(rows[0], { albumKey: "7", albumTitle: "Demo album" });
  Object.assign(rows.at(-1), {
    albumKey: "8",
    albumTitle: "Demo album (Deluxe)",
  });
  await importSocket(socket, undefined, { full: true });
  const complete = await history(112, 0);
  const together = complete.filter(
    (r) => r.at === recent.playedAt && r.profileId === "f1",
  );
  assert.deepEqual(together.map((r) => r.trackId).sort(), [
    "test/82",
    "test/82",
    "test/83",
    "test/84",
  ]);
  const { checkAdminStorage } = await import(
    pathToFileURL(path.resolve("tests/admin-storage.mjs"))
  );
  await checkAdminStorage(app, () =>
    importSocket(socket, undefined, { full: true }),
  );
  const { recover } = await import("../server/recover.mjs");
  const client = await pool.connect();
  try {
    const selected = {
      ...complete[0],
      id: "a".repeat(64),
      at: "2023-01-01T10:00:00.000Z",
    };
    const snapshot = { format: "wrapped-plays-v1", rows: [selected] };
    assert.equal((await recover(client, snapshot)).missing, 1);
    await assert.rejects(
      recover(client, snapshot, 2),
      /Unexpected recovery count/,
    );
    await history(112, 0);
    assert.equal((await recover(client, snapshot, 1)).inserted, 1);
    assert.equal((await recover(client, snapshot)).missing, 0);
    await history(112, 1);
  } finally {
    client.release();
  }
  console.log(
    "Passed PostgreSQL interruption, resume, verified append, archive recovery, duplicate timestamps, full reconciliation with saved corrections, read failures, concurrent correction and undo/redo checks.",
  );
} finally {
  server.close();
  await pool?.end();
  await db.query("DROP SCHEMA " + ns + " CASCADE");
  await db.end();
  await fs.rm(dir, { recursive: true, force: true });
}
