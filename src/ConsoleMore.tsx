import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ListeningStats } from "./model";
import { Proof, type MoreProps } from "./More";
import { count, elapsed, playCount } from "./format";
import { formatDate } from "./timezone";
import "./console-more.css";

type Stat = ListeningStats & { evidence: string | null };
type Saved = { plays: number; evidence?: string | null };
type Timed = { seconds: number; evidence: string };
type Entry = {
  label: string;
  by: string | null;
  plays: number;
  rank: number;
  evidence: string;
};
type Pair = Entry & { after: Entry | null };
type Place = ListeningStats & {
  days: number;
  name: string;
  positions: { plays: number; days: number; time: number | null };
  jump: number;
  evidence: string;
};
type Edition = Entry & { copy?: number; release: number | null; day: string };
type Mark = { day: string; evidence: string } | null;
type Middle = { seconds: number; days: number; artists: number };
type Week = Middle & { week: string; evidence: string };
type Paging = { page: number; pages: number; total: number };
type List<T> = Paging & { items: T[] };
type Panels = {
  127: List<Place> & {
    metric: string;
    highlight: Place | null;
    missing: number;
  };
  128: List<Pair> & {
    order: string;
    day?: string;
    removed: Stat;
    dates: { day: string; impact: number; plays: number }[];
  };
  129: List<{
    name: string;
    gain: number;
    share: number;
    equal: number;
    rank: number;
    adjusted: number;
    split: { person: string; share: number; plays: number }[];
    evidence: string;
  }> & { order: string; people: string[] };
  130: List<Pair> & {
    minimum: number;
    missing: Stat;
    shorter: Stat;
    kept: Stat;
  };
  131: List<Edition & { parts: Edition[] }> & {
    copies: boolean;
    editions: number;
    groups: number;
  };
  132: List<{
    profile: string;
    index: number;
    distinct: number;
    first: string;
    last: string;
    evidence: string;
    repeats: Entry[];
  }> & {
    order: string;
    profiles: {
      name: string;
      blocks: number;
      remainder: number;
      mean: number | null;
    }[];
  };
  133:
    | { day: null }
    | {
        day: Timed & { day: string };
        dates: string[];
        total: number;
        more: number;
        tied: number;
        closest: (Timed & { day: string })[];
        missing: number;
        from: string;
        to: string;
      };
  134: {
    years: {
      year: number;
      seconds: number;
      plays: number;
      artists: number;
      missing: number;
      partial: boolean;
      time: Mark;
      count: Mark;
      unique: Mark;
    }[];
  };
  135: List<{
    label: string;
    curve: number[];
    artists: number;
    seconds: number;
    missing: number;
    partial: boolean;
    target: {
      artist: string;
      day: string;
      seconds: number;
      evidence: string;
      missing: number;
    } | null;
    evidence: string;
  }> & { reached: number };
  136:
    | { middle: null }
    | (List<Week> & {
        middle: Middle;
        typical: Week;
        busiest: Week;
        typicalTies: number;
        busiestTies: number;
      });
  137: List<Timed & Pick<Entry, "by" | "label">> & {
    missing: number;
    unknown: { seconds: number; evidence: string | null };
    leaders: (Timed & { label: string })[];
    tied: number;
  };
  138: List<Stat & { label: string; profile: string; gaps: string | null }> & {
    order: string;
    all: Stat;
    missing: Stat;
  };
  139: List<Pair> & {
    dimension: string;
    order: string;
    rescued: number;
    archive: Stat;
    relinked: Saved;
    corrected: Saved;
    original: Saved;
  };
  140: List<
    Pick<Entry, "label" | "by" | "evidence" | "plays"> & {
      albumId: string;
      visits: List<Stat & { profile: string; at: string; tracks: number }>;
    }
  > & { unlinked: Stat };
};
type Report = { [P in keyof Panels]: { panel: P } & Panels[P] }[keyof Panels];
type Props = MoreProps<Report>;
const number = (n: number) =>
  n.toLocaleString("en-GB", { maximumFractionDigits: 1 });
const pct = (n: number) => number(n * 100) + "%";
const month = (s: string) =>
  new Date(s + "-01").toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const empty = (
  <div className="more-empty">
    No matching plays here. Try a wider period or clear a filter.
  </div>
);
function Bar({
  value,
  total,
  tone = 0,
}: {
  value: number;
  total: number;
  tone?: number;
}) {
  return (
    <span aria-hidden="true" className={"cm-meter cm-tone-" + tone}>
      <i style={{ width: pct(total ? Math.min(value / total, 1) : 0) }} />
    </span>
  );
}
function Spotlight({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="more-hero">
      <div className="eyebrow">{kicker}</div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function Minimum({
  value,
  commit,
}: {
  value: number;
  commit: (s: string) => void;
}) {
  const [seconds, setSeconds] = useState(value);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!timer.current) setSeconds(value);
  }, [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Keep the thumb responsive and submit a single URL update after a drag.
  return (
    <label className="cm-minimum">
      Minimum listening time
      <b>{seconds} seconds</b>
      <input
        type="range"
        min="0"
        max="120"
        step="1"
        value={seconds}
        aria-label="Minimum listening time in seconds"
        onChange={(e) => {
          const next = e.currentTarget.value;
          setSeconds(Number(next));
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => {
            timer.current = undefined;
            commit(next);
          }, 250);
        }}
      />
    </label>
  );
}

function Ranks({
  entries,
  left,
  right,
  inspect,
}: {
  entries: Pair[];
  left: string;
  right: string;
  inspect: Props["inspect"];
}) {
  const top = Math.max(1, ...entries.map((t) => t.plays));
  function column(t: Entry | null, label: string, tone: number) {
    return (
      <span>
        <small>{label}</small>
        {t ? (
          <>
            <Proof inspect={inspect} id={t.evidence}>
              #{t.rank} · {playCount(t.plays)}
            </Proof>
            <Bar value={t.plays} total={top} tone={tone} />
          </>
        ) : (
          <span>Out of chart</span>
        )}
      </span>
    );
  }
  return (
    <div>
      {entries.map((t, i) => (
        <div className="cm-row cm-pair" key={i}>
          <span>
            <b>{t.label}</b>
            {t.by && <small>{t.by}</small>}
          </span>
          {column(t, left, 0)}
          {column(t.after, right, 1)}
        </div>
      ))}
    </div>
  );
}

function Places({ row }: { row: Place }) {
  return (
    <div className="cm-places">
      {[
        ["Plays", row.positions.plays, number(row.plays)],
        [
          "Measured time",
          row.positions.time,
          row.known ? elapsed(row.seconds) : "Unknown",
        ],
        ["Days", row.positions.days, number(row.days)],
      ].map(([label, rank, v], i) => (
        <span key={i}>
          <small>{label}</small>
          <b>{rank ? "#" + rank : "—"}</b> {v}
        </span>
      ))}
    </div>
  );
}

function Marks({
  year,
  point,
  label,
  inspect,
}: {
  year: number;
  point: Mark;
  label: string;
  inspect: Props["inspect"];
}) {
  // Use one leap-year axis so all dates from March onwards line up.
  const day = point?.day;
  const offset = day
    ? (Date.parse("2000" + day.slice(4)) - Date.UTC(2000, 0, 1)) / 86400000
    : 0;
  return (
    <div className="cm-mark">
      <span>{label}</span>
      <span className="cm-calendar" aria-hidden="true">
        {day && <i style={{ left: pct(offset / 366) }} />}
      </span>
      <span>
        {day ? (
          <Proof id={point?.evidence} inspect={inspect}>
            {formatDate(day).replace(" " + year, "")}
          </Proof>
        ) : (
          "Unknown"
        )}
      </span>
    </div>
  );
}

function Curve({
  points,
  max,
  end,
}: {
  points: number[];
  max: number;
  end: number;
}) {
  const x = (n: number) => (100 * n) / Math.max(1, max);
  const coords = points.map((s, i) => [x(s), 50 - (i + 1)]);
  return (
    <div className="cm-curve" aria-hidden="true">
      <svg viewBox="0 0 100 50" preserveAspectRatio="none">
        <path
          d={
            "M0 50 " +
            coords.map(([x, y]) => "H" + x + " V" + y).join(" ") +
            " H" +
            x(end)
          }
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span>0</span>
      <span>{elapsed(max)}</span>
    </div>
  );
}

function Answer({ data: d, inspect, setOptions, change, params }: Props) {
  const proof = (id?: string | null, children?: ReactNode) => (
    <Proof id={id} inspect={inspect}>
      {children}
    </Proof>
  );
  function choose(
    key: string,
    current: string,
    entries: Record<string, string>,
    label = "Sort by",
  ) {
    return (
      <div role="group" aria-label={label} className="more-controls cm-sort">
        {Object.entries(entries).map(([v, name]) => (
          <button
            key={v}
            className="more-button"
            aria-pressed={current === v}
            onClick={() => setOptions({ [key]: v, page: "" })}
          >
            {name}
          </button>
        ))}
      </div>
    );
  }
  function page({ page, pages, total }: Paging, album?: string) {
    const move = (n: number) =>
      setOptions(
        album
          ? { visitsFor: album, visitPage: String(n) }
          : { page: String(n) },
      );
    if (pages < 2) return null;
    return (
      <div className="pager cm-pager">
        <button disabled={page <= 1} onClick={() => move(page - 1)}>
          ← Previous
        </button>
        <span aria-live="polite">
          {page} / {pages} · {number(total)} results
        </span>
        <button disabled={page >= pages} onClick={() => move(page + 1)}>
          Next →
        </button>
      </div>
    );
  }
  switch (d.panel) {
    case 127: {
      const t = d.highlight;
      if (!t)
        return (
          <div className="more-empty">
            No named artists in this selection. Try another period.
          </div>
        );
      return (
        <>
          <Spotlight
            kicker="Among artists in any top ten"
            title={
              t.jump
                ? t.name + " moves " + count(t.jump, "place")
                : "The ranks agree"
            }
          >
            <div className="cm-lead">
              <Places row={t} />
              {proof(t.evidence, "Explore " + t.name)}
            </div>
            <p>
              {number(t.plays / t.days)} plays per listening day
              {t.known > 0 &&
                " · " + elapsed(t.seconds / t.known) + " per measured play"}
            </p>
            <p className="more-note">
              Biggest gap between available ranks. Each listening date counts
              once across the selection.{" "}
              {d.missing > 0 &&
                playCount(d.missing) + " without a measured duration."}
            </p>
          </Spotlight>
          <div className="more-card">
            {choose("metric", d.metric, {
              plays: "Most plays",
              time: "Most time",
              days: "Most days",
              jump: "Biggest jump",
            })}
            {d.items.map((r) => (
              <div key={r.name} className="cm-row cm-ranks">
                <div>
                  {proof(r.evidence, r.name)}
                  {r.known < r.plays && (
                    <small>{r.plays - r.known} without a duration</small>
                  )}
                </div>
                <Places row={r} />
              </div>
            ))}
            {page(d)}
          </div>
        </>
      );
    }
    case 128: {
      if (!d.dates.length) return empty;
      const best = d.dates[0];
      const ties = d.dates.filter((t) => t.impact === best.impact).length;
      return (
        <>
          <Spotlight
            kicker="Most influential listening date"
            title={
              best.impact ? formatDate(best.day) : "Your top five stayed put"
            }
          >
            <p>
              {best.impact
                ? "The top five moved by " +
                  count(best.impact, "place") +
                  " in total. " +
                  (ties > 1
                    ? count(ties, "date") + " tied for the biggest change."
                    : "")
                : "Removing any single date left the same songs in the same positions."}
            </p>
            <p className="more-note">
              We count every step a song moves, treating anything outside the
              top five as sixth. Joint ranks stay together.
            </p>
          </Spotlight>
          <div className="more-card more-stack">
            <div className="more-controls">
              <label>
                Leave out a day
                <select
                  value={d.day}
                  onChange={(e) =>
                    setOptions({ date: e.target.value, page: "" })
                  }
                >
                  {d.dates.map((t) => (
                    <option key={t.day} value={t.day}>
                      {formatDate(t.day)} · {count(t.impact, "place")}
                    </option>
                  ))}
                </select>
              </label>
              {proof(
                d.removed.evidence,
                "Inspect " + playCount(d.removed.plays) + " left out",
              )}
            </div>
            {choose("order", d.order, {
              before: "Original order",
              after: "Without this day",
            })}
            <Ranks
              entries={d.items}
              left="All selected plays"
              right="Without this date"
              inspect={inspect}
            />
            {page(d)}
          </div>
        </>
      );
    }
    case 129: {
      if (!d.people.length) return empty;
      return (
        <>
          <Spotlight
            kicker="Each active listener gets the same weight"
            title={count(d.people.length, "profile")}
          >
            <p>
              Each person’s share is the fraction of their named artist plays
              that went to this artist. We average across listeners, including
              zeroes.
            </p>
            {d.people.length === 1 && (
              <p>
                Choose more listeners or a longer period to see a change.{" "}
                {params.profile && (
                  <button
                    className="more-proof"
                    onClick={() => change({ profile: "" })}
                  >
                    All profiles
                  </button>
                )}
              </p>
            )}
          </Spotlight>
          <div className="more-card">
            {choose("order", d.order, {
              equal: "Equal shares",
              total: "Total plays",
              gain: "Most improved",
            })}
            {d.items.map((t) => (
              <details key={t.name} className="cm-row">
                <summary>
                  <b>{t.name}</b> ·{" "}
                  {t.gain === 0
                    ? "No change"
                    : t.gain > 0
                      ? "Up " + t.gain
                      : "Down " + Math.abs(t.gain)}
                  <span className="cm-shares">
                    <span>
                      By plays · #{t.rank} · {pct(t.share)}
                      <Bar value={t.share} total={1} />
                    </span>
                    <span>
                      Equal weight · #{t.adjusted} · {pct(t.equal)}
                      <Bar value={t.equal} total={1} tone={1} />
                    </span>
                  </span>
                </summary>
                {d.people.map((person) => {
                  const p = t.split.find((x) => x.person === person);
                  return (
                    <p key={person}>
                      {person} · {playCount(p?.plays ?? 0)} ·{" "}
                      {pct(p?.share ?? 0)}
                    </p>
                  );
                })}
                {proof(t.evidence)}
              </details>
            ))}
            {page(d)}
          </div>
        </>
      );
    }
    case 130:
      if (!d.total) return empty;
      return (
        <>
          <div className="more-card more-stack">
            <Minimum
              value={d.minimum}
              commit={(minimum) => setOptions({ minimum, page: "" })}
            />
            <div className="cm-summary" aria-live="polite">
              <div>Keep {proof(d.kept.evidence, playCount(d.kept.plays))}</div>
              <div>
                Shorter {proof(d.shorter.evidence, playCount(d.shorter.plays))}
              </div>
              <div>
                Unmeasured{" "}
                {proof(d.missing.evidence, playCount(d.missing.plays))}
              </div>
            </div>
            <p className="more-note">
              This only changes the preview. At zero we keep every play. A
              positive minimum leaves out all unmeasured plays too.
            </p>
            <Ranks
              entries={d.items}
              left="All plays"
              right="With minimum"
              inspect={inspect}
            />
            {page(d)}
          </div>
        </>
      );
    case 131: {
      if (!d.total) return empty;
      const describe = (t: Edition) => (
        <>
          {t.label} · {t.by}
          {t.release ? " · " + t.release : ""}
        </>
      );
      return (
        <>
          <Spotlight
            kicker="Same plays, different album credits"
            title={
              count(d.editions, "edition") + " → " + count(d.groups, "album")
            }
          >
            <p>
              {d.editions === d.groups
                ? "No copies combine in this selection. "
                : ""}
              Expand a row to see its other chart positions. We keep your song
              corrections and show the current credits in play details.
            </p>
          </Spotlight>
          <div className="more-card">
            {choose(
              "copies",
              d.copies ? "yes" : "no",
              { no: "Current groups", yes: "Original editions" },
              "View chart",
            )}
            {d.items.map((t) => (
              <details className="cm-row" key={t.evidence}>
                <summary>
                  <b>
                    #{t.rank} · {describe(t)}
                  </b>
                  <small>
                    {playCount(t.plays)} ·{" "}
                    {d.copies
                      ? (t.copy ? "Edition " + t.copy + " · " : "") +
                        "First played here " +
                        formatDate(t.day)
                      : count(t.parts.length, "edition")}
                  </small>
                </summary>
                {t.parts.map((e, j) => (
                  <div className="cm-detail" key={j}>
                    <span>
                      {d.copies ? "Grouped" : "Edition " + (e.copy ?? 1)} · #
                      {e.rank} · {describe(e)}
                      <small>First in selection · {formatDate(e.day)}</small>
                    </span>
                    {proof(e.evidence, playCount(e.plays))}
                  </div>
                ))}
              </details>
            ))}
            {page(d)}
          </div>
        </>
      );
    }
    case 132:
      if (!d.profiles.length) return empty;
      return (
        <>
          <div className="more-card">
            <h3>Average different songs per 100 plays</h3>
            {d.profiles.map((t) => (
              <div key={t.name} className="cm-row">
                <b>
                  {t.name} ·{" "}
                  {t.mean == null
                    ? "No full block yet"
                    : number(t.mean) + " / 100"}
                </b>
                <Bar value={t.mean ?? 0} total={100} />
                <small>
                  {count(t.blocks, "block")} · {playCount(t.remainder)} left
                  over
                </small>
              </div>
            ))}
            <p className="more-note">
              Blocks start at the first matching play for each profile. We leave
              incomplete blocks out of the average.
            </p>
          </div>
          {d.total > 0 && (
            <div className="more-card">
              {choose("order", d.order, {
                repeat: "Most repeats",
                fresh: "Most variety",
                index: "Compare by block",
              })}
              {d.items.map((t) => (
                <div key={t.profile + ":" + t.index} className="cm-row">
                  <b>
                    {t.profile} · Block {t.index} · {count(t.distinct, "song")}
                  </b>
                  <Bar value={t.distinct} total={100} tone={1} />
                  <p>
                    {proof(
                      t.evidence,
                      formatDate(t.first) + " – " + formatDate(t.last),
                    )}
                  </p>
                  {t.repeats.length > 0 && (
                    <details>
                      <summary>Most repeated songs</summary>
                      {t.repeats.map((r, i) => (
                        <p key={i}>
                          {proof(
                            r.evidence,
                            r.label + " · " + r.by + " · " + playCount(r.plays),
                          )}
                        </p>
                      ))}
                    </details>
                  )}
                </div>
              ))}
              {page(d)}
            </div>
          )}
        </>
      );
    case 133: {
      if (!d.day)
        return (
          <div className="more-empty">
            Choose a period with measured listening time to compare days.
          </div>
        );
      const weekday = new Date(d.day.day).toLocaleDateString("en-GB", {
        weekday: "long",
        timeZone: "UTC",
      });
      const peak = Math.max(d.day.seconds, ...d.closest.map((t) => t.seconds));
      return (
        <>
          <div className="more-controls">
            <label>
              Listening date
              <select
                value={d.day.day}
                onChange={(e) => setOptions({ date: e.target.value })}
              >
                {d.dates.map((day) => (
                  <option value={day} key={day}>
                    {formatDate(day)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Spotlight
            kicker={formatDate(d.day.day)}
            title={"#" + (1 + d.more) + " of " + count(d.total, weekday)}
          >
            {proof(d.day.evidence, elapsed(d.day.seconds))}
            <p>
              {d.more} longer · {d.tied} others tied ·{" "}
              {d.total - 1 - d.more - d.tied} shorter
            </p>
            <p className="more-note">
              Comparing {weekday}s with measured time across your history from{" "}
              {formatDate(d.from)} to {formatDate(d.to)}.{" "}
              {d.missing > 0 &&
                count(d.missing, "play") + " missing a duration."}
            </p>
          </Spotlight>
          <div className="more-card">
            <h3>Closest listening times</h3>
            {[d.day, ...d.closest].map((t, i) => (
              <div key={t.day} className="cm-row">
                {i === 0 && <b>Your date · </b>}
                {proof(
                  t.evidence,
                  formatDate(t.day) + " · " + elapsed(t.seconds),
                )}
                <Bar value={t.seconds} total={peak} tone={i ? 1 : 0} />
              </div>
            ))}
            {d.total === 1 && (
              <p>No other measured {weekday} matched these filters.</p>
            )}
          </div>
        </>
      );
    }
    case 134:
      if (!d.years.length) return empty;
      return (
        <>
          <p className="more-note">
            All years in the selected listeners’ history, keeping music and
            time-of-day filters. Each line spans January to December. Select a
            date to see the plays behind that midpoint. Partial years use only
            the history so far.
          </p>
          {d.years.map((y) => (
            <div className="more-card" key={y.year}>
              <h3>
                {y.year}
                {y.partial ? " · Partial year" : ""}
              </h3>
              <Marks
                point={y.time}
                year={y.year}
                label={elapsed(y.seconds)}
                inspect={inspect}
              />
              <Marks
                point={y.count}
                year={y.year}
                label={playCount(y.plays)}
                inspect={inspect}
              />
              <Marks
                point={y.unique}
                year={y.year}
                label={count(y.artists, "artist")}
                inspect={inspect}
              />
              {y.missing > 0 && (
                <p className="more-note">
                  {playCount(y.missing)} without durations. The time marker uses
                  measured minutes only.
                </p>
              )}
            </div>
          ))}
        </>
      );
    case 135: {
      if (!d.total) return empty;
      const maximum = Math.max(
        ...d.items.map((t) => t.target?.seconds ?? t.seconds),
      );
      return (
        <>
          <Spotlight
            kicker="Months reaching 50 artists"
            title={d.reached + " of " + count(d.total, "month")}
          >
            <p>
              Each step adds a new artist, up to 50. The horizontal axis shows
              measured time before each new artist’s first play, on the same
              scale for this page.
            </p>
          </Spotlight>
          <div className="more-grid">
            {d.items.map((t) => (
              <div key={t.label} className="more-card">
                <h3>
                  {month(t.label)}
                  {t.partial ? " · Partial" : ""}
                </h3>
                <Curve
                  points={t.curve}
                  max={maximum}
                  end={t.target?.seconds ?? t.seconds}
                />
                <p>
                  {t.target ? (
                    <>
                      Artist 50 · {proof(t.target.evidence, t.target.artist)}{" "}
                      after {elapsed(t.target.seconds)} on{" "}
                      {formatDate(t.target.day)}
                    </>
                  ) : (
                    "Didn’t reach 50 in this selection."
                  )}
                </p>
                <p>
                  {proof(
                    t.evidence,
                    count(t.artists, "artist") + " · " + elapsed(t.seconds),
                  )}
                </p>
                {t.missing > 0 && (
                  <small>
                    {playCount(t.missing)} without a duration. Actual time may
                    be longer.
                  </small>
                )}
              </div>
            ))}
          </div>
          {page(d)}
        </>
      );
    }
    case 136: {
      if (!d.middle)
        return (
          <div className="more-empty">
            No complete Monday–Sunday week with measured time here. Widen the
            date range to compare finished weeks.
          </div>
        );
      const figures = (t: Middle) =>
        elapsed(t.seconds) +
        " · " +
        count(t.days, "day") +
        " · " +
        count(t.artists, "artist");
      return (
        <>
          <Spotlight
            kicker={"Median across " + count(d.total, "week")}
            title={figures(d.middle)}
          >
            <p>
              We use finished Monday–Sunday weeks with measured listening. We
              compare each figure with its median and add the relative
              distances, giving all three measures the same weight.
            </p>
          </Spotlight>
          <div className="more-grid">
            {[d.typical, d.busiest].map((w, i) => {
              const ties = i ? d.busiestTies : d.typicalTies;
              return (
                <div key={i} className="more-card">
                  <div className="eyebrow">
                    {i ? "Most time" : "Closest to typical"}
                    {ties > 1 && " · " + ties + " tied"}
                  </div>
                  <h3>{formatDate(w.week)}</h3>
                  <p>{proof(w.evidence, figures(w))}</p>
                  <Bar value={w.seconds} total={d.busiest.seconds} tone={i} />
                </div>
              );
            })}
          </div>
          <div className="more-card">
            <h3>Weeks closest to the middle</h3>
            {d.items.map((t) => (
              <div className="cm-row" key={t.week}>
                {proof(t.evidence, formatDate(t.week))} · {figures(t)}
                <Bar value={t.seconds} total={d.busiest.seconds} />
              </div>
            ))}
            {page(d)}
          </div>
        </>
      );
    }
    case 137: {
      const [a, b] = d.leaders;
      const gap =
        Math.round(((a?.seconds ?? 0) - (b?.seconds ?? 0)) * 1000) / 1000;
      const left = d.unknown.seconds;
      const title = !a
        ? "No measured genre leader"
        : !gap
          ? count(d.tied, "genre") + " share the lead"
          : left > gap
            ? b
              ? b.label + " could take the lead"
              : "Another genre could take the lead"
            : left === gap
              ? "A tie is possible"
              : a.label + " would stay ahead";
      const cap = Math.max(a?.seconds ?? 0, left);
      return (
        <>
          <Spotlight kicker="Primary genres · Measured time" title={title}>
            {a && (
              <p>
                The gap to {b?.label ?? "a new genre"} is {elapsed(gap)}.{" "}
                {proof(d.unknown.evidence, elapsed(left))} has no primary genre.
              </p>
            )}
            <p className="more-note">
              We give every unclassified minute to the closest challenger to
              test what’s possible. Your tags stay unchanged.{" "}
              {d.missing > 0 &&
                playCount(d.missing) + " without a measured length."}
            </p>
          </Spotlight>
          <div className="more-card">
            {d.leaders.map((g, i) => (
              <div className="cm-row" key={g.label}>
                {proof(g.evidence, g.label + " · " + elapsed(g.seconds))}
                <Bar value={g.seconds} total={cap} tone={i} />
              </div>
            ))}
            <div className="cm-row">
              {proof(d.unknown.evidence, "Unknown · " + elapsed(left))}
              <Bar value={left} total={cap} tone={2} />
            </div>
          </div>
          {d.total > 0 && (
            <div className="more-card">
              <h3>Where the unclassified time comes from</h3>
              {d.items.map((t, i) => (
                <div key={i} className="cm-row">
                  {proof(
                    t.evidence,
                    t.label + " · " + t.by + " · " + elapsed(t.seconds),
                  )}
                  <Bar value={t.seconds} total={left} tone={2} />
                </div>
              ))}
              {page(d)}
            </div>
          )}
        </>
      );
    }
    case 138:
      if (!d.total) return empty;
      return (
        <>
          <Spotlight
            kicker="Measured listening time"
            title={pct(d.all.known / d.all.plays) + " of plays have a duration"}
          >
            <p>
              {proof(d.all.evidence, playCount(d.all.plays))} in total ·{" "}
              {proof(d.missing.evidence, number(d.missing.plays))} without a
              measured length.
              {d.missing.plays > 0 &&
                " We can’t tell how many minutes they would add."}
            </p>
          </Spotlight>
          <div className="more-card">
            {choose("order", d.order, {
              missing: "Most gaps",
              recent: "Latest month",
            })}
            {d.items.map((t, i) => (
              <div key={i} className="cm-row">
                <b>
                  {month(t.label)} · {t.profile}
                </b>
                <Bar value={t.known} total={t.plays} tone={1} />
                <p>
                  {number(t.known)} measured out of{" "}
                  {proof(t.evidence, playCount(t.plays))} ·{" "}
                  {proof(t.gaps, count(t.plays - t.known, "gap"))}
                </p>
              </div>
            ))}
            {page(d)}
          </div>
        </>
      );
    case 139:
      return (
        <>
          <div className="more-controls">
            {choose(
              "dimension",
              d.dimension,
              { songs: "Songs", artists: "Artists", albums: "Albums" },
              "Compare charts",
            )}
          </div>
          <Spotlight
            kicker="Saved history"
            title={
              count(d.rescued, d.dimension.slice(0, -1)) +
              " only in the archive"
            }
          >
            <p>
              Removing {proof(d.archive.evidence, playCount(d.archive.plays))}{" "}
              would take away {elapsed(d.archive.seconds)} of measured time.
            </p>
            {d.archive.plays > 0 && (
              <p>
                {proof(d.relinked.evidence, playCount(d.relinked.plays))}{" "}
                automatically matched to current albums ·{" "}
                {proof(d.corrected.evidence, playCount(d.corrected.plays))}{" "}
                manually corrected ·{" "}
                {proof(d.original.evidence, playCount(d.original.plays))} with
                original album details
              </p>
            )}
            <p className="more-note">
              This is a preview. Nothing will be removed. The artist chart uses
              named artists only.
            </p>
          </Spotlight>
          <div className="more-card">
            {choose("order", d.order, {
              all: "With archive",
              without: "Without archive",
              rescued: "Only in archive",
            })}
            {d.items.length ? (
              <Ranks
                entries={d.items}
                left="With archive"
                right="Without archive"
                inspect={inspect}
              />
            ) : (
              <p className="more-note">
                Nothing matches this chart. Try another selection.
              </p>
            )}
            {page(d)}
          </div>
        </>
      );
    case 140:
      return (
        <>
          <Spotlight
            kicker="Tracklist coverage"
            title={
              d.total
                ? count(d.total, "album") + " waiting for a verified tracklist"
                : "No linked albums waiting here"
            }
          >
            <p>
              We count a session once for each album it contains. Getting a
              tracklist lets us check the order, though some recordings may
              still need matching.
            </p>
            {d.unlinked.plays > 0 && (
              <p>
                {proof(d.unlinked.evidence, playCount(d.unlinked.plays))}{" "}
                without a linked album.
              </p>
            )}
          </Spotlight>
          {d.total > 0 && (
            <div className="more-card">
              {d.items.map((t) => (
                <details key={t.albumId} className="cm-row">
                  <summary>
                    <b>
                      {t.label} · {t.by}
                    </b>
                    <small>
                      {count(t.visits.total, "session")} · {playCount(t.plays)}
                    </small>
                    <Bar
                      value={t.visits.total}
                      total={d.items[0].visits.total}
                    />
                  </summary>
                  {proof(t.evidence, "All selected plays for this album")}
                  {t.visits.items.map((v, j) => (
                    <div key={j} className="cm-detail">
                      <span>
                        {formatDate(v.at, true)} · {v.profile}
                      </span>
                      {proof(
                        v.evidence,
                        count(v.tracks, "track") + " · " + playCount(v.plays),
                      )}
                    </div>
                  ))}
                  {page(t.visits, t.albumId)}
                </details>
              ))}
              {page(d)}
            </div>
          )}
        </>
      );
  }
}

export default function ConsoleMore(props: Props) {
  return (
    <div className="more-stack cm-results" key={props.data.panel}>
      <Answer {...props} />
    </div>
  );
}
