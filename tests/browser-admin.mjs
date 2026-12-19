import assert from "node:assert/strict";

export async function testAdmin(browser, local, year) {
  // The checks below deliberately group unrelated fictional editions. Keep
  // every mutation and both undos confined to the disposable browser demo.
  assert.equal(new URL(local).hostname, "127.0.0.1");
  const demo = await fetch(local + "/api/report?tab=Wrapped&format=dashboard", {
    redirect: "error",
  });
  assert.equal((await demo.json()).mode, "demo");
  async function admin(action, options = {}) {
    const res = await fetch(local + "/api/admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Wrapped-Admin": "1" },
      redirect: "error",
      body: JSON.stringify({ action, ...options }),
    });
    assert.equal(res.status, 200);
    return res.json();
  }
  const initial = await admin("overview");
  assert.equal(initial.changes.length, 0);
  const album = (report, name) => report.albums.find((a) => a.album === name);
  const ctx = await browser.newContext({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  const errors = [];
  ctx.on("page", (page) =>
    page.on("pageerror", (err) => errors.push(err.message)),
  );
  const page = await ctx.newPage();
  const url = local + "/?admin=1";
  const button = (name, where = page) =>
    where.getByRole("button", { name, exact: true });
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Admin layout overflows",
    );
  const dialog = page.getByRole("dialog");
  async function prepareGroup(where) {
    await where.goto(url);
    const search = where.getByRole("searchbox", { name: "Album or artist" });
    await search.fill("Mira Vale");
    await where.getByRole("checkbox", { name: /Glass Houses/ }).check();
    await search.fill("Low Tide");
    await where.getByRole("checkbox", { name: /Low Tide/ }).check();
    await search.fill("Pink Noise");
    await where.getByRole("checkbox", { name: /Pink Noise/ }).check();
    assert.ok(await button("Preview group", where).isDisabled());
    await where.getByRole("radio", { name: /Glass Houses/ }).check();
    await button("Preview group", where).click();
    await where.getByRole("dialog").waitFor();
  }
  const undo = async () => {
    await button("View change log").click();
    await button("Undo latest").click();
    await button("Confirm undo").click();
    await page.getByText("No active changes.", { exact: true }).waitFor();
  };
  try {
    await prepareGroup(page);
    const total = ["Glass Houses", "Low Tide", "Pink Noise"].reduce(
      (n, name) => n + album(initial, name).count,
      0,
    );
    assert.ok(
      (await dialog.innerText()).includes(
        total.toLocaleString("en-GB") + " track plays together",
      ),
    );
    await fits();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal((await admin("overview")).version, initial.version);
    const stale = await ctx.newPage();
    await prepareGroup(stale);
    await button("Preview group").click();
    await button("Confirm group").click();
    await button("View change log").waitFor();
    const grouped = await admin("overview");
    assert.equal(grouped.albums.length, initial.albums.length - 2);
    assert.equal(album(grouped, "Glass Houses").count, total);
    await button("Confirm group", stale).click();
    await stale
      .getByRole("alert")
      .filter({ hasText: "history changed" })
      .waitFor();
    await button("Reload history", stale).click();
    await stale.getByText("0 editions selected").waitFor();
    assert.equal((await admin("overview")).changes.length, 1);
    await stale.close();
    await undo();
    assert.deepEqual((await admin("overview")).albums, initial.albums);

    await button("Move plays").tap();
    const query = {
      profile: "Alex",
      search: "Mira Vale",
      from: year + "-01-01",
      to: year + "-12-31",
    };
    const before = await admin("plays", query);
    assert.ok(before.pages > 1);
    await page.getByLabel("Current listener").selectOption(query.profile);
    await page.getByLabel("From", { exact: true }).fill(query.to);
    await page.getByLabel("Through", { exact: true }).fill(query.from);
    assert.ok(await button("Find plays").isDisabled());
    await button("Swap dates").tap();
    await page
      .getByRole("searchbox", { name: "Song, artist or album" })
      .fill(query.search);
    await button("Find plays").tap();
    const rows = page.locator(".wa-play-list input");
    await rows.first().waitFor();
    await fits();
    await rows.first().check();
    await button("Clear selection").tap();
    await button("Choose a range").tap();
    await rows.last().check();
    await button("Next →").click();
    await page
      .locator(".wa-pages span")
      .filter({ hasText: /^2 \/ / })
      .waitFor();
    await rows.nth(1).check();
    await page.getByText("3 plays selected", { exact: true }).waitFor();
    await page
      .getByRole("combobox", { name: "Move to", exact: true })
      .selectOption("Sam");
    await button("Preview move").tap();
    await dialog.waitFor();
    assert.equal(await dialog.locator("li").count(), 3);
    await fits();
    await button("Cancel").tap();
    assert.equal((await admin("plays", query)).total, before.total);
    await button("Preview move").click();
    await button("Confirm move").click();
    await button("View change log").waitFor();
    assert.equal((await admin("plays", query)).total, before.total - 3);
    await page.setViewportSize({ width: 1440, height: 960 });
    await undo();
    assert.equal((await admin("plays", query)).total, before.total);
    await fits();
    await page.getByRole("link", { name: /Back to dashboard/ }).click();
    assert.equal(new URL(page.url()).searchParams.has("admin"), false);
    assert.deepEqual(errors, []);
    console.log(
      "Passed admin grouping, preview, stale conflict, cross-page play range, undo and responsive layouts.",
    );
  } finally {
    await ctx.close();
  }
}
