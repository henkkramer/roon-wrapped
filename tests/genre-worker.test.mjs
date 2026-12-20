import test from "node:test";
import assert from "node:assert/strict";
import { readGenres } from "../collector/genre-worker.mjs";

const loaded = (key, genres) => ({ key, status: "Loaded", genres });
const core = "room";

function fixture(answers, options = {}) {
  const events = [],
    results = [];
  let paused = false;
  const run = () =>
    readGenres(
      {
        core,
        keys: Object.keys(answers).map((id) => core + "/" + id),
        shouldYield: () => paused,
        record: async (...row) => {
          events.push("record");
          results.push(row);
        },
        ...options,
      },
      async (consume) => {
        events.push("open");
        try {
          await consume({
            core,
            async albumDetails(id, needTracks) {
              assert.equal(needTracks, false);
              events.push(id);
              const value = answers[id];
              return typeof value === "function" ? value() : value;
            },
          });
        } finally {
          events.push("close");
        }
      },
      async (ms) => events.push(ms),
    );
  return {
    run,
    results,
    events,
    pause: () => {
      paused = true;
    },
  };
}

test("one reader checks only queued albums, in priority order, with time between requests", async () => {
  const f = fixture(
    {
      1: loaded("1", [" Unknown ", null, 4, " House ", "House", "Soul"]),
      2: loaded("2", []),
      3: loaded("3", ["", "  ", "unknown"]),
      4: loaded("4", ["Rock"]),
    },
    { keys: ["room/2", "room/1", "room/3"] },
  );
  await f.run();
  assert.deepEqual(f.results, [
    ["room/2", [], "empty"],
    ["room/1", ["House", "Soul"], "tagged"],
    ["room/3", [], "empty"],
  ]);
  assert.deepEqual(f.events, [
    "open",
    "2",
    "record",
    1200,
    "1",
    "record",
    1200,
    "3",
    "record",
    "close",
  ]);
});

test("three consecutive misses slow the reader until the next complete response", async () => {
  const f = fixture({
    1: null,
    2: loaded("9", ["Folk"]),
    3: loaded("3", []),
    4: { ...loaded("4", ["Soul"]), _incomplete: true },
    5: { ...loaded("5", []), status: "InProgress" },
    6: loaded("6", null),
    7: loaded("7", ["Pop"]),
    8: loaded("8", []),
  });
  await f.run();
  assert.deepEqual(
    f.results.map((r) => r[2]),
    [
      "failed",
      "failed",
      "empty",
      "failed",
      "failed",
      "failed",
      "tagged",
      "empty",
    ],
  );
  assert.ok(f.results.slice(0, 6).every((r) => !r[1].length));
  assert.deepEqual(f.results[6], ["room/7", ["Pop"], "tagged"]);
  assert.deepEqual(
    f.events.filter(Number.isInteger),
    [1200, 1200, 1200, 1200, 1200, 6000, 1200],
  );
  assert.equal(f.events.at(-1), "close");
});

test("empty or paused queues never open a reader, and server mismatches never query an album", async () => {
  const f = fixture({ 1: null });
  f.pause();
  await f.run();
  assert.deepEqual(f.events, []);
  const none = fixture({});
  await none.run();
  assert.deepEqual(none.events, []);
  for (const options of [
    { core: "different" },
    { keys: ["room/1/2"] },
    { keys: ["other/1"] },
    { keys: ["room/0"] },
  ]) {
    const invalid = fixture({ 1: null }, options);
    await assert.rejects(
      invalid.run(),
      /different Roon Server|Invalid genre lookup edition/,
    );
    assert.deepEqual(invalid.events, ["open", "close"]);
  }
});

test("playback or a closed window stops the scan without recording a partial response", async () => {
  const f = fixture({
    1: () => {
      f.pause();
      return loaded("1", ["House"]);
    },
    2: null,
  });
  await f.run();
  assert.deepEqual(f.events, ["open", "1", "close"]);
  assert.deepEqual(f.results, []);
  let paused = false;
  const calls = [];
  await readGenres(
    {
      core,
      keys: ["room/3", "room/4"],
      shouldYield: () => paused,
      record: async (k) => calls.push(k),
    },
    (consume) =>
      consume({
        core,
        albumDetails: async (k) => {
          calls.push(k);
          return loaded(k, []);
        },
      }),
    async () => {
      paused = true;
    },
  );
  assert.deepEqual(calls, ["3", "room/3"]);
});

test("a disconnect propagates, an intentional pause ends normally, and neither caches a missing genre", async () => {
  for (const code of ["SYNC_PAUSED", "ECONNRESET"]) {
    const f = fixture({
      1: () => {
        throw Object.assign(Error("Reader closed"), { code });
      },
      2: null,
    });
    if (code === "SYNC_PAUSED") await f.run();
    else await assert.rejects(f.run(), { code });
    assert.deepEqual(f.results, []);
    assert.deepEqual(f.events, ["open", "1", "close"]);
  }
});
