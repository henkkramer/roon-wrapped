import test from "node:test";
import assert from "node:assert/strict";
import { prepare } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";
import { batch, pressing } from "./crates-fixture.mjs";

function library(rows) {
  return prepare({
    mode: "demo",
    rows,
    asOf: "2025-02-01",
    tracklists: new Map([["Glass", pressing("Glass", 5)]]),
  });
}
const run = (data, panel, more = {}) =>
  insights(data, {
    year: "all",
    view: "recordMore",
    "opt.panel": String(panel),
    ...more,
  });
const visit = (date, tracks, o) => batch("Glass", date, tracks, o);
const sessions = library([
  ...visit("2024-01-03", [1, 2]),
  ...visit("2024-01-05", [3, 4, 5]),
  ...visit("2024-01-06", [4, 1, 4, 1]),
  ...visit("2024-01-07", [4, 1]),
  ...visit("2024-01-08", [2], { profile: "Sam" }),
  ...visit("2024-01-08", [3]),
  ...visit("2025-01-07", [3, 4]),
]);
test("97 opening pins use actual visits, not the first visible play", () => {
  const a = run(sessions, 97).result.album;
  assert.deepEqual(
    a.starts.map((i) => i.count),
    [1, 1, 3, 2, 0],
  );
  const filtered = run(sessions, 97, { trackId: "Glass/2", profile: "Alex" });
  assert.equal(filtered.result.album.starts[1].count, 0);
  const proof = run(sessions, 97, { inspect: a.starts[3].evidence }).proof;
  assert.deepEqual(
    proof.rows.map((r) => r.track),
    ["Glass song 4", "Glass song 4"],
  );
  assert.equal(
    run(sessions, 97, { profile: "Sam", inspect: a.starts[3].evidence }).proof
      .expired,
    true,
  );
});
test("98 discovery history looks back only for the chosen profile through the end date", () => {
  const a = run(sessions, 98, { year: "2025", profile: "Alex" }).result.album;
  assert.equal(a.steps.at(-1).reached, 5);
  assert.equal(a.steps.at(-1).visit, 2);
  assert.deepEqual(a.steps.at(-1).tracks, ["Glass song 5"]);
  assert.equal(
    run(sessions, 98, {
      year: "2025",
      "opt.window": "selection",
    }).result.album.steps.at(-1).reached,
    2,
  );
  assert.equal(
    run(sessions, 98, { to: "2024-01-03" }).result.album.steps.at(-1).reached,
    2,
  );
  assert.equal(
    run(sessions, 98, { profile: "Sam" }).result.album.steps.length,
    1,
  );
});
test("99 directional pairs require two actual sessions and exclude filtered jumps", () => {
  const pairs = run(sessions, 99).result.album.pairs;
  assert.equal(pairs.length, 1);
  assert.deepEqual([pairs[0].from, pairs[0].to, pairs[0].count], [3, 0, 2]);
  assert.equal(
    run(sessions, 99, { inspect: pairs[0].evidence }).proof.plays,
    4,
  );
  assert.equal(
    run(sessions, 99, { trackId: "Glass/4" }).result.album.pairs.length,
    0,
  );
});
test("100 a return joins the immediate next visit in the same listener and room only", () => {
  const bridges = run(sessions, 100).result.album.bridges;
  assert.equal(bridges.length, 1);
  assert.equal(bridges[0].index, 2);
  assert.equal(
    run(sessions, 100, { from: "2024-01-04" }).result.album.bridges.length,
    0,
  );
  const rooms = library([
    ...visit("2024-01-01", [1], { zone: "Hall" }),
    ...visit("2024-01-02", [2], { zone: "Study" }),
  ]);
  assert.deepEqual(run(rooms, 100).result.album.bridges, []);
});
test("101 isolated, ordered and other appearances partition measured plays even under a track filter", () => {
  const a = run(sessions, 101, { trackId: "Glass/4" }).result.album;
  assert.equal(a.escapes[3].between.count, 1);
  assert.equal(a.escapes[3].alone.count, 0);
  assert.equal(a.escapes[3].other.count, 4);
  assert.equal(
    run(sessions, 101, { profile: "Sam" }).result.album.escapes[1].alone.count,
    1,
  );
});
test("unclear starts, missing duration and conflicting tracks cannot manufacture sequences", () => {
  const [one, two, three] = visit("2024-02-08", [1, 2, 3]);
  const d = library([
    one,
    { ...two, at: one.at },
    three,
    ...visit("2024-03-01", [2], { seconds: null }),
    ...visit("2024-03-02", [1], { unmatchedEdition: true }),
  ]);
  const a = run(d, 97).result.album;
  assert.equal(a.uncertain, 4);
  assert.equal(a.excluded, 1);
  assert.ok(a.starts.every((s) => s.count === 0));
  assert.equal(run(d, 101, { "opt.query": "absent" }).result.album, null);
  d.tracklists.get("Glass").verified = null;
  assert.equal(run(d, 98).result.total, 0);
});
