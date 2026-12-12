import test from "node:test";
import assert from "node:assert/strict";
import { insights } from "../server/insights.mjs";
import { prepare, query } from "../server/analytics.mjs";
import { demoData } from "../server/demo.mjs";

test("poster and gallery share the profile, time, top five, genres and age of the overview", () => {
  const data = prepare(demoData(new Date("2026-03-23T12:00Z")));
  for (const scope of [
    { year: "2025" },
    { year: "all", profile: "Alex" },
    { profile: "Taylor", month: "1", year: "2026", genre: "Indie" },
    { year: "2026", profile: "Missing" },
  ]) {
    const f = { ...scope, tab: "Wrapped", view: "studio" };
    const report = query(data, f);
    const { result: r } = insights(data, f);
    assert.equal(r.plays, report.count);
    assert.equal(r.seconds, report.seconds);
    assert.equal(r.age.value, report.stories.age?.value ?? null);
    assert.deepEqual(
      r.tracks.map((t) => t.value),
      report.ranked.trackId.slice(0, 5).map((t) => t.value),
    );
    assert.equal(
      r.atlas.buckets.reduce(
        (n, b) => n + b.genres.reduce((a, g) => a + g.seconds, 0),
        0,
      ),
      r.seconds,
    );
    if (r.peak)
      assert.equal(
        insights(data, { ...f, inspect: r.peak.evidence }).proof.seconds,
        r.peak.seconds,
      );
    if (r.albums.length)
      assert.equal(
        insights(data, { ...f, inspect: r.albums[0].evidence }).proof.plays,
        r.albums[0].count,
      );
  }
});
