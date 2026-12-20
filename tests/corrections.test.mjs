import test from "node:test";
import assert from "node:assert/strict";
import { createAdmin, readCorrections } from "../server/admin.mjs";
import { prepare, ranking } from "../server/core.mjs";
import { projectLibrary } from "../server/corrections.mjs";
import { songKey } from "../server/track-review.mjs";
import { submit } from "./admin-storage.mjs";

function fixture() {
  const rows = [];
  function add(albumId, titles, profile = "Alex") {
    titles.forEach((track, i) => {
      const n = rows.length + 1;
      rows.push({
        id: String(n),
        albumId,
        album: "Night Lines · " + albumId,
        artist: "Mira Vale",
        track,
        trackId: albumId + i,
        source: "Loom",
        at: new Date(Date.UTC(2026, 1, 1, 14, n * 3)).toISOString(),
        seconds: 165,
        genre: "Unknown",
        sourceScope: "private-scope",
        profile,
        profileId: "user-" + profile,
        image: "art-" + albumId,
        archived: albumId === "LP",
      });
    });
  }
  add("LP", ["A1 Blue Hour", "A2 Open Water", "A3 This Morning"]);
  add("CD", ["Blue Hour", "Open Water", "This Morning"]);
  add("Mix", [
    "Blue Hour (Dolby Atmos)",
    "Open Water (After Midnight)",
    "This Morning (Sunrise)",
  ]);
  add("Bonus", ["Blue Hour (2015 Remaster)", "Open Water (Live)"]);
  add("Other", ["Long Walk"], "Sam");
  const editions = [
    {
      key: "CD",
      verified: "2026-02-01",
      expected: 3,
      details: {
        artist: "Mira Vale",
        album: "Night Lines · CD",
        inLibrary: true,
      },
      tracks: rows.slice(3, 6).map((r, i) => ({
        trackId: r.trackId,
        title: r.track,
        disc: 1,
        number: i + 1,
      })),
    },
  ];
  const base = {
    rows,
    editions,
    owned: new Set(["CD"]),
    artKeys: new Set(rows.map((r) => r.image)),
    mode: "live",
    asOf: "2026-02-28",
  };
  async function report() {
    const { changes, version } = await readCorrections(null);
    return prepare({
      ...projectLibrary(base, changes),
      correctionVersion: version,
    });
  }
  const admin = createAdmin({ demo: true, report, invalidate() {} });
  const overview = () => submit(admin, { action: "overview" });
  const send = async (change, action = "apply", status = 200) => {
    const { version, revision } = await overview();
    return submit(admin, { action, version, revision, change }, status);
  };
  return { base, report, overview, send, admin };
}
const group = { kind: "albums", sources: ["Mix", "CD", "Bonus"], target: "LP" };
const promote = {
  kind: "regroup",
  target: "LP",
  main: "CD",
  members: ["CD", "Mix", "LP", "Bonus"],
};
const toggle = (id, active = false) => ({ kind: "toggle", id, active });

test("rebuild groups, review ambiguous tracks and undo out of order without losing independent changes", async () => {
  const { base, report, overview, send, admin } = fixture();
  const raw = structuredClone(base.rows);
  await send(group);
  const initial = await overview();
  const originalId = initial.changes[0].id;
  assert.equal(initial.groups[0].count, 11);
  assert.equal(initial.groups[0].members[0].archived, true);
  assert.equal(
    initial.groups[0].members.find((m) => m.id === "CD").verified,
    true,
  );
  await send({ kind: "genre", target: "LP", genre: "Folk" });
  await send({
    kind: "artwork",
    target: "LP",
    source: "Other",
    image: "art-Other",
  });
  await send({ kind: "profile", ids: ["1"], target: "Sam" });
  const before = await overview();
  const move = before.changes[0];
  assert.ok(move.keywords.includes("Mira Vale"));
  assert.ok(!JSON.stringify(move).includes("private-scope"));
  const preview = await send(promote, "preview");
  assert.equal(preview.count, 11);
  assert.equal(preview.impact.albums, 11);
  assert.equal(preview.impact.artwork, 0);
  assert.equal(preview.impact.genres, 0);
  assert.equal(preview.impact.profiles, 0);
  assert.ok(preview.impact.related.includes(move.label));
  assert.deepEqual(await overview(), before);
  for (const members of [["LP"], ["LP", "Mix"], ["CD", "bad"], ["CD", "CD"]])
    await send({ ...promote, members }, "apply", 400);
  await send(promote);
  const promoted = await overview();
  assert.equal(promoted.groups[0].target, "CD");
  assert.match(
    promoted.changes.find((c) => c.id === originalId).blocked,
    /Change main edition/,
  );
  await send(toggle(originalId), "apply", 400);
  await submit(
    admin,
    {
      action: "apply",
      revision: before.revision,
      version: before.version,
      change: toggle(move.id),
    },
    409,
  );
  const rows = (await report()).rows;
  assert.ok(
    rows
      .slice(0, 11)
      .every(
        (r) =>
          r.image === "art-Other" && r.albumId === "CD" && r.genre === "Folk",
      ),
  );
  assert.equal(rows[0].profile, "Sam");
  assert.equal(ranking(rows, "trackId")[0].count, 4);
  assert.equal(rows[10].trackId, "Bonus1");
  assert.equal(promoted.suggestions.length, 2);
  assert.ok(
    promoted.suggestions.every(
      (s) => s.trackId !== "Bonus1" && !s.track.includes("Live"),
    ),
  );
  const decisions = promoted.suggestions.map((s, i) => ({
    source: s.source,
    trackId: i ? null : s.candidates[0].trackId,
  }));
  const matches = { kind: "matches", decisions };
  await send(
    { ...matches, decisions: [decisions[0], decisions[0]] },
    "apply",
    400,
  );
  const matchImpact = await send(matches, "preview");
  assert.equal(matchImpact.count, 2);
  assert.equal(matchImpact.impact.tracks, 1);
  await send(matches);
  const after = await overview();
  assert.equal(after.suggestions.length, 0);
  assert.equal((await report()).rows.filter((r) => r.approvedMatch).length, 1);
  const undoProfile = await send(toggle(move.id), "preview");
  assert.equal(undoProfile.impact.profiles, 1);
  await send(toggle(move.id));
  assert.equal((await report()).rows[0].profile, "Alex");
  assert.equal((await overview()).suggestions.length, 0);
  await send(toggle(move.id, true));
  assert.equal((await report()).rows[0].profile, "Sam");
  await send(toggle(after.changes[0].id));
  assert.equal((await overview()).suggestions.length, 2);
  await send(toggle(after.changes[0].id, true));
  const smaller = {
    kind: "regroup",
    target: "CD",
    main: "CD",
    members: ["CD", "Mix", "LP"],
  };
  await send(smaller);
  assert.equal((await overview()).groups[0].count, 9);
  assert.equal((await report()).rows[9].albumId, "Bonus");
  const dissolve = { ...smaller, members: [] };
  const dissolveImpact = await send(dissolve, "preview");
  assert.match(dissolveImpact.impact.warnings.join(" "), /Approved/);
  await send(dissolve);
  assert.equal((await overview()).groups.length, 0);
  const separate = (await report()).rows;
  assert.equal(separate[0].genre, "Folk");
  assert.equal(separate[3].genre, "Unknown");
  assert.equal(separate[0].image, "art-Other");
  assert.equal(separate[3].image, "art-CD");
  assert.equal(separate[0].profile, "Sam");
  await send(undefined, "undo");
  assert.equal((await overview()).groups[0].count, 9);
  assert.equal((await report()).rows.filter((r) => r.approvedMatch).length, 1);
  assert.deepEqual(base.rows, raw);
  for (const c of (await overview()).changes.filter((c) => c.active))
    await send(toggle(c.id));
  assert.deepEqual((await report()).rows, prepare(base).rows);
});

test("a saved song correction survives regrouping and a fresh import. A newer decision still wins after redo", async () => {
  const { base, report, overview, send } = fixture();
  const source = songKey(base.rows[6]);
  await send({
    kind: "track",
    source,
    target: "Other",
    artist: "Mira Vale",
    trackId: "Other0",
  });
  const id = (await overview()).changes[0].id;
  await send(group);
  const preview = await send(promote, "preview");
  assert.match(preview.impact.warnings.join(" "), /manual song/);
  await send(promote);
  base.rows.push({ ...base.rows[6], id: "future", at: "2026-02-02T18:00:00Z" });
  assert.deepEqual(
    (await report()).rows
      .filter((r) => songKey(r) === source)
      .map((r) => r.albumId),
    ["Other", "Other"],
  );
  await send({
    kind: "track",
    source,
    album: "New Album",
    artist: "New Artist",
  });
  const newer = (await overview()).changes[0].id;
  await send(toggle(id));
  assert.equal((await send(toggle(id, true), "preview")).count, 0);
  await send(toggle(id, true));
  assert.equal((await report()).rows.at(-1).album, "New Album");
  await send(toggle(newer));
  assert.equal((await report()).rows.at(-1).albumId, "Other");
  for (const c of (await overview()).changes.filter((c) => c.active))
    await send(toggle(c.id));
});

test("promoting a manually entered album keeps its own title, plays and artist", async () => {
  const { base, report, overview, send } = fixture();
  await send({
    kind: "track",
    source: songKey(base.rows[6]),
    album: "Colour Bars",
    artist: "Mira Vale",
  });
  const custom = (await report()).rows[6].albumId;
  await send({ kind: "albums", sources: [custom], target: "CD" });
  const member = (await overview()).groups[0].members[1];
  assert.equal(member.album, "Colour Bars");
  assert.equal(member.count, 1);
  assert.equal(member.artist, "Mira Vale");
  await send({
    kind: "regroup",
    target: "CD",
    main: custom,
    members: ["CD", custom],
  });
  const plays = (await report()).rows.filter((r) => r.albumId === custom);
  assert.equal(plays.length, 4);
  assert.ok(plays.every((r) => r.album === "Colour Bars"));
  for (const c of (await overview()).changes.filter((c) => c.active))
    await send(toggle(c.id));
});

test("hidden edition refresh invalidates previews, main plays count in impact and a cover stays independently reversible", async () => {
  const { base, report, overview, send, admin } = fixture();
  await send({
    kind: "artwork",
    target: "LP",
    source: "Other",
    image: "art-Other",
  });
  const artId = (await overview()).changes[0].id;
  await send({ kind: "genre", target: "CD", genre: "Blues" });
  const preview = await send(group, "preview");
  assert.equal(preview.count, 11);
  assert.equal(preview.impact.genres, 8);
  await send(group);
  const prior = await overview();
  assert.equal(prior.changes[0].count, 11);
  base.editions[0].tracks[1].title = "Open Waters";
  await submit(
    admin,
    {
      action: "apply",
      revision: prior.revision,
      version: prior.version,
      change: promote,
    },
    409,
  );
  assert.equal((await send(toggle(artId), "preview")).impact.artwork, 11);
  await send(toggle(artId));
  assert.ok(
    (await report()).rows.slice(0, 11).every((r) => r.image === "art-LP"),
  );
  for (const c of (await overview()).changes.filter((c) => c.active))
    await send(toggle(c.id));
});

test("album batches preview the queue and preserve independent song decisions and covers", async (t) => {
  const { base, report, overview, send, admin } = fixture();
  t.after(async () => {
    for (const c of (await overview()).changes.filter((c) => c.active))
      await send(toggle(c.id));
  });
  const raw = structuredClone(base.rows);
  await send({
    kind: "artwork",
    target: "CD",
    source: "Other",
    image: "art-Other",
  });
  const before = await overview();
  const cover = before.changes[0].id;
  const list = {
    action: "albumMatches",
    version: before.version,
    revision: before.revision,
  };
  const page = await submit(admin, list);
  assert.equal(page.total, before.albumMatches);
  assert.equal(page.total, 1);
  assert.doesNotMatch(JSON.stringify(page), /private-scope|user-Alex/);
  const [album] = page.groups;
  assert.equal(album.songs.length, 3);
  assert.equal(album.candidates[0].id, "CD");
  const change = {
    kind: "assignments",
    decisions: album.songs.map((s) => ({ source: s.id, target: "CD" })),
  };
  const preview = await send(change, "preview");
  assert.equal(preview.count, 3);
  assert.equal(preview.impact.albums, 3);
  assert.equal(preview.impact.unmatched, 3);
  assert.equal(preview.impact.tracks, 0);
  assert.deepEqual(await overview(), before);
  await send(change);
  await submit(admin, list, 409);
  await send(change, "apply", 400);
  const linked = await overview();
  const batch = linked.changes[0];
  assert.match(batch.keywords, /Open Water/);
  assert.equal(linked.albumMatches, 0);
  assert.equal(linked.suggestions.length, 3);
  assert.equal((await report()).rows[0].image, "art-Other");
  await send(toggle(cover));
  assert.equal((await report()).rows[0].image, "art-CD");
  const decisions = linked.suggestions.map((s, i) => ({
    source: s.source,
    trackId: i ? s.candidates[0].trackId : null,
  }));
  await send({ kind: "matches", decisions });
  assert.equal((await overview()).suggestions.length, 0);
  const approved = (await report()).rows;
  assert.equal(approved.filter((r) => r.approvedMatch).length, 2);
  assert.equal(approved.length, raw.length);
  assert.equal((await send(toggle(batch.id), "preview")).count, 3);
  await send(toggle(batch.id));
  assert.equal((await overview()).albumMatches, 1);
  assert.equal((await overview()).suggestions.length, 0);
  await send(toggle(batch.id, true));
  assert.deepEqual((await report()).rows, approved);
  assert.deepEqual(base.rows, raw);
});
