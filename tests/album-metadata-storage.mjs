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
  const { checkLive } = await import("./live-storage.mjs");
  await checkLive(db.pool, dir, container);
  await verify(db);
  await checkMissingMains(db.pool);
  await checkHistory(db.pool);
  await verifyGenreChecks(db);
  const { checkScans } = await import("./genre-scan-storage.mjs");
  await checkScans(db);
  const { checkArtwork } = await import("./artwork-storage.mjs");
  await checkArtwork(db);
  const { checkTracklists } = await import("./tracklist-storage.mjs");
  await checkTracklists(db.pool);
  await verifySnapshots(db.pool);
  console.log(
    "Album schema, isolated batches, refresh and retry checks passed",
  );
} finally {
  await db?.pool.end();
  if (container) await docker("docker", ["stop", container]);
  await rm(dir, { recursive: true, force: true });
}

async function checkMissingMains(pool) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const main = "core/800",
      other = "core/801",
      inactive = "core/802";
    await db.query(`
      INSERT INTO play_archive(id,body) VALUES
        ('old-main','{"id":"old-main","albumId":"core/800","source":"Loom"}'),
        ('old-other','{"id":"old-other","albumId":"core/802","source":"Loom"}');
      INSERT INTO plays(id,body) VALUES
        ('visible','{"id":"visible","albumId":"core/801","image":"visible","source":"Loom"}');
      INSERT INTO album_tracklists(key,source,status,checked)
      VALUES ('core/800','Loom','unavailable',now()-interval '25 hours')
    `);
    const byDemand = () =>
      albumWork(db, { albums: true, artwork: ["visible"] });
    assert.deepEqual(await byDemand(), [{ key: other, tracks: true }]);
    await db.query(
      "INSERT INTO wrapped_corrections(version,changes) VALUES (3,$1)",
      [
        JSON.stringify([
          {
            kind: "regroup",
            target: other,
            before: [main, other],
            members: [main, other],
            main,
          },
          { kind: "albums", target: other, sources: [main] },
          {
            kind: "inactive",
            rule: { kind: "albums", target: inactive, sources: ["core/803"] },
          },
        ]),
      ],
    );
    const work = [{ key: main, tracks: true }];
    assert.deepEqual(
      (await byDemand()).map((w) => w.key),
      [main, other],
    );
    const get = async () =>
      (await db.query("SELECT * FROM album_tracklists WHERE key=$1", [main]))
        .rows[0];
    const refresh = (result) =>
      enrichAlbums(
        db,
        { core: "core", albumDetails: async () => result },
        work,
      );
    const partial = {
      key: "800",
      status: "Loaded",
      title: "Double album",
      discs: 2,
      missingTracks: true,
      tracks: [
        { key: "8021", albumKey: "800", disc: 2, number: 1, title: "Bonus" },
      ],
    };
    await refresh(partial);
    const bonus = [
      { trackId: "core/8021", disc: 2, number: 1, title: "Bonus" },
    ];
    const saved = await get();
    assert.equal(saved.verified, null);
    assert.equal(saved.tracks, null);
    assert.deepEqual(saved.details.partialTracks, bonus);
    assert.deepEqual(
      (await byDemand()).map((w) => w.key),
      [other],
    );
    await refresh(null);
    await refresh({ ...partial, tracks: [] });
    assert.deepEqual((await get()).details.partialTracks, bonus);
    const overdue = async () =>
      db.query(
        "UPDATE album_tracklists SET checked=now()-interval '25 hours' WHERE key=$1",
        [main],
      );
    await overdue();
    assert.deepEqual((await byDemand()).slice(0, 1), work);
    await refresh({
      ...partial,
      missingTracks: false,
      trackCount: 2,
      tracks: [
        ...partial.tracks,
        { key: "8011", albumKey: "800", disc: 1, number: 1, title: "Opening" },
      ],
    });
    const good = await get();
    assert.ok(good.verified);
    assert.deepEqual(
      good.tracks.map((t) => t.disc),
      [1, 2],
    );
    assert.equal(good.details.partialTracks, undefined);
    await refresh(partial);
    await overdue();
    const after = await get();
    assert.deepEqual(after.tracks, good.tracks);
    assert.deepEqual(after.details, good.details);
    assert.equal(after.status, "incomplete");
  } finally {
    await db.query("ROLLBACK");
    db.release();
  }
}

async function verifyGenreChecks({
  pool,
  saveBatch,
  dataset,
  putMeta,
  schema,
}) {
  await putMeta("historyProvider", "Loom");
  const keys = ["core/501", "core/502", "core/503", "core/504"];
  await saveBatch(
    "plays",
    keys.map((key, i) => ({
      id: "genre-" + i,
      albumId: key,
      trackId: "core/9" + i,
      genre: "Unknown",
      source: "Loom",
    })),
  );
  await pool.query(
    `INSERT INTO album_info(key,genres,genre_status) VALUES
      ('core/501','[]','empty'), ('core/502','[]','failed'),
      ('core/503','["Pop"]','tagged'), ('core/504','["Unknown"]',NULL)`,
  );
  await schema();
  const status = async () => {
    const { genreStatus, genreChecks } = await dataset();
    assert.equal(genreChecks.get("core/504"), 0);
    return keys.map((key) => genreStatus.get(key));
  };
  const expected = ["empty", "failed", "tagged", "legacy"];
  assert.deepEqual(await status(), expected);
  // Daytime tracklist results must leave each cached genre status intact.
  await enrichAlbums(
    pool,
    {
      core: "core",
      albumDetails: async (key) => ({
        key,
        status: "Loaded",
        genres: ["Ambient"],
      }),
    },
    keys.map((key) => ({ key, tracks: true })),
  );
  assert.deepEqual(await status(), expected);
  const { rows } = await dataset();
  assert.equal(rows.find((r) => r.id === "genre-2").genre, "Pop");
  assert.equal(rows.find((r) => r.id === "genre-1").genre, "Unknown");
}
async function verify({ pool, schema, saveBatch, getMeta, putMeta, dataset }) {
  const fullWork = () => albumWork(pool, { albums: true });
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
    image: "cover-" + (i + 1),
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
  const first = await fullWork();
  const visible = { artwork: ["cover-8"] };
  assert.deepEqual(await albumWork(pool, visible), []);
  const tagsOnly = await albumWork(pool, { genres: true, ...visible });
  assert.deepEqual(tagsOnly, []);
  const tracksOnly = await albumWork(pool, { albums: true, ...visible });
  assert.equal(tracksOnly.length, 10);
  assert.equal(tracksOnly[0].key, "core/8");
  assert.ok(tracksOnly.every((t) => t.tracks && !t.genres));
  const synced = Date.UTC(2025, 11, 12, 14);
  await putMeta("syncState", { lastSyncedAt: synced });
  const { genreChecks, tagCheckedAt, lastSyncedAt } = await dataset();
  assert.equal(lastSyncedAt, synced);
  const recent = await pool.query(
    "SELECT max(checked) AS latest FROM album_info",
  );
  assert.equal(tagCheckedAt, recent.rows[0].latest.getTime());
  assert.equal(genreChecks.size, 10);
  assert.equal(genreChecks.get("core/1"), 1);
  assert.equal(genreChecks.get("core/2"), 0);
  assert.equal(genreChecks.get("core/3"), null);
  assert.equal(first.length, 10);
  assert.ok(first.every((t) => t.tracks));
  assert.equal(new Set(first.map((t) => t.key)).size, first.length);
  assert.equal(first[0].key, "core/1");
  assert.deepEqual(
    first.find((t) => t.key === "core/1"),
    { key: "core/1", tracks: true },
  );
  assert.deepEqual(
    first.find((t) => t.key === "core/2"),
    { key: "core/2", tracks: true },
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
  assert.deepEqual(await genres("core/2"), []);
  assert.equal(await genres("core/3"), undefined);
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
  const second = await fullWork();
  assert.equal(second.length, 4);
  assert.ok(second.every((t) => t.tracks && !t.genres));
  assert.deepEqual(second, first.slice(6));
  await enrichAlbums(pool, reader, second);
  assert.deepEqual(await fullWork(), []);
  await pool.query(
    "UPDATE album_tracklists SET checked=now()-interval '2 days'",
  );
  const retry = await fullWork();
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
  const refresh = await fullWork();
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
  assert.deepEqual(await fullWork(), []);
  await pool.query(
    "UPDATE album_tracklists SET checked=now()-interval '2 days'",
  );
  assert.equal((await fullWork()).length, 2);
  await putMeta("historyProvider", "Other");
  assert.deepEqual(await fullWork(), []);
  await putMeta("historyProvider", "Loom");
  await putMeta("libraryIndex", { core: "core", albums: ["core/81"] });
  assert.deepEqual(await albumWork(pool, { genres: true }), []);
  const newWork = await fullWork();
  const owned = newWork.find((w) => w.key === "core/81");
  assert.deepEqual(owned, { key: "core/81", tracks: true });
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
  assert.equal(await genres("core/81"), undefined);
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

  // Verified editions without a title remain usable for track order. Allow a
  // day for the missing title to appear before trying that edition again.
  await pool.query("UPDATE album_tracklists SET checked=now()");
  assert.deepEqual(await fullWork(), []);
  await pool.query(
    "UPDATE album_tracklists SET checked=now()-interval '2 days' WHERE key='core/3'",
  );
  await saveBatch("plays", [{ ...rows[0], id: "new", albumId: "core/90" }]);
  const pending = await fullWork();
  assert.deepEqual(
    pending.map((w) => w.key),
    ["core/90", "core/3"],
  );
  await enrichAlbums(pool, reader, pending);
  assert.equal((await get("core/3")).status, "verified");
  assert.equal((await get("core/3")).details, null);
  assert.deepEqual(await fullWork(), []);

  // A library lookup failed before any history was imported for that album.
  // Its first play must not trigger an immediate second lookup.
  await putMeta("libraryIndex", { core: "core", albums: ["core/91"] });
  await enrichAlbums(
    pool,
    { core: "core", albumDetails: async () => null },
    await fullWork(),
  );
  assert.equal((await get("core/91")).status, "unavailable");
  await saveBatch("plays", [{ ...rows[0], id: "newer", albumId: "core/91" }]);
  assert.deepEqual(await fullWork(), []);
  await pool.query(
    "UPDATE album_tracklists SET checked=now()-interval '2 days' WHERE key='core/91'",
  );
  assert.deepEqual(await fullWork(), [{ key: "core/91", tracks: true }]);
  await putMeta("historyProvider", "Other");
  assert.deepEqual(await fullWork(), []);
  const { enrich } = await import("../collector/enrich.mjs");
  process.env.LOOM_BIN = "fixture";
  process.env.ROON_CORE_ID = "core";
  const calls = [];
  let playing = false;
  const shouldYield = () => playing;
  const open = async (consume) => {
    calls.push("open");
    return consume({
      core: "core",
      async libraryKeys(check) {
        calls.push("index");
        assert.equal(check, shouldYield);
        if (calls.filter((c) => c === "index").length === 1) {
          playing = true;
          throw Object.assign(Error("Paused"), { code: "SYNC_PAUSED" });
        }
        return ["core/1"];
      },
      async albumDetails(key, tracks) {
        calls.push([key, tracks]);
        return reader.albumDetails(key);
      },
    });
  };
  const request = (options) =>
    enrich({ limit: 1, shouldYield, ...options }, open);
  assert.equal(await request({ albums: true }), 0); // Other provider
  await putMeta("historyProvider", "Loom");
  assert.equal(await request({ artwork: ["cover-1"] }), 0);
  assert.equal(await request({ albums: true, limit: 0 }), 0);
  assert.deepEqual(calls, []);
  assert.equal(await request({ genres: true }), 0);
  assert.deepEqual(calls, []);
  const before = await getMeta("libraryIndex");
  await assert.rejects(request({ albums: true }), { code: "SYNC_PAUSED" });
  assert.deepEqual(await getMeta("libraryIndex"), before);
  assert.equal(await request({ albums: true }), 0);
  playing = false;
  assert.equal(await request({ albums: true }), 2);
  assert.deepEqual((await getMeta("libraryIndex")).albums, ["core/1"]);
  assert.equal(await request({ albums: true, genres: true }), 0);
  assert.deepEqual(calls, ["open", "index", "open", "index", ["91", true]]);
  await checkArtworkQueue(pool, saveBatch);
}

async function checkArtworkQueue(pool, saveBatch) {
  // Only SDK rows in this fixture. A missing image must be skipped on the
  // next batch, even when several observations reference the same cover.
  const { cacheArt } = await import("../collector/enrich.mjs");
  process.env.ROON_HOST = "127.0.0.1";
  await saveBatch(
    "segments",
    ["a", "a", "b", "c", "d", "hidden"].map((image, i) => ({
      image,
      id: "segment" + i,
    })),
  );
  const calls = [];
  const service = {
    get_image(key, _options, done) {
      calls.push(key);
      if (key === "a") return done(Error("missing"));
      done(null, "image/jpeg", Buffer.from([255, 216, 255]));
    },
  };
  const visible = {
    limit: 2,
    artwork: ["unknown", "a", "a", "b", "c", "d"],
    shouldYield: () => false,
  };
  assert.equal(await cacheArt(service, { ...visible, artwork: [] }), 0);
  assert.equal(
    await cacheArt(service, { ...visible, artwork: ["unknown"] }),
    0,
  );
  assert.deepEqual(calls, []);
  assert.equal(await cacheArt(service, { ...visible, limit: 1 }), 1);
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(
    await cacheArt(service, {
      ...visible,
      shouldYield: () => calls.length >= 3,
    }),
    1,
  );
  assert.deepEqual(calls, ["a", "b", "c"]);
  assert.equal(await cacheArt(service, visible), 1);
  assert.equal(await cacheArt(service, visible), 0);
  assert.deepEqual(calls, ["a", "b", "c", "d"]);
  assert.equal(
    (await pool.query("SELECT count(*)::int AS n FROM art_misses")).rows[0].n,
    1,
  );
}

async function checkHistory(pool) {
  const { managedHistory } = await import("../collector/managed.mjs");
  const profiles = ["a", "b", "c"].map((id) => ({ id, name: "Person " + id }));
  const play = {
    title: "Shared track",
    trackKey: "12",
    playedAt: "2026-03-04T11:00:00Z",
    secondsPlayed: 30,
  };
  const open = (id, fn) =>
    fn({
      core: "test",
      profileId: id ?? "b",
      profile: "Person " + (id ?? "b"),
      profiles,
      total: 1,
      get: async () => [play],
    });
  for (let i = 0; i < 2; i++) {
    const result = await managedHistory("test", {
      open,
      pause: async () => {},
    });
    assert.doesNotMatch(result, /pending/);
    const rows = await pool.query(
      "SELECT body->>'profileId' AS profile FROM plays WHERE body->>'trackId'='test/12' ORDER BY 1",
    );
    assert.deepEqual(
      rows.rows.map((r) => r.profile),
      ["a", "b", "c"],
    );
  }
}

// Exercise JSONB key reordering, compressed play detail and concurrent saves.
async function verifySnapshots(pool) {
  const { snapshotStore, snapshots } = await import("../server/snapshots.mjs");
  const { prepare } = await import("../server/core.mjs");
  const { batch } = await import("./crates-fixture.mjs");
  const view = { profile: "Alex", year: "2024", genre: "Jazz", month: "2" };
  const make = (rows) => prepare({ rows, asOf: "2024-11-30" });
  const a = make(batch("River", "2024-02-09", [1]));
  const b = make(batch("River", "2024-02-09", [1, 2]));
  const store = snapshotStore(pool);
  const save = (data) =>
    snapshots(store, data, view, { action: "save", revision: data.revision });
  const before = (await save(a)).items[0].id;
  const after = (await save(b)).items[0].id;
  const result = await snapshots(snapshotStore(pool), b, view, {
    action: "compare",
    before,
    after,
  });
  assert.equal(result.totals.entered, 1);
  assert.equal(result.rows[0].after.track, "River song 2");
  const pending = await Promise.allSettled(
    Array.from({ length: 12 }, () => save(a)),
  );
  assert.equal(pending.filter((r) => r.status === "fulfilled").length, 10);
  assert.equal((await store.list()).length, 12);
  assert.ok(await store.remove(before));
  assert.equal((await store.list()).length, 11);
}
