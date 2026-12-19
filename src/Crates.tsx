import { useState, type CSSProperties, type ReactNode } from "react";
import type { Filters } from "./model";
import { useJournal } from "./journal";
import { formatDate as stamp } from "./timezone";
import { count, elapsed as duration, playCount as plays } from "./format";
import "./crates.css";

type Handle = string | null;
type Inspect = (key: string) => void;
type Change = (updates: Filters) => void;
type Count = { count: number; evidence: Handle };
type Song = Count & { title: string; tied?: boolean };
type Album = Count & {
  id: string;
  title: string;
  artist: string;
  image: string | null;
  release?: number;
  last?: string;
  source?: string;
};
type NoteSession = {
  id: string;
  at: string;
  profile: string;
  tracks: string[];
  evidence: Handle;
};
type Shelf<P extends string, Extra = object> = {
  panel: P;
  items: (Album & Extra)[];
};
type Result = {
  find: string;
  profile: string;
  through: string;
  from: string;
  historyStart?: string;
  canExpand: boolean;
  trackFilter: boolean;
  page: number;
  pages: number;
  total: number;
} & (
  | Shelf<"trap", { share: number; hit: Song; flip?: Song[] }>
  | Shelf<
      "second",
      { run: Count & { day: string; listener: string; laterDay?: string } }
    >
  | (Shelf<
      "lucky",
      {
        peak: string;
        peakCount: number;
        genre?: string;
        decade?: number;
        peakEvidence: string;
      }
    > & { decades: number[]; decade: number | null; mood: string })
  | Shelf<
      "pair",
      { partner: Album; tied: boolean; forward: Count; reverse: Count }
    >
  | Shelf<"steady", { best: number; months: (Count & { month: string })[] }>
  | Shelf<
      "middle",
      {
        timeline: (Album & {
          score: number;
          highlight: boolean;
          lastKnown?: string;
          missing: boolean;
        })[];
        useTime: boolean;
      }
    >
  | (Shelf<"minutes", { seconds: number }> & {
      budget: number;
      timed: number;
      shortest?: number;
    })
  | (Shelf<
      "seasons",
      { months: { month: number; years: (Count & { year: number })[] }[] }
    > & { season: number | null })
  | (Shelf<
      "credits",
      {
        person: { id: string; name: string; role: string };
        others: (Album & { role: string })[];
      }
    > & { people: number })
  | (Shelf<
      "original",
      {
        track: string;
        recordingCount: number;
        sourceCount: number;
        sourceEvidence: Handle;
        recordingEvidence: Handle;
        original: Album;
        tracklist: {
          title: string;
          position: string;
          highlight: boolean;
          evidence: Handle;
        }[];
      }
    > & { matches: number })
  | (Shelf<
      "lending",
      {
        sampler: string;
        donor: string;
        runs: number;
        runEvidence: Handle;
        sampled: number;
        hit: Song;
      }
    > & { listeners: string[]; listener: string })
  | (Shelf<"sealed", { added: string; genres: string[]; drawn: boolean }> & {
      genres: string[];
      genre: string;
      indexed: number;
      notice?: string | null;
    })
  | Shelf<
      "then",
      {
        before: Song & { month: string };
        after: Song & { month: string; partial: boolean };
        changed: boolean;
      }
    >
  | (Shelf<"challenge"> & {
      month: string;
      start: string;
      end: string;
      sessions: NoteSession[];
    })
  | Shelf<
      "evening",
      {
        day: string;
        tomorrow: string;
        listener: string;
        seconds: number;
        nightEvidence: Handle;
        sequence: (Count & {
          at: string;
          day: string;
          title: string;
          artist: string;
          highlight: boolean;
        })[];
      }
    >
);
type Props = {
  data: Result;
  options: Filters;
  change: Change;
  setOptions: Change;
  inspect: Inspect;
};
type Panel = Result["panel"];
const groups: { title: string; panels: Panel[] }[] = [
  {
    title: "Pick tonight’s record",
    panels: ["trap", "lucky", "minutes", "sealed", "challenge"],
  },
  {
    title: "Follow a thread",
    panels: ["pair", "middle", "credits", "original", "lending"],
  },
  {
    title: "Turn back time",
    panels: ["second", "steady", "seasons", "then", "evening"],
  },
];
const hints: Record<Panel, string> = {
  trap: "Explore beyond a single song",
  second: "Revisit a one-time listen",
  lucky: "Reveal a mystery record",
  pair: "What played next?",
  steady: "Find monthly regulars",
  middle: "Fill a gap in an artist’s catalog",
  minutes: "Choose by running time",
  seasons: "Compare the same month across years",
  credits: "Find more by the same people",
  original: "Trace a compilation track",
  lending: "Borrow a family favorite",
  sealed: "Find unplayed albums",
  then: "Did the favorite song change?",
  challenge: "Pick five and save listening notes",
  evening: "Replay a night’s running order",
};
const panels: Record<Panel, [string, string, string]> = {
  trap: [
    "The one-song trap",
    "One song accounts for at least 80% of the track plays on each record. Flip the sleeve for another song to try.",
    "Try a longer period or clear a filter. We leave out known single-track releases.",
  ],
  second: [
    "A second date",
    "Each tracklist played in order once, at least six months before the end of this period. Fancy another spin?",
    "We need a matching tracklist and one visit from first track to last. Try another listener.",
  ],
  lucky: [
    "Record shop lucky dip",
    "Choose a decade. Draw from the more or less played half of the records, or leave it to chance. We keep at least three choices when available.",
    "Try a different decade or widen the period.",
  ],
  pair: [
    "Unofficial double albums",
    "Which record came next? We count a switch between two albums once per sitting in each direction. Both tracks must match this selection and have a clear order.",
    "Try a wider selection. Each pairing needs two different albums played back to back in one session.",
  ],
  steady: [
    "Never in the top five",
    "At least nine months in rotation, never in the monthly top five by track plays. Ties count too.",
    "Try All time. A quiet regular needs nine months outside your monthly top five.",
  ],
  middle: [
    "The missing middle",
    "Between the earliest and latest releases played by an artist, a dot marks the records with the least listening in this selection.",
    "Look for an artist with a dated record between two releases you played. Try All time for a longer timeline.",
  ],
  minutes: [
    "Time for a record",
    "How long until dinner? Choose an album that fits. The longest neglected records come first.",
    "Only previously played editions with reliable running times qualify. Try a bigger time budget.",
  ],
  seasons: [
    "Seasonal regulars",
    "See which months keep bringing a record back. Each row compares the same month across two or more years with plays.",
    "We need plays in the same month in two different years.",
  ],
  credits: [
    "Follow the drummer",
    "Search for a musician, producer or role. Choose a name to find the other albums they worked on in your library.",
    "We need matching credits on a record in this selection and another album in your library.",
  ],
  original: [
    "Back to the original",
    "Trace a compilation track to a likely earlier studio album. Exact title and artist with a running time within two seconds suggest a match. Different recordings can still sound alike.",
    "We need one likely match and a tracklist for the earlier album. Try all candidate matches.",
  ],
  lending: [
    "Family lending shelf",
    "Someone in the family played this record in order at least twice. The borrower tried only one or two songs. Curious about the rest?",
    "We need two listeners, a matching tracklist and one person who played it in order at least twice. Try another borrower.",
  ],
  sealed: [
    "Still in the shrink wrap",
    "Added to your library at least a year ago, without a single recorded play by anyone through the selected end date. A gap in imported history can hide a listen.",
    "We need a date added to your library and no plays by anyone in your household.",
  ],
  then: [
    "Then and now",
    "Did the leading song change? We count all plays in each month up to the selected end date.",
    "Try an album you’ve visited in two or more months.",
  ],
  challenge: [
    "The five-record challenge",
    "Choose five records and save a note after each listen. Saving a note marks that record as reviewed.",
    "Pick a month after your first recorded play.",
  ],
  evening: [
    "Rebuild a lost evening",
    "Find the night each record got the most listening time. The running order includes that listener’s other albums from 18:00 to 03:00.",
    "Try a period with measured plays between 18:00 and 03:00.",
  ],
};
const monthNames =
  "January February March April May June July August September October November December".split(
    " ",
  );
const month = (s: string) =>
  monthNames[+s.slice(5) - 1].slice(0, 3) + " " + s.slice(0, 4);
const times = (n: number) =>
  n === 1 ? "once" : n === 2 ? "twice" : n + " times";
function Art({ album }: { album: Album }) {
  const hue =
    Array.from(album.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0) %
    360;
  return (
    <span
      aria-hidden="true"
      className="cr-art"
      style={{ "--hue": hue } as CSSProperties}
    >
      {album.image && (
        <img
          alt=""
          key={album.image}
          src={"/api/art/" + encodeURIComponent(album.image)}
          loading="lazy"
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
  accent = false,
}: {
  id: Handle;
  inspect: Inspect;
  children: ReactNode;
  accent?: boolean;
}) {
  const cls = "cr-proof" + (accent ? " cr-accent" : "");
  return id ? (
    <button type="button" className={cls} onClick={() => inspect(id)}>
      {children}
      <span aria-hidden="true">↗</span>
    </button>
  ) : (
    <div className={cls}>{children}</div>
  );
}
function Sleeve({
  a,
  inspect,
  children,
}: {
  a: Album;
  inspect: Inspect;
  children?: ReactNode;
}) {
  return (
    <div className="cr-sleeve">
      <Art album={a} />
      <div>
        <h3>{a.title}</h3>
        <p>
          {a.artist}
          {a.release ? " · " + a.release : ""}
        </p>
        {children ||
          (a.evidence && (
            <button className="cr-text" onClick={() => inspect(a.evidence!)}>
              {count(a.count, "track play")} ↗
            </button>
          ))}
      </div>
    </div>
  );
}
function SongLink({
  song,
  inspect,
  label,
}: {
  song: Song;
  inspect: Inspect;
  label?: string;
}) {
  return (
    <Proof id={song.evidence} inspect={inspect}>
      <div>
        {label && <small>{label}</small>}
        <b>{song.title}</b>
        <span>
          {plays(song.count)}
          {song.tied ? " · tied" : ""}
        </span>
      </div>
    </Proof>
  );
}
function Deck<T extends Album>({
  items,
  children,
}: {
  items: T[];
  children: (a: T, i: number) => ReactNode;
}) {
  return (
    <div className="cr-deck">
      {items.map((a, i) => (
        <article className="cr-card" key={JSON.stringify([i, a.id])}>
          {children(a, i)}
        </article>
      ))}
    </div>
  );
}
function Flip({
  a,
  inspect,
}: {
  a: Extract<Result, { panel: "trap" }>["items"][number];
  inspect: Inspect;
}) {
  const [back, flip] = useState(false);
  const show = !!a.flip && back;
  return (
    <>
      <Sleeve a={a} inspect={inspect} />
      <div className="cr-side" key={String(show)}>
        {show ? (
          <>
            <small className="cr-tag">
              {a.flip?.[0]?.count === 0
                ? "Try an unheard track in this selection"
                : "The other tracks"}
            </small>
            {a.flip?.map((t, i) => (
              <SongLink key={i} song={t} inspect={inspect} />
            ))}
          </>
        ) : (
          <>
            {a.count === 1 ? (
              <p>Only one song tried so far in this selection.</p>
            ) : (
              <>
                <div className="cr-share">
                  <strong>{Math.floor(a.share * 100)}%</strong> of plays
                </div>
                <div className="cr-strip">
                  <i style={{ width: a.share * 100 + "%" }} />
                </div>
              </>
            )}
            <SongLink song={a.hit} inspect={inspect} />
          </>
        )}
      </div>
      {a.flip ? (
        <button
          className="cr-btn"
          aria-pressed={show}
          onClick={() => flip(!show)}
        >
          {show ? "Back to the hit" : "Flip the sleeve"}
        </button>
      ) : (
        <small>
          We need the tracklist for this edition to suggest another song.
        </small>
      )}
    </>
  );
}
function Mystery({
  a,
  inspect,
  i,
  mood,
}: {
  mood: string;
  a: Extract<Result, { panel: "lucky" }>["items"][number];
  inspect: Inspect;
  i: number;
}) {
  const [seen, set] = useState(false);
  return (
    <>
      <small className="cr-tag">Mystery record 0{i + 1}</small>
      {seen ? (
        <>
          <Sleeve a={a} inspect={inspect} />
          <p>
            {mood === "any"
              ? "A surprise from your selection."
              : mood === "adventure"
                ? "Drawn from the less played records."
                : "Drawn from the old favorites."}
          </p>
          <Proof id={a.peakEvidence} inspect={inspect}>
            {month(a.peak)} · {count(a.peakCount, "track play")} in its busiest
            month
          </Proof>
        </>
      ) : (
        <>
          <div className="cr-unknown" aria-hidden="true">
            <span>?</span>
          </div>
          <h3>
            {[a.decade ? a.decade + "s" : "", a.genre]
              .filter(Boolean)
              .join(" · ") || "A record from your past"}
          </h3>
          <p>
            Tracks from this record played {times(a.peakCount)} in{" "}
            {month(a.peak)}.
          </p>
        </>
      )}
      <button className="cr-btn" onClick={() => set(!seen)}>
        {seen ? "Hide again" : "Reveal the sleeve"}
      </button>
    </>
  );
}
function Links({
  a,
  inspect,
}: {
  a: Extract<Result, { panel: "credits" }>["items"][number];
  inspect: Inspect;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Sleeve a={a} inspect={inspect} />
      <button
        aria-expanded={open}
        className="cr-credit"
        onClick={() => setOpen(!open)}
      >
        <small>{a.person.role || "Contributor"}</small>
        <strong>{a.person.name}</strong>
        <span>
          {open
            ? "Collapse ↑"
            : "Follow to " +
              a.others.length +
              (a.others.length === 1 ? " album ↓" : " albums ↓")}
        </span>
      </button>
      {open && (
        <div className="cr-rows">
          {a.others.map((b) => (
            <Proof key={b.id} id={b.evidence} inspect={inspect}>
              <Art album={b} />
              <div>
                <b>{b.title}</b>
                <span>
                  {b.artist} · {b.role || "Contributor"}
                </span>
                <small>
                  {b.last
                    ? "Last played " + stamp(b.last)
                    : "No recorded plays"}
                  {b.source ? " · " + b.source : ""}
                </small>
              </div>
            </Proof>
          ))}
        </div>
      )}
      {a.source && <small>Credits from {a.source}</small>}
    </>
  );
}
function Shelves({ data: d, inspect }: Pick<Props, "data" | "inspect">) {
  switch (d.panel) {
    case "trap":
      return (
        <Deck items={d.items}>{(a) => <Flip a={a} inspect={inspect} />}</Deck>
      );
    case "second":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <h3>Played in order once, on {stamp(a.run.day)}</h3>
              <Proof id={a.run.evidence} inspect={inspect}>
                {a.run.listener} · {a.run.count} tracks
              </Proof>
              {a.run.laterDay && (
                <small>
                  More track plays since then · last on {stamp(a.run.laterDay)}
                </small>
              )}
            </>
          )}
        </Deck>
      );
    case "lucky":
      return (
        <Deck items={d.items}>
          {(a, i) => <Mystery a={a} i={i} mood={d.mood} inspect={inspect} />}
        </Deck>
      );
    case "pair":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <Proof id={a.forward.evidence} inspect={inspect} accent>
                {a.partner.title} came straight after {a.title} in{" "}
                {count(a.forward.count, "session")}
                {a.tied ? " · tied for first" : ""}
              </Proof>
              <Sleeve a={a.partner} inspect={inspect} />
              <Proof id={a.reverse.evidence} inspect={inspect}>
                ↑{" "}
                {a.reverse.count
                  ? "In reverse in " + count(a.reverse.count, "session")
                  : "Never in reverse here"}
              </Proof>
            </>
          )}
        </Deck>
      );
    case "steady":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <h3>{a.months.length} months in rotation</h3>
              <p>Best monthly rank · #{a.best}</p>
              <div className="cr-months">
                {a.months.map((m) => (
                  <Proof inspect={inspect} id={m.evidence} key={m.month}>
                    <div>
                      {month(m.month)}
                      <b>{plays(m.count)}</b>
                    </div>
                  </Proof>
                ))}
              </div>
            </>
          )}
        </Deck>
      );
    case "middle":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <h3>{a.artist}</h3>
              <small>
                {a.useTime
                  ? "Measured listening"
                  : "Using plays because some durations are missing"}
              </small>
              <div className="cr-rows">
                {a.timeline.map((t) => (
                  <Proof
                    key={t.id}
                    inspect={inspect}
                    id={t.evidence}
                    accent={t.highlight}
                  >
                    <Art album={t} />
                    <div>
                      <b>
                        {t.highlight ? "● " : ""}
                        {t.title}
                      </b>
                      <span>
                        {t.release} ·{" "}
                        {!t.count
                          ? "No plays in this selection" +
                            (t.lastKnown
                              ? " · Last played " + stamp(t.lastKnown)
                              : "")
                          : a.useTime
                            ? duration(t.score)
                            : plays(t.score) +
                              (t.missing ? " · Time unknown" : "")}
                      </span>
                    </div>
                  </Proof>
                ))}
              </div>
            </>
          )}
        </Deck>
      );
    case "minutes":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <h3>This fits · {duration(a.seconds)}</h3>
              <div className="cr-strip">
                <i
                  style={{ width: (a.seconds * 100) / (d.budget * 60) + "%" }}
                />
              </div>
              <p>
                {d.budget * 60 === a.seconds
                  ? "A perfect fit"
                  : duration(d.budget * 60 - a.seconds) + " to spare"}
                {a.last ? " · Last heard " + stamp(a.last) : ""}
              </p>
              {a.source && <small>Running time from {a.source}</small>}
            </>
          )}
        </Deck>
      );
    case "seasons":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <div className="cr-rows">
                {a.months.map((m) => (
                  <div key={m.month}>
                    <small className="cr-tag">{monthNames[m.month - 1]}</small>
                    <div className="cr-months">
                      {m.years.map((y) => (
                        <Proof key={y.year} inspect={inspect} id={y.evidence}>
                          <div>
                            {y.year}
                            <b>{plays(y.count)}</b>
                          </div>
                        </Proof>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Deck>
      );
    case "credits":
      return (
        <Deck items={d.items}>{(a) => <Links a={a} inspect={inspect} />}</Deck>
      );
    case "original":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <small className="cr-tag">On the compilation</small>
              <Sleeve a={a} inspect={inspect} />
              <Proof id={a.evidence} inspect={inspect}>
                <div>
                  <b>{a.track}</b>
                  {plays(a.count)}{" "}
                  {d.from === d.through
                    ? "on " + stamp(d.from)
                    : "in this selection"}
                </div>
              </Proof>
              <small>Saved history through {stamp(d.through)}</small>
              <Proof id={a.sourceEvidence} inspect={inspect}>
                {plays(a.sourceCount)} on this compilation
              </Proof>
              <Proof id={a.recordingEvidence} inspect={inspect}>
                {plays(a.recordingCount)} across all linked versions
              </Proof>
              <small className="cr-tag">Likely earlier album</small>
              <Sleeve a={a.original} inspect={inspect} />
              {a.tracklist.map((t) => (
                <Proof
                  key={t.position}
                  id={t.evidence}
                  inspect={inspect}
                  accent={t.highlight}
                >
                  {t.position} · {t.title}
                </Proof>
              ))}
              {a.source && <small>Metadata from {a.source}</small>}
            </>
          )}
        </Deck>
      );
    case "lending":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <Proof id={a.evidence} inspect={inspect}>
                {a.sampler} tried {a.sampled === 1 ? "one track" : "two tracks"}
              </Proof>
              <Proof id={a.runEvidence} inspect={inspect} accent>
                {a.donor} played it in order {times(a.runs)}
              </Proof>
              <SongLink
                song={a.hit}
                inspect={inspect}
                label={a.donor + "’s most played"}
              />
            </>
          )}
        </Deck>
      );
    case "sealed":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <small className="cr-tag">
                {a.drawn ? "★ Your random pick" : "No recorded household plays"}
              </small>
              <Sleeve a={a} inspect={inspect} />
              <h3>In the library since {stamp(a.added)}</h3>
              {d.historyStart && (
                <p>
                  No household plays recorded from {stamp(d.historyStart)} to{" "}
                  {stamp(d.through)}.
                </p>
              )}
              <p>{a.genres.join(" · ")}</p>
              {a.source && <small>Library entry from {a.source}</small>}
            </>
          )}
        </Deck>
      );
    case "then":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <small className="cr-tag">
                {a.changed
                  ? "The most played song changed"
                  : a.before.tied || a.after.tied
                    ? "A tie leaves the result open"
                    : "The same song stayed on top"}
              </small>
              <SongLink
                song={a.before}
                inspect={inspect}
                label={"First recorded month · " + month(a.before.month)}
              />
              <SongLink
                song={a.after}
                inspect={inspect}
                label={
                  "Last month played in this selection · " +
                  month(a.after.month) +
                  (a.after.partial ? " through " + stamp(d.through) : "")
                }
              />
            </>
          )}
        </Deck>
      );
    case "evening":
      return (
        <Deck items={d.items}>
          {(a) => (
            <>
              <Sleeve a={a} inspect={inspect} />
              <small className="cr-tag">
                {a.listener}’s evening · {stamp(a.day)} – {stamp(a.tomorrow)}
              </small>
              <h3>{duration(a.seconds)} with this record</h3>
              <p>
                Other albums are included below.{" "}
                {d.through < a.tomorrow
                  ? "The selected end date cuts this evening off at midnight."
                  : ""}
              </p>
              <div className="cr-rows">
                {a.sequence.map((s, i) => (
                  <Proof
                    key={i}
                    id={s.evidence}
                    inspect={inspect}
                    accent={s.highlight}
                  >
                    <div>
                      <small>
                        {s.day !== a.day &&
                          a.sequence[i - 1]?.day !== s.day && (
                            <b>After midnight · {stamp(s.day)}</b>
                          )}
                        {stamp(s.at, true).slice(-8)} · {plays(s.count)}
                      </small>
                      <b>{s.title}</b>
                      <span>{s.artist}</span>
                    </div>
                  </Proof>
                ))}
              </div>
              <Proof id={a.nightEvidence} inspect={inspect}>
                See all recorded plays that evening
              </Proof>
            </>
          )}
        </Deck>
      );
    case "challenge":
      return null;
  }
}

type Note = { id: string; track: string; keep: boolean; at: string };
type Picked = Pick<Album, "title" | "id" | "artist" | "image"> & {
  notes: Note[];
};
function validPicks(value: unknown): value is Picked[] {
  return (
    Array.isArray(value) &&
    value.length <= 5 &&
    value.every(
      (p) =>
        p &&
        typeof p.id === "string" &&
        typeof p.title === "string" &&
        typeof p.artist === "string" &&
        (p.image === null || typeof p.image === "string") &&
        Array.isArray(p.notes) &&
        p.notes.every(
          (n: Note) =>
            n &&
            typeof n.id === "string" &&
            typeof n.at === "string" &&
            typeof n.track === "string" &&
            typeof n.keep === "boolean",
        ),
    )
  );
}
function ListeningNote({
  s,
  note,
  save,
  remove,
  busy,
  inspect,
}: {
  remove: () => void;
  s: NoteSession;
  note?: Note;
  save: (n: Note) => void;
  busy: boolean;
  inspect: Inspect;
}) {
  const [track, choose] = useState(note?.track || s.tracks[0]);
  const [keep, vote] = useState(note?.keep ?? true);
  return (
    <form
      className="cr-note"
      onSubmit={(e) => {
        e.preventDefault();
        save({ track, keep, id: s.id, at: s.at });
      }}
    >
      <Proof id={s.evidence} inspect={inspect}>
        <b>
          {stamp(s.at, true)} · {s.profile}
        </b>
      </Proof>
      {note && (
        <p>
          Saved · {note.track} ·{" "}
          {note.keep ? "Suggest again" : "Skip next month"}
        </p>
      )}
      <label>
        Standout track
        <select value={track} onChange={(e) => choose(e.target.value)}>
          {s.tracks.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <label>
        Next month
        <select
          value={keep ? "yes" : "no"}
          onChange={(e) => vote(e.target.value === "yes")}
        >
          <option value="yes">Suggest again next month</option>
          <option value="no">Skip next month’s suggestion</option>
        </select>
      </label>
      <button
        className="cr-btn"
        disabled={busy || (note?.track === track && note.keep === keep)}
      >
        {note ? "Update note" : "Save note"}
      </button>
      {note && (
        <button
          className="cr-text"
          type="button"
          disabled={busy}
          onClick={remove}
        >
          Remove note
        </button>
      )}
    </form>
  );
}
type ChallengeData = Extract<Result, { panel: "challenge" }>;
function Challenge({
  data: d,
  options,
  setOptions,
  inspect,
}: Omit<Props, "data"> & { data: ChallengeData }) {
  const scope = (m: string) => JSON.stringify([d.profile, m]);
  const journal = useJournal<unknown>("challenge", scope(d.month), []);
  const [y, m] = d.month.split("-").map(Number);
  const lastMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const last = useJournal<unknown>("challenge", scope(lastMonth), []);
  const previous = validPicks(last.value) ? last.value : [];
  if (!validPicks(journal.value))
    return (
      <div className="cr-empty" role="alert">
        This shelf is unreadable. Your saved data is unchanged.
      </div>
    );
  const picks = journal.value;
  const focus = picks.find((a) => a.id === options.pick);
  const unpicked = (a: Picked | Album) => !picks.some((p) => p.id === a.id);
  const carry = previous.filter((p) => p.notes[0]?.keep && unpicked(p));
  const busy = journal.busy || !!journal.error;
  const add = ({ id, title, artist, image }: Picked | Album) =>
    void journal.save([...picks, { id, title, artist, image, notes: [] }]);
  const remove = (p: Picked) => {
    if (
      p.notes.length &&
      !window.confirm(
        "Remove this record and its saved notes for " + month(d.month) + "?",
      )
    )
      return;
    void journal.save(picks.filter((a) => a.id !== p.id));
  };
  function remember(item: Picked, id: string, note?: Note) {
    if (
      !note &&
      !window.confirm(
        "Remove this shared listening note? The record will stay on the shelf.",
      )
    )
      return;
    const notes = [
      ...item.notes.filter((n) => n.id !== id),
      ...(note ? [note] : []),
    ].sort((a, b) => b.at.localeCompare(a.at));
    void journal.save(
      picks.map((a) => (a.id === item.id ? { ...a, notes } : a)),
    );
  }
  return (
    <>
      <div className="cr-challenge">
        <h3>
          {month(d.month)} · {d.profile || "Household"}
        </h3>
        <p role="status">
          {journal.busy
            ? "Loading…"
            : picks.length +
              " of 5 picked · " +
              picks.filter((p) => p.notes.length).length +
              " reviewed"}
        </p>
        <p>
          Everyone with access to Wrapped can see these notes. Open a saved note
          to update or remove it. Removing the last note marks that record as
          unreviewed.
        </p>
        {journal.error && (
          <p role="alert">
            {journal.error}{" "}
            <button className="cr-text" onClick={() => void journal.reload()}>
              Reload shelf
            </button>
          </p>
        )}
        <div className="cr-picks">
          {picks.map((a) => (
            <div key={a.id}>
              <button
                className="cr-pick"
                aria-pressed={a.id === focus?.id}
                onClick={() =>
                  setOptions({ pick: a.id === focus?.id ? "" : a.id })
                }
              >
                <Art album={{ ...a, count: 0, evidence: null }} />
                <b>{a.title}</b>
                <span>{a.artist}</span>
                <small>
                  {a.notes.length
                    ? (a.notes[0].keep
                        ? "Suggest again · "
                        : "Skip next month · ") + a.notes[0].track
                    : "Open listening notes"}
                </small>
              </button>
              <button
                className="cr-text"
                disabled={busy}
                onClick={() => remove(a)}
              >
                Remove
              </button>
            </div>
          ))}
          {Array.from({ length: 5 - picks.length }, (_, i) => (
            <span aria-hidden="true" key={i} className="cr-slot">
              0{picks.length + i + 1}
            </span>
          ))}
        </div>
        {carry.length > 0 && picks.length < 5 && (
          <div className="cr-controls">
            Suggested from {month(lastMonth)}
            {carry.map((p) => (
              <button
                key={p.id}
                disabled={busy}
                className="cr-btn"
                onClick={() => add(p)}
              >
                + {p.title}
              </button>
            ))}
          </div>
        )}
        {focus && (
          <div className="cr-sessions">
            <h3>{focus.title} · Listening notes</h3>
            <small>
              One note per estimated session. Saved in Wrapped and shared with
              everyone who can open this dashboard.
            </small>
            {d.sessions.length === 0 && (
              <p>No imported plays this month yet. Come back after a listen.</p>
            )}
            <div className="cr-deck">
              {d.sessions.map((s) => {
                const note = focus.notes.find((n) => n.id === s.id);
                return (
                  <ListeningNote
                    key={JSON.stringify([focus.id, s.id, note])}
                    s={s}
                    note={note}
                    inspect={inspect}
                    busy={busy}
                    save={(n) => remember(focus, s.id, n)}
                    remove={() => remember(focus, s.id)}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
      <Deck items={d.items}>
        {(a) => (
          <>
            <Sleeve a={a} inspect={inspect} />
            {a.last && <p>Last played {stamp(a.last)}</p>}
            <button
              className="cr-btn"
              disabled={busy || !unpicked(a) || picks.length === 5}
              onClick={() => add(a)}
            >
              {!unpicked(a)
                ? "On your shelf"
                : picks.length === 5
                  ? "Shelf full"
                  : "Add to shelf"}
            </button>
          </>
        )}
      </Deck>
    </>
  );
}

function Controls({
  data: d,
  options,
  setOptions: change,
}: Omit<Props, "inspect">) {
  const update = (patch: Filters) => change({ cratePage: "", ...patch });
  const shuffle = () =>
    update({ deal: crypto.getRandomValues(new Uint32Array(1))[0].toString() });
  const hint =
    d.panel === "credits" ? "Album, artist, name or role" : "Album or artist";
  return (
    <div className="cr-controls">
      {d.panel !== "lucky" && (
        <form
          key={d.find + hint}
          onSubmit={(e) => {
            e.preventDefault();
            update({
              find: String(
                new FormData(e.currentTarget).get("find") || "",
              ).trim(),
            });
          }}
        >
          <input
            type="search"
            aria-label={"Find by " + hint.toLowerCase()}
            placeholder={hint}
            maxLength={120}
            name="find"
            defaultValue={d.find}
          />
          <button className="cr-btn">Find</button>
          {d.find && (
            <button
              type="button"
              className="cr-text"
              onClick={() => update({ find: "" })}
            >
              Clear
            </button>
          )}
        </form>
      )}
      {d.panel === "lucky" && (
        <>
          <select
            aria-label="Release decade"
            value={d.decade || ""}
            onChange={(e) => update({ decade: e.target.value })}
          >
            <option value="">All decades</option>
            {d.decades.map((m) => (
              <option key={m} value={m}>
                {m}s
              </option>
            ))}
          </select>
          <select
            aria-label="Adventure level"
            value={d.mood}
            onChange={(e) => update({ mood: e.target.value })}
          >
            <option value="any">Surprise me</option>
            <option value="familiar">Old favorites</option>
            <option value="adventure">Records you play less</option>
          </select>
          <button className="cr-btn" onClick={shuffle}>
            Deal again
          </button>
        </>
      )}
      {d.panel === "minutes" && (
        <form
          key={d.budget}
          onSubmit={(e) => {
            e.preventDefault();
            update({
              minutes: String(new FormData(e.currentTarget).get("minutes")),
            });
          }}
        >
          <input
            required
            aria-label="Minutes available"
            type="number"
            min={1}
            max={1440}
            name="minutes"
            defaultValue={d.budget}
          />{" "}
          minutes
          <button className="cr-btn">Fit my time</button>
          <small>{d.timed} known runtimes</small>
        </form>
      )}
      {d.panel === "seasons" && (
        <select
          aria-label="Recurring month"
          value={d.season || ""}
          onChange={(e) => update({ season: e.target.value })}
        >
          <option value="">All months</option>
          {monthNames.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
      )}
      {d.panel === "credits" && (
        <small>
          {count(d.people, "person", "people")} with matching credits
        </small>
      )}
      {d.panel === "original" && (
        <select
          aria-label="Compilation share"
          value={options.allLinks === "1" ? "1" : ""}
          onChange={(e) => update({ allLinks: e.target.value })}
        >
          <option value="">Mostly played on a compilation</option>
          <option value="1">All candidate matches</option>
        </select>
      )}
      {d.panel === "lending" && !d.profile && (
        <select
          aria-label="Borrower"
          value={d.listener}
          onChange={(e) => update({ listener: e.target.value })}
        >
          <option value="">All borrowers</option>
          {d.listeners.map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
      )}
      {d.panel === "sealed" && (
        <>
          <select
            aria-label="Unplayed album genre"
            value={d.genre}
            onChange={(e) => update({ shelfGenre: e.target.value, deal: "" })}
          >
            <option value="">All genres</option>
            {d.genres.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <button className="cr-btn" disabled={!d.total} onClick={shuffle}>
            Pull at random
          </button>
          <small>
            {d.indexed.toLocaleString("en-GB")} dated library entries
            {d.notice && " · " + d.notice}
          </small>
        </>
      )}
      {d.panel === "challenge" && (
        <form
          key={d.month}
          onSubmit={(e) => {
            e.preventDefault();
            update({
              monthOfPicks: String(new FormData(e.currentTarget).get("month")),
              pick: "",
            });
          }}
        >
          <input
            type="month"
            name="month"
            aria-label="Challenge month"
            defaultValue={d.month}
            min={d.start}
            max={d.end}
            required
          />
          <button className="cr-btn">Open month</button>
        </form>
      )}
    </div>
  );
}
export default function Crates(props: Props) {
  const { data: d, options, setOptions, inspect, change } = props;
  const expand = () =>
    change({
      year: "all",
      from: "",
      to: "",
      week: "",
      month: "",
      atlasDay: "",
      atlasWeek: "",
      "opt.cratePage": "",
    });
  const [title, intro, empty] = panels[d.panel];
  const open = (panel: string) =>
    setOptions({
      ...Object.fromEntries(
        Object.keys(options)
          .filter((k) => k !== "listener")
          .map((k) => [k, ""]),
      ),
      panel,
    });
  const numbered = groups.flatMap((g) => g.panels);
  const i = numbered.indexOf(d.panel);
  const step = (by: number) =>
    open(numbered[(i + by + numbered.length) % numbered.length]);
  return (
    <section className="cr" data-panel={d.panel}>
      <div className="cr-menu">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="eyebrow">{g.title}</div>
            {g.panels.map((p) => (
              <button
                key={p}
                aria-label={panels[p][0]}
                aria-pressed={d.panel === p}
                onClick={() => open(p)}
              >
                {panels[p][0]}
                <small>{hints[p]}</small>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="cr-content">
        <div className="cr-mobile">
          <button aria-label="Previous shelf" onClick={() => step(-1)}>
            ←
          </button>
          <select
            aria-label="Rediscovery shelf"
            value={d.panel}
            onChange={(e) => open(e.target.value)}
          >
            {groups.map((g) => (
              <optgroup key={g.title} label={g.title}>
                {g.panels.map((p) => (
                  <option key={p} value={p}>
                    {panels[p][0]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button aria-label="Next shelf" onClick={() => step(1)}>
            →
          </button>
        </div>
        <div className="cr-banner">
          <div className="eyebrow">
            Record Room · Shelf {String(i + 1).padStart(2, "0")} /{" "}
            {numbered.length}
          </div>
          <h2>{title}</h2>
          <p>{intro}</p>
          {[
            "second",
            "minutes",
            "credits",
            "lending",
            "original",
            "then",
            "evening",
          ].includes(d.panel) && (
            <small>
              {d.panel === "lending"
                ? "Whole household"
                : d.profile || "All profiles"}{" "}
              ·{" "}
              {d.panel === "second" && d.historyStart
                ? "History from " + stamp(d.historyStart) + " to "
                : "History through "}
              {stamp(d.through)}
            </small>
          )}
          {d.panel === "trap" && d.trackFilter && (
            <small>
              We compare the chosen song with all tracks from that album in this
              selection.
            </small>
          )}
        </div>
        <Controls {...props} />
        {d.panel === "challenge" && <Challenge {...props} data={d} />}
        {d.panel !== "challenge" && (
          <Shelves
            key={JSON.stringify([
              d.panel,
              d.profile,
              d.through,
              options.deal,
              options.mood,
              options.decade,
            ])}
            data={d}
            inspect={inspect}
          />
        )}
        {!d.total && (
          <div className="cr-empty">
            <h3>No matching records</h3>
            <p>
              {d.find ? "Clear your search or try another artist. " : ""}
              {empty}
            </p>
            {d.panel === "minutes" && d.shortest && d.shortest <= 86400 && (
              <button
                className="cr-btn"
                onClick={() =>
                  setOptions({
                    minutes: String(Math.ceil(d.shortest! / 60)),
                    cratePage: "",
                  })
                }
              >
                Try the shortest record · {duration(d.shortest)}
              </button>
            )}
            {d.canExpand && d.panel !== "challenge" && (
              <button className="cr-btn" onClick={expand}>
                {d.panel === "seasons"
                  ? "Compare across years"
                  : "Check all years"}
              </button>
            )}
          </div>
        )}
        {!!d.total && (
          <div className="cr-pages">
            <span>
              {d.total.toLocaleString("en-GB")}{" "}
              {d.total === 1 ? "result" : "results"}
            </span>
            {d.pages > 1 && (
              <>
                <button
                  className="cr-btn"
                  disabled={d.page === 1}
                  onClick={() => setOptions({ cratePage: String(d.page - 1) })}
                >
                  Previous
                </button>
                <span>
                  {d.page} / {d.pages}
                </span>
                <button
                  className="cr-btn"
                  disabled={d.page === d.pages}
                  onClick={() => setOptions({ cratePage: String(d.page + 1) })}
                >
                  Next
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
