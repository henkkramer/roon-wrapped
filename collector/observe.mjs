// Treat a subscription as evidence only between consecutive, timely observations.
import { randomUUID } from "node:crypto";
export function observer() {
  const active = new Map();
  let previous = null;
  return {
    reset() {
      active.clear();
      previous = null;
    },
    update(zones, now = Date.now()) {
      const fresh =
        previous !== null && now >= previous && now - previous <= 20000;
      const coverage = fresh
        ? { start: previous, end: now, profile: null }
        : null;
      let boundary = !fresh && active.size > 0;
      if (!fresh) active.clear();
      const updates = [];
      for (const [id, p] of active) {
        p.seconds = (now - Date.parse(p.at)) / 1000;
        if (p.seconds > 0) updates.push({ ...p });
        if (!zones.has(id)) {
          active.delete(id);
          boundary = true;
        }
      }
      for (const [id, z] of zones) {
        const playing = z.now_playing,
          info = playing?.three_line,
          track = info?.line1 || playing?.one_line?.line1;
        if (z.state !== "playing" || !track) {
          if (active.delete(id)) boundary = true;
          continue;
        }
        const artist = info?.line2 || "Unknown artist",
          album = info?.line3 || "Unknown album";
        const trackId = JSON.stringify([track, artist, album]),
          old = active.get(id),
          position = playing.seek_position;
        const restart =
          old &&
          position != null &&
          old.position != null &&
          position + 2 < old.position;
        if (!old || old.trackId !== trackId || restart) {
          boundary = true;
          active.set(id, {
            id: randomUUID(),
            track,
            trackId,
            artist,
            album,
            genre: "Unknown",
            release: null,
            profile: "Unattributed",
            zone: id,
            image: playing.image_key || null,
            at: new Date(now).toISOString(),
            seconds: 0,
            source: "Observed",
            interval: true,
            position,
          });
        } else old.position = position;
      }
      previous = now;
      return { updates, coverage, boundary };
    },
  };
}

// Inspect every seek (including restarts), but only write the latest evidence
// per segment at a checkpoint or track boundary. Quiet spans matter between
// plays, so persist them at boundaries rather than rewriting the entire array
// throughout the idle night. Never extend a span after losing the subscription.
export function observations(coverage, saveSegments, saveCoverage) {
  const seen = observer(),
    pending = new Map();
  let writing = Promise.resolve(),
    revision = 0,
    saved = 0;
  function flush(boundary) {
    if (!pending.size && (!boundary || saved === revision)) return;
    writing = writing
      .catch(() => {})
      .then(async () => {
        if (boundary && saved !== revision) {
          const current = revision;
          await saveCoverage(coverage);
          saved = current;
        }
        if (pending.size) {
          const batch = [...pending.values()];
          await saveSegments(batch);
          for (const p of batch)
            if (pending.get(p.id) === p) pending.delete(p.id);
        }
      });
    return writing;
  }
  return {
    reset() {
      seen.reset();
      return flush(true);
    },
    sample(zones, checkpoint = false, now = Date.now()) {
      const { coverage: range, updates, boundary } = seen.update(zones, now);
      if (range) {
        const last = coverage.at(-1);
        if (last?.profile === null && last.end === range.start)
          last.end = range.end;
        else coverage.push(range);
        revision++;
      }
      for (const p of updates) pending.set(p.id, p);
      if (boundary || checkpoint) return flush(boundary);
    },
  };
}
