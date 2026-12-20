import { randomUUID } from "node:crypto";
import { SubmissionError } from "./submission.mjs";
import { syncStatus } from "./sync.mjs";
import { timeZone } from "./timezone.mjs";

export function activeScan(job) {
  return ["queued", "running", "paused"].includes(job?.state);
}

// One durable request shared by Admin and the collector. Only a deliberate
// manual request can supersede an interrupted nightly pass.
export async function queueScan(db, { mode, date = null, visibleAlbums = [] }) {
  const job = {
    id: randomUUID(),
    source: date ? "nightly" : "manual",
    date,
    mode,
    state: "queued",
    visibleAlbums,
    total: 0,
    done: 0,
    tagged: 0,
    failed: 0,
    empty: 0,
    startedAt: null,
    finishedAt: null,
  };
  const result = await db.query(
    `INSERT INTO metadata AS previous(key, body) VALUES ('genreJob',$1)
      ON CONFLICT(key) DO UPDATE SET body=excluded.body
      WHERE (previous.body->>'state' IN ('complete','error')
          OR (previous.body->>'source'='nightly' AND
             (previous.body->>'state'='paused' OR previous.body->>'date'<$2::text)))
        AND ($2::text IS NULL OR previous.body->>'date' IS DISTINCT FROM $2)
      RETURNING body`,
    [job, date],
  );
  return result.rows[0]?.body;
}

export async function genreScanRequest(db, input) {
  const meta = db
    ? Object.fromEntries(
        (
          await db.query(
            "SELECT key,body FROM metadata WHERE key IN ('syncState','genreJob','historyProvider')",
          )
        ).rows.map(({ key, body }) => [key, body]),
      )
    : {};
  if (input.action === "genreScan") {
    const { reason } = genreStatus(meta, !!db);
    if (reason) throw new SubmissionError(409, reason);
    const { mode, visibleAlbums = [] } = input;
    if (
      !["unknown", "all"].includes(mode) ||
      (mode === "all" && input.confirmAll !== true) ||
      !Array.isArray(visibleAlbums) ||
      visibleAlbums.length > 12 ||
      visibleAlbums.some((id) => typeof id !== "string" || id.length > 4096)
    )
      throw new SubmissionError(
        400,
        "Choose a scan and confirm a full rescan.",
      );
    // Hints only affect ordering. The collector builds the eligible list
    // itself from the corrected play history of the paired Roon Server.
    const job = await queueScan(db, {
      mode,
      visibleAlbums: visibleAlbums.filter((id) =>
        /^[^/]{1,128}\/[1-9]\d{0,31}$/.test(id),
      ),
    });
    if (!job)
      throw new SubmissionError(409, "A genre scan is already in progress.");
    meta.genreJob = job;
  }
  return genreStatus(meta, !!db);
}

export function genreStatus(meta, live) {
  const schedule = meta.syncState?.genreSchedule;
  const reason = !live
    ? "Genre scans need a connected Roon installation. This demo uses sample data."
    : (meta.historyProvider ?? "Loom") !== "Loom"
      ? "Genre scans need album identifiers from Loom history."
      : !schedule
        ? "Waiting for the updated collector to report its genre schedule."
        : !schedule.enabled
          ? "Genre scans are disabled. Check the collector’s metadata setting and Loom reader."
          : null;
  const job = meta.genreJob;
  const { connected, playing, quietSeconds } = syncStatus(meta.syncState);
  const { visibleAlbums, date, ...progress } = job ?? {};
  return {
    enabled: !reason,
    reason: reason ?? undefined,
    connected,
    playing,
    quietSeconds,
    nightlyStart: schedule?.start ?? null,
    timeZone,
    job: job ? progress : null,
  };
}
