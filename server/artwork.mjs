import { randomUUID } from "node:crypto";
import { albumKey } from "./core.mjs";
import { SubmissionError } from "./submission.mjs";
import { syncStatus } from "./sync.mjs";
import { timeZone } from "./timezone.mjs";

// A failed refresh records its reason without replacing the last working key.
// Image bytes stay deduplicated in the existing art table.
export const artworkSchema = `
  CREATE TABLE IF NOT EXISTS album_artwork(
    key text PRIMARY KEY, image text, status text NOT NULL,
    checked timestamptz NOT NULL DEFAULT now(), scan_id uuid NOT NULL
  );
  ALTER TABLE art_misses ADD COLUMN IF NOT EXISTS reason text;
`;

export async function readArtwork(client) {
  const attempts = await client.query(
    "SELECT key,image,status,checked,scan_id FROM album_artwork",
  );
  const misses = await client.query(
    "SELECT key,checked,reason FROM art_misses",
  );
  return {
    artAttempts: new Map(attempts.rows.map((r) => [r.key, r])),
    artMisses: new Map(misses.rows.map((r) => [r.key, r])),
  };
}

export const validCover = (key) =>
  typeof key === "string" &&
  /^(?:api:)?[a-zA-Z0-9._-]{1,256}$/.test(key) &&
  !/^(?:api:)?\.{1,2}$/.test(key);

const reasons = {
  manual: "You chose this cover in Wrapped.",
  matched:
    "A matching edition has this cover. The artist, album, year and a song title agree.",
  saved: "Wrapped has this cover from Roon.",
  pending: "Wrapped hasn’t checked this cover yet.",
  unknown: "An earlier lookup failed without saving a reason.",
  missing: "This album has no usable image reference.",
  notFound: "Roon couldn’t find the image at the saved reference.",
  invalid: "Roon returned a file Wrapped couldn’t display.",
  failed: "The image request failed or timed out.",
  unlinked:
    "No current album or image reference is available. You can choose a saved cover.",
};
const fold = (s) => (s || "").normalize("NFC").trim().toLowerCase();

function editionKey({ album, artist, release }) {
  if (
    !release ||
    !album ||
    !artist ||
    /^unknown/i.test(album) ||
    /^(unknown|various artists)/i.test(artist)
  )
    return;
  return JSON.stringify([fold(artist), fold(album), String(release)]);
}

// Use only direct, cached covers as donors. Never propagate an override or
// choose between conflicting images based on which play happened first.
function reuseCovers(albums) {
  const donors = Map.groupBy(
    [...albums.values()].filter((a) => a.status === "saved" && editionKey(a)),
    editionKey,
  );
  for (const a of albums.values()) {
    if (a.image || !a.count) continue;
    const matches = donors.get(editionKey(a));
    if (!matches?.length || new Set(matches.map((m) => m.image)).size !== 1)
      continue;
    if (!matches.some((m) => [...m.titles].some((t) => a.titles.has(t))))
      continue;
    a.image = matches[0].image;
    a.status = "matched";
  }
}

export function applyArtwork(data, changes = []) {
  const overrides = new Map(),
    albums = new Map();
  for (const c of changes)
    if (c.kind === "artwork" && !overrides.has(c.target))
      overrides.set(c.target, c.image);

  const groups = Map.groupBy(data.rows, albumKey);
  for (const [id, meta] of data.catalog ?? [])
    if (meta.inLibrary && !groups.has(id)) groups.set(id, []);
  for (const [id, rows] of groups) {
    const first = rows[0],
      meta = data.catalog?.get(id);
    const previous = data.artAttempts?.get(id);
    const references = [
      ...new Set([meta?.image, ...rows.map((r) => r.image)].filter(validCover)),
    ];
    const manual = overrides.get(id);
    const image = [manual, previous?.image, ...references].find(
      (k) => validCover(k) && data.artKeys?.has(k),
    );
    const miss = references.map((k) => data.artMisses?.get(k)).find(Boolean);
    const loom = first?.source === "Loom" && /^[^/]+\/[1-9]\d*$/.test(id);
    let status;
    if (image) status = manual === image ? "manual" : "saved";
    else if (miss && (!previous || miss.checked > previous.checked))
      status = miss.reason || "unknown";
    else if (previous && previous.status !== "saved") status = previous.status;
    else if (references.length) status = "pending";
    else status = loom ? "missing" : "unlinked";
    const titles = new Set(
      [
        ...rows.map((r) => r.track),
        ...(data.tracklists?.get(id)?.tracks ?? []).map((t) => t.title),
      ]
        .map(fold)
        .filter((t) => t && !t.startsWith("unknown")),
    );
    albums.set(id, {
      id,
      album: meta?.album || first?.album || "Unknown album",
      artist: meta?.artist || first?.artist || "Unknown artist",
      release: meta?.release ?? first?.release ?? null,
      count: rows.length,
      status,
      image,
      references,
      titles,
      loom,
      sdk: first?.source === "Roon History",
    });
  }
  reuseCovers(albums);
  const catalog = new Map(data.catalog);
  for (const a of albums.values()) {
    delete a.titles;
    const meta = catalog.get(a.id);
    if (meta && a.image && meta.image !== a.image)
      catalog.set(a.id, { ...meta, image: a.image });
  }
  const rows = data.rows.map((r) => {
    const a = albums.get(albumKey(r));
    const image = a.image ?? r.image ?? a.references[0];
    return image && r.image !== image ? { ...r, image } : r;
  });
  return { ...data, rows, catalog, artwork: albums };
}

export function artworkChange(data, { target, source, image }) {
  const a = data.artwork?.get(target),
    donor = data.artwork?.get(source);
  if (
    !a?.count ||
    !donor?.image ||
    donor.image !== image ||
    !data.artKeys.has(donor.image) ||
    source === target ||
    a.image === image
  )
    throw new SubmissionError(400, "Choose another album with a saved cover.");
  return {
    kind: "artwork",
    target,
    source,
    image: donor.image,
    count: a.count,
    label:
      "Cover for " +
      a.album +
      " by " +
      a.artist +
      " from " +
      donor.album +
      " by " +
      donor.artist,
  };
}

function listArtwork(
  data,
  { action, filter = "missing", search = "", page = 1, target },
) {
  const sources = action === "artSources";
  if (
    !["missing", "manual", "matched", "all"].includes(filter) ||
    typeof search !== "string" ||
    search.length > 256 ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    (sources && !data.artwork.get(target)?.count)
  )
    throw new SubmissionError(400, "Check the cover search and selection.");
  const term = fold(search).split(/\s+/);
  const matches = [...data.artwork.values()]
    .filter((a) => {
      if (sources) {
        if (
          !a.image ||
          data.artwork.get(target).image === a.image ||
          a.id === target
        )
          return false;
      } else if (
        !a.count ||
        (filter === "missing"
          ? a.image
          : filter !== "all" && filter !== a.status)
      )
        return false;
      const text = fold(a.artist + " " + a.album);
      return term.every((word) => text.includes(word));
    })
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.album.localeCompare(b.album) ||
        a.id.localeCompare(b.id),
    );
  const size = 10,
    pages = Math.max(1, Math.ceil(matches.length / size));
  page = Math.min(page, pages);
  return {
    page,
    pages,
    total: matches.length,
    albums: matches
      .slice((page - 1) * size, page * size)
      .map(({ id, album, artist, image, count, release, status }) => ({
        id,
        album,
        artist,
        image: image ?? null,
        count,
        release,
        reason: reasons[status],
      })),
  };
}

export const activeArtwork = (job) =>
  ["queued", "running", "paused"].includes(job?.state);
export async function queueArtwork(db, mode, date = null) {
  const job = {
    id: randomUUID(),
    source: date ? "nightly" : "manual",
    date,
    mode,
    state: "queued",
    done: 0,
    total: 0,
    saved: 0,
    missing: 0,
  };
  const result = await db.query(
    `
    INSERT INTO metadata AS prev(key,body) VALUES ('artJob',$1)
    ON CONFLICT(key) DO UPDATE SET body=excluded.body
      WHERE (prev.body->>'state' IN ('complete','error') OR
        (prev.body->>'source'='nightly' AND
         (prev.body->>'state'='paused' OR prev.body->>'date'<$2::text)))
        AND ($2::text IS NULL OR prev.body->>'date' IS DISTINCT FROM $2)
    RETURNING body`,
    [job, date],
  );
  return result.rows[0]?.body;
}

export async function artworkRequest(db, data, input) {
  if (["artAlbums", "artSources"].includes(input.action))
    return listArtwork(data, input);
  if (!["artStatus", "artScan"].includes(input.action))
    throw new SubmissionError(400, "Unknown artwork request.");
  const meta = db
    ? Object.fromEntries(
        (
          await db.query(
            "SELECT key,body FROM metadata WHERE key IN ('syncState','backgroundPaused','artJob')",
          )
        ).rows.map((r) => [r.key, r.body]),
      )
    : {};
  if (input.action === "artScan") {
    const { reason } = artworkStatus(meta, !!db);
    if (reason) throw new SubmissionError(409, reason);
    if (
      !["missing", "all"].includes(input.mode) ||
      (input.mode === "all" && input.confirmAll !== true)
    )
      throw new SubmissionError(
        400,
        "Choose a scan and confirm a full cover rescan.",
      );
    const job = await queueArtwork(db, input.mode);
    if (!job)
      throw new SubmissionError(409, "An artwork scan is already in progress.");
    meta.artJob = job;
  }
  return artworkStatus(meta, !!db);
}

export function artworkStatus(meta, live) {
  const schedule = meta.syncState?.artSchedule;
  const reason = !live
    ? "The demo uses sample covers. Scanning needs a Roon Server."
    : !schedule
      ? "Waiting for the collector’s artwork schedule."
      : !schedule.enabled
        ? "Artwork scans are off. Check the collector’s metadata settings."
        : null;
  const job = meta.artJob;
  const { connected, playing, quietSeconds } = syncStatus(meta.syncState);
  return {
    enabled: !reason,
    reason,
    connected,
    playing,
    quietSeconds,
    backgroundPaused: meta.backgroundPaused === true,
    nightlyStart: schedule?.start ?? null,
    timeZone,
    job: job ?? null,
  };
}
