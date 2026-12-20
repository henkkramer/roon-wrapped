import { randomUUID } from "node:crypto";
import { syncStatus } from "./sync.mjs";
import { timeZone } from "./timezone.mjs";

export function activeScan(job) {
  return ["queued", "running", "paused"].includes(job?.state);
}

// One durable request shared by Admin and the collector. Only a deliberate
// manual request can supersede an interrupted nightly pass.
export async function queueMetadataScan(db, key, mode, date, initial) {
  const job = {
    id: randomUUID(),
    source: date ? "nightly" : "manual",
    date,
    mode,
    state: "queued",
    total: 0,
    done: 0,
    ...initial,
    failed: 0,
    startedAt: null,
    finishedAt: null,
  };
  const result = await db.query(
    `INSERT INTO metadata AS previous(key, body) VALUES ($3,$1)
      ON CONFLICT(key) DO UPDATE SET body=excluded.body
      WHERE (previous.body->>'state' IN ('complete','error')
          OR (previous.body->>'source'='nightly' AND
             (previous.body->>'state'='paused' OR previous.body->>'date'<$2::text)))
        AND ($2::text IS NULL OR previous.body->>'date' IS DISTINCT FROM $2)
      RETURNING body`,
    [job, date, key],
  );
  return result.rows[0]?.body;
}

export async function scanMetadata(db, key) {
  if (!db) return {};
  const result = await db.query(
    "SELECT key,body FROM metadata WHERE key IN ('syncState','backgroundPaused',$1,'historyProvider')",
    [key],
  );
  return Object.fromEntries(result.rows.map(({ key, body }) => [key, body]));
}

export function scanStatus(meta, live, schedule, job, name) {
  const reason = !live
    ? `${name} scans need a connected Roon installation. This demo uses sample data.`
    : (meta.historyProvider ?? "Loom") !== "Loom"
      ? `${name} scans need album identifiers from Loom history.`
      : !schedule
        ? `Waiting for the updated collector to report its ${name.toLowerCase()} schedule.`
        : !schedule.enabled
          ? `${name} scans are disabled. Check the collector’s metadata setting and Loom reader.`
          : null;
  const { connected, playing, quietSeconds } = syncStatus(meta.syncState);
  const { visibleAlbums, date, ...progress } = job ?? {};
  return {
    enabled: !reason,
    reason: reason ?? undefined,
    connected,
    playing,
    quietSeconds,
    backgroundPaused: meta.backgroundPaused === true,
    nightlyStart: schedule?.start ?? null,
    timeZone,
    job: job ? progress : null,
  };
}
