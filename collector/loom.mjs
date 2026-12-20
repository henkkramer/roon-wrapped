import net from "node:net";
import readline from "node:readline";
import { createHash } from "node:crypto";
export const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const model = "library:history";
// Every message this client can send is constructed here. The daemon owns its session.
export async function readLoom(socketPath, consume) {
  const socket = net.createConnection(socketPath);
  const lines = readline.createInterface({
    input: socket,
    crlfDelay: Infinity,
  });
  const iter = lines[Symbol.asyncIterator]();
  let props = {},
    meta,
    library,
    libraryRevision = 0,
    identity;
  const send = (msg) => socket.write(JSON.stringify(msg) + "\n");
  let fault;
  socket.on("error", (e) => {
    fault = e;
    lines.close();
  });
  let pending;
  async function next(timeoutMs) {
    pending ??= iter.next();
    let alarm, result;
    try {
      result =
        timeoutMs === undefined
          ? await pending
          : await Promise.race([
              pending,
              new Promise((resolve) => {
                alarm = setTimeout(() => resolve(null), timeoutMs);
              }),
            ]);
    } finally {
      clearTimeout(alarm);
    }
    if (result === null) return null;
    pending = null;
    if (result.done) throw fault || Error("Loom disconnected");
    const m = JSON.parse(result.value);
    if (m.event === "snapshot") {
      props = m.props || {};
      meta = m.models?.[model];
      library = m.models?.albums;
      libraryRevision++;
    }
    if (m.event === "props") {
      if (
        props.internalLink !== "connected" &&
        m.changes.internalLink === "connected"
      )
        meta = null;
      Object.assign(props, m.changes);
    }
    if (
      identity &&
      (props.coreId !== identity.core ||
        props.profileId !== identity.profileId ||
        props.internalLink !== "connected" ||
        props.browserViews?.history?.filter)
    )
      throw Error("Loom reader scope changed during import");
    if (m.id === model && ["modelMeta", "modelReset"].includes(m.event)) {
      if (identity && (m.reset || m.total !== meta.total))
        throw Error("Loom history changed during import");
      meta = m;
    }
    if (m.id === "albums" && ["modelMeta", "modelReset"].includes(m.event)) {
      if (m.event === "modelReset" || m.reset || m.total !== library?.total)
        libraryRevision++;
      library = m;
    }
    return m;
  }
  let timer;
  function deadline() {
    clearTimeout(timer);
    timer = setTimeout(
      () => socket.destroy(Error("Timed out waiting for Loom history")),
      30000,
    );
  }
  try {
    deadline();
    send({
      v: 1,
      cmd: "hello",
      client: "roon-wrapped",
      role: "cli",
      subscribe: "full",
    });
    while (
      !meta ||
      meta.loading ||
      !props.profileId ||
      props.internalLink !== "connected"
    )
      await next();
    const profile = props.profiles?.find((p) => p.id === props.profileId);
    if (
      !props.coreId ||
      !profile?.name ||
      props.browserViews?.history?.filter ||
      meta.total !== meta.count
    )
      throw Error("Loom requires a connected profile with unfiltered history");
    identity = {
      core: props.coreId,
      profileId: profile.id,
      profile: profile.name,
    };
    const fetchRows = async (id, start, count) => {
      deadline();
      const rows = Array(count);
      send({ cmd: "fetchRows", id, start, count });
      let loaded = 0;
      while (loaded < count) {
        const m = await next();
        if (m.id !== id || m.event !== "modelRows") continue;
        for (const [i, row] of m.rows.entries()) {
          const j = m.start + i - start;
          if (
            j < 0 ||
            j >= count ||
            !(id === model ? row?.playedAt : row?.key) ||
            row._incomplete
          )
            continue;
          if (!rows[j]) loaded++;
          rows[j] = row;
        }
      }
      clearTimeout(timer);
      return rows;
    };
    const get = (start, count) => fetchRows(model, start, count);
    const libraryKeys = async (shouldYield = () => false) => {
      const ready = () =>
        library &&
        !library.loading &&
        Number.isSafeInteger(library.total) &&
        library.total > 0 &&
        library.total === library.count &&
        !props.browserViews?.albums?.filter;
      const until = Date.now() + 10000;
      while (!ready() && Date.now() < until)
        if (!(await next(Math.max(1, until - Date.now())))) break;
      if (!ready()) throw Error("Waiting for unfiltered album library");
      const revision = libraryRevision,
        total = library.total;
      const keys = new Set(),
        listed = new Set();
      for (let start = 0; start < total; start += 100) {
        if (shouldYield())
          throw Object.assign(Error("Library read paused"), {
            code: "SYNC_PAUSED",
          });
        const page = await fetchRows(
          "albums",
          start,
          Math.min(100, total - start),
        );
        // The model switches loading on for each fetch, including the final
        // page. A changed total, filter or reset invalidates the snapshot.
        if (
          revision !== libraryRevision ||
          library.total !== total ||
          library.count !== total ||
          props.browserViews?.albums?.filter
        )
          throw Error("Library changed during indexing");
        for (const row of page) {
          if (
            !/^[1-9]\d*$/.test(row.key) ||
            keys.has(row.key) ||
            typeof row.inLibrary !== "boolean"
          )
            throw Error("Incomplete album library");
          keys.add(row.key);
          if (row.inLibrary) listed.add(identity.core + "/" + row.key);
        }
      }
      if (!listed.size) throw Error("Waiting for a populated album library");
      return [...listed];
    };
    const albumDetails = async (
      key,
      needTracks = false,
      { artworkOnly = false } = {},
    ) => {
      if (typeof key !== "string" || !/^[1-9]\d*$/.test(key))
        throw Error("Invalid album identifier");
      deadline();
      try {
        send({ cmd: "call", method: "openAlbum", args: { key } });
        const until = Date.now() + (needTracks ? 10000 : 3500);
        while (Date.now() < until) {
          const m = await next(Math.max(1, until - Date.now()));
          if (!m) break;
          const album = m.changes?.album;
          if (album?.key !== key) continue;
          if (album.status === "Error") return null;
          // InProgress frames can carry a placeholder empty genre array.
          // Caching it would keep a tagged album unknown until tomorrow.
          if (album.status !== "Loaded" || album._incomplete) continue;
          // A loaded album can supply a cover even when genres are unavailable.
          if (
            artworkOnly ||
            Array.isArray(needTracks ? album.tracks : album.genres)
          )
            return album;
        }
        return null;
      } finally {
        clearTimeout(timer);
      }
    };
    return await consume({
      albumDetails,
      libraryKeys,
      artBase: props.artBase,
      ...identity,
      total: meta.total,
      profiles: props.profiles.map(({ id, name }) => ({ id, name })),
      profileCount: props.profiles.length,
      get,
    });
  } finally {
    clearTimeout(timer);
    lines.close();
    socket.destroy();
  }
}
export function normalizeLoom(row, source, ordinal) {
  const ms = Date.parse(
    /(?:Z|[+-]\d{2}:?\d{2})$/i.test(row.playedAt)
      ? row.playedAt
      : row.playedAt + "Z",
  );
  if (!Number.isFinite(ms) || !row.trackKey || !row.title)
    throw Error("Loom history row lacks a track or timestamp");
  const seconds =
    Number.isFinite(row.secondsPlayed) && row.secondsPlayed >= 0
      ? row.secondsPlayed
      : null;
  const at = new Date(ms).toISOString();
  return {
    id: digest([source.core, source.profileId, at, row.trackKey, ordinal]),
    trackId: source.core + "/" + row.trackKey,
    track: row.title,
    albumId:
      row.albumKey && row.albumKey !== "0"
        ? source.core + "/" + row.albumKey
        : null,
    artist: row.artist || row.subtitle || "Unknown artist",
    album: row.albumTitle || "Unknown album",
    genre: row.genre || "Unknown",
    release: Number(row.date) || null,
    image: row.image || null,
    profile: source.profile,
    profileId: source.profileId,
    at,
    seconds,
    zone: null,
    interval: false,
    source: "Loom",
    sourceScope: digest([source.core, source.profileId]),
  };
}
