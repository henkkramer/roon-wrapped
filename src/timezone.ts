// The server supplies this at runtime, before the initial year selection.
export const timeZone =
  document.documentElement.dataset.listeningTimezone || "UTC";

const year = new Intl.DateTimeFormat("en", { timeZone, year: "numeric" });
export const currentYear = () => year.format(Date.now());

// YYYY-MM-DD values already represent the listening date. Only timestamps
// need conversion, especially when the dashboard is west of UTC.
const labels = { day: "numeric", month: "short", year: "numeric" } as const;
const day = new Intl.DateTimeFormat("en-GB", { ...labels, timeZone: "UTC" });
const local = new Intl.DateTimeFormat("en-GB", { ...labels, timeZone });
const clock = new Intl.DateTimeFormat("en-GB", {
  ...labels,
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
export function formatDate(value: string, withClock = false) {
  const format = value.length === 10 ? day : withClock ? clock : local;
  return format.format(new Date(value));
}
