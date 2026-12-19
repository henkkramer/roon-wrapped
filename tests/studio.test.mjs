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

test("poster filters are named without leaking the listener or internal IDs and clock time crosses midnight", () => {
  const data = prepare({
    asOf: "2026-04-04",
    rows: [
      {
        at: "2026-04-01T21:59:00Z",
        id: "a",
        artist: "Mira",
        trackId: "internal-id",
        track: "Sea",
        albumId: "private-id",
        album: "Waves",
        profile: "Listener",
        seconds: 720,
        genre: "Jazz",
      },
      {
        at: "2026-04-02T10:00:00Z",
        id: "b",
        artist: "Unknown artist",
        trackId: "b",
        track: "Another",
        album: "Other",
        profile: "Listener",
        seconds: 1200,
        genre: "Jazz",
      },
    ],
  });
  const report = (fields = {}) =>
    insights(data, {
      view: "studio",
      year: "2026",
      profile: "Listener",
      ...fields,
    }).result;
  const r = report({
    artist: "Mira",
    album: "private-id",
    trackId: "internal-id",
  });
  assert.equal(r.plays, 1);
  assert.deepEqual(r.filterLabels.sort(), [
    "Album · Waves",
    "Artist · Mira",
    "Track · Sea",
  ]);
  assert.deepEqual(r.clock[23].genres[0], {
    name: "Jazz",
    seconds: 60,
    plays: 1,
  });
  assert.deepEqual(r.clock[0].genres[0], {
    name: "Jazz",
    seconds: 660,
    plays: 0,
  });
  assert.equal(report({ from: "2026-04-02", artist: "Mira" }).seconds, 660);
  assert.deepEqual(
    report().artists.map((x) => x.label),
    ["Mira"],
  );
});
