import { visibleDemand } from "../server/sync.mjs";
import { timeZone } from "../server/timezone.mjs";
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

  const night = env.NIGHTLY_START || "03:00";
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(night))
    throw Error("NIGHTLY_START must use HH:MM");
  const [hours, mins] = night.split(":").map(Number);
  return {
    historyMs: minutes("HISTORY_INTERVAL_MINUTES", 30, false),
    metadataMs: minutes("METADATA_INTERVAL_MINUTES", 15, true),
    limit,
    nightStart: hours * 60 + mins,
    nightMinutes: minutes("NIGHTLY_DURATION_MINUTES", 60, true) / minute,
  };
}

const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// Use the local date on which the window began, including over midnight and
// the repeated hour when daylight saving ends.
export function maintenanceDate(ms, { nightStart, nightMinutes }) {
  if (!nightMinutes) return null;
  const [date, time] = clock.format(ms).split(" ");
  const [h, m] = time.split(":").map(Number);
  const delta = h * 60 + m - nightStart;
  if ((delta + 1440) % 1440 >= nightMinutes) return null;
  return delta >= 0
    ? date
    : new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
}

// One worker serves all visible tabs. A heartbeat extends a view's lifetime
// but only an open or explicit refresh can queue a foreground history pass.
export function scheduleReads(
  settings,
  {
    history,
    metadata,
    artwork,
    recover,
    recoverArtwork,
    initial = {},
    save = async () => {},
    now = Date.now,
  },
) {
  const { historyMs, metadataMs, limit } = settings;
  const checkpoint = { ...initial };
  // The old per-view genre cooldown no longer governs genre lookups.
  delete checkpoint.genresAfter;
  const enabled = !!(metadataMs && recover);
  const coversEnabled = !!(metadataMs && recoverArtwork);
  const start = settings.nightMinutes
    ? [Math.floor(settings.nightStart / 60), settings.nightStart % 60]
        .map((n) => String(n).padStart(2, "0"))
        .join(":")
    : null;
  let views = {},
    manualId = null,
    artId = null,
    artRetry = null,
    lastWorker = null,
    retry = null,
    connected = false,
    playing = false,
    quietAfter = checkpoint.lastPlay ? checkpoint.lastPlay + 2 * minute : 0,
    job = null;
  let lastSaved = null,
    pending = Promise.resolve();
  const demand = () => visibleDemand(views, now());
  const night = () => maintenanceDate(now(), settings);
  const waitingForSilence = () => playing || now() < quietAfter;
  const quiet = () => connected && !waitingForSilence();
  const historyRequested = (d) =>
    d.visible &&
    (d.manual > (checkpoint.consumed || 0) ||
      (d.opened > (checkpoint.consumed || 0) &&
        (!checkpoint.lastSyncedAt ||
          d.opened - checkpoint.lastSyncedAt >= historyMs ||
          checkpoint.lastPlay > checkpoint.lastSyncedAt)));
  function coverTask(date) {
    if (!coversEnabled) return;
    if (artId && artId !== checkpoint.lastManualArtwork) {
      if (artRetry?.id !== artId || now() >= artRetry.after)
        return { kind: "covers", date: null, manualId: artId };
    } else if (date && date !== checkpoint.lastArtworkNight)
      return { kind: "covers", date, manualId: null };
  }
  function genreTask(date, d) {
    if (!enabled) return;
    if (manualId && manualId !== checkpoint.lastManualScan) {
      if (retry?.id !== manualId || now() >= retry.after)
        return { kind: "genres", date: null, manualId, artwork: d.artwork };
    } else if (date && date !== checkpoint.lastGenreNight)
      return { kind: "genres", date, manualId: null, artwork: d.artwork };
  }
  function next() {
    const d = demand(),
      date = night();
    if (date && date !== checkpoint.lastNight) return { kind: "night", date };
    // Alternate durable scans when both have work. One large backlog must
    // not consume every quiet minute of the nightly maintenance window.
    const covers = coverTask(date),
      genres = genreTask(date, d);
    if (covers && (!genres || lastWorker === "genres")) return covers;
    if (genres) return genres;
    if (historyRequested(d)) return { kind: "history" };
    if (!metadataMs) return;
    if (d.albums && !(checkpoint.albumsAfter > now()))
      return { kind: "metadata", artwork: d.artwork };
    if (d.artwork.length && !(checkpoint.artAfter > now()))
      return { kind: "art", artwork: d.artwork };
  }
  function needed(task) {
    if (!quiet()) return false;
    if (task.kind === "night") return night() === task.date;
    if (task.kind === "genres" || task.kind === "covers") {
      const date = night();
      const art = task.kind === "covers";
      if (
        now() >= task.yieldAt &&
        (art ? genreTask(date, demand()) : coverTask(date))
      )
        return false;
      if (task.date) return date === task.date;
      // Let the nightly history pass run even during a long manual rescan.
      return (
        task.manualId === (art ? artId : manualId) &&
        (!date || date === checkpoint.lastNight)
      );
    }
    const d = demand();
    if (task.kind === "art")
      return task.artwork.every((k) => d.artwork.includes(k));
    if (task.kind === "metadata") return d.albums;
    return d.visible;
  }
  function cancelIfNeeded() {
    if (job && !needed(job)) job.paused = true;
  }
  function status() {
    if (!connected) return "offline";
    if (job && !job.paused) return job.date ? "maintenance" : "syncing";
    if (next()) return playing ? "playing" : quiet() ? "waiting" : "cooldown";
    return checkpoint.failed ? "error" : "idle";
  }
  function publish(force = false) {
    const state = status(),
      genreSchedule = { start, enabled, playing },
      seenAt = now(),
      resumeAt =
        connected && !playing && quietAfter > seenAt ? quietAfter : null;
    if (
      !force &&
      lastSaved?.state === state &&
      lastSaved.playing === playing &&
      lastSaved.quietAfter === resumeAt &&
      seenAt - lastSaved.seenAt < 15000
    )
      return pending;
    const artSchedule = { ...genreSchedule, enabled: coversEnabled };
    const snapshot = {
      ...checkpoint,
      state,
      connected,
      playing,
      quietAfter: resumeAt,
      seenAt,
      genreSchedule,
      artSchedule,
    };
    lastSaved = snapshot;
    pending = pending.catch(() => {}).then(() => save(snapshot));
    return pending;
  }
  return {
    observe(active) {
      const changed = !connected || active !== playing;
      connected = true;
      if (active || playing) {
        checkpoint.lastPlay = now();
        quietAfter = now() + 2 * minute;
      }
      playing = active;
      cancelIfNeeded();
      // A transport change should reach the dashboard before the next
      // demand poll, even when there is no queued work.
      if (changed) return publish();
    },
    disconnect() {
      connected = false;
      playing = false;
      cancelIfNeeded();
      return publish();
    },
    setViews(value) {
      views = value ?? {};
      cancelIfNeeded();
    },
    setManualScan(id) {
      manualId = id || null;
      cancelIfNeeded();
    },
    setArtworkScan(id) {
      artId = id || null;
      cancelIfNeeded();
    },
    async tick() {
      const task = next();
      const isHistory = task?.kind === "history" || task?.kind === "night";
      if (
        job ||
        !task ||
        !quiet() ||
        (isHistory && checkpoint.historyAfter > now())
      )
        return publish();
      job = task;
      if (task.kind === "genres" || task.kind === "covers") {
        task.yieldAt = now() + 2 * minute;
        lastWorker = task.kind;
      }
      const shouldYield = () => !!task.paused || !needed(task);
      try {
        if (task.kind === "night") checkpoint.lastNight = task.date;
        // Reserve maintenance before contacting Roon, even across a restart.
        await publish(true);
        if (shouldYield()) return;
        if (isHistory) {
          const ok = await history({
            full: task.kind === "night",
            shouldYield,
          });
          checkpoint.consumed = now();
          checkpoint.updatedAt = now();
          checkpoint.failed = !ok;
          if (ok) checkpoint.lastSyncedAt = now();
        } else if (task.kind === "covers") {
          const changed = await recoverArtwork({
            date: task.date,
            manualId: task.manualId,
            shouldYield,
          });
          if (changed) checkpoint.updatedAt = now();
          if (!shouldYield()) {
            if (task.date) checkpoint.lastArtworkNight = task.date;
            else checkpoint.lastManualArtwork = task.manualId;
          }
        } else if (task.kind === "genres") {
          const changed = await recover({
            date: task.date,
            manualId: task.manualId,
            artwork: task.artwork,
            shouldYield,
          });
          if (changed) checkpoint.updatedAt = now();
          // Partial scans have their own durable cursor. Resume when quiet,
          // and only within this maintenance window for an automatic pass.
          if (!shouldYield()) {
            if (task.date) checkpoint.lastGenreNight = task.date;
            else checkpoint.lastManualScan = task.manualId;
          }
        } else {
          const options = {
            limit,
            shouldYield,
            albums: task.kind === "metadata",
            artwork: task.artwork,
          };
          const changed =
            task.kind === "art"
              ? await artwork(options)
              : await metadata(options);
          if (changed) checkpoint.updatedAt = now();
        }
      } catch (e) {
        if (e.code === "SYNC_PAUSED") return;
        if (isHistory) {
          checkpoint.failed = true;
          checkpoint.consumed = now();
        } else if (task.kind === "covers") {
          if (task.date) checkpoint.lastArtworkNight = task.date;
          else artRetry = { id: task.manualId, after: now() + minute };
        } else if (task.kind === "genres") {
          // A failed automatic attempt waits for another night. Back off if
          // the manual job store itself is unavailable and still says queued.
          if (task.date) checkpoint.lastGenreNight = task.date;
          else retry = { id: task.manualId, after: now() + minute };
        }
        throw e;
      } finally {
        if (isHistory) checkpoint.historyAfter = now() + minute;
        else if (task.kind === "metadata" || task.kind === "art") {
          const after = now() + (shouldYield() ? minute : metadataMs);
          if (task.kind === "metadata") checkpoint.albumsAfter = after;
          else checkpoint.artAfter = after;
        }
        job = null;
        await publish(true);
      }
    },
  };
}
