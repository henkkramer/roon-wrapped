import { chromium } from "playwright-core";
import { testOverview } from "./browser-overview.mjs";
import { testReview } from "./browser-review.mjs";
import { testArtwork } from "./browser-artwork.mjs";
import { testRoundThree } from "./browser-round-three.mjs";
import { testAdmin } from "./browser-admin.mjs";
import { testInsights } from "./browser-insights.mjs";
import { testTrends } from "./browser-trends.mjs";
import { testCapsules } from "./browser-capsules.mjs";
import { testRecords } from "./browser-records.mjs";
import { testStudio } from "./browser-studio.mjs";
import { testPatterns } from "./browser-patterns.mjs";
import { testCrates } from "./browser-crates.mjs";
import { testFamily } from "./browser-family.mjs";
import { testSync } from "./browser-sync.mjs";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const local = "http://127.0.0.1:14328";
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { ...process.env, BIND: "127.0.0.1", PORT: "14328", DATA_MODE: "demo" },
  stdio: "ignore",
});
let browser;
try {
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    try {
      ready = (await fetch(local)).ok;
    } catch {}
    if (!ready) await delay(150);
  }
  assert.ok(ready);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  const faults = [];
  page.on("pageerror", (e) => faults.push(e.message));
  // Use last year's complete demo calendar even on January 1.
  const overview = await (
    await fetch(local + "/api/report?tab=Wrapped&format=dashboard", {
      redirect: "error",
    })
  ).json();
  assert.equal(overview.mode, "demo");
  const year = String(Number(overview.asOf.slice(0, 4)) - 1);
  await page.goto(local + "/?year=" + year);
  assert.equal(
    await page.locator("html").getAttribute("data-listening-timezone"),
    overview.timeZone,
  );
  await page.getByRole("button", { name: "See the tracks" }).click();
  await page.getByText("Listening history", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("evidence"), "age");
  await page.getByRole("button", { name: "Rhythm Atlas", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Listener profile" })
    .selectOption("Taylor");
  const adminLink = page.locator("nav a[href='?admin=1']");
  assert.equal(
    await adminLink.evaluate((el) => el.previousElementSibling.textContent),
    "Listening Console",
  );
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await adminLink.evaluate(
        (el) =>
          el.getBoundingClientRect().right <= innerWidth &&
          el.getBoundingClientRect().height >= 44,
      ),
    );
  }
  const wheel = page.locator("main[aria-busy=false] .listening-wheel");
  const atLevel = async (level) =>
    page
      .locator(`main[aria-busy=false] .listening-wheel[data-level="${level}"]`)
      .waitFor();
  assert.equal(await page.getByLabel("Listening year").inputValue(), year);
  await atLevel("year");
  assert.equal(await wheel.locator(".wheel-slice").count(), 12);
  const panel = page.locator(".cart-panel");
  const calendar = panel.locator("#over-time");
  const clock = panel.locator("#tune-in");
  const centers = panel.locator(".cart-center");
  const totalsAgree = async () => {
    await page.mouse.move(1, 1);
    const time = await wheel.locator(".wheel-summary strong").innerText();
    const plays = (await wheel.locator(".wheel-summary > div").innerText())
      .split("\n")
      .at(-1);
    for (const center of await centers.all()) {
      assert.equal(await center.locator("strong").innerText(), time);
      assert.equal(await center.locator("b").innerText(), plays);
    }
  };
  assert.equal(await centers.count(), 2);
  await totalsAgree();
  const january = calendar.locator(".cart-label").first();
  await january.focus();
  assert.equal(
    await calendar.locator(".cart-center strong").innerText(),
    "January",
  );
  await january.blur();
  await totalsAgree();
  await page.locator(".trend-option > summary").click();
  await page.locator(".chart canvas").waitFor();
  await page.getByLabel("Time grouping").selectOption("hour");
  await page.locator(".chart[aria-label='Listening plays by hour']").waitFor();
  await page.getByLabel("Time grouping").selectOption("week");
  await page.getByText("Show values by week").press("Enter");
  await page
    .locator(".trend-option .chart-list button:enabled")
    .first()
    .press("Enter");
  await page.locator("main[aria-busy=false] tbody tr").first().waitFor();
  assert.match(
    new URL(page.url()).searchParams.get("atlasWeek"),
    /^\d{4}-\d\d-\d\d$/,
  );
  await page.goBack();
  await atLevel("year");
  if (!(await page.locator(".trend-option").evaluate((el) => el.open)))
    await page.locator(".trend-option > summary").click();
  await page.locator(".trend-option > summary").click();
  const genre = wheel.locator(".genre-row").first();
  const name = await genre.locator(".genre-name").innerText();
  const duration = await genre.locator(".genre-value").innerText();
  await genre.click();
  await atLevel("year");
  assert.equal(
    await wheel.locator(".wheel-summary strong").innerText(),
    duration,
  );
  await totalsAgree();
  const firstPeriod = calendar.locator(".cart-sector:has(.cart-hit)").first();
  const path = panel.getByRole("group", { name: "Listening period" });
  await panel.getByRole("button", { name: "Plays", exact: true }).click();
  await firstPeriod.locator(".cart-label").click();
  await atLevel("month");
  const month = new URL(page.url()).searchParams;
  assert.equal(month.get("tab"), "Rhythm Atlas");
  assert.equal(month.get("profile"), "Taylor");
  assert.equal(month.get("primaryGenre"), name);
  assert.ok(
    month.has("month") && !month.has("weekday") && !month.has("timeline"),
  );
  assert.equal(
    await panel.locator(".cart-toggle [aria-pressed=true]").innerText(),
    "Plays",
  );
  await firstPeriod.locator(".cart-label").press("Enter");
  await atLevel("week");
  await calendar.getByText("Show day values").click();
  await calendar.locator(".chart-list button:enabled").first().click();
  await atLevel("day");
  assert.ok(new URL(page.url()).searchParams.has("atlasDay"));
  assert.equal(await calendar.count(), 0);
  const clearHour = panel.getByRole("button", { name: /Clear hour filter/ });
  await clock
    .locator(".cart-sector:has(.cart-hit) .cart-label")
    .first()
    .press("Enter");
  await atLevel("day");
  const dayHour = new URL(page.url()).searchParams;
  assert.equal(dayHour.get("tab"), "Rhythm Atlas");
  assert.equal(dayHour.get("primaryGenre"), name);
  assert.ok(dayHour.has("hour") && !dayHour.has("weekday"));
  await clearHour.click();
  await atLevel("day");
  assert.ok(!new URL(page.url()).searchParams.has("hour"));
  await path.getByRole("button", { name: year }).click();
  await atLevel("year");
  await panel
    .getByRole("button", { name: "Listening time", exact: true })
    .click();
  const bar = firstPeriod.locator(".cart-hit").first();
  const weekdayName = (await bar.getAttribute("aria-label")).slice(0, 3);
  await bar.click();
  await atLevel("month");
  const byDay = new URL(page.url()).searchParams;
  assert.equal(byDay.get("tab"), "Rhythm Atlas");
  assert.equal(byDay.get("month"), month.get("month"));
  assert.equal(
    byDay.get("weekday"),
    String(
      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekdayName),
    ),
  );
  assert.ok(!byDay.has("timeline"));
  await panel.getByRole("button", { name: /Clear weekday filter/ }).click();
  await panel.locator(".cart-days").waitFor();
  assert.ok(!new URL(page.url()).searchParams.has("weekday"));
  await path.getByRole("button", { name: year }).click();
  await atLevel("year");
  const populated = wheel.locator(".wheel-slice:has(.wheel-bar)").first();
  await populated.locator(".wheel-label-bg").click();
  await atLevel("month");
  await populated.press("Enter");
  await atLevel("week");
  await populated.press("Space");
  await atLevel("day");
  assert.equal(await wheel.locator(".wheel-slice").count(), 24);
  assert.equal(new URL(page.url()).searchParams.get("primaryGenre"), name);
  await page.setViewportSize({ width: 375, height: 720 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await populated.locator(".wheel-label-bg").click();
  await page.locator("main[aria-busy=false] tbody tr").first().waitFor();
  const state = new URL(page.url()).searchParams;
  for (const key of ["month", "atlasWeek", "atlasDay", "hour"])
    assert.ok(state.has(key));
  assert.equal(state.get("primaryGenre"), name);
  assert.equal(state.get("profile"), "Taylor");
  await page.goBack();
  await atLevel("day");
  await wheel.getByRole("button", { name: year, exact: true }).click();
  await atLevel("year");
  assert.ok(!new URL(page.url()).searchParams.has("month"));
  await wheel.getByRole("button", { name: /All genres/ }).click();
  await atLevel("year");
  assert.ok(!new URL(page.url()).searchParams.has("primaryGenre"));
  await page.getByLabel("Choose month").selectOption("1");
  await atLevel("month");
  await page.getByRole("button", { name: "Wrapped", exact: true }).click();
  const top = page.locator("main[aria-busy=false] .repeat .rankrow");
  await top.first().waitFor();
  const filtered = await (
    await fetch(local + "/api/report?profile=Taylor&month=1&year=" + year)
  ).json();
  const expected = filtered.ranked.trackId.slice(0, 5);
  assert.equal(await top.count(), 5);
  assert.deepEqual(
    await top.locator("b").allTextContents(),
    expected.map((track) => track.label),
  );
  assert.deepEqual(
    await top.locator("strong").allTextContents(),
    expected.map(
      (track) => track.count + (track.count === 1 ? " play" : " plays"),
    ),
  );
  await top.nth(4).click();
  await page.locator("main[aria-busy=false] tbody tr").first().waitFor();
  const song = new URL(page.url()).searchParams;
  assert.equal(song.get("profile"), "Taylor");
  assert.equal(song.get("year"), year);
  assert.equal(song.get("month"), "1");
  assert.equal(song.get("trackId"), expected[4].value);
  const details = await (await fetch(local + "/api/report?" + song)).json();
  assert.equal(details.total, expected[4].count);
  await page.goBack();
  await top.first().waitFor();
  const miniatures = page.locator(".cart-preview");
  assert.equal(await miniatures.count(), 3);
  const miniTimes = await miniatures
    .locator(".cart-center strong")
    .allTextContents();
  assert.equal(new Set(miniTimes).size, 1);
  assert.deepEqual(
    await miniatures.locator(".cart-center b").allTextContents(),
    Array(3).fill(filtered.count.toLocaleString("en-GB") + " plays"),
  );
  assert.deepEqual(
    await miniatures.nth(2).locator(".cart-sector text").allTextContents(),
    ["01", "04", "07", "10", "13", "16", "19", "22"],
  );
  const clockAxis = [
    [1, 152],
    [13, -152],
  ];
  for (const [hour, y] of clockAxis) {
    const text = miniatures
      .nth(2)
      .locator(".cart-sector")
      .nth(hour)
      .locator("text");
    assert.equal(Number(await text.getAttribute("y")), y);
  }
  await page.setViewportSize({ width: 320, height: 780 });
  await page.evaluate(() => document.fonts.ready);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  for (const [i, id] of ["genres", "over-time", "tune-in"].entries()) {
    await miniatures.nth(i).click();
    await atLevel("month");
    await page.locator("#" + id + ":focus").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    assert.equal(new URL(page.url()).searchParams.get("profile"), "Taylor");
    assert.equal(new URL(page.url()).searchParams.get("month"), "1");
    if (i < 2) {
      await page.goBack();
      await top.first().waitFor();
    }
  }
  await atLevel("month");
  await page.setViewportSize({ width: 1440, height: 1000 });
  assert.equal(await panel.locator("#tune-in .cart-label").count(), 24);
  for (const [hour, y] of clockAxis) {
    const sector = panel.locator("#tune-in .cart-sector").nth(hour);
    const text = sector.locator("text").first();
    assert.equal(Number(await text.getAttribute("y")), y);
    assert.ok(Math.abs(Number(await text.getAttribute("x"))) < 0.001);
    assert.equal(await text.textContent(), String(hour).padStart(2, "0"));
    await sector.locator(".cart-label").focus();
    assert.equal(
      await panel.locator("#tune-in .cart-center strong").innerText(),
      String(hour).padStart(2, "0") + ":00",
    );
    await sector.locator(".cart-label").blur();
  }
  assert.deepEqual(await panel.locator(".cart-chart h2").allTextContents(), [
    "Listening over time",
    "When you tune in",
  ]);
  const clockLabel = (i) => String(i).padStart(2, "0") + ":00";
  await totalsAgree();
  const touched = clock
    .locator(".cart-sector:has(.cart-hit) .cart-label")
    .first();
  await touched.hover();
  assert.match(
    await clock.locator(".cart-center strong").innerText(),
    /^\d\d:00$/,
  );
  await totalsAgree();
  await panel.getByRole("button", { name: "Plays", exact: true }).click();
  const checkPlayTotals = async (n) => {
    assert.deepEqual(
      await centers.locator("strong").allTextContents(),
      Array(2).fill(n.toLocaleString("en-GB")),
    );
  };
  await checkPlayTotals(filtered.count);
  assert.deepEqual(
    await centers.locator("b").allTextContents(),
    miniTimes.slice(1),
  );
  const { weekday, hour, count } = filtered.peak;
  await panel
    .locator(".cart-days button")
    .nth(weekday + 1)
    .click();
  await checkPlayTotals(filtered.periods.weekday[weekday].plays);
  await panel.locator(".cart-days button").first().click();
  await checkPlayTotals(filtered.count);
  const shortDay = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][weekday];
  await page
    .getByRole("button", {
      name: new RegExp("^" + shortDay + " " + clockLabel(hour) + ","),
    })
    .click();
  await atLevel("month");
  assert.equal(new URL(page.url()).searchParams.get("tab"), "Rhythm Atlas");
  assert.equal(
    await clock.locator(".cart-label[aria-pressed=true]").count(),
    1,
  );
  assert.equal(await clock.locator(".cart-hit").count(), 1);
  await page.mouse.move(1, 1);
  await checkPlayTotals(count);
  assert.equal(
    await page.getByText("Listening history", { exact: true }).count(),
    0,
  );
  assert.equal(
    new URL(page.url()).searchParams.get("weekday"),
    String(weekday),
  );
  assert.equal(new URL(page.url()).searchParams.get("hour"), String(hour));
  assert.equal(
    (
      await (
        await fetch(local + "/api/report" + new URL(page.url()).search)
      ).json()
    ).count,
    count,
  );
  assert.equal(new URL(page.url()).searchParams.get("profile"), "Taylor");
  await clearHour.click();
  await atLevel("month");
  assert.equal(
    new URL(page.url()).searchParams.get("weekday"),
    String(weekday),
  );
  await panel.getByRole("button", { name: /Clear weekday filter/ }).click();
  await atLevel("month");
  await page.setViewportSize({ width: 375, height: 720 });
  await panel
    .getByRole("button", { name: "Listening time", exact: true })
    .click();
  await clock.getByText("Show hour values").click();
  await clock.locator(".chart-list button:enabled").first().click();
  await atLevel("month");
  const picked = new URL(page.url()).searchParams;
  assert.ok(
    picked.has("hour") && !picked.has("weekday") && !picked.has("timeline"),
  );
  assert.equal(picked.get("tab"), "Rhythm Atlas");
  assert.equal(picked.get("month"), "1");
  await totalsAgree();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.goBack();
  await atLevel("month");
  assert.ok(!new URL(page.url()).searchParams.has("hour"));
  await clock.locator(".cart-label").first().press("Space");
  await atLevel("month");
  assert.equal(new URL(page.url()).searchParams.get("hour"), "0");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Clear extra filters" }).click();
  await page.getByRole("button", { name: "Record Room", exact: true }).click();
  await page.locator(".shelf button").first().click();
  await page.locator("tbody tr").first().waitFor();
  assert.ok(new URL(page.url()).searchParams.has("album"));
  await page.goto(local);
  await page.getByRole("button", { name: "See the tracks" }).waitFor();
  await page.setViewportSize({ width: 375, height: 720 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  assert.deepEqual(faults, []);
  // Simulate a fresh local cache without altering the demo's history.
  await page.route("**/api/report?*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.genreCoverage = { total: 240, checked: 72, tagged: 68 };
    await route.fulfill({ response, json });
  });
  await page.goto(local + "/?tab=Rhythm+Atlas&year=" + year);
  await page
    .getByText("72 of 240 albums checked · 68 tagged", { exact: false })
    .waitFor();
  await page.getByText(/168 albums are waiting/).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await page
    .getByRole("button", { name: "Listening Console", exact: true })
    .click();
  await page.locator(".filters .genre-progress").waitFor();
  await page.unrouteAll({ behavior: "wait" });
  assert.deepEqual(faults, []);
  await testOverview(browser, local, year);
  await testInsights(browser, local, year);
  await testTrends(browser, local, year);
  await testCapsules(browser, local, year);
  await testRecords(browser, local, year);
  await testStudio(browser, local, year);
  await testPatterns(browser, local, year);
  await testCrates(browser, local, year);
  await testFamily(browser, local, year);
  await testRoundThree(browser, local, year);
  await testSync(browser, local, year);
  await testAdmin(browser, local, year);
  await testReview(browser, local, year);
  await testArtwork(browser, local);
  console.log(
    "Passed cart-wheel drilldowns, home previews, genre and weekday filters, On repeat top five, profile persistence, album details and 375px layout.",
  );
} finally {
  await browser?.close();
  server.kill();
}
