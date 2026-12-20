// Imported after tests/album-metadata-storage.mjs isolates the PG socket.
import assert from "node:assert/strict";
import { createAdmin } from "../server/admin.mjs";
import { registerView } from "../server/sync.mjs";
import { queueScan } from "../server/genre-scan.mjs";
import {
  pauseInterruptedScan,
  pendingManual,
  recoverGenres,
} from "../collector/genre-recovery.mjs";
import { readGenres } from "../collector/genre-worker.mjs";
import { submit } from "./admin-storage.mjs";

export async function checkScans({
  pool,
  putMeta,
  getMeta,
  schema,
  dataset,
  saveBatch,
}) {
  const core = "recovery";
  const key = (n) => core + "/" + n;
  const rows = Array.from({ length: 7 }, (_, i) => ({
    source: "Loom",
    profile: "Sam",
    track: "Song " + i,
    trackId: key(100 + i),
    id: "check-" + i,
    albumId: key(i + 1),
    album: "Album " + i,
    genre: i === 5 ? "Soul" : "Unknown",
    at: "2026-01-0" + (i + 1) + "T12:00:00Z",
  }));
  await saveBatch("plays", rows);
  await pool.query("ALTER TABLE album_info DROP COLUMN genre_scan_id");
  await schema();
  await pool.query(`INSERT INTO album_info(key,genres) VALUES
    ('recovery/1','[]'),('recovery/2','["Jazz"]'),('recovery/3','["Unknown"]')`);
  const changes = [{ kind: "genre", target: key(4), genre: "Pop" }];
  await pool.query(
    "INSERT INTO wrapped_corrections(version,changes) VALUES(1,$1)",
    [JSON.stringify(changes)],
  );
  await putMeta("syncState", {
    connected: true,
    seenAt: Date.now(),
    state: "idle",
    genreSchedule: { enabled: true, playing: false, start: "03:00" },
  });
  const handle = createAdmin({
    pool,
    report: async () => assert.fail("Status read rebuilt history"),
    invalidate() {},
  });
  const status = async () => submit(handle, { action: "genreStatus" });
  const scan = (mode, patch = {}, code = 200) =>
    submit(handle, { action: "genreScan", mode, ...patch }, code);
  assert.equal((await status()).nightlyStart, "03:00");
  await scan("all", {}, 400);
  await scan("unknown", { visibleAlbums: Array(13).fill("a") }, 400);
  assert.equal(await getMeta("genreJob"), undefined);
  // A crash between reserving a night and opening the reader cannot block
  // future nights or prevent an explicit manual request.
  await queueScan(pool, { date: "2026-01-30", mode: "unknown" });
  await pauseInterruptedScan();
  assert.equal((await status()).job.state, "paused");
  await queueScan(pool, { date: "2026-01-31", mode: "unknown" });
  assert.equal((await status()).job.state, "queued");
  await registerView(pool, {
    action: "open",
    seq: 1,
    id: "1".repeat(32),
    visibleAlbums: [key(1)],
  });
  const options = {
    core,
    date: "2026-02-01",
    manualId: null,
    shouldYield: () => false,
  };
  const checked = [];
  const answer = (replies) => async (params) =>
    readGenres(
      params,
      async (run) =>
        run({
          core,
          async albumDetails(id) {
            checked.push(id);
            const genres = replies[id];
            if (genres === null) return null;
            assert.ok(Array.isArray(genres), "Unexpected album " + id);
            return { key: id, status: "Loaded", genres };
          },
        }),
      async () => {},
    );
  const tags = async () => {
    const data = await dataset();
    return rows.map(({ id }) => data.rows.find((r) => r.id === id).genre);
  };
  // Pre-existing tags, history genres and the household's override stay out.
  // Visible album first, followed by newest plays. Include legacy empties.
  assert.equal(
    await recoverGenres(
      options,
      answer({ 1: ["Folk"], 3: ["Rock"], 5: null, 7: [] }),
    ),
    4,
  );
  assert.deepEqual(checked, ["1", "7", "5", "3"]);
  let job = (await status()).job;
  assert.deepEqual(
    [job.done, job.total, job.tagged, job.failed, job.empty, job.state],
    [4, 4, 2, 1, 1, "complete"],
  );
  assert.ok(!("visibleAlbums" in job));
  assert.deepEqual(await tags(), [
    "Folk",
    "Jazz",
    "Rock",
    "Pop",
    "Unknown",
    "Soul",
    "Unknown",
  ]);
  assert.equal(await recoverGenres(options, answer({})), 0);
  // One night later, failed lookups retry but confirmed empty tags rest.
  assert.equal(
    await recoverGenres(
      { ...options, date: "2026-02-02" },
      answer({ 5: null }),
    ),
    1,
  );
  assert.deepEqual(checked.splice(4), ["5"]);
  const queued = await Promise.all([
    scan("unknown", { visibleAlbums: [key(5), key(8888)] }, [200, 409]),
    scan("unknown", { visibleAlbums: [key(5), key(8888)] }, [200, 409]),
  ]);
  assert.equal(queued.filter((r) => r.job).length, 1);
  const manualId = pendingManual((await status()).job);
  assert.ok(manualId);
  assert.equal(
    await recoverGenres({ ...options, date: "2026-02-03" }, answer({})),
    0,
  );
  const manual = { ...options, date: null, manualId };
  let paused = false;
  await recoverGenres(
    { ...manual, shouldYield: () => paused },
    async ({ keys, record }) => {
      assert.deepEqual(keys, [key(5), key(7)]);
      await record(keys[0], ["Indie"], "tagged");
      paused = true;
    },
  );
  job = (await status()).job;
  assert.deepEqual([job.state, job.done, job.total], ["paused", 1, 2]);
  const queue = await getMeta("genreQueue");
  assert.deepEqual(queue.items, [key(5), key(7)]);
  assert.equal(queue.offset, 0);
  assert.ok(!("items" in job));
  await scan("all", { confirmAll: true }, 409);
  await schema();
  await putMeta("syncState", {
    ...(await getMeta("syncState")),
    seenAt: Date.now(),
  });
  await recoverGenres(manual, answer({ 7: ["Classical"] }));
  // Restarting and updating the heartbeat must reuse the original queue.
  assert.deepEqual(await getMeta("genreQueue"), queue);
  job = (await status()).job;
  assert.deepEqual(
    [job.state, job.done, job.total, job.tagged],
    ["complete", 2, 2, 2],
  );
  assert.deepEqual(await tags(), [
    "Folk",
    "Jazz",
    "Rock",
    "Pop",
    "Indie",
    "Soul",
    "Classical",
  ]);
  // An explicit full rescan can refresh good tags. An empty or failed
  // response cannot destroy them. Simulate collector death after one write.
  const full = (await scan("all", { confirmAll: true })).job;
  const rescan = { ...manual, manualId: full.id };
  await recoverGenres(rescan, async ({ keys, record }) => {
    assert.equal(keys[0], key(1));
    await record(keys[0], [], "empty");
  });
  await pool.query(
    `UPDATE metadata SET body=body || '{"state":"running"}' WHERE key='genreJob'`,
  );
  await pauseInterruptedScan();
  assert.equal((await status()).job.state, "paused");
  const partial = await getMeta("genreQueue");
  await recoverGenres(
    rescan,
    answer({
      2: ["Blues"],
      3: null,
      4: [],
      5: ["Indie"],
      6: null,
      7: [],
    }),
  );
  job = (await status()).job;
  assert.deepEqual(await getMeta("genreQueue"), partial);
  assert.deepEqual(
    [job.done, job.total, job.empty, job.failed, job.tagged],
    [7, 7, 3, 2, 2],
  );
  assert.deepEqual(await tags(), [
    "Folk",
    "Blues",
    "Rock",
    "Pop",
    "Indie",
    "Soul",
    "Classical",
  ]);
  const failed = (await scan("all", { confirmAll: true })).job;
  await assert.rejects(
    recoverGenres({ ...manual, manualId: failed.id }, async () => {
      throw Error("reader offline");
    }),
    /reader offline/,
  );
  assert.equal((await status()).job.state, "error");
  // A large backlog must survive a night ending halfway through. The
  // second pass should only request the remaining editions once.
  const backlog = Array.from({ length: 1500 }, (_, i) => ({
    ...rows[0],
    id: "bulk-" + i,
    albumId: key(i + 1000),
  }));
  await saveBatch("plays", backlog);
  const visited = new Set();
  const batch = async ({ keys, record, shouldYield }) => {
    for (const album of keys) {
      if (shouldYield()) break;
      assert.ok(!visited.has(album));
      visited.add(album);
      await record(album, ["Soul"], "tagged");
    }
  };
  assert.equal(
    await recoverGenres(
      {
        ...options,
        date: "2026-02-04",
        shouldYield: () => visited.size >= 600,
      },
      batch,
    ),
    600,
  );
  assert.equal((await status()).job.state, "paused");
  assert.equal(
    await recoverGenres({ ...options, date: "2026-02-05" }, batch),
    900,
  );
  assert.equal(visited.size, 1500);
  assert.equal((await status()).job.state, "complete");
  assert.equal(
    await recoverGenres({ ...options, date: "2026-02-06" }, batch),
    0,
  );
  assert.deepEqual(
    (await pool.query("SELECT changes FROM wrapped_corrections")).rows[0]
      .changes,
    changes,
  );
  assert.deepEqual(
    (
      await pool.query(
        "SELECT body FROM plays WHERE id LIKE 'check-%' ORDER BY id",
      )
    ).rows.map((r) => r.body),
    rows,
  );
  await putMeta("historyProvider", "Roon History");
  assert.equal((await status()).enabled, false);
  await scan("unknown", {}, 409);
  console.log(
    "Passed 1,500-album recovery across two nights, manual confirmation, duplicate requests, interruption and tag safety",
  );
}
