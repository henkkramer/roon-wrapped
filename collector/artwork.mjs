import { setTimeout as delay } from "node:timers/promises";
import { pool, getMeta, dataset } from "../server/db.mjs";
import { activeArtwork, queueArtwork, validCover } from "../server/artwork.mjs";
import { fetchCover, saveCover, openReader } from "./enrich.mjs";
import { scanQueue } from "./scan-queue.mjs";

const day = 86400000;
export function artworkCandidates(data, job, { core, now = Date.now() }) {
  const todo = [];
  for (const a of data.artwork.values()) {
    if (!a.count || a.status === "manual" || (a.image && job.mode !== "all"))
      continue;
    if (a.loom && (!core || !a.id.startsWith(core + "/"))) continue;
    if (!a.references.length && !a.loom) continue;
    const prev = data.artAttempts?.get(a.id);
    if (prev?.scan_id === job.id) continue;
    if (job.source === "nightly" && prev) {
      // Missing/deleted references change infrequently. A temporary outage
      // can retry next night. An explicit scan bypasses both cooldowns.
      const cooldown = ["notFound", "missing"].includes(prev.status)
        ? 7 * day
        : day / 2;
      if (Number(prev.checked) > now - cooldown) continue;
    }
    todo.push({ album: a, last: Number(prev?.checked) || 0 });
  }
  return todo
    .sort(
      (a, b) =>
        a.last - b.last ||
        b.album.count - a.album.count ||
        a.album.id.localeCompare(b.album.id),
    )
    .map((c) => c.album);
}

export async function pauseInterruptedArtwork() {
  await pool.query(`UPDATE metadata SET body=body || '{"state":"paused"}'::jsonb
    WHERE key='artJob' AND body->>'state'='running'`);
}

async function start(date, manualId) {
  const job = await getMeta("artJob");
  if (manualId)
    return job?.id === manualId && job.source === "manual" && activeArtwork(job)
      ? job
      : null;
  if (!date || (job?.source === "manual" && activeArtwork(job))) return null;
  if (job?.date === date) return activeArtwork(job) ? job : null;
  return queueArtwork(pool, "missing", date);
}

async function save(job) {
  const result = await pool.query(
    "UPDATE metadata SET body=$1 WHERE key='artJob' AND body->>'id'=$2",
    [job, job.id],
  );
  if (!result.rowCount) throw Error("Artwork scan superseded");
}

// Record an album and progress together. If interrupted after caching a new
// image, restarting the scan can reuse those bytes and finish the link.
async function record(job, a, status, image) {
  const key = status === "saved" ? "saved" : "missing";
  const updated = { ...job, done: job.done + 1, [key]: job[key] + 1 };
  const result = await pool.query(
    `WITH progress AS (
      UPDATE metadata SET body=$1 WHERE key='artJob' AND body->>'id'=$2 AND body->>'state'='running'
      RETURNING 1
    )
    INSERT INTO album_artwork AS old(key,image,status,scan_id)
      SELECT $3,$4,$5,$2::text::uuid FROM progress
      ON CONFLICT(key) DO UPDATE SET
        image=COALESCE(excluded.image,old.image), status=excluded.status,
        checked=now(), scan_id=excluded.scan_id`,
    [updated, job.id, a.id, image ?? null, status],
  );
  if (!result.rowCount) throw Error("Artwork scan superseded");
  Object.assign(job, updated);
}

export async function scanCovers(
  albums,
  { core, mode, shouldYield, record, download, cached, open, pause = delay },
) {
  let requests = 0,
    failures = 0;
  const pace = async () => {
    if (shouldYield()) return false;
    if (requests++) await pause(failures >= 3 ? 6000 : 1200);
    return !shouldYield();
  };
  const seen = new Map();
  async function check(key, sdk) {
    if (mode !== "all" && cached.has(key)) return "saved";
    if (seen.has(key)) return seen.get(key);
    if (!(await pace())) return;
    const status = await download(key, sdk);
    failures = status === "failed" ? failures + 1 : 0;
    seen.set(key, status);
    return status;
  }

  // Start one isolated reader lazily. Finish each album before moving on so
  // a long queue of stale references can make progress in short quiet slots.
  async function processAlbums(index, reader) {
    for (; index < albums.length; index++) {
      if (shouldYield()) return;
      const a = albums[index];
      const refresh = open && a.loom && a.id.startsWith(core + "/");
      let status = "missing",
        image;
      const tryKeys = async (keys) => {
        for (const ref of keys) {
          if (!validCover(ref)) continue;
          status = await check(ref, a.sdk);
          if (!status || shouldYield()) return false;
          if (status === "saved") {
            image = ref;
            break;
          }
        }
        return true;
      };
      if ((mode !== "all" || !refresh) && !(await tryKeys(a.references)))
        return;
      if (!image && refresh) {
        if (!reader) {
          if (shouldYield()) return;
          return open(
            async (r) => {
              if (r.core !== core)
                throw Error(
                  "Artwork reader connected to a different Roon Server",
                );
              return processAlbums(index, r);
            },
            { shouldYield },
          );
        }
        if (!(await pace())) return;
        const key = a.id.slice(core.length + 1);
        const album = await reader.albumDetails(key, false, {
          artworkOnly: true,
        });
        if (shouldYield()) return;
        const loaded =
          album?.key === key && album.status === "Loaded" && !album._incomplete;
        failures = loaded ? 0 : failures + 1;
        if (!loaded && status === "missing") status = "failed";
        const fresh = loaded ? album.image : null;
        if (
          !(await tryKeys(mode === "all" ? [fresh, ...a.references] : [fresh]))
        )
          return;
      }
      await record(a, status, image);
    }
  }
  await processAlbums(0);
}

export async function recoverArtwork(
  { date, manualId, shouldYield, core, service },
  {
    fetchImage = fetchCover,
    open = process.env.LOOM_BIN ? openReader : null,
    pause,
  } = {},
) {
  if (shouldYield()) return 0;
  const job = await start(date, manualId);
  if (!job) return 0;
  const before = job.done;
  try {
    let cached;
    const albums = await scanQueue("artQueue", job, core, async () => {
      const data = await dataset();
      cached = data.artKeys;
      return artworkCandidates(data, job, { core }).map(
        ({ id, references, loom, sdk }) => ({ id, references, loom, sdk }),
      );
    });
    // Image bytes may have committed just before an interrupted attempt.
    // On resume only read the cache keys, never image bytes or play history.
    if (!cached && albums.length)
      cached = new Set(
        (await pool.query("SELECT key FROM art")).rows.map((r) => r.key),
      );
    job.state = "running";
    job.total = job.done + albums.length;
    await save(job);
    const port =
      (await getMeta("artPort")) || Number(process.env.ROON_PORT || 9330);
    await scanCovers(albums, {
      core,
      mode: job.mode,
      shouldYield,
      cached,
      open,
      pause,
      download: async (key, sdk) => {
        const result = await fetchImage(service, key, sdk, port);
        await saveCover(key, result);
        return result.status;
      },
      record: (...args) => record(job, ...args),
    });
    job.state = job.done === job.total ? "complete" : "paused";
    await save(job);
    return job.done - before;
  } catch (e) {
    job.state = e.code === "SYNC_PAUSED" || shouldYield() ? "paused" : "error";
    await save(job);
    throw e;
  }
}
