import assert from "node:assert/strict";

export async function testFamily(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  const faults = [];
  page.on("pageerror", (e) => faults.push(e.message));
  const ready = (selector) =>
    page
      .locator("main[aria-busy=false] " + selector)
      .first()
      .waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Family night overflow at " + page.url(),
    );
  const get = async (path) => {
    const response = await fetch(local + path, { redirect: "error" });
    assert.equal(response.status, 200);
    return response.json();
  };
  const path = "?view=family&year=" + year;
  const panel = async (id, title) => {
    await button(title).tap();
    await ready('.fn[data-panel="' + id + '"]');
    await fits();
    const result = await get("/api/insights" + path + "&opt.panel=" + id);
    assert.equal(result.mode, "demo");
    return result.result;
  };
  async function proof(target, match) {
    await target.tap();
    await ready("dialog li");
    assert.match(await page.locator("dialog h2").innerText(), match);
    await fits();
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    await ready(".fn-menu");
  }
  try {
    const first = await get("/api/insights" + path);
    assert.equal(first.mode, "demo");
    await page.goto(local + "/?year=" + year);
    await button("Family night").tap();
    await ready(".fn-truths");
    await fits();
    await page.getByRole("combobox", { name: "Players" }).selectOption("2");
    const answers = page.locator(".fn-option");
    assert.equal(await answers.count(), 3);
    const winner = first.result.rounds[0].answer;
    await answers.nth(winner).tap();
    await button("I’m ready").tap();
    await answers.nth((winner + 1) % 3).tap();
    assert.match(await page.locator(".fn-right").innerText(), /The lie/);
    assert.match(
      await page.locator(".fn-scores").innerText(),
      /Player 1\s*1 point/,
    );
    await proof(page.locator(".fn-right .fn-link"), /.+/);
    await button("New deal").tap();
    await ready(".fn-option");
    await page.getByRole("combobox", { name: "Players" }).selectOption("1");

    const sleeve = await panel("sleeve", "Name that sleeve");
    await page.getByRole("combobox", { name: "Players" }).selectOption("2");
    await page.setViewportSize({ width: 1720, height: 950 });
    await button("Full screen").tap();
    await button("Exit full screen").waitFor();
    await page.locator(".fn-tiles img").evaluate((img) => img.decode());
    assert.equal(await page.locator(".fn-tiles button").count(), 15);
    await page.locator(".fn-tiles button").first().tap();
    await button("Reveal a tile").tap();
    assert.equal(await page.locator(".fn-tiles button").count(), 13);
    await answers.nth(sleeve.rounds[0].answer).tap();
    await page.getByText("One tile open · 16 points available").waitFor();
    await button("I’m ready").tap();
    assert.equal(await page.locator(".fn-tiles button").count(), 15);
    await answers.nth(sleeve.rounds[0].answer).tap();
    assert.match(
      await page.locator(".fn-scores").innerText(),
      /14 points[\s\S]*16 points/,
    );
    await button("Exit full screen").tap();
    await button("Full screen").waitFor();
    await page.setViewportSize({ width: 375, height: 812 });
    await proof(button("See plays ↗"), /.+/);

    const mystery = await panel("mystery", "The mystery day");
    await page.getByRole("combobox", { name: "Players" }).selectOption("1");
    assert.equal(await page.locator(".fn-clues li").count(), 5);
    await button("Show weekday hint").tap();
    await page.getByText(/^It was a \w+day\.$/).waitFor();
    await answers.nth(mystery.rounds[0].answer).tap();
    await proof(button("Full soundtrack ↗"), /^Soundtrack/);
    await button("Add a memory for this day").tap();
    await ready(".fn-scrapbook");
    assert.equal(
      new URL(page.url()).searchParams.get("opt.scrapDay"),
      mystery.rounds[0].choices[mystery.rounds[0].answer].label,
    );

    const higher = await panel("higher", "Higher or lower?");
    for (const [i, q] of higher.rounds.entries()) {
      await answers.nth(q.answer).tap();
      assert.match(
        await page.locator(".fn-scores").innerText(),
        new RegExp("Streak " + (i + 1)),
      );
      await button(
        i === higher.rounds.length - 1 ? "Final score" : "Next round",
      ).tap();
    }
    await button("Play again").tap();
    await ready(".fn-option");
    assert.match(await page.locator(".fn-scores").innerText(), /Streak 0/);
    await panel("trophies", "Record book");
    assert.equal(await page.locator(".fn-trophies article").count(), 4);
    await page.locator(".fn-trophies summary").first().tap();
    await proof(
      page.locator(".fn-trophies li button").first(),
      /Time traveller/,
    );

    await panel("scrapbook", "Scrapbook");
    await button("Add a memory").tap();
    const song = await page
      .locator('optgroup[label="Songs"] option')
      .first()
      .getAttribute("value");
    assert.ok(song);
    await page.getByLabel("Attach to").selectOption(song);
    const title = "A rainy camping trip";
    await page.getByLabel("Memory title").fill(title);
    await page
      .getByLabel("What happened?")
      .fill("Our song came on as we packed the tent.");
    await button("Save memory").tap();
    await page.locator(".fn-note").filter({ hasText: title }).first().waitFor();
    await page.reload();
    await ready("article.fn-note");
    await page.getByLabel("Find a memory").fill("tent");
    assert.equal(await page.locator(".fn-note h3").innerText(), title);
    await button("Revisit day").tap();
    await proof(page.locator(".fn-note .fn-link").first(), /.+/);
    await button("Edit").tap();
    await page.getByLabel("Memory title").fill("Camping in August");
    await button("Save memory").tap();
    await page
      .getByText("Camping in August", { exact: true })
      .first()
      .waitFor();
    // Two devices edit one memory. The second conflicting update arrives
    // while the first device is still deciding which copy to keep.
    const other = await browser.newPage();
    const note = (p, name) =>
      p.locator("article.fn-note").filter({ hasText: name }).last();
    try {
      await other.goto(page.url());
      const anotherEdit = async (oldName, newName) => {
        await note(other, oldName)
          .getByRole("button", { name: "Edit" })
          .click();
        await other.getByLabel("Memory title").fill(newName);
        await other.getByRole("button", { name: "Save memory" }).click();
        await note(other, newName).waitFor();
      };
      await note(page, "Camping in August")
        .getByRole("button", { name: "Edit" })
        .tap();
      await page.getByLabel("Memory title").fill("My camping story");
      await anotherEdit("Camping in August", "Their camping story");
      await button("Save memory").tap();
      const review = page.locator(".fn-conflict");
      await review.getByText("Their camping story").waitFor();
      const reload = page.waitForResponse(
        (r) =>
          r.request().method() === "GET" && r.url().includes("kind=scrapbook"),
      );
      await button("Reload memories").tap();
      await reload;
      assert.equal(
        await page.getByLabel("Memory title").inputValue(),
        "My camping story",
      );
      assert.equal(await button("Save memory").count(), 0);
      await anotherEdit("Their camping story", "A later edit");
      await button("Replace with mine").tap();
      await review.getByText("A later edit").waitFor();
      await fits();
      assert.equal(
        await page.getByLabel("Memory title").inputValue(),
        "My camping story",
      );
      await button("Save both").tap();
      await review.waitFor({ state: "detached" });
      await page.reload();
      for (const saved of ["My camping story", "A later edit"]) {
        const item = note(page, saved);
        await item.waitFor();
        await item.getByRole("button", { name: "Delete", exact: true }).tap();
        await item.getByRole("button", { name: "Delete memory" }).tap();
        await item.waitFor({ state: "detached" });
      }
    } finally {
      await other.close();
    }

    const { chart } = await panel("chart", "Family Top 40");
    const ballot = "/api/household?kind=ballot&scope=" + year;
    const voters = chart.profiles.slice(0, 2);
    for (const name of chart.profiles.slice(2))
      await page.getByLabel(name, { exact: true }).uncheck();
    for (const voter of voters) {
      await button(voter).tap();
      for (let i = 0; i < 10; i++)
        await page.locator(".fn-candidates button").first().tap();
      await button("Move song 2 up").tap();
      await fits();
      await button("Review vote").tap();
      await button("Seal vote").tap();
      if (voter === voters[0]) {
        await button(voter + " · Voted").waitFor();
        const { value } = await get(ballot);
        assert.equal(value.results, null);
        assert.deepEqual(value.voted, [voter]);
        assert.ok(!JSON.stringify(value).includes(chart.songs[1].trackId));
        await page.reload();
      }
    }
    await ready(".fn-countdown");
    assert.equal(await page.locator(".fn-countdown strong").innerText(), "#10");
    await button("Reveal #9").tap();
    await button("Reveal full chart").tap();
    assert.equal(
      await page.locator(".fn-countdown h2").innerText(),
      chart.songs[1].label,
    );
    for (const voter of voters)
      assert.ok(
        (await page.locator(".fn-countdown").innerText()).includes(voter),
      );
    await proof(page.locator(".fn-list button").first(), /.+/);
    await button("Restart countdown").tap();
    assert.equal(await page.locator(".fn-countdown strong").innerText(), "#10");
    assert.deepEqual(faults, []);
    console.log(
      "Passed Family night games, TV cover reveal, trophies, scrapbook edits and private Top 40 countdown.",
    );
  } finally {
    await page.close();
  }
}
