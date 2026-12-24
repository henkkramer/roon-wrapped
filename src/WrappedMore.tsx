import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Proof, type MoreProps } from "./More";
import { count, playCount, elapsed } from "./format";
import { formatDate as date } from "./timezone";
import "./wrapped-more.css";

type Handle = { evidence: string | null; plays: number };
type Song = {
  track: string;
  artist: string;
  album: string;
  image: string | null;
};
type Moment = Song & { at: string; profile: string };
type Item = { title: string; note: string; image: string | null; id: string };
type List = {
  search: string;
  page: number;
  pages: number;
  total: number;
  selected?: string;
  items: Item[];
};
type Choice = {
  name: string;
  by?: string;
  image?: string | null;
  age?: number;
  release?: number;
};
type Question = Handle & {
  answer: number;
  question: string;
  choices: Choice[];
  feedback: string;
  covers?: Choice[];
  clue?: { title: string; number: number }[];
  disc?: number;
  start?: string;
  profile?: string;
  other?: string;
  visitor?: Handle;
  sequence?: Moment[];
};
type Hit = Handle & { title: string };
type Pair = Song & Handle & { left: Moment; right: Moment; distance: number };
type Game = { panel: 92 | 93 | 94 | 95 | 96; deck: string; rounds: Question[] };
type Race = {
  start: string;
  end: string;
  initial: number[];
  steps: (Handle & { at: string; scores: number[]; tracks: string[] })[];
  tied: boolean;
  decisive: number | null;
  finalists: (Song & Handle)[];
  otherTies: (Song & Handle)[];
};
type Details<T> = { detail: (Song & T) | null; list: List };
type Streak = {
  best: number;
  points: (Handle & {
    inside: boolean;
    week: string;
    rank: number;
    tied: boolean;
    winner: (Song & Handle & { ties: number }) | null;
  })[];
};
type People = {
  profiles: string[];
  points: (Handle & {
    date: string;
    scores: number[];
    leader: string | null;
    full: boolean;
    from?: string;
  })[];
};
type Votes = {
  panel: 91;
  year: string;
  years: string[];
  participants: number;
  voted: number;
  chart: (Handle & {
    track: string;
    artist: string;
    image: string | null;
    voteRank: number | null;
    rank: number | null;
    points: number | null;
  })[];
};
type SameDay = {
  panel: 89;
  total: number;
  dates: number;
  months: string[];
  chosen?: string;
  calendar: { date: string; pairs: Pair[] }[];
};
type Report =
  | ({
      panel: 82;
      winners: number;
      profiles: number;
      qualified: number;
    } & Details<
      Handle & {
        surprise: boolean;
        split: (Handle & {
          profile: string;
          rank: number | null;
          tied?: boolean;
        })[];
      }
    >)
  | { panel: 83; race: Race | null }
  | {
      panel: 84;
      list: List;
      artist?: string;
      records: (Song & { release: number | null; top: Hit[]; next: Hit[] })[];
    }
  | {
      panel: 85;
      eligible: number;
      excluded: number;
      known: number;
      best:
        | (Handle & {
            date: string;
            overlap: number;
            ties: number;
            mix: (Handle & { name: string; baseline: number })[];
            sequence: Moment[];
          })
        | null;
    }
  | ({ panel: 86; longest: number; ties: number } & Details<Streak>)
  | ({ panel: 87; checked: number } & Details<{
      profiles: string[];
      finishers: Moment[];
      gap: Handle;
      tracks: (Handle & {
        disc: number;
        number: number;
        title: string;
        profiles: string[];
      })[];
    }>)
  | ({ panel: 88; distinct: number; shared: number } & Details<{
      different: boolean;
      fans: {
        profile: string;
        days: number;
        picks: (Handle & { track: string })[];
      }[];
    }>)
  | SameDay
  | ({ panel: 90; total: number } & Details<People>)
  | Votes
  | Game;

type Actions = Pick<MoreProps<Report>, "inspect" | "setOptions" | "change">;
const Context = createContext<Actions | null>(null);
const useActions = () => useContext(Context)!;
const palette = [
  "#fba886",
  "#82dbca",
  "#c4a4fd",
  "#f3c768",
  "#88bbf3",
  "#f398bc",
  "#bddc88",
];
const color = (i: number) => palette[i % palette.length];
const percent = (part: number, total: number) =>
  ((100 * part) / total).toFixed(1) + "%";
const month = (s: string) => date(s + "-01").replace(/^\d+ /, "");

function Plays({ item, children }: { item: Handle; children?: ReactNode }) {
  return (
    <Proof inspect={useActions().inspect} id={item.evidence}>
      {children ?? playCount(item.plays)}
    </Proof>
  );
}
function Cover({ image }: { image?: string | null }) {
  return (
    <span aria-hidden="true" className="wm-cover">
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
function Lead({
  kicker,
  title,
  subtitle,
  image,
  children,
}: {
  kicker: string;
  title: string;
  subtitle?: ReactNode;
  image?: string | null;
  children?: ReactNode;
}) {
  return (
    <section className="more-hero more-stack">
      <div className="wm-lead">
        {image !== undefined && <Cover image={image} />}
        <div>
          <div className="eyebrow">{kicker}</div>
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}
function Hint({ children }: { children: ReactNode }) {
  return <p className="more-empty">{children}</p>;
}
function Timeline({ items }: { items: Moment[] }) {
  return (
    <ol className="wm-timeline">
      {items.map((r, i) => (
        <li key={i}>
          <Cover image={r.image} />
          <div>
            <b>{r.track}</b> · {r.artist}
            <p className="more-note">
              {date(r.at, true)} · {r.profile} · {r.album}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Browse({
  list,
  title,
  empty,
  children,
}: {
  list: List;
  title: string;
  empty: string;
  children: ReactNode;
}) {
  const { setOptions } = useActions();
  const [query, setQuery] = useState(list.search);
  function filter(q: string) {
    setQuery(q);
    setOptions({ query: q, page: "", pick: "" });
  }
  if (!list.total && !list.search) return <Hint>{empty}</Hint>;
  if (!list.search && list.total === 1) return <>{children}</>;
  return (
    <div className="wm-browser">
      <section className="more-card">
        <form
          className="more-controls"
          onSubmit={(e) => {
            e.preventDefault();
            filter(query);
          }}
        >
          <label>
            {title}
            <input
              type="search"
              maxLength={120}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
          </label>
          <button className="more-button">Find</button>
          {list.search && (
            <button
              className="more-button"
              type="button"
              onClick={() => filter("")}
            >
              Clear
            </button>
          )}
        </form>
        <div className="wm-pick">
          {list.items.map((item) => (
            <button
              key={item.id}
              aria-pressed={item.id === list.selected}
              onClick={() => setOptions({ pick: item.id })}
            >
              <Cover image={item.image} />
              <span>
                <b>{item.title}</b>
                <small>{item.note}</small>
              </span>
            </button>
          ))}
        </div>
        {list.pages > 1 && (
          <div className="wm-line">
            <button
              className="more-button"
              disabled={list.page <= 1}
              onClick={() =>
                setOptions({ page: String(list.page - 1), pick: "" })
              }
            >
              Previous
            </button>
            <span>
              {list.page} / {list.pages}
            </span>
            <button
              className="more-button"
              disabled={list.page >= list.pages}
              onClick={() =>
                setOptions({ page: String(list.page + 1), pick: "" })
              }
            >
              Next
            </button>
          </div>
        )}
      </section>
      <div className="more-stack">
        {list.total ? (
          children
        ) : (
          <Hint>
            No results for “{list.search}”. Clear the search to see everything.
          </Hint>
        )}
      </div>
    </div>
  );
}

function Replay({ race }: { race: Race }) {
  const { initial, steps, finalists, decisive, otherTies } = race;
  const [cursor, setCursor] = useState(steps.length);
  const step = steps[cursor - 1];
  const scores = step?.scores ?? initial;
  const diff = finalists[0].plays - finalists[1].plays;
  const outcome =
    diff === 0
      ? "A tie at the finish"
      : diff === 1
        ? "One play in it"
        : count(diff, "play") + " apart";
  return (
    <div className="more-grid">
      <Lead
        kicker={date(race.start) + " – " + date(race.end)}
        title={
          cursor === steps.length
            ? outcome
            : cursor === 0
              ? "At the start of the week"
              : "Play by play"
        }
        subtitle="Following the two highest totals in your selection."
      >
        {finalists.map((s, i) => (
          <div key={i} className="wm-contender">
            <div className="wm-line">
              <span>
                <b>{s.track}</b> · {s.artist}
              </span>
              <b>{scores[i].toLocaleString("en-GB")}</b>
            </div>
            <div className="wm-bar">
              <span
                style={{
                  background: color(i),
                  width: percent(scores[i], finalists[0].plays),
                }}
              />
            </div>
            <Plays item={s}>All plays of {s.track}</Plays>
          </div>
        ))}
        {!!otherTies.length && (
          <details>
            <summary>
              {count(otherTies.length, "other song")} tied with a finalist
            </summary>
            {otherTies.map((song, i) => (
              <div key={i}>
                <Plays item={song}>
                  {song.track} · {song.artist}
                </Plays>
              </div>
            ))}
          </details>
        )}
      </Lead>
      <section className="more-card more-stack">
        <div>
          <div className="eyebrow">
            Last seven days · {cursor} / {steps.length}
          </div>
          <h3 aria-live="polite">
            {step
              ? step.tracks.join(" + ")
              : steps.length
                ? "Ready to replay"
                : "No changes this week"}
          </h3>
          {step && <Plays item={step}>{date(step.at, true)}</Plays>}
        </div>
        {!!steps.length && (
          <>
            <input
              aria-label="Replay the final week"
              type="range"
              min={0}
              max={steps.length}
              value={cursor}
              onChange={(e) => setCursor(+e.currentTarget.value)}
            />
            <div className="more-controls">
              <button
                className="more-button"
                disabled={!cursor}
                onClick={() => setCursor(0)}
              >
                Restart
              </button>
              <button
                className="more-button"
                disabled={!cursor}
                onClick={() => setCursor(cursor - 1)}
              >
                Back
              </button>
              <button
                className="more-button primary"
                disabled={cursor === steps.length}
                onClick={() => setCursor(cursor + 1)}
              >
                Next play
              </button>
            </div>
          </>
        )}
        {race.tied ? (
          <p>
            The finalists ended level on {playCount(finalists[0].plays)} each.
          </p>
        ) : decisive === null ? (
          <p>
            {finalists[0].track} was already ahead and held the lead throughout
            this window.
          </p>
        ) : (
          <div>
            <p>
              {finalists[0].track} took the lead for good on{" "}
              {date(steps[decisive].at, true)}.
            </p>
            <button
              className="more-button"
              onClick={() => setCursor(decisive + 1)}
            >
              Jump to that moment
            </button>
          </div>
        )}
        <p className="more-note">
          Scores include earlier plays in this selection. Simultaneous starts
          move together. Songs tied on plays are displayed alphabetically.
        </p>
      </section>
    </div>
  );
}

function Mix({ artist, records }: Extract<Report, { panel: 84 }>) {
  const [next, setNext] = useState(false);
  const songs = records.flatMap((r) => (next ? r.next : r.top));
  const contributing = records.filter((r) => !next || r.next.length).length;
  return (
    <>
      <Lead
        kicker={next ? "Disc two · Runners-up" : "Disc one · Greatest hits"}
        title={artist ?? ""}
        subtitle={
          songs.length
            ? count(songs.length, "song") +
              " from " +
              count(contributing, "album")
            : "No runners-up in this selection"
        }
      >
        <div className="more-controls">
          <button
            className="more-button"
            aria-pressed={!next}
            onClick={() => setNext(false)}
          >
            Disc one
          </button>
          <button
            className="more-button"
            aria-pressed={next}
            onClick={() => setNext(true)}
          >
            Disc two
          </button>
        </div>
      </Lead>
      <section className="more-card more-stack">
        {records.map((album, i) => {
          const items = next ? album.next : album.top;
          return (
            <div key={i} className="wm-row">
              <Cover image={album.image} />
              <div className="wm-grow">
                <small>
                  {album.release ?? "Year unknown"} · {album.album}
                </small>
                {items.length ? (
                  items.map((item, k) => (
                    <div key={k} className="wm-line">
                      <b>{item.title}</b>
                      <Plays item={item} />
                    </div>
                  ))
                ) : (
                  <p>No runner-up in this selection.</p>
                )}
              </div>
            </div>
          );
        })}
        <p className="more-note">
          Equal play counts share a place. Disc two takes the next lower count
          on each record. Albums without release years come last.
        </p>
      </section>
    </>
  );
}

function Dots({ detail: d }: { detail: Song & Streak }) {
  const offset = d.points.findIndex((p) => p.inside);
  const [active, setActive] = useState(Math.max(0, offset));
  const point = d.points[active] ?? d.points[0];
  return (
    <>
      <Lead
        title={d.track}
        image={d.image}
        kicker={
          d.best
            ? count(d.best, "consecutive week") + " outside the top five"
            : "No weeks outside the top five"
        }
        subtitle={d.artist + " · " + d.album}
      >
        <div className="wm-dots">
          {d.points.map((p, i) => (
            <button
              type="button"
              key={p.week}
              aria-label={date(p.week) + " · rank " + p.rank}
              title={date(p.week) + " · rank " + p.rank}
              aria-pressed={p === point}
              className={p.inside ? "wm-run" : p.rank <= 5 ? "wm-peak" : ""}
              onClick={() => setActive(i)}
            >
              {i > 0 &&
                Date.parse(p.week) - Date.parse(d.points[i - 1].week) >
                  7 * 86400000 && <span aria-label="Gap">/</span>}
            </button>
          ))}
        </div>
        <p className="more-note">
          Each dot is a week with plays. Mint marks the longest run, peach marks
          the top five and a slash marks a gap.
        </p>
      </Lead>
      <section className="more-card more-stack">
        <div>
          <div className="eyebrow">Week of {date(point.week)}</div>
          <h3>
            {point.tied ? "Joint " : ""}#{point.rank} · {d.track}
          </h3>
          <Plays item={point} />
        </div>
        {point.winner && (
          <div className="wm-row">
            <Cover image={point.winner.image} />
            <div>
              <div className="eyebrow">Number one</div>
              <b>{point.winner.track}</b> · {point.winner.artist}
              <div>
                <Plays item={point.winner}>
                  {point.winner.ties > 1
                    ? "See all " + point.winner.ties + " joint winners"
                    : "View winning plays"}
                </Plays>
              </div>
            </div>
          </div>
        )}
        <p className="more-note">
          Select a mint dot to see that week’s winner. Weeks begin on Monday. We
          use only plays in this selection, including partial weeks. A tie for
          fifth counts as top five.
        </p>
      </section>
    </>
  );
}

function Surprise({
  data,
}: {
  data: Extract<Report, { panel: 82 | 83 | 84 | 85 | 86 }>;
}) {
  switch (data.panel) {
    case 82: {
      const d = data.detail;
      if (data.profiles < 2)
        return (
          <Hint>
            Try a period with plays by at least two profiles so we can compare
            the household with individual charts.
          </Hint>
        );
      return (
        <Browse
          list={data.list}
          title="Find a chart winner"
          empty="No household winners in this selection."
        >
          {d && (
            <>
              <Lead
                title={d.track}
                image={d.image}
                kicker={
                  data.winners > 1
                    ? "Joint household number one"
                    : "Household number one"
                }
                subtitle={
                  <>
                    {d.artist} · <Plays item={d} />
                  </>
                }
              >
                <p>
                  {d.surprise
                    ? "Nobody ranked it first, yet together you took it to the top."
                    : "This one also topped a personal chart."}{" "}
                  {data.winners > 1 &&
                    count(data.qualified, "household winner") +
                      " without a personal win."}
                </p>
                <div className="wm-split">
                  {d.split.map((s, i) => (
                    <span
                      key={s.profile}
                      style={{
                        width: percent(s.plays, d.plays),
                        background: color(i),
                      }}
                    />
                  ))}
                </div>
              </Lead>
              <section className="more-card more-stack">
                {d.split.map((s, i) => (
                  <div className="wm-line" key={s.profile}>
                    <b>
                      <i className="wm-key" style={{ background: color(i) }} />
                      {s.profile}
                    </b>
                    <span>
                      {!s.rank ? (
                        "No recorded plays"
                      ) : (
                        <>
                          {s.tied ? "Joint " : ""}#{s.rank} · <Plays item={s} />
                        </>
                      )}
                    </span>
                  </div>
                ))}
                <p className="more-note">
                  Personal ranks use each listener’s own plays in this period. A
                  tie for first counts as a win.
                </p>
              </section>
            </>
          )}
        </Browse>
      );
    }
    case 83:
      return data.race ? (
        <Replay
          race={data.race}
          key={JSON.stringify([
            data.race.start,
            data.race.end,
            data.race.finalists.map((r) => r.evidence),
          ])}
        />
      ) : (
        <Hint>
          Choose a period with at least two different songs to replay a race.
        </Hint>
      );
    case 84:
      return (
        <Browse
          title="Find an artist"
          list={data.list}
          empty="Choose a period with plays by a named artist."
        >
          <Mix {...data} key={data.artist} />
        </Browse>
      );
    case 85: {
      const b = data.best;
      if (!b)
        return (
          <Hint>
            Try a wider selection with at least five plays by named artists on
            the same day.
          </Hint>
        );
      return (
        <div className="more-stack">
          <Lead
            kicker={"Closest of " + count(data.eligible, "busy day")}
            title={date(b.date)}
            subtitle={
              <>
                {(b.overlap / 100).toFixed(2)}% artist overlap ·{" "}
                <Plays item={b} />
                {b.ties > 1 && " · " + b.ties + " days tied"}
              </>
            }
          />
          <div className="more-grid">
            <section className="more-card more-stack">
              <h3>Artist mix</h3>
              <p className="more-note">
                Peach shows the day. Mint shows the full period.
              </p>
              {b.mix.map((a) => (
                <div key={a.name}>
                  <div className="wm-line">
                    <Plays item={a}>{a.name}</Plays>
                    <small>
                      {percent(a.plays, b.plays)} /{" "}
                      {percent(a.baseline, data.known)}
                    </small>
                  </div>
                  <div className="wm-bar">
                    <span
                      style={{
                        width: percent(a.plays, b.plays),
                        background: "#cb7652",
                      }}
                    />
                  </div>
                  <div className="wm-bar">
                    <span
                      style={{
                        width: percent(a.baseline, data.known),
                        background: "#439489",
                      }}
                    />
                  </div>
                </div>
              ))}
              <p className="more-note">
                For each artist, we add the smaller of the two percentages. A
                perfect match totals 100%. Days need five named plays.{" "}
                {data.excluded > 0 &&
                  playCount(data.excluded) +
                    " without an artist left out."}{" "}
                {b.ties > 1 &&
                  "More plays break a tie, then the earliest date."}
              </p>
            </section>
            <section className="more-card more-stack">
              <h3>The day in order</h3>
              <Timeline items={b.sequence} />
            </section>
          </div>
        </div>
      );
    }
    case 86:
      return (
        <>
          <p className="more-note">
            {data.longest > 0
              ? count(data.ties, "song") +
                " reached the longest run of " +
                count(data.longest, "week") +
                "."
              : "No runs outside the weekly top five in this selection."}
          </p>
          <Browse
            title="Find a song"
            list={data.list}
            empty="Try another period with recorded music."
          >
            {data.detail && (
              <Dots
                detail={data.detail}
                key={data.list.selected + "-" + data.detail.track}
              />
            )}
          </Browse>
        </>
      );
  }
}

function Calendar({ data }: { data: SameDay }) {
  const { setOptions } = useActions();
  const [chosen, setChosen] = useState("");
  const selected =
    data.calendar.find((d) => d.date === chosen) ?? data.calendar[0];
  if (!selected || !data.chosen)
    return (
      <Hint>
        No separate plays of the same song by different profiles on the same
        day. Try a longer period. This needs known listening durations.
      </Hint>
    );
  const start = new Date(data.chosen + "-01T00:00:00Z");
  const length = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const offset = (start.getUTCDay() + 6) % 7;
  return (
    <div className="more-grid">
      <div className="more-hero more-stack">
        <div>
          <div className="eyebrow">
            {count(data.dates, "date")} in your selection
          </div>
          <h3>{count(data.total, "coincidence")}</h3>
        </div>
        <div className="more-controls">
          <label>
            Month with coincidences
            <select
              value={data.chosen}
              onChange={(e) => setOptions({ date: e.currentTarget.value })}
            >
              {data.months.map((m) => (
                <option key={m} value={m}>
                  {month(m)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="wm-month">
          {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => (
            <small key={name}>{name}</small>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <span key={"pad" + i} />
          ))}
          {Array.from({ length }, (_, i) => {
            const d = data.calendar.find(
              (c) => Number(c.date.slice(-2)) === i + 1,
            );
            return d ? (
              <button
                key={i}
                aria-pressed={d === selected}
                aria-label={
                  date(d.date) + " · " + count(d.pairs.length, "coincidence")
                }
                onClick={() => setChosen(d.date)}
              >
                {i + 1}
              </button>
            ) : (
              <span key={i}>{i + 1}</span>
            );
          })}
        </div>
        <p className="more-note">
          One entry per song, day and listener pair. We take the closest starts
          that did not overlap and had measured durations. This doesn’t tell us
          who was in the room.
        </p>
      </div>
      <section className="more-card more-stack">
        <h3>{date(selected.date)}</h3>
        {selected.pairs.map((pair, i) => (
          <div className="wm-row" key={i}>
            <Cover image={pair.image} />
            <div>
              <b>{pair.track}</b> · {pair.artist}
              <p className="more-note">
                {pair.left.profile} at {date(pair.left.at, true).slice(-8)} ·{" "}
                {pair.right.profile} at {date(pair.right.at, true).slice(-8)}
              </p>
              <Plays item={pair}>
                {pair.distance < 60
                  ? "Less than a minute"
                  : pair.distance < 3600
                    ? count(Math.round(pair.distance / 60), "minute")
                    : elapsed(Math.round(pair.distance / 60) * 60)}{" "}
                apart
              </Plays>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

function Ballot({ data }: { data: Votes }) {
  const { setOptions, change } = useActions();
  const [byPlay, setByPlay] = useState(false);
  const songs = byPlay
    ? [...data.chart].sort(
        (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity),
      )
    : data.chart;
  const underdogs = data.chart.filter(
    (s) => s.voteRank && s.rank && s.rank > s.voteRank,
  );
  const pick = underdogs.sort(
    (a, b) => b.rank! - b.voteRank! - (a.rank! - a.voteRank!),
  )[0];
  return (
    <>
      <div className="more-controls">
        <label>
          Ballot year
          <select
            value={data.year}
            onChange={(e) => setOptions({ chartYear: e.currentTarget.value })}
          >
            {data.years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <button
          className="more-button"
          onClick={() =>
            change({
              view: "family",
              "opt.panel": "chart",
              "opt.chartYear": data.year,
            })
          }
        >
          Open Family Top 40
        </button>
      </div>
      <p className="more-note">
        Both charts use the whole household and the full ballot year through the
        latest import, regardless of other filters.
      </p>
      {!songs.length ? (
        <Hint>
          {data.participants
            ? data.voted +
              " of " +
              data.participants +
              " ballots submitted. Results will appear once everyone has voted."
            : "Nobody has voted for " +
              data.year +
              " yet. Start a Family Top 40 vote to compare it with listening history."}
        </Hint>
      ) : (
        <>
          {pick && (
            <Lead
              title={pick.track}
              image={pick.image}
              kicker="Biggest climb from plays to votes"
              subtitle={
                <>
                  {pick.artist} · #{pick.rank} by plays to #{pick.voteRank} by
                  votes · <Plays item={pick} />
                </>
              }
            />
          )}
          <section className="more-card more-stack">
            <div className="more-controls">
              <button
                className="more-button"
                aria-pressed={!byPlay}
                onClick={() => setByPlay(false)}
              >
                By votes
              </button>
              <button
                className="more-button"
                aria-pressed={byPlay}
                onClick={() => setByPlay(true)}
              >
                By plays
              </button>
            </div>
            <p className="more-note">
              Showing songs from either top 40. A dash means no top 40 vote rank
              or no current song ID match. Equal counts share a play rank.
            </p>
            {songs.map((s, i) => (
              <div key={i} className="wm-votes">
                <div>
                  <b>{s.track}</b> · {s.artist}
                  <br />
                  <small>
                    {s.points === null
                      ? "Outside the vote chart"
                      : count(s.points, "point")}{" "}
                    · <Plays item={s} />
                  </small>
                </div>
                <div className="wm-ranks">
                  <span>
                    Votes <b>{s.voteRank ? "#" + s.voteRank : "—"}</b>
                  </span>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 90 26"
                    preserveAspectRatio="none"
                  >
                    <path
                      d={
                        s.rank && s.voteRank && s.rank !== s.voteRank
                          ? s.voteRank < s.rank
                            ? "M0 4L90 22"
                            : "M0 22L90 4"
                          : "M0 13H90"
                      }
                      stroke={
                        s.rank && s.voteRank && s.voteRank < s.rank
                          ? "#2d7c6f"
                          : "#8e5269"
                      }
                      strokeWidth="2"
                      strokeDasharray={s.rank && s.voteRank ? "none" : "2 3"}
                    />
                  </svg>
                  <span>
                    Plays <b>{s.rank ? "#" + s.rank : "—"}</b>
                  </span>
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </>
  );
}

function Connections({
  data,
}: {
  data: Extract<Report, { panel: 87 | 88 | 89 | 90 | 91 }>;
}) {
  switch (data.panel) {
    case 87: {
      const d = data.detail;
      return (
        <Browse
          list={data.list}
          title="Find an album"
          empty={
            data.checked
              ? "We checked " +
                count(data.checked, "verified tracklist") +
                ". No album needed a team effort to reach every track. Try a different period."
              : "We need a matched multi-track album with a verified tracklist. Check Tracklists in Admin or try another period."
          }
        >
          {d && (
            <>
              <Lead
                title={d.album}
                image={d.image}
                kicker={
                  count(d.profiles.length, "listener") +
                  " · " +
                  count(d.tracks.length, "track")
                }
                subtitle={d.artist}
              >
                <div>
                  <p>
                    {d.finishers
                      .map((r) => r.profile + " played “" + r.track + "”")
                      .join(" and ")}{" "}
                    to complete the album.
                  </p>
                  <Plays item={d.gap}>{date(d.finishers[0].at, true)}</Plays>
                </div>
              </Lead>
              <section className="more-card more-stack">
                <p className="more-note">
                  Each track has at least one recorded play, in any order. No
                  individual covered all the tracks in this selection.
                </p>
                {d.tracks.map((t, i) => (
                  <div key={i} className="wm-line">
                    <Plays item={t}>
                      {t.disc}.{String(t.number).padStart(2, "0")} · {t.title}
                    </Plays>
                    <div className="wm-chips">
                      {t.profiles.map((p) => (
                        <b
                          key={p}
                          style={{ background: color(d.profiles.indexOf(p)) }}
                        >
                          {p}
                        </b>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            </>
          )}
        </Browse>
      );
    }
    case 88: {
      const d = data.detail;
      return (
        <>
          <p>
            {data.distinct} of {count(data.shared, "shared album")} had no
            overlap between listeners’ favorite songs.
          </p>
          <Browse
            list={data.list}
            title="Find a shared album"
            empty="We need a shared album with at least two recorded songs and two listeners. Try a longer period."
          >
            {d && (
              <>
                <Lead
                  title={d.album}
                  image={d.image}
                  kicker={
                    d.different
                      ? "Everyone has their own favorite"
                      : "Some of you picked the same song"
                  }
                  subtitle={d.artist}
                >
                  <div className="wm-chips">
                    {d.fans.map((f, i) => (
                      <b key={f.profile} style={{ background: color(i) }}>
                        {f.profile} · {f.picks.map((t) => t.track).join(" + ")}
                      </b>
                    ))}
                  </div>
                </Lead>
                <section className="more-card more-stack">
                  {d.fans.map((f, i) => (
                    <div key={f.profile}>
                      <div className="wm-line">
                        <b>
                          <i
                            className="wm-key"
                            style={{ background: color(i) }}
                          />
                          {f.profile}
                          {f.picks.length > 1 && " · Joint favorites"}
                        </b>
                        {count(f.days, "listening day")}
                      </div>
                      {f.picks.map((t, j) => (
                        <div key={j} className="wm-line">
                          <span>{t.track}</span>
                          <Plays item={t} />
                        </div>
                      ))}
                    </div>
                  ))}
                  <p className="more-note">
                    Each listener’s favorite is the song they played on the most
                    different days. We keep every tie and look for matches
                    across all those picks.
                  </p>
                </section>
              </>
            )}
          </Browse>
        </>
      );
    }
    case 89:
      return <Calendar data={data} />;
    case 90: {
      const d = data.detail;
      return (
        <>
          <p>{count(data.total, "album")} with a confirmed change of leader.</p>
          <Browse
            list={data.list}
            title="Find an album"
            empty="Try a longer period with two or more people playing a shared record across several months."
          >
            {d && (
              <>
                <Lead
                  title={d.album}
                  image={d.image}
                  kicker="Days played each month"
                  subtitle={d.artist}
                >
                  <div className="wm-chips">
                    {d.profiles.map((profile, i) => (
                      <b key={profile} style={{ background: color(i) }}>
                        {profile}
                      </b>
                    ))}
                  </div>
                  <div className="wm-months">
                    {d.points.map((t) => (
                      <div key={t.date}>
                        <div className="wm-line">
                          <Plays item={t}>
                            {month(t.date)}
                            {!t.full && " · Partial"}
                          </Plays>
                          <b>
                            {t.from
                              ? t.leader + " took over from " + t.from
                              : (t.leader ?? "Tie")}
                          </b>
                        </div>
                        <div className="wm-meter">
                          {t.scores.map((n, i) => (
                            <span
                              key={i}
                              title={d.profiles[i] + " · " + count(n, "day")}
                              style={{
                                background: color(i),
                                width: percent(
                                  n,
                                  t.scores.reduce((a, b) => a + b),
                                ),
                              }}
                            />
                          ))}
                        </div>
                        <p className="more-note">
                          {t.scores
                            .map((s, i) => d.profiles[i] + " " + s)
                            .join(" · ")}
                        </p>
                      </div>
                    ))}
                  </div>
                  <p className="more-note">
                    Each bar divides all listening days between profiles. A
                    change needs one clear leader followed by a different leader
                    for two consecutive months. Partial months, ties and gaps
                    break the run. Only active months appear.
                  </p>
                </Lead>
              </>
            )}
          </Browse>
        </>
      );
    }
    case 91:
      return <Ballot data={data} />;
  }
}

const noQuestions: Record<Game["panel"], string> = {
  92: "Try a wider selection with a verified album of at least four different songs and two recorded plays.",
  93: "Pick a period when at least two people played the same song.",
  94: "We need three albums with release years that first appeared in the same year. Try All profiles or clear artist and album filters.",
  95: "Pick a period with recorded music to play a guessing game.",
  96: "Try a longer period. This game needs three albums in one estimated session plus another album on a different day.",
};
function Sleeve({ choice, showAge }: { choice: Choice; showAge?: boolean }) {
  return (
    <span className="wm-sleeve">
      {choice.age !== undefined ? (
        <span aria-hidden="true" className="wm-turn" data-shown={showAge}>
          <Cover image={choice.image} />
          <span>{choice.release}</span>
        </span>
      ) : (
        choice.image !== undefined && <Cover image={choice.image} />
      )}
      <span>
        <b>{choice.name}</b>
        {choice.by && <small>{choice.by}</small>}
        {showAge && choice.age !== undefined && (
          <small>
            {choice.release} ·{" "}
            {choice.age
              ? count(choice.age, "year") + " old"
              : "Released that year"}
          </small>
        )}
      </span>
    </span>
  );
}

function Quiz({ data }: { data: Game }) {
  const { rounds, panel } = data;
  const { setOptions } = useActions();
  const [index, setIndex] = useState(0);
  const [guess, setGuess] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [players, setPlayers] = useState(["", ""]);
  const [scores, setScores] = useState([0, 0]);
  const [guesses, setGuesses] = useState(["", ""]);
  const [winners, setWinners] = useState<number[]>([]);
  const [finished, setFinished] = useState(false);
  const roundStart = useRef<HTMLDivElement>(null);
  const numeric = panel === 95;
  const picked = guess !== null;
  const q = rounds[index];
  if (!q) return <Hint>{noQuestions[panel]}</Hint>;
  const player = (i: number) => players[i].trim() || "Player " + (i + 1);
  function reveal() {
    const diffs = guesses.map((g) => Math.abs(Number(g) - q.answer));
    const closest = diffs.flatMap((d, i) =>
      d === Math.min(...diffs) ? [i] : [],
    );
    setWinners(closest);
    setScores(scores.map((s, i) => s + Number(closest.includes(i))));
    setGuess(q.answer);
  }
  function next() {
    // After long rounds, put both the viewport and keyboard back at the
    // next question, keeping evidence dialogs independent of this step.
    requestAnimationFrame(() => {
      roundStart.current?.focus({ preventScroll: true });
      roundStart.current?.scrollIntoView({ block: "start" });
    });
    if (index === rounds.length - 1) {
      setFinished(true);
      return;
    }
    setIndex(index + 1);
    setGuess(null);
    setGuesses(players.map(() => ""));
    setWinners([]);
  }
  const tally = (
    <div className="wm-chips">
      {scores.map((s, i) => (
        <b key={i} style={{ background: color(i) }}>
          {player(i)} · {count(s, "point")}
        </b>
      ))}
    </div>
  );
  const again = (
    <button
      className="more-button"
      onClick={() => setOptions({ deal: String(Date.now()) })}
    >
      New deal
    </button>
  );
  if (finished)
    return (
      <div ref={roundStart} className="wm-start" tabIndex={-1}>
        <Lead
          kicker="Final score"
          title={
            numeric
              ? scores
                  .flatMap((s, i) =>
                    s === Math.max(...scores) ? [player(i)] : [],
                  )
                  .join(" & ") + " in first place"
              : score + " out of " + rounds.length + " correct"
          }
        >
          {numeric && tally}
          <div>{again}</div>
        </Lead>
      </div>
    );
  return (
    <div className="more-stack">
      <div className="wm-line wm-start" tabIndex={-1} ref={roundStart}>
        <b>
          Round {index + 1} of {rounds.length}
          {!numeric && " · " + score + " correct"}
        </b>
        {again}
      </div>
      <Lead
        kicker={
          numeric ? "One point for each closest guess" : "Pick one answer"
        }
        title={q.question}
      >
        {q.covers && (
          <div className="wm-gallery">
            {q.covers.map((s, i) => (
              <Sleeve key={i} choice={s} showAge={picked} />
            ))}
          </div>
        )}
        {q.clue && (
          <div className="wm-clues">
            <span>Disc {q.disc}</span>
            <b>
              {q.clue[0].number} · {q.clue[0].title}
            </b>
            <b>
              {q.clue[0].number + 1} · {picked ? q.choices[q.answer].name : "?"}
            </b>
            <b>
              {q.clue[1].number} · {q.clue[1].title}
            </b>
          </div>
        )}
        {q.start && (
          <p>
            {q.profile} · {date(q.start, true)} · Estimated session start
          </p>
        )}
        {numeric && tally}
      </Lead>
      {numeric ? (
        <form
          className="more-card more-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!picked) reveal();
          }}
        >
          {players.map((p, i) => (
            <div className="more-controls" key={i}>
              <label>
                Player {i + 1}
                <input
                  placeholder={"Player " + (i + 1)}
                  value={p}
                  readOnly={index > 0 || picked}
                  maxLength={40}
                  onChange={(e) =>
                    setPlayers(
                      players.map((v, k) => (k === i ? e.target.value : v)),
                    )
                  }
                />
              </label>
              <label>
                {player(i)}’s guess
                <input
                  required
                  type="number"
                  step={1}
                  min={0}
                  max={1000000000}
                  value={guesses[i]}
                  readOnly={picked}
                  onChange={(e) =>
                    setGuesses(
                      guesses.map((v, k) => (k === i ? e.target.value : v)),
                    )
                  }
                />
              </label>
              {picked && (
                <b>
                  {winners.includes(i)
                    ? "+1 point"
                    : Math.abs(Number(guesses[i]) - q.answer).toLocaleString(
                        "en-GB",
                      ) + " away"}
                </b>
              )}
            </div>
          ))}
          {!picked && (
            <div className="more-controls">
              {index === 0 && players.length < 10 && (
                <button
                  type="button"
                  className="more-button"
                  onClick={() => {
                    setPlayers([...players, ""]);
                    setScores([...scores, 0]);
                    setGuesses([...guesses, ""]);
                  }}
                >
                  Add player
                </button>
              )}
              {index === 0 && players.length > 2 && (
                <button
                  type="button"
                  className="more-button"
                  onClick={() => {
                    setPlayers(players.slice(0, -1));
                    setScores(scores.slice(0, -1));
                    setGuesses(guesses.slice(0, -1));
                  }}
                >
                  Remove last player
                </button>
              )}
              <button type="submit" className="more-button primary">
                Reveal answer
              </button>
            </div>
          )}
          <p className="more-note">
            Pass the screen around. Names, guesses and scores stay on this
            device for this game.
          </p>
        </form>
      ) : (
        <div className="wm-options">
          {q.choices.map((choice, i) => (
            <button
              className="more-button"
              key={index + "-" + i}
              disabled={picked}
              data-reveal={
                !picked
                  ? ""
                  : i === q.answer
                    ? "right"
                    : i === guess
                      ? "wrong"
                      : "other"
              }
              onClick={() => {
                if (!picked) {
                  setGuess(i);
                  if (i === q.answer) setScore(score + 1);
                }
              }}
            >
              <span className="wm-letter">{String.fromCharCode(65 + i)}</span>
              <Sleeve choice={choice} />
            </button>
          ))}
        </div>
      )}
      {picked && (
        <section className="more-card more-stack">
          <div role="status">
            <div className="eyebrow">
              {numeric
                ? winners.map(player).join(" & ") + " closest"
                : guess === q.answer
                  ? "Correct!"
                  : "Here’s the answer"}
            </div>
            <h3>
              {numeric
                ? q.answer.toLocaleString("en-GB")
                : q.choices[q.answer].name}
            </h3>
            <p>{q.feedback}</p>
          </div>
          <div className="wm-line">
            <Plays item={q}>
              {numeric
                ? "Check the count"
                : q.plays
                  ? playCount(q.plays)
                  : "No plays in this selection"}
            </Plays>
            <button className="more-button primary" onClick={next}>
              {index === rounds.length - 1 ? "Final score" : "Next question"}
            </button>
          </div>
          {q.visitor && q.other && (
            <div>
              The odd one out played on{" "}
              <Plays item={q.visitor}>{date(q.other, true)}</Plays>.
            </div>
          )}
          {q.sequence && <Timeline items={q.sequence} />}
        </section>
      )}
    </div>
  );
}

export default function WrappedMore({
  data,
  inspect,
  setOptions,
  change,
}: MoreProps<Report>) {
  const household =
    data.panel === 82 ||
    (data.panel >= 87 && data.panel <= 90) ||
    data.panel === 93;
  return (
    <Context.Provider value={{ inspect, setOptions, change }}>
      <div className="more-stack wm" key={data.panel}>
        {household && (
          <p className="more-note">
            For this comparison we include all profiles and keep your other
            filters.
          </p>
        )}
        {data.panel === 94 && (
          <p className="more-note">
            We use all dates for the selected listeners so the year filter
            doesn’t give away the answer.
          </p>
        )}
        {"rounds" in data ? (
          <Quiz key={data.deck} data={data} />
        ) : data.panel === 82 ||
          data.panel === 83 ||
          data.panel === 84 ||
          data.panel === 85 ||
          data.panel === 86 ? (
          <Surprise data={data} />
        ) : (
          <Connections data={data} />
        )}
      </div>
    </Context.Provider>
  );
}
