import test from "node:test";
import assert from "node:assert/strict";
import { basis, dayMs } from "../server/core.mjs";
import {
  readTracklists,
  trackCandidates,
} from "../collector/tracklist-recovery.mjs";

const core = "paired";
const key = (n) => core + "/" + n;
const night = { id: "night", source: "nightly", mode: "missing" };
const data = (ids, groups = []) => ({
  rows: ids.map((albumId) => ({ albumId, source: "Loom" })),
  [basis]: { plan: { groups: new Map(groups.map((g) => [g.target, g])) } },
});
const group = (main, ...siblings) => ({
  target: key(main),
  sources: siblings.map(key),
});

test("tracklist scheduling considers every group member and notices changes of Main and membership", () => {
  const snapshot = (g, attempts = new Map()) =>
    trackCandidates(
      data([key(2), key(2), key(4)], g ? [g] : []),
      attempts,
      night,
      core,
    );
  const items = snapshot(group(2, 1, 3));
  assert.deepEqual(
    items.map((r) => r.key),
    [2, 1, 3, 4].map(key),
  );
  const attempts = new Map(
    items.map((r) => [
      r.key,
      {
        status: "verified",
        track_group: r.group,
        track_scan_id: "prior",
      },
    ]),
  );
  assert.deepEqual(snapshot(group(2, 3, 1), attempts), []);
  assert.deepEqual(
    snapshot(group(1, 2, 3), attempts).map((r) => r.key),
    [1, 2, 3].map(key),
  );
  assert.deepEqual(
    snapshot(group(2, 1, 3, 4), attempts).map((r) => r.key),
    [2, 4, 1, 3].map(key),
  );
  assert.deepEqual(snapshot(null, attempts), [{ key: key(2), group: null }]);
});

test("retries give incomplete lists a week, reject foreign IDs and resume without double-counting", () => {
  const now = 12 * dayMs;
  const played = data(
    [1, 2, 3, 4, 5, 6, 0, "4/1", "custom"].map(key).concat(["else/13", null]),
  );
  played.rows.push({ albumId: key(7), source: "Roon History" });
  const attempts = new Map([
    [key(1), { status: "verified" }],
    [key(2), { status: "unavailable", checked: now, track_scan_id: "older" }],
    [
      key(3),
      {
        status: "incomplete",
        checked: now - 7 * dayMs,
        track_scan_id: "older",
      },
    ],
    [key(4), { status: "incomplete", checked: now, track_scan_id: "older" }],
    [key(5), { status: "unavailable", track_scan_id: night.id }],
  ]);
  const ids = (options = {}) =>
    trackCandidates(played, attempts, { ...night, ...options }, core, now).map(
      (i) => i.key,
    );
  assert.deepEqual(ids(), [6, 3, 2].map(key));
  assert.deepEqual(ids({ source: "manual" }), [6, 3, 2, 4].map(key));
  assert.deepEqual(
    ids({ source: "manual", mode: "all" }),
    [1, 6, 3, 2, 4].map(key),
  );
});

test("one paired reader requests tracks, backs off after failures, and drops an interrupted response", async () => {
  const requests = [],
    pauses = [],
    saved = [];
  let playing = false,
    opens = 0;
  const items = [1, 2, 3, 4, 5, 6].map((n) => ({ key: key(n) }));
  const run = (connection = core) =>
    readTracklists(items, {
      core,
      shouldYield: () => playing,
      pause: async (ms) => pauses.push(ms),
      record: async (item, album, tracks) =>
        saved.push([item.key, album?.key, tracks]),
      open: async (consume) => {
        opens++;
        return consume({
          core: connection,
          async albumDetails(id, needTracks) {
            assert.equal(needTracks, true);
            requests.push(id);
            if (id === "1") return null;
            if (id === "2") return { key: "17", status: "Loaded" };
            if (id === "3") return { key: id, status: "InProgress" };
            if (id === "5") playing = true;
            return {
              key: id,
              status: "Loaded",
              missingTracks: true,
              tracks: [],
            };
          },
        });
      },
    });
  await run();
  assert.deepEqual(requests, ["1", "2", "3", "4", "5"]);
  assert.deepEqual(pauses, [1200, 1200, 6000, 1200]);
  assert.deepEqual(saved, [
    [key(1), undefined, null],
    [key(2), undefined, null],
    [key(3), undefined, null],
    [key(4), "4", null],
  ]);
  await run();
  assert.equal(opens, 1);
  playing = false;
  await assert.rejects(run("other"), /different Roon Server/);
  assert.equal(requests.length, 5);
});
