import assert from "node:assert/strict";
import { prepare } from "../server/core.mjs";
import { projectLibrary } from "../server/corrections.mjs";
import { insights } from "../server/insights.mjs";

// A small read-only projection supplements the demo's real annual charts
// with grouped editions, an archive play and an unknown duration.
function fixture(year) {
  const rows = ["April", "May", "June", "July"].map((track, i) => ({
    id: "sample-" + i,
    artist: "Sable",
    trackId: track,
    track,
    profile: "Vic",
    genre: i ? "Pop" : "Unknown",
    at: new Date(Date.UTC(Number(year), 3, 10 + i, 10)).toISOString(),
    archived: i === 0,
    seconds: [30, 120, null, 170][i],
    albumId: i < 2 ? "other" : "main",
    album: i < 2 ? "Other Seasons" : "Seasons",
  }));
  return prepare(
    projectLibrary({ rows, mode: "demo", asOf: year + "-12-31" }, [
      { kind: "albums", target: "main", sources: ["other"], album: "Seasons" },
    ]),
  );
}

export async function testConsoleMore(page, local, year) {
  const faults = [];
  page.on("pageerror", (error) => faults.push(error.message));
  const main = page.locator("main[aria-busy=false]");
  const area = main.locator(".cm-results");
  const button = (name) => main.getByRole("button", { name, exact: true });
  const visible = async (panel) => {
    await main
      .locator('.more[data-topic="' + panel + '"] .cm-results')
      .waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow on Console " + panel,
    );
  };
  const open = async (name, panel) => {
    await button(name).click();
    await visible(panel);
  };
  const toggle = async (name) => {
    await area.getByRole("button", { name, exact: true }).click();
    await area
      .getByRole("button", { name, exact: true, pressed: true })
      .waitFor();
  };
  const evidence = async (
    target = area.locator(".more-proof").first(),
    track,
  ) => {
    await target.click();
    const rows = main.locator("dialog.proof li");
    await rows.first().waitFor();
    if (track) await rows.filter({ hasText: track }).first().waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog.proof").waitFor({ state: "detached" });
    await area.waitFor();
  };
  const url = local + "/?tab=Listening+Console&year=" + year;
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto(url);
  await open("Chart lab", 127);
  await toggle("Most days");
  await evidence();
  await open("Remove a day", 128);
  await toggle("Without this day");
  await evidence();
  await open("Equal weight", 129);
  await toggle("Most improved");
  await area.locator("summary").first().click();
  await evidence(area.locator("details[open] .more-proof"));
  await page.setViewportSize({ width: 375, height: 812 });
  await open("Personal benchmarks", 132);
  await toggle("Compare by block");
  await evidence();
  await open("Rank a day", 133);
  await area.locator("select").selectOption({ index: 1 });
  await page.waitForURL(/opt.date=/);
  await evidence();
  await open("Halfway dates", 134);
  await evidence();
  await open("50 artists", 135);
  await area.locator(".cm-curve").first().waitFor();
  await open("Typical week", 136);
  await evidence();
  await open("Behind the numbers", 137);
  await evidence();

  const data = fixture(year);
  const pattern = "**/api/insights?*";
  const respond = (route) => {
    const params = Object.fromEntries(
      new URL(route.request().url()).searchParams,
    );
    return route.fulfill({ json: insights(data, params) });
  };
  await page.route(pattern, respond);
  try {
    await page.setViewportSize({ width: 320, height: 810 });
    await page.goto(url + "&view=consoleMore&opt.panel=130");
    await visible(130);
    await area.locator('input[type="range"]').press("End");
    await page.waitForURL(/opt.minimum=120/);
    await area
      .locator(".cm-summary")
      .filter({ hasText: "Keep 2 plays" })
      .waitFor();
    await evidence(
      area.locator(".cm-summary div").nth(1).locator("button"),
      "April",
    );
    await open("Original editions", 131);
    await area.getByText("2 editions → 1 album", { exact: true }).waitFor();
    await area.locator("summary").click();
    assert.equal(await area.locator(".cm-detail").count(), 2);
    await evidence(
      area
        .locator(".cm-detail")
        .filter({ hasText: "Other Seasons" })
        .locator("button"),
      "April",
    );
    await toggle("Original editions");
    assert.equal(await area.locator("summary").count(), 2);
    await open("Behind the numbers", 137);
    await open("Missing time", 138);
    await evidence(area.locator(".more-hero button").nth(1), "June");
    await open("Saved history", 139);
    await toggle("Only in archive");
    await evidence(area.locator(".cm-pair .more-proof").first(), "April");
    await open("Missing tracklists", 140);
    await area.locator("summary").first().click();
    await evidence(area.locator(".cm-detail .more-proof").first(), "April");
    assert.deepEqual(faults, []);
  } finally {
    await page.unroute(pattern, respond);
  }
  console.log(
    "Passed Chart lab panels, chart toggles, keyboard threshold, group previews, mobile layout and play evidence.",
  );
}
