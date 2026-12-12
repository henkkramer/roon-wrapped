// Standalone integration check. Run with node tests/album-metadata-storage.mjs.
// PostgreSQL has no network and its data only lives in this temporary container.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, chmod, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { albumWork, enrichAlbums } from "../collector/album-metadata.mjs";
import { household, householdStore } from "../server/household.mjs";

const docker = promisify(execFile);
const dir = await mkdtemp("/tmp/wrapped-albums-");
const socket = dir + "/pg";
let container, db;
try {
  await mkdir(socket);
  // The outer directory remains private to this process's user.
  await chmod(socket, 0o777);
  container = (
    await docker("docker", [
      "run",
      "--detach",
      "--rm",
      "--pull=never",
      "--network=none",
      "--user",
      "postgres",
      "--tmpfs",
      "/tmp:rw,size=192m",
      "--mount",
      "type=bind,src=" + socket + ",dst=/test",
      "postgres:16-alpine",
      "sh",
      "-ec",
      "initdb -U postgres -A trust -D /tmp/pg >/dev/null; exec postgres -D /tmp/pg -c listen_addresses='' -k /test",
    ])
  ).stdout.trim();
  delete process.env.DATABASE_URL;
  Object.assign(process.env, {
    PGHOST: socket,
    PGUSER: "postgres",
    PGDATABASE: "postgres",
    PGPORT: "5432",
  });
  db = await import("../server/db.mjs");
  assert.equal(new pg.Client(db.pool.options).host, socket);
  for (let i = 0; ; i++) {
    try {
      await db.pool.query("SELECT 1");
      break;
    } catch (e) {
      if (i >= 100) throw e;
      await delay(100);
    }
  }
  await verify(db);
  console.log(
    "Album schema, isolated batches, refresh and retry checks passed",
  );
} finally {
  await db?.pool.end();
  if (container) await docker("docker", ["stop", container]);
  await rm(dir, { recursive: true, force: true });
}

async function verify({ pool, schema, saveBatch, putMeta, dataset }) {
  await schema();
  // Simulate the upgrade from the previous release, then a second startup.
  await pool.query("ALTER TABLE album_tracklists DROP COLUMN details");
  await schema();
  const books = householdStore(pool);
  const memory = (title) => ({
    id: "one",
    title,
    text: "Note",
    day: "2024-06-01",
    profile: null,
    attachment: null,
  });
  const edit = (version, note) =>
    household(books, null, "scrapbook", "family", {
      version,
      value: [memory(note)],
    });
  const concurrent = await Promise.allSettled([
    edit(0, "Day"),
    edit(0, "Night"),
  ]);
  assert.equal(concurrent.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(
    concurrent.find((x) => x.status === "rejected").reason.status,
    409,
  );
  await edit(1, "After");
  await assert.rejects(edit(1, "Lost"), { status: 409 });
  await schema();
  assert.deepEqual(
    (await household(householdStore(pool), null, "scrapbook", "family")).value,
    [memory("After")],
  );
  const rows = Array.from({ length: 10 }, (_, i) => ({
    id: String(i),
    trackId: "core/1" + i,
    albumId: "core/" + (i + 1),
    source: "Loom",
  }));
  await saveBatch("plays", [
    ...rows,
    { ...rows[0], id: "11", trackId: "core/2" },
    { ...rows[0], id: "12", source: "Other", albumId: "core/11" },
  ]);
  await pool.query(
    "INSERT INTO album_info(key,genres) VALUES('core/1','[\"Jazz\"]'),('core/2','[]')",
  );
  const first = await albumWork(pool);
  const { genreChecks } = await dataset();
  assert.equal(genreChecks.size, 10);
  assert.equal(genreChecks.get("core/1"), 1);
  assert.equal(genreChecks.get("core/2"), 0);
  assert.equal(genreChecks.get("core/3"), null);
  assert.equal(first.length, 10);
  assert.equal(first.filter((t) => t.tracks).length, 8);
  assert.deepEqual(
    first.find((t) => t.key === "core/1"),
    { key: "core/1", tracks: true, genres: false },
  );
  assert.deepEqual(
    first.find((t) => t.key === "core/2"),
    { key: "core/2", tracks: true, genres: false },
  );
  const reader = {
    core: "core",
    albumDetails: async (key) => ({
      key,
      status: "Loaded",
      missingTracks: key === "2",
      discs: 1,
      lengthSeconds: 200,
      genres: ["Soul"],
      tracks: [
        { key: "10", albumKey: key, title: "Side A", number: 1, length: 110 },
        { key: "2", albumKey: key, title: "Side B", number: 2, length: 90 },
      ],
    }),
  };
  await enrichAlbums(pool, reader, first);
  const genres = async (key) =>
    (await pool.query("SELECT genres FROM album_info WHERE key=$1", [key]))
      .rows[0]?.genres;
  assert.deepEqual(await genres("core/1"), ["Jazz"]);
  assert.deepEqual(await genres("core/2"), ["Soul"]);
  const get = async (key) =>
    (await pool.query("SELECT * FROM album_tracklists WHERE key=$1", [key]))
      .rows[0];
  const good = await get("core/1");
  assert.equal(good.status, "verified");
  assert.equal(good.source, "Loom");
  assert.equal(good.expected, 2);
  assert.deepEqual(
    good.tracks.map((t) => t.trackId),
    ["core/10", "core/2"],
  );
  const partial = await get("core/2");
  assert.equal(partial.status, "incomplete");
  assert.equal(partial.tracks, null);
  assert.equal(partial.verified, null);
  await assert.rejects(
    pool.query("UPDATE album_tracklists SET expected=1 WHERE key='core/1'"),
    { code: "23514" },
  );
  const second = await albumWork(pool);
  assert.equal(second.length, 2);
  assert.ok(second.every((t) => t.tracks && !t.genres));
  await enrichAlbums(pool, reader, second);
  assert.deepEqual(await albumWork(pool), []);
  await pool.query(
    "UPDATE album_tracklists SET checked=now()-interval '2 days'",
  );
  const retry = await albumWork(pool);
  assert.deepEqual(
    retry.map((t) => t.key),
    ["core/2"],
  );
  await enrichAlbums(
    pool,
    { core: "core", albumDetails: async () => null },
    retry,
  );
  assert.equal((await get("core/2")).status, "unavailable");
  await pool.query(
    "UPDATE album_tracklists SET checked=now()-interval '31 days' WHERE key='core/1'",
  );
  const refresh = await albumWork(pool);
  assert.deepEqual(
    refresh.map((t) => t.key),
    ["core/1"],
  );
  await assert.rejects(
    enrichAlbums(
      pool,
      {
        core: "core",
        albumDetails: async () => {
          throw Error("Lost connection");
        },
      },
      refresh,
    ),
    /Lost connection/,
  );
  const after = await get("core/1");
  assert.equal(after.status, "unavailable");
  assert.deepEqual(after.tracks, good.tracks);
  assert.deepEqual(after.verified, good.verified);
  assert.equal(after.expected, good.expected);
  assert.deepEqual(await albumWork(pool), []);
  await pool.query(
    "UPDATE album_tracklists SET checked=now()-interval '2 days'",
  );
  assert.equal((await albumWork(pool)).length, 2);
  await putMeta("historyProvider", "Other");
  assert.deepEqual(await albumWork(pool), []);
  await putMeta("historyProvider", "Loom");
  await putMeta("libraryIndex", { core: "core", albums: ["core/81"] });
  const newWork = await albumWork(pool);
  const owned = newWork.find((w) => w.key === "core/81");
  assert.deepEqual(owned, { key: "core/81", tracks: true, genres: false });
  const indexed = {
    core: "core",
    albumDetails: async (key) => ({
      ...(await reader.albumDetails(key)),
      title: "Unplayed",
      artist: "Musicians",
      inLibrary: true,
      added: "17 April 2021",
      credited: [{ key: "3", name: "Guest", role: "Drums" }],
    }),
  };
  await enrichAlbums(pool, indexed, [owned]);
  assert.deepEqual(await genres("core/81"), ["Soul"]);
  await saveBatch("plays", [
    {
      id: "fixture",
      at: "2024-01-02T00:00:00Z",
      source: "Loom",
      albumId: "core/1",
      trackId: "core/10",
    },
  ]);
  const snapshot = await dataset();
  assert.equal(snapshot.catalog.get("core/81").added, "2021-04-17");
  assert.equal(snapshot.catalog.get("core/81").seconds, 200);
  assert.equal(snapshot.catalog.get("core/81").credits[0].role, "Drums");
  await putMeta("historyProvider", "Roon History");
  const official = await dataset();
  assert.equal(official.genreChecks.size, 0);
  assert.equal(official.catalog.has("core/81"), false);
  assert.match(official.libraryNotice, /edition IDs/);
  await putMeta("historyProvider", "Loom");
  assert.equal(
    snapshot.rows.some((r) => r.albumId === "core/81"),
    false,
  );
  await putMeta("libraryIndex", { core: "core", albums: ["core/1"] });
  assert.equal((await dataset()).catalog.has("core/81"), false);
}
