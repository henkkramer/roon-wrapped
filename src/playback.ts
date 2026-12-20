import { useEffect, useState } from "react";
import { elapsed } from "./format";

export type Playback = {
  connected: boolean;
  backgroundPaused?: boolean;
  playing: boolean;
  quietSeconds: number;
};

// The server sends a duration, so even devices with inaccurate clocks can
// count down locally. Derive time left from a deadline after skipped frames.
export function useCountdown<T extends Playback>(snapshot?: T): T | undefined {
  const [tick, setTick] = useState<{ snapshot: T; remaining: number }>();
  useEffect(() => {
    if (!snapshot?.quietSeconds) return;
    const end = performance.now() + snapshot.quietSeconds * 1000;
    let timer: number;
    const update = () => {
      if (document.visibilityState !== "visible") return;
      const remaining = Math.max(
        0,
        Math.ceil((end - performance.now()) / 1000),
      );
      setTick({ snapshot, remaining });
      if (remaining) timer = window.setTimeout(update, 1000);
    };
    timer = window.setTimeout(update, 1000);
    return () => window.clearTimeout(timer);
  }, [snapshot]);
  return snapshot && tick?.snapshot === snapshot
    ? { ...snapshot, quietSeconds: tick.remaining }
    : snapshot;
}

export function scanDelay({
  connected,
  playing,
  quietSeconds,
  backgroundPaused,
}: Playback) {
  if (backgroundPaused) return "Background syncs paused";
  if (!connected) return "Waiting for Roon to reconnect";
  if (playing) return "Paused for playback";
  if (quietSeconds > 0)
    return (
      "Playback stopped. " +
      elapsed(quietSeconds) +
      " left of the two-minute wait."
    );
}
