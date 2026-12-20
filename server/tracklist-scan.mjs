import { SubmissionError } from "./submission.mjs";
import {
  queueMetadataScan,
  scanMetadata,
  scanStatus,
} from "./metadata-scan.mjs";
export { activeScan } from "./metadata-scan.mjs";

export async function queueTrackScan(db, { mode, date = null }) {
  return queueMetadataScan(db, "trackJob", mode, date, {
    verified: 0,
    incomplete: 0,
  });
}

export async function trackScanRequest(db, input) {
  const meta = await scanMetadata(db, "trackJob");
  if (input.action === "trackScan") {
    const { reason } = trackStatus(meta, !!db);
    if (reason) throw new SubmissionError(409, reason);
    if (
      !["missing", "all"].includes(input.mode) ||
      (input.mode === "all" && input.confirmAll !== true)
    )
      throw new SubmissionError(
        400,
        "Choose a scan and confirm a full rescan.",
      );
    const job = await queueTrackScan(db, { mode: input.mode });
    if (!job)
      throw new SubmissionError(
        409,
        "A tracklist scan is already in progress.",
      );
    meta.trackJob = job;
  }
  return trackStatus(meta, !!db);
}

export function trackStatus(meta, live) {
  return scanStatus(
    meta,
    live,
    meta.syncState?.trackSchedule,
    meta.trackJob,
    "Tracklist",
  );
}
