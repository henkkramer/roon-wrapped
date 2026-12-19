import test from "node:test";
import assert from "node:assert/strict";
import { prepare, calendar, dayMs, selection } from "../server/core.mjs";
import { insights } from "../server/insights.mjs";
import { patterns } from "../server/patterns.mjs";

const panels =
  "week owl midnight flow discovery shifts affinity unusual growth parallel lasting gaps rotation evening eras".split(
    " ",
  );
const asOf = "2026-12-31";
const start = Date.parse("2026-01-05T10:00:00Z");
const day = (n) => new Date(start + n * dayMs).toISOString().slice(0, 10);
let serial = 0;
function play(secondsFromStart = 0, seconds = 180, more = {}) {
  const id = String(++serial);
  return {
    id,
    trackId: id,
    track: "Song " + id,
    album: "Record",
    artist: "Artist",
    genre: "Jazz",
    at: new Date(start + secondsFromStart * 1000).toISOString(),
    seconds,
    release: 1972,
    profile: "Person",
    ...more,
  };
}
function query(panel, rows, options = {}, filters = {}, now = asOf) {
  const data = prepare({ rows, asOf: now, mode: "demo" });
  const params = {
    year: "all",
    view: "patterns",
    ...filters,
    "opt.panel": panel,
    ...Object.fromEntries(
      Object.entries(options).map(([k, v]) => ["opt." + k, String(v)]),
    ),
  };
  const { result } = insights(data, params);
  const evidence = ({ evidence: inspect }) => {
    assert.ok(inspect);
    const { proof } = insights(data, { ...params, inspect });
    assert.ok(!proof.expired);
    return proof;
  };
  return {
    ...result,
    proof: evidence,
    ids: (x) => evidence(x).rows.map((r) => r.id),
  };
}
const total = (list, field) => list.reduce((v, r) => v + r[field], 0);

test("Deep dives work with missing metadata, no matches and hostile panel names", () => {
  for (const rows of [
    [],
    [
      play(0, null, {
        artist: "Unknown artist",
        album: "Unknown album",
        release: null,
      }),
    ],
  ]) {
    for (const name of panels) {
      const result = query(name, rows, {
        page: "-1",
        dimension: "oops",
        cut: 999,
      });
      assert.equal(result.panel, name);
      assert.doesNotMatch(JSON.stringify(result), /NaN|Infinity/);
    }
  }
  assert.equal(query("__proto__", []).panel, "week");
});

test("67 weekly spokes keep Monday weeks unique across ISO year boundaries and repeated hours", () => {
  const a = play(0, 90, { at: "2025-12-29T11:00:00Z" });
  const b = play(0, 60, { at: "2026-01-05T11:00:00Z" });
  const c = play(0, null, { at: "2026-01-05T11:15:00Z" });
  const rows = [a, b, c, play(0, 666, { profile: "Other" })];
  const r = query("week", rows, {}, { profile: "Person" });
  const slot = r.slots[calendar(a.at).hour];
  assert.equal(r.slots.length, 168);
  assert.equal(r.weeks, 2);
  assert.equal(slot.weeks, 2);
  assert.equal(slot.known, 2);
  assert.equal(slot.seconds, 150);
  assert.deepEqual(r.ids(slot), [a.id, b.id, c.id]);
  const dst = query("week", [
    play(0, 20, { at: "2026-10-25T00:15:00Z" }),
    play(0, 40, { at: "2026-10-25T01:15:00Z" }),
  ]);
  assert.equal(total(dst.slots, "seconds"), 60);
  if (process.env.LISTENING_TIMEZONE === "Europe/Berlin")
    assert.equal(dst.slots[6 * 24 + 2].plays, 2);
});

test("68 first session quartiles use local minutes and count a household date once", () => {
  const early = play(),
    mid = play(86400 + 30 * 60),
    late = play(5 * 86400 + 3600);
  const r = query("owl", [
    early,
    mid,
    late,
    play(5400, 180, { profile: "Second" }),
    play(3 * 86400, null),
  ]);
  const [all, weekday, weekend] = r.months[0].splits;
  const initial = calendar(early.at).hour * 60;
  assert.deepEqual(all.q, [initial + 15, initial + 30, initial + 45]);
  assert.equal(weekend.plays, 1);
  assert.deepEqual(r.ids(weekday), [early.id, mid.id]);
});

test("69 shifted days take the next early morning, even beyond the selected year", () => {
  const offset = calendar(start).hour - 10;
  const at = (hour) =>
    new Date(Date.UTC(2026, 0, 1, hour - offset)).toISOString();
  const a = play(0, 50, { at: at(-1) }),
    b = play(0, 100, { at: at(2) }),
    c = play(0, 500, { at: at(3) });
  const r = query("midnight", [a, b, c], { cut: 3 }, { year: "2025" });
  assert.equal(r.total, 1);
  assert.deepEqual(r.ids(r.peaks[0].a), [a.id]);
  assert.deepEqual(r.ids(r.peaks[1].b), [a.id, b.id]);
  assert.equal(r.busiest[1].b.plays, 2);
  assert.equal(r.items[0].added, 1);
  assert.deepEqual(r.ids({ evidence: r.items[0].incoming }), [b.id]);
  assert.equal(r.items[0].after, "2026-01-01");
  assert.equal(query("midnight", [a, b, c], { cut: 0 }).total, 0);
});

test("70 lift uses the same destination baseline after choosing a source and never bridges filtered neighbors", () => {
  const [a, b, c, d, e] = ["Jazz", "Folk", "Jazz", "Folk", "Pop"].map(
    (genre, i) => play(180 * i, 180, { genre }),
  );
  const r = query("flow", [a, b, c, d, e, play(5000)], { source: "Jazz" });
  assert.equal(r.total, 4);
  assert.equal(r.links.length, 1);
  const link = r.links[0];
  assert.equal(link.expected, 1);
  assert.equal(link.lift, 2);
  assert.equal(link.count, 2);
  assert.deepEqual(r.ids(link), [a.id, b.id, c.id, d.id]);
  for (const filters of [{ genre: "Jazz" }, { primaryGenre: "Jazz" }]) {
    const next = query("flow", [a, b, c], {}, filters);
    assert.equal(next.source, "Jazz");
    assert.equal(next.links.length, 1);
    assert.equal(next.links[0].to, "Folk");
    assert.deepEqual(next.ids(next.links[0]), [a.id, b.id]);
    assert.equal(
      query("flow", [a, b, c], { source: "all" }, filters).links.length,
      2,
    );
  }
  assert.equal(query("flow", [a, play(0)]).total, 0);
  assert.equal(query("flow", [a, play(0), b]).total, 0);
  assert.equal(query("flow", [a, b, play(180)]).total, 0);
});

test("71 artist discovery looks outside the window but honors profile boundaries", () => {
  const rows = [
    play(-86400, 60, { profile: "Second" }),
    play(0),
    play(60),
    play(120, 60, { artist: "Unknown artist" }),
  ];
  const all = query("discovery", rows, {}, { from: day(0) });
  const solo = query(
    "discovery",
    rows,
    {},
    { profile: "Person", from: day(0) },
  );
  const h = calendar(start).hour;
  assert.equal(all.hours[h].fresh.plays, 0);
  assert.equal(all.excluded, 1);
  assert.equal(solo.hours[h].known.plays, 1);
  assert.deepEqual(solo.ids(solo.hours[h].fresh), [rows[1].id]);
});

test("72 a sustained weekly shift is attributed to newcomers and ends when they fade", () => {
  const rows = Array.from({ length: 44 }, (_, i) =>
    play(7 * 86400 * Math.floor(i / 4) + i * 60, 60, {
      artist: i >= 32 && i < 40 ? "New" : "Old",
    }),
  );
  const result = query("shifts", rows, {}, { from: day(56), to: day(76) });
  const item = result.items.find((x) => x.label === day(56));
  assert.equal(item.distance, 1);
  assert.equal(item.run, 2);
  assert.equal(item.up[0].artist, "New");
  assert.equal(item.down[0].artist, "Old");
  assert.equal(result.proof(item.a).plays, 32);
  assert.equal(result.proof({ evidence: item.sustained }).plays, 4);
  assert.equal(query("shifts", rows.slice(4, 36)).total, 0);
});

test("73 ninety-day cohorts keep incomplete windows apart and include follow-up beyond the selected date", () => {
  const rows = [0, 1, 1, 89, 90].map((d) => play(d * 86400));
  rows.push(play(89 * 86400, 60, { album: "In progress" }));
  const options = { to: day(0) };
  const r = query("affinity", rows, {}, options, day(90));
  const x = r.items[0];
  assert.equal(x.curve.length, 90);
  assert.equal(x.curve[0], 1);
  assert.equal(x.curve[89], 4);
  assert.equal(x.kind, "Instant favorite");
  assert.equal(r.proof(x).plays, 4);
  const pending = query("affinity", rows, { pending: 1 }, {}, day(90));
  assert.equal(pending.complete, 1);
  assert.equal(pending.pending, 1);
  assert.equal(pending.items[0].age, 2);
  const slow = query(
    "affinity",
    [0, 32, 55, 89].map((d) => play(d * 86400)),
  );
  assert.equal(slow.items[0].kind, "Slow burner");
});

test("74 surprise comparisons use twelve of the same weekday with full history before scope", () => {
  const rows = Array.from({ length: 12 }, (_, i) => play(i * 7 * 86400, 120));
  rows.push(play(84 * 86400, 1800, { genre: "Pop" }), play(83 * 86400, 3600));
  const result = query("unusual", rows, { date: day(84) }, { from: day(84) });
  const mean = result.comparisons.find((x) => x.label === "Mean session");
  assert.equal(mean.avg, 120);
  assert.equal(mean.n, 12);
  assert.equal(mean.today, 1800);
  assert.equal(mean.exceptional, true);
  assert.equal(result.proof({ evidence: mean.prior }).plays, 12);
  assert.equal(
    result.comparisons.find((x) => x.label === "Genre · Pop").avg,
    0,
  );
  assert.equal(query("unusual", rows.slice(1)).covered, false);
});

test("75 sequential contributions reconcile to the measured session delta including empty baselines", () => {
  const rows = [
    play(0, 300),
    play(2 * 86400, 600),
    play(3 * 86400, 600),
    play(3 * 86400 + 3600, 600),
  ];
  const r = query("growth", rows, {}, { from: day(2), to: day(3) });
  assert.deepEqual(r.parts, [300, 300, 900]);
  assert.equal(r.sides[1].active, 2);
  assert.equal(r.sides[0].n, 1);
  assert.equal(r.proof(r.sides[1]).seconds, 1800);
  const fromZero = query(
    "growth",
    rows.slice(1),
    {},
    { from: day(2), to: day(3) },
  );
  assert.deepEqual(fromZero.parts, []);
  assert.equal(fromZero.sides[0].covered, false);
  const silence = query(
    "growth",
    [play(-86400), ...rows.slice(1)],
    {},
    { from: day(2), to: day(3) },
  );
  assert.deepEqual(silence.parts, [1800, 0, 0]);
  assert.equal(fromZero.sides[0].partial, true);
});

test("76 measured intervals merge per listener across rooms and across the household", () => {
  const a = play(0, 120),
    b = play(60, 120, { zone: "Other room" }),
    c = play(120, 120, { profile: "Second" });
  const r = query("parallel", [a, b, c, play(600, null)]);
  assert.equal(r.listener, 300);
  assert.equal(r.union, 240);
  assert.equal(r.day.listener - r.day.union, 60);
  assert.equal(r.lines.length, 2);
  assert.deepEqual(r.ids(r.lines[0].bars[0]), [a.id, b.id]);
  assert.equal(
    query("parallel", [a, b, c], {}, { profile: "Second" }).union,
    120,
  );
});

test("77 survival curves count full sessions after filtering real openers and omit ties", () => {
  const a = play(0, 900),
    b = play(900, 900, { artist: "Guest" });
  const c = play(8000, 3600),
    d = play(14000, 600);
  const r = query(
    "lasting",
    [a, b, c, d, play(20000), play(20000)],
    { dimension: "album" },
    { artist: "Artist" },
  );
  assert.equal(r.tied, 1);
  assert.equal(r.overall[0].n, 4);
  assert.deepEqual(
    r.items[0].curve.map((h) => h.n),
    [3, 2, 2, 1, 0, 0, 0],
  );
  assert.deepEqual(r.ids(r.items[0].curve[2]), [a.id, b.id, c.id]);
  assert.equal(query("lasting", [a, b], {}, { artist: "Guest" }).total, 0);
});

test("77 all sessions include long Loom runs and preserve evidence across opener search and grouping", () => {
  // Completion stamps put a 30-second changeover between the two plays.
  const first = play(1800, 1800, { source: "Loom" }),
    last = play(10830, 9000, { source: "Loom", artist: "Guest" }),
    two = play(12000, 7200, { artist: "Second" }),
    ninety = play(22000, 5400),
    hour = play(30000, 3600),
    short = play(36000, 3599);
  const rows = [
    first,
    last,
    two,
    ninety,
    hour,
    short,
    play(0, 20000, { profile: "Other" }),
  ];
  const filters = { profile: "Person" };
  const r = query("lasting", rows, { search: "second" }, filters);
  assert.equal(r.total, 1);
  assert.deepEqual(
    r.overall.map((s) => [s.minutes, s.n]),
    [
      [0, 5],
      [15, 5],
      [30, 5],
      [60, 4],
      [90, 3],
      [120, 2],
      [180, 1],
    ],
  );
  assert.equal(r.longest.seconds, 10800);
  assert.equal(r.longest.plays, 2);
  assert.equal(r.longest.start, new Date(start).toISOString());
  assert.equal(r.longest.profile, "Person");
  assert.equal(r.longest.finalTrack, last.track);
  assert.equal(r.longest.next.gap, 1170);
  assert.deepEqual(r.ids(r.longest), [first.id, last.id]);
  assert.deepEqual(r.ids(r.overall.at(-1)), [first.id, last.id]);
  assert.deepEqual(r.ids(r.items[0].curve.at(-2)), [two.id]);
  assert.equal(r.items[0].curve.at(-1).evidence, null);
  const grouped = query("lasting", rows, { dimension: "genre" }, filters);
  assert.equal(grouped.items[0].curve.at(-1).n, 1);
  assert.deepEqual(grouped.ids(grouped.items[0].curve.at(-1)), [
    first.id,
    last.id,
  ]);
  const empty = query("lasting", rows, {}, { artist: "Guest" });
  assert.equal(empty.longest, null);
  assert.ok(empty.overall.every((s) => !s.n && !s.evidence));
});

test("78 repeat intervals never join two people's plays and can start before the period", () => {
  const a = play(-86400, 120, { trackId: "abc" }),
    b = play(0, 120, { trackId: "abc" }),
    c = play(300, 120, { trackId: "abc" });
  const r = query(
    "gaps",
    [a, b, c, play(120, 120, { trackId: "abc", profile: "Second" })],
    { dimension: "profile" },
    { from: day(0) },
  );
  assert.equal(r.total, 1);
  assert.equal(r.overall.n, 2);
  assert.equal(r.overall.median, 43350);
  assert.equal(r.overall.bins[3].outside, 1);
  assert.deepEqual(r.ids(r.overall.bins[1]), [b.id, c.id]);
  assert.deepEqual(r.ids(r.overall.bins[3]), [a.id, b.id]);
});

test("79 rotation includes the threshold-crossing artist with deterministic ties", () => {
  const rows = [
    play(0, 500, { artist: "A" }),
    play(500, 250, { artist: "C" }),
    play(750, 250, { artist: "B" }),
    play(1250, null),
  ];
  assert.equal(query("rotation", rows).months[0].count, 1);
  assert.deepEqual(
    query("rotation", rows, { threshold: 75 }).artists.map((x) => x.name),
    ["A", "B"],
  );
  const r = query("rotation", rows, { threshold: 80 });
  assert.equal(r.months[0].count, 3);
  assert.equal(r.months[0].before, 750);
  assert.equal(r.proof(r.months[0]).seconds, 1000);
  const unidentified = query("rotation", [
    ...rows,
    play(1200, 4000, { artist: "Unknown artist" }),
  ]);
  assert.equal(unidentified.excluded, 1);
  assert.equal(unidentified.months[0].artists, 3);
  assert.equal(unidentified.months[0].total, 1000);
});

test("80 session fifths split boundary-spanning tracks, subtract overlap and use prior profile plays", () => {
  const a = play(0, 750, { trackId: "familiar" }),
    b = play(600, 600, { genre: "Pop" }),
    c = play(1200, 600, { genre: "Pop" });
  const rows = [play(-86400, 60, { trackId: "familiar" }), a, b, c];
  const r = query("evening", rows, { dimension: "familiar" });
  assert.equal(r.n, 1);
  for (const band of r.bands) assert.equal(total(band, "seconds"), 360);
  const known = r.names.indexOf("Familiar");
  assert.equal(r.bands[2][known].seconds, 30);
  assert.deepEqual(r.ids(r.bands[2][known]), [a.id]);
  assert.deepEqual(query("evening", rows, { dimension: "decade" }).names, [
    "1970s",
  ]);
});

test("81 release grid excludes unverified years and preserves both plays and known time", () => {
  const rows = [
    play(0, 60),
    play(0, null, { release: 1978 }),
    play(-365 * 86400, 120),
    play(180, 120, { release: 2030 }),
    play(0, 120, { release: null }),
  ];
  const r = query("eras", rows);
  assert.deepEqual(r.columns, [2025, 2026]);
  assert.equal(r.excluded, 2);
  assert.equal(r.proof({ evidence: r.undated }).plays, 2);
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].total.plays, 3);
  assert.equal(r.entries[0].total.seconds, 180);
  assert.equal(r.proof(r.entries[0].cells[1]).plays, 2);
  assert.deepEqual(
    query("eras", rows, { dimension: "year" }).entries.map((x) => x.label),
    ["1978", "1972"],
  );
});

test("72 paginating shifts registers evidence only for the chosen week set", () => {
  const rows = Array.from({ length: 36 * 5 }, (_, i) =>
    play(7 * 86400 * Math.floor(i / 5) + (i % 5) * 60, 60, {
      artist: "New arrival " + Math.floor(i / 5),
    }),
  );
  const a = query("shifts", rows);
  const b = query("shifts", rows, { page: "2" });
  assert.equal(a.items.length, 12);
  assert.equal(b.items.length, 12);
  assert.equal(a.pages, 3);
  assert.ok(!a.items.some((x) => x.label === b.items[0].label));
  assert.equal(b.proof(b.items[0].a).plays, 40);
  assert.equal(b.proof(b.items[0].up[0]).plays, 5);
  const registered = [];
  const data = prepare({ rows, asOf });
  const selected = selection(data, { year: "all" });
  patterns(
    {
      ...selected,
      evidence: (label) => {
        if (label.startsWith("Change week · "))
          registered.push(label.slice("Change week · ".length));
        return label;
      },
    },
    { panel: "shifts", page: "2" },
  );
  assert.deepEqual(
    registered,
    b.items.map((x) => x.label),
  );
});

test("Night listening counts late minutes by profile and treats the two sides of midnight as neighbours", () => {
  const before = play(0, 600, { at: "2026-01-05T22:55Z" }),
    after = play(0, 300, { at: "2026-01-08T23:05Z" });
  const early = play(0, 600, { at: "2026-01-05T08:00Z", profile: "Other" });
  const r = query("owl", [before, after]);
  assert.equal(r.months[0].splits[0].q[1] % 1440, 0);
  const night = query("owl", [early, before, after]);
  assert.deepEqual(
    night.profiles.map((p) => [p.profile, p.months[0].share]),
    [
      ["Other", 0],
      ["Person", 1],
    ],
  );
  assert.deepEqual(night.ids(night.profiles[1].months[0]), [
    before.id,
    after.id,
  ]);
  const choice = query("owl", [play(0, 1200, { at: "2026-01-06T20:50Z" })], {
    night: 22,
  });
  assert.equal(choice.profiles[0].months[0].share, 0.5);
});

test("Weekly wheel and simultaneous plays divide overnight intervals at midnight and retain contributions", () => {
  const a = play(0, 1200, { at: "2026-01-05T22:55Z" }),
    b = play(0, 600, { at: "2026-01-05T23:00Z", profile: "Other" });
  const w = query("week", [a]);
  assert.equal(w.slots[23].seconds, 300);
  assert.equal(w.slots[24].seconds, 900);
  assert.equal(w.slots[24].starts, 0);
  assert.equal(w.proof(w.slots[24]).seconds, 900);
  const p = query("parallel", [a, b]);
  assert.equal(p.day.label, "2026-01-06");
  assert.equal(p.lines.length, 2);
  assert.equal(p.day.listener - p.day.union, 600);
  assert.equal(p.listener - p.union, 600);
  const dst = query("week", [play(0, 5400, { at: "2026-10-25T00:15Z" })]);
  assert.equal(dst.slots[6 * 24 + 2].seconds, 5400);
  assert.equal(dst.slots[6 * 24 + 2].plays, 1);
});

test("One afternoon of music is one listening date and no later return", () => {
  const album = query("affinity", [play(), play(180), play(360)]);
  assert.equal(album.items[0].kind, "One listening date");
  assert.equal(album.items[0].firstDay, 3);
  assert.equal(album.items[0].active, 1);
  assert.equal(album.items[0].returned, null);
  const returning = query("affinity", [play(), play(5 * 86400)]);
  assert.equal(returning.items[0].returned, 5);
  assert.equal(query("affinity", [play()], {}, {}, day(89)).complete, 0);
});

test("An unfinished date never counts as a surprise for missing evening music", () => {
  const rows = Array.from({ length: 13 }, (_, i) => play(7 * 86400 * i, 1200));
  const today = day(84);
  assert.equal(
    query("unusual", rows, { date: today }, {}, today).dates.includes(today),
    false,
  );
  assert.equal(
    query("unusual", rows, { date: today }, {}, today).covered,
    false,
  );
});

test("Growth shares calendar comparison defaults and offers consecutive spans", () => {
  const rows = [play(-365 * 86400), play()];
  const matching = query("growth", rows, {}, { year: "2026" }, "2026-03-31");
  assert.equal(matching.sides[0].start, "2025-01-01");
  assert.equal(matching.sides[0].end, "2025-03-31");
  const equal = query(
    "growth",
    rows,
    { baseline: "equal" },
    { year: "2026" },
    "2026-03-31",
  );
  assert.equal(equal.sides[0].end, "2025-12-31");
});
