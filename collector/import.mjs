import { pool, getMeta, putMeta } from "../server/db.mjs";
import { readLoom, digest, normalizeLoom } from "./loom.mjs";
const pageSize = 100;
const signature = (rows) =>
  digest(rows.map((r) => [r.trackKey, r.playedAt, r.secondsPlayed]));
export async function importSocket(socket, expected) {
  return readLoom(socket, async (source) => {
    if (
      expected &&
      (expected.core !== source.core || expected.profileId !== source.profileId)
    )
      throw Error("Loom returned a different reader scope");
    const scope = digest([source.core, source.profileId]),
      key = "sync:" + scope;
    const first = source.total
      ? await source.get(0, Math.min(source.total, pageSize))
      : [];
    const head = signature(first),
      old = await getMeta(key);
    if (!source.total && old?.total > 0)
      throw Error("Waiting for confirmation of an empty history");
    if (
      old?.done &&
      old.head === head &&
      old.total === source.total &&
      Date.now() - old.checked < 86400000
    ) {
      await putMeta("historyProvider", "Loom");
      return source.profile + " · " + source.total + " plays";
    }
    const client = await pool.connect();
    try {
      let offset = 0,
        tail = {};
      if (old && !old.done && old.head === head && old.total === source.total) {
        offset = old.offset;
        tail = old.tail;
      } else
        await client.query("DELETE FROM import_stage WHERE scope=$1", [scope]);
      while (offset < source.total) {
        const rows =
          offset === 0
            ? first
            : await source.get(
                offset,
                Math.min(pageSize, source.total - offset),
              );
        const batch = rows.map((row) => {
          if (tail.at !== row.playedAt) tail = { at: row.playedAt, counts: {} };
          const n = tail.counts[row.trackKey] || 0;
          tail.counts[row.trackKey] = n + 1;
          return normalizeLoom(row, source, n);
        });
        offset += rows.length;
        await client.query("BEGIN");
        await client.query(
          "INSERT INTO import_stage SELECT $1,x->>'id',x FROM jsonb_array_elements($2::jsonb) x ON CONFLICT(scope,id) DO UPDATE SET body=excluded.body",
          [scope, JSON.stringify(batch)],
        );
        await client.query(
          "INSERT INTO metadata VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
          [key, { head, total: source.total, offset, tail }],
        );
        await client.query("COMMIT");
      }
      if (source.total && signature(await source.get(0, first.length)) !== head)
        throw Error("New history arrived during import, retrying");
      await client.query("BEGIN");
      const staged = await client.query(
        "SELECT count(*)::int AS n FROM import_stage WHERE scope=$1",
        [scope],
      );
      if (staged.rows[0].n !== source.total)
        throw Error("Incomplete staged history");
      await client.query("DELETE FROM plays WHERE body->>'sourceScope'=$1", [
        scope,
      ]);
      await client.query(
        "INSERT INTO plays SELECT id,body FROM import_stage WHERE scope=$1 ON CONFLICT(id) DO UPDATE SET body=excluded.body",
        [scope],
      );
      await client.query("DELETE FROM import_stage WHERE scope=$1", [scope]);
      await client.query(
        "INSERT INTO metadata VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
        [key, { head, total: source.total, done: true, checked: Date.now() }],
      );
      await client.query("COMMIT");
      {
        await putMeta("historyProvider", "Loom");
        return source.profile + " · " + source.total + " plays";
      }
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  });
}
export async function syncLoom() {
  const paths = JSON.parse(process.env.LOOM_SOCKETS || "[]");
  if (!paths.length) {
    await putMeta(
      "loom",
      "Historical import awaits a profile-scoped Loom connection.",
    );
    return;
  }
  const results = [];
  for (const socket of paths) {
    try {
      results.push(await importSocket(socket));
    } catch (e) {
      results.push("History reader: " + e.message);
    }
  }
  await putMeta("loom", results.join(" · "));
}
