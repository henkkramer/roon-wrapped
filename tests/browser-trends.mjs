import assert from "node:assert/strict";

export async function testTrends(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 820 },
    hasTouch: true,
    reducedMotion: "no-preference",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const ready = (selector) =>
    page
      .locator("main[aria-busy=false] " + selector)
      .first()
      .waitFor();
  const button = (name) =>
    page.locator(".trends").getByRole("button", { name, exact: true });
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + page.url(),
    );
  const proof = async (trigger) => {
    await trigger.click();
    await ready("dialog li");
    assert.ok(new URL(page.url()).searchParams.has("inspect"));
    await fits();
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    await ready(".trends");
  };
  const panel = async (name, selector) => {
    await button(name).tap();
    await ready(selector);
    await fits();
  };
  try {
    await page.goto(local + "/?tab=Rhythm+Atlas&view=trends&year=" + year);
    await ready(".tr-answer");
    assert.equal(await page.locator(".tr-fall").count(), 0);
    await button("Compare two halves of saved history").waitFor();
    await page.locator(".tr-controls summary").tap();
    await button("Copy B dates to A").click();
    assert.equal(
      await page.locator('[name="aTo"]').inputValue(),
      year + "-12-31",
    );
    await page.locator('[name="aFrom"]').fill(year + "-03-01");
    await page.locator('[name="aProfile"]').selectOption("Taylor");
    await fits();
    await button("Apply comparison").click();
    await page
      .locator(".tr-id strong")
      .filter({ hasText: "Taylor" })
      .first()
      .waitFor();
    await ready(".tr-fall");
    assert.equal(
      new URL(page.url()).searchParams.get("opt.aFrom"),
      year + "-03-01",
    );
    await page.locator(".tr-controls summary").click();
    for (const dimension of ["Primary genre", "Profile", "Artist"]) {
      await button(dimension).click();
      await button(dimension)
        .and(page.locator("[aria-pressed=true]"))
        .waitFor();
      await fits();
    }
    await proof(page.locator(".tr-pair button:enabled").first());

    await panel("Cart-wheel face-off", ".tr-clocks svg");
    assert.equal(await page.locator(".tr-clocks svg g").count(), 48);
    await page
      .locator(".tr-clocks svg")
      .first()
      .locator("g")
      .nth(19)
      .locator("path:last-child")
      .tap();
    assert.equal(await page.locator(".tr-body select").inputValue(), "19");
    const readings = await page.locator(".tr-clocks button").allTextContents();
    assert.ok(readings.every((label) => label.includes("19:00")));
    await proof(page.locator(".tr-clocks button:enabled").first());

    await panel("Race for number one", ".tr-race");
    await button("Play").click();
    await button("Pause").waitFor();
    await page.locator(".tr-race-head b").filter({ hasText: "Feb" }).waitFor();
    await button("Pause").click();
    await page.getByLabel("Scrub through months").press("End");
    await button("Replay").click();
    await button("Pause").click();
    await page.locator(".tr-body select").selectOption("3");
    await button("Table view").tap();
    await proof(page.locator(".tr-table td:last-child button").first());

    await panel("Genre currents", ".tr-flow");
    await button("Share").tap();
    assert.equal(await page.locator(".tr-flow > span").innerText(), "100%");
    await page.locator(".tr-flow rect").nth(2).tap();
    assert.equal(await page.locator(".tr-body select").inputValue(), "2");
    await proof(page.locator(".tr-legend button:enabled").first());
    await button("A · Taylor").click();
    assert.equal(await page.locator(".tr-flow rect").count(), 10);

    await panel("Typical day", ".tr-means");
    assert.equal(await page.locator(".tr-means button").count(), 18);
    await button("Listening days only").tap();
    await page
      .locator(".tr-body .tr-answer")
      .filter({ hasText: "listening dates" })
      .waitFor();
    await proof(page.locator(".tr-means button:enabled").first());
    await page.setViewportSize({ width: 320, height: 740 });
    await fits();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await panel("Race for number one", ".tr-table");
    await page.setViewportSize({ width: 1440, height: 930 });
    await panel("What changed?", ".tr-fall");
    await page.getByLabel("Listener profile").selectOption("Alex");
    await ready(".tr-fall");
    assert.ok(!new URL(page.url()).searchParams.has("opt.aProfile"));
    await page.getByLabel("Listening year").selectOption("all");
    await ready(".tr-fall");
    await page
      .locator(".trends p")
      .filter({ hasText: "All time compares two equal spans" })
      .waitFor();
    assert.ok(!new URL(page.url()).searchParams.has("opt.aFrom"));
    assert.deepEqual(errors, []);
    console.log(
      "Passed comparison controls, waterfall, paired hours, race, genre shares and typical day with mobile and desktop drilldowns.",
    );
  } finally {
    await page.close();
  }
}
