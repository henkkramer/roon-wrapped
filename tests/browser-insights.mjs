import assert from "node:assert/strict";
export async function testInsights(browser, local, year) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 820 },
    hasTouch: true,
  });
  const errors = [];
  p.on("pageerror", (error) => errors.push(String(error)));
  const ready = (selector) =>
    p
      .locator("main[aria-busy=false] " + selector)
      .first()
      .waitFor();
  const fits = async () =>
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + p.url(),
    );
  const button = (name) => p.getByRole("button", { name, exact: true });
  const close = async () => {
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "detached" });
  };
  const checkProof = async (trigger) => {
    await trigger.click();
    await ready("dialog li");
    await fits();
    await close();
  };
  try {
    await p.goto(local + "/?year=" + year);
    await button("How it works").tap();
    await ready(".age-bars button");
    assert.equal(await p.locator(".age-bars button").count(), 12);
    await p.locator(".age-bars button").first().tap();
    await checkProof(p.locator(".f-cards button").first());
    await p.locator(".f-age button").first().click();
    await ready("dialog li");
    assert.equal(await p.locator("dialog li").count(), 30);
    await button("Next").click();
    await ready('dialog ol[start="31"]');
    await p.reload();
    await ready('dialog ol[start="31"]');
    await p.goBack();
    await p.locator("dialog").waitFor({ state: "detached" });
    await button("First songs & milestones").tap();
    await ready(".f-sessions details");
    await p.locator(".f-sessions summary").first().tap();
    await checkProof(p.locator(".f-sequence button").nth(1));
    assert.equal(await p.locator(".f-sessions details[open]").count(), 1);
    await p.getByLabel("Min. minutes").fill("10");
    await button("Apply").click();
    await ready(".f-sessions details");
    assert.equal(new URL(p.url()).searchParams.get("opt.sessionMinutes"), "10");
    await p.getByLabel("Listener profile").selectOption("Taylor");
    await ready(".f-sessions details");
    await checkProof(p.locator(".f-cards button:enabled").first());
    await button("Hours").click();
    await checkProof(
      p.locator(".f-cards").last().locator("button:enabled").first(),
    );
    await p.setViewportSize({ width: 320, height: 730 });
    await fits();
    await button("Overview").click();
    await p.locator(".explain-plays").click();
    await ready(".f-step");
    await checkProof(p.locator(".f-step:enabled").first());
    await fits();
    await button("Wrapped").click();
    await button("Stories & quiz").click();
    await ready(".st-player");
    // Exercise the gesture handler using a one-finger left swipe.
    await p.locator(".st-player").evaluate((player) => {
      const finger = (x) =>
        new Touch({ identifier: 1, target: player, clientX: x, clientY: 120 });
      player.dispatchEvent(
        new TouchEvent("touchstart", { bubbles: true, touches: [finger(220)] }),
      );
      player.dispatchEvent(
        new TouchEvent("touchend", {
          bubbles: true,
          changedTouches: [finger(62)],
        }),
      );
    });
    await p
      .locator('.st-steps button:nth-child(2)[aria-current="step"]')
      .waitFor();
    await p.locator(".st-player").press("Home");
    await p.locator(".st-player").press("ArrowRight");
    await p
      .locator(".st-steps button")
      .nth(1)
      .and(p.locator('[aria-current="step"]'))
      .waitFor();
    await p.locator(".st-player").press("End");
    const deckSize = await p.locator(".st-steps button").count();
    assert.ok(deckSize >= 2 && deckSize <= 10);
    assert.equal(
      await p.locator(".st-steps button").last().getAttribute("aria-current"),
      "step",
    );
    await fits();
    await p.locator(".st-quiz .st-links .st-pill").first().click();
    await checkProof(p.locator(".st-answer .st-proof"));
    await p.locator(".st-answer").waitFor();
    for (let i = 1; i < 5; i++) {
      await p.locator(".st-answer .st-pill").click();
      await p.locator(".st-quiz .st-links .st-pill").first().click();
    }
    await button("Play again ↻").click();
    await p.locator(".st-score span").filter({ hasText: "Round 1" }).waitFor();
    await checkProof(p.locator("#st-moments .st-proof").first());
    await p.locator(".st-chooser summary").click();
    await p.getByLabel("Search household songs").fill("Blue Hour");
    await button("Search").click();
    await ready(".st-choice");
    assert.equal(await p.locator(".st-choice").count(), 1);
    await p.locator(".st-choice").first().click();
    await ready(".st-history");
    await checkProof(p.locator(".st-history button").first());
    await button("Remove top five").click();
    await checkProof(
      p.locator("#st-compare .st-panel").nth(1).locator(".st-proof").first(),
    );
    await button("Restore top five").click();
    await p.locator(".st-people button").first().click();
    await ready(".st-people button");
    assert.ok(new URL(p.url()).searchParams.has("opt.people"));
    await fits();
    assert.deepEqual(errors, []);
    console.log(
      "Passed music age, proof pagination, Back, session thresholds, firsts, milestones, counts, recap, quiz, song lookup and top-five comparison on phone sizes.",
    );
  } finally {
    await p.close();
  }
}
