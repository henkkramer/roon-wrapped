import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
export async function testStudio(browser, local, year) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const ready = (selector) =>
    page
      .locator("main[aria-busy=false] " + selector)
      .first()
      .waitFor();
  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + page.url(),
    );
  const button = (name) => page.getByRole("button", { name, exact: true });
  const checkBackdrop = async () => {
    // A fullscreen page can obscure a top-layer dialog even if its controls
    // remain keyboard accessible. Check the actual rendered corner.
    const png = await page.screenshot({
      clip: { x: 1, y: 1, width: 3, height: 3 },
    });
    const color = await page.evaluate(
      async (bytes) => {
        const bitmap = await createImageBitmap(
          new Blob([new Uint8Array(bytes)], { type: "image/png" }),
        );
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        return [...ctx.getImageData(1, 1, 1, 1).data];
      },
      [...png],
    );
    assert.deepEqual(color, [41, 41, 57, 255]);
  };
  await page.addInitScript(() => {
    window.draws = [];
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (
      text,
      x,
      y,
      ...args
    ) {
      if (this.canvas.width === 3200) {
        const bounds = this.measureText(text),
          t = this.getTransform();
        const points = [
          [
            x - bounds.actualBoundingBoxLeft,
            y - bounds.actualBoundingBoxAscent,
          ],
          [
            x + bounds.actualBoundingBoxRight,
            y + bounds.actualBoundingBoxDescent,
          ],
        ].map(([x, y]) => t.transformPoint({ x, y }));
        window.draws.push({
          text,
          genre: x === 529,
          y,
          inBounds: points.every(
            (p) => p.x >= 0 && p.x <= 3200 && p.y >= 0 && p.y <= 4000,
          ),
        });
      }
      return fill.call(this, text, x, y, ...args);
    };
  });
  try {
    // Give the fixture a full eleven-entry key including Unknown and Other.
    await page.route("**/api/insights?*", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      if (json.plugin === "studio" && !json.proof) {
        const atlas = json.result.atlas;
        const added = Array.from({ length: 11 }, (_, i) => ({
          name: i === 10 ? "Unknown" : "Extra " + i,
          seconds: 1,
          plays: 1,
        }));
        atlas.buckets[0].genres.push(...added);
        atlas.genres.push(...added);
      }
      await route.fulfill({ response, json });
    });
    await page.goto(
      local + "/?tab=Wrapped&view=studio&profile=Taylor&year=" + year,
    );
    await ready(".studio-poster canvas");
    await fits();
    await page.setViewportSize({ width: 320, height: 712 });
    await fits();
    const save = async (dense = true) => {
      await page.evaluate(() => {
        window.draws = [];
      });
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: /Save poster/ }).tap();
      const file = await download;
      const bytes = await readFile(await file.path());
      assert.equal(bytes.subarray(1, 4).toString(), "PNG");
      assert.equal(bytes.readUInt32BE(16), 3200);
      assert.equal(bytes.readUInt32BE(20), 4000);
      assert.ok(!file.suggestedFilename().includes("Taylor"));
      const labels = await page.evaluate(() => window.draws);
      if (dense) assert.ok(labels.length > 25);
      const rows = labels.filter((l) => l.genre);
      if (dense) assert.equal(rows.length, 11);
      assert.ok(rows.at(-1).y <= 946, "Legend must leave room for the footer");
      assert.equal(labels.filter((x) => !x.inBounds).length, 0);
      return labels.map((x) => x.text);
    };
    const hidden = await save();
    assert.ok(!hidden.some((s) => s.includes("Taylor")));
    assert.ok(hidden.includes("05"));
    await page.getByRole("checkbox", { name: /profile name/ }).check();
    assert.ok((await save()).includes("Taylor"));
    await button("Start gallery").tap();
    await ready(".studio-gallery[open] canvas");
    await button("Play").waitFor();
    await checkBackdrop();
    await button("Next →").tap();
    await ready(".gallery-art");
    await fits();
    await page.keyboard.press("ArrowLeft");
    await ready(".gallery-stage canvas");
    await page.keyboard.press(" ");
    await button("Pause").waitFor();
    await page.keyboard.press("ArrowRight");
    await button("See plays ↗").tap();
    await ready(".proof li");
    await page.keyboard.press("Escape");
    await page.locator(".proof").waitFor({ state: "detached" });
    await button("Play").waitFor();
    await button("Exit ×").tap();
    await page.locator(".studio-gallery").waitFor({ state: "detached" });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await button("Start gallery").click();
    await button("Pause").waitFor();
    await page.locator(".gallery-art").waitFor({ timeout: 15000 });
    await checkBackdrop();
    await button("Pause").click();
    await fits();
    await page.keyboard.press("Escape");
    await page
      .locator(".studio-gallery")
      .waitFor({ state: "detached", timeout: 5000 });
    const studio = await (
      await fetch(
        local + "/api/insights?view=studio&profile=Taylor&year=" + year,
      )
    ).json();
    const artist = studio.result.artists[0].label;
    await page.goto(
      local +
        "/?tab=Wrapped&view=studio&profile=Taylor&year=" +
        year +
        "&artist=" +
        encodeURIComponent(artist),
    );
    await ready(".studio-poster canvas");
    const filters = page.getByRole("checkbox", { name: /filter names/ });
    assert.equal(await filters.isChecked(), false);
    assert.ok((await save(false)).includes("Filtered selection"));
    await filters.check();
    const named = await save(false);
    assert.ok(named.includes("Filtered selection · Artist · " + artist));
    assert.ok(!named.some((text) => text.includes("Taylor")));
    assert.match(
      await page.locator(".studio-poster canvas").getAttribute("aria-label"),
      /Filtered selection · Artist/,
    );
    assert.deepEqual(errors, []);
    console.log(
      "Passed local 3200 × 4000 PNG, label bounds, profile privacy, gallery rotation, reduced motion, fallback art, touch, TV, evidence and keyboard exit.",
    );
  } finally {
    await page.close();
  }
}
