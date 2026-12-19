import { buildAtlas, groupByGenre } from "./atlas.mjs";
import { listeningSlices, mergeSlices } from "./hours.mjs";
import {
  albumKey,
  hasArtist,
  hasRelease,
  measures,
  musicAge,
  ranking,
} from "./core.mjs";

// Only human-readable music and time selections are offered on exports.
// The listener is a separate opt-in and internal song IDs stay on the server.
function filterLabels(f, row) {
  const labels = [];
  for (const [key, value] of Object.entries(f)) {
    if (!value || value === "all") continue;
    switch (key) {
      case "artist":
        labels.push("Artist · " + value);
        break;
      case "album":
        labels.push("Album · " + (row?.album || "Selected album"));
        break;
      case "trackId":
        labels.push("Track · " + (row?.track || "Selected track"));
        break;
      case "genre":
        labels.push("Genre · " + value);
        break;
      case "primaryGenre":
        labels.push("Primary genre · " + value);
        break;
      case "zone":
        labels.push("Room · " + value);
        break;
      case "weekday":
        labels.push(
          [
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
            "Sunday",
          ][Number(value)] + "s",
        );
        break;
      case "hour":
        labels.push(
          String(value).padStart(2, "0") +
            ":00–" +
            String((Number(value) + 1) % 24).padStart(2, "0") +
            ":00",
        );
        break;
      case "week":
        labels.push("Week " + value);
        break;
      case "month":
        if (f.year === "all")
          labels.push(
            new Date(Date.UTC(2000, Number(value) - 1, 1)).toLocaleDateString(
              "en-GB",
              { month: "long", timeZone: "UTC" },
            ),
          );
        break;
    }
  }
  return labels;
}

export function studio(ctx) {
  const { all, rows, filters, from, to, evidence } = ctx;
  const slices = listeningSlices({ rows: all, asOf: ctx.asOf }, filters);
  const atlas = buildAtlas(filters, all, slices, slices);
  const stats = { ...measures(rows), seconds: measures(slices).seconds };
  const hours = Map.groupBy(slices, (r) => r.hour);
  const clock = Array.from({ length: 24 }, (_, hour) => {
    const list = hours.get(hour) || [];
    return { label: String(hour).padStart(2, "0"), genres: groupByGenre(list) };
  });
  function leaders(field, limit) {
    return ranking(field === "artist" ? rows.filter(hasArtist) : rows, field)
      .slice(0, limit)
      .map((entry) => {
        const plays = rows.filter(
          (r) => (field === "album" ? albumKey(r) : r[field]) === entry.value,
        );
        return { ...entry, evidence: evidence(entry.label, plays) };
      });
  }
  const days = Array.from(
    Map.groupBy(slices, (r) => r.day),
    ([day, list]) => ({ day, list: mergeSlices(list), ...measures(list) }),
  );
  const peak = days
    .filter((d) => d.known)
    .sort((a, b) => b.seconds - a.seconds)[0];
  const age = musicAge(rows, Number(to.slice(0, 4)));
  return {
    ...stats,
    filterLabels: filterLabels(filters, rows[0] ?? slices[0]),
    from,
    to,
    profile:
      filters.profile && filters.profile !== "all" ? filters.profile : null,
    atlas,
    clock,
    tracks: leaders("trackId", 5),
    albums: leaders("album", 10),
    artists: leaders("artist", 3),
    peak: peak
      ? {
          day: peak.day,
          seconds: peak.seconds,
          evidence: evidence(
            "Most recorded listening · " + peak.day,
            peak.list,
          ),
        }
      : null,
    age: {
      ...age,
      evidence: evidence("Music age · dated plays", rows.filter(hasRelease)),
    },
    days: days.length,
    evidence: evidence("The complete selection", mergeSlices(slices)),
  };
}
