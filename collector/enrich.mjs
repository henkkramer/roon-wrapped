import { pool, getMeta, putMeta } from "../server/db.mjs";
import { withReader } from "./managed.mjs";
import { readLoom } from "./loom.mjs";
import { albumWork, enrichAlbums } from "./album-metadata.mjs";
let busy = false;
let nextIndex = 0;
async function updateLibrary(reader) {
  if (Date.now() < nextIndex) return;
  nextIndex = Date.now() + 15 * 60000;
  const old = await getMeta("libraryIndex");
  if (old?.core === reader.core && old.checked > Date.now() - 86400000) {
    nextIndex = old.checked + 86400000;
    return;
  }
  const expected = process.env.ROON_CORE_ID;
  if (expected && expected !== reader.core) return;
  const prior = await pool.query(
    "SELECT DISTINCT split_part(body->>'albumId','/',1) AS core FROM plays WHERE body->>'source'='Loom' AND body->>'albumId' IS NOT NULL",
  );
  if (prior.rows.some((r) => r.core !== reader.core)) return;
  const albums = await reader.libraryKeys();
  await putMeta("libraryIndex", {
    core: reader.core,
    checked: Date.now(),
    albums,
  });
  nextIndex = Date.now() + 86400000;
}
export async function enrich() {
  if (busy || !process.env.LOOM_BIN) return;
  busy = true;
  try {
    const work = Date.now() < nextIndex ? await albumWork(pool) : null;
    if (work && !work.length) return;
    await withReader(null, (p) =>
      readLoom(p, async (reader) => {
        await updateLibrary(reader).catch(() =>
          console.warn("Album index pending. Keeping previous snapshot."),
        );
        await enrichAlbums(pool, reader, work || (await albumWork(pool)));
      }),
    );
  } finally {
    busy = false;
  }
}
let artBusy = false;
export async function cacheArt() {
  if (artBusy || !process.env.ROON_HOST) return;
  artBusy = true;
  try {
    const { rows } = await pool.query(
      `WITH covers AS (
         SELECT body->>'image' AS key FROM plays
         UNION ALL SELECT details->>'image' FROM album_tracklists
       ) SELECT key FROM covers c WHERE key IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM art a WHERE a.key=c.key)
          AND NOT EXISTS (SELECT 1 FROM art_misses m WHERE m.key=c.key AND m.checked>now()-interval '1 day')
         GROUP BY key ORDER BY count(*) DESC LIMIT 60`,
    );
    const port =
      (await getMeta("artPort")) || Number(process.env.ROON_PORT || 9330);
    for (const { key } of rows) {
      const native = !key.startsWith("api:");
      const id = native ? key : key.slice(4);
      if (!/^[a-zA-Z0-9._-]+$/.test(id)) continue;
      const base = "http://" + process.env.ROON_HOST + ":" + port;
      const url = new URL(
        native
          ? "/image/" + id + ".1by1_256.jpg"
          : "/api/image/" + id + "?scale=fit&width=256&height=256",
        base,
      );
      const res = await fetch(url, {
        signal: AbortSignal.timeout(6000),
        redirect: "error",
      });
      const bytes = Buffer.from(await res.arrayBuffer());
      const mime = bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
        ? "image/jpeg"
        : bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? "image/png"
          : null;
      if (!res.ok || !mime) {
        await pool.query(
          "INSERT INTO art_misses(key) VALUES($1) ON CONFLICT(key) DO UPDATE SET checked=now()",
          [key],
        );
        continue;
      }
      await pool.query(
        "INSERT INTO art VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [key, bytes, mime],
      );
    }
  } finally {
    artBusy = false;
  }
}
