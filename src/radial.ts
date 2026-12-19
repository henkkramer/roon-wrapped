import type { AtlasReport, GenreTime, TimeBucket } from "./model";
type Level = AtlasReport["level"];
const colours = [
  "#ffa486",
  "#80d9ce",
  "#b8a0f4",
  "#f3ca6f",
  "#85b8f4",
  "#e78bb8",
  "#b9d889",
  "#e97f68",
  "#6cc3df",
];
const unknown = "#a3a4b4";
export const other = "#c4b8a4";
export const groupLabel = "Other genres";
export const nextUnit = {
  all: "year",
  year: "month",
  month: "week",
  week: "day",
  day: "hour",
};
export const monthNames =
  "January February March April May June July August September October November December".split(
    " ",
  );
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
export const plainDate = (day: string) =>
  Number.isNaN(Date.parse(day)) ? day : dateFormat.format(new Date(day));
export const number = (n: number) => n.toLocaleString("en-GB");
const dayOfMonth = (day: string) => Number(day.slice(-2));

export function time(seconds: number) {
  if (seconds < 60) return seconds > 0 ? Math.round(seconds) + "s" : "0m";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m";
  return (
    number(Math.floor(minutes / 60)) +
    "h " +
    String(minutes % 60).padStart(2, "0") +
    "m"
  );
}

export function periodName(level: Level, b: TimeBucket) {
  switch (level) {
    case "all":
      return b.label;
    case "year":
      return monthNames[Number(b.key) - 1];
    case "month":
      return (
        b.label +
        " · " +
        (b.from === b.to ? "" : dayOfMonth(b.from) + "–") +
        plainDate(b.to)
      );
    case "week":
      return b.label + " " + plainDate(b.key);
    case "day":
      return b.label + ":00";
  }
}

export function axisLabel(level: Level, b: TimeBucket) {
  if (level === "week") return b.label + " " + dayOfMonth(b.key);
  if (level === "month")
    return b.from === b.to
      ? plainDate(b.to)
      : dayOfMonth(b.from) + "–" + plainDate(b.to);
  return b.label;
}

// Keep the main colours consistent as filters change. Fill unused slots with
// the most listened-to genres of this period, reserving grey for missing tags.
export function genreColours(atlas: AtlasReport, selected?: string) {
  const names = atlas.genres
    .map((g) => g.name)
    .filter((name) => name !== "Unknown")
    .slice(0, colours.length);
  if (selected && selected !== "Unknown" && !names.includes(selected)) {
    if (names.length === colours.length) names.pop();
    names.push(selected);
  }
  const lookup = new Map<string, string>();
  atlas.palette.forEach((name, i) => {
    if (names.includes(name)) lookup.set(name, colours[i]);
  });
  const used = new Set(lookup.values());
  const free = colours.filter((c) => !used.has(c));
  for (const name of names)
    if (!lookup.has(name)) lookup.set(name, free.shift()!);
  lookup.set("Unknown", unknown);
  return lookup;
}

export function groupGenres(genres: GenreTime[], palette: Map<string, string>) {
  const shown = genres.filter((g) => palette.has(g.name));
  const rest = genres.filter((g) => !palette.has(g.name));
  const remainder = rest.reduce((s, g) => s + g.seconds, 0);
  return { shown, rest, remainder };
}

export type Bar = { name: string; seconds: number; colour: string };
export function barsFor(
  b: Pick<TimeBucket, "genres">,
  palette: Map<string, string>,
) {
  const { shown, remainder } = groupGenres(b.genres, palette);
  const bars: Bar[] = shown
    .filter((g) => g.seconds > 0)
    .map((g) => ({
      name: g.name,
      seconds: g.seconds,
      colour: palette.get(g.name)!,
    }));
  if (remainder > 0)
    bars.push({ name: groupLabel, seconds: remainder, colour: other });
  return bars.sort((a, b) => b.seconds - a.seconds);
}

// Rotate only the 24-hour dial. Data, filters and keyboard order stay chronological.
const bottomHour = 4;
export function sectorStart(index: number, step: number, unit: string) {
  if (unit !== "hour") return index * step;
  const slot = (index + 12 - bottomHour) % 24;
  return (slot - 0.5) * step;
}

const radians = Math.PI / 180;
export function point(angle: number, radius: number) {
  return [
    Math.sin(angle * radians) * radius,
    -Math.cos(angle * radians) * radius,
  ];
}
export function arc(start: number, end: number, inner: number, outer: number) {
  // For a single bucket the angular gutter still leaves less than a full turn.
  const large = end - start > 180 ? 1 : 0;
  return [
    "M",
    ...point(start, inner),
    "L",
    ...point(start, outer),
    "A",
    outer,
    outer,
    0,
    large,
    1,
    ...point(end, outer),
    "L",
    ...point(end, inner),
    "A",
    inner,
    inner,
    0,
    large,
    0,
    ...point(start, inner),
    "Z",
  ].join(" ");
}
