import test from "node:test";
import assert from "node:assert/strict";
import { prepare, query } from "../server/analytics.mjs";
import { insights } from "../server/insights.mjs";
import { demoData } from "../server/demo.mjs";
import { smokeDashboard } from "./local-release.mjs";

const origin = "https://dashboard.example:7443";
const now = "2024-07-12T10:00:00Z";
const asOf = now.slice(0, 10);

// Exercise the real read handlers against synthetic libraries entirely in memory.
function dashboard(data) {
  return async (url, options) => {
    assert.equal(url.origin, origin);
    assert.equal(options.redirect, "error");
    assert.ok(["/api/report", "/api/insights"].includes(url.pathname));
    const params = Object.fromEntries(url.searchParams);
    assert.equal(params.profile, undefined);
    const run = url.pathname === "/api/report" ? query : insights;
    return Response.json(run(data, params));
  };
}

test("smoke checks support a new database and sparse histories without durations", async () => {
  const row = {
    id: "1",
    trackId: "song",
    track: "Song",
    artist: "Artist",
    album: "Record",
    genre: "",
    profile: "Listener",
    seconds: null,
    release: null,
    at: "2022-01-01T10:00:00Z",
  };
  for (const rows of [[], [row], [{ ...row, at: now }]]) {
    const data = prepare({ mode: "live", asOf, coverage: [], rows });
    assert.equal(await smokeDashboard(origin, dashboard(data)), "live");
  }
});

test("smoke checks retry a changed snapshot and cover populated demo data", async () => {
  const first = dashboard(
    prepare({ mode: "demo", asOf, coverage: [], rows: [] }),
  );
  const demo = demoData(new Date(now));
  demo.rows.forEach((row, i) => {
    row.seconds += (i % 3) / 1000;
  });
  const updated = dashboard(prepare({ ...demo, asOf }));
  let calls = 0;
  const mode = await smokeDashboard(origin, (...args) =>
    (calls++ ? updated : first)(...args),
  );
  assert.equal(mode, "demo");
});

test("smoke checks reject credentials, paths and non-HTTP destinations before requests", async () => {
  for (const url of [
    "https://user@dashboard.example",
    origin + "/path",
    origin + "?x=1",
    origin + "#x",
    "file:///",
  ]) {
    await assert.rejects(
      smokeDashboard(url, () => assert.fail("Unexpected request")),
      /HTTP\(S\) origin/,
    );
  }
});
