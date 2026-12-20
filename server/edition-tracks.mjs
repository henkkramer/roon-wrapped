const words = (value) =>
  (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export const credit = (artist) => {
  const name = words(artist);
  return /^(unknown( artist)?|various( artists)?)$/.test(name) ? "" : name;
};
// Recognise concert labels without treating ordinary titles like "Live
// and Let Die" as a performance annotation.
const live = (name) =>
  /(?:[(\[][^)\]]*|\s[–—-]\s*)\blive\b|\blive(?:[!)]?$|\s+(?:at|from|in|on|recording|version|performance|concert|\d{4})\b)/i.test(
    name ?? "",
  );
const version =
  /\b(?:remaster(?:ed)?|dolby|atmos|stereo|mono|surround|spatial audio|remix|mix|edit|version|acoustic|demo|take|instrumental|bonus track|reissue|deluxe|re-recorded|extended|anniversary edition|radio single)\b/i;

export function title(track, album) {
  let base = (track ?? "").trim().replace(/^[a-h]\d{1,2}[\s.:–—-]+/i, "");
  const concert = live(base) || live(album);
  // Drop only recording labels. A parenthetical such as "(Under the Stars)"
  // can be part of a title, so a partial title needs a listener's decision.
  for (;;) {
    const suffix = base.match(
      /(?:\s*\([^()]*\)|\s*\[[^\[\]]*\]|\s+[–—-]\s+[^–—-]+|\s+(?:\d{4} )?(?:remaster(?:ed)?(?: \d{4})?|dolby(?: atmos)?(?: mix)?))$/i,
    );
    if (!suffix?.index) break;
    // Keep the performance in a separate flag so a bare "(Live)" can
    // match a plain title on a known live album. Retain venue/date labels.
    const marker = concert && /^(live|live version)$/.test(words(suffix[0]));
    if (!marker && (!version.test(suffix[0]) || live(suffix[0]))) break;
    base = base.slice(0, suffix.index).trim();
  }
  return { base: words(base), concert: concert || live(base) };
}

export function verified(edition) {
  const tracks = edition?.tracks;
  if (
    !edition?.verified ||
    !tracks?.length ||
    tracks.length !== edition.expected ||
    tracks.some(
      (t) => !t.trackId || !t.title?.trim() || !t.disc || !t.number,
    ) ||
    new Set(tracks.map((t) => t.trackId)).size !== tracks.length
  )
    return;
  return tracks;
}

export function trackInfo(trackId, track, artist, album, position = {}) {
  const { base, concert } = title(track, album);
  return {
    trackId,
    track,
    artist: artist || "Unknown artist",
    base,
    concert,
    credit: credit(artist),
    ...position,
  };
}

export function liveEvidence(edition) {
  const details = edition?.details;
  if (details?.live || live(details?.album)) return () => true;
  const ids = new Set(details?.liveTrackIds);
  for (const t of edition?.tracks ?? [])
    if (t.isLive || live(t.title)) ids.add(t.trackId);
  for (const t of details?.partialTracks ?? [])
    if (t.isLive || live(t.title)) ids.add(t.trackId);
  return (trackId) => ids.has(trackId);
}

// Both the credits picker and Match songs must see the same main edition.
// Never splice positions from a different pressing into its tracklist.
export const addedTrack = Symbol("track added in Wrapped");
const identity = (t) => JSON.stringify([t.base, t.concert, t.credit]);

export function reviewTracks(edition, heard, group, editions, additions) {
  const result = knownTracks(edition, heard, group, editions);
  if (!additions?.size) return result;
  // A later scan can fill in the official position. Prefer it in the picker,
  // while retaining the listener's choice if that list goes missing again.
  const ids = new Set(result.items.map((t) => t.trackId));
  const names = new Set(result.items.map(identity));
  for (const track of additions.values()) {
    if (ids.has(track.trackId) || names.has(identity(track))) continue;
    result.items.push(track);
    ids.add(track.trackId);
    names.add(identity(track));
  }
  return result;
}

function knownTracks(edition, heard, group, editions) {
  const list = verified(edition);
  function entries(source, tracks, primary) {
    const details = source?.details;
    const performers = new Map(
      details?.recordings?.map((t) => [t.trackId, t.artist]),
    );
    const concert = liveEvidence(source);
    return tracks
      .slice()
      .sort((a, b) => a.disc - b.disc || a.number - b.number)
      .map((t) => {
        const row = primary && heard?.get(t.trackId);
        const artist =
          t.artist ||
          performers.get(t.trackId) ||
          row?.artist ||
          (details?.compilation ? undefined : details?.artist);
        const info = trackInfo(
          t.trackId,
          t.title,
          artist,
          details?.album || group?.album,
          primary
            ? {
                disc: t.disc,
                number: t.number,
                ...(!list && { partial: true }),
              }
            : { otherAlbum: details?.album || "Grouped edition" },
        );
        if (concert(t.trackId) || live(row?.track) || live(row?.album))
          info.concert = true;
        return info;
      });
  }
  if (list) return { complete: true, items: entries(edition, list, true) };
  const items = entries(edition, edition?.details?.partialTracks ?? [], true);
  const known = new Set(items.map((t) => t.trackId));
  const concert = liveEvidence(edition);
  for (const row of heard?.values() ?? []) {
    if (known.has(row.trackId)) continue;
    const info = trackInfo(row.trackId, row.track, row.artist, row.album);
    if (concert(row.trackId)) info.concert = true;
    items.push(info);
    known.add(row.trackId);
  }
  // Prefer every known main recording over a similarly named fallback.
  // Keep different performers and live takes distinguishable.
  const mainTitles = new Set(items.map(identity));
  for (const id of group?.sources ?? []) {
    const sibling = editions.get(id);
    const tracks = verified(sibling);
    if (!tracks) continue;
    for (const item of entries(sibling, tracks, false)) {
      if (known.has(item.trackId) || mainTitles.has(identity(item))) continue;
      items.push(item);
      known.add(item.trackId);
    }
  }
  return { complete: false, items };
}
