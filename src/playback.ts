import { elapsed } from "./format";

export type Playback = {
  connected: boolean;
  playing: boolean;
  quietSeconds: number;
};

// Check transitions promptly while a scan waits. Progress remains a slower
// read, so checking an active scan does not churn the report cache.
export function scanInterval(status: Playback, active: boolean) {
  if (!status.connected) return 2000;
  if (!active) return 60000;
  return status.playing || status.quietSeconds > 0 ? 2000 : 5000;
}

export function scanDelay({ connected, playing, quietSeconds }: Playback) {
  if (!connected) return "Waiting for Roon to reconnect";
  if (playing) return "Paused for playback";
  if (quietSeconds > 0)
    return (
      "Playback stopped. " +
      elapsed(quietSeconds) +
      " left of the two-minute wait."
    );
}
