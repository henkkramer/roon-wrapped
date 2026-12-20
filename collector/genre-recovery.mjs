import { dataset, getMeta, pool } from "../server/db.mjs";
import { activeScan, queueScan } from "../server/genre-scan.mjs";
import { genreReason, knownGenre } from "../server/genre-review.mjs";
import { readGenres } from "./genre-worker.mjs";
import { scanQueue } from "./scan-queue.mjs";

const day = 86400000;

// Use the same corrected editions and usable tags as the dashboard. Hints
// order existing plays only. An arbitrary client key cannot trigger a read.
export function genreCandidates(
  data,
  job,
  { core, artwork = [], hints, now = Date.now() },
) {
  const covers = new Set(artwork);
  const recent = new Set(hints?.at > now - day ? hints.albums : []);
  const selected = new Set(job.visibleAlbums);
  const candidates = [];
  const all = job.mode === "all";
  const groups = Map.groupBy(
    data.rows.filter(
      (r) => r.source === "Loom" && (all || !knownGenre(r.genre)),
    ),
    (r) => r.albumId,
  );
  for (const [key, rows] of groups) {
    if (
      typeof key !== "string" ||
      !key.startsWith(core + "/") ||
      !/^[1-9]\d*$/.test(key.slice(core.length + 1))
    )
      continue;
    const reason = genreReason(data, key, rows);
    if (reason === "unlinked") continue;
    const previous = data.genreAttempts.get(key);
    if (previous?.genre_scan_id === job.id) continue;
    if (!all && previous?.genres.length) continue;
    // Inconclusive historical results and pending requests are due on the
    // first night. Give confirmed empty albums longer between rechecks.
    if (
      job.source === "nightly" &&
      previous?.genre_scan_id &&
      reason === "empty" &&
      Number(previous.checked) > now - 7 * day
    )
      continue;
    const visible = selected.has(key) || rows.some((r) => covers.has(r.image));
    let last = 0;
    for (const r of rows) last = Math.max(last, Date.parse(r.at) || 0);
    candidates.push({
      key,
      priority:
        job.visibleAlbums?.[0] === key
          ? 3
          : visible
            ? 2
            : recent.has(key)
              ? 1
              : 0,
      last,
      // Prioritise unchecked albums before retrying previously failed lookups.
      retryAt:
        job.source === "nightly" && previous?.genre_scan_id
          ? Number(previous.checked)
          : 0,
    });
  }
  return candidates
    .sort(
      (a, b) =>
        a.retryAt - b.retryAt ||
        b.priority - a.priority ||
        b.last - a.last ||
        a.key.localeCompare(b.key),
    )
    .map((item) => item.key);
}

export const pendingManual = (job) =>
  job?.source === "manual" && activeScan(job) ? job.id : null;

async function startJob(date, manualId) {
  const current = await getMeta("genreJob");
  if (manualId) return pendingManual(current) === manualId ? current : null;
  if (!date || pendingManual(current)) return null;
  if (current?.date === date) return activeScan(current) ? current : null;
  return queueScan(pool, { mode: "unknown", date });
}

// If a collector exits mid-scan, its successor takes the same advisory
// lock and resumes from the per-edition scan IDs once the schedule allows.
export async function pauseInterruptedScan() {
  await pool.query(`UPDATE metadata SET body=body || '{"state":"paused"}'::jsonb
    WHERE key='genreJob' AND (body->>'state'='running' OR
      (body->>'source'='nightly' AND body->>'state'='queued'))`);
}

async function save(job) {
  const saved = await pool.query(
    "UPDATE metadata SET body=$1 WHERE key='genreJob' AND body->>'id'=$2",
    [job, job.id],
  );
  if (!saved.rowCount) throw Error("Genre scan was superseded");
}

// Checkpoint an attempt and its counters in one atomic statement. Even a
// full refresh must keep a usable prior classification on an empty/error.
async function recordAttempt(job, key, tags, status) {
  const next = { ...job, done: job.done + 1, [status]: job[status] + 1 };
  const result = await pool.query(
    `WITH progress AS (
       UPDATE metadata SET body=$1
       WHERE key='genreJob' AND body->>'id'=$2 AND body->>'state'='running'
       RETURNING 1
     )
     INSERT INTO album_info AS old(key,genres,genre_status,genre_scan_id)
     SELECT $3,$4::jsonb,$5,$2::text::uuid FROM progress
     ON CONFLICT(key) DO UPDATE SET
       genre_scan_id=excluded.genre_scan_id, checked=now(),
       genre_status=excluded.genre_status,
       genres=CASE WHEN (excluded.genre_status='tagged' AND $6::boolean)
                    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(old.genres) AS g
                                   WHERE btrim(g)<>'' AND lower(btrim(g))<>'unknown')
                   THEN excluded.genres ELSE old.genres END`,
    [next, job.id, key, JSON.stringify(tags), status, job.mode === "all"],
  );
  if (!result.rowCount) throw Error("Genre scan was superseded");
  Object.assign(job, next);
}

export async function recoverGenres(
  { date, manualId, core, artwork, shouldYield },
  read = readGenres,
) {
  if (shouldYield()) return 0;
  const provider = (await getMeta("historyProvider")) ?? "Loom";
  if (provider !== "Loom" && !manualId) return 0;
  const job = await startJob(date, manualId);
  if (!job) return 0;
  const before = job.done;
  try {
    if (!core || provider !== "Loom")
      throw Error("Genre scan needs a paired Loom history");
    const keys = await scanQueue("genreQueue", job, core, async () =>
      genreCandidates(await dataset({ forGenreScan: true }), job, {
        core,
        artwork,
        hints: await getMeta("genreHints"),
      }),
    );
    job.startedAt ??= Date.now();
    job.total = job.done + keys.length;
    job.state = "running";
    await save(job);
    if (keys.length && !shouldYield()) {
      await read({
        keys,
        core,
        shouldYield,
        record: (key, tags, status) => recordAttempt(job, key, tags, status),
      });
    }
    job.state = job.done === job.total ? "complete" : "paused";
    if (job.state === "complete") job.finishedAt = Date.now();
    await save(job);
    return job.done - before;
  } catch (error) {
    if (error.code === "SYNC_PAUSED" || shouldYield()) {
      job.state = "paused";
    } else {
      job.state = "error";
      job.finishedAt = Date.now();
    }
    await save(job);
    throw error;
  }
}
