import { submission, SubmissionError } from "./submission.mjs";

// A hidden tab closes its lease. Expiry covers a killed browser, lost phone
// connection or a pagehide request that never reached the dashboard.
const leaseMs = 35_000;
const maxViews = 64;
export function updateViews(views, input, now) {
  const {
    id,
    seq,
    action,
    need = "history",
    artwork = [],
    visibleAlbums = [],
  } = input ?? {};
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{32}$/.test(id) ||
    !Number.isSafeInteger(seq) ||
    seq < 1 ||
    !["open", "heartbeat", "refresh", "close"].includes(action) ||
    !["history", "albums", "genres"].includes(need) ||
    !Array.isArray(visibleAlbums) ||
    visibleAlbums.length > 24 ||
    visibleAlbums.some(
      (id) =>
        typeof id !== "string" || !/^[^/]{1,128}\/[1-9]\d{0,31}$/.test(id),
    ) ||
    !Array.isArray(artwork) ||
    artwork.length > 32 ||
    !artwork.every(
      (k) =>
        typeof k === "string" && /^(?:api:)?[a-zA-Z0-9._-]{1,256}$/.test(k),
    )
  )
    throw new SubmissionError(400, "Invalid dashboard update.");
  const kept = Object.fromEntries(
    Object.entries(views).filter(([, v]) => v.expires > now),
  );
  const previous = kept[id];
  if (
    previous &&
    (previous.seq >= seq || (previous.closed && action === "heartbeat"))
  )
    return kept;
  if (!previous && Object.keys(kept).length >= maxViews) {
    const old = Object.keys(kept).find((k) => kept[k].closed);
    if (!old) throw new SubmissionError(429, "Too many active dashboards.");
    delete kept[old];
  }
  // Keep the sequence for a short time so a delayed network packet cannot
  // accidentally bring back a closed tab.
  const row = { seq, expires: now + leaseMs };
  kept[id] =
    action === "close"
      ? { ...row, closed: true }
      : {
          ...row,
          need,
          artwork: [...new Set(artwork)],
          opened:
            action === "open" || !previous?.opened ? now : previous.opened,
          manual: action === "refresh" ? now : previous?.manual || 0,
        };
  return kept;
}

export function visibleDemand(views, now) {
  const active = Object.values(views).filter(
    (v) => !v.closed && v.expires > now,
  );
  return {
    visible: active.length > 0,
    opened: Math.max(0, ...active.map((v) => v.opened)),
    manual: Math.max(0, ...active.map((v) => v.manual)),
    albums: active.some((v) => v.need === "albums"),
    genres: active.some((v) => v.need === "genres"),
    artwork: [...new Set(active.flatMap((v) => v.artwork))].slice(0, 128),
  };
}

export async function registerView(db, input) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      "INSERT INTO metadata VALUES('syncViews','{}') ON CONFLICT DO NOTHING",
    );
    const {
      rows: [{ body }],
    } = await c.query(
      "SELECT body FROM metadata WHERE key='syncViews' FOR UPDATE",
    );
    const next = updateViews(body, input, Date.now());
    // Keep only the most recent visible history rows for the next scan.
    // These local hints never initiate a lookup or extend a dashboard lease.
    if (
      next !== body &&
      input.action !== "close" &&
      input.visibleAlbums?.length
    ) {
      await c.query(
        `INSERT INTO metadata AS old(key,body) VALUES('genreHints',$1)
           ON CONFLICT(key) DO UPDATE SET body=excluded.body
           WHERE old.body->'albums' IS DISTINCT FROM excluded.body->'albums'
              OR (old.body->>'at')::bigint < $2`,
        [
          { albums: [...new Set(input.visibleAlbums)], at: Date.now() },
          Date.now() - 3600000,
        ],
      );
    }
    await c.query("UPDATE metadata SET body=$1 WHERE key='syncViews'", [next]);
    await c.query("NOTIFY wrapped_sync");
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

const tasks = new Set(["history", "albums", "artwork", "genres", "tracklists"]);
export function syncStatus(saved, now = Date.now()) {
  const live = saved?.seenAt > now - 35_000;
  const connected = live && !!saved.connected;
  const playing =
    connected &&
    !!(
      saved.playing ??
      saved.genreSchedule?.playing ??
      saved.artSchedule?.playing ??
      saved.state === "playing"
    );
  // Use the server clock. A phone may have a different clock, and a
  // collector heartbeat may land a few seconds after the wait expires.
  const quietSeconds =
    connected && !playing && saved.quietAfter > now
      ? Math.ceil((saved.quietAfter - now) / 1000)
      : 0;
  const state = live ? saved.state : "stale";
  // Publish only the type of work. Album IDs, view leases and collector
  // checkpoints stay private. Older collectors have no task information.
  const activity = {};
  if (live && Array.isArray(saved.pendingTasks)) {
    const active =
      connected && tasks.has(saved.activeTask) ? saved.activeTask : null;
    const pending = [
      ...new Set(
        saved.pendingTasks.filter((t) => t !== active && tasks.has(t)),
      ),
    ];
    activity.activeTask = active;
    activity.pendingTasks = pending;
    activity.historyFailed = saved.failed === true;
    activity.historyReadyAt =
      pending.includes("history") &&
      Number.isSafeInteger(saved.historyReadyAt) &&
      saved.historyReadyAt > now
        ? saved.historyReadyAt
        : null;
  }
  return {
    ...activity,
    state: state === "cooldown" && !quietSeconds ? "waiting" : state,
    connected,
    playing,
    quietSeconds,
    lastSyncedAt: saved?.lastSyncedAt ?? null,
    updatedAt: saved?.updatedAt ?? null,
  };
}

// Shared control is independent of a dashboard lease and of the collector's
// heartbeat. Neither closing a view nor writing syncState can clear it.
export function syncSnapshot(meta) {
  return {
    ...syncStatus(meta.syncState),
    backgroundPaused: meta.backgroundPaused === true,
  };
}

export function handleSync(db) {
  return async (req, res) => {
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    try {
      if (req.method !== "GET" && req.method !== "POST") {
        res.setHeader("allow", "GET, POST");
        throw new SubmissionError(405, "Unsupported method.");
      }
      if (!db) throw new SubmissionError(404, "Demo mode uses local data.");
      if (req.method === "POST") {
        const input = await submission(req, "1", 12 * 1024);
        if (
          input?.action === "pauseBackground" ||
          input?.action === "continueBackground"
        ) {
          if (Object.keys(input).length !== 1)
            throw new SubmissionError(400, "Invalid background sync request.");
          await db.query(
            `INSERT INTO metadata AS old(key,body) VALUES ('backgroundPaused',$1::jsonb)
            ON CONFLICT(key) DO UPDATE SET body=excluded.body
            WHERE old.body IS DISTINCT FROM excluded.body`,
            [input.action === "pauseBackground"],
          );
        } else await registerView(db, input);
      }
      const { rows } = await db.query(
        "SELECT key,body FROM metadata WHERE key IN ('syncState','backgroundPaused')",
      );
      res.end(
        JSON.stringify(
          syncSnapshot(
            Object.fromEntries(rows.map(({ key, body }) => [key, body])),
          ),
        ),
      );
    } catch (e) {
      const known = e instanceof SubmissionError;
      res.statusCode = known ? e.status : 503;
      res.end(
        JSON.stringify({
          error: known ? e.message : "Sync status unavailable.",
        }),
      );
    }
  };
}

// Share one short lease renewal across connected dashboards. A stream alone
// cannot create a view, reopen a closed tab, or request a new history pass.
export async function renewViews(db, ids, now = Date.now()) {
  if (!ids.length) return new Set();
  const { rows } = await db.query(
    `UPDATE metadata m SET body = (
      SELECT jsonb_object_agg(key,
        CASE WHEN key = ANY($1) AND value->>'closed' IS NULL AND (value->>'expires')::bigint > $3
          THEN jsonb_set(value, '{expires}', to_jsonb($2::bigint))
          ELSE value END)
      FROM jsonb_each(m.body))
    WHERE m.key='syncViews' AND m.body ?| $1::text[]
    RETURNING ARRAY(SELECT key FROM jsonb_each(m.body)
                      WHERE key=ANY($1) AND value->>'closed' IS NULL
                        AND (value->>'expires')::bigint > $3) AS active,
              pg_notify('wrapped_lease', json_build_object('ids',$1::text[],'expires',$2::bigint)::text)`,
    [ids, now + leaseMs, now],
  );
  return new Set(rows[0]?.active);
}
