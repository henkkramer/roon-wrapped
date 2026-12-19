// A history row identifies its original track, but the library can assign
// another key after a move. Match the complete cached editions first.
const label = (value) =>
  typeof value === "string" ? value.trim().normalize("NFC") : "";
const coreOf = (id) => /^([^/]+)\/[1-9]\d*$/.exec(id)?.[1];

function signature({ key, source, verified, expected, tracks, details }) {
  const core = coreOf(key);
  const album = label(details?.album);
  const artist = label(details?.artist);
  if (
    !core ||
    source !== "Loom" ||
    !verified ||
    !album ||
    !artist ||
    /^unknown( album)?$/i.test(album) ||
    /^unknown( artist)?$/i.test(artist) ||
    !Array.isArray(tracks) ||
    !tracks.length ||
    tracks.length !== expected
  )
    return;

  const seen = new Set(),
    positions = [];
  let disc = 1,
    number = 0;
  for (const track of tracks) {
    if (number && track?.disc === disc + 1) {
      disc++;
      number = 0;
    }
    const title = label(track?.title);
    if (
      !title ||
      track.disc !== disc ||
      track.number !== ++number ||
      coreOf(track.trackId) !== core ||
      seen.has(track.trackId)
    )
      return;
    seen.add(track.trackId);
    positions.push([disc, number, title]);
  }
  return JSON.stringify([core, album, artist, positions]);
}

function compatible(before, after, count) {
  if (before.release && after.release && before.release !== after.release)
    return false;
  // Album totals can differ by a few seconds when track lengths are rounded.
  // A play's own duration may be a short sample and is never used here.
  return (
    Number.isFinite(before.seconds) &&
    before.seconds > 0 &&
    Number.isFinite(after.seconds) &&
    after.seconds > 0 &&
    Math.abs(before.seconds - after.seconds) <=
      Math.min(5, Math.ceil(count / 2))
  );
}

// Project a link only while one current edition matches. Keep archived IDs
// in storage so a library refresh can revoke an ambiguous match.
export function relinkArchived(rows, editions, owned, manual = new Set()) {
  const eligible = (r) =>
    r.archived === true &&
    r.source === "Loom" &&
    r.albumId &&
    !owned.has(r.albumId) &&
    !manual.has(r.albumId);
  const wanted = new Set(rows.filter(eligible).map((r) => r.albumId));
  if (!wanted.size || !owned.size) return rows.slice();

  const current = new Map(),
    previous = [];
  for (const edition of editions) {
    const active = owned.has(edition.key);
    if (!active && !wanted.has(edition.key)) continue;
    const match = signature(edition);
    if (!match) continue;
    if (active) current.set(match, current.has(match) ? null : edition);
    else previous.push([match, edition]);
  }

  const links = new Map();
  for (const [match, old] of previous) {
    const next = current.get(match);
    if (!next || !compatible(old.details, next.details, old.expected)) continue;
    links.set(old.key, {
      albumId: next.key,
      image: next.details.image,
      tracks: new Map(
        old.tracks.map((t, i) => [t.trackId, next.tracks[i].trackId]),
      ),
    });
  }
  return rows.map((row) => {
    if (!eligible(row)) return row;
    const link = links.get(row.albumId);
    const trackId = link?.tracks.get(row.trackId);
    if (!trackId) return row;
    return {
      ...row,
      trackId,
      albumId: link.albumId,
      ...(link.image && { image: link.image }),
      relinked: true,
    };
  });
}
