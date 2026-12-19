import { elapsed, playCount, count } from "./format";
import React, { useState } from "react";
import type { ArchiveCounts, Filters, ListeningStats } from "./model";
import { ArchiveSummary } from "./History";
import { formatDate, timeZone } from "./timezone";

type Inspect = (key: string) => void;
type Props<T> = {
  data: T;
  inspect: Inspect;
  options: Filters;
  setOptions: (updates: Filters) => void;
};
type Handle = string | null;
type Estimate = {
  value: number | null;
  median: number | null;
  year: number;
  count: number;
  excluded: number;
  evidence: Handle;
};
type Driver = {
  album: string;
  artist: string;
  release: number;
  image: string | null;
  impact: number | null;
  plays: number;
  evidence: string;
};
type AgeReport = Estimate & {
  excludedEvidence: Handle;
  months: (Estimate & { month: string; drivers: Driver[] })[];
};
type Split = {
  first?: string;
  last?: string;
  label: string | number;
  total: number;
  visible: number;
  excluded: number;
  evidence: Handle;
};
type CountReport = {
  archive: ArchiveCounts & {
    importedEvidence?: Handle;
    relinkedEvidence?: Handle;
    groupedEvidence?: Handle;
    originalEvidence?: Handle;
  };
  lastSyncedAt?: number | null;
  total: number;
  profile: number;
  visible: number;
  stages: {
    label: string;
    before: number;
    after: number;
    removed: number;
    evidence: Handle;
  }[];
  byProfile: Split[];
  byYear: Split[];
  evidence: Handle;
};
type Song = {
  trackId: string;
  track: string;
  artist: string;
  image: string | null;
  evidence: string;
};
type Play = Song & { at: string; profile: string; tied: boolean };
type Session = {
  start: string;
  end: string;
  profile: string;
  seconds: number;
  plays: number;
  tied: boolean;
  evidence: string;
  openerEvidence: string;
};
type Openers = {
  minutes: number;
  tracks: number;
  gap: number;
  total: number;
  distinct: number;
  ambiguous: number;
  wins: number;
  ties: number;
  evidence: Handle;
  ranking: (Song & { count: number; share: number; sessions: Session[] })[];
};
type FirstReport = ListeningStats & {
  milestones: {
    unit: "plays" | "seconds";
    target: number;
    before: number;
    after: number;
    song: Play | null;
  }[];
  months: {
    month: string;
    partial: boolean;
    available: boolean;
    first: Play | null;
  }[];
  filtered: boolean;
  openers: Openers;
};

const fmt = (n: number) => n.toLocaleString("en-GB");
const stamp = (v: string) => formatDate(v, true);
const monthName = (month: string) =>
  new Date(month + "-01").toLocaleString("en-GB", {
    timeZone: "UTC",
    month: "short",
    year: "numeric",
  });
function Art({ image }: { image: string | null }) {
  return (
    <span className="f-art" aria-hidden="true">
      {image && (
        <img
          alt=""
          key={image}
          loading="lazy"
          src={"/api/art/" + encodeURIComponent(image)}
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
function Proof({
  id,
  inspect,
  children,
}: {
  id: Handle;
  inspect: Inspect;
  children: React.ReactNode;
}) {
  return (
    <button
      className="ink-link"
      disabled={!id}
      onClick={() => id && inspect(id)}
    >
      {children}
      {id && " ↗"}
    </button>
  );
}
function SongInfo({ song }: { song: Song }) {
  return (
    <span className="f-song">
      <Art image={song.image} />
      <span>
        <b>{song.track}</b>
        <small>{song.artist}</small>
      </span>
    </span>
  );
}
const shift = (value: number) =>
  value === 0
    ? "Unchanged"
    : Math.abs(value) +
      (Math.abs(value) === 1 ? " year" : " years") +
      (value < 0 ? " younger" : " older");
export function Age({ data: d, inspect }: Props<AgeReport>) {
  const [chosen, setChosen] = useState("");
  const month =
    d.months.find((m) => m.month === chosen) ??
    [...d.months].reverse().find((m) => m.count > 0) ??
    d.months.at(-1);
  const max = Math.max(1, ...d.months.map((m) => m.value || 0));
  const prev = d.months[d.months.indexOf(month!) - 1];
  return (
    <div className="foundations">
      <div className="f-pair">
        <section className="f-feature f-age">
          <span className="eyebrow">The music age calculation</span>
          <h2>
            {d.value == null ? (
              "Waiting for dated music"
            ) : (
              <>
                16 + {d.year} − {d.median} = <em>{d.value}</em>
              </>
            )}
          </h2>
          <p>
            Imagine you were 16 when the music at the middle of your listening
            history came out. Add the years since that release to get your music
            age at the end of the selected period.
          </p>
          <p>
            Every dated play gets a vote. We sort the release years and take the
            lower middle when there are two. Missing, invalid and future release
            years are excluded.
          </p>
          <div className="f-actions">
            <Proof inspect={inspect} id={d.evidence}>
              {count(d.count, "dated play")}
            </Proof>
            <Proof inspect={inspect} id={d.excludedEvidence}>
              {fmt(d.excluded)} excluded
            </Proof>
          </div>
        </section>
        <section className="panel f-trend">
          <h2>Age by month</h2>
          <p>Pick a bar to see which records shaped that month.</p>
          <div className="age-bars">
            {d.months.map((m) => (
              <button
                key={m.month}
                aria-pressed={month === m}
                aria-label={
                  monthName(m.month) + ", " + (m.value ?? "no estimate")
                }
                onClick={() => setChosen(m.month)}
              >
                <b>{m.value ?? "–"}</b>
                <i
                  style={{
                    height: Math.max(1, ((m.value || 0) / max) * 102) + "px",
                  }}
                />
                <span>{monthName(m.month).slice(0, 3)}</span>
                <small>{m.year}</small>
              </button>
            ))}
          </div>
        </section>
      </div>
      {month && (
        <section className="panel" aria-live="polite">
          <div className="section-head">
            <h2>
              {monthName(month.month)} ·{" "}
              {month.value == null ? "No estimate" : "Music age " + month.value}
            </h2>
            <Proof id={month.evidence} inspect={inspect}>
              {count(month.count, "dated play")}
            </Proof>
          </div>
          <p>
            {month.median ? "Median release year " + month.median + " · " : ""}
            {fmt(month.excluded)} excluded
            {month.value != null && prev?.value != null
              ? " · " +
                shift(month.value - prev.value) +
                " compared with " +
                monthName(prev.month)
              : ""}
          </p>
          {month.drivers.length > 0 && (
            <>
              <h3>What if you skipped one album?</h3>
              <p>
                Here’s how much your age would change without each of these
                releases. Select a record to see its plays.
              </p>
              <div className="f-cards">
                {month.drivers.map((r, i) => (
                  <button key={i} onClick={() => inspect(r.evidence)}>
                    <span className="f-song">
                      <Art image={r.image} />
                      <span>
                        <b>{r.album}</b>
                        <small>
                          {r.artist} · {r.release}
                        </small>
                      </span>
                    </span>
                    <span>
                      {playCount(r.plays)} ·{" "}
                      <b>
                        {r.impact == null ? "No estimate" : shift(r.impact)}
                      </b>{" "}
                      ↗
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Breakdown({
  title,
  groups,
  inspect,
}: {
  title: string;
  groups: Split[];
  inspect: Inspect;
}) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      <p>Selected plays in plum, excluded plays in peach.</p>
      {groups.map((g) => (
        <div className="f-break" key={g.label}>
          <div className="section-head">
            <b>{g.label}</b>
            <span>
              {fmt(g.visible)} of {fmt(g.total)}
            </span>
          </div>
          <div className="f-meter">
            <span style={{ width: (100 * g.visible) / g.total + "%" }} />
          </div>
          <Proof inspect={inspect} id={g.evidence}>
            {fmt(g.excluded)} excluded
          </Proof>
        </div>
      ))}
    </section>
  );
}
export function Counts({ data: d, inspect }: Props<CountReport>) {
  const omittedYears = d.byYear.filter((y) => y.excluded > 0);
  const onlyYears =
    omittedYears.length && omittedYears.every((y) => y.total === y.excluded);
  return (
    <div className="foundations">
      <div className="f-pair">
        <section className="f-feature">
          <span className="eyebrow">Where did my plays go?</span>
          <h2>
            {fmt(d.visible)} of {fmt(d.total)}
          </h2>
          <p>
            {d.visible === d.total
              ? "All saved plays are visible."
              : onlyYears && omittedYears.length <= 3
                ? "The other " +
                  playCount(d.total - d.visible) +
                  (d.total - d.visible === 1 ? " was" : " were") +
                  " in " +
                  omittedYears.map((y) => y.label).join(", ") +
                  "."
                : d.profile < d.total
                  ? "Your listener selection accounts for " +
                    playCount(d.profile) +
                    " across all years. The breakdown shows what the other filters removed."
                  : "These filters leave out " +
                    playCount(d.total - d.visible) +
                    " from your saved history."}
          </p>
          <div className="f-meter">
            <span style={{ width: (100 * d.visible) / (d.total || 1) + "%" }} />
          </div>
          <div className="f-actions">
            <Proof inspect={inspect} id={d.evidence}>
              {count(d.visible, "selected play")}
            </Proof>
            <b>{fmt(d.total - d.visible)} outside this view</b>
          </div>
        </section>
        <section className="panel">
          <h2>Follow the filters</h2>
          <p>
            Each play drops out at most once. Open a row to check exactly which
            plays it removed.
          </p>
          {!d.stages.length && <p>All recorded plays are included.</p>}
          {d.stages.map((s) => (
            <button
              className="f-step"
              key={s.label}
              disabled={!s.evidence}
              onClick={() => s.evidence && inspect(s.evidence)}
            >
              <span>
                <b>{s.label}</b>
                <small>
                  {fmt(s.before)} → {playCount(s.after)}
                </small>
              </span>
              <strong>
                −{fmt(s.removed)} {s.evidence && "↗"}
              </strong>
            </button>
          ))}
        </section>
      </div>
      {d.archive?.archived > 0 && (
        <section className="panel archive-breakdown">
          <h2>Where these plays came from</h2>
          <ArchiveSummary archive={d.archive} />
          <div className="f-actions">
            {d.archive.importedEvidence && (
              <Proof id={d.archive.importedEvidence} inspect={inspect}>
                {fmt(d.archive.imported)} from the latest import
              </Proof>
            )}
            {d.archive.relinkedEvidence && (
              <Proof id={d.archive.relinkedEvidence} inspect={inspect}>
                {fmt(d.archive.relinked)} matched to current albums
              </Proof>
            )}
            {d.archive.groupedEvidence && (
              <Proof id={d.archive.groupedEvidence} inspect={inspect}>
                {fmt(d.archive.grouped || 0)} manually corrected
              </Proof>
            )}
            {d.archive.originalEvidence && (
              <Proof id={d.archive.originalEvidence} inspect={inspect}>
                {fmt(
                  d.archive.archived -
                    d.archive.relinked -
                    (d.archive.grouped || 0),
                )}{" "}
                with original album details
              </Proof>
            )}
          </div>
        </section>
      )}
      <details className="panel data-note">
        <summary>Still missing something?</summary>
        <p>
          These counts start with plays already saved in Wrapped. A partial
          import or a profile that hasn’t synced can leave gaps. Compare each
          profile’s first and last saved dates below.{" "}
          {d.lastSyncedAt
            ? "Last successful history refresh · " +
              formatDate(new Date(d.lastSyncedAt).toISOString(), true)
            : d.lastSyncedAt === null
              ? "No successful history refresh recorded yet."
              : ""}
        </p>
        <ul>
          {d.byProfile.map((p) => (
            <li key={p.label}>
              <b>{p.label}</b> · {p.first && formatDate(p.first)} –{" "}
              {p.last && formatDate(p.last)}
            </li>
          ))}
        </ul>
      </details>
      <div className="f-pair">
        <Breakdown title="By profile" groups={d.byProfile} inspect={inspect} />
        <Breakdown title="By year" groups={d.byYear} inspect={inspect} />
      </div>
    </div>
  );
}

function Starts({
  data: d,
  inspect,
  setOptions,
}: Pick<Props<Openers>, "data" | "inspect" | "setOptions">) {
  const leader = d.ranking[0];
  return (
    <>
      <div className="f-pair">
        <section className="f-feature f-start">
          <span className="eyebrow">
            Most frequent opening song · estimated
          </span>
          {leader ? (
            <>
              <div className="f-trophy">
                <Art image={leader.image} />
                <div>
                  <h2>{leader.track}</h2>
                  <p>{leader.artist}</p>
                </div>
              </div>
              <p>
                Opened{" "}
                <b>
                  {d.wins} of {fmt(d.total)}
                </b>{" "}
                long sessions ({(100 * leader.share).toFixed(1)}%).{" "}
                {d.ties > 1
                  ? d.ties + " songs tied for first place."
                  : fmt(d.distinct) + " different songs opened a session."}
              </p>
              <div className="f-actions">
                <Proof id={leader.evidence} inspect={inspect}>
                  Winning starts
                </Proof>
                <Proof id={d.evidence} inspect={inspect}>
                  All starts
                </Proof>
              </div>
            </>
          ) : (
            <>
              <h2>No qualifying sessions</h2>
              <p>Try a shorter minimum or a wider listening period.</p>
            </>
          )}
        </section>
        <section className="panel">
          <h2>What counts as long?</h2>
          <form
            className="f-limits"
            key={[d.minutes, d.tracks, d.gap].join("-")}
            onSubmit={(e) => {
              e.preventDefault();
              setOptions(
                Object.fromEntries(new FormData(e.currentTarget)) as Filters,
              );
            }}
          >
            <label>
              Min. minutes
              <input
                type="number"
                required
                min={1}
                max={1440}
                name="sessionMinutes"
                defaultValue={d.minutes}
              />
            </label>
            <label>
              Min. plays
              <input
                type="number"
                required
                min={1}
                max={1000}
                name="sessionTracks"
                defaultValue={d.tracks}
              />
            </label>
            <label>
              Max. gap (s)
              <input
                type="number"
                required
                min={0}
                max={3600}
                name="sessionGap"
                defaultValue={d.gap}
              />
            </label>
            <button className="ink-link">Apply</button>
          </form>
          <p>
            Sessions are estimated per listener and room when known. Only the
            opening play must match your filters. The full sequence can cross
            midnight or continue beyond the selected period.
          </p>
          <p>
            Listening time excludes gaps and counts overlaps once. A missing
            duration breaks the sequence. When songs start at the same time we
            leave that opening out of the ranking.
            {d.ambiguous > 0 &&
              " We left out " +
                count(d.ambiguous, "unclear opening") +
                " here."}
          </p>
        </section>
      </div>
      {leader && (
        <section className="panel f-sessions">
          <h2>Long-session openers</h2>
          <p>
            Expand a song to inspect the first play or follow the entire
            session.
          </p>
          {d.ranking.map((r, i) => (
            <details key={r.trackId}>
              <summary>
                <span className="f-rank">
                  {d.ranking.findIndex((s) => s.count === r.count) + 1}.
                </span>
                <SongInfo song={r} />
                <span>
                  <b>{fmt(r.count)}×</b>
                  <small>{(100 * r.share).toFixed(1)}%</small>
                </span>
              </summary>
              <Proof id={r.evidence} inspect={inspect}>
                Opening plays · {r.track}
              </Proof>
              {r.sessions.map((s) => (
                <div className="f-sequence" key={s.evidence}>
                  <div>
                    <b>
                      {stamp(s.start)} · {s.profile}
                    </b>
                    <small>
                      Until {stamp(s.end)} · {elapsed(s.seconds)} listened
                      {s.tied ? " · Tied start" : ""}
                    </small>
                  </div>
                  <div className="f-actions">
                    <Proof id={s.openerEvidence} inspect={inspect}>
                      Opener
                    </Proof>
                    <Proof id={s.evidence} inspect={inspect}>
                      Session · {s.plays} plays
                    </Proof>
                  </div>
                </div>
              ))}
            </details>
          ))}
        </section>
      )}
    </>
  );
}
export function Firsts({ data: d, inspect, setOptions }: Props<FirstReport>) {
  const [hours, setHours] = useState(false);
  const show = (v: number) => (hours ? elapsed(v) : fmt(v));
  return (
    <div className="foundations">
      <Starts data={d.openers} inspect={inspect} setOptions={setOptions} />
      <section className="panel">
        <h2>First song of each month</h2>
        <p>
          {d.filtered ? "First matching play" : "First recorded play"} in{" "}
          {timeZone}. A partial month covers only part of the calendar. Tied
          starts use a stable play ID.
        </p>
        <div className="f-cards">
          {d.months.map(({ month, first, partial, available }) => (
            <button
              key={month}
              disabled={!first}
              onClick={() => first && inspect(first.evidence)}
            >
              <span className="eyebrow">
                {monthName(month)}
                {partial && " · Partial"}
              </span>
              {first ? (
                <>
                  <SongInfo song={first} />
                  <small>
                    {stamp(first.at)} · {first.profile}
                    {first.tied && " · Tied start"} ↗
                  </small>
                </>
              ) : (
                <span>
                  {available
                    ? "No recorded plays match"
                    : "History unavailable"}
                </span>
              )}
            </button>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="section-head">
          <h2>Milestone tracks</h2>
          <div className="seg">
            <button aria-pressed={!hours} onClick={() => setHours(false)}>
              Plays
            </button>
            <button aria-pressed={hours} onClick={() => setHours(true)}>
              Hours
            </button>
          </div>
        </div>
        <p>
          {hours
            ? "Recorded time before and after the crossing track. " +
              fmt(d.plays - d.known) +
              " plays lack a duration."
            : "Play counts before and after each milestone."}{" "}
          Totals start at the beginning of this selection.
        </p>
        <div className="f-cards">
          {d.milestones
            .filter((m) => m.unit === (hours ? "seconds" : "plays"))
            .map(({ target, before, after, song }) => (
              <button
                key={target}
                disabled={!song}
                onClick={() => song && inspect(song.evidence)}
              >
                <span className="eyebrow">
                  {hours ? "Hour " + fmt(target / 3600) : "Play " + fmt(target)}
                </span>
                {song ? (
                  <>
                    <SongInfo song={song} />
                    <small>
                      {stamp(song.at)} · {song.profile}
                      {song.tied && " · Tied start"}
                    </small>
                    <b>
                      {show(before)} → {show(after)} ↗
                    </b>
                  </>
                ) : (
                  <>
                    <progress
                      value={after}
                      max={target}
                      aria-label="Milestone progress"
                    />
                    <span>
                      {show(target - after)} {hours ? "" : "plays "}to go
                    </span>
                  </>
                )}
              </button>
            ))}
        </div>
      </section>
    </div>
  );
}
