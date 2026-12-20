// Roon's local edition keys don't establish recording identity. Link only an
// unambiguous earlier studio candidate with matching artist, title and timing.
function recordingKey(r) {
  return JSON.stringify(
    [r.artist, r.title].map((s) => s.trim().normalize("NFC").toLowerCase()),
  );
}
export function catalogFor(editions, owned) {
  const catalog = new Map(),
    index = new Map(),
    compilations = [];
  for (const { key, details, verified } of editions) {
    if (!details?.album) continue;
    const { recordings = [], partialTracks, ...meta } = details;
    if (!owned.has(key)) {
      delete meta.added;
      meta.inLibrary = false;
    }
    catalog.set(key, meta);
    if (!verified || !meta.release) continue;
    if (meta.compilation) compilations.push([key, meta, recordings]);
    else if (meta.studio) {
      for (const r of recordings) {
        const id = recordingKey(r);
        if (!index.has(id)) index.set(id, []);
        index.get(id).push({
          key,
          trackId: r.trackId,
          release: meta.release,
          seconds: r.seconds,
        });
      }
    }
  }
  for (const [key, meta, recordings] of compilations) {
    for (const r of recordings) {
      const matches = (index.get(recordingKey(r)) || []).filter(
        (m) =>
          m.release < meta.release &&
          m.key.split("/")[0] === key.split("/")[0] &&
          Math.abs(m.seconds - r.seconds) <= 2,
      );
      if (matches.length !== 1) continue;
      const [match] = matches;
      (meta.originals ??= []).push({
        trackId: r.trackId,
        originalId: match.key,
        originalTrackId: match.trackId,
      });
    }
  }
  return catalog;
}
