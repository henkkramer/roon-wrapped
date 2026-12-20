import { validCover } from "../server/artwork.mjs";
import { pool, getMeta, putMeta } from "../server/db.mjs";
import { withReader } from "./managed.mjs";
import { readLoom } from "./loom.mjs";
import { albumWork, enrichAlbums } from "./album-metadata.mjs";

let nextIndex = 0;
async function libraryDue() {
  if (Date.now() < nextIndex) return false;
  const old = await getMeta("libraryIndex");
  const expected = process.env.ROON_CORE_ID;
  if (
    old?.core &&
    (!expected || expected === old.core) &&
    old.checked > Date.now() - 86400000
  ) {
    nextIndex = old.checked + 86400000;
    return false;
  }
  return true;
}

async function updateLibrary(reader, shouldYield) {
  const expected = process.env.ROON_CORE_ID;
  if (expected && expected !== reader.core) return 0;
  const prior = await pool.query(
    "SELECT DISTINCT split_part(body->>'albumId','/',1) AS core FROM plays WHERE body->>'source'='Loom' AND body->>'albumId' IS NOT NULL",
  );
  if (prior.rows.some((r) => r.core !== reader.core) || shouldYield()) return 0;
  const albums = await reader.libraryKeys(shouldYield);
  if (shouldYield()) return 0;
  await putMeta("libraryIndex", {
    core: reader.core,
    checked: Date.now(),
    albums,
  });
  nextIndex = Date.now() + 86400000;
  return 1;
}

export function openReader(consume, { shouldYield }) {
  return withReader(null, (p) => readLoom(p, consume), { shouldYield });
}

// Only borrow the reader already open for nightly history. Never start a
// separate connection or rescan an edition with a verified tracklist here.
export async function refreshMains(reader, limit, shouldYield) {
  const work = await albumWork(pool, { albums: true, mainsOnly: true });
  if (!work.length || shouldYield()) return 0;
  return enrichAlbums(pool, reader, work, { limit, shouldYield });
}

export async function enrich(options, open = openReader) {
  const { albums, shouldYield, limit } = options;
  if (!process.env.LOOM_BIN || !albums || limit <= 0 || shouldYield()) return 0;
  const provider = (await getMeta("historyProvider")) ?? "Loom";
  if (provider !== "Loom") return 0;
  // Consult the local cache first. A due index can add new editions to the
  // workload, so in that case select them after the scan using the same reader.
  const due = await libraryDue();
  const work = due ? null : await albumWork(pool, options);
  if ((work && !work.length) || shouldYield()) return 0;

  return open(async (reader) => {
    if (shouldYield()) return 0;
    let updated = 0;
    if (due) {
      try {
        updated = await updateLibrary(reader, shouldYield);
      } catch (error) {
        if (error.code === "SYNC_PAUSED") throw error;
        console.warn("Album index pending. Keeping previous snapshot.");
      }
      if (shouldYield()) return updated;
      if (!updated) nextIndex = Date.now() + 15 * 60000;
    }
    const pending = work ?? (await albumWork(pool, options));
    return updated + (await enrichAlbums(pool, reader, pending, options));
  }, options);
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
    if (res.status === 404) return null;
    throw Error("Image unavailable");
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function fetchCover(service, key, sdk, port) {
  if (!validCover(key)) return { status: "missing" };
  const useSdk = sdk && service;
  let bytes;
  try {
    bytes = await (useSdk ? sdkCover(service, key) : httpCover(key, port));
  } catch {
    return { status: "failed" };
  }
  if (!bytes) return { status: useSdk ? "failed" : "notFound" };
  const mime = bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    ? "image/jpeg"
    : bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "image/png"
      : null;
  return mime ? { status: "saved", mime, bytes } : { status: "invalid" };
}

export async function saveCover(key, result) {
  if (result.status !== "saved") {
    await pool.query(
      "INSERT INTO art_misses(key,reason) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET checked=now(),reason=excluded.reason",
      [key, result.status],
    );
    return 0;
  }
  // Existing content is shared by other albums and manual cover choices.
  const stored = await pool.query(
    "INSERT INTO art VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    [key, result.bytes, result.mime],
  );
  return stored.rowCount;
}

// Only fetch visible keys that also belong to a locally known play or edition.
export async function cacheArt(service, { limit, shouldYield, artwork = [] }) {
  if (!process.env.ROON_HOST || !artwork.length || limit <= 0 || shouldYield())
    return 0;
  const { rows } = await pool.query(
    `WITH covers AS (
       SELECT body->>'image' AS key, body->>'source'='Roon History' AS sdk FROM plays
       UNION ALL SELECT body->>'image',body->>'source'='Roon History' FROM play_archive
       UNION ALL SELECT body->>'image', true FROM segments
       UNION ALL SELECT details->>'image', false FROM album_tracklists
     ) SELECT key, bool_or(sdk) AS sdk FROM covers c WHERE key=ANY($1::text[])
       AND NOT EXISTS (SELECT 1 FROM art a WHERE a.key=c.key)
       AND NOT EXISTS (SELECT 1 FROM art_misses m WHERE m.key=c.key AND m.checked>now()-interval '1 day')
       GROUP BY key ORDER BY array_position($1::text[],key) LIMIT $2`,
    [artwork, limit * 2],
  );
  if (!rows.length) return 0;
  const port =
    (await getMeta("artPort")) || Number(process.env.ROON_PORT || 9330);
  const stop = Date.now() + 12000;
  let saved = 0;
  for (const { key, sdk } of rows) {
    if (shouldYield() || Date.now() + 6000 > stop) break;
    saved += await saveCover(key, await fetchCover(service, key, sdk, port));
  }
  return saved;
}
