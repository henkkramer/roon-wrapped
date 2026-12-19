import test from "node:test";
import assert from "node:assert/strict";
import {
  createAdmin,
  readCorrections,
  applyCorrections,
} from "../server/admin.mjs";
import { prepare, query } from "../server/analytics.mjs";
import { listGenres, withGenres } from "../server/genre-review.mjs";
import { rememberSong, listSongs } from "../server/track-review.mjs";
import { submit } from "./admin-storage.mjs";
const make = (id, albumId, genre = "Unknown") => ({
  id: String(id),
  trackId: "song-" + id,
  track: "Song " + id,
  albumId,
  artist: "Mara",
  album: "Album " + albumId,
  genre,
  at: "2025-01-21T11:00:00Z",
  seconds: 20,
  profile: "Lee",
  source: "Loom",
});
const apply = (rows, changes, info) =>
  applyCorrections(rows, { changes }, [], info);
test("each missing album has a specific lookup reason and only appears once", () => {
  const data = {
    rows: [
      make(1, "a"),
      make(2, "a"),
      make(3, "b"),
      make(4, "c"),
      make(5, "d"),
      make(6, null),
      make(7, "f", "Jazz"),
      { ...make(8, "g"), archived: true },
    ],
    genreChecks: new Map([
      ["a", null],
      ["b", 0],
      ["c", 0],
      ["d", 0],
      ["g", 0],
    ]),
    genreStatus: new Map([
      ["b", "failed"],
      ["c", "empty"],
      ["d", "legacy"],
    ]),
  };
  const all = listGenres(data, {});
  assert.equal(all.albums.length, 6);
  assert.equal(all.plays, 7);
  assert.deepEqual(all.genres, ["Jazz"]);
  for (const [filter, n] of Object.entries({
    empty: 1,
    failed: 1,
    pending: 2,
    legacy: 1,
    unlinked: 2,
  })) {
    const found = listGenres(data, { filter });
    assert.equal(found.plays, n);
    assert.ok(
      found.albums.every((a) => a.reason?.length && a.filter === filter),
    );
  }
  assert.equal(
    listGenres(data, { filter: "failed", search: "MARA album B" }).plays,
    1,
  );
  assert.throws(() => listGenres(data, { filter: "bogus" }));
});
test("prefer Roon on the source, then tags of the grouped edition, then local fallback", () => {
  const rows = [make(1, "s"), make(2, "s", "Folk"), make(3, "t"), make(4, "u")];
  const changes = [
    { kind: "genre", target: "t", genre: "Pop" },
    { kind: "albums", sources: ["s"], target: "t", album: "Target" },
  ];
  const info = new Map([["t", { genres: ["Jazz", "Latin"] }]]);
  const result = apply(rows, changes, info);
  assert.deepEqual(
    result.map((r) => r.genre),
    ["Jazz", "Folk", "Jazz", "Unknown"],
  );
  assert.deepEqual(result[0].genres, ["Jazz", "Latin"]);
  assert.deepEqual(
    apply(rows, changes).map((r) => r.genre),
    ["Pop", "Folk", "Pop", "Unknown"],
  );
  assert.equal(withGenres([make(1, "t")], [], info)[0].genre, "Jazz");
  assert.equal(rows[0].genre, "Unknown");
});
test("genre preview, apply and undo preserve imported plays and defer to a later Roon tag", async () => {
  const rows = [
    make(1, "a"),
    make(2, "a", "Jazz"),
    make(3, "a"),
    make(4, "c", "Folk"),
  ];
  const report = async () => {
    const state = await readCorrections(null);
    return prepare({
      asOf: "2025-12-01",
      rows: apply(rows, state.changes),
      correctionVersion: state.version,
    });
  };
  const admin = createAdmin({ report, demo: true, invalidate() {} });
  const run = async (action, body = {}, status = 200) => {
    const { revision, version } = await submit(admin, { action: "overview" });
    return submit(admin, { action, version, revision, ...body }, status);
  };
  const change = { kind: "genre", target: "a", genre: "  Art Pop " };
  for (const genre of ["", " Unknown ", "x".repeat(81), null, 45])
    await run("apply", { change: { ...change, genre } }, 400);
  await run("apply", { change: { ...change, target: "c" } }, 400);
  assert.equal((await run("preview", { change })).count, 2);
  assert.equal((await run("genres")).plays, 2);
  await run("apply", { change });
  assert.equal((await run("genres")).plays, 0);
  const updated = await report();
  assert.equal(query(updated, { year: "all", genre: "Art Pop" }).count, 2);
  assert.equal(updated.rows[0].genreOverride, true);
  assert.equal(updated.rows[1].genre, "Jazz");
  rows[0] = { ...rows[0], genre: "Indie" };
  assert.equal((await report()).rows[0].genre, "Indie");
  await run("undo");
  assert.equal((await run("genres")).plays, 1);
  assert.equal(rows[2].genre, "Unknown");
});
test("a remapped archive entry remains distinct from the current library song and follows its original edition", () => {
  const source = { ...make(1, "old"), archived: true };
  const destination = make(2, "now");
  const linked = rememberSong(source, {
    ...source,
    trackId: destination.trackId,
    albumId: "now",
    relinked: true,
  });
  const songs = listSongs({ rows: [linked, destination] }, { filter: "all" });
  assert.equal(songs.tracks.length, 2);
  const id = songs.tracks.find((t) => t.original).id;
  const change = {
    kind: "track",
    source: id,
    album: "New",
    target: "new",
    artist: "Soloist",
  };
  assert.deepEqual(
    apply([linked, destination], [change]).map((r) => r.artist),
    ["Soloist", "Mara"],
  );
  assert.equal(apply([source], [change])[0].artist, "Soloist");
});
