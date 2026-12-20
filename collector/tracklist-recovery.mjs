import { setTimeout as delay } from "node:timers/promises";
import { basis, dayMs } from "../server/core.mjs";
import { dataset, getMeta, pool } from "../server/db.mjs";
import { activeScan, queueTrackScan } from "../server/tracklist-scan.mjs";
import { orderedTracks, saveTracks } from "./album-metadata.mjs";
import { openReader } from "./enrich.mjs";
import { SyncPaused } from "./import.mjs";
import { digest } from "./loom.mjs";
import { scanQueue } from "./scan-queue.mjs";

const valid = (key, core) =>
  typeof key === "string" &&
  key.startsWith(core + "/") &&
  /^[1-9]\d*$/.test(key.slice(core.length + 1));

// Start from corrected history, including archived plays. Add every active
// group member separately, even a Main with no plays of its own.
export function trackCandidates(data, attempts, job, core, now = Date.now()) {
  const members = new Map();
  for (const row of data.rows) {
    if (row.source !== "Loom" || !valid(row.albumId, core)) continue;
    const entry = members.get(row.albumId) ?? {
      plays: 0,
      priority: 0,
      group: null,
    };
    entry.plays++;
    members.set(row.albumId, entry);
  }
  for (const { target, sources } of data[basis].plan.groups.values()) {
    // The Main is significant, the order in which the other editions were
    // selected is not. Keep the queue compact even for large groups.
    const keys = [target, ...sources.toSorted()];
    const group = digest(keys);
    for (const key of keys) {
      if (!valid(key, core)) continue;
      members.set(key, {
        group,
        priority: key === target ? 2 : 1,
        plays: members.get(key)?.plays ?? 0,
      });
    }
  }
  const todo = [];
  for (const [key, { group, priority, plays }] of members) {
    const prev = attempts.get(key);
    const changed = (prev?.track_group ?? null) !== group;
    if (!changed && prev) {
      if (prev.track_scan_id === job.id) continue;
      if (job.mode !== "all" && prev.status === "verified") continue;
      // Incomplete editions rarely change overnight. An unavailable reader
      // can retry next night. Manual requests bypass this cooldown.
      if (
        job.source === "nightly" &&
        prev.track_scan_id &&
        prev.status === "incomplete" &&
        Number(prev.checked) > now - 7 * dayMs
      )
        continue;
    }
    todo.push({
      key,
      group,
      priority,
      plays,
      last: changed ? 0 : Number(prev?.checked) || 0,
    });
  }
  return todo
    .sort(
      (a, b) =>
        a.last - b.last ||
        b.priority - a.priority ||
        b.plays - a.plays ||
        a.key.localeCompare(b.key),
    )
    .map(({ key, group }) => ({ key, group }));
}

export async function pauseInterruptedTracklists() {
  await pool.query(`UPDATE metadata SET body=body || '{"state":"paused"}'::jsonb
    WHERE key='trackJob' AND (body->>'state'='running' OR
      (body->>'source'='nightly' AND body->>'state'='queued'))`);
}

async function start(date, manualId) {
  const job = await getMeta("trackJob");
  const pending = job?.source === "manual" && activeScan(job);
  if (manualId) return pending && job.id === manualId ? job : null;
  if (!date || pending) return null;
  if (job?.date === date) return activeScan(job) ? job : null;
  return queueTrackScan(pool, { mode: "missing", date });
}

async function save(job) {
  const result = await pool.query(
    "UPDATE metadata SET body=$1 WHERE key='trackJob' AND body->>'id'=$2",
    [job, job.id],
  );
  if (!result.rowCount) throw Error("Tracklist scan superseded");
}

export async function readTracklists(
  items,
  { core, shouldYield, record, open = openReader, pause = delay },
) {
  if (!items.length || shouldYield()) return;
  await open(
    async (reader) => {
      if (!core || reader.core !== core)
        throw Error("Tracklist reader connected to a different Roon Server");
      let failures = 0;
      for (const [index, item] of items.entries()) {
        if (shouldYield()) break;
        if (!valid(item.key, core)) throw Error("Invalid tracklist edition");
        if (index) {
          await pause(failures >= 3 ? 6000 : 1200);
          if (shouldYield()) break;
        }
        const id = item.key.slice(core.length + 1);
        const result = await reader.albumDetails(id, true);
        if (shouldYield()) break;
        const album =
          result?.key === id &&
          result.status === "Loaded" &&
          !result._incomplete
            ? result
            : null;
        const tracks = orderedTracks(core, id, album);
        await record(item, album, tracks);
        failures = album ? 0 : failures + 1;
      }
    },
    { shouldYield },
  );
}

export async function recoverTracklists(
  { date, manualId, core, shouldYield },
  open = openReader,
  pause = delay,
) {
  if (shouldYield()) return 0;
  const provider = (await getMeta("historyProvider")) ?? "Loom";
  if (provider !== "Loom" && !manualId) return 0;
  const job = await start(date, manualId);
  if (!job) return 0;
  const before = job.done;
  try {
    if (!core || provider !== "Loom")
      throw Error("Tracklist scan needs a paired Loom history");
    const items = await scanQueue("trackQueue", job, core, async () => {
      const { rows } = await pool.query(
        "SELECT key,status,checked,track_scan_id,track_group FROM album_tracklists",
      );
      return trackCandidates(
        await dataset(),
        new Map(rows.map((r) => [r.key, r])),
        job,
        core,
      );
    });
    job.startedAt ??= Date.now();
    job.total = job.done + items.length;
    job.state = "running";
    await save(job);
    await readTracklists(items, {
      core,
      shouldYield,
      open,
      pause,
      async record({ key, group }, album, tracks) {
        const status = tracks ? "verified" : album ? "incomplete" : "failed";
        const next = { ...job, done: job.done + 1, [status]: job[status] + 1 };
        const result = await saveTracks(pool, key, album, tracks, {
          job: next,
          group,
        });
        if (!result.rowCount) throw Error("Tracklist scan superseded");
        Object.assign(job, next);
      },
    });
    job.state = job.done === job.total ? "complete" : "paused";
    if (job.state === "complete") job.finishedAt = Date.now();
    await save(job);
    return job.done - before;
  } catch (error) {
    if (error.code === "SYNC_PAUSED" || shouldYield()) {
      job.state = "paused";
    } else {
      job.state = "error";
      job.finishedAt = Date.now();
    }
    await save(job);
    if (job.state === "paused") throw new SyncPaused();
    // The scheduler logs error messages. Reader errors can include a
    // fragment of a private payload, so only expose a generic failure.
    throw Error("Tracklist scan failed. Previously saved tracks were kept.", {
      cause: error,
    });
  }
}
