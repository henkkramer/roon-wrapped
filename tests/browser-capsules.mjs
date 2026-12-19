import assert from "node:assert/strict";

export async function testCapsules(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 820 },
    hasTouch: true,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const ready = (selector) =>
    page
      .locator("main[aria-busy=false] " + selector)
      .first()
      .waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Horizontal overflow at " + page.url(),
    );
  const option = (key) => new URL(page.url()).searchParams.get("opt." + key);
  async function checkProof(trigger, expected) {
    await trigger.tap();
    await ready("dialog li");
    assert.match(await page.locator("dialog h2").innerText(), expected);
    const times = await page
      .locator("dialog time")
      .evaluateAll((nodes) => nodes.map((node) => Date.parse(node.dateTime)));
    assert.deepEqual(
      times,
      [...times].sort((a, b) => a - b),
    );
    await fits();
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    await ready(".cp-chart");
  }
  try {
    await page.goto(local + "/?year=" + year);
    await button("Time capsules").tap();
    await ready(".cp-banner h2");
    const recap = page.getByLabel("Choose a date in the recap week");
    assert.equal(await recap.inputValue(), year + "-12-31");
    assert.equal(await button("Next week").isDisabled(), true);
    await button("Previous week").tap();
    await ready('.cp-picker button[aria-label="Next week"]:enabled');
    assert.equal(await page.locator(".cp-day").count(), 7);
    assert.equal(await recap.inputValue(), option("sunday"));
    await checkProof(
      page.locator(".cp-periods .cp-link").first(),
      /^Sunday recap$/,
    );
    await checkProof(
      page.locator(".cp-day button:enabled").first(),
      /recap|Preceding week/,
    );
    await button("Next week").tap();
    await ready('.cp-picker button[aria-label="Next week"]:disabled');
    assert.equal(await recap.inputValue(), year + "-12-31");
    await recap.fill(year + "-01-01");
    await ready(".cp-new .cp-actions");
    assert.equal(option("sunday"), year + "-01-01");
    assert.equal(await button("Previous week").isDisabled(), true);
    assert.match(
      await page.locator(".cp-banner .cp-kicker").first().innerText(),
      /Partial week/i,
    );
    await checkProof(
      page.locator(".cp-new .cp-link").first(),
      /First recorded play/,
    );
    await fits();
    await page.setViewportSize({ width: 320, height: 730 });
    await page.locator(".cp-coverage summary").tap();
    assert.equal(await page.locator(".cp-coverage b").count(), 3);
    const anniversary = page.getByLabel("Anniversary date");
    // The seeded household first played on January 1 of the demo year.
    await anniversary.fill(year + "-01-01");
    await ready(".cp-anniversary > .cp-card h3");
    assert.match(
      await page.locator(".cp-anniversary > .cp-card h3").innerText(),
      /No earlier plays/,
    );
    await fits();
    const anchor = Number(year) + 1 + "-01-01";
    await anniversary.fill(anchor);
    await ready(".cp-anniversary article .cp-link");
    assert.equal(option("anniversary"), anchor);
    await page.reload();
    await ready(".cp-anniversary article .cp-link");
    assert.equal(await anniversary.inputValue(), anchor);
    await checkProof(
      page.getByRole("button", { name: /Open .* in order/ }),
      new RegExp("On this day · " + year + "-01-01"),
    );
    await button("Today").tap();
    await ready(".cp-anniversary .cp-picker button:disabled");
    assert.equal(option("anniversary"), null);
    await fits();
    const info = await (
      await fetch(local + "/api/insights?view=capsules")
    ).json();
    await page.goto(
      local + "/?view=capsules&from=" + info.asOf + "&to=" + info.asOf,
    );
    await ready(".cp-banner h2");
    assert.equal(await page.locator(".cp-periods > *").count(), 1);
    assert.match(
      await page.locator(".cp-change").innerText(),
      /Today is still in progress/,
    );
    assert.equal(await page.locator(".cp-day").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "Passed Sunday recap navigation, discovery, On this day, ordered evidence and phone layouts.",
    );
  } finally {
    await page.close();
  }
}
