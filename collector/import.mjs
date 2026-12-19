import { lockHistory, preserveProfile } from "../server/archive.mjs";
import { pool, getMeta, putMeta } from "../server/db.mjs";
import { readLoom, digest, normalizeLoom } from "./loom.mjs";
const pageSize = 100;
const signature = (rows) =>
  digest(rows.map((r) => [r.trackKey, r.playedAt, r.secondsPlayed]));

export class SyncPaused extends Error {
  code = "SYNC_PAUSED";
  constructor() {
    super("History sync paused");
  }
}

export function checkSync(shouldYield) {
  if (shouldYield?.()) throw new SyncPaused();
}

export async function importSocket(socket, expected, options = {}) {
  checkSync(options.shouldYield);
  return readLoom(socket, (source) => importSource(source, expected, options));
}

function normalizeBatch(rows, source, tail) {
  return rows.map((row) => {
    const play = normalizeLoom(row, source, 0);
    if (tail.at !== play.at) {
      tail.at = play.at;
      tail.counts = Object.create(null);
    }
    const n = Object.hasOwn(tail.counts, row.trackKey)
      ? tail.counts[row.trackKey]
      : 0;
    tail.counts[row.trackKey] = n + 1;
    return n ? normalizeLoom(row, source, n) : play;
  });
}

// A growing count alone cannot identify new plays. Require the previous full
// head at the exact offset, a strictly newer prefix and the same cached scope.
// Large gaps, changes at the boundary and ambiguous ties use the staged path.
async function prefixDelta(source, old, first, read, scope) {
  const added = source.total - old.total;
  if (
    !Number.isSafeInteger(old.total) ||
    old.total <= 0 ||
    added <= 0 ||
    added > 10 * pageSize
  )
    return;
  // Reuse the overlapping part of the opening page. With one new play only
  // one additional row is needed to reconstruct the entire old signature.
  const rows = first.slice();
  const needed = added + Math.min(pageSize, old.total);
  while (rows.length < needed) {
    rows.push(
      ...(await read(rows.length, Math.min(pageSize, needed - rows.length))),
    );
  }
  const anchor = rows.slice(added);
  if (signature(anchor) !== old.head) return;
  const boundary = normalizeLoom(anchor[0], source, 0).at;
  const cached = await pool.query(
    "SELECT count(*)::int AS n, max(body->>'at') AS latest, bool_and(body->>'profile'=$2) AS same FROM plays WHERE body->>'sourceScope'=$1",
    [scope, source.profile],
  );
  const { n, latest, same } = cached.rows[0];
  if (n !== old.total || latest !== boundary || !same) return;
  const normalized = normalizeBatch(rows.slice(0, added), source, {});
  if (
    normalized.some(
      (r, i) => r.at <= boundary || (i > 0 && r.at > normalized[i - 1].at),
    )
  )
    return;
  return normalized;
}

export async function importSource(
  source,
  expected,
  { full = false, shouldYield = () => false } = {},
) {
  checkSync(shouldYield);
  if (
    expected &&
    (expected.core !== source.core || expected.profileId !== source.profileId)
  )
    throw Error("Loom returned a different reader scope");
  if (!Number.isSafeInteger(source.total) || source.total < 0)
    throw Error("Invalid Loom history total");
  const scope = digest([source.core, source.profileId]),
    key = "sync:" + scope;
  async function read(start, count) {
    checkSync(shouldYield);
    const rows = await source.get(start, count);
    checkSync(shouldYield);
    if (!Array.isArray(rows) || rows.length !== count)
      throw Error("Incomplete Loom history page");
    return rows;
  }
  const first = source.total
    ? await read(0, Math.min(source.total, pageSize))
    : [];
  const head = signature(first),
    old = await getMeta(key);
  if (!source.total && old?.total > 0)
    throw Error("Waiting for confirmation of an empty history");
  const summary = source.profile + " · " + source.total + " plays";
  const canReuse =
    !full &&
    old?.done &&
    (old.profile == null || old.profile === source.profile);
  if (canReuse && old.head === head && old.total === source.total) {
    checkSync(shouldYield);
    await putMeta("historyProvider", "Loom");
    return summary;
  }
  const delta =
    canReuse && (await prefixDelta(source, old, first, read, scope));
  checkSync(shouldYield);
  const client = await pool.connect();
  const verifyHead = async () => {
    if (source.total && signature(await read(0, first.length)) !== head)
      throw Error("New history arrived during import, retrying");
  };
  try {
    let appended = false;
    if (delta) {
      await verifyHead();
      await client.query("BEGIN");
      await lockHistory(client);
      const inserted = await client.query(
        "INSERT INTO plays SELECT x->>'id', x FROM jsonb_array_elements($1::jsonb) x ON CONFLICT(id) DO NOTHING",
        [JSON.stringify(delta)],
      );
      appended = inserted.rowCount === delta.length;
      if (!appended) await client.query("ROLLBACK");
      else {
        checkSync(shouldYield);
        await preserveProfile(client, scope, delta);
      }
    }
    if (!appended) {
      let offset = 0,
        tail = {};
      if (
        !full &&
        old &&
        !old.done &&
        old.head === head &&
        old.total === source.total &&
        old.profile === source.profile
      ) {
        offset = old.offset;
        tail = old.tail;
      }
      while (offset < source.total) {
        checkSync(shouldYield);
        const rows =
          offset === 0
            ? first
            : await read(offset, Math.min(pageSize, source.total - offset));
        const batch = normalizeBatch(rows, source, tail);
        await client.query("BEGIN");
        // Keep the previous checkpoint intact until a fresh first page and
        // its corresponding offset are committed together.
        if (!offset)
          await client.query("DELETE FROM import_stage WHERE scope=$1", [
            scope,
          ]);
        offset += rows.length;
        await client.query(
          "INSERT INTO import_stage SELECT $1,x->>'id',x FROM jsonb_array_elements($2::jsonb) x ON CONFLICT(scope,id) DO UPDATE SET body=excluded.body",
          [scope, JSON.stringify(batch)],
        );
        await client.query(
          "INSERT INTO metadata VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
          [
            key,
            {
              head,
              total: source.total,
              offset,
              tail,
              profile: source.profile,
            },
          ],
        );
        checkSync(shouldYield);
        await client.query("COMMIT");
      }
      await verifyHead();
      checkSync(shouldYield);
      await client.query("BEGIN");
      await lockHistory(client);
      const staged = await client.query(
        "SELECT count(*)::int AS n FROM import_stage WHERE scope=$1",
        [scope],
      );
      if (staged.rows[0].n !== source.total)
        throw Error("Incomplete staged history");
      await preserveProfile(client, scope);
      await client.query("DELETE FROM plays WHERE body->>'sourceScope'=$1", [
        scope,
      ]);
      await client.query(
        "INSERT INTO plays SELECT id,body FROM import_stage WHERE scope=$1 ON CONFLICT(id) DO UPDATE SET body=excluded.body",
        [scope],
      );
      await client.query("DELETE FROM import_stage WHERE scope=$1", [scope]);
    }
    await client.query(
      "INSERT INTO metadata VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
      [
        key,
        {
          head,
          total: source.total,
          done: true,
          checked: Date.now(),
          profile: source.profile,
        },
      ],
    );
    await client.query(
      "INSERT INTO metadata VALUES ('historyProvider', to_jsonb('Loom'::text)) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
    );
    checkSync(shouldYield);
    await client.query("COMMIT");
    return summary;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
export async function syncLoom(options = {}) {
  checkSync(options.shouldYield);
  const paths = JSON.parse(process.env.LOOM_SOCKETS || "[]");
  if (!paths.length) {
    await putMeta(
      "loom",
      "Historical import awaits a profile-scoped Loom connection.",
    );
    return false;
  }
  const results = [];
  let ok = true;
  for (const socket of paths) {
    try {
      results.push(await importSocket(socket, undefined, options));
    } catch (e) {
      if (e.code === "SYNC_PAUSED") throw e;
      ok = false;
      results.push("History reader: " + e.message);
    }
  }
  checkSync(options.shouldYield);
  await putMeta("loom", results.join(" · "));
  return ok;
}
