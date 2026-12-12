import { pool, schema, saveBatch, getMeta, putMeta } from "../server/db.mjs";
import { official, inspectBrowse } from "./official.mjs";
import { syncLoom } from "./import.mjs";
import { managedHistory } from "./managed.mjs";
import { observer } from "./observe.mjs";
import { digest } from "./loom.mjs";
import { collectorSettings, scheduleReads } from "./schedule.mjs";
import { enrich, cacheArt } from "./enrich.mjs";
const settings = collectorSettings();
await schema();
const lock = await pool.connect();
const leader = await lock.query("SELECT pg_try_advisory_lock(28476212) AS ok");
if (!leader.rows[0].ok)
  throw Error("A collector is already active for this database");
let core = null,
  poll = null,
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
  history: updateHistory,
  async metadata(options) {
    await enrich(options).catch((e) => console.error("Metadata:", e.message));
    if (!options.shouldYield())
      await cacheArt(core?.services.RoonApiImage, options);
  },
});
function persist() {
  reads.observe([...zones.values()].some((z) => z.state === "playing"));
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
async function updateHistory() {
  let officialHistory = false;
  try {
    if (core) {
      const browse = core.services.RoonApiBrowse,
        verdict = await inspectBrowse(browse).catch((error) => ({
          supported: false,
          reason: "Browse history unavailable: " + error.message,
        }));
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
          await client.query(
            "DELETE FROM plays WHERE body->>'source'='Roon History'",
          );
          let page = verdict.history,
            offset = 0;
          const total = page.list.count;
          if (!Number.isInteger(total) || total < 1)
            throw Error("Missing official history total");
          while (offset < total) {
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
            if (offset < total)
              page = await new Promise((ok, fail) =>
                browse.load(
                  { ...verdict.base, offset, count: 100 },
                  (e, result) => (e ? fail(Error(String(e))) : ok(result)),
                ),
              );
          }
          if (offset !== total) throw Error("Official history count changed");
          const missing = await client.query(
            "SELECT 1 FROM plays GROUP BY body->>'profileId' HAVING count(*) FILTER(WHERE body->>'source'='Loom')>count(*) FILTER(WHERE body->>'source'='Roon History') LIMIT 1",
          );
          if (missing.rowCount)
            throw Error(
              "Official history does not cover the known per-profile history",
            );
          await client.query(
            "INSERT INTO metadata VALUES('historyProvider',to_jsonb('Roon History'::text)) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
          );
          await client.query("COMMIT");
        } catch (e) {
          await client.query("ROLLBACK");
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
        );
        await putMeta("loom", status);
        return !!status && !status.includes("history pending:");
      }
      await syncLoom();
    }
  } catch (e) {
    await putMeta("loom", "History sync: " + e.message);
    console.error(e.message);
  }
}
function start(c) {
  core = c;
  const session = ++generation;
  seen.reset();
  zones.clear();
  const t = c.services.RoonApiTransport;
  const merge = (arr) => {
    for (const z of arr || []) zones.set(z.zone_id, z);
  };
  t.subscribe_zones((kind, msg) => {
    if (session !== generation) return;
    if (kind === "Subscribed") {
      zones.clear();
      merge(msg.zones);
    } else if (kind === "Changed") {
      merge(msg.zones_added);
      merge(msg.zones_changed);
      for (const id of msg.zones_removed || []) zones.delete(id);
      for (const z of msg.zones_seek_changed || []) {
        const old = zones.get(z.zone_id);
        if (old?.now_playing) old.now_playing.seek_position = z.seek_position;
      }
    } else {
      seen.reset();
      zones.clear();
      return;
    }
    persist();
  });
  clearInterval(poll);
  let polling = false;
  poll = setInterval(() => {
    if (polling) return;
    polling = true;
    t.get_zones((e, msg) => {
      polling = false;
      if (session !== generation) return;
      if (e) {
        seen.reset();
        return;
      }
      zones.clear();
      merge(msg.zones);
      persist();
    });
  }, 10000);
}
await setStatus("Waiting for Roon extension authorization.");
official({
  stateDir: process.env.STATE_DIR || ".state",
  status: setStatus,
  connected: start,
  disconnected: () => {
    core = null;
    generation++;
    clearInterval(poll);
    seen.reset();
    zones.clear();
    void setStatus("Disconnected from Roon Server. Reconnecting…");
  },
});
console.log(
  `Read schedule: history after activity at ${settings.historyMs / 60000} min intervals, ` +
    (settings.metadataMs
      ? `up to ${settings.limit} albums per ${settings.metadataMs / 60000} min while idle.`
      : "metadata and artwork paused."),
);
setInterval(() => {
  void reads.tick().catch((e) => console.error("Background read:", e.message));
}, 10000);
