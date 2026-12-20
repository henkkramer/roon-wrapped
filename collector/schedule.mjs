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

// Find a single wake-up in local time, including skipped and repeated hours.
// Evaluated once per window edge, not every minute while the process runs.
function nextWindowEdge(ms, settings) {
  const date = maintenanceDate(ms, settings);
  let at = ms - (ms % minute) + minute;
  for (; at < ms + 48 * 60 * minute; at += minute)
    if (maintenanceDate(at, settings) !== date) break;
  return at;
}

// One worker serves all visible tabs. Renewing a lease alone must not queue
// another history, metadata or artwork pass.
export function scheduleReads(
  settings,
  {
    history,
    metadata,
    artwork,
    recover,
    recoverArtwork,
    recoverTracklists,
    initial = {},
    backgroundPaused = false,
    save = async () => {},
    now = Date.now,
  },
) {
  const { historyMs, metadataMs, limit } = settings;
  const checkpoint = { ...initial };
  // The old per-view genre cooldown no longer governs genre lookups.
  delete checkpoint.genresAfter;
  // Each durable queue has its own cursor in the job store. Keep only the
  // completed window and request IDs here, including older checkpoint keys.
  function scan(kind, run, nightlyKey, manualKey) {
    return {
      kind,
      run,
      nightlyKey,
      manualKey,
      enabled: !!(metadataMs && run),
      id: null,
      retry: null,
    };
  }
  const genres = scan("genres", recover, "lastGenreNight", "lastManualScan");
  const covers = scan(
    "artwork",
    recoverArtwork,
    "lastArtworkNight",
    "lastManualArtwork",
  );
  const tracks = scan(
    "tracklists",
    recoverTracklists,
    "lastTrackNight",
    "lastManualTrack",
  );
  const scans = [genres, covers, tracks];
  const start = settings.nightMinutes
    ? [Math.floor(settings.nightStart / 60), settings.nightStart % 60]
        .map((n) => String(n).padStart(2, "0"))
        .join(":")
    : null;
  let views = {},
    lastWorker = null,
    connected = false,
    playing = false,
    quietAfter = checkpoint.lastPlay ? checkpoint.lastPlay + 2 * minute : 0,
    job = null,
    windowEdge = 0,
    lastAlbums = null,
    lastArt = null;
  let lastSaved = null,
    pending = Promise.resolve();
  const demand = () => visibleDemand(views, now());
  const night = () => maintenanceDate(now(), settings);
  const waitingForSilence = () => playing || now() < quietAfter;
  const quiet = () => connected && !waitingForSilence();
  const historyRequested = (d) =>
    d.visible &&
    (d.manual > (checkpoint.consumed || 0) ||
      // A new playback session can end while the dashboard stays open.
      // Consume that signal once, even if the history read fails.
      checkpoint.lastPlay >
        Math.max(checkpoint.consumed || 0, checkpoint.lastSyncedAt || 0) ||
      (d.opened > (checkpoint.consumed || 0) &&
        (!checkpoint.lastSyncedAt ||
          d.opened - checkpoint.lastSyncedAt >= historyMs ||
          checkpoint.lastPlay > checkpoint.lastSyncedAt)));
  // Rotate after each completed or paused slice. If nobody else is waiting,
  // keep the current reader open instead of reconnecting every two minutes.
  function scanTasks(date) {
    const tasks = [];
    const last = scans.indexOf(lastWorker);
    for (let i = 1; i <= scans.length; i++) {
      const worker = scans[(last + i) % scans.length];
      if (!worker.enabled) continue;
      const { kind, id, retry, manualKey, nightlyKey } = worker;
      if (id && id !== checkpoint[manualKey]) {
        tasks.push({
          kind,
          worker,
          date: null,
          manualId: id,
          after: retry?.id === id ? retry.after : null,
        });
      } else if (date && date !== checkpoint[nightlyKey])
        tasks.push({ kind, worker, date, manualId: null });
    }
    return tasks;
  }
  function foreground(d) {
    if (!metadataMs || (!d.albums && !d.artwork.length)) return {};
    // Another tab showing the same albums or a subset of the same covers
    // shares the result, regardless of its open time or lease sequence.
    const needed = (last) =>
      !last ||
      d.manual > last.at ||
      d.artwork.some((key) => !last.keys.has(key));
    return {
      albums: d.albums && needed(lastAlbums),
      art: d.artwork.length > 0 && needed(lastArt),
    };
  }
  // Use one priority order for the worker and the dashboard. No viewer,
  // release identifier or artwork key needs to leave the collector.
  function queue() {
    const d = demand(),
      date = night();
    const tasks = scanTasks(date);
    const scheduled = date && date !== checkpoint.lastNight;
    if (scheduled || historyRequested(d))
      tasks.unshift({
        kind: "history",
        date: scheduled ? date : null,
        after: checkpoint.historyAfter,
      });
    const { albums, art } = foreground(d);
    if (albums)
      tasks.push({
        kind: "albums",
        artwork: d.artwork,
        after: checkpoint.albumsAfter,
      });
    if (art)
      tasks.push({
        kind: "artwork",
        artwork: d.artwork,
        after: checkpoint.artAfter,
      });
    return tasks;
  }
  // Keep suspended work visible and retain each worker's durable cursor.
  // Only release the reader for history while background work is paused.
  const allowed = (task) => task.kind === "history" || !backgroundPaused;
  const ready = (task) => allowed(task) && !(task.after > now());
  function next(tasks) {
    // The nightly pass always starts with history. During a daytime refresh
    // cooldown, let existing work continue until the history slot opens.
    const first = tasks[0];
    if (first?.kind === "history" && first.date && !ready(first)) return;
    return tasks.find(ready);
  }
  function needed(task) {
    if (!quiet() || !allowed(task)) return false;
    const d = demand(),
      date = night();
    if (task.kind === "history")
      return task.date ? date === task.date : d.visible;
    if (date && date !== checkpoint.lastNight) return false;
    if (historyRequested(d) && !(checkpoint.historyAfter > now())) return false;
    if (task.worker) {
      if (
        now() >= task.yieldAt &&
        scanTasks(date).some((t) => t.worker !== task.worker && ready(t))
      )
        return false;
      return task.date ? date === task.date : task.manualId === task.worker.id;
    }
    if (task.kind === "artwork")
      return task.artwork.every((k) => d.artwork.includes(k));
    return d.albums;
  }
  function cancelIfNeeded() {
    if (job && !needed(job)) job.paused = true;
  }
  function wakeAt() {
    if (!connected) return Infinity;
    const ms = now();
    let at = Infinity;
    function consider(deadline) {
      if (deadline > ms) at = Math.min(at, deadline);
    }
    if (settings.nightMinutes) {
      if (windowEdge <= ms) windowEdge = nextWindowEdge(ms, settings);
      consider(windowEdge);
    }
    for (const view of Object.values(views))
      if (!view.closed) consider(view.expires);
    if (!playing) consider(quietAfter);
    if (job) {
      if (!job.paused) consider(job.yieldAt);
      if (job.kind !== "history" && historyRequested(demand()))
        consider(checkpoint.historyAfter);
    } else if (quiet()) {
      const tasks = queue();
      if (next(tasks)) return ms;
      for (const task of tasks) if (allowed(task)) consider(task.after);
    }
    return at;
  }
  function status(tasks) {
    if (!connected) return "offline";
    if (job && !job.paused) return job.date ? "maintenance" : "syncing";
    if (tasks[0]?.kind === "history" || next(tasks))
      return playing ? "playing" : quiet() ? "waiting" : "cooldown";
    return checkpoint.failed ? "error" : "idle";
  }
  function publish(force = false) {
    const tasks = queue();
    const state = status(tasks),
      seenAt = now(),
      activeTask = job && !job.paused ? job.kind : null,
      pendingTasks = [...new Set(tasks.map((t) => t.kind))].filter(
        (kind) => kind !== activeTask,
      ),
      historyReadyAt =
        pendingTasks.includes("history") && checkpoint.historyAfter > seenAt
          ? checkpoint.historyAfter
          : null,
      resumeAt =
        connected && !playing && quietAfter > seenAt ? quietAfter : null;
    if (
      !force &&
      lastSaved?.state === state &&
      lastSaved.activeTask === activeTask &&
      lastSaved.historyReadyAt === historyReadyAt &&
      lastSaved.pendingTasks.join() === pendingTasks.join() &&
      lastSaved.playing === playing &&
      lastSaved.quietAfter === resumeAt &&
      seenAt - lastSaved.seenAt < 15000
    )
      return pending;
    const schedule = ({ enabled }) => ({ start, enabled, playing });
    const snapshot = {
      ...checkpoint,
      state,
      activeTask,
      pendingTasks,
      historyReadyAt,
      connected,
      playing,
      quietAfter: resumeAt,
      seenAt,
      genreSchedule: schedule(genres),
      artSchedule: schedule(covers),
      trackSchedule: schedule(tracks),
    };
    lastSaved = snapshot;
    pending = pending.catch(() => {}).then(() => save(snapshot));
    return pending;
  }
  return {
    wakeAt,
    heartbeat: () => publish(),
    observe(active) {
      const changed = !connected || active !== playing;
      connected = true;
      if (active || playing) {
        checkpoint.lastPlay = now();
        quietAfter = now() + 2 * minute;
      }
      playing = active;
      cancelIfNeeded();
      // Transport changes are immediate even with no queued work.
      if (changed) return publish();
    },
    disconnect() {
      connected = false;
      playing = false;
      cancelIfNeeded();
      return publish();
    },
    setViews(value) {
      const previous = demand();
      if (!previous.albums) lastAlbums = null;
      if (!previous.artwork.length) lastArt = null;
      // The listener may receive a renewal while another connection is
      // reading the previous snapshot. Don't shorten a current lease.
      for (const [id, v] of Object.entries(value ?? {})) {
        const old = views[id];
        if (!v.closed && old?.seq && !old.closed && old.seq === v.seq)
          v.expires = Math.max(old.expires, v.expires);
      }
      views = value ?? {};
      cancelIfNeeded();
    },
    renewViews({ ids, expires } = {}) {
      if (!Array.isArray(ids) || !Number.isSafeInteger(expires)) return;
      const ms = now();
      for (const id of ids) {
        if (typeof id !== "string" || !Object.hasOwn(views, id)) continue;
        const v = views[id];
        if (!v.closed && v.expires > ms && expires > v.expires)
          v.expires = expires;
      }
    },
    setBackgroundPaused(paused) {
      backgroundPaused = paused;
      cancelIfNeeded();
    },
    setManualScan(id) {
      genres.id = id || null;
      cancelIfNeeded();
    },
    setArtworkScan(id) {
      covers.id = id || null;
      cancelIfNeeded();
    },
    setTrackScan(id) {
      tracks.id = id || null;
      cancelIfNeeded();
    },
    async tick() {
      cancelIfNeeded();
      if (job || !quiet()) return publish();
      const task = next(queue());
      if (!task) return publish();
      const isHistory = task.kind === "history";
      job = task;
      if (task.worker) {
        task.yieldAt = now() + 2 * minute;
        lastWorker = task.worker;
      }
      const shouldYield = () => !!task.paused || !needed(task);
      try {
        if (isHistory && task.date) checkpoint.lastNight = task.date;
        // Reserve maintenance before contacting Roon, even across a restart.
        await publish(true);
        if (shouldYield()) return;
        if (isHistory) {
          const ok = await history({
            full: !!task.date,
            shouldYield,
          });
          checkpoint.consumed = now();
          checkpoint.updatedAt = now();
          checkpoint.failed = !ok;
          if (ok) checkpoint.lastSyncedAt = now();
        } else if (task.worker) {
          const { worker, date, manualId } = task;
          const changed = await worker.run({
            date,
            manualId,
            ...(worker === genres && { artwork: demand().artwork }),
            shouldYield,
          });
          if (changed) checkpoint.updatedAt = now();
          // Partial scans have their own durable cursor. Resume when quiet,
          // and only within this maintenance window for an automatic pass.
          if (!shouldYield()) {
            if (date) checkpoint[worker.nightlyKey] = date;
            else checkpoint[worker.manualKey] = manualId;
          }
        } else {
          const options = {
            limit,
            shouldYield,
            albums: task.kind === "albums",
            artwork: task.artwork,
          };
          const changed =
            task.kind === "artwork"
              ? await artwork(options)
              : await metadata(options);
          if (changed) checkpoint.updatedAt = now();
          if (!shouldYield()) {
            // One bounded batch per visible selection. A failed or paused
            // batch can retry after its deadline while demand remains.
            const served = { at: now(), keys: new Set(task.artwork) };
            if (task.kind === "albums") lastAlbums = served;
            else lastArt = served;
          }
        }
      } catch (e) {
        if (e.code === "SYNC_PAUSED") return;
        if (isHistory) {
          checkpoint.failed = true;
          checkpoint.consumed = now();
        } else if (task.worker) {
          // A failed automatic attempt waits for another night. Back off if
          // the manual job store itself is unavailable and still says queued.
          if (task.date) checkpoint[task.worker.nightlyKey] = task.date;
          else task.worker.retry = { id: task.manualId, after: now() + minute };
        }
        throw e;
      } finally {
        if (isHistory) checkpoint.historyAfter = now() + minute;
        else if (!task.worker) {
          const paused = shouldYield();
          const after = now() + (paused ? minute : metadataMs);
          if (task.kind === "albums") checkpoint.albumsAfter = after;
          else checkpoint.artAfter = after;
        }
        job = null;
        await publish(true);
      }
    },
  };
}

// Changes can interrupt a running task. Leave one timer armed while it runs
// for deadlines such as a view expiry or the end of the maintenance window.
export function readAlarm(reads, onError) {
  let alarm;
  function arm() {
    clearTimeout(alarm);
    const at = reads.wakeAt();
    if (Number.isFinite(at))
      alarm = setTimeout(run, Math.max(0, at - Date.now()));
  }
  function run() {
    const pending = reads.tick();
    arm();
    return pending.catch(onError).finally(arm);
  }
  return { arm, run };
}
