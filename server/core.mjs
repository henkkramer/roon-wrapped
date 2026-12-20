import { createHash } from "node:crypto";
import { calendarDay, primaryGenre } from "./atlas.mjs";
import { timeZone } from "./timezone.mjs";

const formatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});
export const dayMs = 86400000;
// Carries the ungrouped snapshot through prepare() without serialising it.
export const basis = Symbol("original editions");
export function calendar(at) {
  const [day, h] = formatter.format(new Date(at)).split(" ");
  return { ...calendarDay(day), hour: Number(h) };
}
export function prepare(data) {
  const asOf = data.asOf || calendar(Date.now()).day;
  const rows = data.rows
    .map((r) => {
      // Loom history stamps a play when it finishes. Convert before sorting,
      // binning or grouping sessions. Keep storage and stable play IDs intact.
      if (r.source === "Loom" && Number.isFinite(r.seconds) && r.seconds > 0) {
        const endedAt = r.endedAt ?? r.at;
        const ms = Date.parse(endedAt) - Math.round(r.seconds * 1000);
        return {
          ...r,
          endedAt,
          at: new Date(ms).toISOString(),
          ms,
          ...calendar(ms),
        };
      }
      return { ...r, ...calendar(r.at), ms: Date.parse(r.at) };
    })
    .filter((r) => r.day <= asOf)
    .sort((a, b) => a.ms - b.ms || a.id.localeCompare(b.id));
  const revision = createHash("sha256").update(timeZone).update(asOf);
  for (const r of rows) revision.update(JSON.stringify(r));
  // A hidden edition can become the main one, even if a refresh to that
  // edition left every visible title and count unchanged.
  const context = data[basis];
  if (context?.plan.aliases.size) {
    for (const id of [...context.plan.aliases.keys()].sort())
      revision.update(
        JSON.stringify([
          id,
          context.editions.get(id),
          context.owned?.has(id),
          context.catalog?.get(id),
        ]),
      );
    for (const r of context.rows)
      if (context.plan.aliases.has(albumKey(r)))
        revision.update(
          JSON.stringify([
            r.id,
            albumKey(r),
            r.album,
            r.artist,
            r.track,
            r.trackId,
            r.image,
            r.genre,
          ]),
        );
  }
  // A corrected track can point to an album with no plays yet. Expire
  // previews if its cached track positions or credits change.
  if (data.mode === "live") {
    // A partial disc or a new performance flag can change review choices
    // even for an archived main without a catalog entry.
    if (context) {
      for (const id of [...context.editions.keys()].sort()) {
        const details = context.editions.get(id).details;
        if (details?.partialTracks || details?.live || details?.liveTrackIds)
          revision.update(
            JSON.stringify([
              id,
              details.partialTracks,
              details.live,
              details.liveTrackIds,
            ]),
          );
      }
    }
    for (const [id, list] of [...(data.tracklists || [])].sort(([a], [b]) =>
      a.localeCompare(b),
    ))
      revision.update(JSON.stringify([id, list.tracks]));
    for (const [id, meta] of [...(data.catalog || [])].sort(([a], [b]) =>
      a.localeCompare(b),
    ))
      revision.update(
        JSON.stringify([
          id,
          meta.album,
          meta.artist,
          meta.image,
          meta.release,
          meta.inLibrary,
        ]),
      );
  }
  const indexes = Object.fromEntries(
    ["profile", "trackId", "artist", "album", "day", "month"].map((k) => [
      k,
      Map.groupBy(rows, (r) =>
        k === "album" ? albumKey(r) : k === "month" ? r.day.slice(0, 7) : r[k],
      ),
    ]),
  );
  return {
    ...data,
    timeZone,
    rows,
    asOf,
    indexes,
    revision: revision.digest("hex").slice(0, 16),
  };
}
export const dimensions = [
  "profile",
  "artist",
  "album",
  "genre",
  "trackId",
  "year",
  "hour",
  "weekday",
  "week",
  "month",
  "zone",
];
export const albumKey = (r) => r.albumId || JSON.stringify([r.album, r.artist]);
export function matches(r, f) {
  return (
    dimensions.every(
      (k) =>
        !f[k] ||
        f[k] === "all" ||
        (k === "genre" && r.genres
          ? r.genres.includes(f[k])
          : k === "album"
            ? albumKey(r) === f[k]
            : String(r[k]) === f[k]),
    ) &&
    (!f.primaryGenre || primaryGenre(r) === f.primaryGenre) &&
    (!f.atlasWeek || r.weekStart === f.atlasWeek) &&
    (!f.atlasDay || r.day === f.atlasDay) &&
    (!f.from || r.day >= f.from) &&
    (!f.to || r.day <= f.to)
  );
}
export const maxBy = (arr, score) =>
  arr.reduce((best, a) => (!best || score(a) > score(best) ? a : best), null);
export function ranking(rows, key) {
  const groups = new Map();
  for (const r of rows) {
    for (const value of key === "genre" && r.genres?.length
      ? [...new Set(r.genres)]
      : [key === "album" ? albumKey(r) : r[key] || "Unknown"]) {
      if (!groups.has(value))
        groups.set(value, {
          value,
          label:
            key === "trackId" ? r.track : key === "album" ? r.album : value,
          artist: r.artist,
          album: r.album,
          image: r.image || null,
          count: 0,
          seconds: 0,
          known: 0,
        });
      const group = groups.get(value);
      group.count++;
      if (r.seconds != null) {
        group.seconds += r.seconds;
        group.known++;
      }
    }
  }
  return [...groups.values()].sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );
}

export function dateWindow(data, f) {
  const year = /^[1-9]\d{3}$/.test(f.year) ? Number(f.year) : undefined;
  const starts = [
    f.from,
    year ? year + "-01-01" : data.rows[0]?.day || data.asOf,
  ];
  const ends = [f.to, data.asOf, year && year + "-12-31"];
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  if (year && Number(f.month) >= 1 && Number(f.month) <= 12) {
    starts.push(iso(Date.UTC(year, Number(f.month) - 1, 1)));
    ends.push(iso(Date.UTC(year, Number(f.month), 0)));
  }
  if (f.atlasWeek && Number.isFinite(Date.parse(f.atlasWeek))) {
    starts.push(f.atlasWeek);
    ends.push(iso(Date.parse(f.atlasWeek) + 6 * dayMs));
  }
  if (f.atlasDay) {
    starts.push(f.atlasDay);
    ends.push(f.atlasDay);
  }
  return {
    from: starts.filter(Boolean).sort().at(-1),
    to: ends.filter(Boolean).sort()[0],
  };
}

export function selection(data, filters) {
  const history =
    filters.profile && filters.profile !== "all"
      ? data.indexes.profile.get(filters.profile) || []
      : data.rows;
  const scope = { ...filters, primaryGenre: undefined };
  const periodRows = history.filter((r) => matches(r, scope));
  const rows = filters.primaryGenre
    ? periodRows.filter((r) => primaryGenre(r) === filters.primaryGenre)
    : periodRows;
  return { rows, history, periodRows, filters, ...dateWindow(data, filters) };
}

export const hasArtist = (row) => {
  const name = row.artist?.trim();
  return !!name && !/^unknown(?: artist)?$/i.test(name);
};

export const hasRelease = (r) =>
  Number.isInteger(r.release) && r.release > 0 && r.release <= r.year;
export function musicAge(rows, year) {
  const eligible = rows
    .filter(hasRelease)
    .map((r) => r.release)
    .sort((a, b) => a - b);
  const count = eligible.length;
  const median = eligible[Math.floor((count - 1) / 2)] ?? null;
  return {
    value: median == null ? null : 16 + year - median,
    year,
    median,
    count,
    excluded: rows.length - count,
  };
}

export function addStats(target, row) {
  target.plays++;
  if (row.seconds != null) {
    target.known++;
    target.seconds += row.seconds;
  }
  return target;
}
export function measures(rows) {
  return rows.reduce(addStats, { plays: 0, known: 0, seconds: 0 });
}
