import { useEffect, useRef, useState, type RefObject } from "react";
import type { Filters, Rank } from "./model";
import { timeZone } from "./timezone";
import { elapsed } from "./format";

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
type Status = {
  state: keyof typeof labels;
  connected: boolean;
  lastSyncedAt: number | null;
  updatedAt: number | null;
  quietSeconds?: number;
};
type Action = "open" | "heartbeat" | "refresh" | "close" | "status";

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
function covers(retryAt?: number) {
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
      img.src = path + "?v=" + retryAt;
    }
    if (keys.size === 32) break;
  }
  return [...keys];
}

export function SyncStatus({
  filters,
  rank,
  reload,
}: {
  filters: Filters;
  rank: Rank;
  reload: RefObject<() => void>;
}) {
  const [status, setStatus] = useState<Status>();
  const [refreshing, setRefreshing] = useState(false);
  const send = useRef<(action: Action) => void>(null);
  const need = useRef(demand(filters, rank));

  useEffect(() => {
    need.current = demand(filters, rank);
    send.current?.("heartbeat");
  }, [filters, rank]);

  useEffect(() => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
    let seq = 0,
      pending = false,
      active = false;
    let updatedAt: number | null | undefined;
    let heartbeat: number, fallback: number;

    async function request(action: Action) {
      const closing = action === "close";
      const readOnly = action === "status";
      if (readOnly && pending) return;
      if (!closing && (!active || document.visibilityState !== "visible"))
        return;
      const sent = ++seq;
      pending = true;
      if (action === "refresh") setRefreshing(true);
      try {
        const res = await fetch(
          "/api/sync",
          readOnly
            ? { signal: AbortSignal.timeout(8000) }
            : {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Wrapped": "1",
                },
                body: JSON.stringify({
                  id,
                  seq: sent,
                  action,
                  need: need.current,
                  artwork: closing ? [] : covers(),
                  visibleAlbums: closing ? [] : visibleAlbums(),
                }),
                keepalive: closing,
                signal: closing ? undefined : AbortSignal.timeout(8000),
              },
        );
        if (closing) return;
        if (!res.ok) throw Error();
        const next: Status = await res.json();
        if (sent !== seq) return;
        // The collector may not have received this new request yet.
        setStatus(
          action === "refresh" &&
            next.state === "idle" &&
            updatedAt === next.updatedAt
            ? { ...next, state: "waiting" }
            : next,
        );
        if (updatedAt !== undefined && next.updatedAt !== updatedAt) {
          if (next.updatedAt) covers(next.updatedAt);
          reload.current();
        }
        updatedAt = next.updatedAt;
      } catch {
        if (!closing && sent === seq)
          setStatus((old) => ({
            state: "error",
            connected: false,
            lastSyncedAt: old?.lastSyncedAt ?? null,
            updatedAt: old?.updatedAt ?? null,
          }));
      } finally {
        if (sent === seq) {
          pending = false;
          if (!closing) setRefreshing(false);
        }
      }
    }

    function close() {
      if (!active) return;
      active = false;
      clearInterval(heartbeat);
      clearInterval(fallback);
      void request("close");
    }
    function visibility() {
      if (document.visibilityState !== "visible") return close();
      if (active) return;
      active = true;
      if (seq) reload.current();
      void request("open");
      heartbeat = window.setInterval(() => request("heartbeat"), 10000);
      // Transport observations and household edits can arrive between syncs.
      fallback = window.setInterval(() => reload.current(), 60000);
    }
    send.current = request;
    visibility();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pageshow", visibility);
    window.addEventListener("pagehide", close);
    return () => {
      close();
      send.current = null;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pageshow", visibility);
      window.removeEventListener("pagehide", close);
    };
  }, [reload]);

  const state = status?.state;
  // Only check the saved status while waiting. A GET never renews demand,
  // schedules collector work or asks Roon for a playback update.
  useEffect(() => {
    if (
      state !== "playing" &&
      state !== "cooldown" &&
      state !== "waiting" &&
      state !== "offline"
    )
      return;
    const timer = window.setInterval(() => send.current?.("status"), 2000);
    return () => clearInterval(timer);
  }, [state]);
  const explanation = {
    idle: "History refreshes when this tab is visible and new data is available.",
    playing:
      "Music is playing in a Roon zone. Sync waits for two quiet minutes after playback stops.",
    cooldown:
      "Sync waits for two quiet minutes after playback stops. " +
      (status?.quietSeconds
        ? elapsed(status.quietSeconds) + " remaining."
        : ""),
    waiting:
      "Your request is queued. Leave this tab visible for the next check.",
    stale:
      "Wrapped hasn’t heard from its collector recently. You can still browse saved plays. Check the collector before restarting Roon.",
    offline:
      "The collector is trying to reconnect. If Roon stays offline, check the server address and extension access.",
    error:
      "Wrapped couldn’t complete the latest check. You can still browse saved plays.",
    maintenance:
      "Wrapped is checking history, genres or covers in the nightly window.",
    syncing:
      "Wrapped is checking history or album details. You can browse while it updates.",
  };
  const stamp = status?.lastSyncedAt && new Date(status.lastSyncedAt);
  return (
    <div className="source sync">
      <details className="sync-help">
        <summary aria-label="History refresh details">
          <span role="status" aria-atomic="true">
            <strong>
              <i className={status?.connected ? "connected" : ""} />
              {state ? labels[state] : "Roon Server"}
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
        <p>
          {state ? explanation[state] : "Checking the collector…"}
          <br />
          Hiding this tab pauses its requests. Scheduled checks run separately.
        </p>
      </details>
      <button
        type="button"
        aria-label="Refresh"
        title="Refresh listening history"
        disabled={refreshing || state === "syncing" || state === "maintenance"}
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
