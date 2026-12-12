import test from "node:test";
import assert from "node:assert/strict";
import { prepare, query } from "../server/analytics.mjs";
import { musicAge } from "../server/core.mjs";
import { insights, InvalidSelection } from "../server/insights.mjs";
function fixture(extra = []) {
  const tuples = [
    ["2025-12-30", 1982, "Ann"],
    ["2026-01-03", 1980, "Ann"],
    ["2026-01-04", 1980, "Ann"],
    ["2026-01-05", 1990, "Ann"],
    ["2026-01-06", 2027, "Ann"],
    ["2026-03-04", 2002, "Ann"],
    ["2026-03-05", null, "Ann"],
    ["2026-03-06", 2016, "Ben"],
    ["2026-03-07", 2002, "Ben", "Pop"],
    ["2026-04-04", 2001, "Ann"],
    ...extra,
  ];
  return prepare({
    coverage: [],
    asOf: "2026-03-20",
    rows: tuples.map(([day, release, profile, genre = "Folk"], i) => ({
      id: "p" + i,
      at: day + "T16:00:00Z",
      trackId: "t" + i,
      track: "song " + i,
      album: "Album " + release,
      artist: "Artist " + i,
      albumId: "record-" + release,
      seconds: i % 2 === 0 ? 50 : 0,
      genre,
      release,
      profile,
    })),
  });
}
test("a single snapshot supports summary and insights, caps the date and calculates the play-weighted lower median", () => {
  const data = fixture();
  assert.equal(data.rows.length, 9);
  assert.equal(data.indexes.profile.get("Ann").length, 7);
  const f = { view: "age", profile: "Ann", year: "2026" };
  const { result, scope } = insights(data, f);
  const summary = query(data, f);
  assert.equal(scope.to, "2026-03-20");
  assert.equal(result.count, 4);
  assert.equal(result.excluded, 2);
  assert.equal(result.median, 1980);
  assert.equal(result.value, 62);
  assert.equal(summary.stories.age.value, result.value);
  assert.deepEqual(
    result.months.map((m) => m.value),
    [62, null, 40],
  );
  assert.equal(result.months[0].drivers[0].impact, -10);
  assert.equal(musicAge([], 2026).value, null);
  assert.equal(
    insights(data, { ...f, year: "all", to: "2025-12-31" }).result.value,
    59,
  );
  const proof = insights(data, {
    ...f,
    inspect: result.months[0].evidence,
  }).proof;
  assert.deepEqual(
    proof.rows.map((r) => r.id),
    ["p1", "p2", "p3"],
  );
  assert.equal(
    insights(data, { ...f, inspect: result.excludedEvidence }).proof.plays,
    2,
  );
});
test("filter explanations are additive, including history hidden by profile and year", () => {
  const data = fixture();
  const f = {
    view: "counts",
    year: "2026",
    profile: "Ann",
    month: "1",
    primaryGenre: "Folk",
  };
  const { result } = insights(data, f);
  assert.equal(result.visible, query(data, f).count);
  assert.equal(result.total, 9);
  assert.equal(result.profile, 7);
  assert.deepEqual(
    result.stages.map((s) => s.removed),
    [2, 1, 2, 0],
  );
  assert.equal(
    result.stages.reduce((n, s) => n + s.removed, result.visible),
    result.total,
  );
  for (const rows of [result.byYear, result.byProfile]) {
    assert.equal(
      rows.reduce((n, r) => n + r.excluded, 0),
      5,
    );
    for (const item of rows.filter((r) => r.excluded))
      assert.equal(
        insights(data, { ...f, inspect: item.evidence }).proof.plays,
        item.excluded,
      );
  }
  const first = insights(data, {
    ...f,
    inspect: result.stages[0].evidence,
  }).proof;
  assert.equal(
    first.rows.every((r) => r.profile === "Ben"),
    true,
  );
});
test("evidence handles are scoped, paginated and invalidate when history changes", () => {
  const data = fixture(
    Array.from({ length: 34 }, () => ["2026-01-09", 2001, "Ann"]),
  );
  const f = { view: "counts", year: "2026" };
  const inspect = insights(data, f).result.evidence;
  const detail = insights(data, { ...f, inspect, part: "2" }).proof;
  assert.equal(detail.pages, 2);
  assert.equal(detail.page, 2);
  assert.equal(detail.rows.length, 12);
  assert.equal(insights(fixture(), { ...f, inspect }).proof.expired, true);
  assert.equal(
    insights(data, { ...f, view: "age", inspect }).proof.expired,
    true,
  );
  assert.equal(
    insights(data, { ...f, from: "2026-01-01", inspect }).proof.expired,
    true,
  );
  assert.throws(() => insights(data, { view: "__proto__" }), InvalidSelection);
  assert.throws(
    () => insights(data, { view: "firsts", to: "2026-02-31" }),
    InvalidSelection,
  );
});
