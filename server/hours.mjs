import { calendar, matches } from "./core.mjs";
import { timeZone } from "./timezone.mjs";

const minute = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  minute: "2-digit",
});
const cache = new WeakMap();

// Keep a single start for counts. Divide measured time on the local clock,
// advancing by elapsed milliseconds so the repeated autumn hour is counted
// twice and the spring gap stays empty. Half-hour offsets need local minutes.
export function hourSlices(row) {
  const start = row.ms;
  const end = start + Math.round(row.seconds * 1000);
  if (!Number.isFinite(end) || end <= start || !Number.isFinite(start))
    return [{ ...row, first: true }];
  const slices = [];
  for (let ms = start; ms < end;) {
    const intoHour =
      Number(minute.format(ms)) * 60000 + (((ms % 60000) + 60000) % 60000);
    const next = Math.min(end, ms + 3600000 - intoHour);
    const first = ms === start;
    slices.push({
      ...row,
      ...(first ? {} : { ...calendar(ms), ms, at: new Date(ms).toISOString() }),
      first,
      seconds: (next - ms) / 1000,
    });
    ms = next;
  }
  return slices;
}

// Evidence describes a play once even when two of its slices occupy
// the same local hour on the day the clocks go back.
export function mergeSlices(slices) {
  const byId = new Map();
  for (const slice of slices) {
    const row = byId.get(slice.id);
    if (row) row.seconds += slice.seconds;
    else byId.set(slice.id, { ...slice });
  }
  return [...byId.values()];
}

// A prepared history is immutable for one revision. Match dates after the
// split so a track started before midnight can contribute to the next day.
export function listeningSlices({ rows, asOf }, filters) {
  if (!cache.has(rows)) cache.set(rows, rows.flatMap(hourSlices));
  return cache
    .get(rows)
    .filter((r) => (!asOf || r.day <= asOf) && matches(r, filters));
}
