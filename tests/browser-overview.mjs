import assert from "node:assert/strict";
import { prepare, query } from "../server/analytics.mjs";
import { insights } from "../server/insights.mjs";

export async function testOverview(browser, local, year) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const select = (name) => page.getByRole("combobox", { name, exact: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const wait = (selector) =>
    page
      .locator("main[aria-busy=false] " + selector)
      .first()
      .waitFor();
  const open = (params) =>
    page.goto(local + "/?" + new URLSearchParams({ year, ...params }));
  const params = () => new URL(page.url()).searchParams;
  try {
    await open({ profile: "Alex" });
    await page.getByRole("button", { name: /Longest streak/ }).press("Enter");
    await wait(".history-proof");
    const q = await (await fetch(local + "/api/report?" + params())).json();
    assert.ok(q.total > 0 && q.count > q.total);
    const proof = await page.locator(".history-proof").innerText();
    assert.ok(proof.includes(q.total.toLocaleString("en-GB") + " plays in "));
    assert.ok(
      proof.includes(
        q.count.toLocaleString("en-GB") + " plays in the wider selection",
      ),
    );
    await page.locator(".mobile-history summary").first().press("Enter");
    await page.locator(".mobile-history details[open] p").waitFor();
    assert.equal(
      await page.locator(".history-panel .pager").count(),
      q.pages > 1 ? 2 : 0,
    );
    await button("Clear extra filters").click();
    await wait(".console-ranks");
    assert.equal(await select("Listener profile").inputValue(), "Alex");
    assert.equal(params().get("year"), year);
    const artist = select("artist");
    const choices = await artist.locator("option").allTextContents();
    assert.ok(choices.length > 2);
    await artist.selectOption({ index: 1 });
    await wait(".chips");
    assert.deepEqual(await artist.locator("option").allTextContents(), choices);
    await artist.selectOption({ index: 2 });
    await wait(".console-ranks");
    assert.equal(await artist.inputValue(), params().get("artist"));

    await open({ tab: "Record Room" });
    await wait(".ranked-cover");
    const signals = page
      .locator(".ranked-cover")
      .filter({ hasText: "Signals" });
    const rank = await signals.locator("small").innerText();
    assert.doesNotMatch(rank, /^#1 /);
    const search = page.getByLabel("Search record room");
    await search.fill("Signals");
    assert.equal(await page.locator(".ranked-cover").count(), 1);
    assert.equal(await signals.locator("small").innerText(), rank);
    await search.fill("no album like this");
    await page.getByText(/No matching albums/).waitFor();
    await button("Clear search").click();
    await signals.locator(".album-journey").click();
    await wait(".rr-featured h2");
    assert.equal(await page.locator(".rr-featured h2").innerText(), "Signals");

    for (const view of ["", "counts"]) {
      await open({
        tab: "Listening Console",
        view,
        from: year + "-03-10",
        to: year + "-03-07",
      });
      await page.getByText(/The end date must be/).waitFor();
      assert.equal(await page.locator(".date-range input:visible").count(), 2);
      await button("Swap dates").press("Enter");
      await wait(view ? ".analysis-scope" : ".history-panel");
      assert.equal(params().get("from"), year + "-03-07");
      assert.equal(params().get("to"), year + "-03-10");
      assert.equal(await page.getByRole("alert").count(), 0);
    }

    // One minute of Red Sky falls after local midnight in the Berlin demo.
    const day = year + "-02-07";
    const monday = new Date(day);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    await open({
      tab: "Rhythm Atlas",
      profile: "Alex",
      month: "2",
      atlasWeek: monday.toISOString().slice(0, 10),
      atlasDay: day,
    });
    await wait(".trend-option");
    await page.locator(".trend-option > summary").press("Enter");
    await select("Time grouping").selectOption("week");
    await select("Measure").selectOption("hours");
    await page.getByText("Show values by week").press("Enter");
    await page
      .locator(".trend-option .chart-list button:enabled")
      .first()
      .press("Enter");
    await wait(".mobile-history li");
    assert.equal(params().get("atlasDay"), day);
    await page
      .locator(".mobile-history")
      .getByRole("button", { name: "Red Sky", exact: true })
      .click();
    await wait(".mobile-history li");
    assert.equal(params().get("timeline"), "time");
    assert.equal(params().get("atlasDay"), day);
    assert.equal(await page.locator(".mobile-history li").count(), 1);
    await page.locator(".mobile-history summary").press("Enter");
    assert.match(
      await page.locator(".mobile-history details p").innerText(),
      /1m.*in this period/,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    // Keep saved plays private and isolated from the shared demo database.
    const snapshot = prepare({
      mode: "demo",
      asOf: year + "-12-31",
      rows: ["Atlas", "Sun", "Moon"].map((track, i) => ({
        id: "demo" + i,
        trackId: "song" + i,
        track,
        artist: "Demo",
        album: "Record",
        genre: "Jazz",
        profile: "Alex",
        at: year + "-01-0" + (i + 1) + "T16:00:00Z",
        seconds: 180,
        source: "Loom",
        archived: i !== 0,
        relinked: i === 2,
      })),
    });
    await page.route(/\/api\/(report|insights)\?/, async (route) => {
      const url = new URL(route.request().url());
      const run = url.pathname === "/api/report" ? query : insights;
      await route.fulfill({
        json: run(snapshot, Object.fromEntries(url.searchParams)),
      });
    });
    await open({ tab: "Listening Console" });
    await wait(".archive-summary");
    const summary = "1 play from the latest import · 2 archived plays";
    assert.equal(
      await page.locator(".filters .archive-summary strong").innerText(),
      summary,
    );
    const labels = [
      "Archived · Matched to current album",
      "Archived · Original album details",
    ];
    assert.deepEqual(
      await page
        .locator(".mobile-history .archive-label:visible")
        .allTextContents(),
      labels,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    assert.deepEqual(
      await page
        .locator(".table-scroll .archive-label:visible")
        .allTextContents(),
      labels,
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await open({ tab: "Listening Console", view: "counts" });
    await wait(".archive-breakdown");
    assert.equal(
      await page
        .locator(".archive-breakdown .archive-summary strong")
        .innerText(),
      summary,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page
      .getByRole("button", { name: /matched to current albums/ })
      .press("Enter");
    await page.locator("dialog.proof li").first().waitFor();
    assert.equal(await page.locator("dialog.proof li").count(), 1);
    assert.match(await page.locator("dialog.proof li").innerText(), /Moon/);
    assert.deepEqual(errors, []);
    console.log(
      "Passed phone story counts, profile retention, ranked search, editable dates, midnight track drill-down and archive breakdown.",
    );
  } finally {
    await page.close();
  }
}
