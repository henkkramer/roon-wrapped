import type { Snapshot, Sync, SyncTask } from "./events";
import { timeZone } from "./timezone";

const names = {
  history: "Listening history",
  albums: "Album details",
  genres: "Genres",
  tracklists: "Tracklists",
  artwork: "Artwork",
};
type ScanTask = "genres" | "tracklists" | "artwork";
export type Scans = Pick<Snapshot, ScanTask>;

function activity(task: SyncTask, status: Sync, scans?: Scans) {
  const scan =
    task === "history" || task === "albums" ? undefined : scans?.[task];
  const job = scan?.job;
  const waiting = status.pendingTasks?.includes(task);
  const known = status.connected && status.state !== "stale";
  // A cover requested by the current view can run independently of the
  // nightly artwork scan. Only show a running scan’s progress on an active row.
  const active =
    known &&
    (status.activeTask === task ||
      (status.activeTask === undefined && job?.state === "running"));
  const unfinished = job && ["running", "queued", "paused"].includes(job.state);
  const progress =
    job &&
    job.total > 0 &&
    (active ? job.state === "running" : unfinished || !waiting)
      ? job
      : null;
  let label = "Idle",
    tone = "idle";
  if (
    task !== "history" &&
    status.backgroundPaused &&
    (waiting || unfinished || active)
  ) {
    label = "Paused";
    tone = "pending";
  } else if (!known) {
    label = unfinished || waiting ? "Waiting" : "Unavailable";
  } else if (active) {
    label = "Syncing";
    tone = "active";
  } else if (waiting || unfinished) {
    label =
      status.playing || status.quietSeconds
        ? "Waiting for quiet"
        : job?.state === "paused"
          ? job.source === "nightly" && !waiting && scan?.nightlyStart
            ? "Next window · " + scan.nightlyStart
            : "Waiting"
          : "Queued";
    if (
      task === "history" &&
      status.historyReadyAt &&
      !status.playing &&
      !status.quietSeconds
    )
      label =
        "Queued for " +
        new Date(status.historyReadyAt).toLocaleTimeString("en-GB", {
          timeZone,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
    tone = "pending";
  } else if (scan?.enabled === false) {
    label = "Off";
  } else if (
    job?.state === "error" ||
    (task === "history" && status.historyFailed)
  ) {
    label = "Last check failed";
    tone = "error";
  } else if (job?.state === "complete") {
    label = "Scan complete";
  } else if (task === "history" && !status.lastSyncedAt) {
    label = "No sync yet";
  }
  return { label, tone, progress };
}

export function SyncActivity({
  status,
  scans,
}: {
  status: Sync;
  scans?: Scans;
}) {
  const order: SyncTask[] = [
    "history",
    "albums",
    "genres",
    "tracklists",
    "artwork",
  ];
  return (
    <ul className="sync-activity" aria-label="Sync activity">
      {order.map((task) => {
        const { label, tone, progress } = activity(task, status, scans);
        return (
          <li key={task} data-state={tone}>
            <div>
              <b>{names[task]}</b>
              <span>{label}</span>
            </div>
            {progress && (
              <div className="sync-progress">
                <small>
                  {progress.source === "nightly" ? "Nightly" : "Manual"} ·{" "}
                  {progress.done.toLocaleString("en-GB")} of{" "}
                  {progress.total.toLocaleString("en-GB")}
                </small>
                <progress
                  max={progress.total}
                  value={progress.done}
                  aria-label={names[task] + " scan"}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
