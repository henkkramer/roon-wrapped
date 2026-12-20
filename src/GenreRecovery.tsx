import { useRef } from "react";
import { count } from "./format";
import { scanDelay } from "./playback";
import { useScanStatus, type AdminRequest } from "./useScanStatus";
import type { Snapshot } from "./events";
export type { AdminRequest } from "./useScanStatus";

type Status = Snapshot["genres"];
type Scan = NonNullable<Status["job"]>;
const number = (n: number) => n.toLocaleString("en-GB");

function description(job: Scan, status: Status) {
  if (job.state === "error") return "Scan stopped. You can try again.";
  if (job.state === "complete") {
    if (!job.total) return "No eligible albums to check.";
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
  const reason = scanDelay(status);
  if (reason) return reason;
  if (job.state === "paused" && job.source === "nightly")
    return "Waiting for a turn during the nightly check";
  if (job.state === "paused") return "Waiting to resume";
  return job.state === "queued" ? "Queued" : "Scanning";
}

export default function GenreRecovery({
  request,
  visibleAlbums,
  dirty,
}: {
  request: AdminRequest;
  visibleAlbums: string[];
  dirty: boolean;
}) {
  const { status, error, sending, send } = useScanStatus("genres", request);
  const dialog = useRef<HTMLDialogElement>(null);
  const job = status?.job;
  const active = job && job.state !== "complete" && job.state !== "error";
  const interruptedNight = job?.source === "nightly" && job.state === "paused";
  const disabled = (active && !interruptedNight) || sending || !!error;

  if (status && !status.enabled)
    return (
      <p className="wa-recovery">
        {status.reason || "Genre recovery is unavailable."}
      </p>
    );

  return (
    <section className="wa-recovery" aria-label="Genre recovery">
      {status?.backgroundPaused && (
        <p role="status">
          Background syncs are paused for everyone. Choose <b>Continue</b> in
          the dashboard’s sync pane to resume queued scans.
        </p>
      )}
      <div className="wa-recovery-head">
        <div>
          <h2>Genre recovery</h2>
          {status && (
            <p>
              {status.nightlyStart ? (
                <>
                  Wrapped checks missing genres across all profiles after the
                  nightly <b>{status.nightlyStart}</b> ({status.timeZone})
                  history sync.
                </>
              ) : (
                "Nightly checks are off."
              )}{" "}
              Scans pause during playback.
            </p>
          )}
        </div>
        {status && (
          <div className="wa-recovery-actions">
            <button
              className="wa-primary"
              disabled={disabled}
              onClick={() => void send("unknown", visibleAlbums)}
            >
              Retry missing genres
            </button>
            <button
              className="wa-btn"
              disabled={disabled}
              onClick={() => dialog.current?.showModal()}
            >
              Rescan all albums
            </button>
          </div>
        )}
      </div>
      {error ? (
        <div className="wa-row">
          <span role="alert">{error}</span>
          <button className="wa-btn" onClick={() => void send()}>
            Check status
          </button>
        </div>
      ) : !status || sending ? (
        <p role="status">
          {sending ? "Queuing scan…" : "Checking scan status…"}
        </p>
      ) : job ? (
        <div className="wa-recovery-progress">
          {interruptedNight && (
            <p>
              Starting a manual scan replaces this paused check and keeps the
              tags already found.
            </p>
          )}
          <div className="wa-recovery-head">
            <p role="status">
              <b>
                {job.source === "nightly"
                  ? "Nightly check"
                  : job.mode === "all"
                    ? "All played albums"
                    : "Missing genres"}
              </b>{" "}
              · {description(job, status)}
            </p>
            {job.total > 0 && (
              <span>
                {number(job.done)} of {count(job.total, "album")} checked ·{" "}
                {number(job.total - job.done)} remaining
              </span>
            )}
          </div>
          {job.total > 0 && (
            <>
              <progress
                aria-label="Albums checked"
                value={job.done}
                max={job.total}
              />
              <div className="wa-recovery-head">
                <p>
                  {number(job.tagged)} with tags · {number(job.empty)} without
                  tags · {number(job.failed)} failed
                </p>
                {!active && (
                  <button
                    className="wa-link"
                    onClick={() => {
                      if (
                        !dirty ||
                        window.confirm(
                          "Reloading clears your unsaved genre. Continue?",
                        )
                      )
                        location.reload();
                    }}
                  >
                    Reload album list
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      ) : !status.connected ? (
        <p role="status">
          You can queue a scan now. It will start when Roon reconnects and
          playback is idle.
        </p>
      ) : null}
      <dialog ref={dialog} className="wa-dialog" aria-labelledby="wa-rescan">
        <h2 id="wa-rescan">Rescan all played albums?</h2>
        <p>
          Wrapped will recheck every linked album in the household’s listening
          history, including albums that already have genres. This may take a
          while.
        </p>
        <p>
          New Roon tags take priority. Empty or failed checks leave existing
          tags in place. Your manual choices stay saved in Wrapped.
        </p>
        <div className="wa-row">
          <button className="wa-btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            className="wa-primary"
            disabled={disabled}
            onClick={() => {
              dialog.current?.close();
              void send("all", visibleAlbums);
            }}
          >
            Confirm rescan
          </button>
        </div>
      </dialog>
    </section>
  );
}
