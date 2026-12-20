import assert from "node:assert/strict";
import test from "node:test";
import { prepare } from "../server/core.mjs";
import { applyCorrections } from "../server/corrections.mjs";
import {
  encodeJournal,
  readJournal,
  toggle,
} from "../server/change-history.mjs";
import {
  matchChange,
  matchSuggestions,
  matchTracks,
  pendingAssigned,
} from "../server/track-links.mjs";
import { destinations, listSongs, songKey } from "../server/track-review.mjs";
import { verifiedEdition } from "../server/records.mjs";

const artist = "Night Choir";
const title = "Winter Lights";
const source = {
  id: "p1",
  trackId: "old-song",
  track: title,
  artist,
  album: "Old edition",
  albumId: "old",
  archived: true,
  seconds: 180,
  at: "2025-03-01T10:00:00Z",
  profile: "Listener A",
};
const assign = (row = source, options = {}) => ({
  id: "manual-assignment",
  kind: "track",
  source: songKey(row),
  target: "new",
  album: "New edition",
  artist,
  ...options,
});
const edition = (key = "new", titles = [title]) => ({
  key,
  verified: true,
  expected: titles.length,
  details: { artist },
  tracks: titles.map((title, i) => ({
    title,
    disc: 1,
    number: i + 1,
    trackId: key + (i + 1),
  })),
});
function report(changes, rows = [source], editions = [edition()]) {
  const tracklists = new Map(editions.map((e) => [e.key, e]));
  return prepare({
    asOf: "2025-12-01",
    rows: applyCorrections(rows, { changes }, tracklists),
    tracklists,
  });
}
const choose = (data, trackId) =>
  matchChange(data, {
    decisions: [{ source: matchSuggestions(data)[0].source, trackId }],
  });

test("choosing only an album queues even an exact match and preserves the original plays", () => {
  const rows = [source, { ...source, id: "p2", profile: "Listener B" }];
  const original = structuredClone(rows);
  const rule = assign();
  const data = report([rule], rows);
  assert.equal(listSongs(data, {}).total, 0);
  assert.ok(
    data.rows.every(
      (row) => row.trackId === source.trackId && pendingAssigned(row),
    ),
  );
  const suggestions = matchSuggestions(data);
  assert.equal(suggestions.length, 1);
  const [song] = suggestions;
  assert.equal(song.count, 2);
  assert.equal(song.sourceAlbum, source.album);
  assert.equal(song.album, rule.album);
  assert.equal(song.assigned, true);
  assert.equal(song.candidates[0].reason, "Same title and artist");
  assert.doesNotMatch(
    JSON.stringify(suggestions),
    /Listener|manual-assignment/,
  );
  assert.throws(() => choose(data, "unrelated"), { status: 400 });
  const approval = choose(data, "new1");
  assert.equal(approval.count, 2);
  const saved = report([approval, rule], [...rows, { ...source, id: "p3" }]);
  assert.deepEqual(matchSuggestions(saved), []);
  for (const row of saved.rows) {
    assert.equal(row.trackId, "new1");
    assert.equal(row.recordingId, source.trackId);
    assert.equal(songKey(row), songKey(source));
    assert.ok(row.approvedMatch && row.unmatchedEdition);
    assert.equal(pendingAssigned(row), false);
  }
  assert.equal(verifiedEdition(saved, "new", saved.rows), false);
  assert.deepEqual(rows, original);
});

test("the same recording needs independent evidence on another album, never the assigned play itself", () => {
  const album = edition("new", [title, title]);
  album.tracks[1].trackId = source.trackId;
  const heard = { ...source, id: "p2", albumId: "new", archived: false };
  for (const data of [
    report([assign()], [source], [album]),
    report([assign()], [source, heard], []),
  ]) {
    const [item] = matchSuggestions(data);
    assert.deepEqual(
      item.candidates.map((c) => c.trackId),
      [source.trackId],
    );
    const approved = choose(data, source.trackId);
    assert.ok(
      report([approved, assign()], [source], [album]).rows[0].approvedMatch,
    );
  }
});

test("a verified recording on the original edition can be confirmed without moving its plays", () => {
  const song = { ...source, trackId: "old2" };
  const rows = [song, { ...song, id: "p2", profile: "Listener B" }];
  const original = structuredClone(rows);
  const rule = assign(song, { target: song.albumId, album: song.album });
  // Both positions have the same title. Only the second is this recording.
  const list = edition("old", [title, title + " (2020 Remaster)"]);
  const queued = report([rule], rows, [list]);
  const [item] = matchSuggestions(queued);
  assert.equal(item.count, 2);
  assert.equal(item.candidates.length, 1);
  const [candidate] = item.candidates;
  assert.equal(candidate.sameTrack, true);
  assert.equal(candidate.trackId, song.trackId);
  assert.equal(candidate.disc, 1);
  assert.equal(candidate.number, 2);
  assert.ok(!item.noMatchReason);
  assert.throws(() => choose(queued, "old1"), { status: 400 });
  assert.equal(verifiedEdition(queued, song.albumId, queued.rows), true);
  const decision = choose(queued, song.trackId);
  const confirmed = report([decision, rule], rows, [list]);
  assert.deepEqual(matchSuggestions(confirmed), []);
  assert.equal(confirmed.rows.length, rows.length);
  for (const [i, row] of confirmed.rows.entries()) {
    assert.equal(row.id, rows[i].id);
    assert.equal(row.profile, rows[i].profile);
    assert.equal(row.seconds, rows[i].seconds);
    assert.equal(row.at, rows[i].at);
    assert.equal(row.track, song.track);
    assert.equal(row.trackId, song.trackId);
    assert.equal(row.recordingId, undefined);
    assert.equal(row.approvedMatch, true);
    assert.equal(row.albumId, song.albumId);
    assert.equal(songKey(row), songKey(song));
    assert.equal(pendingAssigned(row), false);
  }
  assert.equal(verifiedEdition(confirmed, song.albumId, confirmed.rows), true);
  const kept = report([choose(queued, null), rule], rows, [list]);
  assert.equal(verifiedEdition(kept, song.albumId, kept.rows), true);
  assert.deepEqual(rows, original);
});

test("a conflicting refresh suspends a confirmation until the verified track returns", () => {
  const song = { ...source, trackId: "old1" };
  const rule = assign(song, { target: song.albumId, album: song.album });
  const valid = edition("old");
  const decision = choose(report([rule], [song], [valid]), song.trackId);
  const review = (lists) => report([decision, rule], [song], lists);
  assert.equal(matchSuggestions(review([])).length, 0);
  assert.ok(review([]).rows[0].unmatchedEdition);
  const other = edition("old");
  other.tracks[0].artist = "Another artist";
  for (const list of [
    edition("old", [title + " (Live)"]),
    edition("old", ["Another title"]),
    other,
  ]) {
    const changed = review([list]);
    assert.ok(!changed.rows[0].approvedMatch);
    assert.ok(changed.rows[0].unmatchedEdition);
    assert.deepEqual(matchSuggestions(changed)[0].candidates, []);
  }
  assert.ok(review([valid]).rows[0].approvedMatch);
});

test("the original play cannot confirm itself without a compatible, verified tracklist", () => {
  const song = { ...source, trackId: "old1" };
  const same = edition("old");
  const conflict = edition("old");
  conflict.tracks[0].artist = "Another artist";
  const duplicate = edition("old", [title, "Coda"]);
  duplicate.tracks[1].trackId = song.trackId;
  for (const [row, lists] of [
    [song, []],
    [song, [{ ...same, verified: false }]],
    [song, [{ ...same, expected: 2 }]],
    [song, [duplicate]],
    [song, [edition("old", ["Different title"])]],
    [song, [conflict]],
    [{ ...song, track: title + " (Live)" }, [same]],
  ]) {
    const rule = assign(row, { target: row.albumId, album: row.album });
    const data = report([rule], [row], lists);
    const [item] = matchSuggestions(data);
    assert.deepEqual(item.candidates, []);
    assert.ok(item.noMatchReason);
    assert.throws(() => choose(data, row.trackId), { status: 400 });
  }
});

test("assigned tracks prefer the same performer before truncating a compilation and can suggest a similar title", () => {
  const album = edition("new", Array(12).fill(title));
  for (const track of album.tracks) track.artist = "Another artist";
  album.tracks.at(-1).artist = artist;
  album.tracks[0].trackId = source.trackId;
  const [song] = matchSuggestions(report([assign()], [source], [album]));
  assert.equal(song.candidates.length, 8);
  assert.equal(song.candidates[0].trackId, "new12");
  assert.ok(!song.candidates.some((c) => c.trackId === source.trackId));
  const similar = edition("new", [title + " (Part One)"]);
  const [near] = matchSuggestions(report([assign()], [source], [similar]));
  assert.equal(near.candidates[0].reason, "Similar title");
});

test("no tracklist leaves a reviewable song until independent plays arrive or the user keeps it separate", () => {
  const other = { ...source, id: "p2", albumId: "second", trackId: "another" };
  const rows = [source, other];
  const rules = [assign(), assign(other, { id: "second-assignment" })];
  const data = report(rules, rows, []);
  const waiting = matchSuggestions(data);
  assert.equal(waiting.length, 2);
  assert.ok(
    waiting.every(
      (s) => !s.candidates.length && /tracklist/.test(s.noMatchReason),
    ),
  );
  assert.ok(data.rows.every((row) => !row.autoMatched));
  const separate = choose(data, null);
  const heard = {
    ...source,
    albumId: "new",
    trackId: "heard",
    id: "p3",
    archived: false,
  };
  const withPlay = report([separate, ...rules], [...rows, heard], []);
  const remaining = matchSuggestions(withPlay);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].candidates[0].trackId, "heard");
  assert.equal(matchSuggestions(report(rules, [...rows, heard], [])).length, 2);
});

test("assignments respect original concert evidence, new live metadata, and missing titles", () => {
  const decision = choose(report([assign()]), "new1");
  const old = edition("old");
  old.details.liveTrackIds = [source.trackId];
  const concert = edition();
  concert.details.live = true;
  for (const [row, lists] of [
    [{ ...source, album: "Tour (Live)" }, [edition()]],
    [source, [old, edition()]],
    [source, [concert]],
  ]) {
    const data = report([decision, assign(row)], [row], lists);
    const [item] = matchSuggestions(data);
    assert.deepEqual(item.candidates, []);
    assert.match(item.noMatchReason, /Live and studio/);
    assert.equal(data.rows[0].trackId, source.trackId);
  }
  const partial = { ...source, album: null, track: null, artist: null };
  const [missing] = matchSuggestions(report([assign(partial)], [partial]));
  assert.deepEqual(missing.candidates, []);
  assert.match(missing.noMatchReason, /title/);
});

test("a decision follows its assignment through undo and redo, never a new assignment, group or main edition", () => {
  const rule = assign();
  const choice = { ...choose(report([rule]), "new1"), id: "accept" };
  const history = [choice, rule];
  const undone = toggle(history, { id: rule.id, active: false });
  const replay = (history) =>
    report(
      readJournal({
        changes: JSON.parse(JSON.stringify(encodeJournal(history))),
      }).changes,
    );
  assert.equal(replay(undone).rows[0].albumId, source.albumId);
  const restored = replay(toggle(undone, { id: rule.id, active: true }));
  assert.equal(restored.rows[0].trackId, "new1");
  assert.equal(
    matchSuggestions(replay(toggle(history, { id: choice.id, active: false })))
      .length,
    1,
  );
  assert.equal(
    matchSuggestions(
      report([assign(source, { id: "replacement" }), ...history]),
    ).length,
    1,
  );
  const merge = {
    kind: "albums",
    sources: ["new"],
    target: "main",
    album: "Main",
  };
  const grouped = report([merge, ...history], [source], [edition("main")]);
  const [item] = matchSuggestions(grouped);
  assert.equal(item.target, "main");
  assert.equal(item.candidates[0].trackId, "main1");
  const approved = choose(grouped, "main1");
  assert.equal(
    report([approved, merge, ...history], [source], [edition("main")]).rows[0]
      .trackId,
    "main1",
  );
  // The same song and destination could already belong to an album group.
  const independent = report([
    choice,
    { ...merge, sources: ["old"], target: "new" },
  ]);
  assert.ok(
    independent.rows[0].autoMatched && !independent.rows[0].approvedMatch,
  );
});

test("one assignment batch keeps song decisions independent even with a shared target", () => {
  const second = {
    ...source,
    id: "p2",
    trackId: "second-song",
    track: "Another Song",
  };
  const rows = [source, second];
  const batch = {
    kind: "assignments",
    id: "batch",
    decisions: [assign(), assign(second)],
  };
  const lists = [edition("new", [title, second.track])];
  const queued = report([batch], rows, lists);
  const suggestions = matchSuggestions(queued);
  assert.equal(suggestions.length, 2);
  const decision = choose(queued, suggestions[0].candidates[0].trackId);
  assert.equal(decision.decisions[0].assignment, batch.id);
  const after = report([decision, batch], rows, lists);
  assert.deepEqual(
    matchSuggestions(after).map((s) => s.source),
    [suggestions[1].source],
  );
  const replacement = report(
    [decision, { ...batch, id: "later" }],
    rows,
    lists,
  );
  assert.equal(matchSuggestions(replacement).length, 2);
});

test("keep, typed credits and direct track selections bypass the assignment queue", () => {
  for (const options of [
    { keep: true },
    { target: 'wrapped:["Night Choir","New edition"]' },
    { trackId: "new1", track: title },
  ])
    assert.deepEqual(matchSuggestions(report([assign(source, options)])), []);
});

test("Add to Album supplies a reusable track even on an empty list, without certifying order", () => {
  const rule = assign();
  const another = {
    ...source,
    id: "p3",
    trackId: "third",
    track: "Evening Star",
  };
  const rows = [source, { ...source, id: "p2" }, another];
  const rules = [rule, assign(another, { id: "other" })];
  const data = report(rules, rows, []);
  const key = songKey(source);
  assert.deepEqual(matchTracks(data, { source: key }).tracks, []);
  const decision = { source: key, trackId: null, addToAlbum: true };
  const add = { ...matchChange(data, { decisions: [decision] }), id: "add" };
  assert.equal(add.count, 2);
  assert.match(add.label, /Added to album/);
  const history = [add, ...rules];
  const replay = (changes, editions = []) =>
    report(
      readJournal({
        changes: JSON.parse(JSON.stringify(encodeJournal(changes))),
      }).changes,
      rows,
      editions,
    );
  const saved = replay(history);
  assert.equal(saved.rows.length, 3);
  assert.deepEqual(
    matchSuggestions(saved).map((s) => s.source),
    [songKey(another)],
  );
  const added = saved.rows.filter((row) => songKey(row) === key);
  assert.equal(added.length, 2);
  assert.ok(
    added.every(
      (row) =>
        row.albumId === "new" &&
        row.trackId === source.trackId &&
        row.approvedMatch &&
        row.unmatchedEdition,
    ),
  );
  const tracks = (r) => destinations(r).get("new").tracks;
  assert.deepEqual(
    tracks(saved).map((t) => [t.title, t.added, t.number]),
    [[title, true, undefined]],
  );
  const options = matchTracks(saved, { source: songKey(another) }).tracks;
  assert.deepEqual(
    options.map((t) => [t.track, t.added]),
    [[title, true]],
  );
  const undo = toggle(history, { id: "add", active: false });
  assert.equal(tracks(replay(undo)).length, 0);
  assert.equal(matchSuggestions(replay(undo)).length, 2);
  assert.equal(
    tracks(replay(toggle(undo, { id: "add", active: true }))).length,
    1,
  );
  assert.equal(
    tracks(report([choose(data, null), ...rules], rows, [])).length,
    0,
  );
  assert.equal(
    tracks(replay([assign(source, { id: "reassigned" }), ...history])).length,
    0,
  );
  const scanned = replay(history, [edition("new", ["Opening"])]);
  assert.deepEqual(
    tracks(scanned).map((t) => t.title),
    ["Opening", title],
  );
  assert.equal(verifiedEdition(scanned, "new", scanned.rows), false);
  const restored = replay(history, [edition("new", ["Opening", title])]);
  assert.deepEqual(
    tracks(restored).map((t) => [t.title, t.number]),
    [
      ["Opening", 1],
      [title, 2],
    ],
  );
  assert.equal(matchSuggestions(restored).length, 1);
  assert.equal(tracks(replay(history)).length, 1);
  for (const invalid of [
    { addToAlbum: 1 },
    { trackId: "new1" },
    { manual: true },
    { allowPerformanceChange: true },
    { source: "invalid" },
  ])
    assert.throws(
      () => matchChange(data, { decisions: [{ ...decision, ...invalid }] }),
      { status: 400 },
    );
  assert.throws(() => matchChange(saved, { decisions: [decision] }), {
    status: 400,
  });
});

test("a grouped song can be added as a distinct bonus recording without changing the main disc", () => {
  const group = {
    kind: "albums",
    sources: ["old"],
    target: "new",
    album: "New edition",
  };
  const main = edition("new", ["Winter Light"]);
  const data = report([group], [source], [main]);
  const add = matchChange(data, {
    decisions: [{ source: songKey(source), trackId: null, addToAlbum: true }],
  });
  const saved = report([add, group], [source], [main]);
  assert.equal(matchSuggestions(saved).length, 0);
  assert.deepEqual(
    destinations(saved)
      .get("new")
      .tracks.map((t) => t.title),
    ["Winter Light", title],
  );
  assert.equal(saved.rows[0].trackId, source.trackId);
  assert.equal(main.tracks.length, 1);
  assert.ok(saved.rows[0].unmatchedEdition);
});
