import assert from "node:assert/strict";

// Family night normally finishes this ballot first. Seed a fresh disposable
// demo if this journey is run on its own. Never vote on a live installation.
async function demoBallot(local, year) {
  assert.equal(new URL(local).hostname, "127.0.0.1");
  const get = async (path) => {
    const r = await fetch(local + path, { redirect: "error" });
    assert.equal(r.status, 200);
    return r.json();
  };
  const report = await get(
    "/api/insights?view=family&opt.panel=chart&year=" + year,
  );
  assert.equal(report.mode, "demo");
  const url = "/api/household?kind=ballot&scope=" + year;
  const { value } = await get(url);
  if (value.results) return;
  const { profiles, songs } = report.result.chart;
  const participants = value.participants.length
    ? value.participants
    : profiles.slice(0, 2);
  for (const profile of participants.filter((p) => !value.voted.includes(p))) {
    const response = await fetch(local + url, {
      method: "POST",
      redirect: "error",
      headers: { "X-Wrapped": "household", "Content-Type": "application/json" },
      body: JSON.stringify({
        value: {
          participants,
          profile,
          tracks: songs
            .slice(0, 10)
            .map((s) => s.trackId)
            .reverse(),
        },
      }),
    });
    assert.equal(response.status, 200);
  }
  assert.ok((await get(url)).value.results.length);
}

export async function testWrappedMore(page, local, year) {
  await demoBallot(local, year);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const ready = async (id) =>
    page
      .locator('main[aria-busy=false] .more[data-topic="' + id + '"] .wm')
      .waitFor();
  const fits = async (id) =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Wrapped overflow on " + id,
    );
  const open = async (name, id) => {
    await button(name).click();
    await ready(id);
    await fits(id);
  };
  const inspect = async (locator) => {
    await locator.first().click();
    await page.locator("dialog.proof li").first().waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog.proof").waitFor({ state: "detached" });
    await page.locator("main[aria-busy=false] .wm").waitFor();
  };
  const proof = page.locator(".wm .more-proof");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(local + "/?tab=Wrapped&view=wrappedMore&year=" + year);
  await ready(82);
  await fits(82);
  await inspect(proof);
  await open("Close races", 83);
  if (await button("Restart").count()) {
    await button("Restart").click();
    await button("Next play").click();
    assert.equal(await page.locator(".wm input[type=range]").inputValue(), "1");
  }
  await open("Greatest hits", 84);
  await button("Disc two").click();
  await page
    .locator(".wm-lead")
    .getByText(/Runners-up/)
    .waitFor();
  await open("One day", 85);
  assert.ok((await page.locator(".wm-timeline li").count()) >= 5);
  await open("Staying power", 86);
  const dot = page.locator(".wm-dots button").first();
  await dot.click();
  assert.equal(await dot.getAttribute("aria-pressed"), "true");
  await open("Family connections", 87);
  await page.locator(".wm-lead h3").getByText("Pocket Radio").waitFor();
  await inspect(proof);
  await open("Different favorites", 88);
  await inspect(proof);
  await open("Coincidences", 89);
  const day = page.locator(".wm-month button").first();
  await day.click();
  assert.equal(await day.getAttribute("aria-pressed"), "true");
  await inspect(proof);
  await open("Changing hands", 90);
  await inspect(proof);
  await open("Votes vs. plays", 91);
  await button("By plays").click();
  await inspect(page.locator(".wm-votes .more-proof"));
  await open("Quiz night", 92);
  const choices = page.locator(".wm-options button");
  for (const [id, title] of [
    [92, "Missing track"],
    [93, "Guess the split"],
    [94, "Guess the year"],
    [95, "Closest guess"],
    [96, "Odd one out"],
  ]) {
    if (id !== 92) await open(title, id);
    if (id === 95) {
      await button("Add player").click();
      const inputs = page.locator(".wm input[type=number]");
      assert.equal(await inputs.count(), 3);
      for (const input of await inputs.all()) await input.fill("4");
      await button("Reveal answer").click();
      assert.equal(
        await page.locator(".wm form").getByText("+1 point").count(),
        3,
      );
    } else {
      assert.ok((await choices.count()) >= 3);
      await choices.first().press("Enter");
      await page.locator(".wm-options button[data-reveal=right]").waitFor();
    }
    await page.locator(".wm [role=status]").waitFor();
    await fits(id);
    if (id !== 92 || (await proof.count())) await inspect(proof);
    if (await button("Next question").count()) {
      await button("Next question").click();
      await page
        .locator(".wm")
        .getByText(/Round 2 of/)
        .waitFor();
    } else {
      await button("Final score").click();
      await page.locator(".wm .eyebrow").getByText("Final score").waitFor();
    }
    if (id === 96) {
      await button("New deal").click();
      await ready(id);
      await page
        .locator(".wm")
        .getByText(/Round 1 of/)
        .waitFor();
    }
  }
  console.log(
    "Passed chart surprises, family connections, revealed vote rankings and five new games.",
  );
}
