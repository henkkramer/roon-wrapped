import test from "node:test";
import assert from "node:assert/strict";
import { prepare } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";
import { batch, pressing, editionData, regulars } from "./crates-fixture.mjs";

const defaultData = (rows, extras = {}) =>
  prepare({ rows, mode: "demo", asOf: "2024-12-31", ...extras });
function run(data, panel, options = {}, filters = {}) {
  const args = {
    view: "crates",
    year: "all",
    ...filters,
    "opt.panel": panel,
    ...Object.fromEntries(
      Object.entries(options).map(([k, v]) => ["opt." + k, String(v)]),
    ),
  };
  const query = (inspect, part) => insights(data, { ...args, inspect, part });
  const report = query().result;
  return { ...report, proof: (id) => query(id).proof };
}

test("all rediscovery shelves handle a fresh install and stale evidence", () => {
  for (const panel of "trap second lucky pair steady middle minutes seasons credits original lending sealed then challenge evening".split(
    " ",
  )) {
    const r = run(defaultData([]), panel);
    assert.equal(r.panel, panel);
    assert.equal(r.total, 0);
    assert.deepEqual(r.items, []);
    assert.deepEqual(r.proof("expired"), { expired: true });
  }
});
test("52 • 80 percent includes the boundary, edition order breaks ties and unverifiable editions never flip", () => {
  const d = editionData();
  const r = run(d, "trap", { find: "tráp" });
  assert.equal(r.total, 1);
  const a = r.items[0];
  assert.equal(a.share, 0.8);
  assert.deepEqual(
    a.flip.map((t) => [t.title, t.count]),
    [
      ["Trap song 3", 0],
      ["Trap song 4", 0],
      ["Trap song 2", 1],
    ],
  );
  assert.equal(a.flip[0].evidence, null);
  assert.equal(r.proof(a.hit.evidence).plays, 4);
  assert.equal(r.proof(a.flip.at(-1).evidence).rows[0].track, "Trap song 2");
  const malformed = pressing("A");
  malformed.tracks[0].trackId = "bad";
  const data = defaultData(
    [...batch("A", "2024-05-01"), ...batch("B", "2024-06-05", [1, 1, 1, 2])],
    { tracklists: new Map([["A", malformed]]) },
  );
  assert.equal(run(data, "trap").total, 1);
  assert.equal(run(data, "trap").items[0].flip, undefined);
  assert.ok(
    run(d, "trap", { find: "Trap" }, { profile: "Sam" }).proof(a.hit.evidence)
      .expired,
  );
});
test("53 • six calendar months, one run, no spliced editions, unknown durations or later repeats", () => {
  const id = "Once",
    tracklists = new Map([[id, pressing(id)]]);
  const one = batch(id, "2024-02-29", [1, 2, 3, 4]);
  function check(rows, extra = {}) {
    return run(
      defaultData(rows, { tracklists }),
      "second",
      {},
      { from: "2024-08-01", to: "2024-08-31", ...extra },
    );
  }
  const r = check(one);
  assert.equal(r.total, 1);
  assert.equal(r.cutoff, "2024-02-29");
  assert.equal(r.proof(r.items[0].run.evidence).plays, 4);
  const other = batch(id, "2024-03-01", [1, 2, 3, 4], { profile: "Sam" });
  assert.equal(check([...one, ...other]).total, 0);
  assert.equal(check([...one, ...other], { profile: "Alex" }).total, 1);
  assert.equal(check(other).total, 0);
  for (const override of [
    { zone: "Elsewhere" },
    { profile: "Sam" },
    { albumId: "Other" },
    { seconds: null },
    { seconds: 0 },
    { at: one[0].at },
    { trackId: "bad" },
  ]) {
    const broken = structuredClone(one);
    Object.assign(broken[1], override);
    assert.equal(check(broken).total, 0);
  }
});
test("54 • reproducible three-sleeve deals, rarity and decade picks", () => {
  const rows = Array.from({ length: 8 }, (_, i) =>
    batch("Shelf" + i, "2024-03-02", Array(i + 1).fill(1), {
      release: i < 6 ? 1996 : 1980,
    }),
  ).flat();
  const data = defaultData(rows);
  const r = run(data, "lucky", {
    decade: 1990,
    mood: "adventure",
    deal: "fixed",
  });
  assert.deepEqual(r.items.map((a) => a.count).sort(), [1, 2, 3]);
  assert.equal(r.proof(r.items[0].peakEvidence).plays, r.items[0].count);
  assert.deepEqual(
    r.items,
    run(data, "lucky", { decade: 1990, mood: "adventure", deal: "fixed" })
      .items,
  );
  assert.deepEqual(
    run(data, "lucky", { decade: 1990, mood: "familiar" })
      .items.map((a) => a.count)
      .sort(),
    [4, 5, 6],
  );
  assert.equal(run(data, "lucky", { decade: 1980 }).items.length, 2);
});
test("55 • count each direction once per session, preserve interruptions hidden by genre", () => {
  const seq = (day, albums) =>
    albums.map(
      (a, i) =>
        batch(a, day + "T13:0" + i + ":00Z", [1], {
          genre: a === "X" ? "Rock" : "Jazz",
        })[0],
    );
  const d = defaultData([
    ...seq("2024-06-09", ["A", "B", "A", "B"]),
    ...seq("2024-06-10", ["A", "B"]),
    ...seq("2024-06-11", ["A", "X", "B"]),
  ]);
  const r = run(d, "pair", {}, { genre: "Jazz" });
  assert.equal(r.total, 2);
  const a = r.items.find((a) => a.id === "A");
  assert.equal(a.partner.id, "B");
  assert.equal(a.forward.count, 2);
  assert.equal(a.reverse.count, 1);
  assert.equal(r.proof(a.forward.evidence).plays, 4);
});
test("56 • nine months and any tie for fifth rules out the quiet regular", () => {
  const rows = regulars();
  const r = run(defaultData(rows), "steady");
  assert.equal(r.total, 1);
  assert.equal(r.items[0].title, "Quiet");
  assert.equal(r.items[0].months.length, 9);
  assert.equal(r.items[0].best, 6);
  assert.equal(r.proof(r.items[0].months[2].evidence).plays, 1);
  assert.equal(run(defaultData(rows.slice(11)), "steady").total, 0);
  assert.equal(
    run(defaultData([...rows, ...batch("Quiet", "2024-03-22")]), "steady")
      .total,
    0,
  );
});
test("57 • highlight overlooked intermediate albums and mark uncertain time", () => {
  const d = defaultData(
    [
      ...batch("Start", "2024-02-14", [1], { release: 1970 }),
      ...batch("Middle", "2024-02-15", [1], { release: 1975, seconds: null }),
      ...batch("Finish", "2024-02-16", [1], { release: 1980 }),
    ],
    {
      catalog: new Map([
        [
          "Hidden",
          {
            album: "Hidden",
            artist: "Foxglove",
            release: 1972,
            added: "2020-05-12",
          },
        ],
      ]),
    },
  );
  const a = run(d, "middle").items[0];
  assert.equal(a.useTime, false);
  assert.deepEqual(
    a.timeline.map((b) => b.title),
    ["Start", "Hidden", "Middle", "Finish"],
  );
  assert.deepEqual(
    a.timeline.filter((b) => b.highlight).map((b) => b.title),
    ["Hidden"],
  );
  assert.equal(a.timeline[1].evidence, null);
  assert.equal(a.timeline[2].missing, true);
});
test("58 • whole edition runtimes are independent of play durations", () => {
  const rows = ["Too long", "Fits", "No time", "Oldie"].flatMap((a, i) =>
    batch(a, i === 3 ? "2023-02-05" : "2024-12-15"),
  );
  const d = defaultData(rows, {
    catalog: new Map([
      ["Too long", { seconds: 2281 }],
      ["Fits", { seconds: 2280 }],
      ["Oldie", { seconds: 800 }],
    ]),
  });
  const r = run(d, "minutes", { minutes: 38 }, { year: "2024" });
  assert.deepEqual(
    r.items.map((a) => a.title),
    ["Oldie", "Fits"],
  );
  assert.equal(r.timed, 3);
  assert.equal(run(d, "minutes", { minutes: 1 }).shortest, 800);
  assert.equal(r.proof(r.items[0].evidence).seconds, 60);
  assert.deepEqual(
    run(d, "minutes", { minutes: 37 }).items.map((a) => a.title),
    ["Oldie"],
  );
});
test("59 • month-by-month repetition requires distinct years in the selection", () => {
  const d = defaultData([
    ...batch("A", "2023-04-04"),
    ...batch("A", "2024-04-07", [1, 2]),
    ...batch("B", "2024-04-05", [1, 2]),
  ]);
  const r = run(d, "seasons");
  assert.equal(r.total, 1);
  const april = r.items[0].months[0];
  assert.equal(april.month, 4);
  assert.deepEqual(
    april.years.map((y) => y.count),
    [1, 2],
  );
  assert.equal(r.proof(april.years[1].evidence).plays, 2);
  assert.equal(run(d, "seasons", { season: 12 }).total, 0);
  assert.equal(run(d, "seasons", {}, { year: "2024" }).total, 0);
  assert.equal(run(d, "seasons", {}, { year: "2024" }).canExpand, true);
});
test("60 • recurring credits match IDs, merge roles, exclude unknown library status and sort by neglect", () => {
  const credit = { id: "X", name: "Jay", role: "Drums" };
  const same = { credits: [credit], inLibrary: true };
  const catalog = new Map([
    ["Start", same],
    [
      "Old",
      {
        credits: [credit, { ...credit, role: "Producer" }],
        added: "2023-05-05",
      },
    ],
    ["New", same],
    ["No plays", { ...same, album: "No plays" }],
    ["Outside", { album: "Outside", credits: [credit] }],
    [
      "Namesake",
      { album: "Namesake", credits: [{ ...credit, id: "Y" }], inLibrary: true },
    ],
  ]);
  const d = defaultData(
    [
      ...batch("Start", "2024-03-04"),
      ...batch("Old", "2024-02-01"),
      ...batch("New", "2024-06-01"),
    ],
    { catalog },
  );
  const r = run(d, "credits", { find: "drums" }, { album: "Start" });
  const a = r.items[0];
  assert.deepEqual(
    a.others.map((b) => b.title),
    ["No plays", "Old", "New"],
  );
  assert.equal(a.others[1].role, "Drums, Producer");
  assert.equal(r.proof(a.others[1].evidence).rows[0].album, "Old");
});
test("61 • require a unique metadata candidate, playlist order and a majority of linked plays", () => {
  const link = {
    trackId: "Hits/3",
    originalId: "Studio",
    originalTrackId: "Studio/2",
  };
  const hit = batch("Hits", "2024-01-03", [3, 3]);
  function data(extra = [], links = [link], verified = true) {
    return defaultData([...hit, ...extra], {
      catalog: new Map([
        ["Hits", { originals: links }],
        ["Studio", { album: "Studio", artist: "Foxglove" }],
      ]),
      tracklists: verified
        ? new Map([["Studio", pressing("Studio")]])
        : new Map(),
    });
  }
  const r = run(data(batch("Studio", "2024-02-03", [2])), "original");
  const a = r.items[0];
  assert.equal(a.original.title, "Studio");
  assert.equal(a.count, 2);
  assert.equal(a.recordingCount, 3);
  assert.equal(r.proof(a.recordingEvidence).plays, 3);
  assert.deepEqual(
    a.tracklist.map((t) => [t.position, t.highlight]),
    [
      ["1.1", false],
      ["1.2", true],
      ["1.3", false],
    ],
  );
  const d = data(batch("Studio", "2024-02-03", [2, 2]));
  assert.equal(run(d, "original").total, 0);
  assert.equal(run(d, "original", { allLinks: 1 }).total, 1);
  assert.equal(
    run(data([], [link, { ...link, originalTrackId: "Studio/1" }]), "original")
      .total,
    0,
  );
  assert.equal(run(data([], [link], false), "original").total, 0);
});
test("62 • regular lender requires ordered repeats, sampler must be a different listener", () => {
  const data = editionData();
  const r = run(data, "lending", {}, { profile: "Alex" });
  assert.equal(r.total, 1);
  const a = r.items[0];
  assert.equal(a.sampler, "Alex");
  assert.equal(a.donor, "Sam");
  assert.equal(a.sampled, 1);
  assert.equal(a.runs, 2);
  assert.equal(r.proof(a.runEvidence).plays, 8);
  assert.equal(r.proof(a.hit.evidence).plays, 2);
  assert.equal(run(data, "lending", {}, { profile: "Sam" }).total, 0);
  assert.equal(run(data, "lending", {}, { to: "2024-05-16" }).total, 0);
});
test("63 • only dated albums absent from the whole household qualify", () => {
  const catalog = new Map(
    ["Past", "Too new", "Heard", "No date", "Other genre"].map((id) => [
      id,
      {
        album: id,
        artist: "Foxglove",
        genres: [id === "Other genre" ? "Rock" : "Jazz"],
        added:
          id === "Too new"
            ? "2024-01-01"
            : id === "No date"
              ? undefined
              : "2023-12-31",
      },
    ]),
  );
  const d = defaultData(batch("Heard", "2024-04-03", [1], { profile: "Sam" }), {
    catalog,
  });
  const r = run(
    d,
    "sealed",
    { deal: "a", shelfGenre: "Jazz" },
    { profile: "Alex" },
  );
  assert.equal(r.total, 1);
  assert.equal(r.items[0].id, "Past");
  assert.equal(r.historyStart, "2024-04-03");
  assert.equal(r.items[0].evidence, null);
  assert.equal(r.items[0].drawn, true);
  assert.deepEqual(r.genres, ["Jazz", "Rock"]);
});
test("64 • original calendar month is preserved outside the period, ties never count as a switch", () => {
  const first = batch("A", "2023-01-01", [1, 1, 2]);
  const data = defaultData([...first, ...batch("A", "2024-02-01", [2, 2, 1])]);
  const r = run(data, "then", {}, { year: "2024" });
  assert.equal(r.items[0].changed, true);
  assert.equal(r.items[0].before.month, "2023-01");
  assert.equal(r.items[0].after.month, "2024-02");
  assert.equal(
    run(data, "then", {}, { to: "2024-02-02" }).items[0].after.partial,
    true,
  );
  assert.equal(r.items[0].after.partial, false);
  assert.equal(r.proof(r.items[0].before.evidence).plays, 2);
  const tie = defaultData([...first, ...batch("A", "2024-02-01", [2, 1])]);
  assert.equal(run(tie, "then").items[0].changed, false);
});
test("65 • a monthly challenge separates revisits, profiles and future sessions", () => {
  const d = defaultData([
    ...batch("A", "2024-04-04", [1, 2]),
    ...batch("A", "2024-04-10", [2]),
    ...batch("A", "2024-04-19", [2], { profile: "Sam" }),
    ...batch("A", "2024-05-02"),
  ]);
  const r = run(
    d,
    "challenge",
    { pick: "A", monthOfPicks: "2024-04" },
    { profile: "Alex" },
  );
  assert.equal(r.sessions.length, 2);
  assert.equal(r.sessions[1].tracks.length, 2);
  assert.equal(r.proof(r.sessions[1].evidence).plays, 2);
  assert.equal(
    run(
      d,
      "challenge",
      { pick: "A", monthOfPicks: "2024-03" },
      { year: "2024" },
    ).total,
    0,
  );
});
test("66 • reconstruct peaks across midnight with surrounding records in real order", () => {
  const d = defaultData([
    ...batch("Anchor", "2024-04-10"),
    ...batch("Anchor", "2024-04-11"),
    ...batch("Interlude", "2024-04-11T21:40:00Z"),
    ...batch("Anchor", "2024-04-11T23:30:00Z"),
    ...batch("Morning", "2024-04-12T10:20:00Z"),
    ...batch("Other", "2024-04-11", [2], { profile: "Sam" }),
  ]);
  const r = run(d, "evening", { find: "anchor" });
  assert.equal(r.total, 1);
  const a = r.items[0];
  assert.equal(a.seconds, 120);
  assert.equal(a.day, "2024-04-11");
  assert.equal(a.tomorrow, "2024-04-12");
  assert.equal(a.sequence.at(-1).day, a.tomorrow);
  assert.deepEqual(
    a.sequence.map((s) => s.title),
    ["Anchor", "Interlude", "Anchor"],
  );
  assert.equal(r.proof(a.nightEvidence).plays, 3);
});
test("a track filter cannot manufacture an 80 percent share", () => {
  const d = defaultData(batch("Whole", "2024-02-19", [1, 2, 3]));
  assert.equal(run(d, "trap", {}, { trackId: "Whole/1" }).total, 0);
});
test("a single-track record never qualifies for a second date", () => {
  const d = defaultData(batch("Single", "2024-01-01"), {
    tracklists: new Map([["Single", pressing("Single", 1)]]),
  });
  assert.equal(run(d, "second").total, 0);
});
test("a simultaneous start at either end of a pair cannot establish order", () => {
  for (const ids of [
    ["z", "a"],
    ["a", "z"],
  ]) {
    const d = defaultData([
      ...batch("Before", "2024-01-02T18:59:00Z"),
      ...batch("X", "2024-01-02", [1], { id: ids[0] }),
      ...batch("Y", "2024-01-02", [1], { id: ids[1] }),
      ...batch("After", "2024-01-02T19:01:00Z"),
    ]);
    assert.equal(run(d, "pair").total, 0);
  }
});
test("a known library album with no selected plays stays in the middle even if previously heard", () => {
  const catalog = new Map([
    [
      "Mid",
      { album: "Mid", artist: "Foxglove", release: 1995, added: "2022-01-01" },
    ],
  ]);
  for (const previous of [[], batch("Mid", "2023-02-01")]) {
    const data = defaultData(
      [
        ...batch("First", "2024-05-01", [1], { release: 1990 }),
        ...batch("Last", "2024-05-02", [1], { release: 2000 }),
        ...previous,
      ],
      { catalog },
    );
    const mid = run(data, "middle", {}, { year: "2024" }).items[0].timeline[1];
    assert.equal(mid.id, "Mid");
    assert.equal(mid.count, 0);
    assert.equal(mid.lastKnown, previous.length ? "2023-02-01" : undefined);
    assert.equal(mid.highlight, true);
  }
});
test("a compilation track distinguishes one selected play from all linked listening through that date", () => {
  const d = defaultData(
    [
      ...batch("Hits", "2023-10-10", [3, 3]),
      ...batch("Hits", "2024-01-01", [3]),
      ...batch("Hits", "2024-01-02", [3]),
      ...batch("Studio", "2023-09-10", [2]),
    ],
    {
      catalog: new Map([
        [
          "Hits",
          {
            originals: [
              {
                trackId: "Hits/3",
                originalId: "Studio",
                originalTrackId: "Studio/2",
              },
            ],
          },
        ],
        ["Studio", { album: "Studio", artist: "Foxglove" }],
      ]),
      tracklists: new Map([["Studio", pressing("Studio")]]),
    },
  );
  const r = run(d, "original", {}, { from: "2024-01-01", to: "2024-01-01" });
  const item = r.items[0];
  assert.deepEqual(
    [item.count, item.sourceCount, item.recordingCount],
    [1, 3, 4],
  );
  assert.deepEqual(
    [item.evidence, item.sourceEvidence, item.recordingEvidence].map(
      (e) => r.proof(e).plays,
    ),
    [1, 3, 4],
  );
});
test("a past challenge month ranks records without using future listening", () => {
  const d = defaultData([
    ...batch("A", "2024-02-01"),
    ...batch("B", "2024-02-02"),
    ...batch("A", "2024-03-04"),
  ]);
  const r = run(d, "challenge", { monthOfPicks: "2024-02" });
  assert.equal(r.items[0].title, "A");
  assert.equal(r.items[0].last, "2024-02-01");
});
