import type { AtlasReport, Group, ListeningStats, TimeBucket } from "./model";
import {
  arc,
  barsFor,
  genreColours,
  nextUnit,
  number,
  sectorStart,
  time,
} from "./radial";
import { playCount, count } from "./format";
import { timeZone } from "./timezone";

type Feature = Group & { evidence: string };
export type Display = ListeningStats & {
  filterLabels: string[];
  from: string;
  to: string;
  profile: string | null;
  days: number;
  atlas: AtlasReport;
  clock: Pick<TimeBucket, "label" | "genres">[];
  albums: Feature[];
  tracks: Feature[];
  artists: Feature[];
  peak: { day: string; seconds: number; evidence: string } | null;
  age: { value: number | null; median: number | null; evidence: string | null };
  evidence: string | null;
};
export const day = (v: string) =>
  new Date(v).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const period = (d: Display) =>
  day(d.from) + (d.from === d.to ? "" : " – " + day(d.to));
export const heard = (d: Display) =>
  d.known || d.seconds > 0 ? time(d.seconds) : "Time unknown";

export function caption(d: Display, showFilters: boolean) {
  if (!d.filterLabels.length)
    return d.profile ? "One listener" : "All profiles";
  return (
    "Filtered selection" +
    (showFilters ? " · " + d.filterLabels.join(" · ") : "")
  );
}

// The preview, fullscreen wheel and downloadable PNG use the same path and
// typography layout. Only the pixel density and framing differ.
export function paint(
  canvas: HTMLCanvasElement,
  d: Display,
  mode: "poster" | "calendar" | "clock",
  includeName: boolean,
  scale: number,
  showFilters = false,
) {
  const poster = mode === "poster";
  canvas.width = 800 * scale;
  canvas.height = (poster ? 1000 : 650) * scale;
  const surface = canvas.getContext("2d");
  if (!surface) throw Error("Canvas unavailable");
  const c = surface;
  c.scale(scale, scale);
  const light = "#fef8ee",
    muted = "#c8c0d3",
    base = "#292939",
    peach = "#ffb190";
  c.fillStyle = base;
  c.fillRect(0, 0, 800, poster ? 1000 : 650);
  function label(
    text: string,
    x: number,
    y: number,
    width: number,
    size: number,
    color = light,
    align: CanvasTextAlign = "left",
    display = false,
  ) {
    c.fillStyle = color;
    c.font =
      (display
        ? "700 " + size + 'px "Bricolage Grotesque"'
        : "600 " + size + 'px "DM Sans"') + ", sans-serif";
    c.textAlign = align;
    c.textBaseline = "middle";
    if (c.measureText(text).width > width) {
      const letters = Array.from(text);
      let low = 0,
        high = letters.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (c.measureText(letters.slice(0, mid).join("") + "…").width <= width)
          low = mid;
        else high = mid - 1;
      }
      text = letters.slice(0, low).join("") + "…";
    }
    c.fillText(text, x, y);
  }
  const rule = (y: number) => {
    c.fillStyle = "#585363";
    c.fillRect(44, y, 712, 1);
  };
  if (poster) {
    label("Roon Wrapped", 44, 31, 322, 32, light, "left", true);
    label(
      caption(d, showFilters),
      44,
      62,
      includeName && d.profile ? 400 : 710,
      16,
      muted,
    );
    label(period(d), 756, 32, 372, 20, peach, "right");
    if (includeName && d.profile)
      label(d.profile, 756, 62, 290, 16, muted, "right");
    rule(85);
  }
  const groups = mode === "clock" ? d.clock : d.atlas.buckets;
  const unit = mode === "clock" ? "hour" : nextUnit[d.atlas.level];
  const palette = genreColours(d.atlas);
  const sectors = groups.map((group) => ({
    label: group.label,
    bars: barsFor(group, palette),
  }));
  const max = Math.max(
    1,
    ...sectors.flatMap((s) => s.bars.map((b) => b.seconds)),
  );
  const key = new Map<string, string>();
  c.save();
  c.translate(400, poster ? 391 : 319);
  const span = 360 / sectors.length;
  function circle(r: number, fill: string) {
    c!.fillStyle = fill;
    c!.beginPath();
    c!.arc(0, 0, r, 0, Math.PI * 2);
    c!.fill();
  }
  circle(162, "#383849");
  circle(133, "#242431");
  for (const r of [191, 224, 257, 290]) {
    c.strokeStyle = "#ffffff12";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, r, 0, 2 * Math.PI);
    c.stroke();
  }
  sectors.forEach(({ label: name, bars }, i) => {
    const start = sectorStart(i, span, unit);
    const step = (span - Math.min(1.2, span * 0.1)) / bars.length;
    bars.forEach((bar, j) => {
      c.fillStyle = bar.colour;
      key.set(bar.name, bar.colour);
      const a = start + step * j;
      c.fill(
        new Path2D(
          arc(a, a + step * 0.96, 163, 163 + (127 * bar.seconds) / max),
        ),
      );
    });
    c.save();
    const angle = ((start + span / 2) * Math.PI) / 180;
    c.rotate(angle);
    c.translate(0, -148);
    if (Math.cos(angle) < 0) c.rotate(Math.PI);
    label(
      name.toUpperCase(),
      0,
      0,
      Math.min(132, span * 2.35),
      groups.length > 18 ? 12 : 15,
      light,
      "center",
    );
    c.restore();
  });
  label("LISTENING TIME", 0, -64, 192, 14, muted, "center");
  label(
    heard(d),
    0,
    -20,
    234,
    heard(d).length > 9 ? 33 : 42,
    light,
    "center",
    true,
  );
  label(playCount(d.plays), 0, 28, 193, 23, peach, "center", true);
  label(
    number(d.days) + (d.days === 1 ? " active day" : " active days"),
    0,
    62,
    185,
    16,
    muted,
    "center",
  );
  c.restore();
  if (!poster) return;
  rule(703);
  label("MOST PLAYED", 44, 732, 278, 15, peach);
  label("PRIMARY GENRES", 494, 732, 262, 15, peach);
  d.tracks.forEach((t, i) => {
    const y = 764 + i * 43;
    label("0" + (i + 1), 44, y + 8, 26, 15, muted);
    label(t.label, 80, y, 293, 19, light, "left", true);
    label(t.artist, 80, y + 19, 293, 14, muted);
    label(number(t.count) + "×", 454, y + 9, 75, 17, peach, "right");
  });
  const entries = [...key.entries()];
  entries.forEach(([name, color], i) => {
    // At most nine named genres, Unknown and Other. Reserve a full line
    // between the last swatch and the footer on the densest posters.
    const y = 762 + i * Math.min(20, 180 / Math.max(1, entries.length - 1));
    c.fillStyle = color;
    c.fillRect(494, y - 4, 25, 8);
    label(name, 529, y, 226, 14);
  });
  if (!entries.length) label("No measured time", 494, 772, 256, 14, muted);
  label(
    count(d.known, "timed play") + "  /  " + timeZone,
    494,
    972,
    266,
    13,
    muted,
  );
}
