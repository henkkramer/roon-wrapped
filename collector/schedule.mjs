const minute = 60_000;

// Avoid turning a typo into a tight polling loop.
export function collectorSettings(env = process.env) {
  function minutes(name, fallback, allowZero) {
    const value = env[name] || String(fallback);
    if (
      !/^\d+$/.test(value) ||
      Number(value) > 1440 ||
      (Number(value) < 5 && !(allowZero && Number(value) === 0))
    )
      throw Error(
        name +
          " must be 5–1440 minutes" +
          (allowZero ? " or 0 to disable" : ""),
      );
    return Number(value) * minute;
  }
  const limit = Number(env.METADATA_BATCH_SIZE || 4);
  if (!Number.isInteger(limit) || limit < 1 || limit > 8)
    throw Error("METADATA_BATCH_SIZE must be 1–8");
  return {
    historyMs: minutes("HISTORY_INTERVAL_MINUTES", 30, false),
    metadataMs: minutes("METADATA_INTERVAL_MINUTES", 15, true),
    limit,
  };
}

// A single worker owns all expensive reads. Schedule from completion, even on
// failure, so slow readers and reconnects cannot trigger a backlog of requests.
export function scheduleReads(
  { historyMs, metadataMs, limit },
  { history, metadata, now = Date.now },
) {
  let busy = false;
  let nextHistory = now() + 10_000;
  let nextMetadata = now() + 2 * minute;
  let quietAfter = 0;
  let observed = -Infinity;
  let reconcileAt = 0;
  let dirty = true;
  let nextRead = 0;
  const shouldYield = () => now() < quietAfter;
  return {
    observe(playing) {
      const current = now();
      if (current - observed > 20_000) dirty = true;
      observed = current;
      if (playing) {
        // A first play after hours of silence should not immediately start a
        // history scan just because earlier, idle checks were skipped.
        if (!dirty) nextHistory = Math.max(nextHistory, current);
        dirty = true;
        quietAfter = current + 2 * minute;
      }
    },
    async tick() {
      const current = now();
      if (busy || current < nextRead) return;
      const due =
        current >= nextHistory &&
        (dirty || current >= reconcileAt || current - observed > 20_000);
      // Metadata can always wait for silence. Keep history up to date even
      // on a continuously playing system, with one extra interval of grace.
      if (shouldYield() && (!due || current < nextHistory + historyMs)) return;
      if (!due && (!metadataMs || current < nextMetadata)) return;
      busy = true;
      try {
        if (due) {
          // A new play during the scan must remain pending. Only trust a
          // successful scan and uninterrupted observation of quiet zones.
          dirty = false;
          reconcileAt = 0;
          if (await history()) reconcileAt = now() + 6 * 60 * minute;
        } else await metadata({ limit, shouldYield });
      } finally {
        const finished = now();
        if (due) nextHistory = finished + historyMs;
        else nextMetadata = finished + metadataMs;
        nextRead = finished + minute;
        busy = false;
      }
    },
  };
}
