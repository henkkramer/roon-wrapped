import assert from "node:assert/strict";
import { testAtlasMore } from "./browser-atlas-more.mjs";
import { testConsoleMore } from "./browser-console-more.mjs";
import { testWrappedMore } from "./browser-wrapped-more.mjs";

async function albumAndSnapshots(page, local, year) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      page.url(),
    );
  const wait = async (panel) =>
    page
      .locator('main[aria-busy=false] .more[data-topic="' + panel + '"]')
      .waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(local + "/?tab=Record+Room&year=" + year);
  await button("Album habits").click();
  await wait(97);
  await page
    .getByRole("searchbox", { name: "Album or artist" })
    .fill("Pocket Radio");
  await button("Find").click();
  await page
    .locator(".ah-album")
    .getByText("Pocket Radio", { exact: true })
    .waitFor();
  await fits();
  await page.locator(".ah-entry .more-proof").first().click();
  await page.locator("dialog li").first().waitFor();
  await button("Close ×").click();
  await wait(97);
  await button("Last discovery").click();
  await wait(98);
  await button("In this selection").click();
  await page
    .locator(".more-controls button[aria-pressed=true]")
    .filter({ hasText: "In this selection" })
    .waitFor();
  await page.getByText(/All 6 tracks/).waitFor();
  await fits();
  await button("Song pairs").click();
  await wait(99);
  await page.locator(".ah-arcs").waitFor();
  await page
    .getByText(/Runway → Half a Mile/)
    .first()
    .waitFor();
  await button("In installments").click();
  await wait(100);
  await button("Both plays").first().click();
  await page.locator("dialog li").first().waitFor();
  assert.equal(await page.locator("dialog li").count(), 2);
  await button("Close ×").click();
  await button("Solo plays").click();
  await wait(101);
  await button("Between neighbors first").click();
  await fits();
  await page.goto(
    local +
      "/?tab=Listening+Console&view=consoleMore&opt.panel=141&year=" +
      year +
      "&profile=Taylor",
  );
  await wait(141);
  await fits();
  const saved = page.locator(".sn-item");
  await button("Save snapshot").click();
  await saved.first().waitFor();
  await page.reload();
  await saved.first().waitFor();
  await button("Save snapshot").click();
  await button("Compare snapshots").click();
  await page.getByText("No recorded differences in this selection.").waitFor();
  await fits();
  await page
    .getByRole("combobox", { name: "Listener profile" })
    .selectOption("Alex");
  await page
    .getByRole("link", { name: /Open this selection/ })
    .first()
    .waitFor();
  assert.equal(await button("Compare snapshots").count(), 0);
  await page
    .getByRole("link", { name: /Open this selection/ })
    .first()
    .click();
  await button("Compare snapshots").waitFor();
  for (const n of [1, 0]) {
    page.once("dialog", (d) => d.accept());
    await button("Remove").first().click();
    await page.waitForFunction(
      (count) => document.querySelectorAll(".sn-item").length === count,
      n,
    );
  }
  console.log(
    "Passed album visits, positions, arcs, discoveries, view-bound saved snapshots and deletion.",
  );
}

export async function testRoundThree(browser, local, year) {
  assert.equal(new URL(local).hostname, "127.0.0.1");
  const demo = await fetch(local + "/api/report?format=dashboard&tab=Wrapped", {
    redirect: "error",
  });
  assert.equal((await demo.json()).mode, "demo");
  for (const test of [
    albumAndSnapshots,
    testWrappedMore,
    testAtlasMore,
    testConsoleMore,
  ]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await test(page, local, year);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}
