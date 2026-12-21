import { createAdmin, readCorrections } from "./admin.mjs";
import { projectLibrary } from "./corrections.mjs";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { demoArt, demoData } from "./demo.mjs";
import { prepare, query } from "./analytics.mjs";
import { insights, InvalidSelection, validateDates } from "./insights.mjs";
import { dataset, pool, schema } from "./db.mjs";
import { configureHtml } from "./timezone.mjs";
import { householdStore, handleHousehold, household } from "./household.mjs";
import { liveUpdates } from "./events.mjs";
import { handleSnapshots } from "./snapshots.mjs";
import { handleSync } from "./sync.mjs";
const root = fileURLToPath(new URL("../dist/", import.meta.url));
const demo = process.env.DATA_MODE === "demo";
if (!demo) {
  pool.on("error", (e) =>
    console.error("Idle database connection:", e.message),
  );
  await schema();
}
const events = liveUpdates(demo ? null : pool, loadReport);
const { get: report, invalidate, revision } = events.reports;
const sync = handleSync(demo ? null : pool);
const admin = createAdmin({ pool, report, invalidate, demo });
async function loadReport() {
  if (!demo) return prepare(await dataset());
  const data = demoData(),
    corrections = await readCorrections(null);
  return prepare({
    ...projectLibrary(data, corrections.changes),
    correctionVersion: corrections.version,
  });
}
const snapshotRequest = handleSnapshots(demo ? null : pool, report);
const store = householdStore(demo ? null : pool);
if (demo) {
  const { rows, asOf } = await report();
  const play = rows.find(
    (r) =>
      r.day.startsWith(asOf.slice(0, 4)) && r.album === "After the Last Train",
  );
  if (play)
    await store.write("scrapbook", "family", 0, [
      {
        id: "demo-late-train",
        day: play.day,
        profile: null,
        title: "Just one more side",
        text: "We put the kettle on for side one and stayed up for the whole record. Nobody wanted to get up to switch it off.",
        attachment: {
          kind: "album",
          id: play.albumId,
          label: play.album,
          detail: play.artist,
        },
      },
    ]);
}
const contributions = handleHousehold(store, report);
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/api/snapshots")
        return await snapshotRequest(req, res, url);
      if (url.pathname === "/api/admin") return await admin(req, res);
      if (url.pathname === "/api/sync") return await sync(req, res);
      if (url.pathname === "/api/household")
        return await contributions(req, res, url);
      if (req.method !== "GET") {
        res.writeHead(405, { Allow: "GET" });
        return res.end();
      }
      if (url.pathname === "/api/events") return events.open(req, res, url);
      if (url.pathname === "/api/report" || url.pathname === "/api/insights") {
        const run = url.pathname === "/api/report" ? query : insights;
        const params = Object.fromEntries(url.searchParams);
        if (run === query) validateDates(params);
        let ballot;
        const data = await report();
        if (
          run === insights &&
          params.view === "wrappedMore" &&
          params["opt.panel"] === "91"
        ) {
          const year = [
            params["opt.chartYear"],
            params.year,
            data.asOf.slice(0, 4),
          ].find((v) => /^[1-9]\d{3}$/.test(v));
          // Never give an analysis access to the partial scores in an open ballot.
          ballot = (
            await household(store, report, "ballot", year, undefined, true)
          ).value;
        }
        const value =
          run === query
            ? query(data, params)
            : insights(data, params, { ballot });
        res.setHeader("X-Wrapped-Revision", revision());
        res.writeHead(200, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        return res.end(JSON.stringify(value));
      }
      if (url.pathname.startsWith("/api/art/")) {
        const a = demo
          ? demoArt(decodeURIComponent(url.pathname.slice(9)))
          : (
              await pool.query("SELECT bytes,mime FROM art WHERE key=$1", [
                decodeURIComponent(url.pathname.slice(9)),
              ])
            ).rows[0];
        if (!a) {
          res.writeHead(404);
          return res.end();
        }
        res.setHeader("content-type", a.mime);
        return res.end(a.bytes);
      }
      const file = path.resolve(
        root,
        "." +
          decodeURIComponent(
            url.pathname === "/" ? "/index.html" : url.pathname,
          ),
      );
      if (!file.startsWith(path.resolve(root) + path.sep)) {
        res.writeHead(404);
        return res.end();
      }
      const bytes = await fs.readFile(file);
      res.setHeader(
        "content-type",
        mime[path.extname(file)] || "application/octet-stream",
      );
      if (file === path.join(root, "index.html")) {
        res.setHeader("cache-control", "no-cache");
        return res.end(configureHtml(bytes.toString("utf8")));
      }
      res.end(bytes);
    } catch (e) {
      if (e instanceof InvalidSelection) {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        return res.end(e.message);
      }
      const missing = e.code === "ENOENT";
      res.writeHead(missing ? 404 : 503);
      res.end(missing ? "Not found" : "Listening data unavailable");
      if (!missing) console.error(e.message);
    }
  })
  .listen(Number(process.env.PORT || 3120), process.env.BIND || "0.0.0.0", () =>
    console.log(
      "Roon Wrapped on port " +
        (process.env.PORT || 3120) +
        " (" +
        (demo ? "demo" : "live") +
        ")",
    ),
  );
