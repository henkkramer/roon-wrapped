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
  const { importSocket, syncLoom } = await import(
    pathToFileURL(path.resolve("collector/import.mjs"))
  );
  await new Promise((resolve) => server.listen(socket, resolve));
  await assert.rejects(importSocket(socket), /disconnected/);
  const n = async (name) =>
    (await pool.query("SELECT count(*)::int AS n FROM " + name)).rows[0].n;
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
  assert.equal(await n("plays"), 110);
  rows.splice(0, 2);
  await importSocket(socket);
  assert.equal(await n("plays"), 108);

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
  assert.equal(await n("plays"), 108);
  assert.equal(await trackCount("Revised"), 0);
  await importSocket(socket);
  assert.equal(await n("import_stage"), 0);
  assert.equal(await trackCount("Revised"), 1);
  assert.equal(await n("plays"), 108);

  const sockets = process.env.LOOM_SOCKETS;
  try {
    process.env.LOOM_SOCKETS = JSON.stringify([socket]);
    assert.equal(await syncLoom(), true);
    rows.length = 0;
    await assert.rejects(importSocket(socket), /empty history/);
    assert.equal(await syncLoom(), false);
    assert.equal(await n("plays"), 108);
    process.env.LOOM_SOCKETS = "[]";
    assert.equal(await syncLoom(), false);
  } finally {
    if (sockets === undefined) delete process.env.LOOM_SOCKETS;
    else process.env.LOOM_SOCKETS = sockets;
  }
  console.log(
    "Passed PostgreSQL interruption, resume, verified append, duplicate timestamps, full reconciliation and read failure checks.",
  );
} finally {
  server.close();
  await pool?.end();
  await db.query("DROP SCHEMA " + ns + " CASCADE");
  await db.end();
  await fs.rm(dir, { recursive: true, force: true });
}
