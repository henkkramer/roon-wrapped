import { pool, getMeta } from "../server/db.mjs";
import { withReader } from "./managed.mjs";
import { readLoom } from "./loom.mjs";
import { albumWork, enrichAlbums } from "./album-metadata.mjs";
let busy = false;
export async function enrich() {
  if (busy || !process.env.LOOM_BIN) return;
  busy = true;
  try {
    const rows = await albumWork(pool);
    if (rows.length)
      await withReader(null, (p) =>
        readLoom(p, (s) => enrichAlbums(pool, s, rows)),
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
      "SELECT body->>'image' AS key,count(*) FROM plays p LEFT JOIN art a ON a.key=p.body->>'image' WHERE a.key IS NULL AND body->>'image' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM art_misses m WHERE m.key=p.body->>'image' AND m.checked>now()-interval '1 day') GROUP BY 1 ORDER BY count(*) DESC LIMIT 60",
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
