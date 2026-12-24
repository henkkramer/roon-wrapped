// Read-only acceptance check. No leases, artwork requests or snapshot writes.
// Keep the address, profile names and actual listening details out of output.
import assert from "node:assert/strict";
const origin = process.env.DASHBOARD_URL || "http://127.0.0.1:3120";
const views = [
  ["wrappedMore", 82, 96],
  ["recordMore", 97, 101],
  ["atlasMore", 112, 126],
  ["consoleMore", 127, 141],
];
async function get(params) {
  const url = new URL(params.view ? "/api/insights" : "/api/report", origin);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200);
  return response.json();
}
function evidence(result) {
  if (!result || typeof result !== "object") return;
  for (const [key, value] of Object.entries(result)) {
    if (/evidence$/i.test(key) && typeof value === "string") return value;
    const nested = evidence(value);
    if (nested) return nested;
  }
}
let active = "overview";
try {
  const household = await get({ view: "counts", year: "all" });
  const listeners = [undefined];
  if (household.profiles.length) listeners.push(household.profiles[0]);
  for (const profile of listeners) {
    const scope = { year: "all", ...(profile && { profile }) };
    const baseline = await get({
      ...scope,
      tab: "Wrapped",
      format: "dashboard",
    });
    assert.ok(["demo", "live"].includes(baseline.mode));
    for (const [view, start, end] of views) {
      let links = 0;
      for (let panel = start; panel <= end; panel++) {
        active = view + " / " + panel;
        const params = { ...scope, view, "opt.panel": panel };
        const data = await get(params);
        assert.equal(data.plugin, view);
        assert.equal(data.mode, baseline.mode);
        assert.equal(data.result.panel, panel);
        assert.equal(data.timeZone, baseline.timeZone);
        if (data.revision === baseline.revision)
          assert.equal(data.scope.plays, baseline.count);
        const inspect = evidence(data.result);
        if (!inspect) continue;
        const opened = await get({ ...params, inspect });
        if (data.revision !== opened.revision) throw Error("History changed");
        assert.ok(
          !opened.proof.expired &&
            opened.proof.plays >= opened.proof.rows.length &&
            opened.proof.rows.length > 0,
        );
        links++;
      }
      console.log(
        view,
        profile ? "individual" : "household",
        end - start + 1,
        "panels and",
        links,
        "play lists passed.",
      );
    }
  }
} catch {
  console.error(
    "Round three check failed at " +
      active +
      ". Retry after import or inspect this panel.",
  );
  process.exitCode = 1;
}
