// Imported only after the standalone storage runner selects its temporary PG socket.
import assert from "node:assert/strict";
import { createAdmin } from "../server/admin.mjs";
import { recoverArtwork } from "../collector/artwork.mjs";
import { saveCover } from "../collector/enrich.mjs";
import { submit } from "./admin-storage.mjs";

export async function checkArtwork({
  pool,
  putMeta,
  getMeta,
  schema,
  dataset,
  saveBatch,
}) {
  await schema();
  const core = "covers";
  const rows = ["old-key", "existing", null, "override-me", "archived-key"].map(
    (image, i) => ({
      source: "Loom",
      id: "cover-" + i,
      albumId: core + "/" + (i + 1),
      trackId: core + "/" + (i + 110),
      image,
      artist: "Test quartet",
      album: "Vol. " + (i + 1),
      track: "Example",
      at: "2026-03-10T08:30:00Z",
      profile: "Sam",
    }),
  );
  await putMeta("historyProvider", "Loom");
  await putMeta("syncState", {
    connected: true,
    seenAt: Date.now(),
    state: "idle",
    artSchedule: { enabled: true, playing: false, start: "03:00" },
  });
  await saveBatch("plays", rows.slice(0, 4));
  await pool.query("INSERT INTO play_archive(id,body) VALUES($1,$2)", [
    rows[4].id,
    rows[4],
  ]);
  const saved = {
    status: "saved",
    mime: "image/jpeg",
    bytes: Buffer.from([255, 216, 255]),
  };
  await saveCover("existing", saved);
  const changes = (await pool.query("SELECT changes FROM wrapped_corrections"))
    .rows[0].changes;
  changes.unshift({
    kind: "artwork",
    target: "covers/4",
    source: "covers/2",
    image: "existing",
  });
  await pool.query("UPDATE wrapped_corrections SET changes=$1", [
    JSON.stringify(changes),
  ]);
  const handle = createAdmin({
    pool,
    report: async () => assert.fail("Status rebuilt history"),
    invalidate() {},
  });
  const status = async () => submit(handle, { action: "artStatus" });
  const scan = (mode, patch = {}, code = 200) =>
    submit(handle, { action: "artScan", mode, ...patch }, code);
  assert.equal((await status()).nightlyStart, "03:00");
  await scan("all", {}, 400);
  assert.equal(await getMeta("artJob"), undefined);
  const calls = [],
    details = [];
  let offline = false;
  const mocks = {
    pause: async () => {},
    fetchImage: async (_service, key) => {
      calls.push(key);
      if (offline) return { status: "failed" };
      if (key === "old-key") return { status: "notFound" };
      assert.ok(["new-key", "archived-key"].includes(key));
      return saved;
    },
    open: async (run) =>
      run({
        core,
        albumDetails: async (key) => {
          details.push(key);
          return {
            key,
            status: "Loaded",
            image: key === "1" ? "new-key" : null,
          };
        },
      }),
  };
  const nightly = { core, date: "2026-04-03", shouldYield: () => false };
  assert.equal(await recoverArtwork(nightly, mocks), 3);
  assert.deepEqual(calls, ["old-key", "new-key", "archived-key"]);
  assert.deepEqual(details, ["1", "3"]);
  assert.equal(await recoverArtwork(nightly, mocks), 0);
  assert.equal(
    await recoverArtwork({ ...nightly, date: "2026-04-04" }, mocks),
    0,
  );
  const covers = async () => {
    const { artwork } = await dataset();
    return rows.map(({ albumId }) => artwork.get(albumId).image);
  };
  const expected = [
    "new-key",
    "existing",
    undefined,
    "existing",
    "archived-key",
  ];
  assert.deepEqual(await covers(), expected);
  // A retry skips cached images and the manual choice. No nightly cooldown.
  const retry = await scan("missing");
  await scan("missing", {}, 409);
  assert.equal(
    await recoverArtwork(
      { ...nightly, date: null, manualId: retry.job.id },
      mocks,
    ),
    1,
  );
  assert.deepEqual(details, ["1", "3", "3"]);
  // A full refresh that fails halfway through can resume, and even a total
  // image outage must leave working covers and all original plays untouched.
  const full = await scan("all", { confirmAll: true });
  offline = true;
  details.length = 0;
  const manual = { ...nightly, date: null, manualId: full.job.id };
  assert.equal(
    await recoverArtwork(
      { ...manual, shouldYield: () => details.length === 2 },
      mocks,
    ),
    1,
  );
  assert.equal((await status()).job.state, "paused");
  const queue = await getMeta("artQueue");
  assert.equal(queue.offset, 0);
  assert.equal(queue.items.length, 4);
  assert.ok(queue.items.every((a) => !("album" in a) && !("artist" in a)));
  assert.equal(await recoverArtwork(manual, mocks), 3);
  assert.deepEqual(await getMeta("artQueue"), queue);
  const { job } = await status();
  assert.equal(job.state, "complete");
  assert.equal(job.done, 4);
  assert.ok(!details.includes("4"));
  assert.deepEqual(await covers(), expected);
  assert.deepEqual(
    (await pool.query("SELECT changes FROM wrapped_corrections")).rows[0]
      .changes,
    changes,
  );
  assert.deepEqual(
    (
      await pool.query(
        "SELECT body FROM plays WHERE id LIKE 'cover-%' UNION ALL SELECT body FROM play_archive WHERE id LIKE 'cover-%' ORDER BY 1",
      )
    ).rows
      .map((r) => r.body)
      .sort((a, b) => a.id.localeCompare(b.id)),
    rows,
  );
  // A new manual cover invalidates the paused queue before any further read.
  const pending = await scan("missing");
  const resume = { ...manual, manualId: pending.job.id };
  details.length = 0;
  await recoverArtwork(
    { ...resume, shouldYield: () => details.length > 0 },
    mocks,
  );
  assert.deepEqual(details, ["3"]);
  assert.equal((await status()).job.state, "paused");
  await pool.query(
    "UPDATE wrapped_corrections SET version=version+1, changes=$1",
    [JSON.stringify([{ ...changes[0], target: "covers/3" }, ...changes])],
  );
  assert.equal(await recoverArtwork(resume, mocks), 0);
  assert.deepEqual(details, ["3"]);
  assert.deepEqual((await getMeta("artQueue")).items, []);
  assert.equal((await status()).job.state, "complete");
  console.log(
    "Passed missing and full artwork scans, archived image recovery, pause, resume and manual cover safety",
  );
}
