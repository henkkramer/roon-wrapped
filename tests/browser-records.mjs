import assert from "node:assert/strict";
import { prepare } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";
import { batch, pressing } from "./crates-fixture.mjs";
export async function testRecords(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 820 },
    hasTouch: true,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const ready = (selector) =>
    page
      .locator("main[aria-busy=false] " + selector)
      .first()
      .waitFor();
  const button = (name) =>
    page.locator(".rr").getByRole("button", { name, exact: true });
  const param = (name) => new URL(page.url()).searchParams.get("opt." + name);
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + page.url(),
    );
  const proof = async (trigger, expected) => {
    await trigger.click();
    await ready("dialog li");
    const rows = page.locator("dialog li");
    if (expected) assert.equal(await rows.count(), expected);
    const times = await rows
      .locator("time")
      .evaluateAll((nodes) => nodes.map((el) => Date.parse(el.dateTime)));
    assert.ok(times.every((t, i) => !i || t >= times[i - 1]));
    await fits();
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    await ready(".rr");
  };
  const panel = async (name, selector) => {
    await button(name).tap();
    await ready(selector);
    await fits();
  };
  try {
    await page.goto(local + "/?tab=Record+Room&view=records&year=" + year);
    await ready(".rr-active-day");
    const covers = await page
      .locator(".rr-active-day .rr-cover")
      .evaluateAll((nodes) =>
        nodes.map((el) => getComputedStyle(el).backgroundImage),
      );
    assert.ok(
      !covers.includes("none") && new Set(covers).size > 1,
      "Distinct artwork fallbacks on days with no cover image",
    );
    await button("Previous month").tap();
    await page
      .locator("#rr-calendar-title")
      .filter({ hasText: "November" })
      .waitFor();
    assert.equal(param("calendarMonth"), year + "-11");
    assert.equal(await page.locator(".rr-date").count(), 30);
    await proof(page.locator(".rr-active-day").first());
    await button("Next month").click();
    await page
      .locator("#rr-calendar-title")
      .filter({ hasText: "December" })
      .waitFor();
    await page.setViewportSize({ width: 320, height: 710 });
    await fits();
    await panel("Artist deep dives", ".rr-endpoints");
    await page.getByLabel("Search artists").fill("Mira");
    await button("Find").press("Enter");
    await ready(".rr-catalog input[value='Mira']");
    assert.equal(await page.locator(".rr-catalog .rr-row").count(), 1);
    await proof(page.locator(".rr-endpoints button").first(), 1);
    await proof(page.locator(".rr-favorites button").first());
    await panel("Forgotten favorites", ".rr-heading select");
    await page.getByLabel("Months away").selectOption("12");
    await ready(".rr-heading select");
    assert.equal(param("cutoff"), "12");
    await ready(".rr-empty");
    await button("Try one month").tap();
    await ready(".rr-heading select");
    assert.equal(param("cutoff"), "1");
    await panel("Discoveries that stuck", ".rr-months");
    await page.getByLabel("Follow-up window").selectOption("90");
    await ready(".rr-months");
    assert.equal(param("followup"), "90");
    await page.locator(".rr-months button").first().click();
    await ready(".rr-cohorts .rr-row");
    await proof(page.locator(".rr-cohorts .rr-row").first());
    await panel("Album journeys", ".rr-tracklist");
    assert.equal(await page.locator(".rr-tracklist li").count(), 2);
    const completed = page.getByLabel("Only albums played in order");
    await completed.tap();
    await ready(".rr-completed input:checked");
    assert.equal(param("completedOnly"), "1");
    await fits();
    await proof(page.locator(".rr-runs button").first(), 2);
    await completed.tap();
    await ready(".rr-completed input:not(:checked)");
    await proof(page.locator(".rr-tracklist li button").first());
    await page
      .locator(".rr-catalog .rr-row")
      .filter({ hasNotText: "Tracklist matched" })
      .first()
      .tap();
    await page
      .getByRole("heading", { name: "Tracklist unavailable" })
      .waitFor();
    await page.reload();
    await page
      .getByRole("heading", { name: "Tracklist unavailable" })
      .waitFor();
    await fits();
    await page.goBack();
    await ready(".rr-tracklist");
    await page.setViewportSize({ width: 1440, height: 960 });
    await fits();
    await panel("Cover calendar", ".rr-active-day");
    // Test the reason and the evidence independently of the rotating demo.
    const fixture = prepare({
      mode: "demo",
      asOf: "2024-12-31",
      rows: [
        ...batch("Split", "2024-03-03", [1, 2, 2, 3]),
        ...batch("Solo", "2024-03-04"),
      ],
      tracklists: new Map([
        ["Split", pressing("Split", 3)],
        ["Solo", pressing("Solo", 1)],
      ]),
    });
    await page.route("**/api/insights?**", (route) =>
      route.fulfill({
        json: insights(
          fixture,
          Object.fromEntries(new URL(route.request().url()).searchParams),
        ),
      }),
    );
    await page.goto(
      local +
        "/?tab=Record+Room&view=records&opt.panel=journeys&year=all&opt.albumId=Split",
    );
    await ready(".rr-attempt");
    assert.match(
      await page.locator(".rr-attempt").innerText(),
      /Track 2 appears twice/,
    );
    await proof(page.locator(".rr-attempt button"), 4);
    await page
      .locator(".rr-catalog .rr-row")
      .filter({ hasText: "Solo" })
      .click();
    await ready(".rr-detail .rr-box");
    await page
      .getByText("One recorded play", { exact: false })
      .first()
      .waitFor();
    assert.equal(await page.locator(".rr-runs").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "Passed Record Room calendar, artist search, cutoff, discovery windows, ordered album sequences, unavailable editions, mobile and evidence.",
    );
  } finally {
    await page.close();
  }
}
