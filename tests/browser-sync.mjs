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
    backgroundPaused: false,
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
  await page.route("**/api/sync", (route) => {
    const action = route.request().postDataJSON().action;
    if (action === "pauseBackground") sync.backgroundPaused = true;
    if (action === "continueBackground") sync.backgroundPaused = false;
    return route.fulfill({ json: sync });
  });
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
    await testSyncActivity(page, sync, revision, next);
    await Promise.all([
      next("close"),
      page.evaluate(() => window.dispatchEvent(new Event("pagehide"))),
    ]);
    let seq = 0;
    const controls = [];
    for (const req of actions) {
      const body = req.postDataJSON();
      assert.equal(req.method(), "POST");
      assert.equal(req.headers()["x-wrapped"], "1");
      if (["pauseBackground", "continueBackground"].includes(body.action)) {
        controls.push(body);
        continue;
      }
      assert.equal(body.id, opened.id);
      assert.ok(body.seq > seq);
      seq = body.seq;
      assert.ok(body.artwork.length <= 32);
    }
    assert.deepEqual(controls, [
      { action: "pauseBackground" },
      { action: "continueBackground" },
    ]);
    assert.deepEqual(faults, []);
  } finally {
    await page.close();
  }
}

async function testSyncActivity(page, sync, revision, next) {
  const summary = page.locator('summary[aria-label="History refresh details"]');
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const list = page.getByRole("list", { name: "Sync activity" });
  const row = (name) => list.getByRole("listitem").filter({ hasText: name });
  const scan = (state, done, total, fields) => ({
    enabled: true,
    connected: true,
    playing: false,
    quietSeconds: 0,
    nightlyStart: "03:00",
    timeZone: "Europe/Berlin",
    job: { source: "manual", state, done, total, finishedAt: null, ...fields },
  });
  const genres = scan("running", 12, 30, {
    mode: "unknown",
    tagged: 10,
    empty: 1,
    failed: 1,
  });
  const tracklists = scan("paused", 7, 45, {
    mode: "missing",
    verified: 6,
    incomplete: 1,
    failed: 0,
  });
  const artwork = scan("queued", 0, 0, { saved: 0, missing: 0 });
  const push = () =>
    pushEvent(page, { sync, revision, genres, artwork, tracklists });
  Object.assign(sync, {
    state: "syncing",
    activeTask: "genres",
    pendingTasks: ["tracklists", "artwork", "albums"],
    historyReadyAt: null,
  });
  await push();
  await summary.press("Enter");
  await list.waitFor();
  assert.equal(await list.getByRole("listitem").count(), 5);
  assert.match(await row("Genres").innerText(), /12 of 30/);
  assert.match(await row("Tracklists").innerText(), /7 of 45/);
  assert.match(await row("Artwork").innerText(), /queued|waiting|next/i);
  assert.match(await row("Album details").innerText(), /queued|waiting|next/i);
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    assert.ok(
      await list.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.left >= 0 &&
          box.right <= innerWidth &&
          el.scrollWidth <= el.clientWidth
        );
      }),
      "Sync activity overflows at " + width,
    );
    assert.ok(await refresh.isEnabled());
  }

  // Progress arrives on the existing stream. Request history while another
  // reader is active and follow the handoff without reloading the page.
  genres.job.done++;
  genres.job.tagged++;
  await push();
  await row("Genres")
    .filter({ hasText: /13 of 30/ })
    .waitFor();
  const [request] = await Promise.all([next("refresh"), refresh.click()]);
  assert.ok((await request.response()).ok());
  sync.pendingTasks.unshift("history");
  await push();
  await row("Listening history")
    .filter({ hasText: /queued|waiting|next/i })
    .waitFor();
  genres.job.state = "paused";
  sync.activeTask = "history";
  sync.pendingTasks[0] = "genres";
  await push();
  await row("Listening history")
    .filter({ hasText: /syncing|checking|in progress|now/i })
    .waitFor();
  assert.ok(await refresh.isDisabled());
  assert.match(await row("Genres").innerText(), /paused|waiting|queued/i);
  assert.match(await row("Genres").innerText(), /13 of 30/);
  sync.lastSyncedAt += 60000;
  sync.activeTask = "genres";
  sync.pendingTasks.shift();
  genres.job.state = "running";
  genres.job.done++;
  genres.job.tagged++;
  await push();
  await row("Genres")
    .filter({ hasText: /14 of 30/ })
    .waitFor();
  assert.ok(await refresh.isEnabled());

  // Pausing background work must leave a history refresh available. The same
  // scans resume with their original progress after the listener continues.
  const control = (name) => page.getByRole("button", { name, exact: true });
  const [pause] = await Promise.all([
    next("pauseBackground"),
    control("Pause").click(),
  ]);
  assert.ok((await pause.response()).ok());
  sync.state = "idle";
  sync.activeTask = null;
  sync.pendingTasks.unshift("genres");
  genres.job.state = "paused";
  await push();
  await control("Continue").waitFor();
  await row("Genres")
    .filter({ hasText: /paused/i })
    .waitFor();
  assert.match(await row("Genres").innerText(), /14 of 30/);
  assert.match(await row("Tracklists").innerText(), /7 of 45/);
  assert.ok(await refresh.isEnabled());
  const [duringPause] = await Promise.all([next("refresh"), refresh.click()]);
  assert.ok((await duringPause.response()).ok());
  sync.state = "syncing";
  sync.activeTask = "history";
  await push();
  await row("Listening history")
    .filter({ hasText: /syncing/i })
    .waitFor();
  assert.ok(await control("Continue").isVisible());
  assert.match(await row("Genres").innerText(), /paused/i);
  sync.lastSyncedAt += 60000;
  sync.state = "idle";
  sync.activeTask = null;
  await push();
  const [resume] = await Promise.all([
    next("continueBackground"),
    control("Continue").click(),
  ]);
  assert.ok((await resume.response()).ok());
  sync.state = "syncing";
  sync.activeTask = "genres";
  sync.pendingTasks.shift();
  genres.job.state = "running";
  await push();
  await control("Pause").waitFor();
  await row("Genres")
    .filter({ hasText: /syncing/i })
    .waitFor();
  assert.match(await row("Genres").innerText(), /14 of 30/);
  assert.match(await row("Tracklists").innerText(), /7 of 45/);

  // Visible covers have their own bounded request and may run while an
  // unfinished nightly scan is waiting for its next window.
  sync.activeTask = "artwork";
  sync.pendingTasks = ["genres"];
  genres.job.state = "paused";
  Object.assign(artwork.job, {
    source: "nightly",
    state: "paused",
    done: 5,
    total: 42,
  });
  await push();
  await row("Artwork")
    .filter({ hasText: /syncing/i })
    .waitFor();
  assert.doesNotMatch(await row("Artwork").innerText(), /5 of 42/);
  await summary.press("Enter");
}
