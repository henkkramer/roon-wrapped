import { pushEvent, stubEvents } from "./browser-events.mjs";
import assert from "node:assert/strict";

export async function testArtwork(browser, local) {
  assert.equal(new URL(local).hostname, "127.0.0.1");
  const sample = await fetch(
    local + "/api/report?tab=Wrapped&format=dashboard",
    { redirect: "error" },
  );
  assert.equal((await sample.json()).mode, "demo");
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const fits = async () =>
    assert.ok(
      await page.evaluate(() => {
        const dialog = document.querySelector("dialog[open]");
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          (!dialog || dialog.scrollWidth <= dialog.clientWidth)
        );
      }),
      "Artwork panel overflows",
    );
  const panel = local + "/?admin=1&panel=artwork";
  try {
    await page.goto(panel);
    await page.getByText(/demo uses sample covers/).waitFor();
    assert.equal(await button("Rescan all covers").count(), 0);
    const filter = page.getByLabel("Show albums");
    await filter.selectOption("all");
    await page
      .getByRole("searchbox", { name: "Album or artist" })
      .fill("Sunday Papers");
    await button("Find albums").click();
    const album = page.getByRole("radio", { name: /Sunday Papers/ });
    await album.check();
    await fits();
    const search = page.getByRole("searchbox", { name: "Find a saved cover" });
    assert.equal(await search.inputValue(), "Alma Reed");
    assert.ok(await button("Preview cover").isDisabled());
    await search.fill("Parallel Lines");
    await button("Find covers").click();
    await page.getByRole("radio", { name: /Parallel Lines/ }).check();
    await button("Preview cover").click();
    const preview = page.getByRole("dialog", { name: "Use this cover?" });
    await preview.waitFor();
    const image = await preview.locator("img").getAttribute("src");
    assert.match(image, /^\/api\/art\/sleeve-/);
    await fits();
    await button("Confirm cover").click();
    await page
      .getByText("Cover updated in Wrapped.", { exact: true })
      .waitFor();
    await page.reload();
    await filter.selectOption("manual");
    await album.waitFor();
    const saved = page
      .locator(".wa-artwork label.wa-choice")
      .filter({ has: album });
    assert.equal(await saved.locator("img").getAttribute("src"), image);
    await page.setViewportSize({ width: 1440, height: 960 });
    await fits();
    await button("Change log").click();
    await page.getByLabel("Change type").selectOption("artwork");
    await button("Undo latest").click();
    await button("Confirm undo").click();
    await page.getByText("Change undone.", { exact: true }).waitFor();

    // Exercise both request paths without ever opening a collector.
    await page.clock.install();
    const playback = { playing: false, quietSeconds: 0 };
    let active = false;
    const queued = [];
    const status = () => ({
      enabled: true,
      connected: true,
      ...playback,
      nightlyStart: "03:00",
      timeZone: "Europe/Berlin",
      job: active
        ? {
            state: "queued",
            source: "manual",
            done: 0,
            total: 2,
            saved: 0,
            missing: 0,
          }
        : null,
    });
    await stubEvents(page, { artwork: status() });
    let reads = 0;
    await page.route("**/api/admin", async (route) => {
      const body = route.request().postDataJSON();
      if (!["artStatus", "artScan"].includes(body.action))
        return route.continue();
      if (body.action === "artScan") {
        queued.push(body);
        active = true;
      } else reads++;
      await route.fulfill({ json: status() });
    });
    await page.goto(panel);
    await button("Rescan all covers").click();
    await page.setViewportSize({ width: 320, height: 780 });
    await fits();
    await button("Cancel").click();
    assert.equal(queued.length, 0);
    await button("Retry missing covers").click();
    await page.getByText(/Scan queued/).waitFor();
    await fits();
    assert.ok(await button("Rescan all covers").isDisabled());
    playback.playing = true;
    await pushEvent(page, { artwork: status() });
    await page.getByText("Paused for playback").waitFor();
    playback.playing = false;
    playback.quietSeconds = 90;
    await pushEvent(page, { artwork: status() });
    await page.getByText(/Playback stopped.*1m 30s/).waitFor();
    await page.clock.fastForward(65000);
    await page.getByText(/Playback stopped.*25s/).waitFor();
    assert.equal(reads, 0);
    await fits();
    assert.equal(queued.length, 1);
    active = false;
    playback.quietSeconds = 0;
    await page.reload();
    await button("Rescan all covers").click();
    await button("Confirm cover rescan").click();
    await page.getByText(/Scan queued/).waitFor();
    assert.deepEqual(
      queued.map((q) => [q.mode, q.confirmAll]),
      [
        ["missing", false],
        ["all", true],
      ],
    );
    assert.deepEqual(errors, []);
    console.log(
      "Passed manual cover lookup, preview, save, reload, undo and simulated scan controls at phone and desktop sizes.",
    );
  } finally {
    await page.close();
  }
}
