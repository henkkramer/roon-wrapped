import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { count, playCount } from "./format";
import GenreRecovery, { type AdminRequest } from "./GenreRecovery";

export type GenreChange = { kind: "genre"; target: string; genre: string };
type Props = {
  overview: { version: number; revision: string };
  preview: (change: GenreChange, detail: ReactNode) => void;
  stale: () => void;
  request: AdminRequest;
};
type Album = {
  id: string;
  album: string;
  artist: string;
  image: string | null;
  release: number | null;
  count: number;
  reason: string;
};
type Results = {
  albums: Album[];
  total: number;
  plays: number;
  pages: number;
  page: number;
  genres: string[];
};
const reasons = {
  all: "All reasons",
  pending: "Awaiting lookup",
  empty: "No tags returned",
  failed: "Lookup failed",
  unlinked: "No current album link",
  legacy: "Previous check inconclusive",
};
type Query = { filter: keyof typeof reasons; search: string; page: number };
const initial: Query = { filter: "all", search: "", page: 1 };
const title = (a: Album) => a.album + (a.release ? " · " + a.release : "");

export default function GenreReview({
  overview,
  preview,
  stale,
  request,
}: Props) {
  const { version, revision } = overview;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState(initial);
  const [result, setResult] = useState<{
    query: Query;
    data?: Results;
    error?: string;
  }>();
  const [selected, setSelected] = useState("");
  const [genre, setGenre] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const current = result?.query === query ? result : undefined;
  const data = current?.data;
  const album = data?.albums.find((a) => a.id === selected);
  const value = genre.trim();
  const unknown = /^unknown$/i.test(value);

  useEffect(() => {
    const ctrl = new AbortController();
    request<Results>(
      { action: "genres", version, revision, ...query },
      AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)]),
    )
      .then((data) => {
        if (!ctrl.signal.aborted) setResult({ query, data });
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        if (error?.status === 409) {
          setResult({ query });
          return stale();
        }
        setResult({
          query,
          error: "Couldn’t load albums. Check the connection and try again.",
        });
      });
    return () => ctrl.abort();
  }, [query, request, revision, stale, version]);

  function find(next: Query) {
    setSelected("");
    setGenre("");
    setSearch(next.search);
    setQuery({ ...next });
  }
  function page(number: number) {
    find({ ...query, page: number });
    list.current?.focus();
  }

  return (
    <div className="wa-columns">
      <GenreRecovery
        request={request}
        dirty={!!value}
        visibleAlbums={(data?.albums ?? [])
          .map(({ id }) => id)
          .sort((a, b) => Number(b === selected) - Number(a === selected))}
      />
      <section className="wa-sheet">
        <h2>Missing genres</h2>
        <p>
          These albums have plays listed as Unknown. Check why each genre is
          missing before choosing one for Wrapped.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            find({ ...query, search: search.trim(), page: 1 });
          }}
        >
          <div className="wa-search">
            <label className="wa-label wa-term">
              Album or artist
              <input
                type="search"
                maxLength={256}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <button className="wa-btn">Find albums</button>
          </div>
          <div className="wa-row">
            <label className="wa-label">
              Missing genre reason
              <select
                value={query.filter}
                onChange={(e) =>
                  find({
                    filter: e.target.value as Query["filter"],
                    search: search.trim(),
                    page: 1,
                  })
                }
              >
                {Object.entries(reasons).map(([key, text]) => (
                  <option key={key} value={key}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            {(search || query.search || query.filter !== "all") && (
              <button
                type="button"
                className="wa-link"
                onClick={() => find(initial)}
              >
                Clear filters
              </button>
            )}
          </div>
        </form>
        <div ref={list} tabIndex={-1}>
          {!current && <p role="status">Checking saved albums…</p>}
          {current?.error && (
            <div role="alert" className="wa-alert wa-warning">
              <span>{current.error}</span>
              <button className="wa-btn" onClick={() => find(query)}>
                Try again
              </button>
            </div>
          )}
          {data && (
            <>
              <div className="wa-row" role="status">
                {data.total ? (
                  <b>
                    {count(data.total, "album")} · {playCount(data.plays)}{" "}
                    without a genre
                  </b>
                ) : query.search || query.filter !== "all" ? (
                  "No albums match these filters."
                ) : (
                  "No albums with missing genres in your saved history."
                )}
              </div>
              <div className="wa-play-list" key={data.page}>
                {data.albums.map((a) => (
                  <label className="wa-choice" key={a.id}>
                    <input
                      type="radio"
                      name="genre-album"
                      checked={selected === a.id}
                      onChange={() => {
                        setSelected(a.id);
                        setGenre("");
                      }}
                    />
                    <span
                      className="sleeve sleeve2"
                      aria-hidden="true"
                      style={{ "--h": 337 } as CSSProperties}
                    >
                      {a.image && (
                        <img
                          alt=""
                          loading="lazy"
                          src={"/api/art/" + encodeURIComponent(a.image)}
                          onError={(e) => (e.currentTarget.hidden = true)}
                        />
                      )}
                    </span>
                    <span className="wa-item">
                      <b>{title(a)}</b>
                      <span>{a.artist}</span>
                      <small>{a.reason}</small>
                    </span>
                    <strong>{playCount(a.count)}</strong>
                  </label>
                ))}
              </div>
              {album && (
                <button
                  className="wa-btn wa-jump"
                  onClick={() => input.current?.focus()}
                >
                  Choose a genre ↓
                </button>
              )}
              {data.pages > 1 && (
                <div className="wa-pages">
                  <button
                    className="wa-btn"
                    disabled={data.page <= 1}
                    onClick={() => page(data.page - 1)}
                  >
                    ← Previous
                  </button>
                  <span>
                    {data.page} / {data.pages}
                  </span>
                  <button
                    className="wa-btn"
                    disabled={data.page >= data.pages}
                    onClick={() => page(data.page + 1)}
                  >
                    Next →
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
      <section className="wa-sheet wa-selection">
        <div className="eyebrow">
          <span className="line" />
          Wrapped only
        </div>
        <h2>{album ? title(album) : "Choose an album"}</h2>
        {album && (
          <p>
            <b>{album.artist}</b> · {playCount(album.count)} without a genre
            <br />
            {album.reason}
          </p>
        )}
        <p>
          Roon tags always take priority. Your choice fills in missing genres
          for everyone on this dashboard until Roon supplies a tag. It stays in
          Wrapped and leaves your library unchanged.
        </p>
        {album && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!value || unknown) return;
              preview(
                { kind: "genre", target: album.id, genre: value },
                <p>
                  Use <b>{value}</b> for {playCount(album.count)} without a
                  genre from <b>{title(album)}</b> by {album.artist}. Existing
                  and future Roon tags take priority.
                </p>,
              );
            }}
          >
            <label className="wa-label">
              Primary genre
              <input
                ref={input}
                type="text"
                list="genre-suggestions"
                required
                maxLength={80}
                autoComplete="off"
                placeholder="Choose or type a genre"
                value={genre}
                aria-invalid={unknown}
                aria-describedby={unknown ? "genre-warning" : undefined}
                onChange={(e) => setGenre(e.target.value)}
              />
            </label>
            <datalist id="genre-suggestions">
              {data?.genres.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            {unknown && (
              <p role="alert" id="genre-warning">
                Choose a genre other than Unknown.
              </p>
            )}
            <button className="wa-primary" disabled={!value || unknown}>
              Preview genre
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
