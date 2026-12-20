import { useEffect, useRef, useState } from "react";
import { subscribe, type Snapshot } from "./events";
import { useCountdown } from "./playback";

export type AdminRequest = <T>(
  body: object,
  signal?: AbortSignal,
) => Promise<T>;

const scanActions = { genres: "genre", artwork: "art", tracklists: "track" };

export function useScanStatus<P extends keyof typeof scanActions>(
  panel: P,
  request: AdminRequest,
) {
  type Status = Snapshot[P];
  const [snapshot, setSnapshot] = useState<Status>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const received = useRef(0);

  useEffect(() => {
    const stop = subscribe({
      receive(data) {
        received.current++;
        setSnapshot(data[panel]);
        setError("");
      },
      unavailable() {
        setError("Live scan updates interrupted. Wrapped is reconnecting.");
      },
    });
    return () => {
      stop();
      pending.current?.abort();
      pending.current = null;
    };
  }, [panel]);

  // Only a deliberate click can queue a scan. A reconnect always reads
  // progress and never replays a previous request.
  async function send(
    mode?: "all" | (P extends "genres" ? "unknown" : "missing"),
    visibleAlbums?: string[],
  ) {
    if (pending.current) return;
    const ctrl = new AbortController();
    const before = received.current;
    pending.current = ctrl;
    setSending(true);
    const action = scanActions[panel] + (mode ? "Scan" : "Status");
    try {
      const current = await request<Status>(
        {
          action,
          mode,
          visibleAlbums,
          ...(mode &&
            (mode === "all" || panel === "artwork") && {
              confirmAll: mode === "all",
            }),
        },
        AbortSignal.any([ctrl.signal, AbortSignal.timeout(15000)]),
      );
      // The collector may already have advanced beyond the queued response.
      if (ctrl.signal.aborted || received.current !== before) return;
      setSnapshot(current);
      setError("");
    } catch {
      if (!ctrl.signal.aborted)
        setError(
          mode
            ? "Couldn’t confirm whether the scan was queued. Check its status before trying again."
            : "Couldn’t check the scan status.",
        );
    } finally {
      if (!ctrl.signal.aborted) {
        pending.current = null;
        setSending(false);
      }
    }
  }
  return { status: useCountdown(snapshot), error, sending, send };
}
