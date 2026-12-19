import React, { useRef, useState } from "react";
import { formatDate as date } from "./timezone";
import { playCount as plays } from "./format";
import "./stories.css";

type Handle = string | null;
type Inspect = (key: string) => void;
type Options = Record<string, string>;
type SetOptions = (updates: Options) => void;
type ArtKey = string | null;
type RecapCard = {
  title: string;
  headline: string;
  text: string;
  evidence: Handle;
  image?: ArtKey;
  link?: string;
};
type Song = { id: string; track: string; artist: string; image: ArtKey };
type Entry = {
  label: string;
  artist: string;
  count: number;
  image: ArtKey;
  evidence: Handle;
};
type Scenario = {
  age: { value: number | null; count: number; median: number | null };
  known: number;
  seconds: number;
  plays: number;
  artists: Entry[];
  tracks: Entry[];
  evidence: Handle;
  ageEvidence: Handle;
};
type Anthem = Song & {
  total: number;
  minimum: number;
  evidence: string;
  listeners: { profile: string; days: number; evidence: string }[];
};
type FirstSong = Song & {
  album: string;
  absent: string[];
  history: {
    profile: string;
    at: string;
    tied: boolean;
    rank: number;
    evidence: string;
  }[];
  evidence: string;
};
type Question = {
  question: string;
  kind: string;
  title: string;
  subtitle: string;
  image: ArtKey;
  scores: { profile: string; plays: number }[];
  winners: string[];
  evidence: string;
};
type Report = {
  resetYear: string;
  cards: RecapCard[];
  original: Scenario;
  alternative: Scenario;
  ego: { title: string; facts: { text: string; evidence: Handle }[] };
  week: {
    artist: string;
    from: string;
    to: string;
    seconds: number;
    total: number;
    share: number;
    plays: number;
    unknown: number;
    evidence: string;
    artistEvidence: string;
  } | null;
  returning:
    | (Song & {
        priorDay: string;
        returnDay: string;
        gap: number;
        priorCount: number;
        renewed: number;
        evidence: string;
        priorEvidence: string;
        renewedEvidence: string;
      })
    | null;
  profiles: string[];
  participants: string[];
  inactive: string[];
  anthems: Anthem[];
  firsts: {
    choices: (Song & { album: string; count: number })[];
    selected: FirstSong | null;
    count: number;
    page: number;
    pages: number;
  };
  quiz: Question[];
  from: string;
  to: string;
  asOf: string;
};
type Props = {
  change?: SetOptions;
  data: Report;
  options: Options;
  setOptions: SetOptions;
  inspect: Inspect;
};

const num = (n: number) => n.toLocaleString("en-GB");

const duration = (seconds: number) => {
  if (seconds < 60) return Math.round(seconds) + "s";
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? num(minutes) + "m"
    : num(Math.floor(minutes / 60)) +
        "h " +
        String(minutes % 60).padStart(2, "0") +
        "m";
};
function Cover({ image }: { image?: ArtKey }) {
  return (
    <span aria-hidden="true" className="st-cover">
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
  value,
  inspect,
  children,
}: {
  value: Handle;
  inspect: Inspect;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="st-proof"
      disabled={!value}
      onClick={() => value && inspect(value)}
    >
      {children}
      <span aria-hidden="true">↗</span>
    </button>
  );
}

function Recap({ cards, inspect }: { cards: RecapCard[]; inspect: Inspect }) {
  const [position, setIndex] = useState(0);
  const index = Math.min(position, cards.length - 1);
  const card = cards[index];
  const touch = useRef<{ x: number; y: number } | null>(null);
  const go = (i: number) =>
    setIndex(Math.max(0, Math.min(i, cards.length - 1)));
  return (
    <section
      className="st-player"
      aria-label="Your recap"
      aria-roledescription="carousel"
      tabIndex={0}
      onKeyDown={(e) => {
        const target = (
          {
            ArrowLeft: index - 1,
            ArrowRight: index + 1,
            Home: 0,
            End: cards.length - 1,
          } as Record<string, number>
        )[e.key];
        if (target != null) {
          e.preventDefault();
          go(target);
        }
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current =
          e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        if (!start || e.changedTouches.length !== 1) return;
        const t = e.changedTouches[0],
          dx = t.clientX - start.x;
        if (
          Math.abs(dx) > 50 &&
          Math.abs(dx) > 1.5 * Math.abs(t.clientY - start.y)
        )
          go(index + (dx < 0 ? 1 : -1));
      }}
    >
      <div className="st-steps" role="group" aria-label="Story cards">
        {cards.map((v, i) => (
          <button
            type="button"
            key={v.title}
            title={v.title}
            aria-label={
              "Card " + (i + 1) + " of " + cards.length + ", " + v.title
            }
            aria-current={index === i ? "step" : undefined}
            onClick={() => go(i)}
          />
        ))}
      </div>
      <div
        className="st-stage"
        data-tone={index % 4}
        aria-live="polite"
        aria-atomic="true"
      >
        <div className="st-sound" aria-hidden="true">
          <div className="st-disc" />
          {card.image && <Cover image={card.image} />}
        </div>
        <div className="st-text" key={index}>
          <div className="st-kicker">
            {String(index + 1).padStart(2, "0")} · {card.title}
          </div>
          <h2>{card.headline}</h2>
          <p>{card.text}</p>
          {card.evidence && (
            <Proof value={card.evidence} inspect={inspect}>
              {card.link || "See the plays"}
            </Proof>
          )}
        </div>
      </div>
      <div className="st-controls">
        <button
          type="button"
          className="st-pill"
          disabled={index === 0}
          onClick={() => go(index - 1)}
        >
          ← Previous
        </button>
        <span>
          {index + 1} / {cards.length}
        </span>
        <button
          type="button"
          className="st-pill"
          onClick={() => go((index + 1) % cards.length)}
        >
          {index === cards.length - 1 ? "Replay ↻" : "Next →"}
        </button>
      </div>
    </section>
  );
}

function Moments({ data, inspect }: Pick<Props, "data" | "inspect">) {
  const { ego, week, returning } = data;
  return (
    <div className="st-grid" id="st-moments" tabIndex={-1}>
      <section className="st-panel st-lilac">
        <div className="st-kicker">Listening alter ego</div>
        <h3>{ego.title}</h3>
        {ego.facts.map((f) => (
          <Proof key={f.text} value={f.evidence} inspect={inspect}>
            {f.text}
          </Proof>
        ))}
      </section>
      <section className="st-panel">
        <div className="st-kicker">Seven days, one obsession</div>
        {week ? (
          <>
            <h3>{week.artist}</h3>
            <p>
              {date(week.from)} – {date(week.to)}
            </p>
            <strong className="st-number">
              {(100 * week.share).toFixed(1)}%
            </strong>
            <div className="st-bar">
              <span style={{ width: week.share * 100 + "%" }} />
            </div>
            <div className="st-links">
              <Proof inspect={inspect} value={week.artistEvidence}>
                {duration(week.seconds)} with this artist
              </Proof>
              <Proof inspect={inspect} value={week.evidence}>
                {duration(week.total)} measured · {plays(week.plays)} overall
              </Proof>
            </div>
            {week.unknown > 0 && <p>{plays(week.unknown)} without duration.</p>}
          </>
        ) : (
          <h3>No qualifying week yet</h3>
        )}
        <p className="st-note">
          Highest share of measured time in seven consecutive local dates with
          at least two hours and 20 plays.
        </p>
      </section>
      <section className="st-panel">
        <div className="st-kicker">The comeback tour</div>
        {returning ? (
          <>
            <div className="st-line">
              <Cover image={returning.image} />
              <div>
                <h3>{returning.track}</h3>
                <p>{returning.artist}</p>
              </div>
            </div>
            <strong className="st-number">{num(returning.gap)} days</strong>
            <Proof inspect={inspect} value={returning.evidence}>
              {date(returning.priorDay)} → {date(returning.returnDay)}
            </Proof>
            <div className="st-links">
              <Proof inspect={inspect} value={returning.priorEvidence}>
                {plays(returning.priorCount)} before
              </Proof>
              <Proof inspect={inspect} value={returning.renewedEvidence}>
                {plays(returning.renewed)} on return
              </Proof>
            </div>
          </>
        ) : (
          <h3>No repeat performance yet</h3>
        )}
        <p className="st-note">
          A track needs two earlier plays, at least 90 days between recorded
          plays, then two matching plays including the return. Earlier plays use
          the full history of the selected listeners.
        </p>
      </section>
    </div>
  );
}

function Household({
  data,
  setOptions,
  inspect,
}: Pick<Props, "data" | "setOptions" | "inspect">) {
  const { participants, profiles, anthems, quiz, inactive } = data;
  function choose(names: string[]) {
    setOptions({
      people: names.length === profiles.length ? "" : JSON.stringify(names),
    });
  }
  return (
    <section className="st-section" id="st-family" tabIndex={-1}>
      <div className="st-kicker">Across the household</div>
      <h2>Who's listening?</h2>
      <p>
        Pick participants for the anthem and quiz. These two stories use their
        plays within your period and music filters, even if a single profile is
        selected above.
      </p>
      <div
        className="st-links st-people"
        role="group"
        aria-label="Household participants"
      >
        {profiles.map((name) => {
          const active = participants.includes(name);
          return (
            <button
              key={name}
              type="button"
              aria-pressed={active}
              className="st-pill"
              onClick={() =>
                choose(
                  active
                    ? participants.filter((p) => p !== name)
                    : [...participants, name],
                )
              }
            >
              {active ? "✓ " : ""}
              {name}
            </button>
          );
        })}
        {participants.length < profiles.length && (
          <button
            type="button"
            className="st-pill"
            onClick={() => choose(profiles)}
          >
            Select everyone
          </button>
        )}
      </div>
      {inactive.length > 0 && (
        <p>No matching plays for {inactive.join(", ")}.</p>
      )}
      <div className="st-grid st-pair">
        <section className="st-panel">
          <div className="st-kicker">Household anthem</div>
          <h3>
            {anthems[0]?.track ||
              (participants.length < 2
                ? "Choose at least two profiles"
                : "No song reached everyone")}
          </h3>
          <p>
            {anthems.length > 0 && (
              <>
                Everyone played this song on at least {anthems[0].minimum}{" "}
                {anthems[0].minimum === 1 ? "day" : "days"}.{" "}
              </>
            )}
            We rank songs by how often even the least frequent listener came
            back, counting different days. We add up everyone’s days to break
            ties.
          </p>
          {anthems.length === 0 && participants.length >= 2 && (
            <p className="st-note">
              Try a longer period or a smaller group. Each profile needs at
              least one recorded play of the same track.
            </p>
          )}
          {anthems.map((song, i) => (
            <details key={song.id} className="st-anthem" open={i === 0}>
              <summary>
                <span className="st-line">
                  <Cover image={song.image} />
                  <span>
                    <b>{song.track}</b>
                    <small>{song.artist}</small>
                  </span>
                  <strong>{num(song.minimum)}d</strong>
                </span>
              </summary>
              <div className="st-links">
                {song.listeners.map((l) => (
                  <Proof key={l.profile} inspect={inspect} value={l.evidence}>
                    {l.profile} · {num(l.days)}d
                  </Proof>
                ))}
              </div>
              <Proof inspect={inspect} value={song.evidence}>
                See everyone’s plays
              </Proof>
            </details>
          ))}
        </section>
        <Quiz
          key={JSON.stringify([participants, quiz.map((q) => q.evidence)])}
          questions={quiz}
          participants={participants}
          inspect={inspect}
        />
      </div>
    </section>
  );
}

function Quiz({
  questions,
  participants,
  inspect,
}: {
  questions: Question[];
  participants: string[];
  inspect: Inspect;
}) {
  const [round, setRound] = useState(0),
    [guesses, setGuesses] = useState<string[]>([]),
    [step, setStep] = useState(0);
  const count = Math.min(5, questions.length);
  const question = (i: number) =>
    questions[(round * count + i) % questions.length];
  const q = question(step),
    answer = guesses[step];
  const score = guesses.filter((guess, i) =>
    question(i).winners.includes(guess),
  ).length;
  const last = step === count - 1;
  return (
    <section className="st-panel st-quiz">
      <div className="st-kicker">Guess the listener</div>
      {q ? (
        <>
          <div className="st-score">
            <span>
              Round {step + 1} / {count} · {q.kind}
            </span>
            <b>
              Score {score} / {count}
            </b>
          </div>
          <h3>{q.question}</h3>
          <div className="st-line st-clue">
            {q.image && <Cover image={q.image} />}
            <div>
              {q.kind !== "Habit" && <b>{q.title}</b>}
              <small>{q.subtitle}</small>
            </div>
          </div>
          <div className="st-links">
            {participants.map((p) => (
              <button
                type="button"
                className="st-pill"
                key={p}
                disabled={!!answer}
                aria-pressed={answer === p}
                onClick={() => setGuesses([...guesses, p])}
              >
                {p}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            {answer ? (
              <div className="st-answer">
                <b>
                  {q.winners.includes(answer) ? "You got it!" : "A plot twist!"}{" "}
                  {q.winners.join(" and ")}{" "}
                  {q.winners.length > 1
                    ? "tied for first."
                    : "took first place."}
                </b>
                <p>
                  {q.scores
                    .map((s) => s.profile + " · " + plays(s.plays))
                    .join(" / ")}
                </p>
                <div className="st-links">
                  <Proof value={q.evidence} inspect={inspect}>
                    See the plays
                  </Proof>
                  <button
                    type="button"
                    className="st-pill"
                    onClick={() => {
                      if (last) {
                        setGuesses([]);
                        setRound(round + 1);
                        setStep(0);
                      } else setStep(step + 1);
                    }}
                  >
                    {last ? "Play again ↻" : "Next question →"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="st-note">
                One point for a correct guess. Any tied winner counts.
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          <h3>Bring a friend</h3>
          <p>
            Choose two or more profiles with plays in this period to start the
            quiz.
          </p>
        </>
      )}
    </section>
  );
}

function Firsts({
  data: { firsts, asOf },
  setOptions,
  options,
  inspect,
}: Props) {
  const { selected, choices, count, page, pages } = firsts;
  const search = useRef<HTMLDetailsElement>(null);
  return (
    <section className="st-section" id="st-first" tabIndex={-1}>
      <div className="st-kicker">All profiles · Full recorded history</div>
      <h2>Who played it first?</h2>
      <p>
        First recorded plays through {date(asOf)}. People who started at the
        same time share a place. Earlier listening may be missing.
      </p>
      <div className="st-grid st-pair">
        <div className="st-panel st-peach">
          {selected ? (
            <div className="st-line st-record">
              <Cover image={selected.image} />
              <div>
                <h3>{selected.track}</h3>
                <b>{selected.artist}</b>
                <small>{selected.album}</small>
              </div>
            </div>
          ) : (
            <h3>Choose a recorded song</h3>
          )}
          <details ref={search} className="st-chooser">
            <summary>Find another song</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setOptions({
                  search: String(
                    new FormData(e.currentTarget).get("song") || "",
                  ).trim(),
                  searchPage: "",
                });
              }}
            >
              <input
                aria-label="Search household songs"
                name="song"
                type="search"
                maxLength={100}
                placeholder="Track, artist or album"
                key={options.search || ""}
                defaultValue={options.search || ""}
              />
              <button type="submit" className="st-pill">
                Search
              </button>
            </form>
            <p>
              {num(count)} matching {count === 1 ? "song" : "songs"}
            </p>
            {choices.map((c) => (
              <button
                type="button"
                key={c.id}
                className="st-choice"
                onClick={() => {
                  if (search.current) search.current.open = false;
                  setOptions({ song: c.id });
                }}
              >
                <b>{c.track}</b>
                <small>
                  {c.artist} · {c.album} · {plays(c.count)}
                </small>
              </button>
            ))}
            {pages > 1 && (
              <div className="st-controls">
                <button
                  type="button"
                  className="st-pill"
                  disabled={page <= 1}
                  onClick={() => setOptions({ searchPage: String(page - 1) })}
                >
                  Previous
                </button>
                <span>
                  {page} / {pages}
                </span>
                <button
                  type="button"
                  className="st-pill"
                  disabled={page >= pages}
                  onClick={() => setOptions({ searchPage: String(page + 1) })}
                >
                  Next
                </button>
              </div>
            )}
          </details>
        </div>
        <div className="st-panel">
          {selected ? (
            <>
              <p>
                {new Intl.ListFormat("en-GB").format(
                  selected.history
                    .filter((r) => r.rank === 1)
                    .map((r) => r.profile),
                )}{" "}
                {selected.history[0].tied
                  ? "shared the first recorded play."
                  : "had the first recorded play."}
              </p>
              <ol className="st-history">
                {selected.history.map((r) => (
                  <li key={r.profile}>
                    <button type="button" onClick={() => inspect(r.evidence)}>
                      <b>
                        {r.profile} · {r.tied ? "Joint " : ""}#{r.rank}
                      </b>
                      <span>{date(r.at, true)} ↗</span>
                    </button>
                  </li>
                ))}
              </ol>
              {selected.absent.length > 0 && (
                <p className="st-note">
                  No recorded play for {selected.absent.join(", ")}.
                </p>
              )}
              <Proof inspect={inspect} value={selected.evidence}>
                See first plays in order
              </Proof>
            </>
          ) : (
            <p>No history for this selection. Search for a different song.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function Comparison({
  data: { original, alternative },
  inspect,
}: Pick<Props, "data" | "inspect">) {
  const [removed, setRemoved] = useState(false),
    [by, setBy] = useState<"artists" | "tracks">("artists");
  const size = original.artists.length;
  const group =
    size === 5
      ? "top five"
      : size > 1
        ? "top " + size + " artists"
        : "top artist";
  return (
    <section className="st-section" id="st-compare" tabIndex={-1}>
      <div className="st-kicker">One temporary comparison</div>
      <h2>Without your {group}</h2>
      <p>
        {size
          ? "Take the most-played " +
            (size === 1 ? "artist" : "artists") +
            " out of this comparison."
          : "Choose a period with named artists to compare."}{" "}
        The rest of the dashboard and your Roon library stay unchanged.
      </p>
      <div className="st-links">
        <button
          type="button"
          className="st-pill st-action"
          onClick={() => setRemoved(!removed)}
          disabled={!size}
        >
          {(removed ? "Restore " : "Remove ") + group}
        </button>
        {(["artists", "tracks"] as const).map((key) => (
          <button
            type="button"
            key={key}
            className="st-pill"
            aria-pressed={by === key}
            onClick={() => setBy(key)}
          >
            {key === "artists" ? "Artists" : "Tracks"}
          </button>
        ))}
      </div>
      {removed && (
        <p>
          Excluded artists · {original.artists.map((a) => a.label).join(", ")}
        </p>
      )}
      <div className="st-grid st-pair" aria-live="polite">
        {(removed ? [original, alternative] : [original]).map((part, i) => (
          <section key={i} className={"st-panel" + (i ? " st-lilac" : "")}>
            <div className="st-kicker">
              {i ? "Without the " + group : "Original selection"}
            </div>
            <div className="st-links">
              <Proof inspect={inspect} value={part.evidence}>
                {part.known || part.seconds > 0
                  ? duration(part.seconds)
                  : "No duration"}{" "}
                · {plays(part.plays)}
              </Proof>
              <Proof inspect={inspect} value={part.ageEvidence}>
                Music age {part.age.value ?? "unavailable"}
              </Proof>
            </div>
            <p>
              {num(part.known)} measured · {num(part.age.count)} dated
              {part.age.median ? " · Median " + part.age.median : ""}
            </p>
            {!part.plays && (
              <p className="st-note">
                {i
                  ? "No plays remain after excluding these artists."
                  : "No matching plays."}
              </p>
            )}
            {part[by].map((entry, j) => (
              <button
                type="button"
                className="st-line st-rank"
                key={j}
                onClick={() => entry.evidence && inspect(entry.evidence)}
              >
                <Cover image={entry.image} />
                <span>
                  <b>{entry.label}</b>
                  {by === "tracks" && <small>{entry.artist}</small>}
                </span>
                <strong>{plays(entry.count)} ↗</strong>
              </button>
            ))}
          </section>
        ))}
      </div>
    </section>
  );
}

export default function Stories(props: Props) {
  const { data, inspect } = props;
  return (
    <div className="stories">
      <div className="st-jump" role="group" aria-label="Jump to a story">
        {[
          ["moments", "Highlights"],
          ["family", "Household & quiz"],
          ["first", "First plays"],
          ["compare", "Without your top five"],
        ].map(([id, label]) => (
          <button
            type="button"
            key={id}
            onClick={() => {
              const target = document.getElementById("st-" + id);
              target?.focus({ preventScroll: true });
              target?.scrollIntoView({ block: "start" });
            }}
          >
            {label} ↓
          </button>
        ))}
      </div>
      {data.cards.length ? (
        <>
          <Recap cards={data.cards} inspect={inspect} />
          <Moments {...props} />
        </>
      ) : (
        <section id="st-moments" tabIndex={-1} className="st-panel">
          <h3>No plays match this selection.</h3>
          <p>
            {data.profiles.length
              ? "Try a different period or include the whole household."
              : "Stories will appear once the first plays arrive."}
          </p>
          {props.change && data.profiles.length > 0 && (
            <button
              className="st-pill"
              onClick={() =>
                props.change?.({
                  profile: "",
                  from: "",
                  to: "",
                  week: "",
                  weekday: "",
                  hour: "",
                  month: "",
                  atlasDay: "",
                  atlasWeek: "",
                  artist: "",
                  album: "",
                  trackId: "",
                  genre: "",
                  primaryGenre: "",
                  zone: "",
                  year: data.resetYear,
                  view: "stories",
                })
              }
            >
              {data.resetYear === "all"
                ? "Show all history"
                : "Show all of " + data.resetYear}
            </button>
          )}
        </section>
      )}

      <Household {...props} />
      <Firsts {...props} />
      <Comparison {...props} />
    </div>
  );
}
