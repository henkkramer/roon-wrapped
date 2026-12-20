import assert from "node:assert/strict";
import test from "node:test";
import { projectLibrary } from "../server/corrections.mjs";
import { songKey } from "../server/track-review.mjs";
import { matchSuggestions, matchChange } from "../server/track-links.mjs";
import { relinkArchived } from "../server/edition-links.mjs";
import { prepare, ranking } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";

function edition(key, core = "core") {
  const tracks = Array.from({ length: 9 }, (_, i) => ({
    trackId: core + "/" + key + i,
    disc: i < 5 ? 1 : 2,
    number: i < 5 ? i + 1 : i - 4,
    title: i % 5 === 0 ? "Prelude" : "Track " + i,
  }));
  return {
    key: core + "/" + key,
    tracks,
    verified: "2026-03-01",
    source: "Loom",
    expected: tracks.length,
    details: {
      album: "Night Walks",
      artist: "Cloud Choir",
      release: 2005,
      seconds: 1800,
      image: "cover-" + key,
    },
  };
}
const original = edition(10),
  current = edition(20);
current.details.seconds += 4;
const play = (i, album = original) => ({
  id: "p" + i,
  at: new Date(Date.UTC(2026, 0, 1, 13, i)).toISOString(),
  seconds: 60,
  profile: "Sam",
  trackId: album.tracks[i].trackId,
  track: album.tracks[i].title,
  albumId: album.key,
  album: album.details.album,
  artist: album.details.artist,
  image: album.details.image,
  source: "Loom",
  archived: true,
});
const owned = new Set([current.key]);

test("archived tracks join the current edition by position and keep the original play evidence", () => {
  const rows = original.tracks.map((_, i) => Object.freeze(play(i)));
  rows.push({
    ...play(0, current),
    id: "later",
    at: "2026-02-01T10:00:00Z",
    archived: false,
  });
  const linked = relinkArchived(rows, [original, current], owned);
  const manual = relinkArchived(
    rows,
    [original, current],
    owned,
    new Set([original.key]),
  );
  assert.deepEqual(manual, rows);
  assert.notEqual(linked, rows);
  assert.equal(linked.length, rows.length);
  assert.equal(linked.at(-1), rows.at(-1));
  // Both discs begin with Prelude. Never infer the disc from that title.
  assert.deepEqual(linked[5], {
    ...rows[5],
    albumId: current.key,
    trackId: current.tracks[5].trackId,
    image: current.details.image,
    relinked: true,
  });
  assert.equal(rows[5].albumId, original.key);
  assert.equal(ranking(linked, "album")[0].count, 10);
  const data = prepare({
    rows: linked,
    tracklists: new Map([[current.key, current]]),
    asOf: "2026-12-31",
  });
  const report = insights(data, {
    view: "records",
    year: "2026",
    "opt.panel": "journeys",
    "opt.albumId": current.key,
  });
  assert.equal(report.result.journeys.journey.complete, 1);
});

test("different former album IDs can join one release without merging play IDs", () => {
  const previous = edition(30),
    target = edition(40);
  delete target.details.image;
  delete target.details.release;
  const rows = [play(3), { ...play(3, previous), id: "second" }];
  const linked = relinkArchived(
    rows,
    [original, previous, target],
    new Set([target.key]),
  );
  assert.deepEqual(
    linked.map((p) => p.trackId),
    [target.tracks[3].trackId, target.tracks[3].trackId],
  );
  assert.deepEqual(
    linked.map((p) => p.id),
    ["p3", "second"],
  );
  assert.deepEqual(
    linked.map((p) => p.image),
    rows.map((p) => p.image),
  );
});

test("an ambiguous or withdrawn current edition leaves the original keys intact", () => {
  const extra = edition(30),
    row = play(0);
  const editions = [original, current, extra];
  for (const active of [
    [],
    [current.key, extra.key],
    [original.key, current.key],
  ]) {
    assert.equal(relinkArchived([row], editions, new Set(active))[0], row);
  }
  const other = edition(40, "elsewhere");
  assert.equal(
    relinkArchived([row], [original, other], new Set([other.key]))[0],
    row,
  );
  const skipped = [
    { ...row, archived: false },
    { ...row, source: "Roon History" },
    { ...row, trackId: "core/404" },
    { ...row, albumId: null },
  ];
  const result = relinkArchived([...skipped, row], editions, owned);
  skipped.forEach((value, i) => assert.equal(result[i], value));
  assert.ok(result.at(-1).relinked);
});

test("a missing or conflicting check on either tracklist rules out a link", () => {
  const row = play(0);
  for (const change of [
    (e) => (e.source = "Other"),
    (e) => (e.verified = null),
    (e) => e.expected++,
    (e) => (e.details = null),
    (e) => (e.details.album += " (Collection)"),
    (e) => (e.details.artist = "Unknown artist"),
    (e) => e.details.release++,
    (e) => (e.details.seconds += 30),
    (e) => (e.details.seconds = null),
    (e) => (e.tracks[8].title += " (Live)"),
    (e) => e.tracks[8].number++,
    (e) => e.tracks[8].disc++,
    (e) => (e.tracks[8].trackId = e.tracks[1].trackId),
    (e) => (e.tracks[8].trackId = "elsewhere/1"),
    (e) => e.tracks.reverse(),
  ]) {
    for (const i of [0, 1]) {
      const editions = structuredClone([original, current]);
      change(editions[i]);
      assert.equal(
        relinkArchived([row], editions, owned)[0],
        row,
        String(change),
      );
    }
  }
});

test("an album-only correction keeps the original song pending when a later scan can relink the edition", () => {
  const song = play(1);
  const base = { rows: [song], owned, editions: [original, current] };
  const rule = {
    id: "earlier",
    kind: "track",
    source: songKey(song),
    artist: song.artist,
    album: song.album,
    target: current.key,
  };
  const retry = projectLibrary(base, [rule]);
  assert.equal(retry.rows[0].trackId, song.trackId);
  assert.ok(!retry.rows[0].relinked);
  const [suggestion] = matchSuggestions(retry);
  assert.equal(suggestion.candidates[0].trackId, current.tracks[1].trackId);
  const approval = matchChange(retry, {
    decisions: [{ source: rule.source, trackId: current.tracks[1].trackId }],
  });
  const result = projectLibrary(base, [approval, rule]);
  assert.equal(result.rows[0].trackId, current.tracks[1].trackId);
  assert.equal(result.rows[0].recordingId, song.trackId);
  assert.equal(matchSuggestions(result).length, 0);
  assert.ok(projectLibrary(base, []).rows[0].relinked);
});
