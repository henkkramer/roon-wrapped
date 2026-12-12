import { buildAtlas, groupByGenre } from "./atlas.mjs";
import { albumKey, hasRelease, measures, musicAge, ranking } from "./core.mjs";

export function studio(ctx) {
  const { all, rows, filters, from, to, evidence } = ctx;
  const atlas = buildAtlas(filters, all, rows, rows);
  const stats = measures(rows);
  const hours = Map.groupBy(rows, (r) => r.hour);
  const clock = Array.from({ length: 24 }, (_, hour) => {
    const list = hours.get(hour) || [];
    return { label: String(hour).padStart(2, "0"), genres: groupByGenre(list) };
  });
  function leaders(field, limit) {
    return ranking(rows, field)
      .slice(0, limit)
      .map((entry) => {
        const plays = rows.filter(
          (r) => (field === "album" ? albumKey(r) : r[field]) === entry.value,
        );
        return { ...entry, evidence: evidence(entry.label, plays) };
      });
  }
  const days = Array.from(
    Map.groupBy(rows, (r) => r.day),
    ([day, list]) => ({ day, list, ...measures(list) }),
  );
  const peak = days
    .filter((d) => d.known)
    .sort((a, b) => b.seconds - a.seconds)[0];
  const age = musicAge(rows, Number(to.slice(0, 4)));
  return {
    ...stats,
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
    evidence: evidence("The complete selection", rows),
  };
}
