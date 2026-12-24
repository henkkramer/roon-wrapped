import assert from "node:assert/strict";

export async function testAtlasMore(page, local, year) {
  const area = page.locator("main[aria-busy=false] .more");
  const button = (name) => area.getByRole("button", { name, exact: true });
  async function fits() {
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    assert.ok(extra <= 1, "Overflow in " + page.url());
  }
  async function ready(panel) {
    await page
      .locator('main[aria-busy=false] [data-topic="' + panel + '"] .am-atlas')
      .waitFor();
    assert.doesNotMatch(await area.innerText(), /NaN|undefined|Infinity/);
    await fits();
  }
  async function open(panel, label) {
    await button(label).click();
    await ready(panel);
  }
  async function inspect(selector = ".more-proof") {
    await area.locator(selector).first().click();
    await page.locator("main[aria-busy=false] dialog li").first().waitFor();
    await fits();
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    await area.waitFor();
  }
  await page.setViewportSize({ width: 375, height: 815 });
  await page.goto(local + "/?tab=Rhythm+Atlas&view=atlasMore&year=" + year);
  await ready(112);
  await inspect(".am-calendar button");
  await open(113, "Peak hours");
  const spokes = area.locator('g[role="button"]');
  assert.equal(await spokes.count(), 24);
  const position = async (hour) =>
    Number(await spokes.nth(hour).locator("text").getAttribute("y"));
  assert.ok((await position(13)) < 0 && (await position(1)) > 0);
  await button("Days with music").click();
  await spokes.nth(19).press("Enter");
  await area.locator('g[aria-pressed=true][aria-label^="19:00"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get("view"), "atlasMore");
  await inspect(".am-date");
  await open(114, "By half hour");
  assert.equal(await area.locator(".am-slots button").count(), 48);
  await area.getByRole("combobox", { name: "Half hour" }).selectOption("38");
  await area.locator(".eyebrow").filter({ hasText: "19:00–19:30" }).waitFor();
  await open(115, "Friday afternoons");
  assert.equal(await area.locator(".am-friday button").count(), 24);
  await area.locator(".am-friday button").nth(12).click();
  await area
    .locator(".eyebrow")
    .filter({ hasText: "Friday · 18:00–18:30" })
    .waitFor();
  await open(116, "Quiet hours");
  const slider = area.getByRole("slider");
  await slider.press("End");
  assert.equal(await slider.inputValue(), "95");
  await button("Quietest hour").click();
  await open(117, "Inside a session");
  await inspect();
  await open(118, "Album runs");
  await button("Most switches per transition").click();
  await area
    .locator("button[aria-pressed=true]")
    .filter({ hasText: "Most switches" })
    .waitFor();
  await area.locator("summary").first().click();
  await area.locator("details[open] .am-dot").first().waitFor();
  await open(119, "Returns");
  await area.locator(".am-gaps button:enabled").last().click();
  await area.locator(".am-gaps button:enabled[aria-pressed=true]").waitFor();
  await inspect();
  await open(120, "Time jumps");
  await button("Back in time").click();
  await area
    .locator("button[aria-pressed=true]")
    .filter({ hasText: "Back in time" })
    .waitFor();
  await area.locator(".am-leap").first().waitFor();
  await open(121, "Artist runs");
  assert.ok((await area.locator(".am-sleeves li").count()) >= 2);
  await open(122, "Genres and eras");
  await button("Hide leading artists").click();
  await button("Show leading artists").waitFor();
  await open(123, "New favorites");
  await inspect(".am-stage .more-proof");
  await open(124, "Music age");
  await area
    .getByRole("combobox", { name: "Listening profile" })
    .selectOption("1");
  await area.getByRole("combobox", { name: "Compare with" }).selectOption("2");
  await inspect(".am-pair .am-right .more-proof");
  await open(125, "Shared tags");
  await area.getByText("Pocket Radio", { exact: true }).waitFor();
  await inspect();
  await open(126, "New releases");
  await inspect();
  await page.setViewportSize({ width: 320, height: 780 });
  await fits();
  await open(112, "Daily rituals");
  await open(113, "Peak hours");
  await page.setViewportSize({ width: 1330, height: 910 });
  await page.getByLabel("Listener profile").selectOption("Alex");
  await area.locator(".am-date").first().waitFor();
  await inspect(".am-date");
  await fits();
  console.log(
    "Passed all 15 Listening habits, hourly drill-down, evidence, comparisons and responsive layouts.",
  );
}
