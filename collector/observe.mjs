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
      if (!fresh) active.clear();
      const updates = [];
      for (const [id, p] of active) {
        p.seconds = (now - Date.parse(p.at)) / 1000;
        if (p.seconds > 0) updates.push({ ...p });
        if (!zones.has(id)) active.delete(id);
      }
      for (const [id, z] of zones) {
        const playing = z.now_playing,
          info = playing?.three_line,
          track = info?.line1 || playing?.one_line?.line1;
        if (z.state !== "playing" || !track) {
          active.delete(id);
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
      return { updates, coverage };
    },
  };
}
