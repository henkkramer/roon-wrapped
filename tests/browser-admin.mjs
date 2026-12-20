import assert from "node:assert/strict";

export async function testAdmin(browser, local, year) {
  // The checks below deliberately group unrelated fictional editions. Keep
  // every mutation confined to the disposable browser demo.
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
      await page.evaluate(() => {
        const dialog = document.querySelector("dialog[open]");
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          (!dialog || dialog.scrollWidth <= dialog.clientWidth)
        );
      }),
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
  const toggle = async (label) => {
    const redo = label === "Redo";
    await button(label).click();
    await button(redo ? "Confirm redo" : "Confirm undo").click();
    await page
      .getByText(redo ? "Change restored." : "Change undone.", { exact: true })
      .waitFor();
    await page.getByRole("heading", { name: "Change log" }).waitFor();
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

    await button("Manage groups").tap();
    const editor = page.locator(".wa-group-editor");
    await editor.getByRole("radio", { name: /Low Tide/ }).check();
    await editor.getByRole("button", { name: /Separate Pink Noise/ }).tap();
    await button("Preview update").tap();
    await dialog.getByText("What changes").waitFor();
    await fits();
    await button("Confirm update").tap();
    await button("View change log").waitFor();
    const updated = await admin("overview");
    assert.equal(updated.groups[0].target, album(initial, "Low Tide").id);
    assert.equal(updated.groups[0].members.length, 2);
    assert.equal(
      album(updated, "Pink Noise").count,
      album(initial, "Pink Noise").count,
    );
    await button("Dissolve group").click();
    await dialog.getByText("Show separately").first().waitFor();
    await button("Cancel", dialog).tap();
    await button("Change log").tap();
    assert.equal(await button("Undo").isDisabled(), true);
    await page.getByText(/This would conflict/).waitFor();
    await fits();
    await toggle("Undo latest");
    assert.equal(
      (await admin("overview")).groups[0].target,
      album(initial, "Glass Houses").id,
    );
    await toggle("Redo");
    assert.deepEqual((await admin("overview")).groups, updated.groups);
    await toggle("Undo latest");
    await toggle("Undo latest");
    await page.getByText("No active changes.", { exact: true }).waitFor();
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
    // Cross-page ranges fetch the preceding page before checking either
    // endpoint. Wait for the selection to finish before asserting its state.
    await rows.nth(1).click();
    await page.getByText("3 plays selected", { exact: true }).waitFor();
    assert.ok(await rows.nth(1).isChecked());
    await page
      .getByRole("combobox", { name: "Move to", exact: true })
      .selectOption("Sam");
    await button("Preview move").tap();
    await dialog.waitFor();
    assert.equal(await dialog.locator("li").count(), 3);
    await dialog.getByText("Listener", { exact: true }).waitFor();
    await fits();
    await button("Cancel").tap();
    assert.equal((await admin("plays", query)).total, before.total);
    await button("Preview move").click();
    await button("Confirm move").click();
    await button("View change log").waitFor();
    assert.equal((await admin("plays", query)).total, before.total - 3);
    await page.setViewportSize({ width: 1440, height: 960 });
    // Restore and remove the older group without losing the later profile move.
    await button("View change log").click();
    await page.getByLabel("Change type").selectOption("albums");
    await page.getByLabel("Search changes").fill("Mira Vale");
    await page
      .getByRole("combobox", { name: "Status", exact: true })
      .selectOption("undone");
    await toggle("Redo");
    await page.getByText("No changes match these filters.").waitFor();
    await button("Clear filters").click();
    await toggle("Undo");
    assert.equal((await admin("plays", query)).total, before.total - 3);
    await toggle("Undo latest");
    await page.getByText("No active changes.", { exact: true }).waitFor();
    assert.equal((await admin("plays", query)).total, before.total);
    await fits();
    await page.setViewportSize({ width: 375, height: 812 });
    await testSuggestions(page, url, grouped, button, dialog, fits);
    await page.getByRole("link", { name: /Back to dashboard/ }).click();
    assert.equal(new URL(page.url()).searchParams.has("admin"), false);
    assert.deepEqual(errors, []);
    console.log(
      "Passed admin grouping, main edition changes, song decisions, stale conflict, cross-page play range, selective undo/redo and responsive layouts.",
    );
  } finally {
    await ctx.close();
  }
}

// Keep ambiguous matches deterministic even when the demo has no duplicated
// titles. The real demo grouping, journal and listener operations run above.
async function testSuggestions(page, url, grouped, button, dialog, fits) {
  const candidate = (number) => ({
    trackId: "track-" + number,
    artist: "Mira Vale",
    track: "Blue Hour",
    number,
    disc: 1,
    reason: "Similar title",
  });
  const suggestions = ["Blue Hours", "Blue Hour (demo)", "Blue Hour!"].map(
    (track, i) => ({
      source: "song-" + i,
      target: grouped.groups[0].target,
      artist: "Mira Vale",
      sourceAlbum: "Glass Houses (Deluxe)",
      album: "Glass Houses",
      track,
      count: 2,
      candidates: i ? [candidate(1)] : [candidate(1), candidate(2)],
    }),
  );
  const sent = [];
  const route = async (r) => {
    const body = r.request().postDataJSON();
    if (body.action === "overview")
      return r.fulfill({
        json: {
          ...grouped,
          suggestions: sent.at(-1)?.action === "apply" ? [] : suggestions,
        },
      });
    sent.push(body);
    await r.fulfill({
      json:
        body.action === "preview"
          ? { label: "Review song matches", count: 6 }
          : { ok: true },
    });
  };
  await page.route("**/api/admin", route);
  await page.goto(url + "&panel=groups");
  await button("Review 3 suggestions →").tap();
  assert.equal(
    await page
      .getByRole("combobox", { name: "Album", exact: true })
      .inputValue(),
    grouped.groups[0].target,
  );
  const cards = page.locator(".wa-suggestion");
  await button("Keep separate", cards.nth(1)).tap();
  await button("Match remaining on page").tap();
  assert.ok(await button("Match", cards.first()).isDisabled());
  await page.getByLabel("Choose a match").selectOption("track-2");
  await button("Match", cards.first()).tap();
  await fits();
  await button("Preview decisions").tap();
  await dialog.getByText(/track 2/).waitFor();
  await fits();
  await button("Cancel", dialog).tap();
  assert.deepEqual(
    sent.map((b) => b.action),
    ["preview"],
  );
  assert.equal(sent[0].change.kind, "matches");
  assert.deepEqual(
    Object.fromEntries(
      sent[0].change.decisions.map((d) => [d.source, d.trackId]),
    ),
    { "song-0": "track-2", "song-1": null, "song-2": "track-1" },
  );
  await button("Preview decisions").tap();
  await button("Save decisions").tap();
  await page.getByText("Song decisions saved.", { exact: true }).waitFor();
  await page.getByText("No suggestions match these filters.").waitFor();
  assert.equal(sent.at(-1).action, "apply");
  assert.deepEqual(sent.at(-1).change, sent[0].change);
  await page.unroute("**/api/admin", route);
}
