import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCorrections,
  createAdmin,
  readCorrections,
} from "../server/admin.mjs";
import { prepare } from "../server/core.mjs";
import { verifiedEdition } from "../server/records.mjs";
import { submit } from "./admin-storage.mjs";

const old = "core/11",
  current = "core/22",
  unplayed = "core/33",
  other = "core/44";
const artist = "Night Choir";
function demo(t) {
  const catalog = new Map([
    [old, { album: "Old pressing", artist, inLibrary: false }],
    [current, { album: "New pressing", artist, inLibrary: true }],
    [unplayed, { album: "Quiet Hours", artist: "Moon Trio", inLibrary: true }],
    [other, { album: "Compilation", artist, inLibrary: true }],
  ]);
  const edition = (...titles) => ({
    source: "Loom",
    verified: "2025-01-01",
    expected: titles.length,
    tracks: titles.map(([trackId, title], i) => ({
      disc: 1,
      number: i + 1,
      trackId,
      title,
    })),
  });
  const tracklists = new Map([
    [current, edition(["core/221", "Arrival"], ["core/222", "Departure"])],
    [unplayed, edition(["core/331", "North Window [Edit]"])],
  ]);
  const play = (id, albumId, trackId, track, profile = "Alex") => ({
    id: String(id),
    at: new Date(Date.UTC(2025, 5, id, 12)).toISOString(),
    albumId,
    trackId,
    track,
    album: catalog.get(albumId)?.album ?? "Unknown album",
    artist: catalog.get(albumId)?.artist ?? "Unknown artist",
    profile,
    profileId: "listener-" + profile,
    sourceScope: "private-" + profile,
    seconds: 125,
    source: "Loom",
    archived: albumId === old,
  });
  const rows = [
    play(1, old, "core/111", "Arrival"),
    play(2, old, "core/111", "Arrival", "Sam"),
    play(3, old, "core/112", "Departure"),
    play(4, current, "core/221", "Arrival"),
    play(5, current, "core/229", "Finale"),
    play(6, null, "core/661", "Floating"),
    // Same track key on a different album must stay separate.
    play(7, other, "core/111", "Arrival"),
  ];
  const report = async () => {
    const state = await readCorrections(null);
    return prepare({
      catalog,
      tracklists,
      asOf: "2026-01-01",
      correctionVersion: state.version,
      rows: applyCorrections(rows, state, tracklists),
    });
  };
  const handle = createAdmin({ demo: true, report, invalidate() {} });
  const overview = () => submit(handle, { action: "overview" });
  const send = async (action, params = {}, status = 200) => {
    const { version, revision } = await overview();
    return submit(handle, { action, version, revision, ...params }, status);
  };
  const tracks = (filter, search = "") =>
    send("tracks", { filter, search, page: 1 });
  const destinations = (search) => send("destinations", { search, page: 1 });
  t.after(async () => {
    for (const _ of (await overview()).changes.filter((c) => c.active))
      await send("undo");
  });
  return { rows, report, overview, send, tracks, destinations };
}

test("track review counts songs and plays, filters reasons and searches unplayed library tracks", async (t) => {
  const { overview, tracks, destinations } = demo(t);
  assert.deepEqual((await overview()).review, { songs: 4, plays: 5 });
  const queue = await tracks("review");
  assert.equal(queue.total, 4);
  assert.equal(queue.plays, 5);
  assert.equal((await tracks("archive")).total, 2);
  assert.equal((await tracks("metadata")).tracks[0].track, "Floating");
  assert.equal((await tracks("mismatch")).tracks[0].track, "Finale");
  assert.equal((await tracks("mapped")).total, 0);
  assert.equal((await tracks("all", "ArRiVal")).total, 3);
  const [song] = (await tracks("review", "ArRiVal")).tracks;
  assert.deepEqual(song.reasons, ["archive"]);
  assert.equal(song.count, 2);
  assert.equal(song.first, "2025-06-01");
  assert.equal(song.last, "2025-06-02");
  assert.equal(song.mapped, false);
  assert.doesNotMatch(JSON.stringify(queue), /sourceScope|private-|listener-/);
  for (const search of ["[eDit", "trio", "Quiet Hou", "Trio Window"]) {
    const result = await destinations(search);
    assert.equal(result.total, 1);
    const [target] = result.albums;
    assert.equal(target.id, unplayed);
    assert.equal(target.count, 0);
    assert.equal(target.library, true);
    assert.equal(target.tracks[0].id, "core/331");
  }
});

test("review counts each song once across pages and overlapping reasons", async (t) => {
  const { rows, overview, tracks, send } = demo(t);
  rows[2].artist = "Unknown artist";
  rows[5].album = "Concert";
  rows[5].artist = artist; // valid labels with no Roon album ID
  for (let i = 1; i <= 25; i++) {
    rows.push({
      ...rows[2],
      id: "extra-" + i,
      trackId: "core/90" + i,
      track: "Intro " + i,
    });
  }
  const first = await tracks("review");
  assert.deepEqual((await overview()).review, { songs: 28, plays: 29 });
  const songs = [...first.tracks];
  assert.ok(first.pages > 1);
  for (let page = 2; page <= first.pages; page++) {
    const next = await send("tracks", { filter: "review", page });
    assert.equal(next.plays, 29);
    songs.push(...next.tracks);
  }
  assert.equal(new Set(songs.map((song) => song.id)).size, 28);
  assert.equal(songs.length, 28);
  assert.equal((await tracks("metadata")).total, 26);
});

test("linking a source song preserves play evidence and covers future listens on the same edition", async (t) => {
  const { rows, report, overview, send, tracks, destinations } = demo(t);
  const raw = structuredClone(rows);
  const initial = await report();
  const before = await overview();
  const [song] = (await tracks("review", "Arrival")).tracks;
  const [album] = (await destinations("New pressing")).albums;
  const change = {
    kind: "track",
    source: song.id,
    artist,
    target: album.id,
    trackId: album.tracks.find((s) => s.title === "Arrival").id,
  };
  const preview = await send("preview", { change });
  assert.equal(preview.count, 2);
  assert.deepEqual(await overview(), before);
  await send("apply", { change, revision: "stale" }, 409);
  assert.deepEqual(await send("apply", { change }), { ok: true });
  await send("apply", { change, version: before.version }, 409);
  const after = await overview();
  assert.deepEqual(after.review, { songs: 3, plays: 3 });
  assert.equal(after.changes[0].label, preview.label);
  const mapped = await tracks("mapped", "Old pressing");
  assert.equal(mapped.plays, 2);
  assert.equal(mapped.tracks[0].id, song.id);
  assert.equal(mapped.tracks[0].album, "New pressing");
  assert.doesNotMatch(JSON.stringify(mapped), /sourceScope|private-|listener-/);
  const saved = await report();
  assert.deepEqual(saved.rows.slice(2), initial.rows.slice(2));
  const evidence = ({ id, at, seconds, profile, archived }) => [
    id,
    at,
    seconds,
    profile,
    archived,
  ];
  assert.deepEqual(saved.rows.map(evidence), initial.rows.map(evidence));
  assert.ok(verifiedEdition(saved, current, saved.rows.slice(0, 2)));
  assert.deepEqual(rows, raw);
  rows.push({ ...rows[0], id: "8", at: "2025-06-08T12:00:00Z" });
  assert.equal((await report()).rows.at(-1).trackId, "core/221");
  assert.equal((await tracks("mapped")).plays, 3);
  await send("undo");
  assert.equal((await report()).rows.at(-1).trackId, "core/111");
  assert.deepEqual((await report()).rows.slice(0, 7), initial.rows);
});

test("choosing only an album cannot verify a run on its unplayed track", async (t) => {
  const { report, send, tracks } = demo(t);
  const [song] = (await tracks("metadata")).tracks;
  const change = {
    kind: "track",
    source: song.id,
    target: unplayed,
    artist: "Moon Trio",
  };
  await send("apply", { change });
  const saved = await report();
  const play = saved.rows[5];
  assert.equal(play.albumId, unplayed);
  assert.equal(play.album, "Quiet Hours");
  assert.equal(play.artist, "Moon Trio");
  assert.equal(play.trackId, "core/661");
  assert.ok(!verifiedEdition(saved, unplayed, [play]));
});

test("keeping the original clears review without fabricating a match and can be revised or undone", async (t) => {
  const { report, overview, send, tracks } = demo(t);
  const original = (await report()).rows[5];
  const [song] = (await tracks("metadata")).tracks;
  const keep = { kind: "track", source: song.id, keep: true };
  await send("apply", { change: keep });
  assert.equal((await tracks("review", "Floating")).total, 0);
  const [kept] = (await tracks("mapped", "Floating")).tracks;
  assert.equal(kept.mapped, true);
  assert.equal(kept.artist, original.artist);
  assert.equal(kept.album, original.album);
  const change = {
    kind: "track",
    source: kept.id,
    artist: "The Trio",
    album: "Nightfall",
  };
  await send("apply", { change });
  const corrected = (await report()).rows[5];
  assert.equal(corrected.artist, change.artist);
  assert.equal(corrected.album, change.album);
  assert.equal(corrected.trackId, original.trackId);
  assert.equal((await tracks("mapped", "nightfall")).total, 1);
  await send("undo");
  assert.equal((await report()).rows[5].album, original.album);
  assert.equal((await tracks("mapped")).total, 1);
  await send("undo");
  assert.deepEqual((await report()).rows[5], original);
  assert.equal((await overview()).review.songs, 4);
});

test("invalid track corrections and malformed searches leave the queue untouched", async (t) => {
  const { overview, send, tracks } = demo(t);
  const before = await overview();
  const [song] = (await tracks("metadata")).tracks;
  const link = { kind: "track", source: song.id, target: current, artist };
  for (const change of [
    { ...link, source: "not-a-source" },
    { ...link, target: "missing-album" },
    { ...link, trackId: "core/331" }, // real track from another edition
    { ...link, trackId: "core/404" },
    { ...link, artist: " " },
    { ...link, keep: true },
    { ...link, album: "Conflicting title" },
    { ...link, trackId: "core/229" }, // heard, absent from verified edition
    { kind: "track", source: song.id, artist, album: " " },
    { kind: "track", source: song.id, keep: false },
  ]) {
    await send("preview", { change }, 400);
    await send("apply", { change }, 400);
  }
  await send("tracks", { filter: "bogus", search: "", page: 1 }, 400);
  await send("destinations", { search: [], page: 1 }, 400);
  await send("tracks", { revision: "stale" }, 409);
  await send("destinations", { version: before.version - 1 }, 409);
  assert.deepEqual(await overview(), before);
});

test("profile changes and whole album groups compose with explicit track choices in undo order", async (t) => {
  const { report, send, tracks } = demo(t);
  const apply = (change) => send("apply", { change });
  const initial = await report();
  await apply({ kind: "profile", ids: ["3"], target: "Sam" });
  await apply({ kind: "albums", sources: [old], target: current });
  const [song] = (await tracks("mismatch", "Departure")).tracks;
  assert.equal(song.count, 1);
  assert.ok((await report()).rows[2].unmatchedEdition);
  await apply({
    kind: "track",
    source: song.id,
    target: current,
    artist,
    trackId: "core/222",
  });
  const corrected = await report();
  assert.equal(corrected.rows[2].profile, "Sam");
  assert.ok(verifiedEdition(corrected, current, [corrected.rows[2]]));
  assert.ok(corrected.rows[0].unmatchedEdition);
  await apply({ kind: "albums", sources: [current], target: other });
  assert.equal((await report()).rows[2].albumId, other);
  await send("undo");
  assert.deepEqual((await report()).rows, corrected.rows);
  await send("undo");
  assert.ok((await report()).rows[2].unmatchedEdition);
  await send("undo");
  assert.equal((await report()).rows[2].profile, "Sam");
  await send("undo");
  assert.deepEqual((await report()).rows, initial.rows);
});
