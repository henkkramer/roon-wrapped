import assert from "node:assert/strict";

export async function testPatterns(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 375, height: 760 },
    hasTouch: true,
  });
  const faults = [];
  page.on("pageerror", (error) => faults.push(error.message));
  const area = page.locator("main[aria-busy=false] .patterns");
  const panel = async (name) => {
    await area.locator(".pa-mobile select").selectOption(name);
    await page
      .locator("main[aria-busy=false] .patterns[data-panel=" + name + "]")
      .waitFor();
    await fits();
  };
  const fits = async () => {
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    assert.ok(width <= 0, "Overflow at " + page.url());
  };
  const button = (name) =>
    area.getByRole("button", { name, exact: typeof name === "string" });
  const evidence = async (selector = ".pa-proof:enabled") => {
    await area.locator(selector).first().click();
    await page.locator("main[aria-busy=false] dialog li").first().waitFor();
    await fits();
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    await area.waitFor();
  };
  const choose = async (label, value) => {
    await area
      .getByRole("combobox", { name: label, exact: true })
      .selectOption(value);
    await area.waitFor();
    assert.equal(
      await area
        .getByRole("combobox", { name: label, exact: true })
        .inputValue(),
      value,
    );
  };
  try {
    await page.goto(local + "/?tab=Rhythm+Atlas&view=patterns&year=" + year);
    await area.locator(".pa-wheel").waitFor();
    assert.equal(await area.locator(".pa-wheel svg g").count(), 168);
    await evidence();
    await choose("Day", "5");
    await choose("Hour", "18");
    assert.ok(
      (await area.locator(".pa-wheel svg").textContent()).includes("Sat 18:00"),
    );
    await panel("owl");
    await choose("Night starts at", "20");
    await area
      .locator(".pa-answer")
      .filter({ hasText: "20:00 and 04:00" })
      .waitFor();
    await button("Weekends").tap();
    assert.equal(await area.locator(".pa-ribbon circle").count(), 12);
    await evidence();
    await panel("midnight");
    await choose("New day starts at", "5");
    await button("Most plays").tap();
    await evidence();
    await panel("flow");
    await button("Times expected").tap();
    await choose("Starting genre", "Folk");
    await area
      .getByRole("heading", { name: "What usually plays after Folk?" })
      .waitFor();
    assert.ok((await area.locator(".pa-flow path").count()) > 0);
    await evidence();
    await panel("discovery");
    assert.ok(!(await area.innerText()).includes(" · 0% scale"));
    await button("First and returning").tap();
    assert.equal(await area.locator(".pa-discovery button").count(), 24);
    await evidence();
    await panel("shifts");
    await area.locator(".pa-detail[open]").first().waitFor();
    await evidence(".pa-detail[open] .pa-proof");
    await panel("affinity");
    await button(/^In progress/).tap();
    await area
      .locator(".pa-switch button[aria-pressed=true]")
      .filter({ hasText: "In progress" })
      .waitFor();
    await button(/^Complete/).tap();
    await evidence();
    await panel("unusual");
    assert.match(
      await area.locator("h2").first().innerText(),
      /How did .* compare with the previous 12/,
    );
    await button(/^All comparisons/).tap();
    await evidence();
    await panel("growth");
    await button("Compare all years").tap();
    await area.locator(".pa-effect").first().waitFor();
    assert.equal(await area.locator(".pa-effect").count(), 3);
    await page.getByLabel("Listening year").selectOption(String(year));
    await button("Compare all years").waitFor();
    await evidence();
    await panel("parallel");
    const line = await area.locator(".pa-line .pa-proof").first().boundingBox();
    assert.ok(line && line.height > 20 && line.height < 90);
    await evidence(".pa-ink .pa-proof");
    await panel("lasting");
    const summary = area.locator(".pa-sessions");
    await summary.getByText("60+ minutes", { exact: true }).waitFor();
    await summary.getByText("Longest session", { exact: true }).waitFor();
    await summary.getByText("180+ min", { exact: true }).waitFor();
    const widths = await summary
      .locator(".pa-meter")
      .evaluateAll((bars) => bars.map((bar) => bar.clientWidth));
    assert.ok(
      widths.length === 7 && widths.every((n) => n > 0 && n === widths[0]),
    );
    await evidence(".pa-sessions small + .pa-proof");
    await evidence(".pa-milestones .pa-proof:enabled");
    await choose("Group by", "genre");
    assert.equal(
      await area.locator(".pa-spark").first().locator("circle").count(),
      7,
    );
    await evidence(".pa-card .pa-proof:enabled");
    await panel("gaps");
    await choose("Group by", "profile");
    assert.equal(await area.locator(".pa-detail").count(), 4);
    await evidence("details[open] button:enabled");
    await panel("rotation");
    await button("80%").tap();
    await area.getByLabel("Listening share · 80%").waitFor();
    await area.locator('input[type="range"]').press("ArrowLeft");
    await area.getByLabel("Listening share · 79%").waitFor();
    assert.equal(await area.locator(".pa-columns button").count(), 12);
    await evidence();
    await panel("evening");
    await choose("Group by", "familiar");
    await area
      .getByRole("heading", { name: "How do longer sessions unfold?" })
      .waitFor();
    await button("Closing").tap();
    await evidence(".pa-row");
    await panel("eras");
    await button("Release year").tap();
    await button("Plays").click();
    await evidence("td button:enabled");
    await button("Compare all listening years").tap();
    await area.locator("table thead th").nth(2).waitFor();
    await page.setViewportSize({ width: 320, height: 760 });
    await fits();
    await panel("week");
    await page.setViewportSize({ width: 1340, height: 950 });
    await area.locator("aside").waitFor();
    await button(/Genre paths/).click();
    await area.locator(".pa-flow").waitFor();
    await page.getByLabel("Listener profile").selectOption("Taylor");
    await area.locator(".pa-flow").waitFor();
    await evidence();
    await fits();
    assert.deepEqual(faults, []);
    console.log(
      "Passed all 15 Rhythm Atlas deep dives, evidence, controls, phone and desktop layouts.",
    );
  } finally {
    await page.close();
  }
}
