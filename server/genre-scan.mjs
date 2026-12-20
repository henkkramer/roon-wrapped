import { SubmissionError } from "./submission.mjs";
import {
  queueMetadataScan,
  scanMetadata,
  scanStatus,
} from "./metadata-scan.mjs";
export { activeScan } from "./metadata-scan.mjs";

export async function queueScan(db, { mode, date = null, visibleAlbums = [] }) {
  return queueMetadataScan(db, "genreJob", mode, date, {
    visibleAlbums,
    tagged: 0,
    empty: 0,
  });
}

export async function genreScanRequest(db, input) {
  const meta = await scanMetadata(db, "genreJob");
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
  return scanStatus(
    meta,
    live,
    meta.syncState?.genreSchedule,
    meta.genreJob,
    "Genre",
  );
}
