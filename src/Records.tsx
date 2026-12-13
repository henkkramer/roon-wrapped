import type { CSSProperties, ReactNode } from "react";
import { formatDate as stamp } from "./timezone";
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
    evidence: string;
  }[];
};
type Discoveries = Page & {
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
    deadline: string;
    status: "pending" | "returned" | "unseen";
    evidence: string;
  }[];
};
type Album = Choice & { evidence: string };
type RunSummary = { completedOnly: boolean; editions: number; runs: number };
type Journey = {
  source: string;
  verified: string;
  expected: number;
  heard: number;
  complete: number;
  uncertain: number;
  evidence: Handle;
  runs: { at: string; profile: string; evidence: string }[];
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
type Result = { asOf: string } & (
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
type Props = Actions & { data: Result; options: Options };
const panels = [
  ["calendar", "Cover calendar"],
  ["artist", "Artist deep dives"],
  ["forgotten", "Forgotten favorites"],
  ["discoveries", "Discoveries that stuck"],
  ["journeys", "Album journeys"],
];
const num = (n: number) => n.toLocaleString("en-GB");
const plays = (n: number) => num(n) + (n === 1 ? " play" : " plays");
const runs = (n: number) =>
  num(n) + (n === 1 ? " ordered run" : " ordered runs");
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
        Each cover is the most played album that day. Choose a date for its
        soundtrack. A star marks a tie, with the first title alphabetically
        shown.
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
            plays(day.top) +
            (day.ties > 1 ? " · " + day.ties + " albums tied" : "") +
            " · Open all " +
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
              <span className="rr-caption">{day.album}</span>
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
                {plays(item.count)}
                {item.verified && " · Verified"}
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
          {plays(item.count)} in this selection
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
        <h3>In this selection</h3>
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
              <small>{plays(item.count)} ↗</small>
            </button>
          ))}
        </div>
      </section>
      <section className="rr-box rr-history">
        <h3>Across the selected listeners’ full history</h3>
        <p>
          First recorded song ·{" "}
          <Proof id={a.first.evidence} inspect={inspect}>
            {a.first.track} · {stamp(a.first.at, true)}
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
}: Actions & { value: Forgotten }) {
  return (
    <section className="rr-box">
      <div className="rr-heading">
        <div>
          <div className="rr-kicker">{num(v.total)} matching songs</div>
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
        Three or more recorded plays and last heard on or before{" "}
        {stamp(v.threshold)}. Counts and days away use the selected listeners’
        full history through {stamp(v.through)}, including plays outside the
        current filters. Missing history can make gaps look longer.
      </p>
      {!v.items.length && (
        <Empty>
          {v.earliest
            ? "No songs meet this cutoff. Try a shorter interval."
            : "No recorded history is available through this date."}
        </Empty>
      )}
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
}: Actions & { value: Discoveries; asOf: string }) {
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
        Artists first recorded in this selection. A return means another play on
        a later local date within the window, across the selected listeners’
        full history through {stamp(asOf)}. Pending artists stay out of the
        denominator until they return or the last day ends.
      </p>
      {!current ? (
        <Empty>No artist debuts were recorded in this selection.</Empty>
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
                  {g.known
                    ? g.returned + " / " + g.known + " returned"
                    : "No outcomes yet"}{" "}
                  · {g.pending} pending
                </small>
                <span className="rr-meter" aria-hidden="true">
                  <span
                    style={{
                      width: (g.known ? (100 * g.returned) / g.known : 0) + "%",
                    }}
                  />
                </span>
              </button>
            ))}
          </div>
          <div aria-live="polite">
            <h3>{month(current.month)}</h3>
            <p>
              <Proof id={current.evidence} inspect={inspect}>
                {current.total} {current.total === 1 ? "debut" : "debuts"}
              </Proof>
              {current.known > 0 &&
                " · " +
                  current.returned +
                  " of " +
                  current.known +
                  " known outcomes were returns"}{" "}
              · {current.pending} pending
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
                    {it.track} · {stamp(it.day)}
                  </small>
                </span>
                <span className="rr-right">
                  <strong>
                    {it.again
                      ? "Returned"
                      : it.status === "pending"
                        ? "Pending"
                        : "No return"}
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
          {runs(summary.runs)} across {num(summary.editions)}{" "}
          {summary.editions === 1 ? "edition" : "editions"}
        </h3>
        <small>
          Verified editions with at least two tracks, played from first to last
          in one session.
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
        Completed albums only
      </label>
    </section>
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
      {!j ? (
        <section className="rr-box">
          <h3>Tracklist unavailable</h3>
          <p>
            We need a verified tracklist for this exact edition to measure
            ordered runs and unheard songs. You can still open the recorded
            plays above.
          </p>
        </section>
      ) : (
        <>
          <section className="rr-box">
            <div className="rr-kicker">
              Verified by {j.source} · {stamp(j.verified)}
            </div>
            <h3>
              {j.heard} of {j.expected} tracks heard across selected plays
            </h3>
            <span className="rr-meter" aria-hidden="true">
              <span style={{ width: (100 * j.heard) / j.expected + "%" }} />
            </span>
            <h3>
              <Proof id={j.evidence} inspect={inspect}>
                {j.complete} complete ordered{" "}
                {j.complete === 1 ? "run" : "runs"}
              </Proof>
            </h3>
            <p>
              An ordered run goes from the first track to the last,
              uninterrupted in one estimated session for the same listener and
              known zone. All tracks must match this selection. We allow 60
              seconds between plays. Play order cannot prove every second was
              heard.
            </p>
            {j.uncertain > 0 && (
              <p>
                {j.uncertain} possible{" "}
                {j.uncertain === 1 ? "run was" : "runs were"} excluded for
                uncertain order, missing duration or a selection boundary.
              </p>
            )}
            {j.runs.length > 0 && (
              <div className="rr-runs">
                {j.complete > j.runs.length && <small>Latest five</small>}
                {j.runs.map((r) => (
                  <Proof inspect={inspect} id={r.evidence} key={r.evidence}>
                    {stamp(r.at, true)} · {r.profile}
                  </Proof>
                ))}
              </div>
            )}
          </section>
          <section className="rr-box">
            <h3>Where the sequence ends</h3>
            <p>
              Stops mark the last song in an incomplete run that started on
              track one. Skips, repeats and session breaks can all end a
              sequence. Unheard means no matching play in this selection.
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
                        {t.count ? plays(t.count) : "Unheard"}
                      </Proof>
                    </small>
                  </span>
                  {t.stops > 0 && (
                    <Proof inspect={inspect} id={t.stopEvidence}>
                      {num(t.stops)} {t.stops === 1 ? "stop" : "stops"}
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
export default function Records({ data, setOptions, inspect }: Props) {
  const actions = { setOptions, inspect };
  return (
    <div className="rr">
      <div role="group" aria-label="Record Room views" className="rr-switch">
        {panels.map(([key, label]) => (
          <button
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
        <ForgottenView value={data.forgotten} {...actions} />
      )}
      {data.panel === "discoveries" && (
        <DiscoveriesView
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
