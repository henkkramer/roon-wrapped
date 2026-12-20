import { pushEvent, stubEvents } from "./browser-events.mjs";
import assert from "node:assert/strict";

// Keep the smoke test isolated from the collector. Only demo rows and art
// are served, with the live flag and sync status supplied by the test.
export async function testSync(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const actions = [],
    faults = [];
  let live = false,
    reports = 0,
    missing = true,
    revision = "1";
  const sync = {
    lastSyncedAt: Date.UTC(2025, 11, 12, 14),
    updatedAt: Date.UTC(2025, 11, 12, 14),
    state: "idle",
    connected: true,
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const next = (action, need) =>
    page.waitForRequest((req) => {
      if (!req.url().endsWith("/api/sync") || req.method() !== "POST")
        return false;
      const body = req.postDataJSON();
      return body.action === action && (!need || body.need === need);
    });
  const visibility = (value) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
  page.on("pageerror", (e) => faults.push(e.message));
  page.on("request", (req) => {
    if (req.url().endsWith("/api/sync")) actions.push(req);
  });
  await page.route(/\/api\/(report|insights)\?/, async (route) => {
    reports++;
    const response = await route.fetch();
    const json = await response.json();
    if (live) {
      json.mode = "live";
      for (const [i, play] of (json.plays ?? []).entries())
        play.albumId = "demo/" + (i + 1);
      if (json.ranked?.trackId?.length)
        json.ranked.trackId[0].image = "api:sample";
    }
    await route.fulfill({
      response,
      json,
      headers: { ...response.headers(), "x-wrapped-revision": revision },
    });
  });
  await page.route("**/api/art/api%3Asample*", async (route) => {
    if (missing) return route.fulfill({ status: 404 });
    await route.fulfill({
      response: await route.fetch({ url: local + "/api/art/sleeve-0" }),
    });
  });
  await page.route("**/api/sync", (route) => route.fulfill({ json: sync }));
  try {
    await page.clock.install();
    await page.goto(local + "/?year=" + year);
    await page.getByText("Demo library").waitFor();
    await page.clock.fastForward(65000);
    assert.equal(actions.length, 0);
    assert.equal(await button("Refresh").count(), 0);
    live = true;
    await stubEvents(page, { sync, revision });
    const push = () => pushEvent(page, { sync, revision });
    await page.reload();
    const stamp = page.locator(".sync time");
    await stamp.waitFor();
    assert.equal(
      await stamp.getAttribute("datetime"),
      new Date(sync.lastSyncedAt).toISOString(),
    );
    const opened = actions[0].postDataJSON();
    assert.equal(opened.action, "open");
    assert.equal(opened.need, "history");
    assert.match(opened.id, /^[a-f0-9]{32}$/);
    assert.ok(opened.artwork.includes("api:sample"));
    assert.equal(
      await page.evaluate(() => window.stream.url),
      "/api/events?id=" + opened.id,
    );
    const failed = page.locator('.rankrow img[src*="sample"]');
    await failed.waitFor({ state: "attached" });
    await page.waitForFunction(
      () => document.querySelector('.rankrow img[src*="sample"]').hidden,
    );

    const initialReports = reports;
    await page.clock.fastForward(120000);
    assert.equal(reports, initialReports);
    assert.equal(actions.length, 1);
    sync.state = "stale";
    await push();
    await page.getByText("Status overdue").waitFor();
    await page.locator(".sync-help summary").press("Enter");
    await page.getByText(/hasn’t heard from its collector/).waitFor();
    assert.equal(await page.getByText("Roon disconnected").count(), 0);
    await page.locator(".sync-help summary").press("Enter");

    sync.state = "playing";
    await Promise.all([next("refresh"), button("Refresh").click()]);
    await page.getByText("Paused for playback").waitFor();
    const requests = actions.length;
    sync.state = "cooldown";
    sync.quietSeconds = 116;
    await push();
    await page.getByText("Playback stopped").waitFor();
    assert.equal(await page.getByText("Paused for playback").count(), 0);
    await page.locator(".sync-help summary").press("Enter");
    await page.getByText(/1m 56s remaining/).waitFor();
    await page.clock.fastForward(3200);
    await page.getByText(/1m 53s remaining/).waitFor();
    assert.equal(actions.length, requests);
    assert.equal(reports, initialReports);
    await page.locator(".sync-help summary").press("Enter");
    for (const width of [320, 375, 920, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "Overflow at " + width,
      );
    }
    missing = false;
    sync.quietSeconds = 0;
    sync.state = "idle";
    sync.updatedAt = sync.lastSyncedAt += 60000;
    revision = "2";
    await Promise.all([page.waitForResponse(/\/api\/report\?/), push()]);
    await push();
    assert.equal(reports, initialReports + 1);
    await failed.evaluate((img) => img.decode());
    assert.ok(await failed.isVisible());

    await Promise.all([
      next("heartbeat", "genres"),
      button("Rhythm Atlas").click(),
    ]);
    await Promise.all([
      next("heartbeat", "albums"),
      button("Record Room").click(),
    ]);
    const input = page.getByLabel("Search record room");
    await input.fill("Glass");
    sync.updatedAt += 60000;
    await Promise.all([next("refresh"), button("Refresh").click()]);
    revision = "3";
    await Promise.all([page.waitForResponse(/\/api\/report\?/), push()]);
    assert.equal(await input.inputValue(), "Glass");
    await Promise.all([next("heartbeat", "genres"), button("Genres").click()]);
    await Promise.all([next("close"), visibility("hidden")]);
    const sent = actions.length,
      loaded = reports;
    assert.equal(await page.evaluate(() => window.stream), null);
    revision = "4";
    await push();
    await page.clock.fastForward(95000);
    assert.equal(actions.length, sent);
    assert.equal(reports, loaded);
    await Promise.all([
      next("open"),
      page.waitForResponse(/\/api\/report\?/),
      visibility("visible"),
    ]);
    const resumed = reports;
    await Promise.all([
      next("close"),
      page.evaluate(() => window.stream.onerror()),
    ]);
    await page.getByText("Sync unavailable").waitFor();
    await Promise.all([next("open"), page.clock.fastForward(3100)]);
    await stamp.waitFor();
    assert.equal(reports, resumed);
    await button("Listening Console").click();
    const first = page.locator("tr[data-genre-album]").first();
    await first.evaluate((row) => row.scrollIntoView());
    await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
    await page.clock.fastForward(500);
    const album = await first.getAttribute("data-genre-album");
    const hint =
      actions.find((request) =>
        request.postDataJSON().visibleAlbums.includes(album),
      ) ??
      (await page.waitForRequest(
        (request) =>
          request.url().endsWith("/api/sync") &&
          request.postDataJSON().visibleAlbums.includes(album),
      ));
    assert.ok(
      hint
        .postDataJSON()
        .visibleAlbums.includes(await first.getAttribute("data-genre-album")),
    );
    await Promise.all([
      next("close"),
      page.evaluate(() => window.dispatchEvent(new Event("pagehide"))),
    ]);
    let seq = 0;
    for (const req of actions) {
      const body = req.postDataJSON();
      assert.equal(req.method(), "POST");
      assert.equal(req.headers()["x-wrapped"], "1");
      assert.equal(body.id, opened.id);
      assert.ok(body.seq > seq);
      seq = body.seq;
      assert.ok(body.artwork.length <= 32);
    }
    assert.deepEqual(faults, []);
  } finally {
    await page.close();
  }
}
