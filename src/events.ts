import type { Playback } from "./playback";

export type SyncTask =
  "history" | "albums" | "artwork" | "genres" | "tracklists";
export type Sync = Playback & {
  activeTask?: SyncTask | null;
  pendingTasks?: SyncTask[];
  historyReadyAt?: number | null;
  historyFailed?: boolean;
  state:
    | "idle"
    | "waiting"
    | "syncing"
    | "playing"
    | "cooldown"
    | "stale"
    | "offline"
    | "error"
    | "maintenance";
  lastSyncedAt: number | null;
  updatedAt: number | null;
};

type ScanStatus<T> = Playback & {
  enabled: boolean;
  reason?: string;
  nightlyStart: string | null;
  timeZone: string;
  job:
    | ({
        state: "queued" | "running" | "paused" | "complete" | "error";
        source: "manual" | "nightly";
        total: number;
        done: number;
      } & T)
    | null;
};
export type Snapshot = {
  revision: string;
  sync: Sync | null;
  genres: ScanStatus<{
    mode: "unknown" | "all";
    tagged: number;
    empty: number;
    failed: number;
    finishedAt: number | null;
  }>;
  artwork: ScanStatus<{ saved: number; missing: number }>;
  tracklists: ScanStatus<{
    mode: "missing" | "all";
    verified: number;
    incomplete: number;
    failed: number;
    finishedAt: number | null;
  }>;
};

type Subscriber = {
  id?: string;
  open?: () => void;
  close?: () => void;
  receive: (snapshot: Snapshot) => void;
  unavailable: () => void;
};

// Each connection starts with a complete snapshot, including after a phone
// wakes. Only a dashboard identifies itself and requests collector work.
export function subscribe({
  id,
  open,
  close,
  receive,
  unavailable,
}: Subscriber) {
  let source: EventSource | undefined;
  let retry: number | undefined;
  let delay = 3000;
  function stop() {
    window.clearTimeout(retry);
    if (!source) return;
    source.close();
    source = undefined;
    close?.();
  }
  function connect() {
    if (document.visibilityState !== "visible") return stop();
    if (source) return;
    window.clearTimeout(retry);
    const stream = new EventSource(id ? "/api/events?id=" + id : "/api/events");
    source = stream;
    stream.onopen = () => {
      if (source === stream) open?.();
    };
    stream.onmessage = ({ data }) => {
      if (source !== stream) return;
      delay = 3000;
      receive(JSON.parse(data));
    };
    stream.onerror = () => {
      if (source !== stream) return;
      // Close the browser's built-in retry loop, including for errors which
      // permanently close EventSource (a server restart may briefly give 502).
      stop();
      unavailable();
      retry = window.setTimeout(connect, delay);
      delay = Math.min(delay * 2, 60000);
    };
  }
  connect();
  document.addEventListener("visibilitychange", connect);
  window.addEventListener("pageshow", connect);
  window.addEventListener("pagehide", stop);
  return () => {
    document.removeEventListener("visibilitychange", connect);
    window.removeEventListener("pageshow", connect);
    window.removeEventListener("pagehide", stop);
    stop();
  };
}
