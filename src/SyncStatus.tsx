import { useEffect, useRef, useState, type RefObject } from "react";
import type { Filters, Rank } from "./model";
import { timeZone } from "./timezone";
import { elapsed } from "./format";
import { subscribe, type Sync } from "./events";
import { SyncActivity, type Scans } from "./SyncActivity";
import { useCountdown } from "./playback";

const labels = {
  idle: "Roon Server",
  waiting: "Sync queued",
  syncing: "Syncing…",
  playing: "Paused for playback",
  cooldown: "Playback stopped",
  stale: "Status overdue",
  offline: "Roon disconnected",
  error: "Sync unavailable",
  maintenance: "Maintenance",
};
const activeLabels = {
  history: "Syncing plays",
  albums: "Syncing albums",
  genres: "Syncing genres",
  artwork: "Syncing artwork",
  tracklists: "Syncing tracklists",
};
type Action =
  | "open"
  | "heartbeat"
  | "refresh"
  | "close"
  | "pauseBackground"
  | "continueBackground";

function demand(filters: Filters, rank: Rank) {
  const { tab, view, genre, primaryGenre } = filters;
  if (genre || primaryGenre || tab === "Rhythm Atlas") return "genres";
  if (tab === "Record Room") {
    if (!view && rank === "genre") return "genres";
    if (view || rank === "album") return "albums";
  }
  return "history";
}

// Listening Console rows have no cover to identify them to the scheduler.
function visibleAlbums() {
  const keys = new Set<string>();
  for (const row of document.querySelectorAll<HTMLElement>(
    "[data-genre-album]",
  )) {
    const key = row.dataset.genreAlbum;
    if (!key || !/^[^/]{1,128}\/[1-9]\d{0,31}$/.test(key)) continue;
    const rect = row.getBoundingClientRect();
    if (rect.height && rect.bottom > 0 && rect.top < innerHeight) keys.add(key);
    if (keys.size === 24) break;
  }
  return [...keys];
}

// Failed images are hidden inside their placeholder sleeves. Only request
// covers from the current viewport, including those visible placeholders.
function covers(retryAt?: string) {
  const keys = new Set<string>();
  for (const img of document.querySelectorAll<HTMLImageElement>(
    'img[src^="/api/art/"]',
  )) {
    const box = (img.hidden ? img.parentElement! : img).getBoundingClientRect();
    if (
      !box.width ||
      !box.height ||
      box.bottom <= 0 ||
      box.top >= innerHeight ||
      box.right <= 0 ||
      box.left >= innerWidth
    )
      continue;
    const path = new URL(img.src).pathname;
    const key = decodeURIComponent(path.slice("/api/art/".length));
    if (!/^(?:api:)?[a-zA-Z0-9._-]{1,256}$/.test(key)) continue;
    keys.add(key);
    if (retryAt && img.hidden) {
      img.hidden = false;
      img.src = path + "?v=" + encodeURIComponent(retryAt);
    }
    if (keys.size === 32) break;
  }
  return [...keys];
}

export function SyncStatus({
  filters,
  rank,
  revision,
  reload,
}: {
  filters: Filters;
  rank: Rank;
  revision: string | null;
  reload: RefObject<(revision: string) => void>;
}) {
  const [snapshot, setSnapshot] = useState<Sync>();
  const [scans, setScans] = useState<Scans>();
  const status = useCountdown(snapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [changing, setChanging] = useState(false);
  const [controlError, setControlError] = useState(false);
  const [online, setOnline] = useState(false);
  const send = useRef<(action: Action) => void>(null);
  const need = useRef(demand(filters, rank));
  // A change can land between the initial report and the first snapshot.
  const seen = useRef(revision);

  useEffect(() => {
    need.current = demand(filters, rank);
    send.current?.("heartbeat");
  }, [filters, rank]);

  useEffect(() => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
    let seq = 0,
      received = 0,
      active = false;
    let firstSnapshot = true;
    let previous = "";
    let timer: number;
    function unavailable() {
      setSnapshot((old) => ({
        state: "error",
        connected: false,
        playing: false,
        quietSeconds: 0,
        lastSyncedAt: old?.lastSyncedAt ?? null,
        updatedAt: old?.updatedAt ?? null,
      }));
    }
    async function request(action: Action) {
      const closing = action === "close";
      if (!closing && (!active || document.visibilityState !== "visible"))
        return;
      // Household controls outlive a view. Never repeat them on reconnect
      // or assign them a sequence number from this tab.
      if (action === "pauseBackground" || action === "continueBackground") {
        const before = received;
        setChanging(true);
        setControlError(false);
        try {
          const res = await fetch("/api/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Wrapped": "1" },
            body: JSON.stringify({ action }),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) throw Error();
          const next: Sync = await res.json();
          if (typeof next.backgroundPaused !== "boolean") throw Error();
          if (before === received) setSnapshot(next);
        } catch {
          setControlError(true);
        } finally {
          setChanging(false);
        }
        return;
      }
      const hints = {
        need: need.current,
        artwork: closing ? [] : covers(),
        visibleAlbums: closing ? [] : visibleAlbums(),
      };
      // The existing heartbeat action now only describes changed demand.
      const key = JSON.stringify(hints);
      if (action === "heartbeat" && key === previous) return;
      previous = key;
      const sent = ++seq;
      const before = received;
      if (action === "refresh") setRefreshing(true);
      try {
        const res = await fetch("/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Wrapped": "1" },
          body: JSON.stringify({ id, seq: sent, action, ...hints }),
          keepalive: closing,
          signal: closing ? undefined : AbortSignal.timeout(8000),
        });
        if (closing) return;
        if (!res.ok) throw Error();
        // An event pushed while this request was in flight is authoritative.
        if (action === "refresh") {
          const next: Sync = await res.json();
          if (sent === seq && before === received)
            setSnapshot(
              next.activeTask === "history"
                ? next
                : {
                    ...next,
                    state: next.state === "idle" ? "waiting" : next.state,
                    pendingTasks: [
                      "history",
                      ...(next.pendingTasks ?? []).filter(
                        (task) => task !== "history",
                      ),
                    ],
                  },
            );
        }
      } catch {
        if (!closing && sent === seq) {
          previous = "";
          if (before === received) unavailable();
        }
      } finally {
        if (action === "refresh") setRefreshing(false);
      }
    }
    function viewport() {
      if (!active) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void request("heartbeat"), 200);
    }
    send.current = request;
    const stop = subscribe({
      id,
      unavailable,
      open() {
        firstSnapshot = true;
        setOnline(true);
        active = true;
        void request("open");
      },
      close() {
        setOnline(false);
        window.clearTimeout(timer);
        if (active) void request("close");
        active = false;
      },
      receive({ sync, revision, genres, artwork, tracklists }) {
        setScans({ genres, artwork, tracklists });
        received++;
        if (sync) setSnapshot(sync);
        const changed = seen.current !== null && seen.current !== revision;
        if (changed) covers(revision);
        // Reconcile against the actual loaded report on reconnect, in case
        // a fetch was interrupted when this phone lost its connection.
        if (firstSnapshot || changed) reload.current(revision);
        firstSnapshot = false;
        seen.current = revision;
      },
    });
    window.addEventListener("scroll", viewport, { passive: true });
    window.addEventListener("resize", viewport);
    return () => {
      stop();
      send.current = null;
      window.removeEventListener("scroll", viewport);
      window.removeEventListener("resize", viewport);
    };
  }, [reload]);

  const state =
    status?.state === "cooldown" && !status.quietSeconds
      ? "waiting"
      : status?.state;
  const historyBusy =
    status?.activeTask === "history" ||
    status?.pendingTasks?.includes("history");
  const explanation = {
    idle: "Keep this tab visible to pick up new plays after playback stops.",
    playing:
      "Music is playing in a Roon zone. Sync waits for two quiet minutes after playback stops.",
    cooldown:
      "Sync waits for two quiet minutes after playback stops. " +
      (status?.quietSeconds
        ? elapsed(status.quietSeconds) + " remaining."
        : ""),
    waiting: "Leave this tab visible for the next check.",
    stale:
      "Wrapped hasn’t heard from its collector recently. You can still browse saved plays. Check the collector before restarting Roon.",
    offline:
      "The collector is trying to reconnect. If Roon stays offline, check the server address and extension access.",
    error:
      "Wrapped couldn’t complete the latest check. You can still browse saved plays.",
    maintenance: "Nightly checks continue when you close this tab.",
    syncing: "You can keep browsing while Wrapped updates.",
  };
  const paused = status?.backgroundPaused === true;
  const summary =
    paused &&
    (state === "idle" ||
      (status?.activeTask && status.activeTask !== "history"))
      ? "Scans paused"
      : status?.activeTask
        ? activeLabels[status.activeTask]
        : state
          ? labels[state]
          : "Roon Server";
  const stamp = status?.lastSyncedAt && new Date(status.lastSyncedAt);
  return (
    <div className="source sync">
      <details className="sync-help">
        <summary aria-label="History refresh details">
          <span role="status" aria-atomic="true">
            <strong>
              <i className={status?.connected ? "connected" : ""} />
              {summary}
            </strong>
            {stamp ? (
              <time
                dateTime={stamp.toISOString()}
                title={stamp.toLocaleString("en-GB", {
                  timeZone,
                  timeZoneName: "short",
                })}
              >
                <span>Last synced </span>
                <span>Synced </span>
                {stamp.toLocaleString("en-GB", {
                  timeZone,
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            ) : status ? (
              "No sync recorded"
            ) : (
              "Checking sync…"
            )}
          </span>
        </summary>
        <div className="sync-panel">
          <div className="sync-title">
            <b>Sync activity</b>
            {status && (
              <span>
                {status.connected ? "Connected" : "Checking connection"}
              </span>
            )}
          </div>
          {status && <SyncActivity status={status} scans={scans} />}
          <div className="sync-controls">
            <div id="background-sync-scope">
              <b>{paused ? "Background syncs paused" : "Background syncs"}</b>
              <p>For all listeners. History stays on.</p>
            </div>
            <button
              type="button"
              disabled={!online || changing || !status}
              aria-describedby="background-sync-scope"
              onClick={() =>
                send.current?.(
                  paused ? "continueBackground" : "pauseBackground",
                )
              }
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                aria-hidden="true"
                fill="currentColor"
              >
                <path
                  d={paused ? "M4 2L14 8L4 14Z" : "M3 2H7V14H3ZM9 2H13V14H9Z"}
                />
              </svg>
              {paused ? "Continue" : "Pause"}
            </button>
          </div>
          {controlError && (
            <p role="alert">
              Couldn’t confirm the change. Check the connection and try again.
            </p>
          )}
          <p>
            {state ? explanation[state] : "Checking the collector…"}{" "}
            {status?.connected &&
              !paused &&
              (historyBusy
                ? "Listening history takes priority over album updates."
                : "Refresh checks for new plays first.")}
          </p>
        </div>
      </details>
      <button
        type="button"
        aria-label="Refresh"
        title={
          online
            ? "Refresh listening history"
            : "Waiting for Wrapped to reconnect"
        }
        disabled={!online || refreshing || historyBusy}
        onClick={() => send.current?.("refresh")}
      >
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 4v6h-6M3 20v-6h6M3.3 9a9 9 0 0 1 17.4 0M20.7 15a9 9 0 0 1-17.4 0" />
        </svg>
        <span>Refresh</span>
      </button>
    </div>
  );
}
