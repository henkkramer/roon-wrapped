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

test("Match albums creates an editable group with automatic and reviewed matches and independent artwork", async (t) => {
  const { base, report, overview, send, admin } = fixture();
  t.after(async () => {
    for (const c of (await overview()).changes.filter((c) => c.active))
      await send(toggle(c.id));
  });
  base.rows[2].track = "A3 This Morning (Sunrise)";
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
    kind: "groupMatches",
    decisions: [{ source: album.source, target: "CD" }],
  };
  const preview = await send(change, "preview");
  assert.equal(preview.count, 3);
  assert.equal(preview.impact.albums, 3);
  assert.equal(preview.impact.autoMatched, 2);
  assert.equal(preview.impact.unmatched, 1);
  assert.equal(preview.impact.tracks, 2);
  assert.deepEqual(await overview(), before);
  await send(change);
  await submit(admin, list, 409);
  await send(change, "apply", 400);
  const linked = await overview();
  const batch = linked.changes[0];
  assert.equal(batch.kind, "albums");
  assert.equal(batch.count, 3);
  assert.equal(linked.groups.length, 1);
  assert.equal(linked.groups[0].target, "CD");
  assert.deepEqual(
    linked.groups[0].members.map((m) => [m.id, m.count]),
    [
      ["CD", 3],
      ["LP", 3],
    ],
  );
  assert.equal(linked.albumMatches, 0);
  assert.equal(linked.suggestions.length, 1);
  assert.equal(linked.suggestions[0].track, base.rows[2].track);
  assert.ok(!linked.suggestions[0].assigned);
  assert.equal((await report()).rows[0].image, "art-Other");
  await send(toggle(cover));
  assert.equal((await report()).rows[0].image, "art-CD");
  const decisions = linked.suggestions.map((s) => ({
    source: s.source,
    trackId: s.candidates[0].trackId,
  }));
  await send({ kind: "matches", decisions });
  assert.equal((await overview()).suggestions.length, 0);
  const approved = (await report()).rows;
  assert.equal(approved.filter((r) => r.approvedMatch).length, 1);
  assert.equal(approved.filter((r) => r.autoMatched).length, 2);
  assert.equal(approved.length, raw.length);
  const dissolve = { kind: "regroup", target: "CD", members: [] };
  await send(dissolve);
  assert.equal((await overview()).groups.length, 0);
  assert.deepEqual((await report()).rows, prepare(base).rows);
  await send(undefined, "undo");
  assert.deepEqual((await report()).rows, approved);
  assert.equal((await send(toggle(batch.id), "preview")).count, 3);
  await send(toggle(batch.id));
  assert.equal((await overview()).albumMatches, 1);
  assert.equal((await overview()).suggestions.length, 0);
  await send(toggle(batch.id, true));
  assert.deepEqual((await report()).rows, approved);
  assert.deepEqual(base.rows, raw);
});

test("Match albums saves multiple groups together with independent undo and preserves existing members", async (t) => {
  const { base, report, overview, send } = fixture();
  t.after(async () => {
    for (const c of (await overview()).changes.filter((c) => c.active))
      await send(toggle(c.id));
  });
  for (const row of base.rows) if (row.albumId === "Mix") row.archived = true;
  base.rows.push({
    ...base.rows.at(-1),
    id: "another",
    albumId: "Tape",
    album: "Night Lines · Tape",
    trackId: "Tape0",
    archived: true,
    at: "2026-02-02T18:00:00Z",
  });
  await send({ kind: "albums", sources: ["Bonus"], target: "CD" });
  const before = await overview();
  const raw = structuredClone(base.rows);
  const change = {
    kind: "groupMatches",
    decisions: [
      { source: "LP", target: "CD" },
      { source: "Tape", target: "Other" },
      { source: "Mix", target: "CD" },
    ],
  };
  await send(
    {
      ...change,
      decisions: [...change.decisions, { source: "missing", target: "CD" }],
    },
    "apply",
    400,
  );
  const preview = await send(change, "preview");
  assert.equal(preview.count, 7);
  assert.equal(preview.impact.albums, 7);
  assert.deepEqual(await overview(), before);
  await send(change);
  const after = await overview();
  assert.equal(after.version, before.version + 1);
  assert.equal(after.albumMatches, 0);
  assert.equal(after.groups.length, 2);
  assert.deepEqual(
    after.groups.map((g) => [
      g.target,
      g.count,
      g.members.map((m) => m.id).sort(),
    ]),
    [
      ["CD", 11, ["Bonus", "CD", "LP", "Mix"]],
      ["Other", 2, ["Other", "Tape"]],
    ],
  );
  const edits = after.changes.slice(0, 2);
  assert.ok(edits.every((c) => c.kind === "albums"));
  assert.deepEqual(edits.map((c) => c.count).sort(), [1, 6]);
  const grouped = (await report()).rows;
  const identities = (rows) =>
    rows.map(({ id, profile, seconds }) => [id, profile, seconds]);
  assert.deepEqual(identities(grouped), identities(raw));
  const cd = edits.find((c) => c.count === 6);
  await send(toggle(cd.id));
  const undone = await overview();
  assert.deepEqual(
    undone.groups.map((g) => [g.target, g.count]),
    [
      ["CD", 5],
      ["Other", 2],
    ],
  );
  assert.equal(undone.albumMatches, 2);
  assert.equal((await report()).rows.at(-1).albumId, "Other");
  await send(toggle(cd.id, true));
  assert.deepEqual((await report()).rows, grouped);
  assert.deepEqual(base.rows, raw);
  // A new song from a grouped edition follows its group for any listener.
  base.rows.push({
    ...raw.at(-1),
    id: "later",
    track: "New song",
    trackId: "Tape1",
    profile: "Alex",
    profileId: "user-Alex",
    archived: false,
    at: "2026-02-03T18:00:00Z",
  });
  const future = (await report()).rows.at(-1);
  assert.equal(future.albumId, "Other");
  assert.equal(future.trackId, "Tape1");
  assert.equal(future.profile, "Alex");
});

test("Match albums accepts an unplayed main edition without moving an individually corrected song", async (t) => {
  const { base, report, overview, send } = fixture();
  t.after(async () => {
    for (const c of (await overview()).changes.filter((c) => c.active))
      await send(toggle(c.id));
  });
  base.rows = base.rows.filter((r) => r.albumId !== "CD");
  await send({
    kind: "track",
    source: songKey(base.rows[0]),
    artist: "Mira Vale",
    target: "Other",
    trackId: "Other0",
  });
  const before = (await report()).rows;
  assert.ok(!before.some((r) => r.albumId === "CD"));
  const change = {
    kind: "groupMatches",
    decisions: [{ source: "LP", target: "CD" }],
  };
  const preview = await send(change, "preview");
  assert.equal(preview.count, 2);
  assert.equal(preview.impact.autoMatched, 2);
  await send(change);
  const { groups, changes } = await overview();
  assert.equal(groups[0].target, "CD");
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].members[0].count, 0);
  assert.equal(groups[0].members[0].inLibrary, true);
  assert.equal(groups[0].members[0].verified, true);
  const grouped = (await report()).rows;
  assert.deepEqual(grouped[0], before[0]);
  assert.deepEqual(
    grouped.slice(1, 3).map((r) => r.trackId),
    ["CD1", "CD2"],
  );
  await send(toggle(changes[0].id));
  assert.deepEqual((await report()).rows, before);
});

test("Album finder previews, undo and redo respect individual song corrections and never create groups", async (t) => {
  const { overview, admin, report, base, send } = fixture();
  t.after(async () => {
    for (const c of (await overview()).changes.filter((c) => c.active))
      await send(toggle(c.id));
  });
  const original = structuredClone(base.rows);
  const { version, revision } = await overview();
  const queue = await submit(admin, {
    version,
    revision,
    action: "songAlbums",
    search: "Open Water",
  });
  assert.equal(queue.total, 1);
  assert.equal(queue.songs[0].id, songKey(original[1]));
  const change = {
    kind: "songAlbums",
    decisions: original
      .slice(0, 2)
      .map((row) => ({ source: songKey(row), target: "CD" })),
  };
  const preview = await send(change, "preview");
  assert.equal(preview.count, 2);
  assert.equal(preview.impact.albums, 2);
  assert.equal((await overview()).version, version);
  await send(change);
  const after = await overview();
  const entry = after.changes[0];
  assert.equal(entry.kind, "songAlbums");
  assert.equal(after.suggestions.filter((s) => s.assigned).length, 2);
  assert.deepEqual(after.groups, []);
  await submit(admin, { version, revision, action: "apply", change }, 409);
  await send({
    kind: "track",
    source: change.decisions[0].source,
    artist: original[0].artist,
    target: "Other",
    trackId: "Other0",
  });
  await send(toggle(entry.id));
  assert.deepEqual(
    (await report()).rows.slice(0, 3).map((r) => r.albumId),
    ["Other", "LP", "LP"],
  );
  await send(toggle(entry.id, true));
  assert.deepEqual(
    (await report()).rows.slice(0, 3).map((r) => r.albumId),
    ["Other", "CD", "LP"],
  );
  assert.deepEqual(base.rows, original);
});
