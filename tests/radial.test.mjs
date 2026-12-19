import assert from "node:assert/strict";
import test from "node:test";
import { nextUnit, point, sectorStart } from "../src/radial.ts";

test("the 24-hour wheel centers noon at the top and midnight at the bottom", () => {
  const step = 360 / 24;
  for (const [hour, x, y] of [
    [12, 0, -1],
    [18, 1, 0],
    [0, 0, 1],
    [6, -1, 0],
  ]) {
    const start = sectorStart(hour, step, nextUnit.day);
    const [cx, cy] = point(start + step / 2, 1);
    assert.ok(Math.abs(cx - x) < 1e-10 && Math.abs(cy - y) < 1e-10);
  }
});

test("every hour keeps its own clockwise sector across noon and midnight", () => {
  const step = 360 / 24;
  for (let hour = 0; hour < 24; hour++) {
    const start = sectorStart(hour, step, "hour");
    const next = sectorStart((hour + 1) % 24, step, "hour");
    assert.equal((next - start + 360) % 360, step);
    assert.equal(((start + step / 2) / step + 12) % 24, hour);
  }
});

test("calendar wheels keep their original boundaries even with 24 buckets", () => {
  for (const [unit, count] of [
    [nextUnit.all, 24],
    [nextUnit.year, 12],
    [nextUnit.month, 5],
    [nextUnit.week, 7],
  ]) {
    const step = 360 / count;
    for (let i = 0; i < count; i++)
      assert.equal(sectorStart(i, step, unit), i * step);
  }
});
