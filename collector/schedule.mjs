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
    const { albums, art } = foreground(d);
    if (albums && !(checkpoint.albumsAfter > now()))
      return { kind: "metadata", artwork: d.artwork };
    if (art && !(checkpoint.artAfter > now()))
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
    if (retry && retry.id === manualId) consider(retry.after);
    if (artRetry && artRetry.id === artId) consider(artRetry.after);
    if (job) consider(job.yieldAt);
    else if (quiet()) {
      const task = next();
      if (task) {
        if (
          (task.kind === "night" || task.kind === "history") &&
          checkpoint.historyAfter > ms
        )
          consider(checkpoint.historyAfter);
        else return ms;
      } else {
        const { albums, art } = foreground(demand());
        if (albums) consider(checkpoint.albumsAfter);
        if (art) consider(checkpoint.artAfter);
      }
    }
    return at;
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
    setManualScan(id) {
      manualId = id || null;
      cancelIfNeeded();
    },
    setArtworkScan(id) {
      artId = id || null;
      cancelIfNeeded();
    },
    async tick() {
      cancelIfNeeded();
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
          if (!shouldYield()) {
            // One bounded batch per visible selection. A failed or paused
            // batch can retry after its deadline while demand remains.
            const served = { at: now(), keys: new Set(task.artwork) };
            if (task.kind === "metadata") lastAlbums = served;
            else lastArt = served;
          }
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
          const paused = shouldYield();
          const after = now() + (paused ? minute : metadataMs);
          if (task.kind === "metadata") checkpoint.albumsAfter = after;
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
