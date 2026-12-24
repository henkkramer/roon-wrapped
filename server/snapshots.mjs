import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { matches, albumKey, measures } from "./core.mjs";
import { analysisFilters, InvalidSelection } from "./insights.mjs";
import { submission, SubmissionError } from "./submission.mjs";

const zip = promisify(gzip),
  unzip = promisify(gunzip);
const limit = 12,
  maxBytes = 64 * 1024 * 1024;
const invalid = (message, status = 400) => {
  throw new SubmissionError(status, message);
};
const full = () =>
  invalid(
    "All 12 snapshot slots are in use. Remove an older snapshot to make space.",
    409,
  );

export function snapshotStore(pool) {
  const memory = new Map();
  return {
    async list() {
      if (!pool) return Array.from(memory.values(), (v) => v.info).reverse();
      const { rows } = await pool.query(
        "SELECT info FROM view_snapshots ORDER BY saved DESC,id DESC",
      );
      return rows.map((r) => r.info);
    },
    async read(id) {
      if (!pool) return memory.get(id)?.body;
      return (
        await pool.query("SELECT body FROM view_snapshots WHERE id=$1", [id])
      ).rows[0]?.body;
    },
    async save(info, body) {
      if (!pool) {
        if (memory.size >= limit) full();
        memory.set(info.id, { info, body });
        return;
      }
      // A unique slot keeps the bound true across web processes. Concurrent
      // saves that chose the same slot can retry without overwriting a copy.
      for (let i = 0; i < limit; i++) {
        const result = await pool.query(
          `INSERT INTO view_snapshots(slot,id,info,body)
          SELECT s,$1,$2,$3 FROM generate_series(1,$4::integer) s
          WHERE NOT EXISTS(SELECT 1 FROM view_snapshots WHERE slot=s)
          ORDER BY s LIMIT 1 ON CONFLICT(slot) DO NOTHING`,
          [info.id, info, body, limit],
        );
        if (result.rowCount) return;
        if ((await this.list()).length >= limit) full();
      }
      invalid("Another snapshot was saved. Please try again.", 409);
    },
    async remove(id) {
      if (!pool) return memory.delete(id);
      return (
        (await pool.query("DELETE FROM view_snapshots WHERE id=$1", [id]))
          .rowCount > 0
      );
    },
  };
}

// A move across a filter boundary looks exactly like a missing play unless
// both sides retain the old and new credits, including out-of-scope rows.
// Never include pairing information, artwork, ballots or raw collector data.
function capture(r, filters) {
  return {
    id: r.id,
    selected: matches(r, filters),
    at: r.at,
    seconds: r.seconds ?? null,
    profile: r.profile,
    artist: r.artist,
    album: r.album,
    albumId: albumKey(r),
    track: r.track,
    trackId: r.trackId,
    genres: r.genres?.length ? r.genres : [r.genre || "Unknown"],
    zone: r.zone ?? null,
    archived: !!r.archived,
  };
}
export function compareSnapshots(before, after, filter = "", requested = 1) {
  const old = new Map(before.map((row) => [row.id, row]));
  const reasons = {};
  const totals = { entered: 0, left: 0, updated: 0 };
  const rows = [];
  const pageSize = 25;
  let total = 0;
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  function compare(a, b) {
    if (!a?.selected && !b?.selected) return;
    const changes = [];
    if (!a) changes.push("New to history");
    else if (!b) changes.push("Missing from history");
    else {
      if (a.profile !== b.profile) changes.push("Profile changed");
      if (
        a.artist !== b.artist ||
        a.album !== b.album ||
        a.albumId !== b.albumId ||
        a.track !== b.track ||
        a.trackId !== b.trackId
      )
        changes.push("Credits changed");
      if (JSON.stringify(a.genres) !== JSON.stringify(b.genres))
        changes.push("Genres changed");
      if (a.at !== b.at || a.seconds !== b.seconds)
        changes.push("Timing changed");
      if (a.zone !== b.zone) changes.push("Room changed");
      if (a.archived !== b.archived) changes.push("Archive changed");
      if (!changes.length && a.selected === b.selected) return;
      if (!changes.length) changes.push("Selection changed");
    }
    const kind = a?.selected ? (b?.selected ? "updated" : "left") : "entered";
    totals[kind]++;
    // Only the primary difference counts in the breakdown. Show every
    // reason on the actual play so one moved and renamed row counts once.
    const reason = changes[0];
    const group = (reasons[reason] ??= { entered: 0, left: 0, updated: 0 });
    group[kind]++;
    if (filter && filter !== reason) return;
    if (Math.floor(total / pageSize) === page - 1)
      rows.push({ kind, changes, before: a, after: b });
    total++;
  }
  for (const row of after) {
    compare(old.get(row.id), row);
    old.delete(row.id);
  }
  for (const row of old.values()) compare(row, undefined);
  return {
    reasons,
    totals,
    total,
    page,
    pages: Math.ceil(total / pageSize),
    rows,
  };
}

const validId = (id) =>
  typeof id === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
export async function snapshots(store, data, params, input) {
  const filters = analysisFilters(params, data);
  for (const k of Object.keys(filters))
    if (filters[k] === "all" && k !== "year" && k !== "primaryGenre")
      delete filters[k];
  // JSONB may reorder keys. An inferred year can also arrive last.
  const key = (tz, selection) =>
    JSON.stringify([
      tz,
      Object.keys(selection)
        .sort()
        .map((k) => [k, selection[k]]),
    ]);
  const scope = key(data.timeZone, filters);
  const list = await store.list();
  const action = input?.action;
  if (action === "save") {
    if (input.revision !== data.revision)
      invalid("History changed. Reload this view before saving.", 409);
    if (list.length >= limit) full();
    const rows = data.rows.map((r) => capture(r, filters));
    const selected = rows.filter((r) => r.selected);
    const raw = JSON.stringify(rows);
    if (Buffer.byteLength(raw) > maxBytes)
      invalid("This history is too large to snapshot safely.", 413);
    const body = await zip(raw, { level: 1 });
    if (body.length > 16 * 1024 * 1024)
      invalid("This history is too large to snapshot safely.", 413);
    const info = {
      id: randomUUID(),
      at: new Date().toISOString(),
      timeZone: data.timeZone,
      filters,
      album: data.indexes.album.get(filters.album)?.[0]?.album,
      track: data.indexes.trackId.get(filters.trackId)?.[0]?.track,
      ...measures(selected),
      bytes: body.length,
    };
    await store.save(info, body);
  } else if (action === "remove") {
    if (!validId(input.id) || !(await store.remove(input.id)))
      invalid("This snapshot is no longer available.", 404);
  } else if (action === "compare") {
    const { before, after } = input;
    const a = list.find((v) => v.id === before),
      b = list.find((v) => v.id === after);
    const same = (v) => v && key(v.timeZone, v.filters) === scope;
    if (
      !validId(before) ||
      !validId(after) ||
      before === after ||
      !same(a) ||
      !same(b) ||
      a.at > b.at
    )
      invalid("Choose two snapshots of this view, with the older one first.");
    async function read(id) {
      const body = await store.read(id);
      if (!body) invalid("A snapshot was removed. Reload this view.", 409);
      return JSON.parse(
        (await unzip(body, { maxOutputLength: maxBytes })).toString(),
      );
    }
    return compareSnapshots(
      await read(before),
      await read(after),
      input.reason,
      input.page,
    );
  } else if (action !== "list") invalid("Unknown snapshot action.");
  const items = action === "list" ? list : await store.list();
  return {
    limit,
    items: items.map((v) => ({
      ...v,
      current: key(v.timeZone, v.filters) === scope,
    })),
  };
}

export function handleSnapshots(pool, report) {
  const store = snapshotStore(pool);
  return async (req, res, url) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" });
      return res.end();
    }
    try {
      const input = await submission(req, "snapshots", 4096);
      const result = await snapshots(
        store,
        await report(),
        Object.fromEntries(url.searchParams),
        input,
      );
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (error) {
      if (!(
        error instanceof SubmissionError || error instanceof InvalidSelection
      ))
        throw error;
      res.writeHead(error.status || 400, {
        "content-type": "text/plain; charset=utf-8",
      });
      res.end(error.message);
    }
  };
}
