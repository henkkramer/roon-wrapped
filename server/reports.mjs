import { randomUUID } from "node:crypto";
import { calendar } from "./core.mjs";

// Find the next day on the listening calendar, including short and long days.
export function nextDay(now) {
  const today = calendar(now).day;
  let lo = now,
    hi = now + 36 * 3600000;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (calendar(mid).day === today) lo = mid;
    else hi = mid;
  }
  return hi;
}

// Snapshot generation is independent of the content hash used by Admin
// previews. Never publish stale work if a commit lands during a dataset load.
export function reportCache(load, notify) {
  const epoch = randomUUID();
  let generation = 0,
    version = 0,
    syncedAt,
    cached,
    pending,
    dayTimer,
    batchTimer;
  let online = true;
  function revision() {
    return epoch + "-" + version;
  }
  function changed() {
    version++;
    notify();
  }
  function invalidate() {
    clearTimeout(batchTimer);
    batchTimer = undefined;
    cached = pending = undefined;
    generation++;
    changed();
  }
  function midnight() {
    const now = Date.now();
    dayTimer = setTimeout(
      () => {
        invalidate();
        midnight();
      },
      nextDay(now) - now,
    );
    dayTimer.unref?.();
  }
  midnight();

  async function get() {
    if (!online) return load();
    if (cached) return cached;
    const started = generation;
    pending ??= load()
      .then((data) => {
        if (started !== generation) return get();
        if (syncedAt !== undefined) data.lastSyncedAt = syncedAt;
        cached = data;
        return cached;
      })
      .finally(() => {
        if (started === generation) pending = undefined;
      });
    return pending;
  }
  return {
    revision,
    invalidate,
    get,
    availability(available) {
      online = available;
      syncedAt = undefined;
      invalidate();
    },
    synced(time) {
      // The final sync timestamp commits after the imported rows. A report
      // may already be prepared (or in flight) by the time it arrives.
      syncedAt = time;
      if (cached) cached.lastSyncedAt = time;
      changed();
    },
    changed(topic) {
      // A manual scan may commit thousands of individual albums. Batch
      // visible progress and listening evidence, flushing at task boundaries.
      if (topic === "batch" || topic === "evidence") {
        batchTimer ??= setTimeout(invalidate, 60000);
      } else if (topic === "household") {
        // Contributions are stored separately and need no dataset rebuild.
        changed();
      } else invalidate();
    },
    flush() {
      if (batchTimer) invalidate();
    },
    close() {
      clearTimeout(dayTimer);
      clearTimeout(batchTimer);
    },
  };
}
