import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { prepare } from "../server/core.mjs";
import {
  household,
  householdStore,
  handleHousehold,
} from "../server/household.mjs";
const people = [
  "Listener one",
  "Listener two",
  "Listener three",
  "Four",
  "Five",
];
const songs = Array.from(
  { length: 50 },
  (_, i) => "song-" + String(i).padStart(2, "0"),
);
const data = prepare({
  asOf: "2024-12-31",
  rows: songs.map((trackId, i) => ({
    at: "2024-02-02T03:04:05Z",
    trackId,
    profile: people[i % people.length],
    id: String(i),
  })),
});
const report = async () => data;
const ballot = (store, value) =>
  household(store, report, "ballot", "2024", value ? { value } : undefined);

test("39 seals votes, accepts only the chosen group, and awards 10 through 1 points exactly once", async () => {
  const store = householdStore();
  const participants = people.slice(0, 2);
  const vote = { profile: people[0], participants, tracks: songs.slice(0, 10) };
  for (const wrong of [
    { tracks: songs.slice(0, 9) },
    { tracks: Array(10).fill(songs[0]) },
    { tracks: [...songs.slice(0, 9), "invalid"] },
    { participants: [people[0]] },
    { profile: people[4] },
  ]) {
    await assert.rejects(ballot(store, { ...vote, ...wrong }), { status: 400 });
  }
  const first = await ballot(store, vote);
  assert.deepEqual(first, {
    version: 1,
    value: { participants, voted: [people[0]], results: null },
  });
  assert.deepEqual(await ballot(store), first);
  await assert.rejects(ballot(store, vote), { status: 409 });
  await assert.rejects(
    ballot(store, { ...vote, participants: people, profile: people[1] }),
    { status: 409 },
  );
  const { value } = await ballot(store, {
    ...vote,
    profile: people[1],
    tracks: [songs[1], ...songs.slice(10, 19)],
  });
  assert.deepEqual(value.results[0], {
    trackId: songs[1],
    points: 19,
    rank: 1,
    topVotes: [people[1]],
  });
  assert.equal(
    value.results.reduce((n, r) => n + r.points, 0),
    110,
  );
  assert.ok(value.results.slice(1).every((r) => !r.topVotes.length));
  assert.equal(value.results.length, 19);
  assert.equal(
    JSON.stringify(await store.read("ballot", "2024")).includes('"scores"'),
    false,
  );
});
test("39 simultaneous submissions keep all five votes, share places and include all ranks through 40", async () => {
  const store = householdStore();
  await Promise.all(
    people.map((profile, i) =>
      ballot(store, {
        profile,
        participants: people,
        tracks: songs.slice(i * 10, i * 10 + 10),
      }),
    ),
  );
  const { value } = await ballot(store);
  assert.equal(value.voted.length, 5);
  assert.equal(value.results.length, 40);
  assert.deepEqual(value.results[0], {
    trackId: songs[0],
    points: 10,
    rank: 1,
    topVotes: [people[0]],
  });
  assert.equal(value.results.at(-1).points, 3);
  assert.deepEqual(
    value.results.slice(0, 6).map((r) => r.rank),
    [1, 1, 1, 1, 1, 6],
  );
});
test("39 a renamed profile cannot strand a ballot after the roster locks", async () => {
  const store = householdStore();
  const participants = people.slice(0, 2);
  const value = {
    participants,
    tracks: songs.slice(0, 10),
    profile: participants[0],
  };
  await ballot(store, value);
  const afterRename = async () =>
    assert.fail(
      "A frozen ballot must work without reading another music report",
    );
  const result = await household(store, afterRename, "ballot", "2024", {
    value: { ...value, profile: participants[1] },
  });
  assert.equal(result.value.results[0].points, 20);
});
test("51 and 65 protect separate scopes and never replace concurrent edits silently", async () => {
  const store = householdStore();
  const book = (value) =>
    household(store, report, "scrapbook", "family", value);
  assert.deepEqual(await book(), { version: 0, value: null });
  const memory = (title) => ({
    id: title,
    title,
    text: "Note",
    day: "2024-06-01",
    profile: null,
    attachment: null,
  });
  const posts = await Promise.allSettled(
    ["Rain", "Sun"].map((note) => book({ version: 0, value: [memory(note)] })),
  );
  assert.equal(posts.filter((v) => v.status === "fulfilled").length, 1);
  assert.equal(posts.find((v) => v.status === "rejected").reason.status, 409);
  const first = await book();
  const saved = await book({
    version: 1,
    value: [...first.value, memory("Two")],
  });
  assert.equal(saved.version, 2);
  await assert.rejects(book({ version: 1, value: [] }), { status: 409 });
  assert.deepEqual(await book(), saved);
  await assert.rejects(
    book({ version: 2, value: [memory("A"), memory("A")] }),
    { status: 400 },
  );
  await assert.rejects(
    household(store, report, "challenge", '["","2024-06"]', {
      version: 0,
      value: [{ id: "bad" }],
    }),
    { status: 400 },
  );
  await assert.rejects(
    household(store, report, "challenge", '["","2024-13"]'),
    { status: 400 },
  );
  assert.equal(
    (await household(store, report, "challenge", '["","2024-06"]')).value,
    null,
  );
  await assert.rejects(
    book({ version: 2, value: { note: "x".repeat(262145) } }),
    { status: 413 },
  );
  await assert.rejects(household(store, report, "history", "family", {}), {
    status: 400,
  });
  assert.equal(
    (await household(householdStore(), report, "scrapbook", "family")).value,
    null,
  );
});
test("household endpoint refuses cross-origin, wrong content, forged scope, oversized and invalid JSON writes", async () => {
  const api = handleHousehold(householdStore(), report);
  const send = async (
    overrides = {},
    body = '{"version":0,"value":[]}',
    method = "POST",
  ) => {
    const req = Object.assign(Readable.from([Buffer.from(body)]), {
      method,
      headers: {
        host: "dashboard.example:3120",
        origin: "http://dashboard.example:3120",
        "sec-fetch-site": "same-origin",
        "x-wrapped": "household",
        "content-type": "application/json",
        ...overrides,
      },
    });
    const res = {
      statusCode: 200,
      setHeader() {},
      end(s) {
        this.body = JSON.parse(s);
      },
    };
    await api(
      req,
      res,
      new URL(
        "http://dashboard.example:3120/api/household?kind=scrapbook&scope=family",
      ),
    );
    return res;
  };
  for (const headers of [
    { origin: "https://another.example" },
    { "sec-fetch-site": "cross-site" },
    { "content-type": "text/plain" },
    { "x-wrapped": undefined },
  ]) {
    assert.equal((await send(headers)).statusCode, 403);
  }
  assert.equal((await send({}, "", "DELETE")).statusCode, 405);
  assert.equal((await send({}, "{")).statusCode, 400);
  assert.equal((await send({}, "!".repeat(270000))).statusCode, 413);
  assert.equal((await send()).body.version, 1);
  assert.deepEqual((await send({}, "", "GET")).body.value, []);
});

test("39 voters share a frozen catalogue and joint first place after the library changes", async () => {
  const store = householdStore();
  const participants = people.slice(0, 2);
  let library = { ...data, rows: data.rows.slice(0, 2) };
  const submit = (i, tracks) =>
    household(
      store,
      async () => library,
      "ballot",
      "2024",
      { value: { participants, profile: participants[i], tracks } },
      true,
    );
  const voted = await submit(0, songs.slice(0, 2));
  assert.deepEqual(
    voted.value.catalog.map((s) => s.trackId),
    songs.slice(0, 2),
  );
  assert.equal(voted.value.scores, undefined);
  assert.equal(voted.value.results, null);
  library = data;
  await assert.rejects(submit(1, [songs[0], songs[2]]), { status: 400 });
  library = { ...data, rows: data.rows.slice(1) };
  const { value } = await submit(1, [songs[1], songs[0]]);
  assert.deepEqual(
    value.results.map((s) => [s.rank, s.points, s.topVotes]),
    [
      [1, 19, [people[0]]],
      [1, 19, [people[1]]],
    ],
  );
});
test("39 existing partially voted charts keep their scores when a catalogue is first attached", async () => {
  const store = householdStore(),
    participants = people.slice(0, 2);
  await store.write("ballot", "2024", 0, {
    participants,
    voted: [participants[0]],
    scores: [{ trackId: songs[0], points: 10, topVotes: [participants[0]] }],
  });
  const { value } = await ballot(store, {
    participants,
    profile: participants[1],
    tracks: songs.slice(0, 10),
  });
  assert.deepEqual(value.results[0], {
    trackId: songs[0],
    rank: 1,
    points: 20,
    topVotes: participants,
  });
});
