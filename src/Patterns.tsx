import React, { useState } from "react";
import type { Filters, ListeningStats } from "./model";
import { arc, point, number, time } from "./radial";
import { formatDate, timeZone } from "./timezone";
import "./patterns.css";

type Key = string | null;
type Stat = ListeningStats & { evidence: Key };
type Link = {
  from: string;
  to: string;
  count: number;
  expected: number;
  lift: number;
  evidence: Key;
};
type Daily = {
  label: string;
  a: Stat;
  b: Stat;
  added: number;
  removed: number;
};
type Mover = { artist: string; before: number; after: number; evidence: Key };
type Shift = {
  label: string;
  run: number;
  distance: number;
  continuing: boolean;
  up: Mover[];
  down: Mover[];
  a: Stat;
  b: Stat;
  sustained: Key;
};
type Album = {
  label: string;
  start: string;
  age: number;
  kind: string;
  early: number;
  late: number;
  curve: number[];
  evidence: Key;
};
type Comparison = {
  label: string;
  today: number;
  avg: number;
  deviation: number;
  n: number;
  exceptional: boolean;
  evidence: Key;
  prior: Key;
};
type Side = {
  start: string;
  end: string;
  active: number;
  seconds: number;
  n: number;
  partial: boolean;
  evidence: Key;
};
type Totals = { listener: number; union: number };
type Interval = { start: number; end: number; evidence: Key };
type Sample = { n: number; evidence: Key };
type Milestone = Sample & { minutes: number };
type Repeats = {
  label: string;
  n: number;
  median: number | null;
  bins: Sample[];
};
type Period = {
  label: string;
  total: number;
  cumulative: number;
  count: number;
  artists: number;
  evidence: Key;
};
type PageInfo = { page: number; total: number; pages: number; search: string };
type Page<T> = PageInfo & { items: T[] };
type Reports = {
  week: { weeks: number; slots: (Stat & { weeks: number })[] };
  owl: {
    months: { label: string; splits: ((Stat & { q: number[] }) | null)[] }[];
  };
  midnight: Page<Daily> & {
    cut: number;
    peaks: (Daily | null)[];
    busiest: (Daily | null)[];
  };
  flow: { source: string; sources: string[]; total: number; links: Link[] };
  discovery: { hours: { fresh: Stat; known: Stat }[]; excluded: number };
  shifts: Page<Shift>;
  affinity: Page<Album> & {
    partial: boolean;
    pending: number;
    complete: number;
  };
  unusual: {
    date?: string;
    dates: string[];
    comparisons: Comparison[];
    covered: boolean;
  };
  growth: { sides: Side[]; length: number; all: boolean; parts: number[] };
  parallel: Totals & {
    dates: string[];
    day?: Totals & { label: string };
    evidence: Key;
    lines: {
      profile: string;
      seconds: number;
      evidence: Key;
      bars: Interval[];
    }[];
  };
  lasting: Page<{ label: string; curve: Milestone[] }> & {
    dimension: string;
    tied: number;
    overall: Milestone[];
    longest: {
      start: string;
      profile: string;
      seconds: number;
      plays: number;
      evidence: Key;
    } | null;
  };
  gaps: Page<Repeats> & { dimension: string; overall: Repeats };
  rotation: {
    threshold: number;
    months: Period[];
    selected?: string;
    artists: { name: string; seconds: number; evidence: Key }[];
  };
  evening: {
    dimension: string;
    n: number;
    names: string[];
    bands: { seconds: number; evidence: Key }[][];
  };
  eras: {
    years: boolean;
    columns: number[];
    entries: { label: string; total: Stat; cells: Stat[] }[];
    excluded: number;
  };
};
type Id = keyof Reports;
type Report = { [P in Id]: { panel: P; missing: number } & Reports[P] }[Id];
type Update = (updates: Filters) => void;
type Props = {
  data: Report;
  options: Filters;
  setOptions: Update;
  inspect: (key: string) => void;
};

const topics = {
  week: [
    "Weekly wheel",
    "The 168-hour cart-wheel",
    "Each spoke is an hour of the week. Height shows measured listening time. The inner ring lights up with the number of different weeks you returned.",
  ],
  owl: [
    "First sessions",
    "When did I become a night owl?",
    "Track the first measured session start each day. The line follows the median local start time and the ribbon covers the middle half of active days.",
  ],
  midnight: [
    "Day boundary",
    "The midnight divide",
    "Treat early starts as part of the previous evening. Compare the busiest days and see which dates gain or lose plays. The rest of your dashboard keeps its usual calendar.",
  ],
  flow: [
    "Genre paths",
    "Where does jazz lead?",
    "Follow the primary genre from one song to the very next in a session. Choose any starting genre to explore its usual destinations.",
  ],
  discovery: [
    "Discovery clock",
    "When do you find new artists?",
    "Compare first recorded artist plays with return visits by hour. A first counts once across the chosen profiles, using their full history.",
  ],
  shifts: [
    "Turning points",
    "The week everything changed",
    "Compare each full week’s artist mix with its previous eight weeks. The score is the total share of plays gained by rising artists. See how many weeks they held at least half that gain.",
  ],
  affinity: [
    "First 90 days",
    "How quickly do you fall for a record?",
    "Line up albums first recorded in this selection. Follow their plays for 90 days from that date, even beyond the selected period. Each line climbs as plays accumulate.",
  ],
  unusual: [
    "Unusual days",
    "A very unusual Tuesday",
    "Compare a listening date with the previous twelve matching weekdays. See how time by hour, primary genre and typical session length differs from your routine.",
  ],
  growth: [
    "Time breakdown",
    "More often or for longer?",
    "Measured listening time equals active days × sessions per active day × average session length. Change one factor at a time to see how much each contributed.",
  ],
  parallel: [
    "Simultaneous plays",
    "Parallel soundtracks",
    "Stack recorded starts and durations on the same timeline. Merge overlaps within each profile, then across all selected profiles. These are estimated intervals. A profile can’t tell you who was in the room.",
  ],
  lasting: [
    "Session starters",
    "What keeps a session going?",
    "See how long you kept listening, then compare the artists, albums or genres that opened each session. Every session counts at each milestone it reached.",
  ],
  gaps: [
    "Repeat gaps",
    "The repeat distance",
    "How long before the same listener returns to the same song? Each repeat here looks back to its previous recorded start, even before the selected period.",
  ],
  rotation: [
    "Artist rotation",
    "How wide is your rotation?",
    "Set a share of monthly listening time and see how many artists it takes to reach it. Each month starts with the most played artist by measured time.",
  ],
  evening: [
    "Session shape",
    "The shape of an evening",
    "Align sessions of at least three tracks and 30 measured minutes. Each column covers one fifth of the session, from the first song to the closing stretch.",
  ],
  eras: [
    "Release years",
    "Your musical time machine",
    "Cross the year you listened with the year the music came out. Choose a cell for its plays or follow a whole release decade through your history.",
  ],
};
const ids = Object.keys(topics) as Id[];
const categories = [
  "Listening habits",
  "Changes over time",
  "Inside the music",
];
const weekday = "Mon Tue Wed Thu Fri Sat Sun".split(" ");
const palette = [
  "#f7ad8a",
  "#86dcc9",
  "#bfa9f3",
  "#f3d16f",
  "#8dc4f4",
  "#ee95bd",
  "#bedc83",
  "#f38d7a",
  "#86d4e4",
  "#c7b6ac",
];
const color = (n: number) => palette[n % palette.length];
const two = (n: number) => String(n).padStart(2, "0");
const hour = (h: number) => two(h) + ":00";
const stamp = (m: number) =>
  two(Math.floor(Math.round(m) / 60)) + ":" + two(Math.round(m) % 60);
const percent = (f: number) => Number((100 * f).toFixed(1)) + "%";
const mean = (s: number, n: number) => (n ? Number((s / n).toFixed(1)) : "—");
const duration = (x: Stat) =>
  x.plays && !x.known ? "Unmeasured" : time(x.seconds);
const plays = (n: number) => number(n) + (n === 1 ? " play" : " plays");
const delta = (s: number) =>
  (s < 0 ? "−" : s > 0 ? "+" : "") + time(Math.abs(s));
const monthName = (month: string) =>
  new Date(month + "-01").toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});
const Context = React.createContext<{
  update: Update;
  inspect: Props["inspect"];
}>({ update: () => {}, inspect: () => {} });
function Proof({
  id,
  children,
  title,
}: {
  id: Key;
  children: React.ReactNode;
  title?: string;
}) {
  const { inspect } = React.useContext(Context);
  return (
    <button
      className="pa-proof"
      disabled={!id}
      aria-label={title}
      onClick={() => id && inspect(id)}
    >
      {children}
      {id && <span aria-hidden="true"> ↗</span>}
    </button>
  );
}
function Choice({
  label,
  choices,
  value,
  change,
}: {
  label: string;
  value: string;
  choices: [string, string][];
  change: (v: string) => void;
}) {
  return (
    <label className="pa-choice">
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        {choices.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}
function Dimension({
  value,
  choices,
}: {
  value: string;
  choices: [string, string][];
}) {
  const { update } = React.useContext(Context);
  return (
    <Choice
      label="Group by"
      value={value}
      choices={choices}
      change={(dimension) => update({ dimension, search: "" })}
    />
  );
}
function Dates({ date, dates }: { date: string; dates: string[] }) {
  const { update } = React.useContext(Context);
  return (
    <Choice
      label="Listening date"
      value={date}
      choices={dates.map((v) => [v, formatDate(v)])}
      change={(date) => update({ date })}
    />
  );
}
function Switch({
  labels,
  index,
  onChange,
}: {
  labels: string[];
  index: number;
  onChange: (i: number) => void;
}) {
  return (
    <div className="pa-switch">
      {labels.map((v, i) => (
        <button key={v} aria-pressed={i === index} onClick={() => onChange(i)}>
          {v}
        </button>
      ))}
    </div>
  );
}
function PageBar({ info, filter }: { info: PageInfo; filter?: string }) {
  const { update } = React.useContext(Context);
  return (
    <div className="pa-tools">
      {filter && (
        <form
          key={info.search}
          onSubmit={(e) => {
            e.preventDefault();
            update({
              search: String(new FormData(e.currentTarget).get("search") || ""),
            });
          }}
        >
          <input
            type="search"
            aria-label={filter}
            name="search"
            maxLength={100}
            defaultValue={info.search}
            placeholder={filter}
          />
          <button>Find</button>
          {info.search && (
            <button type="button" onClick={() => update({ search: "" })}>
              Clear
            </button>
          )}
        </form>
      )}
      <span>{number(info.total)} results</span>
      {info.pages > 1 && (
        <div className="pa-pager">
          <button
            disabled={info.page === 1}
            onClick={() => update({ page: String(info.page - 1) })}
          >
            Previous
          </button>
          <b>
            {info.page} / {info.pages}
          </b>
          <button
            disabled={info.page === info.pages}
            onClick={() => update({ page: String(info.page + 1) })}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
function Empty({
  children = "No matching plays. Try a wider period or clear a filter.",
}: {
  children?: React.ReactNode;
}) {
  return (
    <p className="pa-empty" role="status">
      {children}
    </p>
  );
}
function Meter({ share, tone = 0 }: { share: number; tone?: number }) {
  return (
    <span className="pa-meter" aria-hidden="true">
      <i style={{ width: percent(share), background: color(tone) }} />
    </span>
  );
}

function Week({ slots, weeks }: Reports["week"]) {
  const max = Math.max(1, ...slots.map((s) => s.seconds));
  const [index, pick] = useState(() =>
    slots.reduce(
      (best, s, n) =>
        s.seconds > slots[best].seconds ||
        (s.seconds === slots[best].seconds && s.plays > slots[best].plays)
          ? n
          : best,
      0,
    ),
  );
  const i = Math.max(0, index),
    chosen = slots[i],
    day = Math.floor(i / 24);
  const label = (n: number) => weekday[Math.floor(n / 24)] + " " + hour(n % 24);
  const step = 360 / 168;
  return (
    <div className="pa-wheel pa-ink">
      <svg
        viewBox="-250 -250 500 500"
        aria-label="Weekly listening wheel"
        role="img"
      >
        {[138, 178, 218].map((r) => (
          <circle
            key={r}
            r={r}
            fill="none"
            stroke="#fff3"
            strokeDasharray="1 4"
          />
        ))}
        {slots.map((s, n) => {
          const angle = n * step,
            c = color(Math.floor(n / 24)),
            share = s.seconds / max;
          return (
            <g key={n} onClick={() => pick(n)}>
              <title>
                {label(n)} · {duration(s)} · {s.weeks} weeks
              </title>
              <path
                d={arc(angle + 0.1, angle + step - 0.1, 119, 132)}
                fill={c}
                opacity={s.weeks ? 0.2 + (0.8 * s.weeks) / (weeks || 1) : 0.05}
              />
              <path
                d={arc(angle + 0.1, angle + step - 0.1, 138, 139 + share * 79)}
                fill={c}
                opacity={share ? 1 : 0.3}
              />
              <path
                d={arc(angle, angle + step, 114, 221)}
                fill={i === n ? "#fff3" : "transparent"}
                stroke={i === n ? "#fff" : "none"}
              />
            </g>
          );
        })}
        {weekday.map((name, n) => {
          const [x, y] = point((n * 24 + 12) * step, 232);
          return (
            <text key={name} x={x} y={y + 4} fill={color(n)}>
              {name}
            </text>
          );
        })}
        <text y={-30}>{label(i)}</text>
        <text className="pa-big" y={8}>
          {duration(chosen)}
        </text>
        <text y={36}>{plays(chosen.plays)}</text>
      </svg>
      <div className="pa-readout">
        <div className="eyebrow">Explore an hour</div>
        <div className="pa-tools">
          <Choice
            label="Day"
            choices={weekday.map((v, k) => [String(k), v])}
            value={String(day)}
            change={(v) => pick(Number(v) * 24 + (i % 24))}
          />
          <Choice
            label="Hour"
            value={String(i % 24)}
            choices={slots.slice(0, 24).map((_, k) => [String(k), hour(k)])}
            change={(v) => pick(day * 24 + Number(v))}
          />
        </div>
        <h3>
          {chosen.weeks} of {weeks} active weeks
        </h3>
        <Meter share={chosen.weeks / (weeks || 1)} tone={day} />
        <p>
          {chosen.weeks
            ? time(chosen.seconds / chosen.weeks) +
              " per week with a play at this hour."
            : "No visits to this hour yet."}
        </p>
        <Proof id={chosen.evidence}>
          {plays(chosen.plays)} · {duration(chosen)}
        </Proof>
        <div className="pa-mini">
          {slots.slice(24 * day, 24 * day + 24).map((s, k) => (
            <button
              key={k}
              aria-label={label(day * 24 + k)}
              aria-pressed={k === i % 24}
              onClick={() => pick(day * 24 + k)}
            >
              <i
                style={{
                  height: percent(s.seconds / max),
                  background: color(day),
                }}
              />
            </button>
          ))}
        </div>
        <div className="pa-between">
          <span>00</span>
          <span>06</span>
          <span>12</span>
          <span>18</span>
          <span>24</span>
        </div>
      </div>
    </div>
  );
}

function Owl({ months }: Reports["owl"]) {
  const { inspect } = React.useContext(Context);
  const [index, pick] = useState(0);
  const w = months.length * 74,
    x = (i: number) => i * 74 + 52,
    y = (m: number) => 246 - m / 6;
  if (!months.length)
    return <Empty>No measured sessions opened in this selection.</Empty>;
  const points = months.flatMap((m, i) =>
    m.splits[index] ? [{ ...m.splits[index], i, label: m.label }] : [],
  );
  return (
    <>
      <Switch
        labels={["All days", "Weekdays", "Weekends"]}
        index={index}
        onChange={pick}
      />
      {!points.length ? (
        <Empty />
      ) : (
        <>
          <div className="pa-ink pa-scroll">
            <svg
              width={w + 55}
              height="302"
              viewBox={"0 0 " + (w + 55) + " 302"}
              className="pa-ribbon"
              role="img"
              aria-label="Median start time with 25th to 75th percentiles"
            >
              {[0, 6, 12, 18, 24].map((h) => (
                <g key={h}>
                  <path stroke="#fff3" d={"M40 " + y(h * 60) + "h" + w} />
                  <text x={16} y={y(h * 60) + 6}>
                    {two(h)}
                  </text>
                </g>
              ))}
              <polygon
                points={[
                  ...points.map((p) => x(p.i) + "," + y(p.q[2])),
                  ...points
                    .slice()
                    .reverse()
                    .map((p) => x(p.i) + "," + y(p.q[0])),
                ].join(" ")}
                fill={color(2)}
                opacity=".4"
              />
              <polyline
                fill="none"
                stroke={color(1)}
                strokeWidth={3}
                points={points.map((p) => x(p.i) + "," + y(p.q[1])).join(" ")}
              />
              {points.map(({ label, q, i, evidence }) => (
                <g
                  key={label}
                  onClick={() => evidence && inspect(evidence)}
                  style={{ cursor: "pointer" }}
                >
                  <path
                    stroke={color(2)}
                    strokeWidth={3}
                    d={"M" + x(i) + " " + y(q[2]) + "V" + y(q[0])}
                  />
                  <circle cx={x(i)} cy={y(q[1])} r={5} fill={color(1)} />
                  <text x={x(i)} y={Math.max(14, y(q[1]) - 12)}>
                    {stamp(q[1])}
                  </text>
                  <text x={x(i)} y={274}>
                    {label}
                  </text>
                </g>
              ))}
            </svg>
          </div>
          <div className="pa-grid">
            {points.map((p) => (
              <div className="pa-card" key={p.label}>
                <b>
                  {monthName(p.label)} · {stamp(p.q[1])}
                </b>
                <small>
                  Middle half {stamp(p.q[0])} – {stamp(p.q[2])}
                </small>
                <Proof id={p.evidence}>{p.plays} active days</Proof>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function Midnight(data: Reports["midnight"]) {
  const { update } = React.useContext(Context);
  const times = ["Midnight", hour(data.cut)];
  const [mode, pick] = useState(0);
  return (
    <>
      <Choice
        label="New day starts at"
        value={String(data.cut)}
        choices={Array.from({ length: 7 }, (_, i) => [String(i), hour(i)])}
        change={(cut) => update({ cut })}
      />
      <Switch
        labels={["Longest day", "Most plays"]}
        index={mode}
        onChange={pick}
      />
      <div className="pa-grid">
        {(mode ? data.busiest : data.peaks).map((peak, i) => {
          const stats = i ? peak?.b : peak?.a;
          return (
            <div key={i} className="pa-card">
              <small>
                {mode ? "Most plays" : "Longest day"} · {times[i]}
              </small>
              <h3>{peak ? formatDate(peak.label) : "—"}</h3>
              {stats && (
                <Proof id={stats.evidence}>
                  {duration(stats)} · {plays(stats.plays)}
                </Proof>
              )}
            </div>
          );
        })}
      </div>
      <PageBar info={data} filter="Find a date" />
      {!data.total && <Empty>No dates changed at this boundary.</Empty>}
      {data.items.map((d) => (
        <div className="pa-row" key={d.label}>
          <strong>{formatDate(d.label)}</strong>
          <div className="pa-tools">
            <Proof id={d.a.evidence}>
              {duration(d.a)} · {plays(d.a.plays)}
            </Proof>{" "}
            →{" "}
            <Proof id={d.b.evidence}>
              {duration(d.b)} · {plays(d.b.plays)}
            </Proof>
          </div>
          <span>
            {d.added} in · {d.removed} out
          </span>
        </div>
      ))}
    </>
  );
}

function Flow({ source, sources, total, links }: Reports["flow"]) {
  const { update } = React.useContext(Context);
  const [mode, pick] = useState(0),
    [choice, choose] = useState(0);
  const score = (r: Link) => (mode ? r.lift : r.count);
  const sorted = links
    .slice()
    .sort((a, b) => score(b) - score(a) || b.count - a.count)
    .slice(0, 12);
  const selected = sorted[choice] ?? sorted[0];
  if (!total)
    return (
      <Empty>
        Try a period with more consecutive, tagged tracks. Both neighbors must
        match the filters.
      </Empty>
    );
  const headings = (side: "from" | "to") =>
    Array.from(new Set(sorted.map((l) => l[side])));
  const left = headings("from"),
    right = headings("to");
  const height = Math.max(280, Math.max(left.length, right.length) * 44);
  const scale =
    (height - 14 * Math.max(left.length, right.length)) /
    sum(sorted.map(score));
  const ribbons = sorted.map((l) => ({
    l,
    y: [0, 0],
    height: score(l) * scale,
  }));
  function nodes(labels: string[], side: "from" | "to", index: number) {
    const padding = (height - scale * sum(sorted.map(score))) / labels.length;
    let cursor = padding / 2;
    return labels.map((name, i) => {
      const start = cursor;
      for (const r of ribbons)
        if (r.l[side] === name) {
          r.y[index] = cursor;
          cursor += r.height;
        }
      const h = cursor - start;
      cursor += padding;
      return (
        <g key={i}>
          <title>{name}</title>
          <rect
            x={index ? 466 : 126}
            y={start}
            width={8}
            height={h}
            fill={color(i)}
          />
          <text
            x={index ? 482 : 118}
            y={start + h / 2 + 4}
            style={{ textAnchor: index ? "start" : "end" }}
          >
            {name.length > 11 ? name.slice(0, 10) + "…" : name}
          </text>
        </g>
      );
    });
  }
  const a = nodes(left, "from", 0),
    b = nodes(right, "to", 1);
  return (
    <>
      <div className="pa-tools">
        <Choice
          label="Starting genre"
          value={source}
          choices={[
            ["", "All genres"],
            ...sources.map((s): [string, string] => [s, s]),
          ]}
          change={(source) => {
            choose(0);
            update({ source });
          }}
        />
        <Switch
          labels={["Count", "Times expected"]}
          index={mode}
          onChange={(v) => {
            pick(v);
            choose(0);
          }}
        />
      </div>
      <div className="pa-ink pa-scroll">
        <svg
          className="pa-flow"
          role="img"
          aria-label="Genre transitions"
          viewBox={"0 0 600 " + height}
        >
          {a}
          {b}
          {ribbons.map(({ l, y: [a, b], height: h }, i) => (
            <path
              key={i}
              d={`M134 ${a} C295 ${a} 305 ${b} 466 ${b} v${h} C305 ${b + h} 295 ${a + h} 134 ${a + h} Z`}
              fill={color(left.indexOf(l.from))}
              opacity={l === selected ? 0.9 : 0.34}
              onClick={() => choose(i)}
            >
              <title>
                {l.from} → {l.to} · {number(l.count)}
              </title>
            </path>
          ))}
        </svg>
      </div>
      <div className="pa-tools">
        <Proof id={selected.evidence}>
          {selected.from} → {selected.to} · {selected.count} transitions ·{" "}
          {selected.lift.toFixed(2)}×
        </Proof>
      </div>
      <p>
        Top {sorted.length} paths by {mode ? "times expected" : "count"} ·{" "}
        {number(total)} transitions overall. Expected counts use each
        destination’s share of all next songs. Rare paths can have high ratios.
        Evidence includes both neighbors once.
      </p>
      {sorted.map((l, i) => (
        <div className="pa-row" key={i}>
          <button onClick={() => choose(i)} aria-pressed={l === selected}>
            {l.from} → {l.to}
          </button>
          <span>
            {l.lift.toFixed(2)}× · {l.expected.toFixed(1)} expected
          </span>
          <Proof id={l.evidence}>{number(l.count)} transitions</Proof>
        </div>
      ))}
    </>
  );
}

function Discovery({ hours, excluded }: Reports["discovery"]) {
  const total = (i: number) => hours[i].fresh.plays + hours[i].known.plays;
  const ratio = (i: number) => hours[i].fresh.plays / (total(i) || 1);
  const [display, toggle] = useState(0);
  const max = Math.max(...hours.map((_, i) => ratio(i)));
  const [index, pick] = useState(() =>
    hours.reduce(
      (best, _, i) =>
        ratio(i) > ratio(best) || (!total(best) && total(i)) ? i : best,
      0,
    ),
  );
  const { fresh, known } = hours[index];
  return (
    <>
      <Switch
        labels={["First plays", "First and returning"]}
        index={display}
        onChange={toggle}
      />
      <div className="pa-ink">
        <div className="pa-between">
          <span>First plays · {percent(display ? 1 : max)} scale</span>
          <strong>
            {hour(index)} · {total(index) ? percent(ratio(index)) : "—"}
          </strong>
        </div>
        <div className="pa-discovery">
          {hours.map((_, i) => (
            <button
              key={i}
              aria-label={hour(i) + " · " + percent(ratio(i)) + " new"}
              aria-pressed={i === index}
              onClick={() => pick(i)}
            >
              <i
                style={{
                  height: percent(display ? ratio(i) : ratio(i) / (max || 1)),
                  background: color(1),
                }}
              />
              {display === 1 && (
                <i
                  style={{
                    height: percent(total(i) ? 1 - ratio(i) : 0),
                    background: color(2),
                  }}
                />
              )}
              <span>{two(i)}</span>
            </button>
          ))}
        </div>
        <div className="pa-between">
          <span>{display ? "Purple · return visits" : "Hour of day"}</span>
          <span>
            {plays(total(index))} at {hour(index)}
          </span>
        </div>
      </div>
      <div className="pa-tools">
        <Choice
          label="Hour"
          value={String(index)}
          choices={hours.map((_, i) => [String(i), hour(i)])}
          change={(v) => pick(Number(v))}
        />
        <Proof id={fresh.evidence}>New artists · {plays(fresh.plays)}</Proof>
        <Proof id={known.evidence}>Return visits · {plays(known.plays)}</Proof>
      </div>
      <small>
        {number(excluded)} plays with unknown artists excluded. Hours with few
        plays can swing sharply.
      </small>
    </>
  );
}

function Shifts(data: Reports["shifts"]) {
  return (
    <>
      <p>
        Weeks with sustained changes come first. Each needs four plays and a
        baseline of 16 plays in at least four of the preceding eight weeks.
        Missing or sparse weeks end a run.
      </p>
      <PageBar info={data} filter="Find a Monday" />
      {!data.total && (
        <Empty>
          No qualifying shifts. Try a full year with more listening history.
        </Empty>
      )}
      {data.items.map((s, i) => (
        <details key={s.label} className="pa-detail" open={i === 0}>
          <summary>
            Week of {formatDate(s.label)} · {percent(s.distance)} shifted ·{" "}
            {s.run} {s.run === 1 ? "week" : "weeks"}
            {s.continuing ? " so far" : ""}
            <Meter share={s.distance} tone={s.run > 1 ? 1 : 2} />
          </summary>
          <div className="pa-tools">
            <Proof id={s.a.evidence}>Baseline · {plays(s.a.plays)}</Proof>
            <Proof id={s.b.evidence}>Change · {plays(s.b.plays)}</Proof>
            {s.sustained && <Proof id={s.sustained}>Following weeks</Proof>}
          </div>
          <div className="pa-grid">
            {[s.up, s.down].map((list, i) => (
              <div className="pa-card" key={i}>
                <b>{i ? "Fading" : "Rising"} artists</b>
                {list.map((r) => (
                  <Proof key={r.artist} id={r.evidence}>
                    {r.artist} · {percent(r.before)} → {percent(r.after)}
                  </Proof>
                ))}
              </div>
            ))}
          </div>
        </details>
      ))}
    </>
  );
}

function Affinity(data: Reports["affinity"]) {
  const { update } = React.useContext(Context);
  const max = Math.max(1, ...data.items.map((x) => x.curve.at(-1)!));
  return (
    <>
      <Switch
        labels={[
          "Complete · " + data.complete,
          "In progress · " + data.pending,
        ]}
        index={Number(data.partial)}
        onChange={(i) => update({ pending: String(i) })}
      />
      <PageBar info={data} filter="Find an album or artist" />
      {!data.total && (
        <Empty>
          Try another period or switch between completed and open windows.
        </Empty>
      )}
      <div className="pa-grid">
        {data.items.map((x, i) => (
          <div className="pa-card" key={i}>
            <small>
              {formatDate(x.start)} · {x.kind}
            </small>
            <strong>{x.label}</strong>
            <svg
              role="img"
              aria-label={"Cumulative plays over " + x.age + " days"}
              viewBox="0 0 270 86"
              className="pa-spark"
            >
              {[7, 30, 60, 90].map((n) => (
                <path
                  key={n}
                  d={"M" + n * 3 + " 0V86"}
                  stroke="#61526c"
                  strokeDasharray="3 4"
                />
              ))}
              <polyline
                strokeWidth="2.5"
                stroke={color(i)}
                fill="none"
                points={
                  "0,84 " +
                  x.curve
                    .map((v, k) => (k + 1) * 3 + "," + (84 - (80 * v) / max))
                    .join(" ")
                }
              />
            </svg>
            <small>
              First week · {x.early} plays &nbsp; From day 31 · {x.late}
            </small>
            <Proof id={x.evidence}>
              {plays(x.curve.at(-1)!)} in {x.age} days
            </Proof>
          </div>
        ))}
      </div>
      <small>
        Equal scale within this page. Instant favorites have at least three
        first-week plays accounting for half or more of their total. Slow
        burners get at least three plays after day 30 and more than twice their
        first month’s count.
      </small>
    </>
  );
}

function Unusual({ dates, date, comparisons, covered }: Reports["unusual"]) {
  const [show, pick] = useState(0);
  const outliers = comparisons.filter((x) => x.exceptional);
  const list = show ? comparisons : outliers;
  return (
    <>
      {date && <Dates dates={dates} date={date} />}
      {!covered ? (
        <Empty>
          Choose a listening date with twelve earlier weeks of recorded history.
        </Empty>
      ) : (
        <>
          <Switch
            labels={[
              "Surprises · " + outliers.length,
              "All comparisons · " + comparisons.length,
            ]}
            index={show}
            onChange={pick}
          />
          <small>
            Flag differences of at least five minutes and two standard
            deviations from the average, using at least four observations. Hours
            and genres include zero days. Session averages use only active days.
          </small>
          {!list.length && (
            <Empty>No unusually large differences on this date.</Empty>
          )}
          {list.map((r) => {
            const max = Math.max(1, r.avg, r.today);
            return (
              <div key={r.label} className="pa-row">
                <strong>
                  {r.label} · {delta(r.today - r.avg)}
                </strong>
                <div>
                  <Proof id={r.evidence}>This date · {time(r.today)}</Proof>
                  <Meter share={r.today / max} />
                </div>
                <div>
                  <Proof id={r.prior}>
                    Mean of {r.n} · {time(r.avg)}
                  </Proof>
                  <Meter share={r.avg / max} tone={2} />
                </div>
              </div>
            );
          })}
        </>
      )}
    </>
  );
}

function Growth({ all, sides, parts, length }: Reports["growth"]) {
  if (!sides.length) return <Empty>Choose at least two days to compare.</Empty>;
  const [a, b] = sides,
    max = Math.max(1, ...parts.map(Math.abs));
  return (
    <>
      <p>
        {all
          ? "Two equal halves of recorded history, dropping the earliest date when needed."
          : "This selection and the equally long period immediately before it."}{" "}
        {length} days per side. Full measured sessions count on their opening
        date.
      </p>
      <div className="pa-grid">
        {sides.map((x) => (
          <div key={x.start} className="pa-card">
            <strong>
              {formatDate(x.start)} – {formatDate(x.end)}
            </strong>
            <h3>{time(x.seconds)}</h3>
            <small>
              {x.active} active days · {mean(x.n, x.active)} sessions a day ·{" "}
              {x.n ? time(x.seconds / x.n) : "—"} per session
            </small>
            {x.partial && <small>Period starts before recorded history.</small>}
            <Proof id={x.evidence}>{number(x.n)} sessions</Proof>
          </div>
        ))}
      </div>
      <div className="pa-ink">
        <div className="pa-between">
          <b>
            {a.partial || b.partial
              ? "Recorded change · partial coverage"
              : "Total change"}
          </b>
          <h3>{delta(b.seconds - a.seconds)}</h3>
        </div>
        {parts.map((n, i) => (
          <div key={i} className="pa-effect">
            <div className="pa-between">
              <span>
                {["Active days", "Sessions per day", "Minutes per session"][i]}
              </span>
              <strong>{delta(n)}</strong>
            </div>
            <div>
              <i
                style={{
                  background: color(n >= 0 ? 1 : 0),
                  width: percent(Math.abs(n) / max / 2),
                  left: percent(0.5 + Math.min(n, 0) / max / 2),
                }}
              />
            </div>
          </div>
        ))}
      </div>
      <small>
        The order above determines how shared effects are attributed. If one
        period has no measured sessions, all change goes to active days. Missing
        history can look like silence.
      </small>
    </>
  );
}

function Parallel({
  dates,
  day,
  lines,
  listener,
  union,
  evidence,
}: Reports["parallel"]) {
  const { inspect } = React.useContext(Context);
  const [selected, pick] = useState(0);
  if (!day) return <Empty>No timed intervals in this selection.</Empty>;
  const bars = lines.flatMap((line) => line.bars);
  const from = Math.min(...bars.map((x) => x.start)),
    to = Math.max(...bars.map((x) => x.end));
  const bar = bars[selected] || bars[0];
  const active = lines.find((line) => line.bars.includes(bar))!;
  return (
    <>
      <div className="pa-grid">
        <div className="pa-card">
          <small>Summed listener time</small>
          <h3>{time(listener)}</h3>
        </div>
        <div className="pa-card">
          <small>At least one playing</small>
          <h3>{time(union)}</h3>
        </div>
      </div>
      <div className="pa-tools">
        <Proof id={evidence}>
          All timed plays · {time(listener - union)} extra listener time
        </Proof>
      </div>
      <Dates date={day.label} dates={dates} />
      <div className="pa-ink">
        <div className="pa-between">
          <span>{clock.format(from)}</span>
          <span>{clock.format(to)}</span>
        </div>
        {lines.map((l, i) => (
          <div className="pa-line" key={l.profile}>
            <Proof id={l.evidence}>
              {l.profile} · {time(l.seconds)}
            </Proof>
            <div>
              {l.bars.map((b) => (
                <button
                  key={b.start}
                  style={{
                    left: percent((b.start - from) / (to - from)),
                    width: percent((b.end - b.start) / (to - from)),
                    background: color(i),
                  }}
                  aria-label={l.profile + " " + clock.format(b.start)}
                  aria-pressed={bar === b}
                  onClick={() => pick(bars.indexOf(b))}
                />
              ))}
            </div>
          </div>
        ))}
        <div className="pa-tools">
          <Choice
            label="Interval"
            value={String(bars.indexOf(bar))}
            choices={bars.map((b, i) => [
              String(i),
              clock.format(b.start) + " – " + clock.format(b.end),
            ])}
            change={(v) => pick(Number(v))}
          />
          <button
            className="pa-proof"
            onClick={() => bar.evidence && inspect(bar.evidence)}
          >
            {active.profile} · {time((bar.end - bar.start) / 1000)} ↗
          </button>
        </div>
        <p>
          {time(day.listener)} summed · {time(day.union)} on the timeline
        </p>
      </div>
      <small>
        Starts on this date, including tails past midnight. Totals above merge
        across dates too. Extra listener time counts each additional profile
        while music overlaps.
      </small>
    </>
  );
}

const milestone = (minutes: number) => (minutes ? minutes + "+ min" : "Starts");
const sessions = (n: number) =>
  number(n) + (n === 1 ? " session" : " sessions");

function Lasting(data: Reports["lasting"]) {
  const { overall, longest } = data;
  if (!longest)
    return <Empty>No measured sessions opened in this selection.</Empty>;
  const total = overall[0].n;
  const hourCount = overall.find((s) => s.minutes === 60)!.n;
  const x = (minutes: number) => 6 + (258 * minutes) / overall.at(-1)!.minutes;
  // Avoid rounding a 59m 59s session up to the one-hour milestone.
  const minutes = Math.floor(longest.seconds / 60);
  const seconds = Math.floor(longest.seconds % 60);
  return (
    <>
      <section
        className="pa-ink pa-sessions"
        aria-label="All sessions in this selection"
      >
        <div>
          <div className="eyebrow">60+ minutes</div>
          <h3>
            {number(hourCount)} of {sessions(total)}
          </h3>
          <small>
            {percent(hourCount / total)} reached an hour of listening.
          </small>
          <div className="eyebrow">Longest session</div>
          <h3>
            {minutes > 0 && time(minutes * 60)}
            {(seconds > 0 || !minutes) && " " + seconds + "s"}
          </h3>
          <small>
            <time dateTime={longest.start}>
              {formatDate(longest.start, true)}
            </time>
            {" · "}
            {longest.profile}
          </small>
          <Proof id={longest.evidence}>See {plays(longest.plays)}</Proof>
        </div>
        <div className="pa-milestones">
          {overall.map(({ minutes, evidence, n }) => (
            <Proof
              key={minutes}
              id={evidence}
              title={
                milestone(minutes) +
                " · " +
                sessions(n) +
                " · " +
                percent(n / total)
              }
            >
              <span>{milestone(minutes)}</span>
              <Meter share={n / total} tone={minutes === 60 ? 0 : 1} />
              <b>
                {number(n)} · {percent(n / total)}
              </b>
            </Proof>
          ))}
        </div>
      </section>
      <small>
        Listening time excludes gaps and counts overlaps once within each
        session.
        {data.tied > 0 &&
          " The totals include " +
            sessions(data.tied) +
            " with simultaneous starts. Only sessions with a unique opener appear below."}
      </small>
      <Dimension
        value={data.dimension}
        choices={[
          ["artist", "Opening artist"],
          ["album", "Opening album"],
          ["genre", "Opening genre"],
        ]}
      />
      <PageBar info={data} filter="Find a session opener" />
      {!data.total && (
        <Empty>
          {data.search
            ? "No openers match this search."
            : "No sessions with a unique opener in this selection."}
        </Empty>
      )}
      <div className="pa-grid">
        {data.items.map(({ label, curve }, i) => {
          const denominator = curve[0].n;
          return (
            <div key={i} className="pa-card">
              <strong>{label}</strong>
              <svg
                role="img"
                aria-label={
                  "Share still listening at " +
                  curve
                    .slice(1)
                    .map((s) => s.minutes)
                    .join(", ") +
                  " minutes"
                }
                className="pa-spark"
                viewBox="0 0 270 94"
              >
                {[0.25, 0.5, 0.75, 1].map((n) => (
                  <path
                    key={n}
                    d={"M0 " + (89 - 84 * n) + "h270"}
                    stroke="#fff3"
                    strokeDasharray="2 4"
                  />
                ))}
                <polyline
                  strokeWidth="2.5"
                  stroke={color(i)}
                  fill="none"
                  points={curve
                    .map(
                      (v) =>
                        x(v.minutes) + "," + (89 - (84 * v.n) / denominator),
                    )
                    .join(" ")}
                />
                {curve.map((v) => (
                  <circle
                    key={v.minutes}
                    cx={x(v.minutes)}
                    cy={89 - (84 * v.n) / denominator}
                    r={4}
                    fill={color(i)}
                  />
                ))}
              </svg>
              {curve.map((s) => (
                <div className="pa-between" key={s.minutes}>
                  <span>{milestone(s.minutes)}</span>
                  <Proof
                    id={s.evidence}
                    title={
                      label +
                      " · " +
                      milestone(s.minutes) +
                      " · " +
                      sessions(s.n) +
                      " · " +
                      percent(s.n / denominator)
                    }
                  >
                    {sessions(s.n)} · {percent(s.n / denominator)}
                  </Proof>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <small>
        Small samples can easily reach 100%. The curves show associations only.
      </small>
    </>
  );
}

const bins = [
  "Under 5 min",
  "5 min – 1h",
  "1h – 1 day",
  "1 – 7 days",
  "7 – 30 days",
  "30 – 365 days",
  "1 – 5 years",
  "5+ years",
];
function Gaps(data: Reports["gaps"]) {
  const { inspect } = React.useContext(Context);
  return (
    <>
      <Dimension
        value={data.dimension}
        choices={[
          ["track", "Track"],
          ["artist", "Artist"],
          ["profile", "Profile"],
        ]}
      />
      <p>
        Bars show the share of repeat plays in each gap range. Open a bar to see
        both ends of those gaps. Shared plays appear once.
      </p>
      <PageBar info={data} filter="Find a group" />
      {!data.total && <Empty>No matching repeats.</Empty>}
      {[data.overall, ...data.items].map((r, i) => {
        const max = Math.max(1, ...r.bins.map((x) => x.n));
        return (
          <details key={i} open={!i} className="pa-detail">
            <summary>
              {r.label} · {number(r.n)} repeats{" "}
              {r.median !== null &&
                " · median " +
                  (r.median >= 86400
                    ? Number((r.median / 86400).toFixed(1)) + " days"
                    : time(r.median))}
              <span className="pa-rug">
                {r.bins.map((b, k) => (
                  <i
                    key={k}
                    style={{ height: percent(b.n / max), background: color(k) }}
                  />
                ))}
              </span>
            </summary>
            {r.bins.map((b, k) => (
              <button
                key={k}
                disabled={!b.n}
                className="pa-row"
                onClick={() => b.evidence && inspect(b.evidence)}
              >
                <span>{bins[k]}</span>
                <Meter share={b.n / (r.n || 1)} tone={k} />
                <span>
                  {number(b.n)} · {percent(b.n / (r.n || 1))} {b.n ? "↗" : ""}
                </span>
              </button>
            ))}
          </details>
        );
      })}
    </>
  );
}

function Rotation(data: Reports["rotation"]) {
  const { update } = React.useContext(Context);
  const [drag, set] = useState<number>();
  const max = Math.max(1, ...data.months.map((m) => m.count)),
    current = data.months.find((m) => m.label === data.selected);
  function apply(n: number) {
    set(undefined);
    if (n !== data.threshold) update({ threshold: String(n) });
  }
  return (
    <>
      <div className="pa-tools">
        <label className="pa-choice">
          Listening share · {drag ?? data.threshold}%
          <input
            type="range"
            min="1"
            max="100"
            step="1"
            value={drag ?? data.threshold}
            onChange={(e) => set(+e.target.value)}
            onPointerUp={(e) => apply(+e.currentTarget.value)}
            onKeyUp={(e) => apply(+e.currentTarget.value)}
            onBlur={(e) => apply(+e.currentTarget.value)}
          />
        </label>
        {[50, 80].map((n) => (
          <button key={n} onClick={() => apply(n)}>
            {n}%
          </button>
        ))}
      </div>
      {current ? (
        <>
          <div className="pa-ink pa-scroll">
            <div className="pa-columns">
              {data.months.map((m) => (
                <button
                  key={m.label}
                  aria-pressed={m === current}
                  onClick={() => update({ date: m.label })}
                >
                  <b>{number(m.count)}</b>
                  <span
                    style={{
                      height: percent((0.78 * m.count) / max),
                      background: color(m === current ? 1 : 2),
                    }}
                  />
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <div className="pa-tools">
            <Choice
              label="Focus month"
              choices={data.months.map((m) => [m.label, monthName(m.label)])}
              value={current.label}
              change={(date) => update({ date })}
            />
            <Proof id={current.evidence}>
              {current.count} of {current.artists} artists ·{" "}
              {percent(current.cumulative / current.total)} of{" "}
              {time(current.total)}
            </Proof>
          </div>
          <div className="pa-roster">
            {data.artists.map((a, i) => (
              <div key={a.name} className="pa-row">
                <b>
                  {i + 1} · {a.name}
                </b>
                <Meter share={a.seconds / data.artists[0].seconds} tone={i} />
                <Proof id={a.evidence}>
                  {time(a.seconds)} · {percent(a.seconds / current.total)}
                </Proof>
              </div>
            ))}
          </div>
          <small>
            Includes the artist who crosses the target. Alphabetical order
            breaks equal times.
          </small>
        </>
      ) : (
        <Empty>No measured plays in this selection.</Empty>
      )}
    </>
  );
}

function Evening({ dimension, n, names, bands }: Reports["evening"]) {
  const { inspect } = React.useContext(Context);
  const [index, pick] = useState(0);
  const total = sum(bands[index].map((b) => b.seconds));
  const stages = ["Opening", "Early", "Middle", "Late", "Closing"];
  return (
    <>
      <Dimension
        value={dimension}
        choices={[
          ["genre", "Primary genre"],
          ["decade", "Release decade"],
          ["familiar", "Familiarity"],
        ]}
      />
      {!n ? (
        <Empty>Try a period with longer sessions.</Empty>
      ) : (
        <>
          <p>
            {number(n)} sessions, weighted by measured time.{" "}
            {dimension === "familiar"
              ? "A track is familiar if this profile played it before the session began."
              : ""}{" "}
            Choose a stage to inspect the tracks contributing to its mix.
          </p>
          <div className="pa-ink">
            <div className="pa-bands">
              {bands.map((band, i) => (
                <button
                  key={i}
                  aria-label={stages[i]}
                  aria-pressed={index === i}
                  onClick={() => pick(i)}
                >
                  <span>
                    {band.map((v, k) => (
                      <i
                        key={k}
                        style={{
                          height: percent(v.seconds / (total || 1)),
                          background: color(k),
                        }}
                        title={names[k]}
                      />
                    ))}
                  </span>
                  {stages[i]}
                </button>
              ))}
            </div>
          </div>
          <h3>
            {stages[index]} · {time(total)}
          </h3>
          {bands[index].map(
            (v, i) =>
              v.seconds > 0 && (
                <button
                  className="pa-row"
                  key={i}
                  onClick={() => v.evidence && inspect(v.evidence)}
                >
                  <strong>{names[i]}</strong>
                  <Meter tone={i} share={v.seconds / total} />
                  <span>
                    {time(v.seconds)} · {percent(v.seconds / total)} ↗
                  </span>
                </button>
              ),
          )}
          <small>
            Plays that straddle stages contribute time to each. Evidence lists
            each whole play. Overlaps count once per session.
          </small>
        </>
      )}
    </>
  );
}

function Eras({ years, columns, entries, excluded }: Reports["eras"]) {
  const { update, inspect } = React.useContext(Context);
  const [mode, pick] = useState(0);
  const max = Math.max(
    1,
    ...entries.flatMap((r) => r.cells.map((c) => (mode ? c.plays : c.seconds))),
  );
  return (
    <>
      <div className="pa-tools">
        <Switch
          labels={["Decade", "Release year"]}
          index={Number(years)}
          onChange={(i) => update({ dimension: i ? "year" : "decade" })}
        />
        <Switch labels={["Time", "Plays"]} index={mode} onChange={pick} />
      </div>
      {!entries.length ? (
        <Empty>No dated plays. Choose a wider period.</Empty>
      ) : (
        <div className="pa-scroll pa-matrix">
          <table>
            <thead>
              <tr>
                <th>
                  Released ↓<br />
                  Played →
                </th>
                {columns.map((year) => (
                  <th key={year}>{year}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.map((r) => (
                <tr key={r.label}>
                  <th scope="row">
                    <Proof id={r.total.evidence}>{r.label}</Proof>
                  </th>
                  {r.cells.map((c, i) => {
                    const strength = (mode ? c.plays : c.seconds) / max;
                    return (
                      <td key={i}>
                        <button
                          disabled={!c.evidence}
                          aria-label={
                            r.label +
                            " in " +
                            columns[i] +
                            " · " +
                            plays(c.plays)
                          }
                          onClick={() => c.evidence && inspect(c.evidence)}
                          style={{
                            background:
                              "rgba(116, 59, 93," + Math.sqrt(strength) + ")",
                            color: strength > 0.32 ? "white" : "var(--ink)",
                          }}
                        >
                          {c.plays
                            ? mode
                              ? number(c.plays)
                              : duration(c)
                            : "—"}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <small>
        Deeper shades mark higher totals. {number(excluded)} plays with missing
        or inconsistent release years excluded.
      </small>
    </>
  );
}

function Body({ data: d }: { data: Report }) {
  switch (d.panel) {
    case "week":
      return <Week {...d} />;
    case "owl":
      return <Owl {...d} />;
    case "midnight":
      return <Midnight {...d} />;
    case "flow":
      return <Flow {...d} />;
    case "discovery":
      return <Discovery {...d} />;
    case "shifts":
      return <Shifts {...d} />;
    case "affinity":
      return <Affinity {...d} />;
    case "unusual":
      return <Unusual {...d} />;
    case "growth":
      return <Growth {...d} />;
    case "parallel":
      return <Parallel {...d} />;
    case "lasting":
      return <Lasting {...d} />;
    case "gaps":
      return <Gaps {...d} />;
    case "rotation":
      return <Rotation {...d} />;
    case "evening":
      return <Evening {...d} />;
    case "eras":
      return <Eras {...d} />;
  }
}
export default function Patterns({
  data,
  options,
  setOptions,
  inspect,
}: Props) {
  const { panel } = data,
    idx = ids.indexOf(panel);
  const ref = React.useRef<HTMLDivElement>(null);
  const choose = (panel: string) => {
    setOptions({
      ...Object.fromEntries(Object.keys(options).map((k) => [k, ""])),
      panel,
    });
    if ((ref.current?.getBoundingClientRect().top ?? 0) < 0)
      ref.current?.scrollIntoView({ block: "start" });
  };
  return (
    <div className="patterns" ref={ref} data-panel={panel}>
      <aside aria-label="Deep dives">
        {categories.map((c, i) => (
          <div key={c}>
            <div className="eyebrow">{c}</div>
            {ids.slice(i * 5, i * 5 + 5).map((id, j) => (
              <button
                key={id}
                onClick={() => choose(id)}
                aria-pressed={id === panel}
              >
                <span>{two(1 + i * 5 + j)}</span>
                {topics[id][0]}
              </button>
            ))}
          </div>
        ))}
      </aside>
      <div className="pa-area">
        <div className="pa-mobile">
          <Choice
            label="Deep dive"
            value={panel}
            choices={ids.map((id, i) => [
              id,
              two(i + 1) + " · " + topics[id][0],
            ])}
            change={choose}
          />
        </div>
        <div className="pa-top">
          <div className="eyebrow">
            {categories[Math.floor(idx / 5)]} · {two(idx + 1)} / 15
          </div>
          <div className="pa-pager">
            <button
              aria-label="Previous deep dive"
              onClick={() => choose(ids[(idx + 14) % 15])}
            >
              ←
            </button>
            <button
              aria-label="Next deep dive"
              onClick={() => choose(ids[(idx + 1) % 15])}
            >
              →
            </button>
          </div>
        </div>
        <h2>{topics[panel][1]}</h2>
        <p>{topics[panel][2]}</p>
        <Context.Provider
          value={{
            update: (changes) => setOptions({ page: "", ...changes }),
            inspect,
          }}
        >
          <Body key={panel} data={data} />
        </Context.Provider>
        {["owl", "flow", "unusual", "growth", "lasting", "evening"].includes(
          panel,
        ) && (
          <small className="pa-note">
            Sessions are estimates per profile and room when known. A gap over
            one minute or an unknown duration starts a new session.{" "}
            {panel === "flow"
              ? "Both plays must match the selection. Simultaneous starts and missing genre tags are excluded."
              : "Session filters apply to the opener."}
          </small>
        )}
        {data.missing > 0 && (
          <small className="pa-note">
            {plays(data.missing)} without positive duration in this selection.
            Only known durations contribute to time.
          </small>
        )}
      </div>
    </div>
  );
}
