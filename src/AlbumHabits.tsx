import { useState } from "react";
import { Proof, type MoreProps } from "./More";
import { count, playCount } from "./format";
import { formatDate } from "./timezone";
import "./album-habits.css";

type Handle = string | null;
type Portion = { count: number; evidence: Handle };
type RecordInfo = {
  label: string;
  artist: string;
  id: string;
  count: number;
  image?: string;
};
type Track = { title: string; disc: number; number: number };
type Album = RecordInfo & {
  evidence: string;
  tracks: Track[];
  uncertain: number;
  excluded: number;
} & (
    | { kind: 97; starts: Portion[] }
    | {
        kind: 98;
        days: number;
        selectedOnly: boolean;
        steps: {
          day: string;
          visit: number;
          reached: number;
          tracks: string[];
          evidence: string;
        }[];
      }
    | {
        kind: 99;
        pairs: { from: number; to: number; count: number; evidence: string }[];
      }
    | {
        kind: 100;
        bridges: {
          from: string;
          to: string;
          profile: string;
          index: number;
          evidence: string;
        }[];
      }
    | {
        kind: 101;
        escapes: { alone: Portion; between: Portion; other: Portion }[];
      }
  );
type Data = {
  items: RecordInfo[];
  album: Album | null;
  panel: number;
  page: number;
  pages: number;
  query: string;
  total: number;
  unavailable: number;
};
type Props = MoreProps<Data>;
type Actions = Pick<Props, "inspect" | "setOptions">;
function Cover({ image }: { image?: string }) {
  return (
    <span className="f-art">
      {image && (
        <img
          alt=""
          src={"/api/art/" + encodeURIComponent(image)}
          loading="lazy"
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
const numberOf = (t: Track) => t.disc + "." + String(t.number).padStart(2, "0");
function Starting({
  album,
  inspect,
}: { album: Extract<Album, { kind: 97 }> } & Actions) {
  const max = Math.max(...album.starts.map((s) => s.count));
  const leading = album.tracks.filter((_, i) => album.starts[i].count === max);
  const total = album.starts.reduce((sum, s) => sum + s.count, 0);
  if (!max)
    return (
      <div className="more-empty">
        None of these plays began a visit to this record. Try including the
        other tracks or choosing more dates.
      </div>
    );
  return (
    <section className="more-card more-stack">
      <h3>
        {leading.length === 1
          ? leading[0].title + " led the way"
          : count(leading.length, "track") + " tied for the lead"}
      </h3>
      <p>
        {count(max, "start")} out of {count(total, "visit")}.{" "}
        {total - album.starts[0].count} began somewhere other than track one.
      </p>
      <div>
        {album.tracks.map((t, i) => {
          const { count: n, evidence } = album.starts[i];
          return (
            <div key={i} className="ah-entry">
              <span>
                <small>{numberOf(t)}</small> {t.title}
              </span>
              <div className="ah-pin">
                <i style={{ width: (100 * n) / max + "%" }}>{n > 0 && <b />}</i>
              </div>
              <Proof inspect={inspect} id={evidence}>
                {count(n, "start")}
              </Proof>
            </div>
          );
        })}
      </div>
    </section>
  );
}
function Steps({
  album,
  inspect,
  setOptions,
}: { album: Extract<Album, { kind: 98 }> } & Actions) {
  const { days, steps, tracks, selectedOnly } = album;
  const end = steps.at(-1)!;
  const completed = end.reached === tracks.length;
  const x = (i: number) => (1000 * (i + 0.5)) / steps.length;
  const y = (n: number) => 198 - (196 * n) / tracks.length;
  const line =
    "M 0 200 " +
    steps.map((s, i) => "H " + x(i) + " V " + y(s.reached)).join(" ") +
    " H 1000";
  return (
    <section className="more-card more-stack">
      <div
        className="more-controls"
        role="group"
        aria-label="Track discovery window"
      >
        <button
          className="more-button"
          aria-pressed={!selectedOnly}
          onClick={() => setOptions({ window: "" })}
        >
          From first listen
        </button>
        <button
          className="more-button"
          aria-pressed={selectedOnly}
          onClick={() => setOptions({ window: "selection" })}
        >
          In this selection
        </button>
      </div>
      <h3>
        {completed
          ? "All " +
            tracks.length +
            " tracks in " +
            count(days, "listening day")
          : end.reached +
            " of " +
            tracks.length +
            " tracks reached across " +
            count(days, "listening day")}
      </h3>
      <p>
        {completed ? "Last to arrive" : "Latest discovery"} ·{" "}
        <b>{end.tracks.join(" + ")}</b> on {formatDate(end.day)}.
      </p>
      <svg
        viewBox="0 0 1000 200"
        className="ah-steps"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="ah-fill" x2="0" y2="1">
            <stop stopColor="#90dbcd" />
            <stop offset="1" stopColor="#f4e3e7" />
          </linearGradient>
        </defs>
        <path d={line + " V 200 Z"} fill="url(#ah-fill)" />
        <path
          d={line}
          stroke="#793a59"
          strokeWidth="3"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      </svg>
      <p className="more-note">
        Each step adds a newly heard track, in any order.{" "}
        {selectedOnly
          ? "Only plays in this selection count."
          : "Includes earlier plays by the selected listeners through the end date, across all other filters."}{" "}
        A day counts once even if multiple listeners played this album.
      </p>
      <div>
        {steps.map((s, i) => (
          <div className="ah-line" key={i}>
            <span>
              <small>
                Day {s.visit} · {formatDate(s.day)}
              </small>
              <b>{s.tracks.join(" + ")}</b>
            </span>
            <Proof id={s.evidence} inspect={inspect}>
              {s.reached} of {tracks.length}
            </Proof>
          </div>
        ))}
      </div>
    </section>
  );
}
function Arcs({
  album,
  inspect,
}: { album: Extract<Album, { kind: 99 }> } & Actions) {
  const [picked, setPicked] = useState(0);
  const { pairs, tracks } = album;
  if (!pairs.length)
    return (
      <div className="more-empty">
        No distant pair repeated in two separate sessions. Choose another album
        or a longer period.
      </div>
    );
  const i = pairs[picked] ? picked : 0,
    pair = pairs[i];
  const x = (n: number) => 20 + (n * 560) / (tracks.length - 1);
  function arc(p: typeof pair) {
    const a = x(p.from),
      b = x(p.to);
    return (
      "M " +
      a +
      " 170 Q " +
      (a + b) / 2 +
      " " +
      (140 - Math.abs(b - a) * 0.52) +
      " " +
      b +
      " 170"
    );
  }
  return (
    <section className="more-card more-stack">
      <h3>
        {tracks[pair.from].title} → {tracks[pair.to].title}
      </h3>
      <div>
        <Proof inspect={inspect} id={pair.evidence}>
          {count(pair.count, "session")}
        </Proof>{" "}
        · {count(Math.abs(pair.from - pair.to) - 1, "track")} in between
      </div>
      <svg viewBox="0 0 600 204" aria-hidden="true" className="ah-arcs">
        {pairs.slice(0, 40).map((p, j) => (
          <path
            key={j}
            className="ah-arc"
            onClick={() => setPicked(j)}
            d={arc(p)}
            stroke="#cdbdc9"
            fill="none"
            strokeWidth={4}
          >
            <title>
              {tracks[p.from].title} → {tracks[p.to].title}
            </title>
          </path>
        ))}
        <path
          d={arc(pair)}
          stroke="#823e60"
          fill="none"
          strokeWidth={5}
          pointerEvents="none"
        />
        {tracks.map((t, j) => (
          <g key={j}>
            <circle
              cx={x(j)}
              cy="170"
              r={j === pair.to || j === pair.from ? 8 : 4}
              fill={
                j === pair.from
                  ? "#7a3955"
                  : j === pair.to
                    ? "#d77755"
                    : "#a595a5"
              }
            />
            {(tracks.length <= 18 || j === pair.from || j === pair.to) && (
              <text
                x={x(j)}
                y="197"
                textAnchor="middle"
                fontSize="16"
                dy={tracks.length > 36 && j === pair.from ? -40 : 0}
              >
                {j + 1}
              </text>
            )}
          </g>
        ))}
      </svg>
      <p className="more-note">
        Select an arc or a pair below to trace it across the tracklist. Each
        direction counts once per session, even on repeat.{" "}
        {pairs.length > 40 &&
          "The background shows the 40 most frequent pairs."}
      </p>
      <div>
        {pairs.map((p, j) => (
          <button
            className="ah-line"
            aria-pressed={i === j}
            key={j}
            onClick={() => setPicked(j)}
          >
            <span>
              {tracks[p.from].title} → {tracks[p.to].title}
            </span>
            <b>{count(p.count, "session")}</b>
          </button>
        ))}
      </div>
    </section>
  );
}
function Bridges({
  album,
  inspect,
}: { album: Extract<Album, { kind: 100 }> } & Actions) {
  const [limit, setLimit] = useState(10);
  if (!album.bridges.length)
    return (
      <p className="more-empty">
        There were no visits on different days that joined up in track order.
        Try a longer period or choose another album.
      </p>
    );
  return (
    <section className="more-card more-stack">
      <h3>{count(album.bridges.length, "return")} to the very next song</h3>
      <p className="more-note">
        Two visits by the same listener in the same room, when known. Both songs
        must be in your selection. These returns stay separate from full,
        uninterrupted album runs.
      </p>
      <div>
        {album.bridges.slice(0, limit).map((b, i) => (
          <div className="ah-line" key={i}>
            <span>
              <small>
                {b.profile} · {formatDate(b.from)} → {formatDate(b.to)}
              </small>
              <b>
                {album.tracks[b.index - 1].title} →{" "}
                {album.tracks[b.index].title}
              </b>
            </span>
            <Proof inspect={inspect} id={b.evidence}>
              Both plays
            </Proof>
          </div>
        ))}
      </div>
      {album.bridges.length > limit && (
        <button className="more-button" onClick={() => setLimit((n) => n + 10)}>
          Show more returns
        </button>
      )}
    </section>
  );
}
function Escapes({
  album,
  inspect,
}: { album: Extract<Album, { kind: 101 }> } & Actions) {
  const [order, setOrder] = useState<"alone" | "between">("alone");
  const rows = album.escapes
    .map((row, i) => ({
      ...row,
      i,
      total: row.alone.count + row.between.count + row.other.count,
    }))
    .filter((row) => row.total);
  if (!rows.length)
    return (
      <p className="more-empty">
        No track here had a clear listening sequence. Try a different record.
      </p>
    );
  const share = (r: (typeof rows)[number]) => r[order].count / r.total;
  rows.sort((a, b) => share(b) - share(a) || b.total - a.total);
  const labels = {
    alone: "Alone",
    between: "Between neighbors",
    other: "Other sequence",
  };
  return (
    <section className="more-card more-stack">
      <div
        className="more-controls"
        role="group"
        aria-label="Rank tracks by share"
      >
        {(["alone", "between"] as const).map((key) => (
          <button
            key={key}
            className="more-button"
            aria-pressed={order === key}
            onClick={() => setOrder(key)}
          >
            {labels[key]} first
          </button>
        ))}
      </div>
      <h3>
        {rows[0][order].count
          ? album.tracks[rows[0].i].title +
            " · " +
            Math.round(share(rows[0]) * 100) +
            "% " +
            labels[order].toLowerCase()
          : "None " + labels[order].toLowerCase()}
      </h3>
      <p className="more-note">
        Alone means a one-track visit. Between neighbors means the previous and
        next album tracks played on either side. Other sequences include album
        openers and closers. The chart shows shares of each song’s plays.
      </p>
      {rows.map((r) => (
        <div key={r.i}>
          <b>{album.tracks[r.i].title}</b> · {playCount(r.total)}
          <div className="ah-band">
            {[r.alone, r.between, r.other].map((v, i) => (
              <i key={i} style={{ width: (100 * v.count) / r.total + "%" }} />
            ))}
          </div>
          <div className="ah-portions">
            {(["alone", "between", "other"] as const).map((k) => (
              <Proof inspect={inspect} key={k} id={r[k].evidence}>
                {labels[k]} · {r[k].count}
              </Proof>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

export default function AlbumHabits({ data, inspect, setOptions }: Props) {
  const { items, album: a, page, pages, total, unavailable, query } = data;
  const actions = { inspect, setOptions };
  const go = (n: number) => setOptions({ page: String(n), albumId: "" });
  return (
    <div className="ah-layout">
      <div className="more-card ah-picker">
        <form
          className="more-controls"
          onSubmit={(e) => {
            e.preventDefault();
            setOptions({
              query: String(
                new FormData(e.currentTarget).get("album") || "",
              ).trim(),
              albumId: "",
              page: "",
            });
          }}
        >
          <label>
            Album or artist
            <input
              type="search"
              name="album"
              defaultValue={query}
              key={query}
              maxLength={120}
            />
          </label>
          <button className="more-button primary">Find</button>
        </form>
        <div className="ah-line">
          <small>{count(total, "album")}</small>
          {query && (
            <button
              className="more-proof"
              onClick={() => setOptions({ query: "", albumId: "", page: "" })}
            >
              Clear search
            </button>
          )}
        </div>
        <div className="ah-choices">
          {items.map((r) => (
            <button
              aria-pressed={r.id === a?.id}
              key={r.id}
              onClick={() => setOptions({ albumId: r.id })}
            >
              <Cover key={r.image} image={r.image} />
              <span>
                <b>{r.label}</b>
                <small>
                  {r.artist} · {playCount(r.count)}
                </small>
              </span>
            </button>
          ))}
        </div>
        {pages > 1 && (
          <div className="pager">
            <button disabled={page <= 1} onClick={() => go(page - 1)}>
              Previous
            </button>
            <span>
              {page} / {pages}
            </span>
            <button disabled={page >= pages} onClick={() => go(page + 1)}>
              Next
            </button>
          </div>
        )}
        <p className="more-note">
          Only albums with a verified list of at least two tracks and a matching
          play appear here.{" "}
          {unavailable > 0 &&
            count(unavailable, "album") + " outside this list."}
        </p>
      </div>
      {a ? (
        <div className="more-stack" key={a.id}>
          <div className="more-hero ah-album">
            <Cover image={a.image} />
            <div>
              <div className="eyebrow">{a.artist}</div>
              <h3>{a.label}</h3>
              <Proof id={a.evidence} inspect={inspect}>
                {playCount(a.count)} in this selection
              </Proof>
            </div>
          </div>
          {a.kind === 97 && <Starting album={a} {...actions} />}
          {a.kind === 98 && <Steps album={a} {...actions} />}
          {a.kind === 99 && <Arcs album={a} {...actions} />}
          {a.kind === 100 && <Bridges album={a} {...actions} />}
          {a.kind === 101 && <Escapes album={a} {...actions} />}
          <p className="more-note">
            {a.kind !== 98 &&
              "A visit is a continuous stretch on one album within an estimated session. A gap over 60 seconds starts a new session. "}
            {a.uncertain > 0 &&
              playCount(a.uncertain) +
                " in visits with unclear order or timing. "}
            {a.excluded > 0 &&
              playCount(a.excluded) + " without a confirmed position."}
          </p>
        </div>
      ) : (
        <p className="more-empty">
          {query
            ? "No verified records match your search. Clear the search or try part of the title."
            : "No matching tracklists yet. Choose more dates or check Tracklists in Admin."}
        </p>
      )}
    </div>
  );
}
