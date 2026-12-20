import { useRef } from "react";
import type { Snapshot } from "./events";
import { count } from "./format";
import { scanDelay } from "./playback";
import { useScanStatus, type AdminRequest } from "./useScanStatus";

type Status = Snapshot["tracklists"];
type Job = NonNullable<Status["job"]>;

function description(job: Job, status: Status) {
  if (job.state === "error") return "Scan stopped. You can try again.";
  if (job.state === "complete") {
    if (!job.total) return "No albums needed a check.";
    if (!job.finishedAt) return "Scan complete";
    return (
      "Finished " +
      new Date(job.finishedAt).toLocaleString("en-GB", {
        timeZone: status.timeZone,
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    );
  }
  return (
    scanDelay(status) ??
    (job.state === "paused"
      ? "Waiting to resume"
      : job.state === "queued"
        ? "Scan queued"
        : "Checking tracklists")
  );
}

export default function Tracklists({ request }: { request: AdminRequest }) {
  const { status, error, sending, send } = useScanStatus("tracklists", request);
  const dialog = useRef<HTMLDialogElement>(null);
  const job = status?.job;
  const active = !!job && job.state !== "complete" && job.state !== "error";
  const pausedNight = job?.source === "nightly" && job.state === "paused";
  const disabled =
    !status?.enabled || sending || !!error || (active && !pausedNight);

  return (
    <section className="wa-recovery" aria-labelledby="wa-tracklists">
      {status?.backgroundPaused && (
        <p role="status">
          Background syncs are paused for everyone. Choose <b>Continue</b> in
          the dashboard’s sync pane to resume queued scans.
        </p>
      )}
      <div className="wa-recovery-head">
        <div>
          <h2 id="wa-tracklists">Tracklist recovery</h2>
          {status?.enabled ? (
            <p>
              {status.nightlyStart ? (
                <>
                  The nightly sync starts at <b>{status.nightlyStart}</b> (
                  {status.timeZone}).
                </>
              ) : (
                "Nightly checks are off."
              )}{" "}
              Wrapped checks Roon for missing tracklists and revisits new or
              changed album groups, including changes to the main edition. Scans
              pause during playback.
            </p>
          ) : status ? (
            <p>{status.reason || "Tracklist recovery is unavailable."}</p>
          ) : null}
        </div>
        {status?.enabled && (
          <div className="wa-recovery-actions">
            <button
              type="button"
              className="wa-primary"
              disabled={disabled}
              onClick={() => void send("missing")}
            >
              Retry missing tracklists
            </button>
            <button
              type="button"
              className="wa-btn"
              disabled={disabled}
              onClick={() => dialog.current?.showModal()}
            >
              Rescan all tracklists
            </button>
          </div>
        )}
      </div>
      {status?.enabled && status.nightlyStart && (
        <p>
          Wrapped retries failed checks the next night and incomplete tracklists
          after a week. Choose <b>Retry missing tracklists</b> to skip the wait.
        </p>
      )}
      {error ? (
        <div className="wa-row">
          <span role="alert">{error}</span>
          <button
            type="button"
            className="wa-btn"
            disabled={sending}
            onClick={() => void send()}
          >
            Check status
          </button>
        </div>
      ) : !status || sending ? (
        <p role="status">
          {sending ? "Queuing scan…" : "Checking scan status…"}
        </p>
      ) : job ? (
        <div className="wa-recovery-progress">
          <div className="wa-recovery-head">
            <p role="status">
              <b>
                {job.source === "nightly"
                  ? "Nightly check"
                  : job.mode === "all"
                    ? "All tracklists"
                    : "Missing tracklists"}
              </b>{" "}
              · {description(job, status)}
            </p>
            {job.total > 0 && (
              <span>
                {job.done.toLocaleString("en-GB")} of{" "}
                {count(job.total, "album")} checked
              </span>
            )}
          </div>
          {job.total > 0 && (
            <>
              <progress
                aria-label="Tracklist scan"
                value={job.done}
                max={job.total}
              />
              <p>
                {job.verified.toLocaleString("en-GB")} verified ·{" "}
                {job.incomplete.toLocaleString("en-GB")} incomplete ·{" "}
                {job.failed.toLocaleString("en-GB")} failed
              </p>
            </>
          )}
          {pausedNight && (
            <p>
              Starting a manual scan replaces this paused check. Wrapped keeps
              the tracklists it already found.
            </p>
          )}
        </div>
      ) : status.enabled && !status.connected ? (
        <p role="status">
          You can queue a scan now. It will start when Roon reconnects and
          playback is idle.
        </p>
      ) : null}
      <div className="wa-recovery-progress">
        <p>
          Missing a song? In <b>Match songs</b>, choose <b>Add to Album</b> from
          the track list. Your additions stay in Wrapped through rescans. Roon
          stays unchanged.
        </p>
      </div>
      <dialog
        ref={dialog}
        className="wa-dialog"
        aria-labelledby="wa-track-confirm"
      >
        <h2 id="wa-track-confirm">Rescan all tracklists?</h2>
        <p>
          Wrapped will check albums across all profiles, including those with
          verified tracklists. This may take a while. Songs you added manually
          stay on their albums.
        </p>
        <div className="wa-row">
          <button
            type="button"
            className="wa-btn"
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            className="wa-primary"
            disabled={disabled}
            onClick={() => {
              dialog.current?.close();
              void send("all");
            }}
          >
            Confirm tracklist rescan
          </button>
        </div>
      </dialog>
    </section>
  );
}
