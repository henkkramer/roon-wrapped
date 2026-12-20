import test from "node:test";
import assert from "node:assert/strict";
import {
  albumGroups,
  albumMatchCount,
  listAlbumMatches,
} from "../server/album-suggestions.mjs";
import { projectLibrary } from "../server/corrections.mjs";
import { matchChange, matchSuggestions } from "../server/track-links.mjs";
import { songKey } from "../server/track-review.mjs";

const artist = "Night Choir";
const album = "Café Days";
const old = {
  albumId: "old",
  album,
  artist,
  trackId: "a",
  track: "Morning",
  archived: true,
  profile: "Private listener",
};
const edition = (...titles) => ({
  verified: "2026-01-02",
  expected: titles.length,
  tracks: titles.map((title, i) => ({
    trackId: "song" + i,
    title,
    disc: 1,
    number: i + 1,
  })),
});
function fixture() {
  const current = { album, artist, inLibrary: true };
  return {
    rows: [
      old,
      { ...old, profile: "Another listener" },
      { ...old, trackId: "b", track: "Evening", artist: "Guest vocalist" },
      { ...old, albumId: "skipped", reviewed: true },
      { ...old, albumId: "grouped", grouped: true },
      { ...old, albumId: "linked", relinked: true },
      {
        ...old,
        albumId: "sibling",
        track: "Different",
        trackId: "c",
        album: "Unrelated",
      },
    ],
    catalog: new Map([
      ["old", { artist, album, inLibrary: false }],
      ["remaster", { ...current, album: "Cafe Days (2015 Remaster)" }],
      ["original", current],
      ["new-name", { ...current, album: "Reissued" }],
      ["other", { ...current, artist: "Other singer" }],
      ["concert", { ...current, album: album + " (Live)" }],
      ["flagged", { ...current, live: true }],
      ["live-tracks", { ...current, liveTrackIds: ["song0"] }],
    ]),
    tracklists: new Map([
      ["remaster", edition("Morning [Dolby Atmos]", "Evening")],
      ["original", edition("Morning")],
      ["new-name", edition("Evening - Remastered")],
      ...["other", "concert", "flagged", "live-tracks"].map((id) => [
        id,
        edition("Morning"),
      ]),
    ]),
  };
}

test("unconfirmed albums group across profiles, keep unmatched records and search whole groups", () => {
  const data = fixture();
  assert.equal(albumMatchCount(data), 2);
  const { groups, total } = listAlbumMatches(data, {
    search: "cafe GUEST morning",
  });
  assert.equal(total, 1);
  const group = groups[0];
  assert.equal(group.source, "old");
  assert.equal(group.count, 3);
  assert.deepEqual(
    group.songs.map((s) => [s.track, s.artist, s.count]),
    [
      ["Morning", artist, 2],
      ["Evening", "Guest vocalist", 1],
    ],
  );
  assert.doesNotMatch(JSON.stringify(groups), /listener|profile|trackId/);
  const other = listAlbumMatches(data, { search: "Unrelated" }).groups[0];
  assert.deepEqual(other.candidates, []);
  assert.equal(listAlbumMatches(data, { search: "No such album" }).total, 0);
});

test("suggestions favor song overlap within the right edition and exclude different artists and live versions", () => {
  const data = fixture();
  const { candidates } = listAlbumMatches(data).groups[0];
  assert.deepEqual(
    candidates.map((c) => c.id),
    ["remaster", "original", "new-name"],
  );
  assert.match(candidates[0].reason, /2 matching song titles/);
  assert.ok(candidates.every((c) => !("tracks" in c) && c.library));
  const liveData = { ...data, rows: [{ ...old, track: "Morning (Live)" }] };
  const ids = listAlbumMatches(liveData).groups[0].candidates.map((c) => c.id);
  assert.ok(ids.includes("flagged") && ids.includes("live-tracks"));
  assert.ok(!ids.includes("original"));
});

test("page groups by original edition, limit suggestions and retain records without titles", () => {
  const data = fixture();
  for (let i = 0; i < 8; i++) {
    data.rows.push({ ...old, albumId: "other-old-" + i, track: undefined });
    data.catalog.set("pressing-" + i, { album, artist, inLibrary: true });
  }
  const first = listAlbumMatches(data);
  assert.deepEqual([first.total, first.pages, first.groups.length], [10, 2, 8]);
  assert.equal(first.groups[0].candidates.length, 5);
  assert.equal(first.groups[1].songs[0].track, "Unknown track");
  assert.equal(listAlbumMatches(data, { page: 99 }).page, 2);
  for (const params of [
    { page: 0 },
    { page: 1.5 },
    { search: 1 },
    { search: "x".repeat(257) },
  ])
    assert.throws(() => listAlbumMatches(data, params), { status: 400 });
});

test("Match albums applies each page size after filtering whole editions", () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({
    ...old,
    albumId: "copy-" + String(i).padStart(3, "0"),
    track: "Midnight",
  }));
  const data = { rows: [old, ...rows] };
  for (const pageSize of [10, 25, 50, 100]) {
    const read = (page) =>
      listAlbumMatches(data, { search: "midnight", pageSize, page });
    const first = read(1);
    assert.equal(first.total, rows.length);
    assert.equal(first.groups.length, pageSize);
    assert.equal(first.pages, Math.ceil(rows.length / pageSize));
    assert.equal(read(2).groups[0].source, rows[pageSize].albumId);
    const last = read(999);
    assert.equal(last.page, first.pages);
    assert.deepEqual(
      last.groups.map((g) => g.source),
      [rows.at(-1).albumId],
    );
  }
  for (const pageSize of [0, 12, 101, 10.5, "25", null])
    assert.throws(() => listAlbumMatches(data, { pageSize }), { status: 400 });
});

test("matching whole editions derives the main credits and allows manual alternatives", () => {
  const data = fixture();
  const before = structuredClone(data);
  const [group] = albumGroups(data, {
    decisions: [
      { source: "old", target: "other" },
      { source: "sibling", target: "other" },
    ],
  });
  assert.equal(group.kind, "albums");
  assert.deepEqual(group.sources, ["old", "sibling"]);
  assert.equal(group.count, 4);
  assert.equal(group.artist, "Other singer");
  assert.equal(group.album, album);
  assert.deepEqual(data, before);
});

test("reject empty, excessive, stale, forged, duplicate, self and chained group choices", () => {
  const data = fixture();
  const choice = { source: "old", target: "remaster" };
  for (const decisions of [
    [],
    Array(101).fill(choice),
    [null],
    [choice, choice],
    [{ ...choice, target: "old" }],
    [{ ...choice, target: "missing" }],
    [{ ...choice, source: "missing" }],
    [{ ...choice, source: "skipped" }],
    [{ ...choice, source: songKey(old) }],
    [{ ...choice, trackId: "song0" }],
    [{ ...choice, artist: "Forged" }],
    [choice, { source: "sibling", target: "old" }],
    [
      { source: "old", target: "sibling" },
      { source: "sibling", target: "old" },
    ],
  ])
    assert.throws(() => albumGroups(data, { decisions }), { status: 400 });
});

test("matching covers the whole edition, including current tracks and future plays", () => {
  const data = fixture();
  data.rows = Array.from({ length: 500 }, (_, i) => ({
    ...old,
    trackId: "archived-" + i,
    track: "Song " + i,
  }));
  data.rows.push({ ...old, archived: false });
  const group = listAlbumMatches(data).groups[0];
  assert.ok(group.candidates.every((c) => c.id !== group.source));
  assert.equal(group.count, 501);
  const rules = albumGroups(data, {
    decisions: [{ source: "old", target: "original" }],
  });
  assert.equal(rules[0].count, 501);
  data.rows.push({ ...old, trackId: "latest" });
  const grouped = projectLibrary(data, rules);
  assert.equal(grouped.rows.length, 502);
  assert.ok(grouped.rows.every((r) => r.grouped && r.albumId === "original"));
});

test("previous album links become groups only after review, with saved approvals and declines intact", () => {
  const data = fixture();
  data.rows = data.rows.slice(0, 3);
  const batch = {
    kind: "assignments",
    id: "earlier",
    decisions: [old, data.rows[2]].map((r) => ({
      source: songKey(r),
      target: "remaster",
      artist: r.artist,
      album: "Cafe Days (2015 Remaster)",
      albumOnly: true,
    })),
  };
  const linked = projectLibrary(data, [batch]);
  const review = matchChange(linked, {
    decisions: matchSuggestions(linked).map((s, i) => ({
      source: s.source,
      trackId: i ? null : s.candidates[0].trackId,
    })),
  });
  const history = [review, batch];
  const before = projectLibrary(data, history);
  assert.equal(matchSuggestions(before).length, 0);
  assert.equal(before.rows.filter((r) => r.approvedMatch).length, 2);
  const [previous] = listAlbumMatches(before).groups;
  assert.equal(previous.previous, true);
  assert.equal(previous.album, album);
  assert.equal(previous.candidates[0].reason, "Previously linked");
  assert.equal(previous.candidates[0].id, "remaster");
  assert.ok(!("replaces" in previous));
  assert.equal(
    before.rows.some((r) => r.grouped),
    false,
  );
  const [group] = albumGroups(before, {
    decisions: [{ source: "old", target: "remaster" }],
  });
  const after = projectLibrary(data, [group, ...history]);
  assert.ok(after.rows.every((r) => r.grouped));
  assert.equal(after.rows.filter((r) => r.approvedMatch).length, 2);
  assert.equal(after.rows[2].reviewed, true);
  assert.equal(after.rows[2].trackId, "b");
  assert.equal(matchSuggestions(after).length, 0);
  assert.equal(albumMatchCount(after), 0);
  const split = {
    kind: "regroup",
    target: "remaster",
    before: ["remaster", "old"],
    members: [],
  };
  const restored = projectLibrary(data, [split, group, ...history]);
  assert.ok(restored.rows.every((r) => r.albumId === "old" && !r.reviewed));
  assert.equal(albumMatchCount(restored), 1);
  assert.deepEqual(projectLibrary(data, history).rows, before.rows);
});

test("a converted album link respects newer reviews over decisions from a dissolved group", () => {
  const data = fixture();
  data.rows = [old];
  const source = songKey(old),
    target = "original";
  data.tracklists.set(target, edition("Morning (Act I)"));
  const selection = { decisions: [{ source: old.albumId, target }] };
  const [firstGroup] = albumGroups(data, selection);
  const split = {
    kind: "regroup",
    target,
    before: [target, old.albumId],
    members: [],
  };
  const batch = {
    kind: "assignments",
    id: "batch",
    decisions: [{ source, target, artist, album, albumOnly: true }],
  };
  for (const [earlier, latest] of [
    ["song0", null],
    [null, "song0"],
  ]) {
    const history = [firstGroup];
    const report = () => projectLibrary(data, history);
    const review = (trackId) =>
      matchChange(report(), { decisions: [{ source, trackId }] });
    history.unshift(batch, split, review(earlier));
    history.unshift(review(latest));
    assert.equal(report().rows[0].trackId, latest ?? old.trackId);
    history.unshift(...albumGroups(report(), selection));
    assert.equal(report().rows[0].trackId, latest ?? old.trackId);
    assert.equal(report().rows[0].reviewed, true);
    history.splice(1, 1);
    assert.equal(report().rows[0].trackId, earlier ?? old.trackId);
  }
});

test("single corrections and older links split across main editions never suggest an implicit conversion", () => {
  const data = fixture();
  data.rows = data.rows.slice(0, 3);
  const decisions = [old, data.rows[2]].map((r, i) => ({
    kind: "track",
    source: songKey(r),
    target: i ? "remaster" : "original",
    artist: r.artist,
    album,
    albumOnly: true,
  }));
  assert.equal(albumMatchCount(projectLibrary(data, decisions)), 0);
  const batch = { kind: "assignments", id: "split", decisions };
  assert.equal(albumMatchCount(projectLibrary(data, [batch])), 0);
  const grouped = {
    kind: "albums",
    sources: ["remaster"],
    target: "original",
    album,
  };
  assert.equal(albumMatchCount(projectLibrary(data, [grouped, batch])), 0);
});
