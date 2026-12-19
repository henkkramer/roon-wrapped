import assert from "node:assert/strict";
import { insights } from "../server/insights.mjs";
import { editionData } from "./crates-fixture.mjs";

export async function testCrates(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 375, height: 815 },
    hasTouch: true,
  });
  const faults = [];
  page.on("pageerror", (error) => faults.push(error.message));
  const url = local + "/?tab=Record+Room&view=crates&year=";
  const ready = (selector) =>
    page
      .locator("main[aria-busy=false] .cr" + selector)
      .first()
      .waitFor();
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + page.url(),
    );
  const button = (name) =>
    page.locator(".cr").getByRole("button", { name, exact: true });
  const shelf = async (panel) => {
    await page.getByLabel("Rediscovery shelf").selectOption(panel);
    await ready('[data-panel="' + panel + '"]');
    await fits();
  };
  const proof = async (target, n) => {
    await target.first().click();
    await page.locator("dialog.proof li").first().waitFor();
    await fits();
    if (n) assert.equal(await page.locator("dialog.proof li").count(), n);
    await page.keyboard.press("Escape");
    await page.locator("dialog.proof").waitFor({ state: "detached" });
    await ready("");
  };
  try {
    // Session notes should only ever be written to the disposable demo.
    assert.equal(
      (
        await (
          await fetch(local + "/api/report?tab=Wrapped&format=dashboard")
        ).json()
      ).mode,
      "demo",
    );
    await page.goto(url + year);
    await ready('[data-panel="trap"]');
    await button("Flip the sleeve").first().tap();
    await page.getByText("Neon School").first().waitFor();
    await button("Back to the hit").first().tap();
    await proof(page.locator(".cr-card button.cr-proof"));
    await shelf("lucky");
    assert.equal(await page.locator(".cr-unknown").count(), 3);
    await button("Reveal the sleeve").first().tap();
    assert.equal(await page.locator(".cr-unknown").count(), 2);
    await proof(page.locator(".cr-card button.cr-proof"));
    await page.getByLabel("Release decade").selectOption("1990");
    await ready(" .cr-unknown");
    await button("Deal again").tap();
    await ready(" .cr-unknown");
    assert.equal(await page.locator(".cr-unknown").count(), 3);
    assert.ok(new URL(page.url()).searchParams.has("opt.deal"));
    await shelf("pair");
    await proof(page.locator(".cr-card .cr-accent"));
    await page.setViewportSize({ width: 320, height: 710 });
    await shelf("minutes");
    await page.getByLabel("Minutes available").fill("1");
    await button("Fit my time").click();
    await ready(" .cr-empty");
    await page.getByRole("button", { name: /Try the shortest record/ }).click();
    await ready(" .cr-strip");
    await page.getByLabel("Minutes available").fill("38");
    await button("Fit my time").click();
    await ready(" .cr-strip");
    await fits();
    await shelf("credits");
    await page.locator(".cr-credit").first().click();
    await ready(" .cr-rows");
    await proof(page.locator(".cr-rows button.cr-proof"));
    await shelf("original");
    await page.getByText("Early Check-in", { exact: true }).waitFor();
    assert.equal(await page.locator(".cr-card .cr-accent").count(), 1);
    await proof(page.locator(".cr-card button.cr-proof"));
    await shelf("sealed");
    await page.getByLabel("Unplayed album genre").selectOption("Jazz");
    await ready(" .cr-card");
    await button("Pull at random").click();
    await page.getByText("★ Your random pick").waitFor();
    assert.equal(await page.locator(".cr-card").count(), 1);
    await shelf("then");
    await proof(page.locator(".cr-card button.cr-proof"));
    await shelf("evening");
    await proof(page.locator(".cr-card button.cr-proof").last());
    await shelf("challenge");
    await page.getByText("0 of 5 picked", { exact: false }).waitFor();
    for (let i = 1; i <= 5; i++) {
      await button("Add to shelf").first().click();
      await page.getByText(i + " of 5 picked", { exact: false }).waitFor();
    }
    assert.equal(await page.locator(".cr-pick").count(), 5);
    assert.ok(await button("Shelf full").first().isDisabled());
    // The oldest suggestion may have no plays in the challenge month.
    // Open a picked record with a session we can review.
    for (const pick of await page.locator(".cr-pick").all()) {
      await pick.tap();
      await ready(" .cr-sessions");
      if (await page.locator(".cr-note").count()) break;
    }
    await ready(" .cr-note");
    await proof(page.locator(".cr-note button.cr-proof"));
    await page
      .getByText("5 of 5 picked · 0 reviewed", { exact: true })
      .waitFor();
    await button("Save note").first().click();
    await page
      .getByText("5 of 5 picked · 1 reviewed", { exact: true })
      .waitFor();
    await page.reload();
    await ready(" .cr-note");
    await page.getByText("Saved ·", { exact: false }).first().waitFor();
    await fits();
    await proof(page.locator(".cr-note button.cr-proof"));
    page.once("dialog", (dialog) => dialog.accept());
    await button("Remove note").first().click();
    await page
      .getByText("5 of 5 picked · 0 reviewed", { exact: true })
      .waitFor();
    await page.getByLabel("Listener profile").selectOption("Taylor");
    await page.getByText("0 of 5 picked", { exact: false }).waitFor();
    // Restrict the dates even on New Year's Day, when all the demo's plays
    // for this listener may still come from the previous year.
    await page.goto(url + year + "&profile=Taylor&month=3&opt.panel=seasons");
    await ready('[data-panel="seasons"]');
    await button("Compare across years").click();
    await ready('[data-panel="seasons"]');
    assert.equal(await page.getByLabel("Listening year").inputValue(), "all");
    assert.equal(new URL(page.url()).searchParams.has("month"), false);
    assert.equal(
      await page.getByLabel("Listener profile").inputValue(),
      "Taylor",
    );
    await page.setViewportSize({ width: 1340, height: 840 });
    await page.goto(url + "all&opt.panel=seasons");
    await ready('[data-panel="seasons"]');
    // The ordinary demo might only cover a single calendar year on January 1.
    if (await page.locator(".cr-months").count())
      await proof(page.locator(".cr-months button"));
    await button("Record shop lucky dip").click();
    await ready(" .cr-unknown");
    await fits();

    // Exercise real server rendering and evidence with a fixture containing the
    // full ordered runs that are deliberately absent from the random demo.
    const data = editionData();
    await page.route("**/api/insights?**", (route) => {
      const query = Object.fromEntries(
        new URL(route.request().url()).searchParams,
      );
      return route.fulfill({ json: insights(data, query) });
    });
    await page.goto(url + "all");
    await ready('[data-panel="trap"]');
    await button("Flip the sleeve").first().click();
    await page.locator(".cr-side").getByText("Trap song 3").waitFor();
    await proof(page.locator(".cr-side").first().locator("button.cr-proof"), 1);
    await button("A second date").click();
    await ready('[data-panel="second"]');
    await proof(page.locator(".cr-card button.cr-proof"), 4);
    await button("Never in the top five").click();
    await ready(" .cr-months");
    assert.equal(await page.locator(".cr-months button").count(), 9);
    await button("The missing middle").click();
    await ready(" .cr-rows .cr-accent");
    await proof(page.locator(".cr-rows .cr-accent"));
    await button("Family lending shelf").click();
    await ready('[data-panel="lending"]');
    await proof(page.locator(".cr-card .cr-accent"), 8);
    await page.getByLabel("Borrower").selectOption("Sam");
    await ready(" .cr-empty");
    await button("A second date").click();
    await ready('[data-panel="second"]');
    await button("Family lending shelf").click();
    await ready('[data-panel="lending"]');
    assert.equal(await page.getByLabel("Borrower").inputValue(), "Sam");
    await fits();
    assert.deepEqual(faults, []);
    console.log(
      "Passed all 15 Rediscover shelves, ordered runs, linked credits, journal persistence, profile isolation, mobile and evidence.",
    );
  } finally {
    await page.close();
  }
}
