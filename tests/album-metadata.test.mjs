import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { Duplex } from "node:stream";
import { readLoom } from "../collector/loom.mjs";
import { orderedTracks, enrichAlbums } from "../collector/album-metadata.mjs";

const row = (key, number, disc = null) => ({
  key,
  number,
  albumKey: "12",
  title: "Track " + key,
  disc,
  length: 120,
  oid: "wrong-id",
});
const album = {
  key: "12",
  status: "Loaded",
  missingTracks: false,
  discs: 1,
  lengthSeconds: 241,
  tracks: [row("101", 1), row("102", 2)],
  genres: ["Soul"],
};
const listed = (override = {}) =>
  orderedTracks("core", "12", { ...album, ...override });

test("the verified tracklist uses edition-specific history keys and disc/track order", () => {
  assert.deepEqual(listed(), [
    { trackId: "core/101", title: "Track 101", disc: 1, number: 1 },
    { trackId: "core/102", title: "Track 102", disc: 1, number: 2 },
  ]);
  const multi = listed({
    discs: 2,
    lengthSeconds: 479,
    tracks: [
      row("104", 2, 2),
      row("102", 2, 1),
      row("101", 1, 1),
      row("103", 1, 2),
    ],
  });
  assert.deepEqual(
    multi.map((t) => [t.disc, t.number, t.trackId]),
    [
      [1, 1, "core/101"],
      [1, 2, "core/102"],
      [2, 1, "core/103"],
      [2, 2, "core/104"],
    ],
  );
});

test("the verifier rejects partial, ambiguous and mismatched editions", () => {
  for (const override of [
    { status: "InProgress" },
    { status: "Error" },
    { _incomplete: true },
    { key: "13" },
    { missingTracks: undefined },
    { missingTracks: true },
    { tracks: [] },
    { tracks: [null, row("101", 2)] },
    { discs: 2 },
    { trackCount: 3 },
    { lengthSeconds: 480 },
    { tracks: [row("101", 1), row("101", 2)] },
    { tracks: [row("101", 1), row("102", 1)] },
    { tracks: [row("101", 1), row("102", 3)] },
    { tracks: [row("101", 1), { ...row("102", 2), albumKey: "13" }] },
    { tracks: [row("101", 1), { ...row("102", 2), _incomplete: true }] },
    { tracks: [row("101", 1), { ...row("102", 2), key: null }] },
    { tracks: [row("101", 1), { ...row("102", 2), title: "" }] },
    { discs: 2, tracks: [row("101", 1, 1), row("102", 2, 2)] },
    { discs: 3, tracks: [row("101", 1, 1), row("102", 1, 3)] },
  ])
    assert.equal(listed(override), null, JSON.stringify(override));
});

test("manual choices include only unambiguous rows of the requested incomplete edition", async () => {
  const partial = {
    ...album,
    title: "Two discs",
    missingTracks: true,
    discs: 2,
    tracks: [
      { ...row("201", 1, 2), artist: " Guest ", isLive: true },
      {
        ...row("101", 1, 1),
        mainPerformers: [{ name: "Group" }],
        isLive: false,
      },
      row("102", 2, 1),
      row("102", 3, 1),
      row("104", 4, 1),
      row("105", 4, 1),
      row("106", 0, 1),
      row("107", 7),
      row("108", 1, 3),
      row("bad", 9, 1),
      { ...row("110", 10, 1), albumKey: "13" },
      { ...row("111", 11, 1), _incomplete: true },
      null,
    ],
  };
  const saved = [];
  for (const change of [
    {},
    { key: "13" },
    { _incomplete: true },
    { status: "InProgress" },
  ]) {
    await enrichAlbums(
      { query: async (_, params) => saved.push(params) },
      { core: "core", albumDetails: async () => ({ ...partial, ...change }) },
      [{ key: "core/12", tracks: true }],
    );
  }
  assert.deepEqual(JSON.parse(saved[0][4]).partialTracks, [
    {
      trackId: "core/101",
      title: "Track 101",
      disc: 1,
      number: 1,
      artist: "Group",
      isLive: false,
    },
    {
      trackId: "core/201",
      title: "Track 201",
      disc: 2,
      number: 1,
      artist: "Guest",
      isLive: true,
    },
  ]);
  for (const params of saved)
    assert.deepEqual(params.slice(0, 4), ["core/12", "incomplete", null, null]);
  assert.ok(saved.slice(1).every((params) => params.length === 4));
});

test("a private album reader issues only hello and openAlbum and waits for the matching loaded edition", async (t) => {
  const commands = [];
  const cover = { key: "14", status: "Loaded", image: "new-reference" };
  t.mock.method(
    net,
    "createConnection",
    () =>
      new Duplex({
        read() {},
        write(raw, _, done) {
          const request = JSON.parse(raw);
          commands.push(request);
          const send = (m) => this.push(JSON.stringify(m) + "\n");
          if (request.cmd === "hello") {
            send({
              event: "snapshot",
              props: {
                coreId: "core",
                profileId: "1",
                profiles: [{ id: "1", name: "Listener" }],
                internalLink: "connected",
              },
              models: {
                "library:history": { total: 4, count: 4, loading: false },
              },
            });
          } else {
            send({
              event: "props",
              changes: { album: { ...album, key: "13" } },
            });
            send({
              event: "props",
              changes: {
                album: { key: "12", status: "InProgress", genres: [] },
              },
            });
            send({
              event: "props",
              changes: { album: request.args.key === "14" ? cover : album },
            });
          }
          done();
        },
      }),
  );
  await readLoom("private-test", async (reader) => {
    for (const key of ["12?", "0", "12/123", 12, null])
      await assert.rejects(reader.albumDetails(key, true), /Invalid album/);
    // Both paths must ignore the placeholder empty genre list.
    assert.deepEqual(await reader.albumDetails("12", false), album);
    assert.deepEqual(await reader.albumDetails("12", true), album);
    assert.deepEqual(
      await reader.albumDetails("14", false, { artworkOnly: true }),
      cover,
    );
  });
  assert.deepEqual(commands, [
    {
      v: 1,
      cmd: "hello",
      client: "roon-wrapped",
      role: "cli",
      subscribe: "full",
    },
    { cmd: "call", method: "openAlbum", args: { key: "12" } },
    { cmd: "call", method: "openAlbum", args: { key: "12" } },
    { cmd: "call", method: "openAlbum", args: { key: "14" } },
  ]);
});

test("tracklist work reserves the full reader timeout and leaves album genres untouched", async (t) => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const queries = [],
    calls = [];
  await enrichAlbums(
    { query: async (sql, params) => queries.push(params) },
    {
      core: "core",
      albumDetails: async (key, tracks) => {
        calls.push([key, tracks]);
        now += key === "12" ? 1000 : 10000;
        return key === "12" ? album : null;
      },
    },
    [
      { key: "different/12", genres: true, tracks: true },
      { key: "core/12", genres: true, tracks: true },
      { key: "core/12", genres: true, tracks: false },
      ...["13", "14", "15"].map((k) => ({ key: "core/" + k, tracks: true })),
      { key: "core/16", genres: true, tracks: false },
    ],
  );
  assert.deepEqual(calls, [
    ["12", true],
    ["13", true],
  ]);
  assert.deepEqual(queries[0].slice(0, 3), ["core/12", "verified", 2]);
  assert.deepEqual(queries[1], ["core/13", "unavailable", null, null]);
  assert.equal(queries.length, 2);
});

test("daytime work ignores genre-only requests", async () => {
  const unexpected = () => assert.fail("Unexpected genre request or write");
  assert.equal(
    await enrichAlbums(
      { query: unexpected },
      { core: "core", albumDetails: unexpected },
      [{ key: "core/1", genres: true, tracks: false }],
    ),
    0,
  );
});

test("tracklist batches have a single limit and yield before the next request", async () => {
  const work = Array.from({ length: 10 }, (_, i) => ({
    key: "core/" + (i + 1),
    tracks: true,
  }));
  const calls = [];
  const run = async (options) => {
    calls.length = 0;
    const processed = await enrichAlbums(
      { query: async () => {} },
      {
        core: "core",
        albumDetails: async (key) => {
          calls.push(key);
          return null;
        },
      },
      work,
      options,
    );
    assert.equal(processed, calls.length);
    return calls;
  };
  assert.deepEqual(await run(), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(await run({ limit: 2 }), ["1", "2"]);
  assert.deepEqual(await run({ limit: 0 }), []);
  assert.deepEqual(await run({ shouldYield: () => true }), []);
  assert.deepEqual(await run({ shouldYield: () => calls.length >= 1 }), ["1"]);
});

test("a playback interruption does not mark the album as missing", async () => {
  const queries = [];
  await assert.rejects(
    enrichAlbums(
      { query: async (sql) => queries.push(sql) },
      {
        core: "core",
        async albumDetails() {
          throw Object.assign(Error("Paused"), { code: "SYNC_PAUSED" });
        },
      },
      [{ key: "core/1", genres: true, tracks: true }],
    ),
    { code: "SYNC_PAUSED" },
  );
  assert.deepEqual(queries, []);
});

test("a failed tracklist lookup backs off without altering genre status", async () => {
  const queries = [];
  let calls = 0;
  await assert.rejects(
    enrichAlbums(
      { query: async (sql, params) => queries.push(params) },
      {
        core: "core",
        albumDetails: async () => {
          calls++;
          throw Error("Reader closed");
        },
      },
      ["1", "2"].map((id) => ({
        key: "core/" + id,
        genres: true,
        tracks: true,
      })),
    ),
    /Reader closed/,
  );
  assert.equal(calls, 1);
  assert.deepEqual(queries, [["core/1", "unavailable", null, null]]);
});

test("daytime tracklist reads never update the genre cache, even when tags are available", async () => {
  const queries = [];
  const results = [
    { ...album, key: "12", genres: [" Soul ", null, 2, " "] },
    { ...album, key: "13", genres: [] },
    { ...album, key: "14", status: "InProgress" },
    { ...album, key: "16" },
  ];
  await enrichAlbums(
    { query: async (sql, params) => queries.push({ sql, params }) },
    { core: "core", albumDetails: async () => results.shift() },
    ["12", "13", "14", "15"].map((id) => ({
      key: "core/" + id,
      genres: false,
      tracks: true,
    })),
  );
  assert.equal(queries.length, 4);
  assert.ok(queries.every(({ sql }) => sql.includes("album_tracklists")));
  assert.ok(queries.every(({ sql }) => !sql.includes("album_info")));
});
