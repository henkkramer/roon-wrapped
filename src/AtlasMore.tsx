import { useState, type ReactNode } from "react";
import { Proof, type MoreProps } from "./More";
import { formatDate as date } from "./timezone";
import { elapsed, count, playCount } from "./format";
import { arc, point, sectorStart } from "./radial";
import "./atlas-more.css";

type Handle = string | null;
type ProofRef = { evidence: Handle };
type Song = {
  artist: string;
  track: string;
  image: string | null;
  album: string;
};
type Paged<T> = { page: number; pages: number; total: number; items: T[] };
type Week = { day: string } & ProofRef;
type Watch = Song &
  ProofRef & { weekday: number; slot: number; hitCount: number; weeks: Week[] };
type Hour = ProofRef & { hour: number; seconds: number; days: number };
type Half = { slot: number; plays: number; artist?: string; lift?: number };
type Ratio = ProofRef & {
  plays: number;
  hits: number;
  days: number;
  artists: string[];
  all: Handle;
};
type Friday = { slot: number; friday: Ratio; other: Ratio; ahead: boolean };
type Window = Omit<Hour, "hour"> & { slot: number; active: number };
type Visit = { album: string; artist: string; color: number; plays: number };
type Moment = { at: string; profile: string } & ProofRef;
type Genre = ProofRef & {
  genre: string;
  plays: number;
  named: number;
  artists: ({ artist: string; plays: number } & ProofRef)[];
};
type Marker = {
  day: string;
  days: number;
  track: string;
  artist: string;
} & ProofRef;
type Roots = ProofRef & {
  genre: string;
  first: Marker;
  returns: Marker | null;
  range: Marker | null;
  days: number;
  artists: number;
};
type Spread = {
  profile: string | null;
  value: number | null;
  count: number;
  median: number | null;
  excluded: number;
  years: ({ year: number; plays: number } & ProofRef)[];
};
type Tag = { genre: string; n: number; both: number };
type ReturnAlbum = Song & ProofRef & { debut: string; back: string };
type Annual = {
  year: number;
  newAlbums: number;
  pending: number;
  returns: ReturnAlbum[];
  recent: number;
  older: number;
  total: number;
  unknown: number;
  recentProof: Handle;
  olderProof: Handle;
  missingProof: Handle;
};
type Stats =
  | ({ panel: 112 } & Paged<Watch>)
  | {
      panel: 113;
      slots: Hour[];
      hour: number;
      days: number;
      calendar: ({ day: string; seconds: number } & ProofRef)[];
      missing: number;
    }
  | {
      panel: 114;
      slot: number;
      total: number;
      slots: Half[];
      artists: (Required<Pick<Half, "artist" | "lift" | "plays">> &
        ProofRef & { days: number; total: number })[];
    }
  | { panel: 115; artists: number; slots: Friday[]; first: number | null }
  | {
      panel: 116;
      slots: Window[];
      best: number | null;
      ties: number;
      missing: number;
    }
  | ({ panel: 117 } & Paged<
      Song &
        ProofRef & { plays: number; runs: number; longest: number; all: Handle }
    >)
  | ({ panel: 118; order: string } & Paged<
      Moment & {
        visits: Visit[];
        albums: number;
        changes: number;
        longest: number;
        plays: number;
      }
    >)
  | ({
      panel: 119;
      gap: number;
      buckets: { total: number; same: number }[];
    } & Paged<Moment & { from: string; to: string; seconds: number }>)
  | ({ panel: 120; direction: string } & Paged<
      Moment & {
        years: number;
        position: number;
        from: string;
        to: string;
        path: number[];
        all: Handle;
      }
    >)
  | ({ panel: 121 } & Paged<
      Moment & { tracks: Song[]; repeat: Song | null; next: Handle }
    >)
  | ({ panel: 122 } & Paged<Genre>)
  | ({ panel: 123 } & Paged<Roots>)
  | { panel: 124; selected: string | null; people: Spread[] }
  | ({ panel: 125; tags: Tag[]; first?: string; second?: string } & Paged<
      Song & ProofRef & { tags: string[]; plays: number }
    >)
  | { panel: 126; years: Annual[]; asOf: string; missing: number };
type Props = MoreProps<Stats>;
type Panel<N extends number> = MoreProps<Extract<Stats, { panel: N }>>;
type Inspect = Props["inspect"];
const days = "Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split(
  " ",
);
const pct = (n: number) =>
  n.toLocaleString("en-GB", { style: "percent", maximumFractionDigits: 1 });
const pad = (n: number) => String(n).padStart(2, "0");
const clock = (minutes: number) =>
  pad(Math.floor(minutes / 60) % 24) + ":" + pad(minutes % 60);
const interval = (slot: number, step: number, duration = step) =>
  clock(slot * step) + "–" + clock(slot * step + duration);
const colors = [
  "#9a405d",
  "#e9a874",
  "#4c8f8c",
  "#a294cb",
  "#4c83b6",
  "#d66883",
  "#8ea662",
  "#a48672",
];
const stamp = (x: Moment) => x.profile + " · " + date(x.at, true);
const sleeveColor = (index: number) =>
  colors[index] ?? `hsl(${(index * 137.5) % 360} 48% 58%)`;

function Cover({ song }: { song: Song }) {
  return (
    <span className="f-art">
      {song.image && (
        <img
          alt=""
          loading="lazy"
          src={"/api/art/" + encodeURIComponent(song.image)}
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
function Note({ children }: { children: ReactNode }) {
  return <div className="more-note">{children}</div>;
}
function Empty({ children }: { children: ReactNode }) {
  return <div className="more-empty">{children}</div>;
}
function Missing({ n }: { n: number }) {
  return n ? (
    <Note>We left out {playCount(n)} with no measured time.</Note>
  ) : null;
}
function Bar({ ratio, alt = false }: { ratio: number; alt?: boolean }) {
  return (
    <div className={"am-bar" + (alt ? " am-alt" : "")} aria-hidden="true">
      <i style={{ width: pct(ratio) }} />
    </div>
  );
}
function Pager({
  page,
  pages,
  total,
  choose,
}: {
  page: number;
  pages: number;
  total: number;
  choose: Props["setOptions"];
}) {
  return pages > 1 ? (
    <div className="more-controls am-pages">
      <button
        className="more-button"
        disabled={page === 1}
        onClick={() => choose({ page: String(page - 1) })}
      >
        Previous
      </button>
      <span aria-live="polite">
        {page} / {pages} · {total.toLocaleString("en-GB")} results
      </span>
      <button
        className="more-button"
        disabled={page === pages}
        onClick={() => choose({ page: String(page + 1) })}
      >
        Next
      </button>
    </div>
  ) : null;
}
function Deck<T>({
  list,
  choose,
  empty,
  render,
}: {
  list: Paged<T>;
  choose: Props["setOptions"];
  empty: string;
  render: (item: T, i: number) => ReactNode;
}) {
  if (!list.items.length) return <Empty>{empty}</Empty>;
  return (
    <>
      <Pager {...list} choose={choose} />
      <div className="more-grid">
        {list.items.map((item, i) => (
          <div className="more-card am-box" key={list.page + "-" + i}>
            {render(item, i)}
          </div>
        ))}
      </div>
    </>
  );
}
function WatchList({ data, inspect, setOptions }: Panel<112>) {
  return (
    <>
      <Note>
        At least two starts on different dates, on the same weekday and within
        the same quarter hour. Each square is one matching weekday in the
        recorded span. Colored dates open that week’s plays. Empty squares mean
        no matching start was recorded.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="No recurring quarter hours yet. Try All time to compare more weeks."
        render={(x) => (
          <>
            <div className="eyebrow">
              {days[x.weekday]} · {interval(x.slot, 15)}
            </div>
            <div className="f-song">
              <Cover song={x} />
              <div>
                <h3>{x.track}</h3>
                {x.artist}
              </div>
            </div>
            <div
              className="am-calendar"
              role="group"
              aria-label={days[x.weekday] + " listening calendar"}
            >
              {x.weeks.map((w) =>
                w.evidence ? (
                  <button
                    key={w.day}
                    title={date(w.day)}
                    aria-label={x.track + " on " + date(w.day)}
                    onClick={() => inspect(w.evidence!)}
                  />
                ) : (
                  <span
                    key={w.day}
                    title={date(w.day) + " · No matching start"}
                  />
                ),
              )}
            </div>
            <div className="am-line">
              <Proof inspect={inspect} id={x.evidence}>
                {x.hitCount} of {count(x.weeks.length, "week")}
              </Proof>
              <Note>
                {date(x.weeks[0].day)} – {date(x.weeks.at(-1)!.day)}
              </Note>
            </div>
          </>
        )}
      />
    </>
  );
}
function Dial({ data, inspect, setOptions }: Panel<113>) {
  const [regular, setRegular] = useState(false);
  const { slots, hour, days, calendar } = data;
  const selected = slots[hour];
  const value = (s: Hour) => (regular ? s.days : s.seconds);
  const format = (s: Hour) =>
    regular ? pct(s.days / days) : elapsed(s.seconds);
  const peak = Math.max(...slots.map(value));
  const peaks = slots.filter((x) => value(x) === peak);
  if (!selected || !days || !peak)
    return (
      <Empty>
        Measure some listening time to compare the hours. Try another date
        range.
      </Empty>
    );
  const choose = (slot: number) => setOptions({ slot: String(slot) });
  return (
    <>
      <div className="more-hero more-grid am-dial">
        <svg
          viewBox="-185 -185 370 370"
          role="group"
          aria-label="Listening by hour"
        >
          {[112, 144, 176].map((r) => (
            <circle
              key={r}
              r={r}
              fill="none"
              stroke="#ffffff30"
              strokeDasharray="2 4"
            />
          ))}
          {slots.map((s) => {
            const start = sectorStart(s.hour, 15, "hour"),
              label = clock(s.hour * 60) + " · " + format(s),
              active = hour === s.hour;
            const [x, y] = point(start + 7.5, 91);
            return (
              <g
                key={s.hour}
                role="button"
                aria-pressed={active}
                tabIndex={0}
                aria-label={label}
                onClick={() => choose(s.hour)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    choose(s.hour);
                  }
                }}
              >
                <title>{label}</title>
                <path d={arc(start, start + 15, 78, 180)} fill="transparent" />
                <path
                  className="am-hour"
                  d={arc(start + 0.3, start + 14.7, 79, 103)}
                  fill={active ? "#ffc4a0" : "#424254"}
                />
                {!!value(s) && (
                  <path
                    d={arc(
                      start + 1.6,
                      start + 13.4,
                      106,
                      106 + (70 * value(s)) / peak,
                    )}
                    fill={active ? "#ffab86" : regular ? "#bbaaf7" : "#87ddd2"}
                  />
                )}
                <text
                  x={x}
                  y={y + 3.5}
                  fill={active ? "#322038" : "#fff"}
                  fontSize={10}
                  textAnchor="middle"
                >
                  {pad(s.hour)}
                </text>
              </g>
            );
          })}
          <g fill="#fff" textAnchor="middle">
            <text y={-21} fontSize={11}>
              {clock(hour * 60)}
            </text>
            <text
              y={6}
              fontSize={Math.min(19, 215 / format(selected).length)}
              fontWeight={700}
            >
              {format(selected)}
            </text>
            <text y={25} fontSize={10}>
              {regular ? "of days" : "in this hour"}
            </text>
          </g>
        </svg>
        <div className="am-box">
          <div className="more-controls">
            {["Listening time", "Days with music"].map((label, i) => (
              <button
                key={label}
                className="more-button"
                aria-pressed={regular === !!i}
                onClick={() => setRegular(!!i)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="eyebrow">
            {regular ? "Most regular" : "Most listening time"} ·{" "}
            {clock(peaks[0].hour * 60)}
            {peaks.length > 1 && " and " + (peaks.length - 1) + " tied"}
          </div>
          <h3>
            {clock(hour * 60)} · {selected.days} of {count(days, "day")}
          </h3>
          <div>
            Choose an hour to see which dates contributed. Dates run from the
            first to last recorded play within your selected calendar range,
            including dates with no plays between them.
          </div>
          <Proof id={selected.evidence} inspect={inspect}>
            {elapsed(selected.seconds)} measured
          </Proof>
          <div className="am-scroll">
            {calendar.map((x) => (
              <button
                key={x.day}
                onClick={() => inspect(x.evidence!)}
                className="am-date"
              >
                <div className="am-line">
                  <span>{date(x.day)}</span>
                  <b>{elapsed(x.seconds)} ↗</b>
                </div>
                <Bar ratio={x.seconds / calendar[0].seconds} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <Note>
        We split measured time at the hour in your local time zone. The calendar
        counts each date once even if multiple profiles were listening. Hours
        without data can include gaps in history.
      </Note>
      <Missing n={data.missing} />
    </>
  );
}
function Morning({ data, inspect, setOptions }: Panel<114>) {
  const { slots, slot, artists } = data;
  if (!data.total)
    return (
      <Empty>
        Choose a period with named artists to compare their listening hours.
      </Empty>
    );
  const choose = (n: number) => setOptions({ slot: String(n) });
  const max = Math.max(...slots.map((s) => s.lift ?? 0), 0.01);
  return (
    <>
      <div className="more-hero am-box">
        <div className="eyebrow">
          {interval(slot, 30)} · {playCount(slots[slot].plays)} with a known
          artist
        </div>
        <h3>
          {artists.length
            ? artists[0].artist +
              " · " +
              pct(artists[0].plays / slots[slot].plays) +
              " of starts"
            : "No regular artist in this half hour"}
        </h3>
        <div className="am-slots" role="group" aria-label="Half hours">
          {slots.map((s) => (
            <button
              key={s.slot}
              aria-pressed={s.slot === slot}
              aria-label={
                interval(s.slot, 30) + " · " + (s.artist || "No regular artist")
              }
              title={s.artist}
              onClick={() => choose(s.slot)}
            >
              <i
                aria-hidden="true"
                style={{ height: pct(Math.max(0, s.lift ?? 0) / max) }}
              />
              <span>{clock(s.slot * 30)}</span>
            </button>
          ))}
        </div>
        <Note>
          Taller bars show a bigger gain in the leading artist’s share of plays
          compared with all hours. Only artists with starts on at least three
          dates in that half hour qualify. We start with the biggest morning
          gain when available. Choose any time to see the breakdown.
        </Note>
      </div>
      <div className="more-controls">
        <label>
          Half hour
          <select value={slot} onChange={(e) => choose(Number(e.target.value))}>
            {slots.map((s) => (
              <option key={s.slot} value={s.slot}>
                {interval(s.slot, 30)} · {playCount(s.plays)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {artists.length ? (
        <div className="more-grid">
          {artists.map((a) => (
            <div key={a.artist} className="more-card am-box">
              <h3>{a.artist}</h3>
              <div>
                <div className="am-line">
                  <Proof inspect={inspect} id={a.evidence}>
                    {playCount(a.plays)} on {count(a.days, "day")}
                  </Proof>
                  <b>{pct(a.plays / slots[slot].plays)}</b>
                </div>
                <Bar ratio={a.plays / slots[slot].plays} />
              </div>
              <div>
                <div className="am-line">
                  <span>
                    All hours · {a.total} of {playCount(data.total)}
                  </span>
                  <b>{pct(a.total / data.total)}</b>
                </div>
                <Bar alt ratio={a.total / data.total} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty>Try a longer date range or a half hour with a taller bar.</Empty>
      )}
    </>
  );
}
function Weekend({ data, inspect }: Panel<115>) {
  const [picked, pick] = useState<number | null>(null);
  const { first, slots } = data;
  const slot =
    picked ??
    first ??
    slots.find((s) => s.friday.plays && s.other.plays)?.slot ??
    24;
  const selected = slots[slot - 24];
  const ratio = (r: Ratio) => (r.plays ? r.hits / r.plays : 0);
  if (!data.artists)
    return (
      <Empty>
        Include Fridays, other weekdays and at least two weekend dates. We need
        an artist with a larger share of starts on weekends than on Monday
        through Thursday.
      </Empty>
    );
  return (
    <>
      <div className="more-hero am-box">
        <div className="eyebrow">
          Friday from noon · {count(data.artists, "weekend favorite")}
        </div>
        <h3>
          {first !== null
            ? "The first sustained shift starts at " + clock(first * 30)
            : "No sustained shift this time"}
        </h3>
        <div>
          We look for two half hours in a row when weekend favorites take a
          larger share on Friday than on Monday through Thursday. Each side
          needs two dates in each half hour.
        </div>
        <div
          className="am-slots am-friday"
          role="group"
          aria-label="Friday compared to Monday through Thursday"
        >
          {slots.map((s) => (
            <button
              key={s.slot}
              aria-pressed={s.slot === slot}
              onClick={() => pick(s.slot)}
              aria-label={
                interval(s.slot, 30) +
                " · " +
                s.friday.plays +
                " Friday plays, " +
                s.other.plays +
                " Monday to Thursday"
              }
            >
              <i style={{ height: pct(ratio(s.friday)) }} />
              <i style={{ height: pct(ratio(s.other)) }} />
              <span>{clock(s.slot * 30)}</span>
            </button>
          ))}
        </div>
        <Note>
          Mint shows Friday. Peach shows Monday through Thursday. Choose a half
          hour to check the songs.
        </Note>
      </div>
      <div className="more-grid">
        {[selected.friday, selected.other].map((r, i) => (
          <div className="more-card am-box" key={i}>
            <div className="eyebrow">
              {i ? "Monday – Thursday" : "Friday"} · {interval(slot, 30)}
            </div>
            <h3>
              {r.plays
                ? pct(ratio(r)) + " weekend favorites"
                : "No recorded starts"}
            </h3>
            <div>{r.artists.join(" · ")}</div>
            <div className="am-line">
              <Proof id={r.evidence} inspect={inspect}>
                {count(r.hits, "favorite play")}
              </Proof>
              <Proof id={r.all} inspect={inspect}>
                {playCount(r.plays)} on {count(r.days, "date")}
              </Proof>
            </div>
          </div>
        ))}
      </div>
      <Note>
        Weekend favorites appeared on at least two Saturday or Sunday dates and
        had a larger share of named artist starts on weekends than on Monday
        through Thursday.
      </Note>
    </>
  );
}
function Silence({ data, inspect }: Panel<116>) {
  const [picked, pick] = useState<number | null>(null);
  const { best, slots, ties } = data;
  if (best == null || !slots.some((s) => s.active))
    return (
      <Empty>
        Choose a period with measured listening time to find the quiet hours.
      </Empty>
    );
  const selected = slots[picked ?? best];
  return (
    <>
      <div className="more-hero am-box">
        <div className="eyebrow">
          Quietest window · {interval(best, 15, 60)}{" "}
          {ties > 1 ? "· " + count(ties, "window") + " tied" : ""}
        </div>
        <h3>{interval(selected.slot, 15, 60)}</h3>
        <div>
          {selected.days
            ? count(selected.days - selected.active, "day") +
              " without recorded listening out of " +
              selected.days
            : "No complete windows available across midnight"}
        </div>
        <div className="am-window" aria-hidden="true">
          {slots.map((s) => (
            <i
              key={s.slot}
              style={{ height: s.days ? pct(s.active / s.days) : 0 }}
              className={s === selected ? "am-current" : ""}
            />
          ))}
        </div>
        <label>
          Move the hour in 15-minute steps
          <input
            type="range"
            min="0"
            max="95"
            step="1"
            value={selected.slot}
            aria-valuetext={interval(selected.slot, 15, 60)}
            onChange={(e) => pick(+e.target.value)}
          />
        </label>
        <div className="am-line">
          <span>00:00</span>
          <span>12:00</span>
          <span>23:45</span>
        </div>
        <div className="am-line">
          <button className="more-button" onClick={() => pick(best)}>
            Quietest hour
          </button>
          <Proof inspect={inspect} id={selected.evidence}>
            {elapsed(selected.seconds)} on {count(selected.active, "day")}
          </Proof>
        </div>
      </div>
      <Note>
        Each bar shows the share of dates with measured music in that hour.
        Windows crossing midnight need both dates in the recorded span. Empty
        dates may include gaps in your history.
      </Note>
      <Missing n={data.missing} />
    </>
  );
}
function Encores({ data, setOptions, inspect }: Panel<117>) {
  return (
    <>
      <Note>
        Two or more consecutive plays of the same recording count as one encore.
        The bar compares encore runs with all starts of that song.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="No immediate repeats in this selection. Try another period."
        render={(x) => (
          <>
            <div className="f-song">
              <Cover song={x} />
              <div>
                <h3>{x.track}</h3>
                {x.artist} · {x.album}
              </div>
            </div>
            <div>
              <div className="am-line">
                <Proof inspect={inspect} id={x.evidence}>
                  {count(x.runs, "encore")}
                </Proof>
                <Proof inspect={inspect} id={x.all}>
                  {playCount(x.plays)} overall
                </Proof>
              </div>
              <Bar ratio={x.runs / x.plays} />
            </div>
            <Note>Longest run · {x.longest} plays in a row</Note>
          </>
        )}
      />
    </>
  );
}
function Jukebox({ data, setOptions, inspect }: Panel<118>) {
  return (
    <>
      <div className="more-controls">
        {[
          ["record", "Longest album runs"],
          ["switches", "Most switches per transition"],
          ["recent", "Most recent"],
        ].map(([value, label]) => (
          <button
            key={value}
            className="more-button"
            aria-pressed={data.order === value}
            onClick={() => setOptions({ order: value, page: "1" })}
          >
            {label}
          </button>
        ))}
      </div>
      <Note>
        Each color stands for an album within a stretch. The width shows its
        share of plays in sequence. A switch means the next play came from a
        different album.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="We need at least two consecutive plays with known albums. Try a wider selection."
        render={(x) => (
          <>
            <div className="eyebrow">{stamp(x)}</div>
            <h3>
              {count(x.albums, "album")} · {playCount(x.plays)}
            </h3>
            <div className="am-run" aria-hidden="true">
              {x.visits.map((v, i) => (
                <i
                  key={i}
                  style={{
                    width: pct(v.plays / x.plays),
                    background: sleeveColor(v.color),
                  }}
                  title={v.album + " · " + playCount(v.plays)}
                />
              ))}
            </div>
            <div className="am-line">
              <b>{pct(x.changes)} switches</b>
              <Proof id={x.evidence} inspect={inspect}>
                See the sequence
              </Proof>
            </div>
            <details>
              <summary>
                {count(x.visits.length, "album visit")} · longest run of{" "}
                {x.longest}
              </summary>
              <div className="am-scroll">
                {x.visits.map((v, i) => (
                  <div className="am-line" key={i}>
                    <span>
                      <i
                        className="am-dot"
                        style={{ background: sleeveColor(v.color) }}
                      />
                      {v.album}
                    </span>
                    <b>×{v.plays}</b>
                  </div>
                ))}
              </div>
            </details>
          </>
        )}
      />
    </>
  );
}
const gapLabels = [
  "Under 10 minutes",
  "10 min to 1 hour",
  "1 to 6 hours",
  "6 hours to 1 day",
  "1 to 3 days",
  "3 days or longer",
];
function Breaks({ data, setOptions, inspect }: Panel<119>) {
  if (!data.total)
    return (
      <Empty>
        No matching session breaks in this selection. Include at least two
        sessions with named artists in the same room.
      </Empty>
    );
  return (
    <>
      <div className="more-hero am-box">
        <div className="eyebrow">Same artist on both sides</div>
        <h3>
          {data.buckets[data.gap].same} of {count(data.total, "break")} ·{" "}
          {gapLabels[data.gap].toLowerCase()}
        </h3>
        <div className="am-gaps">
          {data.buckets.map(({ total, same }, i) => (
            <button
              key={i}
              disabled={!total}
              aria-pressed={i === data.gap}
              onClick={() => setOptions({ gap: String(i), page: "1" })}
            >
              <span>{gapLabels[i]}</span>
              <b>{total ? pct(same / total) : "—"}</b>
              <Bar ratio={total ? same / total : 0} />
              <span>
                {same} of {total}
              </span>
            </button>
          ))}
        </div>
      </div>
      <Note>
        Pick a gap to compare the last artist before each break with the first
        artist afterwards. The same profile and room must match on both sides.
        Unmeasured plays interrupt the comparison.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="No breaks of this length."
        render={(x) => (
          <>
            <div className="eyebrow">{stamp(x)}</div>
            <h3>
              {x.from} → {x.to}
            </h3>
            <Proof id={x.evidence} inspect={inspect}>
              {elapsed(x.seconds)} between songs
            </Proof>
          </>
        )}
      />
    </>
  );
}
function Leaps({ data, setOptions, inspect }: Panel<120>) {
  return (
    <>
      <div className="more-controls">
        {[
          ["both", "Biggest jumps"],
          ["future", "Into the future"],
          ["past", "Back in time"],
        ].map(([value, label]) => (
          <button
            key={value}
            className="more-button"
            aria-pressed={data.direction === value}
            onClick={() => setOptions({ direction: value, page: "1" })}
          >
            {label}
          </button>
        ))}
      </div>
      <Note>
        Follow release years from left to right. The highlighted jump is between
        two neighboring songs. Missing years break the line.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="No jumps in this direction. Try the other direction or include more tracks with release years."
        render={(x) => {
          const min = x.path.reduce((a, b) => Math.min(a, b)),
            max = x.path.reduce((a, b) => Math.max(a, b));
          const xy = (i: number) =>
            [
              4 + (292 * i) / (x.path.length - 1),
              66 - (60 * (x.path[i] - min)) / (max - min),
            ].join(",");
          return (
            <>
              <div className="eyebrow">{stamp(x)}</div>
              <h3>
                {x.years} years · {x.path[x.position - 1]} →{" "}
                {x.path[x.position]}
              </h3>
              <div>
                {x.from} → {x.to}
              </div>
              <svg
                role="img"
                aria-label={
                  "Release years in play order, from " + min + " to " + max
                }
                viewBox="0 0 300 72"
                className="am-leap"
              >
                {[6, 36, 66].map((y) => (
                  <path
                    key={y}
                    d={"M0 " + y + " h300"}
                    stroke="#dfd5d9"
                    strokeDasharray="2 4"
                  />
                ))}
                <polyline
                  points={x.path.map((_, i) => xy(i)).join(" ")}
                  fill="none"
                  stroke="#9583b4"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                <path
                  d={"M" + xy(x.position - 1) + " L" + xy(x.position)}
                  stroke="#a34148"
                  strokeWidth="5"
                  strokeLinecap="round"
                />
              </svg>
              <div className="am-line">
                <Proof inspect={inspect} id={x.evidence}>
                  See the jump
                </Proof>
                <Proof inspect={inspect} id={x.all}>
                  All {playCount(x.path.length)}
                </Proof>
              </div>
            </>
          );
        }}
      />
    </>
  );
}
function Unique({ data, setOptions, inspect }: Panel<121>) {
  return (
    <>
      <Note>
        Each stretch shows its longest sequence of distinct named artists. A tie
        within one stretch goes to the earliest start. The next song reveals who
        came back.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="We need at least two different artists in a row. Try another selection."
        render={(x) => (
          <>
            <div className="eyebrow">{stamp(x)}</div>
            <h3>{count(x.tracks.length, "artist")} in a row</h3>
            <ol
              className="am-sleeves"
              tabIndex={0}
              aria-label="Artists in play order"
            >
              {x.tracks.map((t, i) => (
                <li key={i}>
                  <Cover song={t} />
                  <b>
                    {i + 1} · {t.artist}
                  </b>
                  <span>{t.track}</span>
                </li>
              ))}
            </ol>
            {x.repeat ? (
              <details>
                <summary>Who broke the streak?</summary>
                <Proof id={x.next} inspect={inspect}>
                  {x.repeat.artist} · {x.repeat.track}
                </Proof>
              </details>
            ) : (
              <Note>The stretch ended without a repeat.</Note>
            )}
            <div>
              <Proof id={x.evidence} inspect={inspect}>
                Open this run
              </Proof>
            </div>
          </>
        )}
      />
    </>
  );
}
function ArtistShares({
  visible,
  x,
  inspect,
}: {
  visible: Genre["artists"];
  x: Genre;
  inspect: Inspect;
}) {
  const [limit, expand] = useState(25);
  return (
    <div className="am-scroll">
      {visible.slice(0, limit).map((a) => (
        <div key={a.artist}>
          <div className="am-line">
            <Proof id={a.evidence} inspect={inspect}>
              {a.artist} · {a.plays}
            </Proof>
            <b>{pct(a.plays / x.named)}</b>
          </div>
          <Bar ratio={a.plays / x.named} />
        </div>
      ))}
      {limit < visible.length && (
        <button className="more-button" onClick={() => expand(limit + 25)}>
          Show more artists
        </button>
      )}
    </div>
  );
}
function Leaders({ data, setOptions, inspect }: Panel<122>) {
  const [hide, setHide] = useState(false);
  return (
    <>
      <div className="more-controls">
        <button
          className="more-button"
          aria-pressed={hide}
          onClick={() => setHide(!hide)}
        >
          {hide ? "Show leading artists" : "Hide leading artists"}
        </button>
      </div>
      <Note>
        Genres follow each play’s first tag, ranked by plays. Bars keep the
        original total for named artists. When several artists tie for first,
        hiding the leaders removes them all.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="No named genres in this selection. Try another date range or review missing genres in Admin."
        render={(x) => {
          const visible = hide
            ? x.artists.filter((a) => a.plays !== x.artists[0].plays)
            : x.artists;
          const remaining = visible.reduce((n, a) => n + a.plays, 0);
          return (
            <>
              <div className="am-line">
                <h3>{x.genre}</h3>
                <Proof id={x.evidence} inspect={inspect}>
                  {playCount(x.plays)}
                </Proof>
              </div>
              <b>
                {count(visible.length, "artist")} · {playCount(remaining)}
                {hide ? " remaining" : ""}
              </b>
              {x.named < x.plays && (
                <Note>
                  {playCount(x.plays - x.named)} with no artist name left out.
                </Note>
              )}
              <ArtistShares
                key={x.genre + hide}
                visible={visible}
                x={x}
                inspect={inspect}
              />
            </>
          );
        }}
      />
    </>
  );
}
function RootsList({ data, setOptions, inspect }: Panel<123>) {
  const duration = (m: Marker) =>
    m.days ? count(m.days, "day") + " later" : "Same day";
  const stages = (x: Roots) => [x.first, x.returns, x.range];
  const max = Math.max(
    1,
    ...data.items.flatMap((x) => stages(x).map((m) => m?.days ?? 0)),
  );
  return (
    <>
      <Note>
        For each primary genre in the selection, follow the listener’s recorded
        history through the end date, including earlier days. We keep music and
        room filters. Bars compare elapsed days from each genre’s first play.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="No recorded genres here yet. Try All time or check your genre coverage."
        render={(x) => (
          <>
            <div className="am-line">
              <h3>{x.genre}</h3>
              <Proof id={x.evidence} inspect={inspect}>
                {count(x.days, "day")} · {count(x.artists, "artist")}
              </Proof>
            </div>
            {stages(x).map((m, i) => (
              <div className="am-stage" key={i}>
                <div className="am-line">
                  <b>
                    {
                      [
                        "First recorded play",
                        "Third return date",
                        "Fifth artist",
                      ][i]
                    }
                  </b>
                  <span>
                    {m ? (i ? duration(m) : date(m.day)) : "Not reached"}
                  </span>
                </div>
                {m && (
                  <>
                    {i > 0 && <Bar ratio={m.days / max} alt={i === 2} />}
                    <Proof id={m.evidence} inspect={inspect}>
                      {i > 0 ? date(m.day) + " · " : ""}
                      {m.track} · {m.artist}
                    </Proof>
                  </>
                )}
              </div>
            ))}
          </>
        )}
      />
    </>
  );
}
function MusicAge({ data, inspect }: Panel<124>) {
  const { people, selected } = data;
  const [a, pickA] = useState(people.findIndex((x) => x.profile === selected));
  const left = people[a] ?? people[0];
  const [chosen, pickB] = useState<number | null>(null);
  const closest = people
    .map((p, i) => ({ i, delta: Math.abs((p.value || 0) - (left.value || 0)) }))
    .filter((x) => x.i > 0 && x.i !== a && people[x.i].count)
    .sort((a, b) => a.delta - b.delta)[0];
  const b = chosen ?? closest?.i ?? -1,
    right = people[b];
  if (a < 0 || !people[0].count)
    return (
      <Empty>
        We need release years to calculate a music age. Try a wider selection.
      </Empty>
    );
  const charts = right ? [left, right] : [left];
  const years = [
    ...new Set(charts.flatMap((x) => x.years.map((y) => y.year))),
  ].sort((a, b) => a - b);
  const scale = Math.max(
    0,
    ...charts.flatMap((x) => x.years.map((r) => r.plays / x.count)),
  );
  function chooser(
    value: number,
    onChange: (v: number) => void,
    title: string,
    skip?: number,
  ) {
    return (
      <label>
        {title}
        <select value={value} onChange={(e) => onChange(+e.target.value)}>
          {skip !== undefined && <option value={-1}>No comparison</option>}
          {people.map(
            (x, i) =>
              i !== skip && (
                <option value={i} key={i}>
                  {x.profile ?? "All profiles"} · {x.value ?? "No dates"}
                </option>
              ),
          )}
        </select>
      </label>
    );
  }
  return (
    <>
      <div className="more-controls">
        {chooser(
          a,
          (n) => {
            pickA(n);
            pickB(null);
          },
          "Listening profile",
        )}
        {chooser(b, (n) => pickB(n), "Compare with", a)}
      </div>
      <Note>
        This comparison can include other profiles for the same dates and music
        filters. We suggest the closest available music age. Age uses the middle
        release year of dated plays and assumes you were 16 then.
      </Note>
      <div className={right ? "more-grid am-age" : "more-stack am-age"}>
        {charts.map((x, i) => (
          <div className={i ? "more-card am-box" : "more-hero am-box"} key={i}>
            <div className="eyebrow">{x.profile ?? "All profiles"}</div>
            <h3>{x.count ? "Music age " + x.value : "No dated plays"}</h3>
            {!!x.count && (
              <div>
                Middle year · {x.median} ·{" "}
                {count(
                  new Set(x.years.map((y) => Math.floor(y.year / 10))).size,
                  "decade",
                )}
              </div>
            )}
            <Note>
              {count(x.count, "dated play")} · {x.excluded} left out
            </Note>
          </div>
        ))}
      </div>
      <div className="more-card am-box">
        <h3>Share of dated plays by release year</h3>
        <Note>
          {scale > 0
            ? "Each side uses the same scale. The longest bar is " +
              pct(scale) +
              ". Select a share to open the plays."
            : "Choose a listener with known release years."}
        </Note>
        <div className="am-scroll am-years">
          <div className="am-pair">
            <b>{left.profile ?? "All profiles"}</b>
            <span>Year</span>
            <b>{right ? (right.profile ?? "All profiles") : ""}</b>
          </div>
          {years.map((year) => (
            <div className="am-pair" key={year}>
              {charts.map((x, i) => {
                const r = x.years.find((y) => y.year === year);
                return (
                  <div key={i} className={i ? "am-right" : "am-left"}>
                    {r ? (
                      <>
                        <Proof id={r.evidence} inspect={inspect}>
                          {pct(r.plays / x.count)} · {r.plays}
                        </Proof>
                        <Bar alt={i === 1} ratio={r.plays / x.count / scale} />
                      </>
                    ) : (
                      "—"
                    )}
                  </div>
                );
              })}
              <strong>{year}</strong>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
function SharedTags({ data, setOptions, inspect }: Panel<125>) {
  const { first, second, tags } = data;
  if (!first || !second)
    return (
      <Empty>
        Choose a selection with at least two different Roon genre tags.
        Wrapped’s own fallback labels are excluded.
      </Empty>
    );
  const countTag = (s: string) => tags.find((t) => t.genre === s)?.n ?? 0;
  return (
    <>
      <div className="more-controls">
        <label>
          First genre
          <select
            value={first}
            onChange={(e) =>
              setOptions({ genreA: e.target.value, genreB: "", page: "1" })
            }
          >
            {tags.map((t) => (
              <option key={t.genre} value={t.genre}>
                {t.genre} · {t.n}
              </option>
            ))}
          </select>
        </label>
        <label>
          Second genre
          <select
            value={second}
            onChange={(e) => setOptions({ genreB: e.target.value, page: "1" })}
          >
            {tags
              .filter((x) => x.genre !== first)
              .sort((a, b) => b.both - a.both)
              .map((t) => (
                <option key={t.genre} value={t.genre}>
                  {t.genre} · {t.both} shared
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="more-hero am-overlap">
        <div>
          <h3>{countTag(first)}</h3>
          {first}
        </div>
        <div className="am-venn">
          <h3>{data.total}</h3>Both tags
        </div>
        <div>
          <h3>{countTag(second)}</h3>
          {second}
        </div>
      </div>
      <Note>
        Each side counts all albums with that Roon tag, including the overlap.
        We count a grouped album once, combining tags from its selected plays.
        Local genre overrides stay out.
      </Note>
      <Deck
        list={data}
        choose={setOptions}
        empty="No albums in this selection carry both tags. Try a different pair or expand the dates."
        render={(x) => (
          <>
            <div className="f-song">
              <Cover song={x} />
              <div>
                <h3>{x.album}</h3>
                {x.artist}
              </div>
            </div>
            <Note>{x.tags.join(" · ")}</Note>
            <div>
              <Proof id={x.evidence} inspect={inspect}>
                {playCount(x.plays)}
              </Proof>
            </div>
          </>
        )}
      />
    </>
  );
}
function Releases({ data, inspect }: Panel<126>) {
  if (!data.years.length)
    return (
      <Empty>
        Try a period with measured listening time to compare release years.
      </Empty>
    );
  return (
    <>
      <Note>
        Each bar shows all measured time, including unknown dates. A return
        means a play at least one calendar year after the first recorded spin of
        a new album. We check the selected listeners and music filters through{" "}
        {date(data.asOf)}, even beyond the selected period.
      </Note>
      <Missing n={data.missing} />
      <div className="more-grid">
        {data.years.map((y) => {
          const unclassified = y.unknown;
          return (
            <div key={y.year} className="more-card am-box">
              <div className="eyebrow">
                {y.year} · {elapsed(y.total)}
              </div>
              <h3>
                {pct(y.recent / y.total)} from {y.year}
              </h3>
              <div className="am-run" aria-hidden="true">
                {[y.recent, y.older, unclassified].map(
                  (n, i) =>
                    n > 0 && (
                      <i
                        key={i}
                        style={{
                          width: pct(n / y.total),
                          background: [colors[0], colors[2], "#b1aab8"][i],
                        }}
                      />
                    ),
                )}
              </div>
              <div className="am-line">
                <Proof inspect={inspect} id={y.recentProof}>
                  New · {elapsed(y.recent)}
                </Proof>
                <Proof inspect={inspect} id={y.olderProof}>
                  Older · {elapsed(y.older)}
                </Proof>
                {unclassified > 0 && (
                  <Proof inspect={inspect} id={y.missingProof}>
                    Unknown · {elapsed(unclassified)}
                  </Proof>
                )}
              </div>
              {y.newAlbums > 0 && (
                <Note>
                  {count(y.newAlbums, "new album")} ·{" "}
                  {count(y.pending, "anniversary", "anniversaries")} still ahead
                </Note>
              )}
              {y.returns.length > 0 ? (
                <details>
                  <summary>
                    {count(y.returns.length, "album")} played again a year later
                  </summary>
                  <div className="am-scroll">
                    {y.returns.map((a, i) => (
                      <div className="f-song" key={i}>
                        <Cover song={a} />
                        <div>
                          <Proof id={a.evidence} inspect={inspect}>
                            {a.album} · {a.artist}
                          </Proof>
                          <Note>
                            {date(a.debut)} → {date(a.back)}
                          </Note>
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              ) : (
                <Note>No later returns recorded for these releases yet.</Note>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
export default function AtlasMore(props: Props) {
  const { data, params } = props;
  function view() {
    if (
      [114, 115, 116].includes(data.panel) &&
      params.hour &&
      params.hour !== "all"
    )
      return (
        <Empty>
          Compare different hours by removing the hour filter.{" "}
          <button
            className="more-button"
            onClick={() => props.change({ hour: "" })}
          >
            Include all hours
          </button>
        </Empty>
      );
    switch (data.panel) {
      case 112:
        return <WatchList {...props} data={data} />;
      case 113:
        return <Dial {...props} data={data} />;
      case 114:
        return <Morning {...props} data={data} />;
      case 115:
        return <Weekend {...props} data={data} />;
      case 116:
        return <Silence {...props} data={data} />;
      case 117:
        return <Encores {...props} data={data} />;
      case 118:
        return <Jukebox {...props} data={data} />;
      case 119:
        return <Breaks {...props} data={data} />;
      case 120:
        return <Leaps {...props} data={data} />;
      case 121:
        return <Unique {...props} data={data} />;
      case 122:
        return <Leaders {...props} data={data} />;
      case 123:
        return <RootsList {...props} data={data} />;
      case 124:
        return (
          <MusicAge
            {...props}
            data={data}
            key={JSON.stringify([
              data.selected,
              data.people.map((x) => x.profile),
            ])}
          />
        );
      case 125:
        return <SharedTags {...props} data={data} />;
      case 126:
        return <Releases {...props} data={data} />;
    }
  }
  return (
    <div className="more-stack am-atlas">
      {data.panel >= 117 && data.panel <= 121 && (
        <Note>
          Estimated sessions stay within one listener and room. More than a
          minute between plays breaks a session. Hidden tracks, missing times or
          tied starts can break a sequence.
        </Note>
      )}
      {view()}
    </div>
  );
}
