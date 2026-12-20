import test from "node:test";
import assert from "node:assert/strict";
import { genreCandidates } from "../collector/genre-recovery.mjs";
import { createAdmin } from "../server/admin.mjs";
import { submit } from "./admin-storage.mjs";

const now = Date.parse("2026-03-26T03:00:00Z");
const day = 86400000;
const id = (n) => "demo/" + n;
function fixture(size) {
  const rows = Array.from({ length: size }, (_, i) => ({
    source: "Loom",
    genre: "Unknown",
    albumId: id(i + 1),
    image: "cover" + i,
    at: new Date(now - (size - i) * 1000).toISOString(),
  }));
  return {
    rows,
    genreChecks: new Map(rows.map((r) => [r.albumId, null])),
    genreStatus: new Map(),
    genreAttempts: new Map(),
    catalog: new Map(),
  };
}
const job = { source: "nightly", mode: "unknown", id: "night" };
const scope = { core: "demo", now };

test("a large first pass checks each played edition once, prioritized by visibility and recency", () => {
  const data = fixture(1500);
  data.rows.push(...data.rows.slice(1, 1200));
  data.rows[1].genre = "Folk";
  data.rows[2].genre = "Pop";
  data.rows[2].genreOverride = true;
  const hints = { albums: [id(6), id(33333)], at: now - day + 1 };
  const keys = genreCandidates(data, job, {
    ...scope,
    hints,
    artwork: ["cover4"],
  });
  assert.equal(keys.length, 1498);
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(keys.slice(0, 4), [id(5), id(6), id(1500), id(1499)]);
  assert.ok(!keys.includes(id(2)) && !keys.includes(id(3)));
  assert.equal(
    genreCandidates(data, job, {
      ...scope,
      hints: { ...hints, at: now - day },
    })[0],
    id(1500),
  );
  const all = genreCandidates(
    data,
    { ...job, source: "manual", mode: "all", visibleAlbums: [id(3), id(2)] },
    scope,
  );
  assert.equal(all.length, 1500);
  assert.deepEqual(all.slice(0, 3), [id(3), id(2), id(1500)]);
});

test("only connected, linked editions qualify, including corrected and relinked archive entries", () => {
  const data = fixture(8);
  for (const row of data.rows) row.archived = true;
  data.rows[1].remapped = true;
  data.rows[2].relinked = true;
  data.rows[3].grouped = true;
  data.catalog.set(id(5), { inLibrary: true });
  data.rows[5].albumId = null;
  data.rows[6].albumId = "other/7";
  data.genreChecks.set("other/7", null);
  data.rows[7].source = "Roon History";
  data.rows[7].archived = false;
  for (const mode of ["all", "unknown"])
    assert.deepEqual(genreCandidates(data, { ...job, mode }, scope), [
      id(5),
      id(4),
      id(3),
      id(2),
    ]);
});

test("a failed check can retry next night, confirmed empty waits a week, a retry button bypasses the wait", () => {
  const data = fixture(5);
  for (let n = 1; n <= 5; n++) {
    data.genreStatus.set(id(n), n === 3 ? "failed" : "empty");
    data.genreChecks.set(id(n), 0);
    data.genreAttempts.set(id(n), {
      genres: [],
      genre_scan_id: n === 4 ? job.id : n === 5 ? null : "old",
      checked: new Date(now - (n === 1 ? 7 : 1) * day),
    });
  }
  assert.deepEqual(genreCandidates(data, job, scope), [id(5), id(1), id(3)]);
  assert.deepEqual(genreCandidates(data, { ...job, source: "manual" }, scope), [
    id(5),
    id(3),
    id(2),
    id(1),
  ]);
});

test("three recent failures cannot block pending albums or older retries every night", () => {
  const data = fixture(5);
  const art = ["cover2", "cover3", "cover4"];
  for (const n of [1, 3, 4, 5]) {
    data.genreStatus.set(id(n), "failed");
    data.genreAttempts.set(id(n), {
      genre_scan_id: "earlier",
      genres: [],
      checked: new Date(now - (n === 1 ? 2 : 1) * day),
    });
  }
  const order = genreCandidates(data, job, { ...scope, artwork: art });
  assert.deepEqual(order.slice(0, 2), [id(2), id(1)]);
});

test("genre commands require the protected Admin endpoint, an enabled collector and confirmation for all", async () => {
  const report = () => assert.fail("Status read must not load a report");
  const demo = createAdmin({ report, demo: true });
  assert.equal((await submit(demo, { action: "genreStatus" })).enabled, false);
  const scan = { action: "genreScan", mode: "all", confirmAll: true };
  await submit(demo, scan, 409);
  await submit(demo, scan, 403, { origin: "https://another.example" });
  await submit(demo, scan, 403, { "x-wrapped-admin": "" });
  const pool = {
    query: async (sql) => {
      assert.ok(sql.startsWith("SELECT"));
      return {
        rows: [
          {
            key: "syncState",
            body: { genreSchedule: { enabled: true, start: null } },
          },
        ],
      };
    },
  };
  const admin = createAdmin({ report, pool });
  const status = await submit(admin, { action: "genreStatus" });
  assert.equal(status.enabled, true);
  assert.equal(status.connected, false);
  assert.equal(status.nightlyStart, null);
  assert.equal(status.job, null);
  for (const bad of [
    { mode: "wrong" },
    { confirmAll: 1 },
    { confirmAll: "true" },
    { visibleAlbums: [1] },
  ])
    await submit(admin, { ...scan, ...bad }, 400);
});
