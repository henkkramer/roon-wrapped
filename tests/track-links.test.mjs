import test from "node:test";
import assert from "node:assert/strict";
import { prepare, ranking } from "../server/core.mjs";
import {
  linkGroupedSongs,
  matchChange,
  matchSuggestions,
} from "../server/track-links.mjs";
import { songKey, songMapper, listSongs } from "../server/track-review.mjs";
import { verifiedEdition } from "../server/records.mjs";

const artist = "Sound Quartet";
const main = "main";
const title = "Closed Doors";
const play = (albumId, trackId, track, overrides = {}) => ({
  id: albumId + "/" + trackId,
  albumId,
  album: "Album " + albumId,
  trackId,
  track,
  artist,
  seconds: 190,
  at: "2025-02-16T11:00:00Z",
  profile: "Listener",
  ...overrides,
});
const pressings = (ids, target = main) =>
  new Map(
    ids.map((id) => [
      id,
      {
        target,
        album: "Album " + target,
        image: "image-" + target,
      },
    ]),
  );
const edition = (key, ...titles) => ({
  key,
  verified: "2025-01-01",
  expected: titles.length,
  details: { artist, album: "Album " + key },
  tracks: titles.map((title, i) => ({
    trackId: key + (i + 1),
    title,
    disc: 1,
    number: i + 1,
  })),
});
function project(rows, groups, editions = [], changes = []) {
  const mapped = rows.map(songMapper(changes));
  return prepare({
    asOf: "2025-12-31",
    rows: linkGroupedSongs(mapped, groups, editions, changes),
    tracklists: new Map(editions.map((e) => [e.key, e])),
  });
}

test("grouped pressings share song totals across vinyl, Atmos, edits and remasters without claiming playback order", () => {
  const originals = [
    play(main, "main1", "A3 Closed Doors"),
    play("atmos", "mix1", "Closed Doors (Dolby Atmos mix)"),
    play("disc", "cd1", "Closed Doors (2015 Remaster)"),
    play("deluxe", "extras", "Closed Doors [Stereo Mix] - 2022 Remaster"),
    play("vinyl", "b2", "B2 Closed Doors!"),
    play("single", "radio", "Closed Doors - Radio Edit"),
  ];
  const raw = structuredClone(originals);
  const groups = pressings(originals.slice(1).map((r) => r.albumId));
  const own = {
    kind: "track",
    source: songKey(originals[0]),
    target: main,
    trackId: "main1",
    track: "A3 Closed Doors",
    artist,
    album: "Album main",
  };
  const report = project(originals, groups, [], [own]);
  assert.deepEqual(originals, raw);
  assert.ok(
    report.rows.every((r) => r.albumId === main && r.trackId === "main1"),
  );
  assert.equal(ranking(report.rows, "trackId")[0].count, originals.length);
  assert.equal(listSongs(report, {}).total, 0);
  assert.equal(matchSuggestions(report).length, 0);
  assert.equal(listSongs(report, { filter: "all" }).total, originals.length);
  for (const row of report.rows.filter((r) => r.grouped)) {
    const original = raw.find((r) => r.id === row.id);
    assert.equal(songKey(row), songKey(original));
    assert.equal(row.recordingId, original.trackId);
    assert.equal(row.seconds, original.seconds);
    assert.equal(row.autoMatched, true);
    assert.equal(row.unmatchedEdition, true);
  }
});

test("one bonus track does not prevent matching other songs. Only verified identical order can prove an ordered run", () => {
  const rows = [play("cd", "cd1", title), play("cd", "cd2", "Another Song")];
  const cd = edition("cd", title, "Another Song");
  const normal = edition(main, title, "Another Song");
  const extra = edition(main, "New song", "Another Song", title);
  const groups = pressings(["cd"]);
  const changed = project(rows, groups, [cd, extra]);
  assert.deepEqual(
    changed.rows.map((r) => r.trackId),
    ["main3", "main2"],
  );
  assert.equal(verifiedEdition(changed, main, changed.rows), false);
  const same = project(rows, groups, [cd, normal]);
  assert.ok(verifiedEdition(same, main, same.rows));
  const stale = project([{ ...rows[0], track: "Another Song" }], groups, [
    cd,
    normal,
  ]);
  assert.equal(stale.rows[0].trackId, "main2");
  assert.equal(stale.rows[0].unmatchedEdition, true);
});

test("studio and live performances never collapse, even with equal tracklists and a remastered live label", () => {
  const concerts = [
    play("a", "a1", "Closed Doors (Live at the Theatre, 2016 Remaster)"),
    play("b", "b1", title, { album: "Tour (Live)" }),
    play("c", "c1", "Closed Doors [Live] - Dolby Atmos Mix"),
    play("d", "d1", "Closed Doors - Live"),
  ];
  for (const item of concerts) {
    const report = project([item], pressings([item.albumId]), [
      edition(item.albumId, title),
      edition(main, title),
    ]);
    assert.equal(report.rows[0].trackId, item.trackId);
    assert.equal(report.rows[0].unmatchedEdition, true);
    assert.deepEqual(matchSuggestions(report), []);
  }
  const rows = [
    play("a", "a1", "Live and Learn (2012 Remaster)"),
    play(main, "m", "Live and Learn"),
  ];
  assert.equal(
    ranking(project(rows, pressings(["a"])).rows, "trackId").length,
    1,
  );
});

test("Roon live flags and tracklist labels protect studio songs when play titles omit the concert label", () => {
  const rows = [play("a", "a1", title), play(main, "main1", title)];
  for (const id of ["a", main]) {
    for (const mode of ["track", "album", "title"]) {
      const lists = [edition("a", title), edition(main, title)];
      const concert = lists.find((e) => e.key === id);
      if (mode === "album") concert.details.live = true;
      if (mode === "track") concert.details.liveTrackIds = [id + "1"];
      if (mode === "title") concert.tracks[0].title += " (Live)";
      for (const verified of [true, false]) {
        concert.verified = verified;
        const report = project(rows, pressings(["a"]), lists);
        assert.equal(report.rows[0].trackId, "a1");
        assert.equal(report.rows[0].unmatchedEdition, true);
        assert.deepEqual(matchSuggestions(report), []);
      }
    }
  }
});

test("similar movement subtitles survive version cleanup and need approval", () => {
  const rows = [
    play("a", "a1", "Quiet Road - Part I - 2020 Remaster"),
    play(main, "main1", "Quiet Road - Part II - Dolby Atmos Mix"),
  ];
  const report = project(rows, pressings(["a"]));
  assert.equal(report.rows[0].trackId, "a1");
  assert.match(matchSuggestions(report)[0].candidates[0].reason, /similar/i);
});

test("a missing main track can use a stable, corroborated sibling recording within the same group", () => {
  const rows = [
    play("a", "z1", title),
    play("b", "a2", title + " - Stereo Mix"),
    play("c", "a1", title),
  ];
  const groups = new Map([
    ...pressings(["a", "b"]),
    ...pressings(["c"], "other"),
  ]);
  for (const order of [rows, rows.toReversed()]) {
    const report = project(order, groups);
    const a = report.rows.filter((r) => r.albumId === main);
    assert.equal(a.length, 2);
    assert.ok(
      a.every((r) => r.trackId === "a2" && r.autoMatched && r.unmatchedEdition),
    );
    assert.equal(report.rows.find((r) => r.albumId === "other").trackId, "a1");
    assert.equal(listSongs(report, {}).total, 1);
  }
});

test("close or ambiguous candidates require approval, can be kept separate and cannot follow a new main", () => {
  const rows = [
    play("a", "a1", title),
    play("a", "a2", "The Long Journey"),
    play("a", "a1", title, { id: "second", profile: "Other" }),
  ];
  const groups = pressings(["a"]);
  const list = edition(
    main,
    title,
    title,
    "The Long Journey (Under the Stars)",
  );
  const report = project(rows, groups, [list]);
  const suggestions = matchSuggestions(report);
  assert.equal(suggestions.length, 2);
  assert.equal(suggestions[0].count, 2);
  assert.deepEqual(
    suggestions[0].candidates.map((c) => c.number),
    [1, 2],
  );
  assert.match(suggestions[1].candidates[0].reason, /similar/i);
  assert.ok(report.rows.every((r) => !r.autoMatched && !r.reviewed));
  assert.equal(listSongs(report, {}).total, 2);
  const decisions = [
    { source: suggestions[0].source, trackId: "main2" },
    { source: suggestions[1].source, trackId: null },
  ];
  const rule = matchChange(report, { decisions });
  assert.equal(rule.count, 3);
  assert.equal(rule.kind, "matches");
  for (const invalid of [
    [],
    [null],
    [{}],
    [...decisions, decisions[0]],
    [{ source: decisions[0].source, trackId: "main3" }],
    [{ source: "forged", trackId: null }],
    Array(501).fill(decisions[0]),
  ]) {
    assert.throws(
      () => matchChange(report, { decisions: invalid }),
      (e) => e.status === 400,
    );
  }
  const future = [...rows, { ...rows[0], id: "later" }];
  const saved = project(future, groups, [list], [rule]);
  assert.ok(
    saved.rows
      .filter((r) => r.track === title)
      .every(
        (r) => r.trackId === "main2" && r.approvedMatch && r.unmatchedEdition,
      ),
  );
  assert.equal(saved.rows.find((r) => r.track !== title).trackId, "a2");
  assert.equal(listSongs(saved, {}).total, 0);
  assert.equal(listSongs(saved, { filter: "mapped" }).total, 2);
  assert.equal(matchSuggestions(saved).length, 0);
  assert.throws(
    () => matchChange(saved, { decisions }),
    (e) => e.status === 400,
  );
  assert.equal(matchSuggestions(project(rows, groups, [list])).length, 2);
  const switched = project(
    rows,
    pressings(["a"], "other"),
    [edition("other", title, title)],
    [rule],
  );
  assert.equal(matchSuggestions(switched).length, 1);
  assert.ok(switched.rows.every((r) => !r.reviewed && !r.approvedMatch));
  // Later metadata can identify a concert track whose title omitted "Live".
  list.details.liveTrackIds = ["main2"];
  const refreshed = project(rows, groups, [list], [rule]);
  assert.ok(refreshed.rows.every((r) => !r.approvedMatch && !r.autoMatched));
  assert.deepEqual(
    matchSuggestions(refreshed)[0].candidates.map((c) => c.trackId),
    ["main1"],
  );
});

test("a direct song edit and a keep decision take precedence over group matching", () => {
  const raw = play("a", "a1", title);
  const already = {
    kind: "track",
    source: songKey(raw),
    target: "old",
    trackId: "old2",
    track: title,
    artist,
    album: "Other",
  };
  const groups = pressings(["a", "old"]);
  const list = edition(main, title);
  const reviewed = project([raw], groups, [list], [already]).rows[0];
  assert.equal(reviewed.trackId, "old2");
  assert.equal(reviewed.recordingId, "a1");
  assert.ok(reviewed.reviewed && reviewed.unmatchedEdition);
  const kept = project(
    [raw],
    groups,
    [list],
    [{ kind: "track", source: songKey(raw), keep: true }],
  ).rows[0];
  assert.equal(kept.trackId, "a1");
  assert.equal(kept.reviewed, true);
});

test("a different or unverified artist needs a listener’s approval", () => {
  const other = play("a", "a1", title, { artist: "Cover Artist" });
  const report = project([other], pressings(["a"]), [edition(main, title)]);
  assert.match(
    matchSuggestions(report)[0].candidates[0].reason,
    /different artist/,
  );
  const compilation = edition(main, title);
  compilation.details.compilation = true;
  const missing = project([other], pressings(["a"]), [compilation]);
  assert.match(
    matchSuggestions(missing)[0].candidates[0].reason,
    /unconfirmed/,
  );
});

test("plain titles on a known live album automatically match the labelled live take", () => {
  const song = play("concert", "concert1", title + " (Live)");
  const live = edition(main, title);
  live.details.live = true;
  const data = project([song], pressings(["concert"]), [live]);
  assert.equal(data.rows[0].trackId, "main1");
  assert.equal(data.rows[0].autoMatched, true);
  assert.equal(data.rows[0].unmatchedEdition, true);
  assert.deepEqual(matchSuggestions(data), []);
  // A named venue is useful evidence and needs a listener's decision.
  const labelled = { ...song, track: title + " (Live at the Theatre)" };
  assert.equal(
    project([labelled], pressings(["concert"]), [live]).rows[0].trackId,
    "concert1",
  );
});
