import test from "node:test";
import assert from "node:assert/strict";
import { prepare } from "../server/core.mjs";
import { projectLibrary } from "../server/corrections.mjs";
import {
  destinations,
  listDestinations,
  songChange,
  songKey,
} from "../server/track-review.mjs";
import { matchChange, matchSuggestions } from "../server/track-links.mjs";

const artist = "Still Air";
const album = "Night Crossing (Anniversary Edition)";
const group = { kind: "albums", sources: ["old"], target: "main", album };
const source = {
  id: "a",
  artist,
  album: "Night Crossing",
  albumId: "old",
  track: "Gravity",
  trackId: "old-2",
  archived: true,
  profile: "Morgan",
  seconds: 200,
  at: "2025-03-01T10:00:00Z",
};
const bonus = {
  ...source,
  id: "b",
  album,
  albumId: "main",
  track: "Echo",
  trackId: "bonus",
};
const link = {
  kind: "track",
  id: "link",
  source: songKey(source),
  album,
  target: "main",
  artist,
  albumOnly: true,
};
const track = (trackId, title, disc, number) => ({
  trackId,
  title,
  disc,
  number,
  artist,
});
const mainTracks = [
  track("intro", "Rise", 1, 1),
  track("main-2", "Gravity", 1, 2),
  track("bonus", "Echo", 2, 1),
  track("outro", "Flight", 2, 2),
];
function project(main = {}, changes = [link, group], old = {}, first = source) {
  const editions = [
    {
      key: "old",
      details: { album: source.album, artist },
      verified: true,
      expected: 3,
      tracks: [
        track("old-1", "Rise", 1, 1),
        track("old-2", "Gravity", 1, 2),
        track("old-3", "First mix", 1, 3),
      ],
      ...old,
    },
    { key: "main", details: { album, artist }, ...main },
  ];
  return prepare(
    projectLibrary(
      {
        mode: "live",
        rows: [first, bonus],
        owned: new Set(),
        editions,
        asOf: "2025-12-01",
      },
      changes,
    ),
  );
}
const manual = {
  kind: "track",
  target: "main",
  artist,
  source: songKey(source),
  trackId: "old-2",
};
const approve = {
  kind: "matches",
  decisions: [{ source: songKey(source), trackId: "old-2" }],
};
test("an unavailable main offers its heard bonus tracks and clearly identified sibling recordings", () => {
  const data = project();
  const {
    albums: [target],
  } = listDestinations(data, { search: "Gravity", page: 1 });
  assert.equal(target.id, "main");
  assert.equal(target.grouped, true);
  assert.equal(target.verified, false);
  assert.equal(destinations(data).has("old"), false);
  assert.deepEqual(
    target.tracks.map((t) => t.id),
    ["bonus", "old-1", "old-2", "old-3"],
  );
  const other = target.tracks[2];
  assert.equal(other.otherAlbum, source.album);
  assert.equal(other.disc, undefined);
  assert.equal(other.number, undefined);
  const [suggestion] = matchSuggestions(data);
  assert.equal(suggestion.candidates[0].trackId, "old-2");
  assert.match(suggestion.candidates[0].reason, /another grouped edition/);
  assert.equal(suggestion.candidates[0].sameTrack, undefined);
  assert.equal(data.rows[0].approvedMatch, undefined);
  for (const changes of [
    [matchChange(data, approve), link, group],
    [songChange(data, manual), group],
  ]) {
    const saved = project({}, changes);
    assert.equal(saved.rows[0].trackId, "old-2");
    assert.equal(saved.rows[0].unmatchedEdition, true);
    assert.equal(saved.rows[0].albumId, "main");
    assert.equal(saved.rows.length, 2);
    assert.equal(matchSuggestions(saved).length, 0);
    assert.equal(saved.tracklists.has("main"), false);
  }
  // Without an album choice a sibling can't certify its own song as a new match.
  assert.deepEqual(matchSuggestions(project({}, [group])), []);
  // An unrelated studio play must never match the same title on a live sibling.
  const studio = { ...source, albumId: "studio", trackId: "studio-2" };
  assert.equal(
    matchSuggestions(
      project(
        {},
        [{ ...link, source: songKey(studio) }, group],
        {
          details: { album: source.album, artist, live: true },
        },
        studio,
      ),
    )[0].candidates.length,
    0,
  );
});

test("a complete multi-disc main supersedes every fallback, including on an already linked play", () => {
  const data = project({
    verified: true,
    expected: 4,
    tracks: [...mainTracks].reverse(),
  });
  const target = destinations(data).get("main");
  assert.equal(target.verified, true);
  assert.deepEqual(
    target.tracks.map((t) => [t.id, t.disc, t.number]),
    mainTracks.map((t) => [t.trackId, t.disc, t.number]),
  );
  assert.equal(
    target.tracks.some((t) => t.otherAlbum),
    false,
  );
  const [pending] = matchSuggestions(data);
  assert.deepEqual(
    pending.candidates.map((c) => c.trackId),
    ["main-2"],
  );
  assert.throws(() => songChange(data, manual), { status: 400 });
  assert.throws(() => matchChange(data, approve), { status: 400 });
  assert.equal(
    songChange(data, { ...manual, trackId: "outro" }).track,
    "Flight",
  );
  const oldMain = project({ verified: true, expected: 4, tracks: mainTracks }, [
    {
      kind: "regroup",
      target: "main",
      before: ["main", "old"],
      main: "old",
      members: ["main", "old"],
      album: source.album,
    },
    link,
    group,
  ]);
  assert.deepEqual(
    destinations(oldMain)
      .get("old")
      .tracks.map((t) => t.id),
    ["old-1", "old-2", "old-3"],
  );
});

test("unverified disc positions can inform a manual choice but never automatic matching or order", () => {
  const partial = {
    details: { artist, album, partialTracks: [mainTracks[3], mainTracks[1]] },
  };
  const data = project(partial);
  const target = destinations(data).get("main");
  assert.equal(target.verified, false);
  assert.deepEqual(
    target.tracks.map((t) => t.id),
    ["main-2", "outro", "bonus", "old-1", "old-3"],
  );
  assert.equal(target.tracks[1].disc, 2);
  assert.equal(target.tracks[1].partial, true);
  assert.equal(data.tracklists.has("main"), false);
  assert.notEqual(data.revision, project().revision);
  assert.equal(matchSuggestions(data)[0].candidates[0].partial, true);
  assert.equal(project(partial, [group]).rows[0].autoMatched, undefined);
  assert.equal(
    project(partial, [
      songChange(data, { ...manual, trackId: "main-2" }),
      group,
    ]).rows[0].unmatchedEdition,
    true,
  );
});
