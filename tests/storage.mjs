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
  const { importSocket } = await import(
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
  await importSocket(socket);
  assert.equal(await n("plays"), 104);
  assert.equal(await n("import_stage"), 0);
  console.log(
    "Passed PostgreSQL interruption, resume, duplicate-timestamp preservation and repeat import checks.",
  );
} finally {
  server.close();
  await pool?.end();
  await db.query("DROP SCHEMA " + ns + " CASCADE");
  await db.end();
  await fs.rm(dir, { recursive: true, force: true });
}
