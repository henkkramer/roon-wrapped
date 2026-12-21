import test from "node:test";
import assert from "node:assert/strict";
import { prepare } from "../server/core.mjs";
import { snapshotStore, snapshots } from "../server/snapshots.mjs";
import { batch } from "./crates-fixture.mjs";

const data = (rows) => prepare({ asOf: "2024-12-29", rows });
const view = { profile: "Alex", year: "2024", genre: "Jazz" };
const save = async (store, d, filters = view) =>
  (await snapshots(store, d, filters, { action: "save", revision: d.revision }))
    .items[0].id;
const query = (store, d, before, after, extra = {}) =>
  snapshots(store, d, view, { action: "compare", before, after, ...extra });
test("141 snapshots reconcile moves, returning IDs, credit edits and unseen songs exactly", async () => {
  const store = snapshotStore();
  const records = batch("Glass", "2024-04-04", [1, 2, 3, 4, 5, 6]);
  records[4].profile = "Sam";
  records[5].genre = "Classical";
  const a = data(records);
  const b = data([
    { ...records[0], artist: "New artist", track: "Revised", profile: "Sam" },
    { ...records[1], archived: true },
    { ...records[2], genre: "Indie" },
    { ...records[4], profile: "Alex" },
    { ...records[5], genre: "Jazz", seconds: null },
    ...batch("Cobalt", "2024-05-01", [1]),
  ]);
  const before = await save(store, a);
  const after = await save(store, b);
  const result = await query(store, b, before, after);
  assert.deepEqual(result.totals, { entered: 3, left: 3, updated: 1 });
  assert.deepEqual(result.reasons["Profile changed"], {
    entered: 1,
    left: 1,
    updated: 0,
  });
  assert.deepEqual(result.reasons["Genres changed"], {
    entered: 1,
    left: 1,
    updated: 0,
  });
  assert.equal(result.reasons["New to history"].entered, 1);
  assert.equal(result.reasons["Missing from history"].left, 1);
  assert.equal(result.reasons["Archive changed"].updated, 1);
  const filtered = await query(store, b, before, after, {
    reason: "Profile changed",
  });
  assert.equal(filtered.rows.length, 2);
  assert.deepEqual(filtered.rows[0].changes, [
    "Profile changed",
    "Credits changed",
  ]);
  assert.equal(filtered.rows[0].before.artist, "Foxglove");
  assert.equal(filtered.rows[0].after.artist, "New artist");
  assert.deepEqual((await query(store, a, before, after)).rows, result.rows);
});
test("141 snapshots reject a changed revision, missing snapshot or mismatched filters", async () => {
  const store = snapshotStore(),
    d = data(batch("Glass", "2024-02-14"));
  await assert.rejects(
    snapshots(store, d, view, { action: "save", revision: "stale" }),
    { status: 409 },
  );
  const before = await save(store, d),
    other = await save(store, d, { ...view, profile: "Sam" });
  await assert.rejects(query(store, d, before, other), { status: 400 });
  await assert.rejects(query(store, d, before, before), { status: 400 });
  const list = await snapshots(
    store,
    d,
    { ...view, month: "all", page: "6", "opt.panel": "141" },
    { action: "list" },
  );
  assert.deepEqual(
    list.items.map((i) => i.current),
    [false, true],
  );
  assert.ok(!JSON.stringify(list).includes("Foxglove"));
  const removed = await snapshots(store, d, view, {
    action: "remove",
    id: before,
  });
  assert.equal(removed.items.length, 1);
  await assert.rejects(
    snapshots(store, d, view, { action: "remove", id: before }),
    { status: 404 },
  );
  assert.equal(d.rows.length, 1);
});
test("141 duplicate saves, pagination and bounded retention without automatic erasure", async () => {
  const store = snapshotStore(),
    d = data(batch("Glass", "2024-02-14", new Array(47).fill(1)));
  const before = await save(store, data([])),
    after = await save(store, d);
  const second = await query(store, d, before, after, { page: 2 });
  assert.equal(second.total, 47);
  assert.equal(second.pages, 2);
  assert.equal(second.rows.length, 22);
  const same = await save(store, d);
  assert.equal((await query(store, d, after, same)).total, 0);
  for (let i = 3; i < 12; i++) await save(store, d);
  await assert.rejects(save(store, d), { status: 409 });
  assert.equal((await store.list()).at(-1).id, before);
});
test("141 snapshots recognize an inferred year after filter keys are reordered", async () => {
  const store = snapshotStore();
  const d = data(batch("Glass", "2024-02-14"));
  const filters = { from: "2024-01-01", genre: "Jazz" };
  await save(store, d, filters);
  const list = await snapshots(
    store,
    d,
    { year: "all", ...filters },
    { action: "list" },
  );
  assert.equal(list.items[0].current, true);
});
