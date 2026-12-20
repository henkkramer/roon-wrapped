import { artworkStatus } from "./artwork.mjs";
import { trackStatus } from "./tracklist-scan.mjs";
import { genreStatus } from "./genre-scan.mjs";
import { listen } from "./notifications.mjs";
import { reportCache } from "./reports.mjs";
import { renewViews, syncSnapshot, syncStatus } from "./sync.mjs";

// A single database listener and a shared status snapshot serve all clients.
// Streams carry only the public status fields and an opaque report revision.
export function liveUpdates(db, load) {
  const clients = new Map();
  let meta = {},
    ready = !db,
    reading = false,
    again = false;
  let heartbeat, expiry, progress, broadcast;
  const reports = reportCache(load, publish);

  function frame() {
    return (
      "data: " +
      JSON.stringify({
        revision: reports.revision(),
        sync: db ? syncSnapshot(meta) : null,
        genres: genreStatus(meta, !!db),
        tracklists: trackStatus(meta, !!db),
        artwork: artworkStatus(meta, !!db),
      }) +
      "\n\n"
    );
  }
  function send(res, text) {
    // Drop blocked connections rather than accumulating a queue per phone.
    if (res.writableNeedDrain || res.destroyed) return res.destroy();
    res.write(text);
  }
  function publish() {
    if (!clients.size || broadcast || reading) return;
    broadcast = setImmediate(() => {
      broadcast = undefined;
      if (reading) return;
      const text = frame();
      for (const res of clients.keys()) send(res, text);
    });
  }
  function expire() {
    clearTimeout(expiry);
    const remaining = meta.syncState?.seenAt + 35000 - Date.now();
    if (clients.size && remaining > 0) expiry = setTimeout(publish, remaining);
  }
  function disconnect() {
    for (const res of clients.keys()) res.end();
  }
  async function snapshot() {
    if (!db) return publish();
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      do {
        again = false;
        const { rows } = await db.query(
          "SELECT key,body FROM metadata WHERE key IN ('syncState','genreJob','artJob','trackJob','historyProvider','backgroundPaused')",
        );
        meta = Object.fromEntries(rows.map(({ key, body }) => [key, body]));
      } while (again && clients.size);
      expire();
    } catch {
      disconnect();
    } finally {
      reading = false;
      publish();
    }
  }

  function changed(topic) {
    if (topic.startsWith("synced:")) {
      reports.synced(Number(topic.slice(7)) || null);
      topic = "status";
    }
    if (topic.startsWith("seen:")) {
      if (!clients.size) return;
      if (!meta.syncState || syncStatus(meta.syncState).state === "stale")
        return void snapshot();
      meta.syncState.seenAt = Number(topic.slice(5));
      expire();
      return;
    }
    if (topic === "progress") {
      if (clients.size)
        progress ??= setTimeout(() => {
          progress = undefined;
          void snapshot();
        }, 3000);
      return;
    }
    if (topic === "status" || topic === "provider") {
      clearTimeout(progress);
      progress = undefined;
      reports.flush();
      if (clients.size) void snapshot();
      if (topic === "status") return;
    }
    reports.changed(topic);
  }
  const stop =
    db &&
    listen(db, changed, (online) => {
      ready = online;
      if (!online) disconnect();
      reports.availability(online);
    });

  async function pulse() {
    for (const res of clients.keys()) send(res, ": keepalive\n\n");
    const now = Date.now();
    const tabs = [...clients].filter(([, view]) => view.id);
    if (!db || !tabs.length) return;
    try {
      const active = await renewViews(
        db,
        [...new Set(tabs.map(([, v]) => v.id))],
        now,
      );
      // A server or laptop sleep may have outlasted the lease. Let EventSource
      // reconnect and post a fresh open. Never revive a closed or expired view.
      for (const [res, view] of tabs)
        if (!active.has(view.id) && now - view.opened >= 35000) res.end();
    } catch {
      disconnect();
    }
  }

  function open(req, res, url) {
    const id = url.searchParams.get("id");
    const site = req.headers["sec-fetch-site"];
    if (
      (site && site !== "same-origin") ||
      (req.headers.origin &&
        !["https://", "http://"].some(
          (scheme) => req.headers.origin === scheme + req.headers.host,
        ))
    )
      return res.writeHead(403).end();
    if (id !== null && !/^[a-f0-9]{32}$/.test(id))
      return res.writeHead(400).end();
    if (!ready || clients.size >= 128) return res.writeHead(503).end();

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    clients.set(res, { id, opened: Date.now() });
    res.once("close", () => {
      clients.delete(res);
      if (!clients.size) {
        clearInterval(heartbeat);
        clearTimeout(expiry);
        clearTimeout(progress);
        progress = undefined;
      }
    });
    if (clients.size === 1) {
      heartbeat = setInterval(pulse, 20000);
      void snapshot();
    } else if (!reading) send(res, frame());
  }
  return {
    open,
    reports,
    close() {
      disconnect();
      stop?.();
      reports.close();
    },
  };
}
