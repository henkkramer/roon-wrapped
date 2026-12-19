import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { extract } from "../scripts/export-history.mjs";
import { checkBackup } from "../server/recover.mjs";
import { absentPlays } from "../server/archive.mjs";

const play = {
  source: "Loom",
  sourceScope: "scope",
  profileId: "one",
  profile: "Taylor",
  id: "a".repeat(64),
  trackId: "example/1",
  track: 'A "quote" and a \\ slash\nnext',
  album: "Demo",
  artist: "Singer",
  seconds: 20,
  at: "2026-03-19T13:00:00.000Z",
};
const other = { ...play, id: "b".repeat(64) };
const snapshot = (...rows) => ({ format: "wrapped-plays-v1", rows });

test("recovery requires the whole COPY stream and all requested records", async () => {
  const header = "COPY public.plays (id, body) FROM stdin;\n";
  const line = (r) =>
    r.id + "\t" + JSON.stringify(r).replaceAll("\\", "\\\\") + "\n";
  const body = header + line(other) + line(play);
  const stream = () => Readable.from([body + "\\.\n"]);
  assert.deepEqual(await extract(stream(), new Set([play.id])), snapshot(play));
  await assert.rejects(extract(stream(), new Set(["missing"])));
  await assert.rejects(extract(Readable.from([body])));
  await assert.rejects(extract(Readable.from([body + line(play) + "\\.\n"])));
});

test("restore rejects unrelated profiles and duplicates before writing", () => {
  assert.throws(() =>
    checkBackup(snapshot(play), [{ ...other, sourceScope: "different" }]),
  );
  assert.throws(() => checkBackup(snapshot(play, play), [other]));
  assert.throws(() =>
    checkBackup(snapshot({ ...play, seconds: -10 }), [other]),
  );
  assert.deepEqual(checkBackup(snapshot(play, other), [other]), [play]);
});

test("re-indexed plays consume one exact moment after matching existing IDs first", () => {
  assert.deepEqual(absentPlays([play, other], [{ ...other, seconds: 10 }]), [
    play,
  ]);
  for (const changes of [
    { seconds: null },
    { seconds: 19 },
    { sourceScope: "other" },
    { at: "2026-03-19T13:00:00.001Z" },
  ]) {
    assert.deepEqual(absentPlays([play], [{ ...other, ...changes }]), [play]);
  }
  assert.deepEqual(absentPlays([play], [other]), []);
});
