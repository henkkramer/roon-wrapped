import { setTimeout as delay } from "node:timers/promises";
import { knownGenre } from "../server/genre-review.mjs";
import { openReader } from "./enrich.mjs";

// Only an exact, fully loaded edition can confirm an empty list. A timeout,
// partial album or other malformed response needs another attempt later.
function albumTags(album, key) {
  if (
    album?.key !== key ||
    album.status !== "Loaded" ||
    album._incomplete ||
    !Array.isArray(album.genres)
  )
    return null;
  return [...new Set(album.genres.filter(knownGenre).map((tag) => tag.trim()))];
}

// One private reader per pass. The caller owns eligibility and persists
// progress after each album so an interruption leaves the rest untouched.
export async function readGenres(
  { keys, core, shouldYield = () => false, record },
  open = openReader,
  pause = delay,
) {
  if (!keys.length || shouldYield()) return;
  try {
    await open(
      async (reader) => {
        if (!core || reader.core !== core)
          throw Error("Genre reader connected to a different Roon Server");
        let failures = 0;
        for (const [index, key] of keys.entries()) {
          if (shouldYield()) return;
          const id = key.slice(core.length + 1);
          if (!key.startsWith(core + "/") || !/^[1-9]\d*$/.test(id))
            throw Error("Invalid genre lookup edition");
          if (index) {
            // Stale album IDs can fail in clusters. Give the reader more
            // breathing room without starving the rest of the queue.
            await pause(failures >= 3 ? 6000 : 1200);
            if (shouldYield()) return;
          }
          const album = await reader.albumDetails(id, false);
          if (shouldYield()) return;
          const tags = albumTags(album, id);
          const status = !tags ? "failed" : tags.length ? "tagged" : "empty";
          await record(key, tags ?? [], status);
          failures = tags ? 0 : failures + 1;
        }
      },
      { shouldYield },
    );
  } catch (error) {
    // A disconnected reader throws before recording a result. Let the caller
    // handle that failure separately from an intentional playback pause.
    if (error.code !== "SYNC_PAUSED") throw error;
  }
}
