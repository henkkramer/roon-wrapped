import React, { useState } from "react";
import { timeZone } from "./timezone";
import { PeriodPath } from "./ListeningWheel";
import type { AtlasReport, Filters, ListeningStats, Summary } from "./model";
import {
  arc,
  axisLabel,
  barsFor,
  genreColours,
  nextUnit,
  number,
  periodName,
  point,
  sectorStart,
  time,
} from "./radial";
import { days } from "./labels";
import "./cartwheels.css";

const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const colours = [
  "#83bafb",
  "#82dbca",
  "#c1a2fc",
  "#f6d174",
  "#ff987e",
  "#eb8ec0",
  "#b1d980",
];
const child = {
  all: "year",
  year: "month",
  month: "atlasWeek",
  week: "atlasDay",
  day: "hour",
};
const calendarTitle = "Listening over time";
const clockTitle = "When you tune in";
type Measure = "seconds" | "plays";
type View = { atlas: AtlasReport; weekly: Summary["weekly"]; filters: Filters };
type Sector = {
  name: string;
  label: string;
  filters: Filters;
  slots: ListeningStats[];
};
type Chart = { title: string; id: string; unit: string; sectors: Sector[] };
type Pick = (updates: Filters) => void;

function buildCharts({ atlas, weekly }: View): Chart[] {
  const { level, buckets } = atlas;
  const calendar = {
    title: calendarTitle,
    id: "over-time",
    unit: nextUnit[level],
    sectors: buckets.map((bucket) => ({
      name: periodName(level, bucket),
      label: level === "month" ? bucket.label : axisLabel(level, bucket),
      filters: { [child[level]]: bucket.key },
      slots: bucket.weekdays,
    })),
  };
  const clock = {
    title: clockTitle,
    id: "tune-in",
    unit: "hour",
    sectors: Array.from({ length: 24 }, (_, hour) => {
      const label = String(hour).padStart(2, "0");
      return {
        label,
        name: label + ":00",
        filters: { hour: String(hour) },
        slots: weekly.map((day) => day[hour]),
      };
    }),
  };
  // On a single date the two charts would show exactly the same 24 hours.
  return level === "day" ? [clock] : [calendar, clock];
}

function sum(slots: ListeningStats[]): ListeningStats {
  return slots.reduce(
    (a, b) => ({
      plays: a.plays + b.plays,
      seconds: a.seconds + b.seconds,
      known: a.known + b.known,
    }),
    { plays: 0, seconds: 0, known: 0 },
  );
}
function format(stats: ListeningStats, measure: Measure) {
  if (measure === "plays")
    return number(stats.plays) + (stats.plays === 1 ? " play" : " plays");
  return stats.plays && !stats.known && !stats.seconds
    ? "Unmeasured"
    : time(stats.seconds);
}
function details(slot: ListeningStats) {
  return format(slot, "plays") + ", " + format(slot, "seconds");
}

type Preview = { sector: number; day?: number };
function CartWheel({
  chart,
  measure,
  weekday,
  highlight,
  selectedHour,
  open,
}: {
  chart: Chart;
  measure: Measure;
  weekday?: number;
  highlight?: number;
  selectedHour?: number;
  open?: Pick;
}) {
  const [preview, setPreview] = useState<Preview>();
  const mini = !open;
  const { sectors, unit } = chart;
  const totals = sectors.map((s) =>
    weekday === undefined ? sum(s.slots) : s.slots[weekday],
  );
  const peak = totals.reduce(
    (best, value, i) => (value[measure] > totals[best][measure] ? i : best),
    0,
  );
  const hour = unit === "hour" ? selectedHour : undefined;
  const selected = preview?.sector ?? hour ?? peak;
  const current = sectors[selected];
  const summary =
    preview?.day === undefined ? totals[selected] : current?.slots[preview.day];
  const day = preview?.day ?? weekday;
  const visible =
    summary && (preview || hour !== undefined || summary[measure] > 0);
  const clock = unit === "hour";
  const maximum = Math.max(
    1,
    ...sectors.map((s) =>
      weekday === undefined
        ? Math.max(...s.slots.map((slot) => slot[measure]))
        : s.slots[weekday][measure],
    ),
  );
  const step = 360 / Math.max(1, sectors.length);
  const description = visible
    ? current.name + ", " + details(summary)
    : "No recorded " + (measure === "seconds" ? "time" : "plays");
  return (
    <>
      <div className="cart-figure" data-unit={unit}>
        <svg
          viewBox="-310 -310 620 620"
          role={mini ? undefined : "group"}
          aria-hidden={mini || undefined}
          aria-label={
            mini ? undefined : chart.title + " by weekday and " + unit
          }
          onPointerLeave={mini ? undefined : () => setPreview(undefined)}
        >
          <circle r="171" fill="#262635" stroke="#424153" />
          {[212, 254, 296].map((r) => (
            <circle
              key={r}
              r={r}
              fill="none"
              stroke="#514e63"
              strokeDasharray="1 5"
              strokeLinecap="round"
            />
          ))}
          {sectors.map((sector, i) => {
            const start = sectorStart(i, step, unit),
              mid = start + step / 2;
            const [x, y] = point(mid, 152);
            const rotate = mid > 90 && mid < 270 ? mid - 180 : mid;
            const total = totals[i];
            const focused = selected === i && visible;
            const label = sector.name + ", " + details(total);
            const openPeriod = () =>
              open?.({
                ...sector.filters,
                ...(weekday === undefined ? {} : { weekday: String(weekday) }),
              });
            const populated = sector.slots.flatMap((s, d) =>
              s.plays || s.seconds ? [d] : [],
            );
            const bars =
              weekday !== undefined
                ? [weekday]
                : unit === "day"
                  ? populated
                  : [0, 1, 2, 3, 4, 5, 6];
            const width = (step - 1) / Math.max(1, bars.length);
            return (
              <g key={i} className="cart-sector">
                <path
                  className="cart-label"
                  d={arc(start + 0.15, start + step - 0.15, 132, 171)}
                  fill={
                    focused ? "#57536a" : total.plays ? "#373747" : "#2d2c3b"
                  }
                  {...(!mini && {
                    role: "button",
                    "aria-label": label,
                    "aria-pressed": clock ? hour === i : undefined,
                    tabIndex: 0,
                    onPointerEnter: () => setPreview({ sector: i }),
                    onPointerLeave: () => setPreview(undefined),
                    onFocus: () => setPreview({ sector: i }),
                    onBlur: () => setPreview(undefined),
                    onClick: openPeriod,
                    onKeyDown: (event: React.KeyboardEvent) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openPeriod();
                      }
                    },
                  })}
                />
                {(!mini || !clock || mid % 45 === 0) && (
                  <text
                    x={x}
                    y={y}
                    transform={`rotate(${rotate} ${x} ${y})`}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={total.plays ? "#faf7f1" : "#a19cad"}
                    fontSize={mini ? 19 : 15}
                    letterSpacing={clock ? 0 : 1}
                  >
                    {sector.label.toUpperCase()}
                  </text>
                )}
                {bars.map((d, j) => {
                  const s = sector.slots[d];
                  const a = start + 0.5 + width * j,
                    b = a + width;
                  const size = (124 * s[measure]) / maximum;
                  if (!size) return null;
                  const bright = highlight === undefined || highlight === d;
                  const hover = preview?.sector === i && preview.day === d;
                  const name = days[d] + " " + sector.name + ", " + details(s);
                  return (
                    <g key={d} opacity={bright ? 1 : 0.25}>
                      <path
                        className="cart-bar"
                        fill={colours[d]}
                        stroke={hover ? "white" : "none"}
                        d={arc(a + 0.08, b - 0.08, 175, 175 + size)}
                      />
                      {!mini && (
                        <path
                          className="cart-hit"
                          role="button"
                          aria-label={name}
                          d={arc(a, b, 173, 175 + Math.max(12, size + 3))}
                          fill="transparent"
                          onPointerEnter={() =>
                            setPreview({ sector: i, day: d })
                          }
                          onPointerLeave={() => setPreview(undefined)}
                          onClick={
                            unit === "day"
                              ? openPeriod
                              : () =>
                                  open({
                                    ...sector.filters,
                                    weekday: String(d),
                                  })
                          }
                        />
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
        <div className="cart-center" aria-label={description}>
          <span>
            {preview
              ? day === undefined
                ? "All days"
                : weekdays[day]
              : (day === undefined ? "" : days[day] + " · ") +
                (hour !== undefined ? "Selected hour" : "Peak " + unit)}
          </span>
          <strong>
            {visible ? (unit === "week" ? current.label : current.name) : "—"}
          </strong>
          <i />
          <b>{visible ? format(summary, measure) : description}</b>
          {!mini && visible && (
            <small>
              {format(summary, measure === "seconds" ? "plays" : "seconds")}
            </small>
          )}
        </div>
      </div>
      {!mini && (
        <details className="chart-list">
          <summary>Show {unit} values</summary>
          <div>
            {sectors.map((sector, i) => (
              <button
                type="button"
                key={sector.name}
                onClick={() =>
                  open({
                    ...sector.filters,
                    ...(weekday === undefined
                      ? {}
                      : { weekday: String(weekday) }),
                  })
                }
                disabled={!totals[i].seconds && !totals[i].plays}
              >
                <span>{sector.name}</span>
                <b>{format(totals[i], measure)} →</b>
              </button>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

function fixedDay({ filters }: View) {
  if (filters.atlasDay && Number.isFinite(Date.parse(filters.atlasDay)))
    return (new Date(filters.atlasDay).getUTCDay() + 6) % 7;
  if (/^[0-6]$/.test(filters.weekday)) return Number(filters.weekday);
}

export function CartWheels({
  change,
  loading,
  ...view
}: View & { change: Pick; loading: boolean }) {
  const [measure, setMeasure] = useState<Measure>("seconds");
  const [chosen, setChosen] = useState<number>();
  const [highlight, setHighlight] = useState<number>();
  const fixed = fixedDay(view);
  const filteredWeekday = weekdays[Number(view.filters.weekday)];
  const selectedHour = /^(?:[0-9]|1[0-9]|2[0-3])$/.test(view.filters.hour)
    ? Number(view.filters.hour)
    : undefined;
  const weekday = fixed ?? chosen;
  const charts = buildCharts(view);
  function drill(filters: Filters) {
    // A single date already fixes its weekday. Keep that implicit so
    // zooming back out doesn't unexpectedly filter the rest of the month.
    if (view.filters.atlasDay) delete filters.weekday;
    setChosen(undefined);
    change(filters);
  }
  return (
    <section
      className="cart-panel"
      aria-label="Listening patterns"
      inert={loading}
    >
      <div className="cart-tools">
        <div className="cart-eyebrow">
          Listening patterns <span>·</span> {timeZone}
        </div>
        <div className="cart-period" aria-live="polite">
          <PeriodPath
            atlas={view.atlas}
            filters={view.filters}
            change={change}
          />
          {selectedHour !== undefined && (
            <button
              type="button"
              onClick={() => change({ hour: "" })}
              aria-label={
                "Clear hour filter for " +
                String(selectedHour).padStart(2, "0") +
                ":00"
              }
            >
              {String(selectedHour).padStart(2, "0")}:00 ×
            </button>
          )}
          {filteredWeekday && (
            <button
              type="button"
              onClick={() => change({ weekday: "" })}
              aria-label={"Clear weekday filter for " + filteredWeekday}
            >
              {filteredWeekday} ×
            </button>
          )}
        </div>
        <div
          className="cart-toggle"
          role="group"
          aria-label="Cart-wheel measure"
        >
          {(["seconds", "plays"] as const).map((metric) => (
            <button
              type="button"
              key={metric}
              aria-pressed={metric === measure}
              onClick={() => setMeasure(metric)}
            >
              {metric === "seconds" ? "Listening time" : "Plays"}
            </button>
          ))}
        </div>
      </div>
      <div className="cart-pair">
        {charts.map((chart) => (
          <section
            className="cart-chart"
            key={chart.id}
            id={chart.id}
            tabIndex={-1}
          >
            <h2>{chart.title}</h2>
            <CartWheel
              key={chart.unit}
              chart={chart}
              measure={measure}
              weekday={weekday}
              highlight={weekday === undefined ? highlight : undefined}
              selectedHour={selectedHour}
              open={drill}
            />
          </section>
        ))}
      </div>
      {fixed === undefined && (
        <div
          className="cart-days"
          role="group"
          aria-label="Filter both charts by weekday"
        >
          <button
            type="button"
            onClick={() => setChosen(undefined)}
            aria-pressed={chosen === undefined}
          >
            <span
              className="cart-swatch"
              style={{
                background: "linear-gradient(90deg, " + colours.join(",") + ")",
              }}
            />
            All days<small>{format(sum(view.weekly.flat()), measure)}</small>
          </button>
          {view.weekly.map((slots, d) => (
            <button
              type="button"
              key={d}
              aria-pressed={chosen === d}
              onClick={() => {
                setChosen(chosen === d ? undefined : d);
                setHighlight(undefined);
              }}
              onPointerEnter={() => setHighlight(d)}
              onPointerLeave={() => setHighlight(undefined)}
            >
              <span
                className="cart-swatch"
                style={{ background: colours[d] }}
              />
              {weekdays[d]}
              <small>{format(sum(slots), measure)}</small>
            </button>
          ))}
        </div>
      )}
      <p className="cart-hint">
        {view.atlas.level !== "day" && "Select a period to zoom in. "}
        Select an hour to filter the charts. Colored bars narrow the selection
        to one weekday. Each play counts once when it starts. Listening time is
        divided across the hours it spans.
      </p>
    </section>
  );
}

function GenreMini({ atlas, filters }: View) {
  const palette = genreColours(atlas, filters.primaryGenre);
  const sectors = atlas.buckets.map((b) => barsFor(b, palette));
  const maximum = Math.max(
    1,
    ...sectors.flatMap((group) => group.map((bar) => bar.seconds)),
  );
  const step = 360 / Math.max(sectors.length, 1);
  const total = atlas.buckets.reduce((n, b) => n + b.seconds, 0);
  const plays = atlas.buckets.reduce((sum, b) => sum + b.plays, 0);
  return (
    <div className="cart-figure">
      <svg viewBox="-310 -310 620 620" aria-hidden="true">
        <circle r="170" fill="#262635" stroke="#424153" />
        {sectors.map((bars, i) => {
          const start = sectorStart(i, step, nextUnit[atlas.level]);
          const width = (step - 1) / Math.max(1, bars.length);
          return (
            <g key={i}>
              <path
                fill="#373747"
                d={arc(start + 0.2, start + step - 0.2, 132, 171)}
              />
              {bars.map((bar, j) => {
                const a = start + 0.5 + j * width;
                return (
                  <path
                    key={j}
                    d={arc(
                      a + 0.08,
                      a + width - 0.08,
                      175,
                      175 + (124 * bar.seconds) / maximum,
                    )}
                    fill={bar.colour}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="cart-center">
        <span>Listening time</span>
        <strong>{time(total)}</strong>
        <i />
        <b>
          {number(plays)} {plays === 1 ? "play" : "plays"}
        </b>
      </div>
    </div>
  );
}

export function ChartPreviews({
  expand,
  ...view
}: View & { expand: (id: string) => void }) {
  const charts = buildCharts(view);
  return (
    <div className="cart-previews">
      {[{ id: "genres", title: "Listening by genre" }, ...charts].map(
        (item, i) => (
          <button
            type="button"
            key={item.id}
            className="cart-preview"
            onClick={() => expand(item.id)}
          >
            <span className="cart-title">
              {item.title} <span aria-hidden="true">↗</span>
            </span>
            {i === 0 ? (
              <GenreMini {...view} />
            ) : (
              <CartWheel
                chart={charts[i - 1]}
                measure="seconds"
                weekday={fixedDay(view)}
              />
            )}
          </button>
        ),
      )}
    </div>
  );
}
