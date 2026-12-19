import { matches, musicAge, hasRelease } from "./core.mjs";

const steps = {
  profile: "Listener",
  year: "Year",
  from: "From",
  to: "Through",
  month: "Month",
  atlasWeek: "Week starting",
  atlasDay: "Day",
  week: "ISO week",
  weekday: "Weekday",
  hour: "Hour",
  zone: "Room",
  genre: "Genre",
  primaryGenre: "Primary genre",
  artist: "Artist",
  album: "Album",
  trackId: "Track",
};

// Count starts before evidence, clock slices or pagination change what is
// listed. Linking a play to a current edition never adds a second play.
export function archiveCounts(rows, evidence) {
  const archived = rows.filter((r) => r.archived);
  const relinked = archived.filter(
    (r) => r.relinked && !r.grouped && !r.remapped,
  );
  const grouped = archived.filter((r) => r.grouped || r.remapped);
  return {
    imported: rows.length - archived.length,
    archived: archived.length,
    relinked: relinked.length,
    ...(grouped.length > 0 && {
      grouped: grouped.length,
      ...(evidence && {
        groupedEvidence: evidence("Manually corrected archived plays", grouped),
      }),
    }),
    ...(evidence &&
      archived.length > 0 && {
        importedEvidence: evidence(
          "Latest import",
          rows.filter((r) => !r.archived),
        ),
        relinkedEvidence: evidence(
          "Archived plays matched to current albums",
          relinked,
        ),
        originalEvidence: evidence(
          "Archived plays with original album details",
          archived.filter((r) => !r.relinked && !r.grouped && !r.remapped),
        ),
      }),
  };
}

export function counts({
  all,
  rows,
  filters,
  history,
  evidence,
  lastSyncedAt,
}) {
  let remaining = all;
  const stages = [];
  for (const [key, title] of Object.entries(steps)) {
    const value = filters[key];
    if (!value || (value === "all" && key !== "primaryGenre")) continue;
    const removed = [],
      kept = [];
    const criterion = { [key]: value };
    for (const row of remaining)
      (matches(row, criterion) ? kept : removed).push(row);
    const display =
      key === "weekday"
        ? [
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
            "Sunday",
          ][value]
        : key === "hour"
          ? value.padStart(2, "0") + ":00"
          : key === "album"
            ? kept[0]?.album
            : key === "trackId"
              ? kept[0]?.track
              : value;
    const label = title + " · " + (display || "Selection");
    stages.push({
      label,
      before: remaining.length,
      after: kept.length,
      removed: removed.length,
      evidence: evidence("Excluded by " + label, removed),
    });
    remaining = kept;
  }
  if (remaining.length !== rows.length) throw Error("Inconsistent play counts");
  const selected = new Set(rows.map((r) => r.id));
  const breakdown = (field) =>
    Array.from(
      Map.groupBy(all, (r) => r[field]),
      ([label, list]) => {
        const excluded = list.filter((r) => !selected.has(r.id));
        return {
          label,
          total: list.length,
          ...(field === "profile" && {
            first: list[0].day,
            last: list.at(-1).day,
          }),
          visible: list.length - excluded.length,
          excluded: excluded.length,
          evidence: evidence("Outside selection · " + label, excluded),
        };
      },
    );
  return {
    lastSyncedAt,
    total: all.length,
    profile: history.length,
    visible: rows.length,
    archive: archiveCounts(rows, evidence),
    stages,
    evidence: evidence("Selected plays", rows),
    byProfile: breakdown("profile").sort((a, b) => b.total - a.total),
    byYear: breakdown("year").sort((a, b) => b.label - a.label),
  };
}

// Recalculate the lower median without each release. Group by album edition,
// keeping the play weight and release year of every event.
function drivers(eligible, median, evidence) {
  const years = Map.groupBy(eligible, (r) => r.release);
  const ordered = [...years.keys()].sort((a, b) => a - b);
  const releases = Map.groupBy(eligible, (r) =>
    JSON.stringify([r.albumId || [r.album, r.artist], r.release]),
  );
  const result = [];
  for (const list of releases.values()) {
    const r = list[0];
    let remaining = Math.ceil((eligible.length - list.length) / 2);
    let impact = null;
    if (remaining > 0)
      for (const year of ordered) {
        remaining -=
          years.get(year).length - (r.release === year ? list.length : 0);
        if (remaining <= 0) {
          impact = median - year;
          break;
        }
      }
    result.push({
      list,
      album: r.album,
      artist: r.artist,
      release: r.release,
      plays: list.length,
      impact,
      image: r.image,
    });
  }
  return result
    .sort(
      (a, b) =>
        Math.abs(b.impact) - Math.abs(a.impact) ||
        b.plays - a.plays ||
        a.album.localeCompare(b.album),
    )
    .slice(0, 4)
    .map(({ list, ...entry }) => ({
      ...entry,
      evidence: evidence(entry.album, list),
    }));
}

export function ages({ rows, from, to, filters, evidence }) {
  const dated = rows.filter(hasRelease);
  const overall = musicAge(rows, Number(to.slice(0, 4)));
  const groups = Map.groupBy(rows, (r) => r.day.slice(0, 7));
  const months = [];
  const cursor = new Date(from.slice(0, 7) + "-01T00:00:00Z");
  while (cursor.toISOString().slice(0, 10) <= to && from <= to) {
    const month = cursor.toISOString().slice(0, 7);
    const year = cursor.getUTCFullYear(),
      m = cursor.getUTCMonth() + 1;
    cursor.setUTCMonth(m);
    if (filters.month && filters.month !== "all" && +filters.month !== m)
      continue;
    const list = groups.get(month) || [];
    const eligible = list.filter(hasRelease);
    const age = musicAge(list, year);
    months.push({
      month,
      ...age,
      evidence: evidence("Music age · " + month, eligible),
      drivers: drivers(eligible, age.median, evidence),
    });
  }
  return {
    ...overall,
    months,
    evidence: evidence("Music age · dated plays", dated),
    excludedEvidence: evidence(
      "Missing or unusable release year",
      rows.filter((r) => !hasRelease(r)),
    ),
  };
}
