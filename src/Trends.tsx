import React, { useEffect, useState } from "react";
import {
  arc,
  genreColours,
  number,
  other,
  point,
  sectorStart,
  time,
} from "./radial";
import type { ListeningStats } from "./model";
import "./trends.css";

type Options = Record<string, string>;
type SetOptions = (updates: Options) => void;
type Inspect = (key: string) => void;
type Stats = ListeningStats & { evidence: string | null };
type Side = Stats & {
  key: string;
  profile: string;
  from: string;
  to: string;
  earliest: string | null;
  latest: string | null;
  start: string;
  covered: boolean;
  contributions?: number;
};
type Change = {
  panel: "change";
  dimension: string;
  difference: number | null;
  max: number;
  steps: {
    label: string;
    before: number;
    after: number;
    delta: number;
    values: Stats[];
  }[];
};
type Hour = Stats & { weekdays: number[]; starts: number };
type Wheels = {
  panel: "wheels";
  clocks: Hour[][];
  maximum: number;
  peak: number;
};
type Month = { month: string; partial: boolean; available: boolean };
type Place = { rank: number; plays: number; evidence: string };
type Leader = Place & {
  artist: string;
  tied: boolean;
  firstMonth: boolean;
  previous: (Place & { month: string }) | null;
};
type Race = {
  panel: "race";
  races: (Month & { top: Leader[]; cutTie: boolean; excluded: number })[][];
};
type Flow = Month & Stats & { bands: (Stats & { share: number | null })[] };
type Genres = {
  panel: "genres";
  currents: Flow[][];
  labels: (string | null)[];
  palette: string[];
  maximum: number;
};
type Mean = Stats & {
  label: string;
  dates: number;
  active: number;
  mean: number | null;
};
type Typical = { panel: "typical"; maximum: number; days: Mean[][] };
type Report = {
  sides: Side[];
  profiles: string[];
  warnings: string[];
  split: boolean;
  suggestion: Options | null;
  asOf: string;
} & (Change | Wheels | Race | Genres | Typical);
type Props = {
  data: Report;
  options: Options;
  setOptions: SetOptions;
  inspect: Inspect;
};

const titles = {
  change: "What changed?",
  wheels: "Cart-wheel face-off",
  race: "Race for number one",
  genres: "Genre currents",
  typical: "Typical day",
};
const date = (v: string) =>
  new Date(v).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const month = (v: string) =>
  new Date(v + "-01").toLocaleDateString("en-GB", {
    timeZone: "UTC",
    month: "short",
    year: "numeric",
  });
const clock = (n: number) => String(n).padStart(2, "0") + ":00";
const plays = (n: number) => number(n) + (n === 1 ? " play" : " plays");
const duration = (s: Stats) =>
  s.plays && !s.known ? "Unmeasured" : time(s.seconds);
const delta = (seconds: number) =>
  (seconds < 0 ? "−" : seconds > 0 ? "+" : "") + time(Math.abs(seconds));
const profile = (s: Side) => (s.profile === "all" ? "All profiles" : s.profile);
const pct = (n: number, max: number) => (100 * n) / (max || 1) + "%";
const range = (s: Side) =>
  date(s.from) + (s.to !== s.from ? " – " + date(s.to) : "");
function compare(sides: Side[], seconds: number) {
  const [a, b] = sides;
  const sameListener = a.profile === b.profile;
  const sameDates = a.from === b.from && a.to === b.to;
  const yearApart = (start: string, end: string) =>
    start.slice(4) === end.slice(4) &&
    Number(end.slice(0, 4)) === Number(start.slice(0, 4)) + 1;
  const amount = seconds
    ? time(Math.abs(seconds)) + (seconds > 0 ? " more" : " less")
    : "the same amount of";
  const than = seconds ? " than " : " as ";
  if (sameListener) {
    if (sameDates) return "Both selections use the same profile and dates.";
    if (yearApart(a.from, b.from) && yearApart(a.to, b.to))
      return (
        "You spent " +
        amount +
        " time listening in " +
        b.from.slice(0, 4) +
        than +
        "over the same dates in " +
        a.from.slice(0, 4) +
        "."
      );
    return (
      "You spent " +
      amount +
      " time listening during " +
      range(b) +
      than +
      "during " +
      range(a) +
      "."
    );
  }
  const who = (s: Side) =>
    profile(s) + (sameDates ? "" : " (" + range(s) + ")");
  return (
    who(b) + " recorded " + amount + " listening time" + than + who(a) + "."
  );
}
function Proof({
  value,
  inspect,
  children,
  label,
}: {
  value: string | null;
  inspect: Inspect;
  children: React.ReactNode;
  label?: string;
}) {
  return (
    <button
      type="button"
      className="tr-proof"
      aria-label={label}
      disabled={!value}
      onClick={() => value && inspect(value)}
    >
      {children}
      {value && <span aria-hidden="true"> ↗</span>}
    </button>
  );
}

const reset = {
  aProfile: "",
  aFrom: "",
  aTo: "",
  bProfile: "",
  bFrom: "",
  bTo: "",
};
function Comparison({ data, setOptions, inspect }: Omit<Props, "options">) {
  const [a, b] = data.sides;
  const missing = data.sides.find((s) => !s.covered);
  return (
    <>
      {data.split && (
        <p>
          All time compares two equal spans of your saved history. We leave out
          the oldest day if the number of dates is odd.
        </p>
      )}
      <div className="tr-scopes">
        {data.sides.map((s) => (
          <div key={s.key}>
            <div className="tr-id">
              <b>{s.key}</b>
              <strong>{profile(s)}</strong>
              <Proof inspect={inspect} value={s.evidence}>
                {s.covered
                  ? s.contributions == null
                    ? duration(s) + " · " + plays(s.plays)
                    : (s.contributions && !s.seconds && !s.known
                        ? "Unmeasured"
                        : time(s.seconds)) +
                      " · " +
                      number(s.plays) +
                      (s.plays === 1 ? " start" : " starts") +
                      " · " +
                      plays(s.contributions) +
                      " contributing"
                  : "Unavailable"}
              </Proof>
            </div>
            <p>
              {s.from <= s.to
                ? date(s.from) + " – " + date(s.to)
                : "Outside the available dates"}
            </p>
            <small>
              {!s.covered ? (
                "No recorded history in this range"
              ) : (
                <>
                  {s.start > s.from &&
                    "Partial history from " + date(s.start) + " · "}
                  {s.latest
                    ? "Last matching play " + date(s.latest)
                    : s.contributions
                      ? "Music continued from an earlier play"
                      : "No matching plays"}
                </>
              )}
              {s.known < s.plays &&
                " · " + number(s.plays - s.known) + " missing durations"}
            </small>
          </div>
        ))}
      </div>
      {missing && (
        <div className="tr-answer" role="status">
          <p>
            {missing.earliest
              ? "History for " +
                profile(missing) +
                " begins on " +
                date(missing.earliest) +
                ". "
              : ""}
            Choose two periods with recorded history to compare listening time.
          </p>
          {data.suggestion && (
            <button
              className="tr-apply"
              onClick={() => setOptions(data.suggestion!)}
            >
              Compare two halves of saved history
            </button>
          )}
        </div>
      )}
      {data.warnings.map((w) => (
        <p role="status" key={w}>
          {w}
        </p>
      ))}
      <details className="tr-controls">
        <summary>Compare dates and profiles</summary>
        <form
          key={JSON.stringify([
            a.from,
            a.to,
            a.profile,
            b.from,
            b.to,
            b.profile,
          ])}
          onSubmit={(event) => {
            event.preventDefault();
            const fields = Object.fromEntries(
              new FormData(event.currentTarget),
            ) as Options;
            if (fields.aFrom > fields.aTo || fields.bFrom > fields.bTo) {
              const el = event.currentTarget.elements.namedItem(
                fields.aFrom > fields.aTo ? "aTo" : "bTo",
              ) as HTMLInputElement;
              el.setCustomValidity("Choose an end on or after the start.");
              el.reportValidity();
              return;
            }
            setOptions(fields);
          }}
          onInput={(event) =>
            event.currentTarget
              .querySelectorAll("input")
              .forEach((i) => i.setCustomValidity(""))
          }
        >
          <div className="tr-ranges">
            {data.sides.map((s) => {
              const prefix = s.key.toLowerCase();
              return (
                <fieldset key={prefix}>
                  <legend>Selection {s.key}</legend>
                  <label>
                    Profile
                    <select name={prefix + "Profile"} defaultValue={s.profile}>
                      <option value="all">All profiles</option>
                      {data.profiles.map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    From
                    <input
                      type="date"
                      name={prefix + "From"}
                      defaultValue={s.from}
                      max={data.asOf}
                      required
                    />
                  </label>
                  <label>
                    Through
                    <input
                      type="date"
                      name={prefix + "To"}
                      defaultValue={s.to}
                      max={data.asOf}
                      required
                    />
                  </label>
                </fieldset>
              );
            })}
          </div>
          <div className="tr-buttons">
            <button className="tr-apply">Apply comparison</button>
            <button
              type="button"
              onClick={(e) => {
                const fields = e.currentTarget.form!.elements;
                for (const suffix of ["From", "To"]) {
                  const dateField = (s: string) =>
                    fields.namedItem(s + suffix) as HTMLInputElement;
                  dateField("a").value = dateField("b").value;
                  dateField("a").setCustomValidity("");
                }
              }}
            >
              Copy B dates to A
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.form!.reset();
                setOptions(reset);
              }}
            >
              Reset comparison
            </button>
          </div>
          <p>
            B follows the selected dates. A uses the same dates last year, the
            previous month or an equally long earlier period. All time compares
            the two halves of saved history. Both use the same music, hour and
            weekday filters.
          </p>
        </form>
      </details>
    </>
  );
}

function Waterfall({
  data,
  sides,
  setOptions,
  inspect,
}: {
  data: Change;
  sides: Side[];
  setOptions: SetOptions;
  inspect: Inspect;
}) {
  if (data.difference === null)
    return (
      <p>
        {sides.some((s) => !s.covered)
          ? "No change can be calculated for these dates."
          : "One side has no measured durations. Choose another period to compare time."}
      </p>
    );
  const bar = (start: number, end: number) => (
    <div className="tr-bar" aria-hidden="true">
      <i
        style={{
          left: pct(Math.min(start, end), data.max),
          width: pct(Math.abs(start - end), data.max),
        }}
      />
      <em style={{ left: pct(end, data.max) }} />
    </div>
  );
  const total = (s: Side) => (
    <div className="tr-step tr-total">
      <strong>
        {s.key} · {duration(s)}
      </strong>
      {bar(0, s.seconds)}
      <Proof value={s.evidence} inspect={inspect}>
        {plays(s.plays)}
      </Proof>
    </div>
  );
  return (
    <>
      <div className="tr-head">
        <h2>What changed?</h2>
        <div className="seg">
          {[
            ["artist", "Artist"],
            ["genre", "Primary genre"],
            ["profile", "Profile"],
          ].map(([key, title]) => (
            <button
              key={key}
              aria-pressed={data.dimension === key}
              onClick={() => setOptions({ dimension: key })}
            >
              {title}
            </button>
          ))}
        </div>
      </div>
      <p className="tr-answer">
        {compare(sides, data.difference)}
        {sides.some((s) => s.start > s.from || s.known < s.plays) &&
          " Counts only recorded time. Some dates or durations are missing."}
      </p>
      <p>
        Each step adds or subtracts measured time. Open either side to see its
        plays.
      </p>
      <div className="tr-fall">
        {total(sides[0])}
        {data.steps.map((s, i) => (
          <div
            key={i}
            className={"tr-step " + (s.delta < 0 ? "tr-down" : "tr-up")}
          >
            <div>
              {s.label}
              <b title={number(s.delta) + " seconds"}>{delta(s.delta)}</b>
            </div>
            {bar(s.before, s.after)}
            <div className="tr-pair">
              {s.values.map((v, j) => (
                <Proof
                  key={j}
                  value={v.evidence}
                  inspect={inspect}
                  label={
                    s.label +
                    " · " +
                    sides[j].key +
                    " · " +
                    duration(v) +
                    " · " +
                    plays(v.plays)
                  }
                >
                  {sides[j].key} {duration(v)}
                </Proof>
              ))}
            </div>
          </div>
        ))}
        {total(sides[1])}
      </div>
    </>
  );
}

const weekdayColors = [
  "#83bafb",
  "#82dbca",
  "#c1a2fc",
  "#f6d174",
  "#ff987e",
  "#eb8ec0",
  "#b1d980",
];
function FaceOff({
  data,
  sides,
  inspect,
}: {
  data: Wheels;
  sides: Side[];
  inspect: Inspect;
}) {
  const [hour, select] = useState(data.peak);
  const [a, b] = data.clocks.map((c) => c[hour]);
  if (sides.some((s) => !s.covered))
    return <p>Choose two covered periods above to view the wheels.</p>;
  return (
    <>
      <div className="tr-head">
        <h2>Same hour, two histories</h2>
        <label>
          Hour{" "}
          <select
            value={hour}
            onChange={(event) => select(Number(event.target.value))}
          >
            {data.clocks[0].map((_, i) => (
              <option key={i} value={i}>
                {clock(i)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="tr-answer">
        {clock(hour)} to {clock((hour + 1) % 24)} ·{" "}
        {[a, b].some((s) => s.plays && !s.known)
          ? "Some tracks have no duration, so we cannot compare time."
          : compare(sides, b.seconds - a.seconds)}
      </p>
      <p>
        Each track contributes only the minutes inside the selected hour. Counts
        show when songs started. Open an hour to see the parts of tracks that
        contributed.
      </p>
      <p>
        Pick a sector on either wheel. One spoke per weekday, with the same
        scale up to {time(data.maximum)} on both wheels.
      </p>
      <div className="tr-clocks">
        {data.clocks.map((hours, i) => {
          const current = hours[hour];
          return (
            <div key={i}>
              <strong>
                {profile(sides[i])} · {range(sides[i])}
              </strong>
              <svg viewBox="-308 -308 616 616" aria-hidden="true">
                <circle r="178" fill="#222235" stroke="#474458" />
                {[219, 259, 299].map((r) => (
                  <circle
                    key={r}
                    r={r}
                    fill="none"
                    stroke="#68647d"
                    strokeDasharray="2 7"
                  />
                ))}
                {hours.map(({ weekdays }, h) => {
                  const a = sectorStart(h, 15, "hour");
                  const [x, y] = point(a + 7.5, 151);
                  return (
                    <g key={h} onClick={() => select(h)}>
                      {weekdays.map(
                        (seconds, w) =>
                          seconds > 0 && (
                            <path
                              key={w}
                              d={arc(
                                a + w * 2.08,
                                a + w * 2.08 + 1.9,
                                179,
                                180 + (118 * seconds) / data.maximum,
                              )}
                              fill={weekdayColors[w]}
                              opacity={h === hour ? 1 : 0.84}
                            />
                          ),
                      )}
                      <text
                        x={x}
                        y={y + 7}
                        fontSize={20}
                        fill={hour === h ? "white" : "#d0cbdf"}
                      >
                        {String(h).padStart(2, "0")}
                      </text>
                      <path
                        d={arc(a, a + 15, 128, 304)}
                        stroke={hour === h ? "#ffdbba" : "transparent"}
                        strokeWidth={2}
                        fill={hour === h ? "#fff1" : "transparent"}
                      />
                    </g>
                  );
                })}
                <text y={-45} fontSize={24} fill="#dfcefa">
                  {sides[i].key}
                </text>
                <text y={9} fontSize={47} fill="#fff">
                  {clock(hour)}
                </text>
                <text y={52} fontSize={27} fill="#ffdbba">
                  {duration(current)}
                </text>
              </svg>
              <Proof value={current.evidence} inspect={inspect}>
                {sides[i].key} · {clock(hour)} · {number(current.starts)}{" "}
                {current.starts === 1 ? "start" : "starts"} ·{" "}
                {duration(current)}
              </Proof>
            </div>
          );
        })}
      </div>
      <div className="tr-week">
        {"Mon Tue Wed Thu Fri Sat Sun".split(" ").map((label, i) => (
          <span key={label}>
            <i style={{ background: weekdayColors[i] }} />
            {label}
          </span>
        ))}
      </div>
    </>
  );
}

function ChooseSide({
  sides,
  side,
  choose,
}: {
  sides: Side[];
  side: number;
  choose: (i: number) => void;
}) {
  return (
    <div className="seg">
      {sides.map((s, i) => (
        <button key={s.key} aria-pressed={i === side} onClick={() => choose(i)}>
          {s.key} · {profile(s)}
        </button>
      ))}
    </div>
  );
}

function MonthPicker({
  list,
  value,
  choose,
}: {
  list: Month[];
  value: number;
  choose: (i: number) => void;
}) {
  return (
    <select
      value={value}
      aria-label="Month"
      onChange={(event) => choose(Number(event.target.value))}
    >
      {list.map((m, i) => (
        <option key={m.month} value={i}>
          {month(m.month)}
          {m.available ? (m.partial ? " · Partial" : "") : " · Unavailable"}
        </option>
      ))}
    </select>
  );
}
function RankRace({
  data,
  sides,
  inspect,
}: {
  data: Race;
  sides: Side[];
  inspect: Inspect;
}) {
  const [side, choose] = useState(1);
  const [index, seek] = useState(0);
  const [playing, play] = useState(false);
  const [table, toggle] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const list = data.races[side];
  useEffect(() => {
    if (!playing) return;
    if (index >= list.length - 1) {
      play(false);
      return;
    }
    const timer = setTimeout(() => seek((i) => i + 1), 1900);
    return () => clearTimeout(timer);
  }, [playing, index, list.length]);
  const jump = (i: number) => {
    play(false);
    seek(i);
  };
  const open = (id: string) => {
    play(false);
    inspect(id);
  };
  const current = list[index];
  const previous = (row: Leader) =>
    row.previous ? (
      <Proof
        value={row.previous.evidence}
        inspect={open}
        label={
          row.artist +
          " · " +
          month(row.previous.month) +
          " · rank " +
          row.previous.rank +
          " · " +
          plays(row.previous.plays)
        }
      >
        #{row.previous.rank} · {row.previous.plays}
      </Proof>
    ) : row.firstMonth ? (
      "First month"
    ) : index ? (
      "Returning"
    ) : (
      "Heard before"
    );
  const leader = current?.top[0];
  const artist = (row: Leader) => (
    <Proof value={row.evidence} inspect={open}>
      {row.artist} · {plays(row.plays)}
    </Proof>
  );
  return (
    <>
      <div className="tr-head">
        <h2>Monthly top ten</h2>
        <ChooseSide
          side={side}
          sides={sides}
          choose={(i) => {
            choose(i);
            jump(0);
          }}
        />
      </div>
      {!current ? (
        <p>No recorded months here. Try a later date range.</p>
      ) : (
        <>
          {leader && (
            <p className="tr-answer">
              {leader.artist}{" "}
              {leader.tied ? "shared first place" : "took first place"} in{" "}
              {month(current.month)} with {plays(leader.plays)}.
              {leader.previous
                ? " In " +
                  month(leader.previous.month) +
                  ", " +
                  leader.artist +
                  " ranked #" +
                  leader.previous.rank +
                  "."
                : leader.firstMonth
                  ? " This was their first month in the profile history."
                  : " This artist also appears in earlier history."}
              {current.partial && " This is a partial month."}
            </p>
          )}
          {current.excluded > 0 && (
            <p>{plays(current.excluded)} with no artist name excluded.</p>
          )}
          <p>
            Ranked by monthly plays. Equal counts share a rank, ordered by
            artist name. “First month” means the artist first appeared in saved
            history this month. “Returning” means no matching plays in the
            previous month.
          </p>
          <div className="tr-buttons">
            <button
              className="tr-apply"
              disabled={list.length < 2}
              onClick={() => {
                if (index === list.length - 1) seek(0);
                play(!playing);
              }}
            >
              {playing
                ? "Pause"
                : index === list.length - 1
                  ? "Replay"
                  : "Play"}
            </button>
            <button onClick={() => jump(0)}>Restart</button>
            <MonthPicker list={list} value={index} choose={jump} />
            <button
              aria-pressed={table}
              onClick={() => {
                play(false);
                toggle(!table);
              }}
            >
              Table view
            </button>
          </div>
          <input
            className="tr-scrub"
            type="range"
            min={0}
            max={list.length - 1}
            value={index}
            disabled={list.length < 2}
            aria-label="Scrub through months"
            aria-valuetext={month(current.month)}
            onChange={(event) => jump(Number(event.target.value))}
          />
          <div className="tr-race-head">
            <b aria-live="polite">{month(current.month)}</b>
            <span>
              {index
                ? month(list[index - 1].month) + " · rank & plays"
                : "First month"}
            </span>
          </div>
          {!current.top.length ? (
            <p>
              {current.available
                ? "No recorded plays this month."
                : "This month predates the available history."}
            </p>
          ) : table ? (
            <table className="tr-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Artist and plays</th>
                  <th>{index ? month(list[index - 1].month) : "Before"}</th>
                </tr>
              </thead>
              <tbody>
                {current.top.map((row) => (
                  <tr key={row.artist}>
                    <td>
                      {row.rank}
                      {row.tied ? "=" : ""}
                    </td>
                    <td>{artist(row)}</td>
                    <td>{previous(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div
              className="tr-race"
              style={{ height: current.top.length * 56 }}
            >
              {current.top.map((row, i) => {
                let hash = 0;
                for (const c of row.artist)
                  hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
                return (
                  <div
                    key={row.artist}
                    style={{ transform: "translateY(" + i * 56 + "px)" }}
                  >
                    <b>
                      {row.rank}
                      {row.tied ? "=" : ""}
                    </b>
                    <div>
                      <i
                        style={{
                          width: pct(row.plays, current.top[0].plays),
                          background: "hsl(" + (hash % 360) + " 53% 83%)",
                        }}
                      />
                      {artist(row)}
                    </div>
                    <div>{previous(row)}</div>
                  </div>
                );
              })}
            </div>
          )}
          {current.cutTie && <p>More artists share the last displayed rank.</p>}
        </>
      )}
    </>
  );
}

// Connect corresponding boundaries with identical horizontal tangents. The
// stacked layers meet exactly, including at a month with no measured time.
function flowPath(list: Flow[], band: number, share: boolean, maximum: number) {
  const step = 1000 / list.length;
  const height = (m: Flow, i: number) =>
    share ? (m.bands[i].share ?? 0) : m.bands[i].seconds / (maximum || 1);
  const layer = list.map((m, i) => {
    let y = 260;
    for (let b = 0; b < band; b++) y -= 260 * height(m, b);
    return { x: (i + 0.5) * step, lower: y, upper: y - 260 * height(m, band) };
  });
  const sequence = (
    entries: typeof layer,
    key: "lower" | "upper",
    start: number,
    end: number,
  ) => {
    let path =
      start +
      " " +
      entries[0][key] +
      " L " +
      entries[0].x +
      " " +
      entries[0][key];
    for (let i = 1; i < entries.length; i++) {
      const left = entries[i - 1],
        right = entries[i],
        mid = (left.x + right.x) / 2;
      path +=
        " C " +
        mid +
        " " +
        left[key] +
        " " +
        mid +
        " " +
        right[key] +
        " " +
        right.x +
        " " +
        right[key];
    }
    return path + " L " + end + " " + entries[entries.length - 1][key];
  };
  return (
    "M " +
    sequence(layer, "upper", 0, 1000) +
    " L " +
    sequence([...layer].reverse(), "lower", 1000, 0) +
    " Z"
  );
}

function Currents({
  data,
  sides,
  inspect,
}: {
  data: Genres;
  sides: Side[];
  inspect: Inspect;
}) {
  const [side, choose] = useState(1);
  const [share, setShare] = useState(false);
  const [index, seek] = useState(0);
  const list = data.currents[side];
  const current = list[index];
  const lead =
    current &&
    current.bands.reduce(
      (best, s, i) => (s.seconds > current.bands[best].seconds ? i : best),
      0,
    );
  const colours = genreColours({
    level: "month",
    buckets: [],
    palette: data.palette,
    genres: data.labels.flatMap((name, i) =>
      name === null
        ? []
        : [
            {
              name,
              plays: current?.bands[i].plays ?? 0,
              seconds: current?.bands[i].seconds ?? 0,
            },
          ],
    ),
  });
  const colour = (name: string | null) =>
    name === null ? other : colours.get(name);
  return (
    <>
      <div className="tr-head">
        <h2>Genre currents</h2>
        <ChooseSide
          side={side}
          sides={sides}
          choose={(i) => {
            choose(i);
            seek(0);
          }}
        />
      </div>
      {current?.seconds > 0 && (
        <p className="tr-answer">
          {data.labels[lead] ?? "Other genres"} accounted for{" "}
          {(100 * current.bands[lead].share!).toFixed(1)}% of{" "}
          {month(current.month)} listening, or {duration(current.bands[lead])}.
          {current.partial && " This is a partial month."}
        </p>
      )}
      <p>
        Each play goes to its primary genre. Tap a month, then a genre to see
        its plays. Pale gaps mark months without measured time.
      </p>
      {!current ? (
        <p>No recorded months here. Try a later date range.</p>
      ) : (
        <>
          <div className="tr-head">
            <div className="seg">
              <button aria-pressed={!share} onClick={() => setShare(false)}>
                Hours
              </button>
              <button aria-pressed={share} onClick={() => setShare(true)}>
                Share
              </button>
            </div>
            <MonthPicker list={list} value={index} choose={seek} />
          </div>
          <div className="tr-flow">
            <span>{share ? "100%" : time(data.maximum)}</span>
            <svg
              viewBox="0 0 1000 260"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {data.labels.map((name, i) => (
                <path
                  key={i}
                  d={flowPath(list, i, share, data.maximum)}
                  fill={colour(name)}
                />
              ))}
              {list.map((m, i) => (
                <rect
                  key={m.month}
                  x={(1000 * i) / list.length}
                  width={1000 / list.length}
                  height={260}
                  onClick={() => seek(i)}
                  stroke={index === i ? "#352236" : "#ffffff75"}
                  strokeWidth={index === i ? 4 : 1}
                  fill={m.seconds ? "transparent" : "#f1eae2"}
                >
                  <title>
                    {month(m.month)} · {duration(m)}
                  </title>
                </rect>
              ))}
            </svg>
            <div>
              <span>{month(list[0].month)}</span>
              <b>{month(current.month)}</b>
              <span>{month(list[list.length - 1].month)}</span>
            </div>
          </div>
          <div className="tr-head">
            <Proof inspect={inspect} value={current.evidence}>
              {month(current.month)} · {plays(current.plays)} ·{" "}
              {duration(current)}
            </Proof>
            {current.known < current.plays && (
              <small>{current.plays - current.known} missing durations</small>
            )}
          </div>
          {!current.available ? (
            <p>This month predates the available history.</p>
          ) : !current.plays ? (
            <p>No recorded plays this month.</p>
          ) : (
            <div className="tr-legend">
              {data.labels.map((name, i) => {
                const s = current.bands[i];
                return (
                  <Proof key={i} inspect={inspect} value={s.evidence}>
                    <i style={{ background: colour(name) }} />
                    {name ?? "Other genres"} · {duration(s)}
                    {s.share !== null
                      ? " · " + (100 * s.share).toFixed(1) + "%"
                      : ""}
                  </Proof>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
}

function TypicalDay({
  data,
  inspect,
}: {
  data: Typical & { sides: Side[] };
  inspect: Inspect;
}) {
  const [activeOnly, toggle] = useState(false);
  const mean = (s: Mean) =>
    !activeOnly ? s.mean : s.active && s.known ? s.seconds / s.active : null;
  const max = Math.max(1, ...data.days.flat().map((s) => mean(s) ?? 0));
  const top = data.days[1]
    .slice(0, 7)
    .filter((s) => mean(s) !== null)
    .sort((a, b) => mean(b)! - mean(a)!)[0];
  return (
    <>
      <h2>Minutes on a typical day</h2>
      {top && (
        <p className="tr-answer">
          {profile(data.sides[1])} · {range(data.sides[1])} · {top.label}s
          averaged {(mean(top)! / 60).toFixed(1)} minutes
          {activeOnly
            ? " across " + top.active + " listening dates"
            : " including " +
              (top.dates - top.active) +
              " quiet dates out of " +
              top.dates}
          .
        </p>
      )}
      <div className="seg">
        {["All dates", "Listening days only"].map((label, i) => (
          <button
            key={label}
            aria-pressed={activeOnly === !!i}
            onClick={() => toggle(!!i)}
          >
            {label}
          </button>
        ))}
      </div>
      <p>
        Tracks that span midnight contribute time to each date. Average measured
        minutes{" "}
        {activeOnly
          ? "on dates with a recorded play"
          : "across dates including days without a recorded play"}
        . Open a bar for the contributing tracks.
      </p>
      <div className="tr-means">
        {data.days[0].map(({ label }, i) => (
          <div key={label}>
            <strong>{label}</strong>
            <div>
              {data.days.map((list, j) => {
                const entry = list[i];
                const side = j ? "B" : "A";
                const value =
                  mean(entry) === null
                    ? entry.plays
                      ? "Unmeasured"
                      : "No dates"
                    : (mean(entry)! / 60).toFixed(1) + " min";
                return (
                  <button
                    key={j}
                    disabled={!entry.evidence}
                    onClick={() => entry.evidence && inspect(entry.evidence)}
                    aria-label={
                      side +
                      " · " +
                      label +
                      " · " +
                      value +
                      " · " +
                      entry.dates +
                      " dates · " +
                      plays(entry.plays)
                    }
                  >
                    <b>{side}</b>
                    <span>
                      <i style={{ width: pct(mean(entry) ?? 0, max) }} />
                    </span>
                    <strong>{value}</strong>
                    <small>
                      {entry.active} active · {entry.dates - entry.active} quiet
                    </small>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p>
        Counted from the first recorded date for each selection, including that
        date even if the import began partway through it. Today and future dates
        are excluded. A daylight-saving transition still counts as one local
        date. Unrecorded days can include gaps in the history. Missing durations
        add no time.
      </p>
    </>
  );
}

export default function Trends({ data, setOptions, inspect }: Props) {
  const identity = JSON.stringify(
    data.sides.map((s) => [s.profile, s.from, s.to]),
  );
  return (
    <section className="trends">
      <div className="tr-tabs" role="group" aria-label="Rhythm comparisons">
        {Object.entries(titles).map(([panel, title]) => (
          <button
            key={panel}
            aria-pressed={panel === data.panel}
            onClick={() => setOptions({ panel })}
          >
            {title}
          </button>
        ))}
      </div>
      <Comparison data={data} setOptions={setOptions} inspect={inspect} />
      <div className="panel tr-body" key={identity}>
        {data.panel === "change" && (
          <Waterfall
            data={data}
            sides={data.sides}
            setOptions={setOptions}
            inspect={inspect}
          />
        )}
        {data.panel === "wheels" && (
          <FaceOff data={data} sides={data.sides} inspect={inspect} />
        )}
        {data.panel === "race" && (
          <RankRace data={data} sides={data.sides} inspect={inspect} />
        )}
        {data.panel === "genres" && (
          <Currents data={data} sides={data.sides} inspect={inspect} />
        )}
        {data.panel === "typical" && (
          <TypicalDay data={data} inspect={inspect} />
        )}
      </div>
    </section>
  );
}
