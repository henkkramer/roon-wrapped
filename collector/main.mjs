import { lockHistory } from "../server/archive.mjs";
import { pool, schema, saveBatch, getMeta, putMeta } from "../server/db.mjs";
import { official, inspectBrowse } from "./official.mjs";
import { syncLoom, checkSync } from "./import.mjs";
import { managedHistory } from "./managed.mjs";
import { observer } from "./observe.mjs";
import { digest } from "./loom.mjs";
import { collectorSettings, scheduleReads } from "./schedule.mjs";
import { enrich, cacheArt } from "./enrich.mjs";
import { pauseInterruptedArtwork, recoverArtwork } from "./artwork.mjs";
import { activeArtwork } from "../server/artwork.mjs";
import {
  pauseInterruptedScan,
  pendingManual,
  recoverGenres,
} from "./genre-recovery.mjs";
const settings = collectorSettings();
await schema();
const lock = await pool.connect();
const leader = await lock.query("SELECT pg_try_advisory_lock(28476212) AS ok");
if (!leader.rows[0].ok)
  throw Error("A collector is already active for this database");
await pauseInterruptedScan();
await pauseInterruptedArtwork();
let core = null,
  subscribed = false,
  generation = 0;
const seen = observer(),
  zones = new Map();
let writes = Promise.resolve();
const setStatus = (msg) => {
  console.log(msg);
  return putMeta("official", msg).catch((e) => console.error(e.message));
};
let coverage = (await getMeta("coverage")) || [];
const reads = scheduleReads(settings, {
  initial: await getMeta("syncState"),
  save: (snapshot) => putMeta("syncState", snapshot),
  history: updateHistory,
  metadata: enrich,
  recover: process.env.LOOM_BIN
    ? (options) => recoverGenres({ ...options, core: core?.core_id })
    : undefined,
  artwork: (options) => cacheArt(core?.services.RoonApiImage, options),
  recoverArtwork: (options) =>
    recoverArtwork({
      ...options,
      core: core?.core_id,
      service: core?.services.RoonApiImage,
    }),
});

// Keep the database listener responsive while a reader is between pages
// or profiles. A close notification must be able to interrupt the active job.
let readingViews = false,
  queued = false;
async function pollDemand() {
  queued = true;
  if (readingViews) return;
  readingViews = true;
  try {
    do {
      queued = false;
      const { rows } = await pool.query(
        "SELECT key,body FROM metadata WHERE key IN ('syncViews','genreJob','artJob')",
      );
      const { syncViews, genreJob, artJob } = Object.fromEntries(
        rows.map(({ key, body }) => [key, body]),
      );
      reads.setViews(syncViews);
      reads.setManualScan(pendingManual(genreJob));
      reads.setArtworkScan(
        artJob?.source === "manual" && activeArtwork(artJob) ? artJob.id : null,
      );
      void reads.tick().catch((e) => console.error("Sync:", e.message));
    } while (queued);
  } catch (e) {
    reads.setViews({});
    console.error("Dashboard status:", e.message);
  } finally {
    readingViews = false;
  }
}
lock.on("error", () => {
  console.error("Lost collector database lock");
  process.exit(1);
});
lock.on("notification", () => void pollDemand());
await lock.query("LISTEN wrapped_sync");

function persist() {
  reads
    .observe([...zones.values()].some((z) => z.state === "playing"))
    ?.catch((e) => console.error("Playback status:", e.message));
  const value = seen.update(zones);
  writes = writes
    .then(async () => {
      if (value.updates.length) await saveBatch("segments", value.updates);
      if (value.coverage) {
        const last = coverage.at(-1);
        if (last && last.end === value.coverage.start)
          last.end = value.coverage.end;
        else coverage.push(value.coverage);
        await putMeta("coverage", coverage);
      }
    })
    .catch((e) => console.error("Observation store:", e.message));
}
async function updateHistory(options) {
  const check = () => checkSync(options.shouldYield);
  check();
  let officialHistory = false;
  try {
    if (core) {
      const browse = core.services.RoonApiBrowse,
        verdict = await inspectBrowse(browse, check).catch((error) => {
          if (error.code === "SYNC_PAUSED") throw error;
          return {
            supported: false,
            reason: "Browse history unavailable: " + error.message,
          };
        });
      check();
      officialHistory = verdict.supported;
      await setStatus(
        core.display_name +
          " · " +
          (verdict.reason || "Verified per-profile history fields"),
      );
      if (verdict.supported) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          // Browse has stable play IDs. Preserve its previous snapshot until
          // the replacement is verified and committed in the same transaction.
          await lockHistory(client);
          await client.query(
            "INSERT INTO play_archive(id,body) SELECT id,body FROM plays WHERE body->>'source'='Roon History' ON CONFLICT(id) DO NOTHING",
          );
          await client.query(
            "DELETE FROM plays WHERE body->>'source'='Roon History'",
          );
          let page = verdict.history,
            offset = 0;
          const total = page.list.count;
          if (!Number.isInteger(total) || total < 1)
            throw Error("Missing official history total");
          while (offset < total) {
            check();
            if (
              !page.items.length ||
              page.list.count !== total ||
              !page.items.every(verdict.usable)
            )
              throw Error("Incomplete official history");
            const batch = page.items.map((r) => ({
              id: digest([core.core_id, r.profile_id, r.play_id]),
              trackId: core.core_id + "/" + r.track_id,
              track: r.title,
              artist: r.artist || "Unknown artist",
              album: r.album || "Unknown album",
              genre: r.genre || "Unknown",
              release: r.release_year || null,
              image: r.image_key || null,
              profileId: r.profile_id,
              profile: r.profile_name || r.profile_id,
              at: new Date(r.played_at).toISOString(),
              seconds: r.seconds_played ?? null,
              zone: r.zone_id || null,
              source: "Roon History",
              interval: false,
            }));
            await client.query(
              "INSERT INTO plays SELECT x->>'id',x FROM jsonb_array_elements($1::jsonb) x",
              [JSON.stringify(batch)],
            );
            offset += batch.length;
            check();
            if (offset < total)
              page = await new Promise((ok, fail) =>
                browse.load(
                  { ...verdict.base, offset, count: 100 },
                  (e, result) => (e ? fail(Error(String(e))) : ok(result)),
                ),
              );
          }
          if (offset !== total) throw Error("Official history count changed");
          await client.query(
            "DELETE FROM play_archive a USING plays p WHERE a.id=p.id AND p.body->>'source'='Roon History'",
          );
          const missing = await client.query(
            "SELECT 1 FROM (SELECT body FROM plays UNION ALL SELECT body FROM play_archive) history GROUP BY body->>'profileId' HAVING count(*) FILTER(WHERE body->>'source'='Loom')>count(*) FILTER(WHERE body->>'source'='Roon History') LIMIT 1",
          );
          if (missing.rowCount)
            throw Error(
              "Official history does not cover the known per-profile history",
            );
          await client.query(
            "INSERT INTO metadata VALUES('historyProvider',to_jsonb('Roon History'::text)) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
          );
          check();
          await client.query("COMMIT");
        } catch (e) {
          await client.query("ROLLBACK");
          if (e.code === "SYNC_PAUSED") throw e;
          officialHistory = false;
          await setStatus("Using Loom history: " + e.message);
        } finally {
          client.release();
        }
        if (officialHistory) {
          await putMeta("loom", "Official history imported");
          return true;
        }
      }
    }
    if (!officialHistory) {
      if (
        process.env.LOOM_BIN &&
        !JSON.parse(process.env.LOOM_SOCKETS || "[]").length
      ) {
        const status = await managedHistory(
          core?.core_id || process.env.ROON_CORE_ID,
          options,
        );
        await putMeta("loom", status);
        return !!status && !status.includes("history pending:");
      }
      return await syncLoom(options);
    }
  } catch (e) {
    if (e.code === "SYNC_PAUSED") throw e;
    await putMeta("loom", "History sync: " + e.message);
    console.error(e.message);
    return false;
  }
}
function resetSubscription() {
  subscribed = false;
  reads
    .disconnect()
    .catch((e) => console.error("Connection status:", e.message));
  seen.reset();
  zones.clear();
  void pollDemand();
}
function start(c) {
  core = c;
  const session = ++generation;
  resetSubscription();
  const t = c.services.RoonApiTransport;
  const merge = (arr) => {
    for (const z of arr || []) zones.set(z.zone_id, z);
  };
  t.subscribe_zones((kind, msg) => {
    if (session !== generation) return;
    if (kind === "Subscribed") {
      zones.clear();
      merge(msg.zones);
      subscribed = true;
      void setStatus(c.display_name + " · Listening for zone changes");
    } else if (kind === "Changed" && subscribed) {
      merge(msg.zones_added);
      merge(msg.zones_changed);
      for (const id of msg.zones_removed || []) zones.delete(id);
      for (const z of msg.zones_seek_changed || []) {
        const old = zones.get(z.zone_id);
        if (old?.now_playing) old.now_playing.seek_position = z.seek_position;
      }
    } else {
      resetSubscription();
      return;
    }
    persist();
    if (kind === "Subscribed") void pollDemand();
  });
}
await setStatus("Waiting for Roon extension authorization.");
official({
  stateDir: process.env.STATE_DIR || ".state",
  status: setStatus,
  connected: start,
  disconnected: () => {
    core = null;
    generation++;
    resetSubscription();
    void setStatus("Disconnected from Roon Server. Reconnecting…");
  },
});
console.log(
  "Read-only zone subscription. History on dashboard demand. " +
    (settings.nightMinutes
      ? "Nightly reconciliation enabled."
      : "Nightly reconciliation disabled."),
);
// Sample the subscribed state locally. No zone polling requests go to Roon.
setInterval(() => {
  if (subscribed) persist();
}, 10000);
setInterval(() => void pollDemand(), 5000);
await pollDemand();
