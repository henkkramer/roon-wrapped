import {
  submission,
  SubmissionError as HouseholdError,
} from "./submission.mjs";
export { HouseholdError };
// Wrapped owns these documents. This module has no connection to the collector.
const maxSize = 256 * 1024;
function requireValid(value, message = "Invalid submission.") {
  if (!value) throw new HouseholdError(400, message);
}
function conflict() {
  throw new HouseholdError(
    409,
    "Someone else saved a change. Reload before trying again.",
  );
}

export function householdStore(db) {
  // A fresh in-memory store per demo process. Live edits use a single atomic
  // compare-and-swap so even two web instances cannot overwrite one another.
  const memory = new Map();
  return {
    async read(kind, scope) {
      if (!db) return memory.get(JSON.stringify([kind, scope]));
      const { rows } = await db.query(
        "SELECT version,body FROM household WHERE kind=$1 AND scope=$2",
        [kind, scope],
      );
      return rows[0];
    },
    async write(kind, scope, version, body) {
      if (!db) {
        const key = JSON.stringify([kind, scope]);
        if ((memory.get(key)?.version ?? 0) !== version) return false;
        memory.set(key, { version: version + 1, body });
        return true;
      }
      const result = await db.query(
        version === 0
          ? "INSERT INTO household(kind,scope,body) VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
          : "UPDATE household SET body=$3,version=version+1 WHERE kind=$1 AND scope=$2 AND version=$4",
        [kind, scope, JSON.stringify(body), ...(version ? [version] : [])],
      );
      return result.rowCount === 1;
    },
  };
}

function publicBallot(body, includeCatalog) {
  const { voted = [], participants = [], results = null } = body || {};
  return {
    voted,
    participants,
    results,
    ...(includeCatalog && body?.catalog ? { catalog: body.catalog } : {}),
  };
}

// Keep the titles as well as IDs. Everyone should still be able to vote
// if a song disappears from the next import. Never store evidence tokens.
function snapshot(data, year) {
  const songs = new Map();
  for (const r of data.rows) {
    if (String(r.year) !== year) continue;
    const entry = songs.get(r.trackId) ?? {
      trackId: r.trackId,
      label: r.track || "Untitled",
      detail: r.artist || "Unknown artist",
      album: r.album || "",
      count: 0,
    };
    entry.count++;
    songs.set(r.trackId, entry);
  }
  return [...songs.values()].sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );
}

function cast(data, year, previous, input) {
  const { profile, participants, tracks } = input;
  // Legacy open ballots have a locked roster but no catalogue. Freeze
  // their current choices at the next vote without changing saved points.
  if (previous?.results) conflict();
  const catalog = previous?.catalog ?? snapshot(data, year);
  const eligible = new Set(catalog.map((song) => song.trackId));
  requireValid(
    Array.isArray(participants) &&
      participants.length >= 2 &&
      participants.every(
        (p) =>
          typeof p === "string" && (previous || data.indexes.profile.has(p)),
      ) &&
      new Set(participants).size === participants.length &&
      participants.includes(profile),
    "Choose at least two recorded profiles.",
  );
  const length = Math.min(eligible.size, 10);
  requireValid(
    Array.isArray(tracks) &&
      length > 0 &&
      tracks.length === length &&
      new Set(tracks).size === length &&
      tracks.every((t) => typeof t === "string" && eligible.has(t)),
    "The ballot needs " +
      length +
      " different songs from the voting list. Refresh votes to see the list.",
  );
  if (
    previous &&
    (participants.length !== previous.participants.length ||
      participants.some((p) => !previous.participants.includes(p)) ||
      previous.voted.includes(profile))
  )
    conflict();
  const voted = [...(previous?.voted || []), profile];
  const scores = new Map(
    (previous?.scores || []).map((r) => [
      r.trackId,
      { ...r, topVotes: [...r.topVotes] },
    ]),
  );
  tracks.forEach((trackId, i) => {
    const row = scores.get(trackId) || { trackId, points: 0, topVotes: [] };
    row.points += 10 - i;
    if (!i) row.topVotes.push(profile);
    scores.set(trackId, row);
  });
  const result = {
    participants: previous?.participants || participants,
    voted,
  };
  if (voted.length === participants.length) {
    const ordered = [...scores.values()].sort(
      (a, b) => b.points - a.points || b.topVotes.length - a.topVotes.length,
    );
    let rank = 0;
    result.results = [];
    for (const [i, row] of ordered.entries()) {
      const prior = ordered[i - 1];
      if (
        !prior ||
        prior.points !== row.points ||
        prior.topVotes.length !== row.topVotes.length
      )
        rank = i + 1;
      // Preserve a shared 40th place rather than discarding one tied song.
      if (rank > 40) break;
      result.results.push({
        ...row,
        rank,
        topVotes: rank === 1 ? row.topVotes : [],
      });
    }
    const selected = new Set(result.results.map((r) => r.trackId));
    result.catalog = catalog.filter((t) => selected.has(t.trackId));
  } else {
    result.scores = [...scores.values()];
    result.catalog = catalog;
  }
  return result;
}

const strings = (item, ...keys) =>
  keys.every((k) => typeof item?.[k] === "string");
function entries(list, valid) {
  return (
    Array.isArray(list) &&
    list.every((x) => typeof x?.id === "string" && x.id && valid(x)) &&
    new Set(list.map((x) => x.id)).size === list.length
  );
}
function memory(n) {
  return (
    strings(n, "title", "text", "day") &&
    n.title.length <= 100 &&
    n.text.length <= 1500 &&
    (n.profile === null || strings(n, "profile")) &&
    /^\d{4}-\d{2}-\d{2}$/.test(n.day) &&
    Number.isFinite(Date.parse(n.day)) &&
    new Date(n.day).toISOString().slice(0, 10) === n.day &&
    (n.attachment === null ||
      (strings(n.attachment, "id", "label", "detail") &&
        ["song", "album"].includes(n.attachment.kind)))
  );
}
function pick(p) {
  return (
    strings(p, "title", "artist") &&
    (p.image === null || strings(p, "image")) &&
    entries(
      p.notes,
      (n) =>
        strings(n, "track", "at") &&
        typeof n.keep === "boolean" &&
        Number.isFinite(Date.parse(n.at)),
    )
  );
}
export async function household(
  store,
  report,
  kind,
  scope,
  input,
  includeCatalog = false,
) {
  requireValid(
    ["scrapbook", "challenge", "ballot"].includes(kind) &&
      typeof scope === "string" &&
      scope.length &&
      Buffer.byteLength(scope) <= 512 &&
      !scope.includes("\0"),
  );
  if (kind === "ballot") requireValid(/^[1-9]\d{3}$/.test(scope));
  if (kind === "scrapbook") requireValid(scope === "family");
  if (kind === "challenge") {
    let ref;
    try {
      ref = JSON.parse(scope);
    } catch {
      throw new HouseholdError(400, "Invalid challenge month.");
    }
    requireValid(
      Array.isArray(ref) &&
        ref.length === 2 &&
        typeof ref[0] === "string" &&
        typeof ref[1] === "string" &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(ref[1]) &&
        JSON.stringify(ref) === scope,
    );
  }
  const present = ({ version = 0, body } = {}) => ({
    version,
    value:
      kind === "ballot" ? publicBallot(body, includeCatalog) : (body ?? null),
  });
  if (input === undefined) return present(await store.read(kind, scope));
  requireValid(input && typeof input === "object");
  if (kind === "ballot") {
    let data;
    for (let i = 0; i < 8; i++) {
      const saved = await store.read(kind, scope);
      const version = saved?.version ?? 0;
      if (!saved?.body?.catalog) data ??= await report();
      const body = cast(data, scope, saved?.body, input.value || {});
      if (await store.write(kind, scope, version, body))
        return present({ version: version + 1, body });
    }
    conflict();
  }
  const { value, version } = input;
  requireValid(
    value &&
      typeof value === "object" &&
      Number.isSafeInteger(version) &&
      version >= 0 &&
      version < 2147483647,
  );
  const json = JSON.stringify(value);
  requireValid(!json.includes("\\u0000"));
  if (Buffer.byteLength(json) > maxSize)
    throw new HouseholdError(
      413,
      "This collection is full. Shorten a note and try again.",
    );
  requireValid(
    kind === "scrapbook"
      ? entries(value, memory)
      : entries(value, pick) && value.length <= 5,
    "Check the entries before saving.",
  );
  if (!(await store.write(kind, scope, version, value))) conflict();
  return { version: version + 1, value };
}

export function handleHousehold(store, report) {
  return async (req, res, url) => {
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    try {
      if (!["GET", "POST"].includes(req.method)) {
        res.setHeader("allow", "GET, POST");
        throw new HouseholdError(405, "Unsupported method.");
      }
      const input =
        req.method === "POST"
          ? await submission(req, "household", maxSize + 1024)
          : undefined;
      const result = await household(
        store,
        report,
        url.searchParams.get("kind"),
        url.searchParams.get("scope"),
        input,
        url.searchParams.get("catalog") === "1",
      );
      res.end(JSON.stringify(result));
    } catch (e) {
      const known = e instanceof HouseholdError;
      res.statusCode = known ? e.status : 503;
      res.end(
        JSON.stringify({
          error: known ? e.message : "Household data unavailable. Try again.",
        }),
      );
    }
  };
}
