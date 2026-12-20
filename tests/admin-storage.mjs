import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  applyCorrections,
  createAdmin,
  readCorrections,
} from "../server/admin.mjs";
import { prepare } from "../server/core.mjs";

export async function submit(
  handle,
  input,
  status = 200,
  headers = {},
  method = "POST",
) {
  const req = Readable.from([Buffer.from(JSON.stringify(input))]);
  req.method = method;
  req.headers = {
    "content-type": "application/json",
    "x-wrapped-admin": "1",
    host: "local.example",
    origin: "https://local.example",
    ...headers,
  };
  const res = {
    statusCode: 200,
    setHeader(k, v) {
      this[k] = v;
    },
    end(raw) {
      this.value = JSON.parse(raw);
    },
  };
  await handle(req, res);
  assert.ok(
    [status].flat().includes(res.statusCode),
    JSON.stringify(res.value),
  );
  assert.equal(res["cache-control"], "no-store");
  if (res.statusCode !== 200)
    assert.deepEqual(Object.keys(res.value), ["error"]);
  return res.value;
}

// Run only from tests/storage.mjs inside its disposable schema.
export async function checkAdminStorage({ pool, schema, dataset }, fullSync) {
  const report = async () =>
    prepare({ ...(await dataset()), asOf: "2026-03-01" });
  const create = () => createAdmin({ pool, report, invalidate() {} });
  const initial = await report();
  const play = initial.rows.find((r) => r.profileId === "f2");
  const target = initial.rows.find((r) => r.profileId === "f1");
  const change = {
    action: "apply",
    version: initial.correctionVersion,
    revision: initial.revision,
    change: { kind: "profile", ids: [play.id], target: target.profile },
  };
  const writes = await Promise.all([
    submit(create(), change, [200, 409]),
    submit(create(), change, [200, 409]),
  ]);
  assert.equal(writes.filter((r) => r.ok).length, 1);
  assert.equal(writes.filter((r) => r.error).length, 1);

  await schema();
  const saved = await report();
  assert.equal(saved.correctionVersion, initial.correctionVersion + 1);
  assert.equal(
    saved.rows.find((r) => r.id === play.id).profileId,
    target.profileId,
  );
  const original = await pool.query("SELECT body FROM plays WHERE id=$1", [
    play.id,
  ]);
  assert.equal(original.rows[0].body.profileId, play.profileId);
  // Reload the persisted change and simulate a new key from a library re-index.
  const [rekeyed] = applyCorrections(
    [{ ...original.rows[0].body, id: "rekeyed", trackId: "test/777" }],
    await readCorrections(pool),
  );
  assert.equal(rekeyed.profileId, target.profileId);

  await submit(create(), {
    action: "undo",
    version: saved.correctionVersion,
    revision: saved.revision,
  });
  const undone = await report();
  assert.equal(undone.correctionVersion, initial.correctionVersion + 2);
  assert.deepEqual(undone.rows, initial.rows);
  await submit(create(), change, 409);
  const request = async (action, params = {}) => {
    const { version, revision } = await submit(create(), {
      action: "overview",
    });
    return submit(create(), { action, version, revision, ...params });
  };
  const tracks = await request("tracks", { filter: "all" });
  const [disabled] = (await readCorrections(pool)).history;
  assert.equal(disabled.active, false);
  const source = tracks.tracks[0].id;
  await request("apply", {
    change: {
      kind: "track",
      source,
      artist: "Demo artist",
      album: "New title",
    },
  });
  const waiting = await request("genres", { search: "New title" });
  assert.equal(waiting.plays, tracks.tracks[0].count);
  await request("apply", {
    change: { kind: "genre", target: waiting.albums[0].id, genre: "Folk" },
  });
  await schema();
  // A selective redo survives a fresh database read, without reordering or
  // losing the newer genre and song corrections.
  const flip = (active) =>
    request("apply", { change: { kind: "toggle", id: disabled.id, active } });
  await flip(true);
  assert.equal(
    (await report()).rows.find((r) => r.id === play.id).profileId,
    target.profileId,
  );
  assert.deepEqual(
    (await readCorrections(pool)).changes.map((c) => c.kind),
    ["genre", "track", "profile"],
  );
  await request("apply", {
    change: { kind: "albums", sources: ["test/8"], target: "test/7" },
  });
  const grouped = await report();
  const priorRules = await readCorrections(pool);
  assert.equal(grouped.rows.filter((r) => r.albumId === "test/7").length, 2);
  await fullSync();
  assert.deepEqual(await readCorrections(pool), priorRules);
  assert.deepEqual((await report()).rows, grouped.rows);
  await request("undo");
  await flip(false);
  const updated = await report();
  assert.equal(updated.rows.length, initial.rows.length);
  assert.equal(
    updated.rows.filter(
      (r) =>
        r.artist === "Demo artist" && r.genre === "Folk" && r.genreOverride,
    ).length,
    waiting.plays,
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM plays WHERE body->>'artist'='Demo artist' OR body ? 'genreOverride'",
      )
    ).rows[0].n,
    0,
  );
  await request("undo");
  await request("undo");
  assert.deepEqual((await report()).rows, initial.rows);
}
