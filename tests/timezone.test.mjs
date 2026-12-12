import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Read the startup setting in a fresh process. The host clock is intentionally
// in another zone so a machine-local default cannot accidentally pass.
function configured(zone) {
  const env = { ...process.env, TZ: "Pacific/Auckland" };
  if (zone) env.LISTENING_TIMEZONE = zone;
  else delete env.LISTENING_TIMEZONE;
  return spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { readFileSync } from "node:fs";
    import { calendar, prepare } from "./server/core.mjs";
    import { configureHtml } from "./server/timezone.mjs";
    const { day, hour } = calendar("2024-01-01T04:30:00Z");
    const { timeZone, revision } = prepare({ rows: [], asOf: "2025-01-01" });
    const html = configureHtml(readFileSync("index.html", "utf8"));
    const pageZone = html.match(/data-listening-timezone="([^"]+)"/)?.[1];
    console.log(JSON.stringify({ day, hour, timeZone, pageZone, revision }));
  `,
    ],
    { env, encoding: "utf8", cwd: new URL("../", import.meta.url) },
  );
}

test("listening calendar, browser and revision use the configured time zone", () => {
  const revisions = new Set();
  for (const [zone, day, hour] of [
    [undefined, "2024-01-01", 4],
    ["America/New_York", "2023-12-31", 23],
    ["Asia/Kathmandu", "2024-01-01", 10],
  ]) {
    const run = configured(zone);
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    const { revision, ...values } = JSON.parse(run.stdout);
    assert.deepEqual(values, {
      day,
      hour,
      timeZone: zone ?? "UTC",
      pageZone: zone ?? "UTC",
    });
    revisions.add(revision);
  }
  assert.equal(revisions.size, 3);
});

test("an invalid listening time zone fails at startup with the setting name", () => {
  const run = configured("Invalid/Zone");
  assert.ifError(run.error);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /LISTENING_TIMEZONE/);
});
