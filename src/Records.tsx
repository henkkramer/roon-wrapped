import type { CSSProperties, ReactNode } from "react";
import { formatDate as stamp } from "./timezone";
import { count, playCount as plays } from "./format";
import "./records.css";

type Handle = string | null;
type Options = Record<string, string>;
type Inspect = (key: string) => void;
type Change = (updates: Options) => void;
type Actions = { setOptions: Change; inspect: Inspect };
type Page = { page: number; pages: number; total: number };
type CalendarDay = { day: string } & (
  | { state: "outside" | "empty" | "unknown" }
  | {
      state: "played";
      count: number;
      album: string;
      artist: string;
      image: string | null;
      top: number;
      ties: number;
      evidence: string;
    }
);
type Calendar = {
  month: string;
  previous: string | null;
  next: string | null;
  days: CalendarDay[];
  offset: number;
  active: number;
  plays: number;
  evidence: Handle;
};
type Choice = {
  id: string;
  label: string;
  artist: string;
  image: string | null;
  count: number;
  verified: boolean;
  complete?: number;
};
type Picker = Page & { search: string; selected?: string; items: Choice[] };
type Point = { at: string; track: string; profile: string; evidence: string };
type Artist = Choice & {
  evidence: string;
  first: Point;
  favorite: { title: string; count: number; tied: boolean; evidence: string };
  tied: boolean;
  peak: { month: string; count: number; ties: number; evidence: string };
  gap: { seconds: number; before: Point; after: Point } | null;
  albums: {
    id: string;
    label: string;
    count: number;
    image: string | null;
    evidence: string;
  }[];
};
type Forgotten = Page & {
  through: string;
  earliest?: string;
  threshold: string;
  cutoff: number;
  items: {
    id: string;
    track: string;
    artist: string;
    image: string | null;
    count: number;
    last: string;
    days: number;
    months: number;
    evidence: string;
  }[];
};
type Discoveries = Page & {
  canExpand: boolean;
  followup: number;
  cohort?: string;
  cohorts: {
    month: string;
    total: number;
    known: number;
    pending: number;
    returned: number;
    evidence: string;
  }[];
  items: {
    artist: string;
    track: string;
    day: string;
    image: string | null;
    again?: string;
    by: string;
    againBy?: string;
    deadline: string;
    status: "pending" | "returned" | "unseen";
    evidence: string;
  }[];
};
type Album = Choice & {
  evidence: string;
  unmatched: number;
  unmatchedEvidence: Handle;
};
type RunSummary = { completedOnly: boolean; editions: number; runs: number };
type Attempt = {
  at: string;
  profile: string;
  unknownRoom: boolean;
  matched: number;
  reason:
    | "tie"
    | "duration"
    | "filter"
    | "end"
    | "gap"
    | "album"
    | "edition"
    | "order"
    | "repeat";
  actual?: number;
  gap?: number;
  entries: number;
  evidence: string;
};
type Journey = {
  source: string;
  verified: string;
  expected: number;
  heard: number;
  complete: number;
  uncertain: number;
  evidence: Handle;
  unknownRoom: boolean;
  short: number;
  attempts: Attempt[];
  runs: {
    at: string;
    profile: string;
    evidence: string;
    unknownRoom: boolean;
    short: boolean;
  }[];
  tracks: {
    disc: number;
    number: number;
    title: string;
    trackId: string;
    count: number;
    stops: number;
    evidence: Handle;
    stopEvidence: Handle;
  }[];
};
type Result = { asOf: string; listener: string } & (
  | { panel: "calendar"; calendar: Calendar | null }
  | { panel: "artist"; artist: { picker: Picker; artist?: Artist } }
  | { panel: "forgotten"; forgotten: Forgotten }
  | { panel: "discoveries"; discoveries: Discoveries }
  | {
      panel: "journeys";
      journeys: {
        picker: Picker;
        summary: RunSummary;
        album?: Album;
        journey?: Journey;
      };
    }
);
type Props = Actions & { data: Result; options: Options; change: Change };
const panels = [
  ["calendar", "Cover calendar", "What played each day?"],
  ["artist", "Artist deep dives", "Which songs stood out?"],
  ["forgotten", "Forgotten favorites", "Which songs fell out of rotation?"],
  [
    "discoveries",
    "Discoveries that stuck",
    "Which new artists got a second listen?",
  ],
  ["journeys", "Album journeys", "Did the whole tracklist play in order?"],
];
const num = (n: number) => n.toLocaleString("en-GB");
const trackPlays = (n: number) => count(n, "track play");
const runs = (n: number) =>
  "Played in order " +
  (n === 1 ? "once" : n === 2 ? "twice" : num(n) + " times");
const month = (s: string) =>
  new Date(s + "-01").toLocaleString("en-GB", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });
function interval(seconds: number) {
  const days = Math.floor(seconds / 86400),
    hours = Math.floor(seconds / 3600) % 24;
  if (days) return num(days) + (days === 1 ? " day " : " days ") + hours + "h";
  if (hours) return hours + "h " + Math.floor((seconds % 3600) / 60) + "m";
  return Math.floor(seconds / 60) + "m " + Math.floor(seconds % 60) + "s";
}
function Cover({ image, title }: { image?: string | null; title: string }) {
  const hash = Array.from(title).reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) >>> 0,
    0,
  );
  return (
    <span
      aria-hidden="true"
      className="rr-cover"
      style={{ "--h": hash % 360 } as CSSProperties}
    >
      {image && (
        <img
          key={image}
          alt=""
          loading="lazy"
          src={"/api/art/" + encodeURIComponent(image)}
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
function Proof({
  inspect,
  id,
  children,
}: {
  inspect: Inspect;
  id: Handle;
  children: ReactNode;
}) {
  return id ? (
    <button type="button" className="rr-proof" onClick={() => inspect(id)}>
      {children} ↗
    </button>
  ) : (
    <span>{children}</span>
  );
}
function Pager({
  page,
  pages,
  setOptions,
}: {
  page: number;
  pages: number;
  setOptions: Change;
}) {
  const go = (n: number) =>
    setOptions({ recordPage: String(n), artistId: "", albumId: "" });
  return pages <= 1 ? null : (
    <div className="rr-pager">
      <button type="button" disabled={page <= 1} onClick={() => go(page - 1)}>
        ← Previous
      </button>
      <span>
        {page} / {pages}
      </span>
      <button
        type="button"
        disabled={page >= pages}
        onClick={() => go(page + 1)}
      >
        Next →
      </button>
    </div>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="rr-empty">{children}</p>;
}
function CalendarView({
  value: c,
  setOptions,
  inspect,
}: Actions & { value: Calendar | null }) {
  if (!c) return <Empty>There are no calendar dates in this selection.</Empty>;
  return (
    <section className="rr-calendar" aria-labelledby="rr-calendar-title">
      <div className="rr-calendar-head">
        <div>
          <div className="rr-kicker">Cover calendar</div>
          <h2 id="rr-calendar-title">{month(c.month)}</h2>
        </div>
        <div className="rr-calendar-total">
          <Proof inspect={inspect} id={c.evidence}>
            {plays(c.plays)}
          </Proof>{" "}
          · {c.active} {c.active === 1 ? "day" : "days"} with music
        </div>
        <div className="rr-arrows">
          <button
            type="button"
            aria-label="Previous month"
            disabled={!c.previous}
            onClick={() => setOptions({ calendarMonth: c.previous! })}
          >
            ←
          </button>
          <button
            type="button"
            aria-label="Next month"
            disabled={!c.next}
            onClick={() => setOptions({ calendarMonth: c.next! })}
          >
            →
          </button>
        </div>
      </div>
      <p>
        Each cover shows the album with the most track plays that day. Choose a
        date to see all its plays. A star marks a tie, with the first title
        alphabetically shown.
      </p>
      <div className="rr-grid" aria-label="Daily soundtracks" role="group">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
          <span className="rr-weekday" key={day}>
            {day}
          </span>
        ))}
        {Array.from({ length: c.offset }, (_, i) => (
          <span aria-hidden="true" key={i} />
        ))}
        {c.days.map((day) => {
          const date = stamp(day.day),
            number = Number(day.day.slice(-2));
          if (day.state !== "played") {
            const text =
              date +
              " · " +
              {
                outside: "Outside selection",
                unknown: "History unavailable",
                empty: "No matching plays",
              }[day.state];
            return (
              <span
                key={day.day}
                role="img"
                aria-label={text}
                title={text}
                className={"rr-date rr-" + day.state}
              >
                <b>{number}</b>
                {day.state === "unknown" && <i>?</i>}
              </span>
            );
          }
          const label =
            date +
            " · " +
            day.album +
            " by " +
            day.artist +
            " · " +
            trackPlays(day.top) +
            (day.ties > 1 ? " · " + day.ties + " albums tied" : "") +
            " · See all " +
            plays(day.count);
          return (
            <button
              type="button"
              className="rr-date rr-active-day"
              key={day.day}
              title={label}
              aria-label={label}
              onClick={() => inspect(day.evidence)}
            >
              <Cover image={day.image} title={day.album} />
              <b>{number}</b>
              {day.ties > 1 && <i>★</i>}
              <span className="rr-caption">
                {day.album}
                <span>See all {plays(day.count)} ↗</span>
              </span>
            </button>
          );
        })}
      </div>
      <p>
        Blank dates have no matching plays. A question mark means no history is
        available yet. Faded dates are outside your selection.
      </p>
    </section>
  );
}
function Catalog({
  picker: p,
  albums = false,
  setOptions,
  children,
}: {
  picker: Picker;
  albums?: boolean;
  setOptions: Change;
  children: ReactNode;
}) {
  const id = albums ? "albumId" : "artistId";
  const label = albums ? "Search albums or artists" : "Search artists";
  const query = (recordSearch: string) =>
    setOptions({ recordSearch, recordPage: "", [id]: "" });
  return (
    <div className="rr-columns">
      <section
        className="rr-box rr-catalog"
        aria-label={albums ? "Album editions" : "Artist selection"}
      >
        <form
          className="rr-search"
          key={p.search}
          onSubmit={(e) => {
            e.preventDefault();
            query(String(new FormData(e.currentTarget).get("q") || "").trim());
          }}
        >
          <input
            type="search"
            name="q"
            maxLength={120}
            defaultValue={p.search}
            placeholder={label}
            aria-label={label}
          />
          <button type="submit">Find</button>
        </form>
        <div className="rr-summary">
          <span>
            {num(p.total)} {albums ? "edition" : "artist"}
            {p.total === 1 ? "" : "s"}
          </span>
          {p.search && (
            <button
              type="button"
              className="rr-proof"
              onClick={() => query("")}
            >
              Clear search ×
            </button>
          )}
        </div>
        {p.items.map((item) => (
          <button
            type="button"
            className="rr-row"
            key={item.id}
            aria-pressed={p.selected === item.id}
            onClick={() => setOptions({ [id]: item.id })}
          >
            <Cover image={item.image} title={item.label} />
            <span>
              <strong>{item.label}</strong>
              <small>
                {albums && item.artist + " · "}
                {trackPlays(item.count)}
                {item.verified && " · Tracklist matched"}
                {!!item.complete && " · " + runs(item.complete)}
              </small>
            </span>
          </button>
        ))}
        <Pager {...p} setOptions={setOptions} />
      </section>
      <div className="rr-detail" aria-live="polite">
        {p.total ? (
          children
        ) : (
          <Empty>
            No matches in this selection. Try another name, profile or date
            range.
          </Empty>
        )}
      </div>
    </div>
  );
}
function Featured({
  item,
  inspect,
  caption,
}: {
  item: Artist | Album;
  inspect: Inspect;
  caption: string;
}) {
  return (
    <div className="rr-featured">
      <Cover image={item.image} title={item.label} />
      <div>
        <div className="rr-kicker">{caption}</div>
        <h2>{item.label}</h2>
        <Proof inspect={inspect} id={item.evidence}>
          {trackPlays(item.count)} in this selection
        </Proof>
      </div>
    </div>
  );
}
function ArtistView({
  value: a,
  inspect,
}: {
  value: Artist;
  inspect: Inspect;
}) {
  return (
    <>
      <Featured item={a} inspect={inspect} caption="Artist deep dive" />
      <section className="rr-box">
        <div className="rr-kicker">In this selection</div>
        <h3>
          {a.favorite.tied ? "Joint most played" : "Most played"} ·{" "}
          <Proof id={a.favorite.evidence} inspect={inspect}>
            {a.favorite.title} · {plays(a.favorite.count)}
          </Proof>
        </h3>
        <p>
          Biggest month ·{" "}
          <Proof id={a.peak.evidence} inspect={inspect}>
            {month(a.peak.month)} with {plays(a.peak.count)}
          </Proof>
          {a.peak.ties > 1 &&
            " · " + a.peak.ties + " months tied, earliest shown"}
        </p>
        <div className="rr-favorites">
          {a.albums.map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => inspect(item.evidence)}
            >
              <Cover image={item.image} title={item.label} />
              <strong>{item.label}</strong>
              <small>{trackPlays(item.count)} ↗</small>
            </button>
          ))}
        </div>
      </section>
      <section className="rr-box rr-history">
        <h3>Across the selected listeners’ full history</h3>
        <p>
          First appeared in your saved history ·{" "}
          <Proof id={a.first.evidence} inspect={inspect}>
            {a.first.track} · {a.first.profile} · {stamp(a.first.at, true)}
          </Proof>
          {a.tied && " · Same-time starts, one shown"}
        </p>
        {a.gap ? (
          <>
            <p>
              Longest interval between recorded plays ·{" "}
              <strong>{interval(a.gap.seconds)}</strong>
            </p>
            <div className="rr-endpoints">
              <Proof id={a.gap.before.evidence} inspect={inspect}>
                {a.gap.before.track} · {stamp(a.gap.before.at, true)}
              </Proof>
              <Proof id={a.gap.after.evidence} inspect={inspect}>
                {a.gap.after.track} · {stamp(a.gap.after.at, true)}
              </Proof>
            </div>
          </>
        ) : (
          <p>
            One recorded play so far. A second one will reveal the interval.
          </p>
        )}
      </section>
    </>
  );
}

function ForgottenView({
  value: v,
  inspect,
  setOptions,
  listener,
}: Actions & { value: Forgotten; listener: string }) {
  const favorite = v.items[0];
  return (
    <section className="rr-box">
      <div className="rr-heading">
        <div>
          <div className="rr-kicker">
            {num(v.total)} matching {v.total === 1 ? "song" : "songs"}
          </div>
          <h2>Forgotten favorites</h2>
        </div>
        <label>
          At least{" "}
          <select
            value={v.cutoff}
            aria-label="Months away"
            onChange={(e) =>
              setOptions({ cutoff: e.target.value, recordPage: "" })
            }
          >
            {[1, 3, 6, 9, 12, 18, 24].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "month" : "months"}
              </option>
            ))}
          </select>{" "}
          away
        </label>
      </div>
      <p>
        {listener} · All saved plays through {stamp(v.through)}
      </p>
      {favorite ? (
        <p className="rr-lead">
          <strong>
            {listener} played “{favorite.track}” {num(favorite.count)} times.
            It’s been {favorite.months}{" "}
            {favorite.months === 1 ? "month" : "months"} since the last play.
          </strong>
        </p>
      ) : (
        <Empty>
          {v.earliest
            ? "No songs played at least three times have been away that long."
            : "No recorded history is available through this date."}
          {!!v.earliest && v.cutoff > 1 && (
            <>
              {" "}
              <button
                className="rr-proof"
                onClick={() => setOptions({ cutoff: "1", recordPage: "" })}
              >
                Try one month
              </button>
            </>
          )}
        </Empty>
      )}
      <details className="rr-how">
        <summary>How we found these songs</summary>
        <p>
          We looked for at least three plays and a last play on or before{" "}
          {stamp(v.threshold)}. A later play anywhere in the listener’s history
          through {stamp(v.through)} rules a song out, even with other filters
          applied. Missing history can make gaps look longer.
        </p>
      </details>
      {v.items.map((item) => (
        <button
          type="button"
          className="rr-row"
          key={item.id}
          onClick={() => inspect(item.evidence)}
        >
          <Cover image={item.image} title={item.track} />
          <span>
            <strong>{item.track}</strong>
            <small>
              {item.artist} · {plays(item.count)}
            </small>
          </span>
          <span className="rr-right">
            <strong>{num(item.days)} days away</strong>
            <small>Last played {stamp(item.last)} ↗</small>
          </span>
        </button>
      ))}
      <Pager {...v} setOptions={setOptions} />
    </section>
  );
}
function DiscoveriesView({
  value: v,
  setOptions,
  inspect,
  asOf,
  listener,
  change,
}: Actions & {
  value: Discoveries;
  asOf: string;
  listener: string;
  change: Change;
}) {
  const current = v.cohorts.find((g) => g.month === v.cohort);
  return (
    <section className="rr-box">
      <div className="rr-heading">
        <h2>Discoveries that stuck</h2>
        <label>
          Returned within{" "}
          <select
            value={v.followup}
            aria-label="Follow-up window"
            onChange={(e) =>
              setOptions({ followup: e.target.value, recordPage: "" })
            }
          >
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </select>
        </label>
      </div>
      <p>
        {listener} · We count another play on a later day within {v.followup}{" "}
        days, checking all saved plays through {stamp(asOf)}.
        {listener === "Your household"
          ? " Anyone in the household can be the second listener."
          : ""}
      </p>
      {!current ? (
        <Empty>
          No artists first appeared in this selection.{" "}
          {v.canExpand && (
            <button
              className="rr-proof"
              onClick={() =>
                change({
                  year: "all",
                  from: "",
                  to: "",
                  week: "",
                  month: "",
                  atlasDay: "",
                  atlasWeek: "",
                })
              }
            >
              Check all years
            </button>
          )}
        </Empty>
      ) : (
        <div className="rr-columns rr-cohorts">
          <div className="rr-months" role="group" aria-label="Discovery months">
            {v.cohorts.map((g) => (
              <button
                type="button"
                key={g.month}
                aria-pressed={g.month === v.cohort}
                onClick={() => setOptions({ cohort: g.month, recordPage: "" })}
              >
                <strong>{month(g.month)}</strong>
                <small>
                  {g.returned} of {g.total} played again
                  {g.pending > 0 &&
                    (g.pending === 1
                      ? " · 1 still has time"
                      : " · " + g.pending + " still have time")}
                </small>
                <span className="rr-meter" aria-hidden="true">
                  <span
                    style={{
                      width: (100 * g.returned) / g.total + "%",
                    }}
                  />
                </span>
              </button>
            ))}
          </div>
          <div aria-live="polite">
            <h3>{month(current.month)}</h3>
            <p>
              {listener} discovered{" "}
              <Proof id={current.evidence} inspect={inspect}>
                {current.total} new {current.total === 1 ? "artist" : "artists"}
              </Proof>{" "}
              in {month(current.month)}.{" "}
              {current.returned === 1
                ? "One was"
                : current.returned === 0
                  ? "None were"
                  : current.returned + " were"}{" "}
              played again within {v.followup} days.{" "}
              {current.pending > 0 &&
                (current.pending === 1
                  ? "One still has"
                  : current.pending + " still have") + " time."}
            </p>
            {v.items.map((it) => (
              <button
                type="button"
                className="rr-row"
                key={it.artist}
                onClick={() => inspect(it.evidence)}
              >
                <Cover image={it.image} title={it.artist} />
                <span>
                  <strong>{it.artist}</strong>
                  <small>
                    {it.track} · {it.by} · {stamp(it.day)}
                  </small>
                </span>
                <span className="rr-right">
                  <strong>
                    {it.again
                      ? "Played again by " + it.againBy
                      : it.status === "pending"
                        ? "Still time"
                        : "No return in time"}
                  </strong>
                  <small>
                    {it.again
                      ? stamp(it.again)
                      : "Through " + stamp(it.deadline)}{" "}
                    ↗
                  </small>
                </span>
              </button>
            ))}
            <Pager {...v} setOptions={setOptions} />
          </div>
        </div>
      )}
    </section>
  );
}
function CompletedAlbums({
  summary,
  setOptions,
}: {
  summary: RunSummary;
  setOptions: Change;
}) {
  return (
    <section className="rr-heading rr-completed">
      <div aria-live="polite">
        <h3>
          {num(summary.editions)}{" "}
          {summary.editions === 1 ? "album edition" : "album editions"} played
          in order · {num(summary.runs)} {summary.runs === 1 ? "time" : "times"}
        </h3>
        <small>
          At least two tracks, in order from first to last in one sitting. Short
          plays count too.
        </small>
      </div>
      <label>
        <input
          type="checkbox"
          checked={summary.completedOnly}
          onChange={(e) =>
            setOptions({
              completedOnly: e.target.checked ? "1" : "",
              recordPage: "",
              albumId: "",
            })
          }
        />
        Only albums played in order
      </label>
    </section>
  );
}
function attemptReason(a: Attempt) {
  const n = a.matched + 1;
  switch (a.reason) {
    case "end":
      return (
        "No next entry for this listener and room after track " +
        a.matched +
        "."
      );
    case "filter":
      return (
        "The entry at position " +
        n +
        " falls outside the selected dates or filters."
      );
    case "tie":
      return (
        "Two entries start at the same time at position " +
        n +
        ". We can’t tell which came first."
      );
    case "gap":
      return (
        "There’s a gap of " +
        interval(a.gap!) +
        " after track " +
        a.matched +
        ". We allow up to 60 seconds."
      );
    case "duration":
      return "The entry at position " + n + " has no recorded playing time.";
    case "album":
      return "Another album appears before track " + n + ".";
    case "edition":
      return "The next play is listed under a different edition. We can’t confirm the same tracklist.";
    case "order":
      return (
        "Track " + a.actual + " appears where we expected track " + n + "."
      );
    case "repeat":
      return (
        "Track " +
        a.matched +
        " appears twice in a row where we expected track " +
        n +
        ". It may have repeated, resumed or been logged in two parts."
      );
  }
}
function AttemptRow({
  attempt: a,
  inspect,
  total,
}: {
  attempt: Attempt;
  inspect: Inspect;
  total: number;
}) {
  return (
    <div className="rr-attempt">
      <strong>
        {a.matched} of {total} in order · {stamp(a.at, true)}
      </strong>
      <small>
        {a.profile}
        {a.unknownRoom ? " · Room unknown" : ""}
      </small>
      <p>{attemptReason(a)}</p>
      <Proof id={a.evidence} inspect={inspect}>
        See {num(a.entries)} {a.entries === 1 ? "entry" : "entries"}
      </Proof>
    </div>
  );
}
function JourneyView({
  album,
  journey: j,
  inspect,
}: {
  album: Album;
  journey?: Journey;
  inspect: Inspect;
}) {
  return (
    <>
      <Featured
        item={album}
        inspect={inspect}
        caption={"Album journey · " + album.artist}
      />
      {album.unmatched > 0 && (
        <p>
          The album total includes{" "}
          <Proof id={album.unmatchedEvidence} inspect={inspect}>
            {plays(album.unmatched)}
          </Proof>{" "}
          from other editions. These plays can count toward song totals. An
          ordered run also needs verified track positions.
        </p>
      )}
      {!j ? (
        <section className="rr-box">
          <h3>Tracklist unavailable</h3>
          <p>
            We can’t match the tracklist for this exact edition yet. Open the
            recorded plays above to see the order for yourself.
          </p>
        </section>
      ) : j.expected === 1 ? (
        <section className="rr-box">
          <div className="rr-kicker">Single · Tracklist matched</div>
          <h3>{j.tracks[0].title}</h3>
          <p>
            <Proof id={j.tracks[0].evidence} inspect={inspect}>
              {j.tracks[0].count === 1
                ? "One recorded play"
                : plays(j.tracks[0].count)}
            </Proof>{" "}
            in this selection. Single-track releases stay out of the album
            total.
          </p>
        </section>
      ) : (
        <>
          <section className="rr-box">
            <div className="rr-kicker">
              Tracklist matched{j.source ? " by " + j.source : ""} ·{" "}
              {stamp(j.verified)}
            </div>
            <h3>
              {j.heard === j.expected
                ? "All " + j.expected
                : j.heard + " of " + j.expected}{" "}
              tracks appear in this selection
            </h3>
            <span className="rr-meter" aria-hidden="true">
              <span style={{ width: (100 * j.heard) / j.expected + "%" }} />
            </span>
            <h3>
              {j.complete ? (
                <Proof id={j.evidence} inspect={inspect}>
                  {runs(j.complete)}
                </Proof>
              ) : (
                "We couldn’t confirm all " +
                j.expected +
                " tracks in order in one sitting."
              )}
            </h3>
            {j.complete > 0 && (
              <p>
                Play order alone can’t tell us whether every second was heard.
                {j.unknownRoom && " Room unknown for at least one sequence."}
                {!!j.short &&
                  " " +
                    num(j.short) +
                    (j.short === 1 ? " entry lasted" : " entries lasted") +
                    " less than 10 seconds."}
              </p>
            )}
            {j.runs.length > 0 && (
              <div className="rr-runs">
                {j.complete > j.runs.length && <small>Latest five</small>}
                {j.runs.map((r) => (
                  <Proof inspect={inspect} id={r.evidence} key={r.evidence}>
                    {stamp(r.at, true)} · {r.profile}
                    {r.unknownRoom ? " · Room unknown" : ""}
                    {r.short ? " · Includes a play under 10s" : ""}
                  </Proof>
                ))}
              </div>
            )}
            {j.attempts.length > 0 ? (
              <>
                <h3 className="rr-closest">Closest incomplete sequence</h3>
                <AttemptRow
                  attempt={j.attempts[0]}
                  total={j.expected}
                  inspect={inspect}
                />
                {j.attempts.length > 1 && (
                  <details className="rr-how">
                    <summary>
                      Other incomplete sequences ({j.attempts.length - 1})
                    </summary>
                    {j.attempts.slice(1).map((a, index) => (
                      <AttemptRow
                        key={a.evidence + index}
                        attempt={a}
                        total={j.expected}
                        inspect={inspect}
                      />
                    ))}
                  </details>
                )}
              </>
            ) : (
              !j.complete && (
                <p>
                  Track one has no play in this selection. Try widening the
                  dates or removing a song filter.
                </p>
              )
            )}
            <details className="rr-how">
              <summary>How we check the order</summary>
              <p>
                We start at track one and follow this edition across discs.
                Every play must match the selection, with a recorded duration,
                the same listener and up to 60 seconds between plays. Different
                rooms stay separate. When the room is unknown we group those
                entries together.
              </p>
              <p>
                Short plays count. A repeat, a split entry or another album
                breaks the sequence, even if a filter hides it. Entries starting
                together can’t establish an order.
              </p>
            </details>
          </section>
          <section className="rr-box">
            <h3>Track by track</h3>
            <p>
              A break marks the last matching track before a change in the
              sequence. It doesn’t mean the music stopped. Track numbers below
              show disc and track.
            </p>
            <ol className="rr-tracklist">
              {j.tracks.map((t) => (
                <li key={t.trackId}>
                  <span
                    className="rr-number"
                    aria-label={"Disc " + t.disc + ", track " + t.number}
                  >
                    {t.disc}.{String(t.number).padStart(2, "0")}
                  </span>
                  <span>
                    <strong>{t.title}</strong>
                    <small>
                      <Proof id={t.evidence} inspect={inspect}>
                        {t.count ? plays(t.count) : "No plays in selection"}
                      </Proof>
                    </small>
                  </span>
                  {t.stops > 0 && (
                    <Proof inspect={inspect} id={t.stopEvidence}>
                      {num(t.stops)} {t.stops === 1 ? "break" : "breaks"}
                    </Proof>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </>
  );
}
export default function Records({ data, setOptions, inspect, change }: Props) {
  const actions = { setOptions, inspect };
  return (
    <div className="rr">
      <div role="group" aria-label="Record Room views" className="rr-switch">
        {panels.map(([key, label, hint]) => (
          <button
            aria-label={label}
            type="button"
            key={key}
            aria-pressed={data.panel === key}
            onClick={() =>
              setOptions({
                panel: key,
                recordSearch: "",
                recordPage: "",
                completedOnly: "",
                artistId: "",
                albumId: "",
              })
            }
          >
            {label}
            <small>{hint}</small>
          </button>
        ))}
      </div>
      {data.panel === "calendar" && (
        <CalendarView value={data.calendar} {...actions} />
      )}
      {data.panel === "artist" && (
        <Catalog picker={data.artist.picker} setOptions={setOptions}>
          {data.artist.artist && (
            <ArtistView value={data.artist.artist} inspect={inspect} />
          )}
        </Catalog>
      )}
      {data.panel === "forgotten" && (
        <ForgottenView
          listener={data.listener}
          value={data.forgotten}
          {...actions}
        />
      )}
      {data.panel === "discoveries" && (
        <DiscoveriesView
          change={change}
          listener={data.listener}
          value={data.discoveries}
          {...actions}
          asOf={data.asOf}
        />
      )}
      {data.panel === "journeys" && (
        <>
          <CompletedAlbums
            summary={data.journeys.summary}
            setOptions={setOptions}
          />
          <Catalog picker={data.journeys.picker} albums setOptions={setOptions}>
            {data.journeys.album && (
              <JourneyView
                album={data.journeys.album}
                journey={data.journeys.journey}
                inspect={inspect}
              />
            )}
          </Catalog>
        </>
      )}
    </div>
  );
}
