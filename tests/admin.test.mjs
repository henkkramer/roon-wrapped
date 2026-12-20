import assert from "node:assert/strict";
import { submit } from "./admin-storage.mjs";
import test from "node:test";
import {
  applyCorrections,
  createAdmin,
  readCorrections,
} from "../server/admin.mjs";
import { albumKey, prepare } from "../server/core.mjs";
import { verifiedEdition } from "../server/records.mjs";

const play = (id, albumId, profile = "Alex", number = 1) => ({
  id: String(id),
  albumId,
  album: albumId || "No edition",
  artist: "The Ensemble",
  track: number === 1 ? "Arrival" : "Departure",
  trackId: albumId + "-" + number,
  profile,
  profileId: "listener-" + profile,
  seconds: 35,
  at: new Date(Date.UTC(2025, 5, id, 12)).toISOString(),
  sourceScope: "private",
  image: "cover-" + albumId,
});

const edition = (key) => ({
  key,
  verified: "2025-01-01",
  expected: 2,
  tracks: [1, 2].map((number) => ({
    disc: 1,
    number,
    title: play(number, key, "Alex", number).track,
    trackId: key + "-" + number,
  })),
});

function demo(rows) {
  const report = async () => {
    const corrections = await readCorrections(null);
    return prepare({
      asOf: "2026-01-01",
      correctionVersion: corrections.version,
      rows: applyCorrections(
        rows,
        corrections,
        ["A", "B", "C", "D"].map(edition),
      ),
    });
  };
  const handle = createAdmin({ demo: true, report, invalidate() {} });
  return { report, request: (input, status) => submit(handle, input, status) };
}

const current = ({ version, revision }) => ({ version, revision });

test("corrections use a same-origin JSON POST, with no login and no raw storage errors", async () => {
  const handle = createAdmin({
    report: () => {
      throw Error("sensitive database detail");
    },
  });
  const body = { action: "overview" };
  await submit(handle, body, 405, {}, "GET");
  for (const headers of [
    { "content-type": "text/plain" },
    { "x-wrapped-admin": undefined, "x-wrapped": "household" },
    { "sec-fetch-site": "cross-site" },
    { origin: "https://elsewhere.example" },
  ])
    await submit(handle, body, 403, headers);
  const error = await submit(handle, body, 503);
  assert.doesNotMatch(error.error, /sensitive/);
});

test("album correction never infers a playthrough from a title, an incomplete list or mismatched order", () => {
  const raw = [play(1, "A"), play(2, "A", "Alex", 2)];
  const change = {
    kind: "albums",
    sources: ["A"],
    target: "B",
    album: "B",
    image: null,
  };
  const link = (source) => {
    const tracklists = new Map([
      ["A", source],
      ["B", edition("B")],
    ]);
    const grouped = applyCorrections(raw, { changes: [change] }, tracklists);
    assert.deepEqual(grouped.map(albumKey), ["B", "B"]);
    assert.ok(grouped.every((r) => r.grouped));
    for (const row of grouped)
      assert.equal(!!row.unmatchedEdition, row.trackId.startsWith("A-"));
    return verifiedEdition({ tracklists }, "B", grouped);
  };
  assert.ok(link(edition("A")));
  assert.ok(!link(undefined));
  assert.ok(!link({ ...edition("A"), verified: null }));
  assert.ok(!link({ ...edition("A"), expected: 3 }));
  const mismatched = edition("A");
  mismatched.tracks[1].title = "Other";
  assert.ok(!link(mismatched));
  const reversed = edition("A");
  reversed.tracks.reverse();
  assert.ok(!link(reversed));
  assert.deepEqual(raw, [play(1, "A"), play(2, "A", "Alex", 2)]);
});

test("play search uses local dates, literal words and stable pages without exposing private row metadata", async () => {
  const rows = Array.from({ length: 52 }, (_, i) => play(i + 1, "A"));
  rows[0].track = "Song [2022]";
  rows[0].album = "Bright Lights";
  rows[0].archived = true;
  rows.push(play(53, "B", "Sam"));
  const { request } = demo(rows);
  const info = await request({ action: "overview" });
  const query = { action: "plays", profile: "Alex" };
  const first = await request(query);
  assert.equal(first.pageSize, 50);
  assert.equal(first.total, 52);
  assert.equal(first.pages, 2);
  assert.equal(first.revision, info.revision);
  assert.equal(first.plays[0].id, "52");
  const second = await request({ ...query, page: 2 });
  assert.deepEqual(
    second.plays.map((r) => r.id),
    ["2", "1"],
  );
  assert.equal(second.plays[1].archived, true);
  assert.ok(!("sourceScope" in second.plays[1]));
  for (const search of ["[202", "EnseMble", "bright ligHts"]) {
    const found = await request({
      ...query,
      search,
      from: "2025-06-01",
      to: "2025-06-01",
    });
    assert.equal(found.total, 1);
  }
  for (const params of [
    { page: -1 },
    { from: "2025-02-29" },
    { to: "2025-01-01", from: "2025-06-01" },
    { profile: "Unknown" },
  ])
    await request({ ...query, ...params }, 400);
});

test("previews, assignment, grouping future plays and undo keep source events intact", async () => {
  const rows = [
    play(1, "A"),
    { ...play(2, "B", "Sam"), archived: true },
    play(3, "C", "Sam"),
    play(4, "D", "Sam"),
  ];
  const initial = structuredClone(rows);
  const { request, report } = demo(rows);
  const overview = () => request({ action: "overview" });
  const send = async (action, change) =>
    request({ action, ...current(await overview()), change });
  const begin = await overview();
  const group = { kind: "albums", sources: ["A", "B"], target: "C" };
  const move = { kind: "profile", ids: ["1"], target: "Sam" };
  for (const change of [
    { ...group, target: "A" },
    { ...group, sources: ["A", "A"] },
    { ...group, sources: ["ghost"] },
    { ...move, ids: [] },
    { ...move, ids: ["1", "1"] },
    { ...move, ids: ["1", "ghost"] },
    { ...move, target: "Alex" },
    { ...move, target: "Unknown" },
    { kind: "other", ids: ["1"], target: "Sam" },
  ])
    await request({ action: "apply", ...current(begin), change }, 400);
  const preview = await send("preview", group);
  assert.equal(preview.count, 2);
  assert.deepEqual(await overview(), begin);
  await request(
    { action: "apply", ...current(begin), revision: "stale", change: group },
    409,
  );
  await send("apply", group);
  await request({ action: "undo", ...current(begin) }, 409);
  assert.deepEqual(
    (await overview()).albums.map((a) => [a.id, a.count]),
    [
      ["C", 3],
      ["D", 1],
    ],
  );
  await send("apply", { kind: "albums", sources: ["C"], target: "D" });
  await send("apply", move);
  const state = await overview();
  assert.equal(state.changes.length, 3);
  assert.deepEqual(Object.keys(state.changes[0]).sort(), [
    "active",
    "at",
    "count",
    "id",
    "keywords",
    "kind",
    "label",
  ]);
  assert.deepEqual(state.profiles, ["Alex", "Sam"]);
  assert.equal((await request({ action: "plays", profile: "Alex" })).total, 0);
  assert.deepEqual(rows, initial);
  const grouped = (await report()).rows;
  assert.ok(
    grouped.every(
      (r) => r.albumId === "D" && r.trackId === "D-1" && r.image === "cover-D",
    ),
  );
  assert.ok(grouped[1].archived);
  assert.equal(grouped[0].profileId, "listener-Sam");
  await send("apply", { kind: "profile", ids: ["1"], target: "Alex" });
  assert.equal((await report()).rows[0].profileId, "listener-Alex");
  await send("undo");
  rows.push(play(5, "A"));
  const future = (await report()).rows.at(-1);
  assert.equal(future.albumId, "D");
  assert.equal(future.profile, "Alex");
  await send("undo");
  assert.equal((await report()).rows[0].profile, "Alex");
  await send("undo");
  assert.equal((await report()).rows[0].albumId, "C");
  await send("undo");
  assert.equal((await report()).rows[0].albumId, "A");
  const final = await overview();
  assert.equal(final.version, begin.version + 8);
  assert.equal(final.changes.length, 4);
  assert.ok(final.changes.every((c) => !c.active));
  await request({ action: "undo", ...current(final) }, 400);
});

test("a listener correction follows only a uniquely re-keyed play and resolves a listener rename", async () => {
  const old = { ...play(1, "A"), source: "Loom", archived: true };
  const listener = play(5, "C", "Sam");
  const originalTwin = play(2, "A");
  const rows = [
    old,
    listener,
    originalTwin,
    { ...originalTwin, id: "twin" },
    { ...play(3, "B"), seconds: null },
  ];
  const { request, report } = demo(rows);
  const overview = () => request({ action: "overview" });
  const move = { kind: "profile", ids: ["3", "2", "1"], target: "Sam" };
  await request({
    action: "apply",
    ...current(await overview()),
    change: move,
  });
  const corrections = await readCorrections(null);
  const saved = corrections.changes[0];
  // Use the source's end time, not the estimated start from prepare().
  assert.deepEqual(JSON.parse(saved.moments[saved.ids.indexOf("1")]), [
    old.sourceScope,
    old.at,
    old.seconds,
  ]);
  assert.equal(saved.moments[saved.ids.indexOf("2")], null);
  assert.equal(saved.moments[saved.ids.indexOf("3")], null);
  const moved = { ...old, id: "new", trackId: "B-1", archived: false };
  const target = { ...listener, profile: "Taylor" };
  rows.splice(0, rows.length, moved, target);
  const changed = await report();
  assert.equal(changed.rows[0].profile, "Taylor");
  assert.equal(changed.rows[0].profileId, listener.profileId);
  assert.equal(changed.rows[0].trackId, "B-1");
  assert.equal(changed.rows[0].id, "new");
  const state = await overview();
  assert.deepEqual(state.profiles, ["Alex", "Taylor"]);
  assert.doesNotMatch(JSON.stringify(state), /moments|private|sourceScope/);
  const find = (...candidates) =>
    applyCorrections(candidates, corrections).map((r) => r.profile);
  assert.equal(find(moved, target, { ...listener, id: "other" })[0], "Sam");
  const legacy = { changes: [{ ...saved, moments: undefined }] };
  assert.equal(applyCorrections([old], legacy)[0].profile, "Sam");
  assert.equal(applyCorrections([moved], legacy)[0].profile, "Alex");
  assert.deepEqual(find({ ...old, seconds: 10 }, moved), ["Sam", "Alex"]);
  assert.deepEqual(find(moved, { ...moved, id: "another" }), ["Alex", "Alex"]);
  for (const other of [
    { ...moved, sourceScope: "different" },
    { ...moved, seconds: 34 },
    { ...moved, at: play(4, "A").at },
    { ...originalTwin, id: "new-twin" },
  ])
    assert.deepEqual(find(other), ["Alex"]);
  await request({ action: "undo", ...current(state) });
  assert.equal((await report()).rows[0].profile, "Alex");
});
