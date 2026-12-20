import test from "node:test";
import assert from "node:assert/strict";
import {
  albumAssignments,
  albumMatchCount,
  listAlbumMatches,
} from "../server/album-suggestions.mjs";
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

test("album assignment creates only album rules and preserves credits on manual destinations", () => {
  const data = fixture();
  const before = structuredClone(data);
  const { songs } = listAlbumMatches(data).groups[0];
  const result = albumAssignments(data, {
    kind: "assignments",
    decisions: songs.map((s) => ({ source: s.id, target: "other" })),
  });
  assert.equal(result.count, 3);
  assert.equal(result.kind, "assignments");
  assert.deepEqual(
    result.decisions.map((d) => [d.kind, d.artist, d.target, d.count]),
    [
      ["track", artist, "other", 2],
      ["track", "Guest vocalist", "other", 1],
    ],
  );
  assert.ok(result.decisions.every((d) => !("trackId" in d || "track" in d)));
  assert.deepEqual(data, before);
  const unknown = { ...data, rows: [{ ...old, artist: "Unknown artist" }] };
  assert.equal(
    albumAssignments(unknown, {
      kind: "assignments",
      decisions: [{ source: songKey(old), target: "original" }],
    }).decisions[0].artist,
    artist,
  );
});

test("reject empty, excessive, stale, forged, duplicate and self assignments", () => {
  const data = fixture();
  const choice = { source: songKey(old), target: "remaster" };
  for (const decisions of [
    [],
    Array(501).fill(choice),
    [null],
    [choice, choice],
    [{ ...choice, target: "old" }],
    [{ ...choice, target: "missing" }],
    [{ ...choice, source: "missing" }],
    [{ ...choice, source: songKey(data.rows[3]) }],
    [{ ...choice, trackId: "song0" }],
    [{ ...choice, artist: "Forged" }],
  ])
    assert.throws(
      () => albumAssignments(data, { kind: "assignments", decisions }),
      { status: 400 },
    );
});

test("the full 500-song batch leaves no implicit track choices, even with a current copy of the source", () => {
  const data = fixture();
  data.rows = Array.from({ length: 500 }, (_, i) => ({
    ...old,
    trackId: "archived-" + i,
    track: "Song " + i,
  }));
  data.rows.push({ ...old, archived: false });
  const group = listAlbumMatches(data).groups[0];
  assert.ok(group.candidates.every((c) => c.id !== group.source));
  const result = albumAssignments(data, {
    kind: "assignments",
    decisions: group.songs.map((song) => ({
      source: song.id,
      target: "original",
    })),
  });
  assert.equal(result.count, 500);
  assert.ok(
    result.decisions.every((d) => d.target === "original" && !("trackId" in d)),
  );
});
