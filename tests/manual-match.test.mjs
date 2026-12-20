import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeJournal,
  readJournal,
  toggle,
} from "../server/change-history.mjs";
import { projectLibrary } from "../server/corrections.mjs";
import { verifiedEdition } from "../server/records.mjs";
import { SubmissionError } from "../server/submission.mjs";
import {
  matchChange,
  matchSuggestions,
  matchTracks,
  pendingAssigned,
} from "../server/track-links.mjs";
import { songKey } from "../server/track-review.mjs";

const play = {
  id: "p1",
  trackId: "original",
  track: "Night Ferry",
  artist: "Moon Trio",
  albumId: "saved",
  album: "Harbour Lights",
  profile: "Listener A",
  archived: true,
  seconds: 214,
};
const source = songKey(play);
const link = {
  id: "link",
  kind: "track",
  source,
  target: "expanded",
  album: "Harbour Lights (Expanded)",
  artist: play.artist,
  albumOnly: true,
};
const studio = { source, trackId: "opening", manual: true };
const concert = {
  source,
  trackId: "encore",
  manual: true,
  allowPerformanceChange: true,
};
function report(
  history = [link],
  { liveSource = false, liveOpening = false } = {},
) {
  const tracks = [
    {
      trackId: studio.trackId,
      title: "Overture",
      disc: 1,
      number: 1,
      isLive: liveOpening,
    },
    {
      trackId: concert.trackId,
      title: play.track + " (Live)",
      disc: 2,
      number: 1,
    },
  ];
  const tracklists = new Map([
    [
      link.target,
      { verified: true, expected: 2, tracks, details: { artist: play.artist } },
    ],
    [
      "other",
      {
        verified: true,
        expected: 1,
        tracks: [{ ...tracks[0], trackId: "foreign" }],
      },
    ],
  ]);
  if (liveSource)
    tracklists.set(play.albumId, { details: { liveTrackIds: [play.trackId] } });
  const rows = [play, { ...play, id: "p2", profile: "Listener B" }];
  const { changes } = readJournal({
    changes: JSON.parse(JSON.stringify(encodeJournal(history))),
  });
  return projectLibrary({ rows, tracklists }, changes);
}
const choose = (data, ...decisions) =>
  matchChange(data, { kind: "matches", decisions });

test("the manual picker includes unsuggested tracks on both discs and flags conflicting performances", () => {
  const data = report();
  assert.deepEqual(matchSuggestions(data)[0].candidates, []);
  const { tracks } = matchTracks(data, { source });
  assert.deepEqual(
    tracks.map((t) => [
      t.trackId,
      t.track,
      t.artist,
      t.disc,
      t.number,
      t.performanceMismatch,
    ]),
    [
      [studio.trackId, "Overture", play.artist, 1, 1, false],
      [concert.trackId, "Night Ferry (Live)", play.artist, 2, 1, true],
    ],
  );
  assert.doesNotMatch(JSON.stringify(tracks), /Listener|profile|foreign/);
  const fromConcert = matchTracks(report([link], { liveSource: true }), {
    source,
  });
  assert.deepEqual(
    fromConcert.tracks.map((t) => t.performanceMismatch),
    [true, false],
  );
});

test("an unsuggested track requires a manual decision and does not verify album order", () => {
  const data = report();
  assert.throws(
    () => choose(data, { source, trackId: studio.trackId }),
    SubmissionError,
  );
  const approval = choose(data, studio);
  assert.equal(approval.count, 2);
  const saved = report([approval, link]);
  assert.deepEqual(matchSuggestions(saved), []);
  assert.equal(saved.rows.length, 2);
  assert.ok(
    saved.rows.every(
      (r) =>
        r.approvedMatch && r.unmatchedEdition && r.trackId === studio.trackId,
    ),
  );
  assert.equal(verifiedEdition(saved, link.target, saved.rows), false);
  // A normal manual choice cannot override a new live flag on refresh.
  const changed = report([approval, link], { liveOpening: true });
  assert.ok(changed.rows.every(pendingAssigned));
});

test("crossing the live and studio boundary requires explicit consent in both directions", () => {
  const data = report();
  for (const decision of [
    { source, trackId: concert.trackId },
    { source, trackId: concert.trackId, allowPerformanceChange: true },
    { source, trackId: concert.trackId, manual: true },
    { ...concert, allowPerformanceChange: false },
    { ...concert, allowPerformanceChange: "true" },
  ])
    assert.throws(() => choose(data, decision), SubmissionError);
  const fromConcert = report([link], { liveSource: true });
  assert.throws(() => choose(fromConcert, studio), SubmissionError);
  assert.equal(
    choose(fromConcert, { ...studio, allowPerformanceChange: true }).count,
    2,
  );
  assert.deepEqual(matchSuggestions(data)[0].candidates, []);
});

test("an explicit override survives a journal reload, undo restores the safeguards and redo restores the choice", () => {
  const approval = { ...choose(report(), concert), id: "override" };
  const history = [approval, link];
  const undone = toggle(history, { id: approval.id, active: false });
  const restored = toggle(undone, { id: approval.id, active: true });
  for (const saved of [report(history), report(restored)]) {
    assert.deepEqual(matchSuggestions(saved), []);
    assert.equal(verifiedEdition(saved, link.target, saved.rows), false);
    for (const row of saved.rows) {
      assert.equal(row.trackId, concert.trackId);
      assert.equal(row.recordingId, play.trackId);
      assert.equal(songKey(row), source);
      assert.equal(row.seconds, play.seconds);
      assert.ok(row.approvedMatch && row.unmatchedEdition);
    }
    assert.throws(() => choose(saved, concert), SubmissionError);
  }
  const reset = report(undone);
  assert.ok(
    reset.rows.every(
      (row) => row.trackId === play.trackId && pendingAssigned(row),
    ),
  );
  assert.deepEqual(matchSuggestions(reset)[0].candidates, []);
  assert.throws(
    () => choose(reset, { source, trackId: concert.trackId, manual: true }),
    SubmissionError,
  );
  const replaced = report([{ ...link, id: "new-link" }, ...history]);
  assert.ok(replaced.rows.every(pendingAssigned));
});

test("manual matches reject unknown, unrelated and repeated choices", () => {
  const data = report();
  assert.throws(() => matchTracks(data, { source: "bogus" }), SubmissionError);
  for (const decisions of [
    [{ ...studio, source: "bogus" }],
    [{ ...studio, manual: "true" }],
    [{ ...studio, allowPerformanceChange: true }],
    [{ ...studio, trackId: null }],
    [{ ...studio, trackId: "not-found" }],
    [{ ...concert, trackId: "foreign" }],
    [studio, concert],
  ])
    assert.throws(() => choose(data, ...decisions), SubmissionError);
  assert.ok(data.rows.every(pendingAssigned));
});
