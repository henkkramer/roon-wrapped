import { pool, getMeta, putMeta } from "../server/db.mjs";
import { withReader } from "./managed.mjs";
import { readLoom } from "./loom.mjs";
import { albumWork, enrichAlbums } from "./album-metadata.mjs";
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
export async function enrich(options) {
  if (!process.env.LOOM_BIN || options.shouldYield()) return;
  const work = Date.now() < nextIndex ? await albumWork(pool) : null;
  if ((work && !work.length) || options.shouldYield()) return;
  await withReader(null, (p) =>
    readLoom(p, async (reader) => {
      if (options.shouldYield()) return;
      await updateLibrary(reader).catch(() =>
        console.warn("Album index pending. Keeping previous snapshot."),
      );
      await enrichAlbums(
        pool,
        reader,
        work || (await albumWork(pool)),
        options,
      );
    }),
  );
}

function sdkCover(service, key) {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(null), 6000);
    service.get_image(
      key,
      { scale: "fit", width: 320, height: 320, format: "image/jpeg" },
      (err, _mime, buf) => {
        clearTimeout(timeout);
        resolve(err ? null : buf);
      },
    );
  });
}

async function httpCover(key, port) {
  const native = !key.startsWith("api:");
  const id = native ? key : key.slice(4);
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) return null;
  const url = new URL(
    native
      ? "/image/" + id + ".1by1_256.jpg"
      : "/api/image/" + id + "?scale=fit&width=256&height=256",
    "http://" + process.env.ROON_HOST + ":" + port,
  );
  const res = await fetch(url, {
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  });
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  return Buffer.from(await res.arrayBuffer());
}

// One shared queue for official and Loom covers. Repeated observations of
// the same missing image must not bypass the one-day retry delay.
export async function cacheArt(service, { limit, shouldYield }) {
  if (!process.env.ROON_HOST || shouldYield()) return;
  const { rows } = await pool.query(
    `WITH covers AS (
       SELECT body->>'image' AS key, body->>'source'='Roon History' AS sdk FROM plays
       UNION ALL SELECT body->>'image', true FROM segments
       UNION ALL SELECT details->>'image', false FROM album_tracklists
     ) SELECT key, bool_or(sdk) AS sdk FROM covers c WHERE key IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM art a WHERE a.key=c.key)
       AND NOT EXISTS (SELECT 1 FROM art_misses m WHERE m.key=c.key AND m.checked>now()-interval '1 day')
       GROUP BY key ORDER BY count(*) DESC,key LIMIT $1`,
    [limit * 2],
  );
  const port =
    (await getMeta("artPort")) || Number(process.env.ROON_PORT || 9330);
  const stop = Date.now() + 12000;
  for (const { key, sdk } of rows) {
    if (shouldYield() || Date.now() + 6000 > stop) return;
    const bytes = await (
      sdk && service ? sdkCover(service, key) : httpCover(key, port)
    ).catch(() => null);
    const mime = bytes?.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      ? "image/jpeg"
      : bytes
            ?.subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : null;
    if (!mime) {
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
}
