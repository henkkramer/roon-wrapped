import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { count, playCount } from "./format";
import { formatDate as date } from "./timezone";
import AlbumFinder, { type SongAlbums } from "./AlbumFinder";
import MatchAlbums, { type AlbumGroupMatches } from "./MatchAlbums";
import GenreReview, { type GenreChange } from "./GenreReview";
import { Pages, Cover, fold, title } from "./AdminControls";
import Tracklists from "./Tracklists";
import Artwork, { type ArtworkChange } from "./Artwork";
import {
  ManageGroups,
  MatchSongs,
  ChangeLog,
  ImpactSummary,
  initialHistory,
  type AdminTools,
  type Edition,
  type ToolChange,
  type Impact,
} from "./CorrectionTools";
import "./admin.css";

type Overview = AdminTools & {
  timeZone: string;
  profiles: string[];
  albumMatches: number;
  review: { songs: number; plays: number };
};
type Play = {
  id: string;
  at: string;
  track: string;
  artist: string;
  album: string;
  profile: string;
  archived?: boolean;
};
type Query = { profile: string; from: string; to: string; search: string };
type Results = {
  page: number;
  pages: number;
  total: number;
  plays: Play[];
  revision?: string;
};
type Change =
  | SongAlbums
  | AlbumGroupMatches
  | ToolChange
  | ArtworkChange
  | GenreChange
  | { kind: "albums"; sources: string[]; target: string }
  | { kind: "profile"; ids: string[]; target: string }
  | ({ kind: "track"; source: string } & (
      | { keep: true }
      | { artist: string; album: string }
      | { artist: string; target: string; trackId?: string }
    ));
type Preview = { label: string; count: number; impact?: Impact };
type Review = Preview & { change: Change; detail: ReactNode };
type Editor = {
  overview: Overview;
  preview: (change: Change, detail: ReactNode) => void;
};

class AdminError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/admin", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Wrapped-Admin": "1" },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: signal || AbortSignal.timeout(30000),
  });
  const result = await response.json();
  if (!response.ok)
    throw new AdminError(
      result.error || "Wrapped couldn’t complete that request.",
      response.status,
    );
  return result;
}

const dates = (a: Pick<Edition, "first" | "last">) =>
  date(a.first) + (a.last === a.first ? "" : " – " + date(a.last));
const trackPlays = (n: number) => count(n, "track play");
const albumPageSize = 12;
function Editions({ overview, preview }: Editor) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Edition[]>([]);
  const [main, setMain] = useState("");
  const search = fold(query);
  const matches = search
    ? overview.albums.filter((a) =>
        fold(a.album + " " + a.artist).includes(search),
      )
    : overview.albums;
  const group = useRef<HTMLHeadingElement>(null);
  const shown = matches.slice((page - 1) * albumPageSize, page * albumPageSize);
  const selected = new Set(picked.map((a) => a.id));
  const target = picked.find((a) => a.id === main);
  const total = picked.reduce((n, a) => n + a.count, 0);
  function toggle(a: Edition) {
    if (selected.has(a.id)) {
      setPicked(picked.filter((row) => row.id !== a.id));
      if (main === a.id) setMain("");
    } else setPicked([...picked, a]);
  }
  function review() {
    if (!target) return;
    const sources = picked.filter((a) => a.id !== main);
    preview(
      { kind: "albums", sources: sources.map((a) => a.id), target: main },
      <>
        <p>
          These editions will appear together under{" "}
          <b>
            {title(target)} by {target.artist}
          </b>
          .
        </p>
        <ul className="wa-list">
          {picked.map((a) => (
            <li key={a.id} className="wa-group-entry">
              <Cover item={a} />
              <span className="wa-item">
                <b>
                  {title(a)} · {a.artist}
                </b>
                <span>
                  {trackPlays(a.count)} · {dates(a)}
                  {a.id === main ? " · Main edition" : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p>
          <b>{trackPlays(total)} together</b> across all listeners. Each play
          still counts once.
        </p>
      </>,
    );
  }
  return (
    <div className="wa-columns">
      <section className="wa-sheet">
        <h2>Find album editions</h2>
        <p>
          Choose the copies you want to count together. Compare the artist,
          release year and listening dates first.
        </p>
        <label className="wa-label">
          Album or artist
          <input
            type="search"
            placeholder="Search your listening history"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <div className="wa-row">
          <b role="status">{count(matches.length, "edition")}</b>
          {query && (
            <button
              className="wa-link"
              onClick={() => {
                setQuery("");
                setPage(1);
              }}
            >
              Clear search
            </button>
          )}
        </div>
        {picked.length >= 2 && (
          <button
            className="wa-jump wa-btn"
            onClick={() => group.current?.focus()}
          >
            Review {count(picked.length, "edition")} ↓
          </button>
        )}
        {shown.map((a) => (
          <label key={a.id} className="wa-choice">
            <input
              type="checkbox"
              checked={selected.has(a.id)}
              onChange={() => toggle(a)}
            />
            <Cover item={a} />
            <span className="wa-item">
              <b>{title(a)}</b>
              <span>
                {a.artist} · {count(a.tracks, "track")} played
              </span>
              <small>{dates(a)}</small>
            </span>
            <strong>{trackPlays(a.count)}</strong>
          </label>
        ))}
        {!matches.length && (
          <p>
            {query
              ? "No editions match. Try a shorter title or the artist’s name."
              : "No album editions in the saved history yet."}
          </p>
        )}
        <Pages
          page={page}
          pages={Math.ceil(matches.length / albumPageSize)}
          go={setPage}
        />
      </section>
      <section className="wa-sheet wa-selection">
        <div className="eyebrow">
          <span className="line" />
          Album group
        </div>
        <h2 ref={group} tabIndex={-1}>
          {count(picked.length, "edition")} selected
        </h2>
        <p>
          {picked.length < 2
            ? "Select at least two editions. You can search again without losing your selection."
            : "Choose the edition whose title and cover to show. Wrapped combines clear song matches, including remasters and Dolby mixes. Live performances stay separate from studio recordings."}
        </p>
        {!!picked.length && (
          <fieldset className="wa-picked">
            <legend>Main edition</legend>
            {picked.map((a) => (
              <div key={a.id} className="wa-group-entry">
                <label>
                  <input
                    type="radio"
                    name="main-edition"
                    checked={a.id === main}
                    onChange={() => setMain(a.id)}
                  />
                  <Cover item={a} />
                  <span className="wa-item">
                    <b>{title(a)}</b>
                    <span>
                      {a.artist} · {trackPlays(a.count)}
                    </span>
                    <small>{dates(a)}</small>
                  </span>
                </label>
                <button
                  className="wa-remove"
                  aria-label={"Remove " + a.album + " from selection"}
                  onClick={() => toggle(a)}
                >
                  ×
                </button>
              </div>
            ))}
          </fieldset>
        )}
        <div className="wa-total">
          <strong>{trackPlays(total)}</strong> across all listeners
        </div>
        <button
          className="wa-primary"
          disabled={picked.length < 2 || !target}
          onClick={review}
        >
          Preview group
        </button>
        {picked.length > 0 && (
          <button
            className="wa-link"
            onClick={() => {
              setPicked([]);
              setMain("");
            }}
          >
            Clear selection
          </button>
        )}
      </section>
    </div>
  );
}

function PlayDetails({ item: p }: { item: Play }) {
  return (
    <span className="wa-item">
      <b>{p.track}</b>
      <span>
        {p.artist} · {p.album}
      </span>
      <small>
        <time dateTime={p.at}>{date(p.at, true)}</time>
        {p.archived ? " · Saved only in Wrapped" : ""}
      </small>
    </span>
  );
}

type Endpoint = { page: number; index: number; play: Play };
function Listeners({
  overview,
  preview,
  stale,
}: Editor & { stale: () => void }) {
  const [query, setQuery] = useState<Query>({
    profile: "",
    from: "",
    to: "",
    search: "",
  });
  const [result, setResult] = useState<Results>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Play[]>([]);
  const [target, setTarget] = useState("");
  const [range, setRange] = useState(false);
  const [start, setStart] = useState<Endpoint>();
  const { profiles, timeZone } = overview;
  const selected = new Set(picked.map((p) => p.id));
  const reversed = !!query.to && query.from > query.to;
  const listTop = useRef<HTMLHeadingElement>(null);

  function cancelRange() {
    setRange(false);
    setStart(undefined);
  }
  function edit(patch: Partial<Query>) {
    setQuery({ ...query, ...patch });
    setResult(undefined);
    setError("");
    cancelRange();
    if (patch.profile !== undefined) setTarget("");
  }
  async function getPage(page: number) {
    const data = await request<Results>({
      action: "plays",
      ...query,
      search: query.search.trim(),
      page,
    });
    if (
      (data.revision && data.revision !== overview.revision) ||
      (result && result.total !== data.total)
    )
      throw new AdminError("Listening history changed.", 409);
    return data;
  }
  function failed(e: unknown) {
    if (e instanceof AdminError && e.status === 409) stale();
    else
      setError(
        e instanceof AdminError
          ? e.message
          : "Couldn’t load the plays. Check the connection and try again.",
      );
  }
  async function find(page: number) {
    setLoading(true);
    setError("");
    try {
      setResult(await getPage(page));
      requestAnimationFrame(() => listTop.current?.focus());
    } catch (e) {
      failed(e);
    } finally {
      setLoading(false);
    }
  }
  const include = (plays: Play[]) =>
    setPicked([
      ...new Map([...picked, ...plays].map((p) => [p.id, p])).values(),
    ]);
  const exclude = (id: string) => setPicked(picked.filter((p) => p.id !== id));

  async function choose(index: number) {
    if (!result) return;
    const play = result.plays[index];
    if (!range) {
      if (selected.has(play.id)) exclude(play.id);
      else include([play]);
      return;
    }
    const here = { play, index, page: result.page };
    if (!start) {
      setStart(here);
      return;
    }
    const [a, b] = [start, here].sort(
      (a, b) => a.page - b.page || a.index - b.index,
    );
    setLoading(true);
    setError("");
    try {
      // Fetch only the selected pages, in order. Never apply a partial range.
      const block: Play[] = [];
      for (let page = a.page; page <= b.page; page++) {
        const data = page === result.page ? result : await getPage(page);
        if (data.page !== page)
          throw new AdminError("Listening history changed.", 409);
        block.push(
          ...data.plays.slice(
            page === a.page ? a.index : 0,
            page === b.page ? b.index + 1 : undefined,
          ),
        );
      }
      if (block[0]?.id !== a.play.id || block.at(-1)?.id !== b.play.id)
        throw new AdminError("Listening history changed.", 409);
      include(block);
      cancelRange();
    } catch (e) {
      failed(e);
    } finally {
      setLoading(false);
    }
  }
  function review() {
    preview(
      { kind: "profile", ids: picked.map((p) => p.id), target },
      <>
        <p>
          Move <b>{playCount(picked.length)}</b> from <b>{query.profile}</b> to{" "}
          <b>{target}</b> in Wrapped. The dates and tracks stay the same.
        </p>
        <ul className="wa-list">
          {picked.map((p) => (
            <li key={p.id}>
              <PlayDetails item={p} />
            </li>
          ))}
        </ul>
      </>,
    );
  }
  if (profiles.length < 2)
    return (
      <section className="wa-sheet">
        <h2>Move plays</h2>
        <p>
          Wrapped needs at least two listeners in the saved history to move
          plays between profiles.
        </p>
      </section>
    );
  return (
    <fieldset className="wa-columns" disabled={loading} aria-busy={loading}>
      <section className="wa-sheet">
        <h2>Find plays</h2>
        <p>
          Choose the profile that owns the plays now. Dates and times use{" "}
          {timeZone}.
        </p>
        <form
          className="wa-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reversed && query.profile) void find(1);
          }}
        >
          <label className="wa-label">
            Current listener
            <select
              required
              disabled={!!picked.length}
              value={query.profile}
              onChange={(e) => edit({ profile: e.target.value })}
            >
              <option value="">Choose a listener</option>
              {profiles.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label className="wa-label">
            From
            <input
              type="date"
              value={query.from}
              onChange={(e) => edit({ from: e.target.value })}
            />
          </label>
          <label className="wa-label">
            Through
            <input
              type="date"
              value={query.to}
              aria-invalid={reversed}
              onChange={(e) => edit({ to: e.target.value })}
            />
          </label>
          <label className="wa-label wa-term">
            Song, artist or album
            <input
              type="search"
              maxLength={256}
              placeholder="All music"
              value={query.search}
              onChange={(e) => edit({ search: e.target.value })}
            />
          </label>
          <button className="wa-primary" disabled={reversed || !query.profile}>
            Find plays
          </button>
        </form>
        {reversed && (
          <p role="alert">
            The end date must be {date(query.from)} or later.{" "}
            <button
              className="wa-link"
              onClick={() => edit({ from: query.to, to: query.from })}
            >
              Swap dates
            </button>
          </p>
        )}
        {!!picked.length && (
          <p>
            Chosen plays stay selected across searches. Clear the selection to
            change the current listener.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {loading && <p role="status">Loading plays…</p>}
        {result && (
          <>
            <h3 ref={listTop} tabIndex={-1}>
              {playCount(result.total)} for {query.profile} · Newest first
            </h3>
            {!result.total ? (
              <p>Try a wider date range or a shorter search.</p>
            ) : (
              <>
                <div className="wa-row">
                  <button
                    className="wa-btn"
                    disabled={
                      range || result.plays.every((p) => selected.has(p.id))
                    }
                    onClick={() => include(result.plays)}
                  >
                    Select page
                  </button>
                  <button
                    className="wa-btn"
                    aria-pressed={range}
                    onClick={() => (range ? cancelRange() : setRange(true))}
                  >
                    {range ? "Cancel range" : "Choose a range"}
                  </button>
                  <b role="status">{picked.length} selected</b>
                </div>
                {range && (
                  <p className="wa-guide" role="status">
                    {start
                      ? "First play · " +
                        start.play.track +
                        " · " +
                        date(start.play.at, true) +
                        ". Choose the last play."
                      : "Choose the first play, then the last."}{" "}
                    Every matching play between them is included, even on other
                    pages.
                  </p>
                )}
                <div className="wa-play-list" key={result.page}>
                  {result.plays.map((p, i) => (
                    <label className="wa-choice" key={p.id}>
                      <input
                        type="checkbox"
                        checked={selected.has(p.id) || start?.play.id === p.id}
                        onChange={() => void choose(i)}
                      />
                      <PlayDetails item={p} />
                    </label>
                  ))}
                </div>
                <Pages page={result.page} pages={result.pages} go={find} />
              </>
            )}
          </>
        )}
      </section>
      <section className="wa-sheet wa-selection">
        <div className="eyebrow">
          <span className="line" />
          New listener
        </div>
        <h2>{playCount(picked.length)} selected</h2>
        {picked.length ? (
          <details>
            <summary>Review plays from {query.profile}</summary>
            <ul className="wa-list">
              {picked.map((p) => (
                <li className="wa-group-entry" key={p.id}>
                  <PlayDetails item={p} />
                  <button
                    className="wa-remove"
                    aria-label={"Remove " + p.track + " at " + date(p.at, true)}
                    onClick={() => exclude(p.id)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <p>
            Select individual plays or choose the first and last play in a
            range.
          </p>
        )}
        <label className="wa-label">
          Move to
          <select
            disabled={!query.profile}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">Choose a listener</option>
            {profiles
              .filter((name) => name !== query.profile)
              .map((name) => (
                <option key={name}>{name}</option>
              ))}
          </select>
        </label>
        <button
          className="wa-primary"
          disabled={!picked.length || !target || range}
          onClick={review}
        >
          Preview move
        </button>
        {!!picked.length && (
          <button
            className="wa-link"
            onClick={() => {
              setPicked([]);
              cancelRange();
            }}
          >
            Clear selection
          </button>
        )}
      </section>
    </fieldset>
  );
}

const filters = {
  review: "Needs review",
  archive: "No confirmed album",
  metadata: "Missing artist or album",
  mismatch: "Tracklist mismatch",
  mapped: "Already reviewed",
  all: "All songs",
};
const reasons = {
  archive:
    "This saved play no longer has a confirmed match to a current album.",
  metadata: "The artist or album name is missing.",
  mismatch:
    "Wrapped couldn’t verify the track on this edition. The list may be incomplete or the titles may differ.",
};
type Credits = { track: string; artist: string; album: string };
type Song = Credits & {
  id: string;
  count: number;
  first: string;
  last: string;
  image?: string | null;
  reasons: (keyof typeof reasons)[];
  mapped: boolean;
  original?: Credits;
};
type AlbumMatch = Pick<
  Edition,
  "id" | "album" | "artist" | "image" | "count" | "release"
> & {
  grouped: boolean;
  verified: boolean;
  library: boolean;
  reason?: string;
  tracks: {
    id: string;
    title: string;
    artist: string;
    otherAlbum?: string;
    partial?: boolean;
    added?: boolean;
    disc?: number;
    number?: number;
  }[];
};
function TrackOptions({ album }: { album: AlbumMatch }) {
  const sections = new Map<string, AlbumMatch["tracks"]>();
  for (const track of album.tracks) {
    const section = track.added
      ? "Added in Wrapped"
      : track.otherAlbum
        ? "Other edition · " + track.otherAlbum
        : track.disc
          ? "Disc " + track.disc + (track.partial ? " · Partial list" : "")
          : "From listening history";
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section)!.push(track);
  }
  return (
    <>
      {Array.from(sections, ([label, tracks]) => (
        <optgroup key={label} label={label}>
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.number ? (t.disc ? t.disc + "." : "") + t.number + " · " : ""}
              {t.title}
              {t.artist ? " · " + t.artist : ""}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
type AlbumQuery = {
  action: "destinations";
  search: string;
  page: number;
  suggestFor?: string;
};
type SongQuery = {
  action: "tracks";
  filter: keyof typeof filters;
  search: string;
  page: number;
};
type Paged = { page: number; pages: number; total: number };
type SongProps = Editor & {
  stale: () => void;
};

// The request identity prevents the last page's buttons from remaining
// actionable while a new search is still loading.
function useReviewPage<T>(
  overview: Overview,
  query: SongQuery | AlbumQuery | undefined,
  stale: () => void,
) {
  const [result, setResult] = useState<{
    query: SongQuery | AlbumQuery;
    data?: Paged & T;
    error?: string;
  }>();
  const { revision, version } = overview;
  useEffect(() => {
    if (!query) return;
    const ctrl = new AbortController();
    request<Paged & T>(
      { ...query, revision, version },
      AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)]),
    )
      .then((data) => {
        if (!ctrl.signal.aborted) setResult({ query, data });
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        if (error instanceof AdminError && error.status === 409) return stale();
        setResult({
          query,
          error:
            error instanceof AdminError
              ? error.message
              : "Couldn’t load the results. Please try again.",
        });
      });
    return () => ctrl.abort();
  }, [version, revision, query, stale]);
  return result?.query === query ? result : undefined;
}

function songCredits(song: Credits) {
  return [
    song.track,
    song.artist || "Unknown artist",
    song.album || "Unknown album",
  ].join(" · ");
}
function earlierCredits(item: Song) {
  const before = item.original && songCredits(item.original);
  return before && before !== songCredits(item) ? before : null;
}
function knownCredit(label: string) {
  return !label || /^unknown( artist| album)?$/i.test(label.trim())
    ? ""
    : label;
}

function SongReview({
  query,
  setQuery,
  ...props
}: SongProps & { query: SongQuery; setQuery: (q: SongQuery) => void }) {
  const [search, setSearch] = useState(query.search);
  const [choice, choose] = useState<{ song: Song; key: number }>();
  const song = choice?.song;
  const { overview, stale } = props;
  const waiting = new Set(
    overview.suggestions.filter((s) => s.assigned).map((s) => s.source),
  );
  const result = useReviewPage<{ tracks: Song[]; plays: number }>(
    overview,
    query,
    stale,
  );
  const { data, error } = result || {};
  const heading = useRef<HTMLHeadingElement>(null);
  const selection = useRef<HTMLHeadingElement>(null);
  function update(patch: Partial<SongQuery>) {
    choose(undefined);
    setQuery({ ...query, page: 1, search: search.trim(), ...patch });
  }
  function selectSong(item: Song) {
    // Reselecting a song restarts the title search after a manual lookup.
    choose((previous) => ({ song: item, key: (previous?.key ?? 0) + 1 }));
    requestAnimationFrame(() => selection.current?.focus());
  }
  return (
    <div className="wa-columns wa-songs">
      <section className="wa-sheet">
        <h2 tabIndex={-1} ref={heading}>
          Review songs
        </h2>
        <p>
          <b>
            {count(overview.review.songs, "song")} ·{" "}
            {playCount(overview.review.plays)}
          </b>{" "}
          to check across all listeners. A flag means Wrapped couldn’t verify
          the song. Keep the credits if they’re right.
        </p>
        <form
          className="wa-song-tools"
          onSubmit={(e) => {
            e.preventDefault();
            update({});
          }}
        >
          <label className="wa-label">
            Show songs
            <select
              aria-label="Show songs"
              value={query.filter}
              onChange={(e) =>
                update({ filter: e.target.value as SongQuery["filter"] })
              }
            >
              {Object.entries(filters).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="wa-label">
            Song, artist or album
            <input
              type="search"
              maxLength={256}
              placeholder="Search songs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <button className="wa-btn">Find songs</button>
        </form>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">Looking for songs…</p>
        ) : (
          <>
            <div className="wa-row">
              <b role="status">
                {count(data.total, "song")} · {playCount(data.plays)}
              </b>
              {query.search && (
                <button
                  className="wa-link"
                  onClick={() => {
                    setSearch("");
                    update({ search: "" });
                  }}
                >
                  Clear search
                </button>
              )}
            </div>
            {!data.total && (
              <p>
                {query.filter === "review" && !query.search
                  ? "No songs are flagged right now. Choose All songs to correct any other credits."
                  : "No songs match. Try a shorter search or choose a different list."}
              </p>
            )}
            <div className="wa-song-list" key={data.page}>
              {data.tracks.map((item) => (
                <button
                  type="button"
                  className="wa-choice"
                  key={item.id}
                  aria-pressed={song?.id === item.id}
                  onClick={() => selectSong(item)}
                >
                  <Cover item={item} />
                  <span className="wa-item">
                    <b>{item.track}</b>
                    <span>
                      {item.artist || "Unknown artist"} ·{" "}
                      {item.album || "Unknown album"}
                    </span>
                    {earlierCredits(item) && (
                      <small>Originally · {earlierCredits(item)}</small>
                    )}
                    <small>
                      {playCount(item.count)} · {dates(item)}
                    </small>
                    {(item.mapped || item.reasons.length > 0) && (
                      <span className="wa-reason">
                        {waiting.has(item.id)
                          ? "Album linked · Track pending"
                          : item.mapped
                            ? "Reviewed"
                            : item.reasons
                                .map((reason) => filters[reason])
                                .join(" · ")}
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
            <Pages
              page={data.page}
              pages={data.pages}
              go={(page) => {
                setSearch(query.search);
                update({ page, search: query.search });
                heading.current?.focus();
              }}
            />
          </>
        )}
      </section>
      <section className="wa-sheet wa-selection">
        <div className="eyebrow">
          <span className="line" />
          Song credits
        </div>
        <h2 ref={selection} tabIndex={-1}>
          {song?.track || "Choose a song"}
        </h2>
        {choice ? (
          <SongEditor key={choice.key} song={choice.song} {...props} />
        ) : (
          <p>
            Pick a song to see why it appears here, check the original credits
            or link it to another album. You’ll see a preview before anything
            changes.
          </p>
        )}
        {song && (
          <button className="wa-link" onClick={() => heading.current?.focus()}>
            ↑ Back to songs
          </button>
        )}
      </section>
    </div>
  );
}

function SongEditor({
  song,
  overview,
  stale,
  preview,
}: SongProps & { song: Song }) {
  const [manual, setManual] = useState(false);
  const [albumQuery, setAlbumQuery] = useState<AlbumQuery>(() => ({
    action: "destinations",
    search: (song.track || "").trim().slice(0, 256),
    ...(song.reasons.includes("archive") && { suggestFor: song.id }),
    page: 1,
  }));
  const [search, setSearch] = useState(albumQuery.search);
  const [album, setAlbum] = useState<AlbumMatch>();
  const [trackId, setTrackId] = useState("");
  const [artist, setArtist] = useState(knownCredit(song.artist));
  const [edited, setEdited] = useState(false);
  const [albumName, setAlbumName] = useState(knownCredit(song.album));
  const results = useReviewPage<{ albums: AlbumMatch[] }>(
    overview,
    manual || album ? undefined : albumQuery,
    stale,
  );
  const track = album?.tracks.find((t) => t.id === trackId);
  const songArtist = artist.trim();
  const nextAlbum = manual ? albumName.trim() : album?.album;
  const ready = songArtist && (manual ? nextAlbum : album);
  const original = earlierCredits(song);
  function match(a: AlbumMatch | undefined, id = "") {
    setAlbum(a);
    setTrackId(id);
    if (!edited) {
      const credit = a?.tracks.find((t) => t.id === id)?.artist || "";
      setArtist(
        knownCredit(credit) ||
          knownCredit(song.artist) ||
          knownCredit(a?.artist || ""),
      );
    }
  }
  function review(keep: boolean) {
    const base = { kind: "track" as const, source: song.id };
    let change: Change;
    if (keep) change = { ...base, keep: true };
    else if (!ready) return;
    else if (manual)
      change = { ...base, artist: songArtist, album: albumName.trim() };
    else if (album)
      change = {
        ...base,
        artist: songArtist,
        target: album.id,
        ...(track && { trackId: track.id }),
      };
    else return;
    preview(
      change,
      <>
        <p>
          <b>{songCredits(song)}</b>
          <br />
          {dates(song)} · All listeners
        </p>
        {keep ? (
          <p>
            Wrapped will mark this song as reviewed and keep the current
            credits. You can find it again under Already reviewed.
          </p>
        ) : (
          <div className="wa-guide">
            <b>After correction</b>
            {manual ? song.track : track?.title || song.track} · {songArtist} ·{" "}
            {manual ? albumName.trim() : title(album!)}
            {!manual && track?.otherAlbum && (
              <p>
                Recording from {track.otherAlbum}. This link won’t count as a
                verified track position on the main edition.
              </p>
            )}
            {!manual && !track && (
              <p>
                The song keeps its title. Wrapped will look for a track on this
                album. You can review it later in Match songs.
              </p>
            )}
          </div>
        )}
        <p>
          This applies to all saved plays of this song and future plays with the
          same original track and album.
        </p>
      </>,
    );
  }
  function find(search: string, page = 1) {
    setSearch(search);
    setAlbumQuery({ action: "destinations", search: search.trim(), page });
  }
  return (
    <>
      <p>
        {song.artist || "Unknown artist"} · {song.album || "Unknown album"}
        <br />
        {playCount(song.count)} · {dates(song)}
      </p>
      {original && (
        <p>
          <b>Original credits</b>
          <br />
          {original}
        </p>
      )}
      {song.mapped ? (
        <p className="wa-guide">
          {overview.suggestions.some((s) => s.assigned && s.source === song.id)
            ? "Album linked. Check the track in Match songs or update the credits here."
            : "Already reviewed. You can update these credits again."}
        </p>
      ) : (
        song.reasons.length > 0 && (
          <div className="wa-guide">
            <b>Why check this song?</b>
            {song.reasons.map((reason) => (
              <p key={reason}>{reasons[reason]}</p>
            ))}
          </div>
        )
      )}
      {!song.mapped && song.reasons.length > 0 && (
        <button className="wa-link" onClick={() => review(true)}>
          Keep as is
        </button>
      )}
      <div
        className="wa-edit-mode"
        role="group"
        aria-label="How to correct this song"
      >
        <button
          className="wa-btn"
          aria-pressed={!manual}
          onClick={() => setManual(false)}
        >
          Find an album
        </button>
        <button
          className="wa-btn"
          aria-pressed={manual}
          onClick={() => setManual(true)}
        >
          Enter details
        </button>
      </div>
      {manual ? (
        <label className="wa-label">
          Album title
          <input
            maxLength={512}
            value={albumName}
            onChange={(e) => setAlbumName(e.target.value)}
          />
        </label>
      ) : album ? (
        <>
          <div className="wa-choice">
            <Cover item={album} />
            <span className="wa-item">
              <b>{title(album)}</b>
              <span>{album.artist}</span>
            </span>
            <button className="wa-link" onClick={() => match(undefined)}>
              Change album
            </button>
          </div>
          {album.grouped && !album.verified && album.tracks.length > 0 && (
            <p className="wa-guide">
              The main edition’s full tracklist is unavailable. These choices
              come from the tracks Wrapped could identify. Songs from other
              editions are listed separately.
            </p>
          )}
          {album.tracks.length ? (
            <label className="wa-label">
              Match a track
              <select
                aria-label="Match a track"
                value={trackId}
                onChange={(e) => match(album, e.target.value)}
              >
                <option value="">Album only · Match song later</option>
                <TrackOptions album={album} />
              </select>
            </label>
          ) : (
            <p>
              No tracklist available yet. You can link this album now and
              revisit the song in Match songs.
            </p>
          )}
        </>
      ) : (
        <>
          <form
            className="wa-match-form"
            onSubmit={(e) => {
              e.preventDefault();
              find(search);
            }}
          >
            <label className="wa-label">
              Find album, artist or song
              <input
                type="search"
                maxLength={256}
                placeholder="Search albums"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <button className="wa-btn">Search albums</button>
          </form>
          {knownCredit(song.album) && (
            <button
              className="wa-link"
              onClick={() => find(song.album.trim().slice(0, 256))}
            >
              Search by album title · {song.album}
            </button>
          )}
          {results?.error ? (
            <p role="alert">{results.error}</p>
          ) : results?.data ? (
            <AlbumResults
              result={results.data}
              choose={match}
              go={(page) => {
                setSearch(albumQuery.search);
                setAlbumQuery({ ...albumQuery, page });
              }}
            />
          ) : (
            <p role="status">Finding albums…</p>
          )}
        </>
      )}
      {(manual || album) && (
        <>
          <label className="wa-label">
            Song artist
            <input
              maxLength={512}
              value={artist}
              onChange={(e) => {
                setArtist(e.target.value);
                setEdited(true);
              }}
            />
          </label>
          <p>For a compilation, credit the artist who performed this song.</p>
          {!manual && album?.artist && album.artist !== artist && (
            <button
              className="wa-link"
              onClick={() => {
                setArtist(album.artist);
                setEdited(true);
              }}
            >
              Use album artist · {album.artist}
            </button>
          )}
          <button
            className="wa-primary"
            disabled={!ready}
            onClick={() => review(false)}
          >
            Preview correction
          </button>
        </>
      )}
    </>
  );
}

function AlbumResults({
  result,
  choose,
  go,
}: {
  result: Paged & { albums: AlbumMatch[] };
  choose: (a: AlbumMatch) => void;
  go: (page: number) => void;
}) {
  if (!result.total)
    return (
      <p role="status">
        No matching albums. Try a shorter search or choose Enter details.
      </p>
    );
  return (
    <>
      <p role="status">{count(result.total, "album")} found</p>
      <div className="wa-destinations" key={result.page}>
        {result.albums.map((a) => (
          <button className="wa-choice" key={a.id} onClick={() => choose(a)}>
            <Cover item={a} />
            <span className="wa-item">
              {a.reason && <strong>Suggested album · {a.reason}</strong>}
              <b>{title(a)}</b>
              <span>{a.artist}</span>
              <small>
                {a.library ? "In library" : "From history"} ·{" "}
                {playCount(a.count)}
              </small>
            </span>
          </button>
        ))}
      </div>
      <Pages page={result.page} pages={result.pages} go={go} />
    </>
  );
}

function copyFor(change: Change) {
  switch (change.kind) {
    case "albums":
      return {
        question: "Group these editions?",
        confirm: "Confirm group",
        success: "Editions grouped in Wrapped.",
      };
    case "profile":
      return {
        question: "Move these plays?",
        confirm: "Confirm move",
        success: "Plays moved to " + change.target + ".",
      };
    case "songAlbums":
      return {
        question: "Link these songs to the selected albums?",
        confirm: "Confirm links",
        success: "Album links saved. Review the tracks in Match songs.",
      };
    case "groupMatches":
      return {
        question: "Group these album editions?",
        confirm: "Confirm groups",
        success:
          "Editions grouped. You can switch the main edition or split a group in Manage groups.",
      };
    case "track":
      return "keep" in change
        ? {
            question: "Keep these credits?",
            confirm: "Confirm as is",
            success: "Song marked as reviewed. Credits kept as they were.",
          }
        : {
            question: "Correct this song?",
            confirm: "Confirm correction",
            success:
              "target" in change && !change.trackId
                ? "Album linked. You can review the track later in Match songs."
                : "Song credits updated in Wrapped.",
          };
    case "genre":
      return {
        question: "Assign this genre?",
        confirm: "Confirm genre",
        success: "Genre updated in Wrapped.",
      };
    case "artwork":
      return {
        question: "Use this cover?",
        confirm: "Confirm cover",
        success: "Cover updated in Wrapped.",
      };
    case "regroup":
      return change.members.length
        ? {
            question: "Update this album group?",
            confirm: "Confirm update",
            success: "Album group updated.",
          }
        : {
            question: "Dissolve this album group?",
            confirm: "Dissolve group",
            success: "Album editions separated.",
          };
    case "matches":
      return {
        question: "Save these song decisions?",
        confirm: "Save decisions",
        success: "Song decisions saved.",
      };
    case "toggle":
      return change.active
        ? {
            question: "Redo this change?",
            confirm: "Confirm redo",
            success: "Change restored.",
          }
        : {
            question: "Undo this change?",
            confirm: "Confirm undo",
            success: "Change undone.",
          };
  }
}
function Confirm({
  review,
  busy,
  cancel,
  confirm,
}: {
  review: Review;
  busy: boolean;
  cancel: () => void;
  confirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const copy = copyFor(review.change);
  return (
    <dialog
      ref={dialog}
      className="wa-dialog"
      aria-labelledby="wa-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
    >
      <div className="eyebrow">
        <span className="line" />
        Review changes
      </div>
      <h2 id="wa-title">{copy.question}</h2>
      <p>
        {review.label} · {playCount(review.count)} affected
      </p>
      {review.detail}
      {review.impact && <ImpactSummary impact={review.impact} />}
      <p>
        Changes apply to everyone who uses this dashboard. Roon stays unchanged.
      </p>
      <div className="wa-row">
        <button className="wa-btn" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button className="wa-primary" disabled={busy} onClick={confirm}>
          {busy ? "Saving…" : copy.confirm}
        </button>
      </div>
    </dialog>
  );
}

const panels = [
  "Album editions",
  "Review songs",
  "Missing genres",
  "Artwork",
  "Tracklists",
  "Move plays",
  "Change log",
] as const;
type Panel =
  | (typeof panels)[number]
  | "Manage groups"
  | "Album finder"
  | "Match albums"
  | "Match songs";
const routes: Record<Panel, string> = {
  "Album editions": "",
  "Manage groups": "groups",
  "Review songs": "songs",
  "Album finder": "album-finder",
  "Match albums": "album-matches",
  "Match songs": "matches",
  "Missing genres": "genres",
  Artwork: "artwork",
  Tracklists: "tracklists",
  "Move plays": "plays",
  "Change log": "history",
};

export default function Admin() {
  const [panel, setPanel] = useState<Panel>(() => {
    const value = new URLSearchParams(location.search).get("panel");
    return (
      (Object.keys(routes) as Panel[]).find((key) => routes[key] === value) ??
      "Album editions"
    );
  });
  const tab =
    panel === "Manage groups"
      ? "Album editions"
      : panel === "Match songs" ||
          panel === "Match albums" ||
          panel === "Album finder"
        ? "Review songs"
        : panel;
  const [historyQuery, setHistoryQuery] = useState(initialHistory);
  const [matchGroup, setMatchGroup] = useState("");
  const [linked, setLinked] = useState<string>();
  const [lastGroup, setLastGroup] = useState("");
  const [songQuery, setSongQuery] = useState<SongQuery>({
    action: "tracks",
    filter: "review",
    search: "",
    page: 1,
  });
  const [overview, setOverview] = useState<Overview>();
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState("Loading saved history…");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const alert = useRef<HTMLDivElement>(null);
  const stale = useCallback(() => {
    setBlocked(true);
    setError(
      "The history changed while this page was open. Your change wasn’t saved. Reload the latest history, then select and review the entries again.",
    );
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    request<Overview>(
      { action: "overview" },
      AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)]),
    )
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setOverview(data);
        setBlocked(false);
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setError(
          e instanceof AdminError
            ? e.message
            : "Couldn’t load the saved history. Check the connection and try again.",
        );
        setBlocked(true);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy("");
      });
    return () => ctrl.abort();
  }, [refresh]);
  useEffect(() => {
    if (error || saved) alert.current?.focus();
  }, [error, saved]);
  function reload() {
    setBusy("Loading saved history…");
    setError("");
    setOverview(undefined);
    setReview(undefined);
    setRefresh((n) => n + 1);
  }
  async function submit(
    action: "preview" | "apply",
    change: Change,
    detail?: ReactNode,
  ) {
    if (!overview || blocked || busy) return;
    const { version, revision } = overview;
    const body = { action, version, revision, change };
    setBusy(action === "preview" ? "Checking your selection…" : "Saving…");
    setSaved("");
    setError("");
    try {
      if (action === "preview") {
        const result = await request<Preview>(body);
        setReview({ ...result, change, detail });
        setBusy("");
      } else {
        await request<{ ok: true }>(body);
        if (change.kind === "albums") setLastGroup(change.target);
        if (change.kind === "groupMatches")
          setLastGroup(change.decisions[0].target);
        if (change.kind === "regroup")
          setLastGroup(change.members.length ? change.main : "");
        setLinked(
          change.kind === "track" && "target" in change && !change.trackId
            ? change.source
            : undefined,
        );
        setSaved(copyFor(change).success);
        reload();
      }
    } catch (e) {
      setReview(undefined);
      setBusy("");
      if (e instanceof AdminError && e.status === 409) stale();
      else if (
        action !== "preview" &&
        (!(e instanceof AdminError) || e.status >= 500)
      ) {
        setBlocked(true);
        setError(
          "Wrapped couldn’t confirm the save. Reload and check the change log before trying again.",
        );
      } else
        setError(
          e instanceof AdminError
            ? e.message
            : "Couldn’t check your selection. Please try again.",
        );
    }
  }
  function preview(change: Change, detail: ReactNode) {
    void submit("preview", change, detail);
  }
  function show(next: Panel, target = "") {
    const url = new URL(location.href);
    if (routes[next]) url.searchParams.set("panel", routes[next]);
    else url.searchParams.delete("panel");
    history.replaceState(null, "", url);
    setPanel(next);
    setMatchGroup(target);
    if (next === "Change log") setHistoryQuery(initialHistory);
    setSaved("");
    setError("");
  }
  const linkedTrack =
    saved && linked && panel === "Review songs"
      ? overview?.suggestions.find((s) => s.assigned && s.source === linked)
      : undefined;
  const newMatches =
    saved && lastGroup && tab === "Album editions"
      ? overview?.suggestions.filter((s) => s.target === lastGroup).length
      : 0;
  return (
    <div className="wa">
      <header>
        <div className="headerin">
          <a className="brand" href="./" aria-label="Roon Wrapped home">
            <span className="mark" aria-hidden="true">
              {[11, 20, 28, 21, 13].map((height, i) => (
                <i key={i} style={{ height }} />
              ))}
            </span>
            <strong>Roon</strong> Wrapped
          </a>
          <a className="wa-back" href="./">
            ← Back to dashboard
          </a>
        </div>
      </header>
      <main>
        <div className="wa-intro">
          <div>
            <div className="eyebrow">
              <span className="line" />
              Admin
            </div>
            <h1>Listening history</h1>
            <p>
              Manage album groups, songs, genres, covers and tracklists. Move
              plays between listeners or revisit earlier changes.
            </p>
          </div>
          <p className="wa-guide">
            <b>Wrapped only</b> Anyone who can open this dashboard can make
            changes here. Your Roon library and history stay unchanged.
          </p>
        </div>
        {(saved || error) && (
          <div
            className={"wa-alert" + (error ? " wa-warning" : "")}
            ref={alert}
            tabIndex={-1}
            role={error ? "alert" : "status"}
          >
            <span>{error || saved}</span>
            {linkedTrack && (
              <button
                className="wa-btn"
                onClick={() => show("Match songs", linkedTrack.target)}
              >
                Go to Match songs
              </button>
            )}
            {saved && panel === "Album finder" && !!overview?.review.songs && (
              <button className="wa-link" onClick={() => show("Match songs")}>
                Go to Match songs
              </button>
            )}
            {saved && panel === "Match albums" && lastGroup && (
              <button className="wa-btn" onClick={() => show("Manage groups")}>
                Manage groups
              </button>
            )}
            {!!newMatches && (
              <button
                className="wa-btn"
                onClick={() => show("Match songs", lastGroup)}
              >
                Review {count(newMatches, "song suggestion")}
              </button>
            )}
            {blocked ? (
              <button
                className="wa-btn"
                onClick={() => {
                  setSaved("");
                  reload();
                }}
              >
                Reload history
              </button>
            ) : (
              saved &&
              panel !== "Change log" && (
                <button className="wa-btn" onClick={() => show("Change log")}>
                  View change log
                </button>
              )
            )}
          </div>
        )}
        {busy && <p role="status">{busy}</p>}
        {overview && (
          <fieldset className="wa-work" disabled={!!busy || blocked}>
            <div className="wa-switch" role="group" aria-label="Admin tools">
              {panels.map((name) => (
                <button
                  key={name}
                  aria-label={name}
                  aria-pressed={name === tab}
                  onClick={() => show(name)}
                >
                  {name}
                  {name === "Review songs" && (
                    <span className="wa-badge">
                      {(
                        overview.review.songs +
                        overview.suggestions.filter((s) => s.assigned).length
                      ).toLocaleString("en-GB")}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {tab === "Album editions" && (
              <div
                className="wa-switch wa-subtools"
                role="group"
                aria-label="Album tools"
              >
                <button
                  aria-pressed={panel === "Album editions"}
                  onClick={() => show("Album editions")}
                >
                  Group editions
                </button>
                <button
                  aria-pressed={panel === "Manage groups"}
                  onClick={() => show("Manage groups")}
                >
                  Manage groups{" "}
                  <span className="wa-badge" aria-hidden="true">
                    {overview.groups.length}
                  </span>
                </button>
              </div>
            )}
            {tab === "Review songs" && (
              <div
                className="wa-switch wa-subtools"
                role="group"
                aria-label="Song tools"
              >
                <button
                  aria-pressed={panel === "Review songs"}
                  onClick={() => show("Review songs")}
                >
                  Check credits
                </button>
                <button
                  aria-pressed={panel === "Album finder"}
                  onClick={() => show("Album finder")}
                >
                  Album finder{" "}
                  <span className="wa-badge" aria-hidden="true">
                    {overview.review.songs}
                  </span>
                </button>
                <button
                  aria-pressed={panel === "Match albums"}
                  onClick={() => show("Match albums")}
                >
                  Match albums{" "}
                  <span className="wa-badge" aria-hidden="true">
                    {overview.albumMatches}
                  </span>
                </button>
                <button
                  aria-pressed={panel === "Match songs"}
                  onClick={() => show("Match songs")}
                >
                  Match songs{" "}
                  <span className="wa-badge" aria-hidden="true">
                    {overview.suggestions.length}
                  </span>
                </button>
              </div>
            )}
            {panel === "Manage groups" && (
              <ManageGroups
                overview={overview}
                initialGroup={lastGroup}
                preview={preview}
                openMatches={(target) => show("Match songs", target)}
              />
            )}
            {panel === "Album finder" && (
              <AlbumFinder
                overview={overview}
                request={request}
                preview={preview}
                stale={stale}
                openSongs={() => show("Match songs")}
              />
            )}
            {panel === "Match albums" && (
              <MatchAlbums
                overview={overview}
                request={request}
                preview={preview}
                stale={stale}
                openSongs={() => show("Match songs")}
              />
            )}
            {panel === "Match songs" && (
              <MatchSongs
                key={overview.version}
                overview={overview}
                preview={preview}
                request={request}
                stale={stale}
                group={matchGroup}
                setGroup={setMatchGroup}
              />
            )}
            <div hidden={panel !== "Album editions"}>
              <Editions overview={overview} preview={preview} />
            </div>
            {panel === "Review songs" && (
              <SongReview
                overview={overview}
                preview={preview}
                stale={stale}
                query={songQuery}
                setQuery={setSongQuery}
              />
            )}
            {panel === "Missing genres" && (
              <GenreReview
                overview={overview}
                request={request}
                preview={preview}
                stale={stale}
              />
            )}
            {panel === "Tracklists" && <Tracklists request={request} />}
            {panel === "Artwork" && (
              <Artwork
                overview={overview}
                request={request}
                preview={preview}
                stale={stale}
              />
            )}
            <div hidden={panel !== "Move plays"}>
              <Listeners overview={overview} preview={preview} stale={stale} />
            </div>
            {panel === "Change log" && (
              <ChangeLog
                overview={overview}
                preview={preview}
                query={historyQuery}
                setQuery={setHistoryQuery}
              />
            )}
          </fieldset>
        )}
        {review && (
          <Confirm
            review={review}
            busy={!!busy}
            cancel={() => setReview(undefined)}
            confirm={() => void submit("apply", review.change)}
          />
        )}
      </main>
    </div>
  );
}
