import type { ArchiveCounts, Filters, Summary, Play } from "./model";
import { GenreProgress } from "./ListeningWheel";
import { time } from "./radial";
import { count, elapsed, playCount } from "./format";
import { formatDate, timeZone } from "./timezone";

type Change = (updates: Filters) => void;
type Props = {
  data: Summary;
  filters: Filters;
  change: Change;
  detail: Change;
  go: Change;
};
export const storyNames: Record<string, string> = {
  age: "Music age",
  streak: "Longest streak",
  continuous: "Longest session",
  quiet: "Longest gap",
};

const stamp = (at: string) => formatDate(at, true);

export function DateRange({
  filters,
  change,
}: {
  filters: Filters;
  change: Change;
}) {
  const { from, to } = filters;
  const reversed = !!(from && to && to < from);
  return (
    <div className="tools date-range">
      {["from", "to"].map((k) => (
        <label key={k}>
          {k === "from" ? "From" : "To"}
          <input
            type="date"
            value={filters[k] || ""}
            aria-invalid={reversed}
            aria-describedby={reversed ? "date-warning" : undefined}
            onChange={(e) => change({ [k]: e.target.value, year: "all" })}
          />
        </label>
      ))}
      {reversed && (
        <>
          <span id="date-warning" role="alert">
            The end date must be{" "}
            {Number.isFinite(Date.parse(from))
              ? formatDate(from)
              : "the start date"}{" "}
            or later.
          </span>
          <button
            className="ink-link"
            onClick={() => change({ from: to, to: from, year: "all" })}
          >
            Swap dates
          </button>
        </>
      )}
    </div>
  );
}

function ProofIntro({
  data: d,
  filters: f,
  change,
}: Pick<Props, "data" | "filters" | "change">) {
  const story = d.stories[f.evidence];
  const who = f.profile || "Household";
  const scope =
    d.selectedFrom <= d.selectedTo
      ? formatDate(d.selectedFrom) + " – " + formatDate(d.selectedTo)
      : "Selected dates";
  const name =
    f.evidence === "quiet"
      ? story?.kind
        ? "Longest estimated gap"
        : "Longest observed silence"
      : f.evidence === "continuous"
        ? story?.kind
          ? "Longest estimated session"
          : "Longest continuous listen"
        : storyNames[f.evidence];
  return (
    <section className="history-proof">
      <div className="eyebrow">
        {who} · {name}
      </div>
      <h2>
        {!story
          ? "No matching evidence"
          : f.evidence === "streak"
            ? playCount(d.total) +
              " in " +
              count(story.value, "consecutive day")
            : f.evidence === "age"
              ? count(story.count, "dated play") + " shaped this music age"
              : elapsed(story.value)}
      </h2>
      {story && f.evidence === "age" && (
        <p>
          The middle release year was {story.median}. Imagine you were 16 then.
          You’d be {story.value} in {story.year}.
        </p>
      )}
      {story && f.evidence !== "age" && (
        <p>
          {story.from && story.to ? (
            <>
              {formatDate(story.from, true)} – {formatDate(story.to, true)}
            </>
          ) : d.detailFrom && d.detailTo ? (
            <>
              First and last recorded starts · {stamp(d.detailFrom)} –{" "}
              {stamp(d.detailTo)}
            </>
          ) : null}
        </p>
      )}
      {f.evidence === "continuous" && story && (
        <p>
          {story.listener ? (
            <>
              {story.listener} · {story.room || "Room unknown"} · Longest pause{" "}
              {elapsed(story.pause ?? 0)}. We allow up to a minute between
              tracks and exclude pauses from listening time. Sessions can finish
              outside the selected dates.
            </>
          ) : (
            <>
              Continuous playback across the selected rooms. Overlapping
              intervals count once.
            </>
          )}
        </p>
      )}
      {f.evidence === "quiet" && story && (
        <p>
          {story.kind
            ? "We measured from the estimated end of one play to the next start. Missing history can make gaps look longer."
            : "Wrapped observed playback on both sides and had continuous coverage in between."}
        </p>
      )}
      <p>
        {who} · {playCount(d.count)} in the wider selection · {scope}
      </p>
      <button className="ink-link" onClick={() => change({ tab: "Wrapped" })}>
        ← Back to Wrapped
      </button>
    </section>
  );
}

function Duration({ play: p }: { play: Play }) {
  if (p.seconds == null) return <>Unknown</>;
  return (
    <>
      {p.contribution != null && p.contribution !== p.seconds ? (
        <>
          {elapsed(p.contribution)} in this period{" "}
          <small>{elapsed(p.seconds)} overall</small>
        </>
      ) : (
        elapsed(p.seconds)
      )}
    </>
  );
}

export function ArchiveSummary({ archive }: { archive: ArchiveCounts }) {
  if (!archive?.archived) return null;
  return (
    <p className="archive-summary">
      <strong>
        {playCount(archive.imported)} from the latest import ·{" "}
        {count(archive.archived, "archived play")}
      </strong>
      Your total includes earlier plays missing from the latest import.{" "}
      {archive.relinked
        ? `Wrapped matched ${count(archive.relinked, "archived play")} to albums in your current library.`
        : !archive.grouped &&
          "These plays still use their original album details."}
      {!!archive.grouped &&
        " You manually corrected " +
          count(archive.grouped, "archived play") +
          "."}
    </p>
  );
}

function ArchiveLabel({ play }: { play: Play }) {
  if (!play.archived) return null;
  return (
    <small className="archive-label">
      Archived ·{" "}
      {play.remapped
        ? "Manually corrected"
        : play.grouped
          ? "Manually grouped"
          : play.relinked
            ? "Matched to current album"
            : "Original album details"}
    </small>
  );
}

function Pager({ data, filters, go }: Pick<Props, "data" | "filters" | "go">) {
  function move(n: number) {
    go({ ...filters, page: String(n) });
    document.getElementById("play-list")?.focus();
    document.getElementById("play-list")?.scrollIntoView({ block: "start" });
  }
  return (
    <div className="pager">
      <button disabled={data.page <= 1} onClick={() => move(data.page - 1)}>
        Previous
      </button>
      <span aria-live="polite">
        {data.page} / {data.pages}
      </span>
      <button
        disabled={data.page >= data.pages}
        onClick={() => move(data.page + 1)}
      >
        Next
      </button>
    </div>
  );
}
export function History({ data: d, filters: f, go, change, detail }: Props) {
  const listening = f.timeline === "time";
  const story = Object.hasOwn(storyNames, f.evidence);
  const names = { artist: "Artists", genre: "Genres", profile: "Listeners" };
  const track = (p: Play) =>
    story ? (
      <strong>{p.track}</strong>
    ) : (
      <button onClick={() => detail({ trackId: p.trackId })}>{p.track}</button>
    );
  return (
    <>
      {story && <ProofIntro data={d} filters={f} change={change} />}
      <section className="panel filters">
        <div>
          <h2>{story ? "Explore the wider selection" : "Explore plays"}</h2>
          <p className="muted">
            {playCount(d.count)} started · {time(d.seconds)} in this period{" "}
            {d.count > d.known && (
              <>· {count(d.count - d.known, "missing duration")}</>
            )}
          </p>
          <ArchiveSummary archive={d.archive} />
          {listening && (
            <p className="muted">
              Includes music already playing when this period began. Only the
              time inside your selection counts.
            </p>
          )}
          <GenreProgress coverage={d.genreCoverage} />
          <a className="ink-link" href="?admin=1&panel=genres">
            Review missing genres in Admin ↗
          </a>
        </div>
        <div className="tools">
          {(["artist", "genre"] as const).map((k) => (
            <select
              key={k}
              aria-label={k}
              value={f[k] || ""}
              onChange={(e) => change({ [k]: e.target.value })}
            >
              <option value="">All {names[k].toLowerCase()}</option>
              {f[k] && !d.choices[k].some((g) => g.value === f[k]) && (
                <option value={f[k]}>{f[k]} · 0</option>
              )}
              {d.choices[k].map((g) => (
                <option key={g.value} value={g.value}>
                  {g.value} · {g.count.toLocaleString("en-GB")}
                </option>
              ))}
            </select>
          ))}
          <DateRange filters={f} change={change} />
        </div>
      </section>
      {!story && !listening && d.count > 0 && (
        <div className="console-ranks">
          {(["profile", "artist", "genre"] as const).map((k) => (
            <section className="panel" key={k}>
              <h2>{names[k]}</h2>
              {d.ranked[k].slice(0, 4).map((g) => (
                <button
                  className="minirow"
                  key={g.value}
                  onClick={() => detail({ [k]: g.value })}
                >
                  <span>{g.label}</span>
                  <b>{g.count.toLocaleString("en-GB")}</b>
                </button>
              ))}
              {k === "genre" && (
                <small>
                  All genre tags count. A song can appear in more than one
                  genre.
                </small>
              )}
            </section>
          ))}
        </div>
      )}
      <section className="panel history-panel" id="play-list" tabIndex={-1}>
        <div className="section-head">
          <h2>Listening history</h2>
          <span>
            {count(
              d.total,
              story
                ? "supporting record"
                : listening
                  ? "contributing play"
                  : "play",
            )}
          </span>
          <button
            className="ink-link"
            onClick={() =>
              go({ ...f, order: f.order === "asc" ? "desc" : "asc", page: "1" })
            }
          >
            {f.order === "asc" ? "Oldest first ↑" : "Newest first ↓"}
          </button>
        </div>
        {d.pages > 1 && <Pager data={d} filters={f} go={go} />}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  "Played",
                  "Track / Artist",
                  "Album",
                  "Genre",
                  "Profile",
                  "Listened",
                  "Source",
                ].map((v) => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.plays.map((p) => (
                <tr key={p.id} data-genre-album={p.albumId}>
                  <td>{stamp(p.at)}</td>
                  <td>
                    {track(p)}
                    <small>{p.artist}</small>
                  </td>
                  <td>{p.album}</td>
                  <td>
                    {p.genre}
                    {p.genreOverride && <small>Set in Wrapped</small>}
                  </td>
                  <td>{p.profile}</td>
                  <td>
                    <Duration play={p} />
                  </td>
                  <td>
                    {p.source}
                    <ArchiveLabel play={p} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ol className="mobile-history">
          {d.plays.map((p) => (
            <li key={p.id} data-genre-album={p.albumId}>
              <div>
                {track(p)}
                <br />
                {p.artist}
                <ArchiveLabel play={p} />
              </div>
              <details>
                <summary>
                  {stamp(p.at)} · {p.profile}
                </summary>
                <p>
                  {p.album} · {p.genre || "Unknown genre"}
                  {p.genreOverride && " (set in Wrapped)"}
                  <br />
                  <Duration play={p} /> · {p.zone || "Room unknown"} ·{" "}
                  {p.source}
                </p>
              </details>
            </li>
          ))}
        </ol>
        {d.pages > 1 && <Pager data={d} filters={f} go={go} />}
        {d.total > 0 && (
          <p className="muted">
            Times shown in {timeZone}. Historical start times can be estimated
            from a recorded end time and duration.
          </p>
        )}
      </section>
      <details className="panel data-note">
        <summary>About this history</summary>
        <p>{d.status}</p>
        {d.mode === "live" && (
          <p>
            {d.lastSyncedAt
              ? "Last successful history refresh · " +
                stamp(new Date(d.lastSyncedAt).toISOString())
              : "No successful history refresh recorded yet."}
          </p>
        )}
        <p>
          {d.first && d.last
            ? "Recorded starts in this selection span " +
              formatDate(d.first) +
              " – " +
              formatDate(d.last) +
              "."
            : "No starts saved in this selection."}{" "}
          {d.tagCheckedAt
            ? "Latest album genre check · " +
              stamp(new Date(d.tagCheckedAt).toISOString())
            : ""}
        </p>
        <p>
          Dashboard build ·{" "}
          {new URL(import.meta.url).pathname
            .split("/")
            .pop()
            ?.replace(/^index-|\.js$/g, "")}{" "}
          · {timeZone}
        </p>
        <button className="ink-link" onClick={() => change({ view: "counts" })}>
          Where did my plays go?
        </button>
      </details>
    </>
  );
}
