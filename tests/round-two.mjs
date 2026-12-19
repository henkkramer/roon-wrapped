// Optional read-only acceptance test. Do not log hostnames, votes, notes,
// individual listening records, quiz answers or profile names.
import assert from "node:assert/strict";
import { smokeDashboard } from "./local-release.mjs";
const origin = process.env.DASHBOARD_URL || "http://127.0.0.1:3120";
const topics = {
  family: "truths sleeve chart mystery higher trophies scrapbook",
  crates:
    "trap second lucky pair steady middle minutes seasons credits original lending sealed then challenge evening",
  patterns:
    "week owl midnight flow discovery shifts affinity unusual growth parallel lasting gaps rotation evening eras",
};
async function get(params, path = "/api/insights") {
  const url = new URL(path, origin);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200);
  return response.json();
}
function handle(result) {
  if (!result || typeof result !== "object") return;
  for (const [key, value] of Object.entries(result)) {
    if (/evidence$/i.test(key) && typeof value === "string") return value;
    const nested = handle(value);
    if (nested) return nested;
  }
}
let active = "overview";
try {
  const mode = await smokeDashboard(origin);
  const baseline = await get({ view: "counts", year: "all" });
  const individual = baseline.result.byProfile
    .filter((r) => r.total)
    .sort((a, b) => b.total - a.total)[0];
  const scopes = [{ year: "all" }];
  if (individual && baseline.profiles.length)
    scopes.push({ year: "all", profile: baseline.profiles[0] });
  for (const scope of scopes) {
    const report = await get(
      { ...scope, tab: "Wrapped", format: "dashboard" },
      "/api/report",
    );
    for (const [view, panels] of Object.entries(topics)) {
      let links = 0;
      for (const panel of panels.split(" ")) {
        active = view + " / " + panel;
        const query = { ...scope, view, "opt.panel": panel };
        const data = await get(query);
        assert.equal(data.plugin, view);
        assert.equal(data.mode, mode);
        assert.equal(data.result.panel, panel);
        if (report.revision === data.revision)
          assert.equal(data.scope.plays, report.count);
        if (panel === "week") {
          assert.equal(data.result.slots.length, 168);
          assert.equal(
            data.result.slots.reduce((sum, h) => sum + h.starts, 0),
            data.scope.plays,
          );
          if (report.revision === data.revision) {
            const seconds = data.result.slots.reduce(
              (sum, h) => sum + h.seconds,
              0,
            );
            assert.ok(Math.abs(seconds - report.seconds) < 0.001);
          }
        }
        if (panel === "parallel")
          assert.ok(data.result.union <= data.result.listener + 0.001);
        if (panel === "eras")
          assert.equal(
            data.result.entries.reduce(
              (n, r) => n + r.total.plays,
              data.result.excluded,
            ),
            data.scope.plays,
          );
        if (panel === "growth" && data.result.parts.length) {
          const [a, b] = data.result.sides;
          assert.ok(
            Math.abs(
              data.result.parts.reduce((n, x) => n + x, a.seconds) - b.seconds,
            ) < 0.001,
          );
        }
        const inspect = handle(data.result);
        if (inspect) {
          const inspected = await get({ ...query, inspect });
          if (inspected.revision !== data.revision)
            throw Error("Snapshot changed");
          const proof = inspected.proof;
          assert.ok(
            !proof.expired &&
              proof.plays >= proof.rows.length &&
              proof.rows.length > 0,
          );
          if (scope.profile && panel !== "chart" && panel !== "lending")
            assert.ok(proof.rows.every((row) => row.profile === scope.profile));
          links++;
        }
      }
      console.log(
        view,
        scope.profile ? "individual" : "household",
        panels.split(" ").length,
        "panels and",
        links,
        "play lists passed.",
      );
    }
  }
} catch {
  console.error(
    "Round two check failed at " +
      active +
      ". Retry after import or inspect this panel.",
  );
  process.exitCode = 1;
}
