import test from "node:test";
import assert from "node:assert/strict";
import {
  applyArtwork,
  artworkChange,
  artworkRequest,
  validCover,
} from "../server/artwork.mjs";
import { artworkCandidates, scanCovers } from "../collector/artwork.mjs";
import { fetchCover } from "../collector/enrich.mjs";
import { collectorSettings, scheduleReads } from "../collector/schedule.mjs";

const row = (albumId, image, fields = {}) => ({
  albumId,
  image,
  album: "Orchard",
  artist: "Dawn duo",
  track: "Apple",
  release: 2010,
  source: "Loom",
  ...fields,
});
const snapshot = (rows, keys = ["cover"]) => ({
  rows,
  artKeys: new Set(keys),
  catalog: new Map(),
});
const job = { id: "new", mode: "missing", source: "nightly" };

test("recover cached covers from the same album, catalog and high-confidence editions", () => {
  const data = snapshot(
    [
      row("core/1", "stale"),
      row("core/1", "cover", { archived: true }),
      row("core/2", null),
      row("core/3", null, { release: 2011 }),
      row("core/4", null, { track: "Pears" }),
      row("core/5", null, { album: "Orchard (Live)" }),
      row("core/6", null, { artist: "Other artist" }),
      row("core/7", null, { release: 1999 }),
    ],
    ["cover", "catalog"],
  );
  data.catalog.set("core/7", { image: "catalog" });
  const recovered = applyArtwork(data);
  assert.deepEqual(
    recovered.rows.map((r) => r.image ?? null),
    ["cover", "cover", "cover", null, null, null, null, "catalog"],
  );
  assert.equal(recovered.artwork.get("core/2").status, "matched");
  assert.equal(data.rows[0].image, "stale");
  assert.equal(data.rows[2].image, null);
  data.rows.push(row("core/8", "catalog"));
  assert.equal(applyArtwork(data).artwork.get("core/2").image, undefined);
});

test("chosen covers use a cached source only, survive refresh and never propagate to another album", async () => {
  const raw = snapshot([
    row("core/1", null),
    row("core/2", "cover", { album: "Cherry" }),
    row("core/3", null),
  ]);
  const projected = applyArtwork(raw);
  const target = "core/1";
  assert.equal(
    (await artworkRequest(null, projected, { action: "artAlbums" })).total,
    2,
  );
  const sources = await artworkRequest(null, projected, {
    action: "artSources",
    target,
    search: "cherry dawn",
  });
  assert.equal(sources.total, 1);
  const selection = { target, source: sources.albums[0].id, image: "cover" };
  assert.throws(
    () => artworkChange(projected, { ...selection, image: "other" }),
    /saved cover/,
  );
  const change = artworkChange(projected, selection);
  raw.artAttempts = new Map([[target, { status: "saved", image: "fresh" }]]);
  raw.artKeys.add("fresh");
  const after = applyArtwork(raw, [change]);
  assert.equal(after.rows[0].image, "cover");
  assert.equal(after.artwork.get("core/3").image, undefined);
  assert.equal(
    (
      await artworkRequest(null, after, {
        action: "artAlbums",
        filter: "manual",
      })
    ).total,
    1,
  );
  assert.equal(applyArtwork(raw).rows[0].image, "fresh");
  await assert.rejects(
    artworkRequest(null, null, { action: "artScan", mode: "missing" }),
    /demo/,
  );
});

test("nightly cover recovery skips working, manually chosen, unrelated, recent and completed albums", () => {
  const now = Date.now();
  const raw = snapshot(
    [
      row("core/1", null),
      row("core/2", "cover"),
      row("core/3", null),
      row("core/4", null),
      row("core/5", null),
      row("core/6", null),
      row("other/1", null),
      row("core/7", null),
    ].map((r, i) => ({ ...r, album: "Album " + i })),
  );
  raw.artAttempts = new Map([
    ["core/3", { checked: new Date(now - 86400000), status: "notFound" }],
    ["core/4", { checked: new Date(now - 86400000), status: "failed" }],
    ["core/5", { checked: new Date(now), status: "failed" }],
    ["core/6", { checked: new Date(now), status: "failed", scan_id: "new" }],
  ]);
  const data = applyArtwork(raw, [
    { kind: "artwork", target: "core/7", image: "cover" },
  ]);
  const ids = (options) =>
    artworkCandidates(data, { ...job, ...options }, { core: "core", now }).map(
      (a) => a.id,
    );
  assert.deepEqual(ids({}), ["core/1", "core/4"]);
  assert.deepEqual(ids({ source: "manual" }), [
    "core/1",
    "core/3",
    "core/4",
    "core/5",
  ]);
  assert.deepEqual(ids({ source: "manual", mode: "all" }), [
    "core/1",
    "core/2",
    "core/3",
    "core/4",
    "core/5",
  ]);
});

test("cover lookup paces requests, resolves stale IDs, and ignores other album and server keys", async () => {
  const data = applyArtwork(
    snapshot([
      row("core/1", "old"),
      row("core/2", null),
      row("core/3", "old"),
      row("core/4", "fresh"),
    ]),
  );
  const albums = artworkCandidates(data, job, { core: "core" });
  const calls = [],
    records = [];
  let opens = 0,
    waits = 0;
  const options = {
    core: "core",
    mode: "missing",
    shouldYield: () => false,
    cached: new Set(),
    record: async (a, s, image) => records.push([a.id, s, image]),
    download: async (key) => {
      calls.push(key);
      return key === "old" ? "notFound" : "saved";
    },
    pause: async (ms) => {
      assert.equal(ms, 1200);
      waits++;
    },
    open: async (run) => {
      opens++;
      return run({
        core: "core",
        albumDetails: async (k) => {
          calls.push(k);
          if (k === "2") return { key: "1", status: "Loaded", image: "wrong" };
          return { key: k, status: "Loaded", image: "fresh" };
        },
      });
    },
  };
  await scanCovers(albums, options);
  assert.deepEqual(calls, ["old", "1", "fresh", "2", "3"]);
  assert.equal(opens, 1);
  assert.equal(waits, 4);
  assert.deepEqual(records, [
    ["core/1", "saved", "fresh"],
    ["core/2", "failed", undefined],
    ["core/3", "saved", "fresh"],
    ["core/4", "saved", "fresh"],
  ]);
  await assert.rejects(
    scanCovers(albums, { ...options, open: (run) => run({ core: "wrong" }) }),
    /different Roon Server/,
  );
  records.length = 0;
  await scanCovers(albums, {
    ...options,
    shouldYield: () => records.length === 1,
  });
  assert.equal(records.length, 1);
});

test("cover request failures slow down, recover after a success and respect playback during backoff", async () => {
  const waits = [],
    attempts = [];
  const albums = Array.from({ length: 5 }, (_, i) => ({
    references: ["img" + i],
  }));
  let playing = false;
  const options = {
    mode: "missing",
    cached: new Set(),
    shouldYield: () => playing,
    record: async () => {},
    pause: async (ms) => waits.push(ms),
    download: async (key) => {
      attempts.push(key);
      return key === "img3" ? "saved" : "failed";
    },
  };
  await scanCovers(albums, options);
  assert.deepEqual(waits, [1200, 1200, 6000, 1200]);
  attempts.length = 0;
  await scanCovers(albums, {
    ...options,
    pause: async (ms) => {
      if (ms === 6000) playing = true;
    },
  });
  assert.deepEqual(attempts, ["img0", "img1", "img2"]);
});

test("only valid local cover keys may be requested, and SDK failures are classified", async () => {
  for (const key of [
    "..",
    ".",
    "api:..",
    "http://example.org",
    "a?b",
    "../file",
    "x".repeat(257),
  ])
    assert.equal(validCover(key), false);
  assert.ok(validCover("api:xyz123"));
  const service = {
    get_image(key, _opts, done) {
      if (key === "error") done(Error());
      else
        done(
          null,
          "image/jpeg",
          key === "good"
            ? Buffer.from([255, 216, 255])
            : Buffer.from("not an image"),
        );
    },
  };
  for (const [key, status] of [
    ["bad", "invalid"],
    ["../file", "missing"],
    ["good", "saved"],
    ["error", "failed"],
  ])
    assert.equal((await fetchCover(service, key, true)).status, status);
});

test("nightly and manual cover scans alternate with genre scans and wait for silence", async () => {
  let t = Date.parse("2026-01-03T02:05:00Z");
  const calls = [];
  const workers = {
    now: () => t,
    history: async () => {
      calls.push("history");
      return true;
    },
    recover: async ({ shouldYield, manualId }) => {
      calls.push(manualId || "genres");
      if (calls.length === 2 || (manualId && calls.at(-2) === "genres")) {
        t += 120000;
        assert.ok(shouldYield());
      }
    },
    recoverArtwork: async ({ manualId }) => {
      calls.push(manualId || "covers");
    },
  };
  const schedule = scheduleReads(collectorSettings({}), workers);
  schedule.observe(false);
  for (let i = 0; i < 5; i++) await schedule.tick();
  assert.deepEqual(calls, ["history", "genres", "covers", "genres"]);
  t += 8640000;
  schedule.observe(true);
  schedule.setManualScan("manual genres");
  schedule.setArtworkScan("manual covers");
  await schedule.tick();
  schedule.observe(false);
  t += 119999;
  await schedule.tick();
  assert.equal(calls.length, 4);
  t++;
  for (let i = 0; i < 4; i++) await schedule.tick();
  assert.deepEqual(calls.slice(4), ["manual covers", "manual genres"]);
  const disabled = scheduleReads(
    collectorSettings({ METADATA_INTERVAL_MINUTES: "0" }),
    workers,
  );
  disabled.observe(false);
  disabled.setArtworkScan("disabled");
  await disabled.tick();
  assert.ok(!calls.includes("disabled"));
});
