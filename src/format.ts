export const count = (value: number, unit: string, plural = unit + "s") =>
  value.toLocaleString("en-GB") + " " + (value === 1 ? unit : plural);
export const playCount = (value: number) => count(value, "play");
export function elapsed(seconds: number) {
  const n = Math.round(seconds);
  return [
    n >= 3600 && Math.floor(n / 3600) + "h",
    n >= 60 && Math.floor((n % 3600) / 60) + "m",
    (n % 60 !== 0 || !n) && (n % 60) + "s",
  ]
    .filter(Boolean)
    .join(" ");
}
