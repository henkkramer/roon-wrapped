import assert from "node:assert/strict";
import test from "node:test";
import { projectLibrary } from "../server/corrections.mjs";
import { listSongAlbums, songAlbumChanges } from "../server/song-albums.mjs";
import { matchSuggestions } from "../server/track-links.mjs";
import { songKey } from "../server/track-review.mjs";

const artist = "Moon Trio",
  album = "Café Days";
const old = {
  albumId: "saved",
  album,
  artist,
  trackId: "early",
  track: "North Window",
  archived: true,
  profile: "Private listener",
};
function edition(...tracks) {
  return {
    verified: true,
    expected: tracks.length,
    tracks: tracks.map((t, i) => ({
      disc: 1,
      number: i + 1,
      trackId: "r" + i,
      title: old.track,
      ...t,
    })),
  };
}
const current = { album: "Cafe Days (Deluxe)", artist, inLibrary: true };
function fixture() {
  return {
    rows: [
      old,
      { ...old, profile: "Other" },
      { ...old, reviewed: true, trackId: "reviewed" },
      { ...old, archived: false, trackId: "clean" },
    ],
    catalog: new Map([
      ["saved", { album, artist, inLibrary: false }],
      ["main", current],
    ]),
    tracklists: new Map([
      [
        "main",
        edition({ title: "North Window [Dolby Atmos]", disc: 2, number: 8 }),
      ],
    ]),
  };
}
const candidates = (data) => listSongAlbums(data).songs[0].candidates;
test("finds a verified song on disc two and keeps archived credits as a weaker option", () => {
  const data = fixture();
  const before = structuredClone(data);
  const result = listSongAlbums(data, { search: "cafe MOON north" });
  assert.equal(result.total, 1);
  const [song] = result.songs;
  assert.equal(song.count, 2);
  assert.deepEqual(song.reasons, ["archive"]);
  const [first, saved] = song.candidates;
  assert.deepEqual(
    [first.id, first.strong, first.disc, first.number],
    ["main", true, 2, 8],
  );
  assert.deepEqual(
    [saved.id, saved.strong, saved.disc],
    ["saved", false, undefined],
  );
  assert.match(saved.reason, /No verified tracklist/);
  assert.doesNotMatch(saved.reason, /Same song title/);
  assert.doesNotMatch(
    JSON.stringify(result),
    /listener|profile|trackId|tracks|r0/,
  );
  assert.deepEqual(data, before);
});

test("a verified historical track ID outranks a different library pressing", () => {
  const data = fixture();
  data.rows = [old];
  data.tracklists.set("saved", edition({ trackId: old.trackId }));
  const [first, second] = candidates(data);
  assert.deepEqual(
    [first.id, first.library, first.strong, second.strong],
    ["saved", false, true, false],
  );
  assert.match(first.reason, /Verified track ID/);
});

test("tied editions, duplicate titles and incomplete lists stay manual", () => {
  const data = fixture();
  for (let i = 0; i < 6; i++) {
    data.catalog.set("edition" + i, current);
    data.tracklists.set("edition" + i, edition({}));
  }
  const tied = candidates(data);
  assert.equal(tied.length, 5);
  assert.ok(tied.every((r) => !r.strong));
  assert.match(tied[0].reason, /Several editions/);
  const duplicate = fixture();
  duplicate.tracklists.set("main", edition({}, { disc: 2 }));
  const [first] = candidates(duplicate);
  assert.equal(first.strong, false);
  assert.equal(first.disc, undefined);
  assert.match(first.reason, /Several tracks/);
  const partial = fixture();
  partial.tracklists.set("main", { ...edition({}), expected: 3 });
  assert.ok(candidates(partial).every((r) => !r.strong && !r.number));
});

test("avoids covers, conflicting IDs, unrelated compilations and concert recordings", () => {
  const data = fixture();
  for (const [id, meta, track] of [
    ["cover", { artist: "Other singer" }, {}],
    ["guest", {}, { artist: "Someone else" }],
    ["id conflict", {}, { trackId: old.trackId, title: "Another song" }],
    [
      "compilation",
      { album: "Great songs", artist: "Various Artists", compilation: true },
      {},
    ],
    ["stage", { album: album + " (Live)" }, {}],
    ["flagged", { live: true }, {}],
    ["liveTrack", { liveTrackIds: ["r0"] }, {}],
    ["liveTitle", {}, { title: "North Window (Live)" }],
    ["liveCredit", {}, { isLive: true }],
    [
      "anthology",
      {
        artist: "Various Artists",
        compilation: true,
        recordings: [{ trackId: "r0", artist }],
      },
      {},
    ],
  ]) {
    data.catalog.set(id, { ...current, ...meta });
    data.tracklists.set(id, edition(track));
  }
  const matches = candidates(data);
  assert.deepEqual(matches.map((c) => c.id).sort(), [
    "anthology",
    "main",
    "saved",
  ]);
  const live = { ...data, rows: [{ ...old, track: "North Window (Live)" }] };
  assert.ok(!candidates(live).some((c) => c.id === "main"));
});

test("a grouped, archived main edition is still available while the hidden edition stays hidden", () => {
  const data = fixture();
  data.rows = [old];
  data.catalog.set("main", { ...current, inLibrary: false });
  data.tracklists.set("main", edition({}, { disc: 2 }));
  const grouped = projectLibrary(data, [
    {
      kind: "albums",
      sources: ["saved"],
      target: "main",
      album: current.album,
      artist,
    },
  ]);
  const result = candidates(grouped);
  assert.deepEqual(
    result.map((c) => c.id),
    ["main"],
  );
  assert.equal(result[0].strong, false);
});

test("pagination includes songs with missing metadata even when no album can be suggested", () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({
    ...old,
    trackId: "t" + i,
    artist: "Unknown artist",
    album: "Unknown album",
  }));
  const data = { rows };
  const page = listSongAlbums(data);
  assert.deepEqual([page.total, page.pages, page.songs.length], [13, 2, 10]);
  assert.deepEqual(page.songs[0].candidates, []);
  assert.equal(listSongAlbums(data, { page: 99 }).songs.length, 3);
  assert.equal(listSongAlbums(data, { search: "bogus" }).total, 0);
  for (const params of [
    { page: 0 },
    { page: 1.5 },
    { search: 1 },
    { search: "x".repeat(257) },
  ])
    assert.throws(() => listSongAlbums(data, params), { status: 400 });
});

test("Album finder applies each page size after filtering flagged songs", () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({
    ...old,
    trackId: "track-" + String(i).padStart(3, "0"),
    track: "Midnight " + i,
  }));
  const data = { rows: [old, ...rows] };
  for (const pageSize of [10, 25, 50, 100]) {
    const read = (page) =>
      listSongAlbums(data, { search: "midnight", pageSize, page });
    const first = read(1);
    assert.equal(first.total, rows.length);
    assert.equal(first.songs.length, pageSize);
    assert.equal(first.pages, Math.ceil(rows.length / pageSize));
    assert.equal(read(2).songs[0].id, songKey(rows[pageSize]));
    const last = read(999);
    assert.equal(last.page, first.pages);
    assert.deepEqual(
      last.songs.map((s) => s.id),
      [songKey(rows.at(-1))],
    );
  }
  for (const pageSize of [0, 12, 101, 10.5, "25", null])
    assert.throws(() => listSongAlbums(data, { pageSize }), { status: 400 });
});

const source = songKey(old),
  decision = { source, target: "main" };
const change = (...decisions) => ({ kind: "songAlbums", decisions });
test("manual overrides create album-only links using performer credits, never track positions", () => {
  const data = fixture();
  const unknown = { ...old, trackId: "unknown", artist: "Unknown artist" };
  data.rows.push(unknown);
  data.catalog.set("manual", {
    album: "A different title",
    artist: "Various Artists",
    inLibrary: true,
  });
  const journal = songAlbumChanges(
    data,
    change(
      { source, target: "manual" },
      { source: songKey(unknown), target: "main" },
    ),
  );
  assert.equal(journal.kind, "songAlbums");
  assert.equal(journal.count, 3);
  assert.deepEqual(
    journal.decisions.map((d) => [d.target, d.artist, d.albumOnly, d.trackId]),
    [
      ["manual", artist, true, undefined],
      ["main", artist, true, undefined],
    ],
  );
});

test("a confirmed suggestion leaves the album queue and waits for separate track approval", () => {
  const data = fixture();
  const action = {
    ...songAlbumChanges(data, change(decision)),
    id: "album-decision",
  };
  const reviewed = projectLibrary(data, [action]);
  assert.equal(listSongAlbums(reviewed).total, 0);
  assert.equal(reviewed.rows[0].trackId, old.trackId);
  assert.equal(reviewed.rows.length, data.rows.length);
  const [pending] = matchSuggestions(reviewed);
  assert.equal(pending.assigned, true);
  assert.equal(pending.count, 2);
  assert.equal(pending.target, "main");
  assert.equal(pending.candidates[0].trackId, "r0");
  assert.throws(() => songAlbumChanges(reviewed, change(decision)), {
    status: 400,
  });
  assert.equal(listSongAlbums(projectLibrary(data, [])).total, 1);
});

test("rejects stale, repeated, forged, empty and oversized batches", () => {
  const data = fixture();
  for (const input of [
    undefined,
    change(),
    change(null),
    change(decision, decision),
    change({ ...decision, source: songKey(data.rows[2]) }),
    change({ ...decision, source: songKey(data.rows[3]) }),
    change({ ...decision, target: "missing" }),
    change({ ...decision, trackId: "r0" }),
    change({ ...decision, artist: "Forged" }),
    { ...change(decision), kind: "track" },
    { ...change(decision), count: 100 },
    change(...Array(101).fill(decision)),
  ])
    assert.throws(() => songAlbumChanges(data, input), { status: 400 });
});
