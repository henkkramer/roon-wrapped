import { pool, putMeta } from "../server/db.mjs";

// Keep one compact snapshot per worker, separate from the progress rows read
// by Admin. Each worker already commits its attempt and job.done together, so
// the same cursor survives a crash without rewriting the list for every album.
export async function scanQueue(key, job, core, build) {
  const {
    rows: [{ revision, queue }],
  } = await pool.query(
    `SELECT jsonb_build_array(
       (SELECT version FROM wrapped_corrections),
       (SELECT body FROM metadata WHERE key='historyProvider'),
       (SELECT body->'checked' FROM metadata WHERE key='libraryIndex'),
       (SELECT body->'lastSyncedAt' FROM metadata WHERE key='syncState')
     )::text AS revision,
     (SELECT body FROM metadata WHERE key=$1 AND body->>'id'=$2) AS queue`,
    [key, job.id],
  );
  // A new pairing, import or correction can change which editions qualify.
  // Rebuild using per-edition scan IDs to exclude already committed attempts.
  if (
    queue?.revision === revision &&
    queue.core === (core ?? null) &&
    queue.mode === job.mode &&
    Array.isArray(queue.items) &&
    Number.isInteger(queue.offset) &&
    queue.offset >= 0 &&
    queue.offset <= job.done &&
    queue.offset + queue.items.length === job.total
  )
    return queue.items.slice(job.done - queue.offset);

  const items = await build();
  await putMeta(key, {
    id: job.id,
    core: core ?? null,
    mode: job.mode,
    revision,
    offset: job.done,
    items,
  });
  return items;
}
