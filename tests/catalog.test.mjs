import test from "node:test";
import assert from "node:assert/strict";
import { Duplex } from "node:stream";
import net from "node:net";
import { readLoom } from "../collector/loom.mjs";
import { addedDay, catalogDetail } from "../collector/catalog.mjs";
import { catalogFor } from "../server/catalog.mjs";
import { demoArt, demoData } from "../server/demo.mjs";
import { insights } from "../server/insights.mjs";
import { prepare } from "../server/core.mjs";

test("63 only accepts a complete unfiltered library, surviving normal loading indicators and refusing changed or duplicate pages", async (t) => {
  let mode = "complete";
  const requests = [];
  t.mock.method(
    net,
    "createConnection",
    () =>
      new Duplex({
        read() {},
        write(raw, _, done) {
          const req = JSON.parse(raw);
          requests.push(req);
          const send = (o) => this.push(JSON.stringify(o) + "\n");
          const meta = { count: 102, total: 102, loading: false };
          if (req.cmd === "hello") {
            send({
              event: "snapshot",
              props: {
                coreId: "core",
                profileId: "1",
                profiles: [{ id: "1", name: "Listener" }],
                internalLink: "connected",
              },
              models: {
                "library:history": { count: 0, total: 0 },
                albums: meta,
              },
            });
          } else {
            send({ event: "modelMeta", id: "albums", ...meta, loading: true });
            if (mode === "reset")
              send({ event: "modelReset", id: "albums", ...meta, reset: true });
            if (mode === "filter")
              send({
                event: "props",
                changes: { browserViews: { albums: { filter: "test" } } },
              });
            const rows = Array.from({ length: req.count }, (_, i) => ({
              key: String(1 + i + (mode === "duplicate" ? 0 : req.start)),
              inLibrary: i !== 0,
            }));
            send({ event: "modelRows", id: "albums", rows, start: req.start });
            send({ event: "modelMeta", id: "albums", ...meta });
          }
          done();
        },
      }),
  );
  const read = () => readLoom("test", (s) => s.libraryKeys());
  const keys = await read();
  assert.equal(keys.length, 100);
  assert.equal(keys.at(-1), "core/102");
  assert.deepEqual(requests.slice(1), [
    { cmd: "fetchRows", id: "albums", start: 0, count: 100 },
    { cmd: "fetchRows", id: "albums", start: 100, count: 2 },
  ]);
  for (mode of ["reset", "filter", "duplicate"])
    await assert.rejects(read(), /Library changed|Incomplete/);
  assert.ok(requests.every((r) => r.cmd === "hello" || r.cmd === "fetchRows"));
});

const album = {
  key: "20",
  title: "LP",
  artist: "Musicians",
  status: "Loaded",
  image: "cover",
  inLibrary: true,
  credited: [
    { key: "3", name: "Guest", roles: ["Drums", "Production"] },
    { name: "Unknown" },
  ],
  year: "2005",
  originalReleaseDate: "11 May 1991",
  genres: ["Jazz"],
  added: "29 February 2024",
  isLive: false,
  isCompilation: false,
  compilation: false,
  lengthSeconds: 192,
  tracks: [
    {
      key: "1",
      artist: "",
      title: "Song",
      mainPerformers: [{ name: "Singer" }],
      location: "private",
      length: 192,
      isLive: false,
    },
  ],
};
const read = (a, ordered = true) => catalogDetail("core", a.key, a, ordered);
test("live flags survive catalog refresh for whole concerts and studio albums with live tracks", () => {
  const live = { ...album.tracks[0], key: "9", albumKey: "20", isLive: true };
  const mixed = { ...album, tracks: [...album.tracks, live] };
  const details = read(mixed);
  assert.equal(details.live, undefined);
  assert.deepEqual(details.liveTrackIds, ["core/9"]);
  assert.deepEqual(
    details.recordings.map((t) => t.trackId),
    ["core/1"],
  );
  assert.deepEqual(read(mixed, false).liveTrackIds, ["core/9"]);
  assert.equal(read({ ...album, isLive: true }, false).live, true);
  assert.equal(read(album).liveTrackIds, undefined);
  assert.equal(
    read({ ...album, tracks: [{ ...live, albumKey: "99" }] }, false)
      .liveTrackIds,
    undefined,
  );
});
test("58, 60 and 63 accept real date formats, verified runtimes and keyed performers only", () => {
  assert.equal(addedDay("2026-02-29"), undefined);
  assert.equal(addedDay("31 April 2020"), undefined);
  assert.equal(addedDay("2020-03-05"), "2020-03-05");
  assert.equal(addedDay("8 March 2015"), "2015-03-08");
  const d = read(album);
  assert.equal(d.added, "2024-02-29");
  assert.equal(d.release, 1991);
  assert.equal(d.seconds, 192);
  assert.deepEqual(d.credits, [
    { id: "core/3", name: "Guest", role: "Drums, Production" },
  ]);
  assert.equal(d.recordings[0].artist, "Singer");
  assert.ok(!JSON.stringify(d).includes("private"));
  assert.equal(read(album, false).seconds, undefined);
  assert.equal(read({ ...album, inLibrary: false }).added, undefined);
  assert.equal(read({ ...album, status: "Loading" }), null);
  assert.equal(
    catalogFor([{ key: "core/20", details: d }], new Set()).get("core/20")
      .added,
    undefined,
  );
});

test("61 accepts one earlier studio match and rejects competing, live, mismatched, cross-core or unverified recordings", () => {
  const compilation = {
    key: "core/21",
    verified: true,
    details: read({
      ...album,
      key: "21",
      isCompilation: true,
      originalReleaseDate: "2008",
      tracks: [{ ...album.tracks[0], key: "2", length: 194 }],
    }),
  };
  const studio = { key: "core/20", verified: true, details: read(album) };
  const links = (...rest) =>
    catalogFor([compilation, ...rest], new Set()).get(compilation.key)
      .originals;
  assert.deepEqual(links(studio), [
    { trackId: "core/2", originalId: "core/20", originalTrackId: "core/1" },
  ]);
  assert.equal(links(studio, { ...studio, key: "core/22" }), undefined);
  assert.equal(links({ ...studio, verified: false }), undefined);
  assert.equal(links({ ...studio, key: "other/20" }), undefined);
  for (const override of [
    { isLive: true },
    { originalReleaseDate: "2011" },
    { tracks: [{ ...album.tracks[0], length: 191 }] },
    { tracks: [{ ...album.tracks[0], artist: "Other" }] },
  ]) {
    assert.equal(
      links({ ...studio, details: read({ ...album, ...override }) }),
      undefined,
    );
  }
});

test("63 unresolved history cannot become a shelf full of unplayed albums", () => {
  const d = prepare(demoData(new Date("2026-04-04T10:00:00Z")));
  const selected = { year: "all", view: "crates", "opt.panel": "sealed" };
  const first = insights(d, selected).result.items[0];
  d.rows[0].albumId = null;
  d.rows[0].album = first.title;
  assert.ok(!insights(d, selected).result.items.some((i) => i.id === first.id));
  d.libraryNotice = "Pending import";
  assert.equal(insights(d, selected).result.items.length, 0);
});
test("38, 58, 60, 61 and 63 demo has real covers and usable fictional metadata without external calls", () => {
  const d = prepare(demoData(new Date("2026-04-04T10:00:00Z")));
  assert.equal(demoArt("invalid"), null);
  assert.ok(d.artKeys.size >= 4);
  for (const key of d.artKeys) assert.equal(demoArt(key).mime, "image/svg+xml");
  for (const panel of ["minutes", "credits", "original", "sealed"]) {
    const result = insights(d, {
      year: "all",
      view: "crates",
      "opt.panel": panel,
    }).result;
    assert.ok(result.items.length, panel);
  }
});
