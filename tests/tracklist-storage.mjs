// Loaded by the isolated PostgreSQL runner after selecting its private socket.
import assert from "node:assert/strict";
import { createAdmin } from "../server/admin.mjs";
import { submit } from "./admin-storage.mjs";
import { getMeta, putMeta, saveBatch, schema } from "../server/db.mjs";
import { queueTrackScan } from "../server/tracklist-scan.mjs";
import { songKey } from "../server/track-review.mjs";
import { enrichAlbums } from "../collector/album-metadata.mjs";
import {
  pauseInterruptedTracklists,
  recoverTracklists,
} from "../collector/tracklist-recovery.mjs";

export async function checkTracklists(pool) {
  const core = "editions";
  const key = (n) => core + "/" + n;
  const played = [1, 3, 4].map((n) => ({
    source: "Loom",
    id: "edition-" + n,
    profile: "Sam",
    albumId: key(n),
    trackId: key(n * 10 + 1),
    track: "Intro",
    artist: "Example",
    album: "Record " + n,
    at: "2026-03-10T08:30:00Z",
  }));
  await putMeta("historyProvider", "Loom");
  await putMeta("syncState", {
    connected: true,
    seenAt: Date.now(),
    state: "idle",
    trackSchedule: { enabled: true, playing: false, start: "03:00" },
  });
  const handle = createAdmin({
    pool,
    report: async () => assert.fail("Status read rebuilt history"),
    invalidate() {},
  });
  const request = (mode, extra = {}, code = 200) =>
    submit(handle, { action: "trackScan", mode, ...extra }, code);
  const initial = await submit(handle, { action: "trackStatus" });
  assert.equal(initial.nightlyStart, "03:00");
  assert.equal(initial.enabled, true);
  await request("all", {}, 400);
  await request("invalid", {}, 400);
  assert.equal(await getMeta("trackJob"), undefined);
  await saveBatch("plays", [played[0], played[2]]);
  await pool.query("INSERT INTO play_archive(id,body) VALUES($1,$2)", [
    played[1].id,
    played[1],
  ]);
  const changes = [
    { kind: "albums", target: key(2), sources: [key(1)], album: "Main" },
    {
      kind: "track",
      source: songKey(played[2]),
      target: key(5),
      album: "Corrected",
      artist: "Example",
      albumOnly: true,
    },
    {
      kind: "inactive",
      rule: { kind: "albums", target: key(9), sources: [key(10)] },
    },
  ];
  const updateGroups = () =>
    pool.query(
      `INSERT INTO wrapped_corrections(version,changes) VALUES(1,$1)
     ON CONFLICT(singleton) DO UPDATE SET version=wrapped_corrections.version+1, changes=excluded.changes`,
      [JSON.stringify(changes)],
    );
  await updateGroups();
  const status = () => getMeta("trackJob");
  const edition = async (n) =>
    (await pool.query("SELECT * FROM album_tracklists WHERE key=$1", [key(n)]))
      .rows[0];
  const album = (id, count = 2, missingTracks = false) => ({
    key: id,
    title: "Record " + id,
    status: "Loaded",
    discs: 2,
    missingTracks,
    trackCount: 2,
    tracks: ["Intro", "Encore"].slice(0, count).map((title, i) => ({
      key: id + (i + 1),
      title,
      albumKey: id,
      number: 1,
      disc: i + 1,
    })),
  });
  const calls = [];
  const run = (when, responses = {}, limit = Infinity) => {
    calls.length = 0;
    return recoverTracklists(
      {
        core,
        ...(typeof when === "string" ? { date: when } : { manualId: when.id }),
        shouldYield: () => calls.length > limit,
      },
      async (read) =>
        read({
          core,
          albumDetails: async (id, tracks) => {
            assert.equal(tracks, true);
            calls.push(id);
            return Object.hasOwn(responses, id) ? responses[id] : album(id);
          },
        }),
      async () => {},
    );
  };
  // An unplayed main is unavailable. Playback interrupts the first sibling
  // request before it can modify that edition or advance the durable cursor.
  const date = "2026-05-01";
  await queueTrackScan(pool, { mode: "missing", date });
  await pauseInterruptedTracklists();
  assert.equal((await status()).state, "paused");
  assert.equal(await run(date, { 2: null }, 1), 1);
  assert.deepEqual(calls, ["2", "1"]);
  const queue = await getMeta("trackQueue");
  let job = await status();
  assert.deepEqual(
    [job.done, job.total, job.failed, job.state],
    [1, 4, 1, "paused"],
  );
  assert.equal((await edition(2)).status, "unavailable");
  assert.equal((await edition(2)).track_scan_id, job.id);
  assert.equal(await edition(1), undefined);
  assert.equal(await edition(4), undefined);
  // Simulate collector death after the first checkpoint.
  await pool.query(
    `UPDATE metadata SET body=body || '{"state":"running"}' WHERE key='trackJob'`,
  );
  await schema();
  await pauseInterruptedTracklists();
  assert.equal((await status()).state, "paused");
  assert.equal(await run(date, { 3: album("3", 2, true) }), 3);
  assert.deepEqual(calls, ["1", "3", "5"]);
  assert.deepEqual(await getMeta("trackQueue"), queue);
  job = await status();
  assert.deepEqual(
    [job.state, job.done, job.verified, job.incomplete, job.failed],
    ["complete", 4, 2, 1, 1],
  );
  assert.equal(await run(date), 0);
  assert.equal(await run("2026-05-02"), 1);
  assert.deepEqual(calls, ["2"]);
  const prior = await edition(2);
  assert.deepEqual(
    prior.tracks.map((t) => t.disc),
    [1, 2],
  );
  assert.equal(prior.track_group, (await edition(1)).track_group);
  assert.ok(prior.track_group);
  assert.equal(await run("2026-05-03"), 0);

  // The missing-only manual request bypasses cooldown. A shorter partial
  // must not erase choices or certify the album's listening order.
  const missing = (await request("missing")).job;
  await request("missing", {}, 409);
  assert.equal(await run("2026-05-04"), 0);
  assert.equal(await run(missing, { 3: album("3", 1, true) }), 1);
  assert.deepEqual(calls, ["3"]);
  const partial = await edition(3);
  assert.equal(partial.verified, null);
  assert.equal(partial.details.partialTracks.length, 2);

  const full = (await request("all", { confirmAll: true })).job;
  assert.equal(await run(full, { 2: null, 3: null }), 4);
  const old = await edition(2);
  assert.deepEqual(old.tracks, prior.tracks);
  assert.deepEqual(old.verified, prior.verified);
  assert.deepEqual((await edition(3)).details, partial.details);
  assert.equal(await run("2026-05-04"), 2);
  assert.deepEqual(calls.sort(), ["2", "3"]);
  assert.equal((await edition(3)).details.partialTracks, undefined);
  assert.equal(await run("2026-05-05"), 0);

  // Changing Main schedules both previously verified editions. Adding a
  // sibling while paused invalidates the old queue and checks the new group.
  changes.unshift({
    kind: "regroup",
    target: key(2),
    main: key(1),
    members: [key(1), key(2)],
    before: [key(1), key(2)],
    album: "New main",
  });
  await updateGroups();
  assert.equal(await run("2026-05-06", {}, 1), 1);
  assert.deepEqual(calls, ["1", "2"]);
  const updated = await edition(1);
  assert.notEqual(updated.track_group, prior.track_group);
  changes.unshift({
    kind: "albums",
    target: key(1),
    sources: [key(6)],
    album: "New main",
  });
  await updateGroups();
  assert.equal(await run("2026-05-06"), 3);
  assert.deepEqual(calls, ["1", "2", "6"]);
  assert.equal(await run("2026-05-07"), 0);
  const refreshed = await edition(1);
  assert.notEqual(refreshed.track_group, updated.track_group);
  assert.equal(refreshed.track_group, (await edition(6)).track_group);

  // Daytime enrichment must not reset scan flags or trigger redundant work.
  await enrichAlbums(pool, { core, albumDetails: async (id) => album(id) }, [
    { key: key(1), tracks: true },
  ]);
  assert.equal((await edition(1)).track_scan_id, refreshed.track_scan_id);
  assert.equal(await run("2026-05-08"), 0);
  assert.deepEqual(
    (await pool.query("SELECT changes FROM wrapped_corrections")).rows[0]
      .changes,
    changes,
  );
  assert.deepEqual(
    (
      await pool.query(
        `SELECT body FROM plays WHERE id LIKE 'edition-%'
     UNION ALL SELECT body FROM play_archive WHERE id LIKE 'edition-%'`,
      )
    ).rows
      .map((r) => r.body)
      .sort((a, b) => a.id.localeCompare(b.id)),
    played,
  );
  console.log(
    "Passed tracklist recovery, interrupted groups, retries, changed Main and manual cache safety",
  );
}
