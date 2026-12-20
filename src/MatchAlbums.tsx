import { useEffect, useRef, useState, type ReactNode } from "react";
import { Cover, Pages, title } from "./AdminControls";
import { count, playCount } from "./format";
import type { AdminRequest } from "./useScanStatus";
import "./album-matches.css";

type Credits = { album: string; artist: string; image: string | null };
type Destination = Credits & {
  id: string;
  library: boolean;
  release: number | null;
  count: number;
  reason?: string;
};
type Song = { id: string; track: string; artist: string; count: number };
type Choice = Pick<Credits, "album" | "artist"> & {
  songs: Song[];
  target: Destination;
};
type Group = Credits & {
  source: string;
  songs: Song[];
  count: number;
  candidates: Destination[];
};
type Reader = {
  overview: { version: number; revision: string };
  request: AdminRequest;
  stale: () => void;
};
export type AlbumAssignments = {
  kind: "assignments";
  decisions: { source: string; target: string }[];
};

function totals(songs: Song[]) {
  return (
    count(songs.length, "song") +
    " · " +
    playCount(songs.reduce((sum, song) => sum + song.count, 0))
  );
}

function edition(a: Destination) {
  return (
    (a.library ? "In library" : "From history") + " · " + playCount(a.count)
  );
}

type Page = { page: number; pages: number; total: number };

function Search<T>({
  overview: { version, revision },
  request,
  stale,
  action,
  initial = "",
  children,
}: Reader & {
  action: "albumMatches" | "destinations";
  initial?: string;
  children: (data: Page & T, search: string) => ReactNode;
}) {
  const queue = action === "albumMatches";
  const [term, setTerm] = useState(initial);
  const [query, setQuery] = useState({ search: initial, page: 1 });
  const [data, setData] = useState<(Page & T) | null>();
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    request<Page & T>(
      { action, version, revision, ...query },
      AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)]),
    )
      .then((result) => {
        if (!ctrl.signal.aborted) setData(result);
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        if (error?.status === 409) stale();
        else setData(null);
      });
    return () => ctrl.abort();
  }, [action, version, revision, query, request, stale]);

  function load(search: string, page: number) {
    setTerm(search);
    setData(undefined);
    setQuery({ search, page });
    form.current?.focus();
  }

  return (
    <>
      <form
        className="wa-match-form"
        ref={form}
        tabIndex={-1}
        onSubmit={(event) => {
          event.preventDefault();
          load(term.trim(), 1);
        }}
      >
        <label className="wa-label">
          {queue ? "Search unconfirmed albums" : "Album, artist or song"}
          <input
            type="search"
            maxLength={256}
            placeholder="Album, artist or song"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
          />
        </label>
        <button className="wa-btn">{queue ? "Find albums" : "Search"}</button>
      </form>
      {data === undefined ? (
        <p role="status">Looking for albums…</p>
      ) : data === null ? (
        <p role="alert">
          Couldn’t load albums. Check the connection and search again.
        </p>
      ) : (
        <>
          {queue && (
            <div className="wa-row">
              <b role="status">{count(data.total, "unconfirmed album")}</b>
              {query.search && (
                <button className="wa-link" onClick={() => load("", 1)}>
                  Clear search
                </button>
              )}
            </div>
          )}
          {children(data, query.search)}
          <Pages
            page={data.page}
            pages={data.pages}
            go={(page) => load(query.search, page)}
          />
        </>
      )}
    </>
  );
}

function AlbumLabel({ album }: { album: Destination }) {
  return (
    <>
      <Cover item={album} />
      <span className="wa-item">
        <b>{title(album)}</b>
        <span>{album.artist}</span>
        <small>{edition(album)}</small>
      </span>
    </>
  );
}

function AlbumRow({
  reader,
  group,
  choice,
  stage,
}: {
  reader: Reader;
  group: Group;
  choice?: Choice;
  stage: (value?: Choice) => void;
}) {
  const { album, artist, songs, candidates } = group;
  const [target, setTarget] = useState<Destination | undefined>(
    choice?.target ?? candidates[0],
  );
  const [selected, setSelected] = useState(choice?.songs ?? songs);
  const [searching, setSearching] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const options =
    target && !candidates.some((a) => a.id === target.id)
      ? [target, ...candidates]
      : candidates;
  const ids = new Set(selected.map((s) => s.id));

  function changeTarget(next: Destination) {
    if (next.id !== target?.id) stage();
    setTarget(next);
    if (searching) {
      setSearching(false);
      requestAnimationFrame(() => button.current?.focus());
    }
  }

  function chooseSongs(subset: Song[]) {
    setSelected(subset);
    if (choice) stage(subset.length ? { ...choice, songs: subset } : undefined);
  }

  return (
    <div
      className="wa-suggestion"
      role="group"
      aria-label={album + " by " + artist}
    >
      <div>
        <div className="wa-album-caption">
          <Cover item={group} />
          <span className="wa-item">
            <b>{album}</b>
            <span>{artist}</span>
            <small>{totals(songs)}</small>
          </span>
        </div>
        <details>
          <summary>
            Choose songs · {selected.length} of {songs.length}
          </summary>
          <div className="wa-play-list">
            <label className="wa-choice">
              <input
                type="checkbox"
                checked={selected.length === songs.length}
                ref={(el) => {
                  if (el)
                    el.indeterminate =
                      !!selected.length && selected.length < songs.length;
                }}
                onChange={(event) =>
                  chooseSongs(event.target.checked ? songs : [])
                }
              />
              All songs
            </label>
            {songs.map((song) => (
              <label key={song.id} className="wa-choice">
                <input
                  type="checkbox"
                  checked={ids.has(song.id)}
                  onChange={(event) =>
                    chooseSongs(
                      songs.filter((s) =>
                        s.id === song.id ? event.target.checked : ids.has(s.id),
                      ),
                    )
                  }
                />
                <span className="wa-item">
                  <b>{song.track}</b>
                  <small>
                    {song.artist} · {playCount(song.count)}
                  </small>
                </span>
              </label>
            ))}
          </div>
        </details>
      </div>
      <div className="wa-item">
        {target ? (
          <>
            {options.length > 1 ? (
              <label className="wa-label">
                Choose an album
                <select
                  value={target.id}
                  onChange={(event) =>
                    changeTarget(options[event.target.selectedIndex])
                  }
                >
                  {options.map((a) => (
                    <option key={a.id} value={a.id}>
                      {title(a)} · {a.artist} · {edition(a)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <b>{target.reason ? "Suggested album" : "Selected album"}</b>
            )}
            <div className="wa-album-caption">
              <AlbumLabel album={target} />
            </div>
            {target.reason && <small>{target.reason}</small>}
          </>
        ) : (
          <span>No close match. Try searching by album or artist.</span>
        )}
      </div>
      <div className="wa-inline">
        <button
          className="wa-btn"
          ref={button}
          aria-pressed={!!choice}
          disabled={!target || !selected.length}
          onClick={() =>
            stage(
              choice || !target
                ? undefined
                : { album, artist, songs: selected, target },
            )
          }
        >
          {choice ? "Remove choice" : "Use album"}
        </button>
        <button
          className="wa-btn"
          aria-expanded={searching}
          onClick={() => setSearching(!searching)}
        >
          {searching ? "Close search" : "Search albums"}
        </button>
      </div>
      {searching && (
        <div className="wa-album-search">
          <Search<{ albums: (Destination & { tracks: unknown[] })[] }>
            {...reader}
            action="destinations"
            initial={album.trim().slice(0, 256)}
          >
            {({ albums }) => {
              const available = albums.filter((a) => a.id !== group.source);
              return available.length ? (
                <div className="wa-destinations">
                  {available.map(({ tracks: _, ...a }) => (
                    <button
                      key={a.id}
                      className="wa-choice"
                      onClick={() => changeTarget(a)}
                    >
                      <AlbumLabel album={a} />
                    </button>
                  ))}
                </div>
              ) : (
                <p role="status">
                  No other albums found here. Try a different title or artist.
                </p>
              );
            }}
          </Search>
        </div>
      )}
    </div>
  );
}

export default function MatchAlbums({
  preview,
  openSongs,
  ...reader
}: Reader & {
  preview: (change: AlbumAssignments, detail: ReactNode) => void;
  openSongs: () => void;
}) {
  const [choices, setChoices] = useState(new Map<string, Choice>());
  const selected = Array.from(choices.values());
  const songs = selected.flatMap((c) => c.songs);

  function review() {
    preview(
      {
        kind: "assignments",
        decisions: selected.flatMap((c) =>
          c.songs.map((song) => ({ source: song.id, target: c.target.id })),
        ),
      },
      <>
        <ul className="wa-list">
          {Array.from(choices, ([key, c]) => (
            <li key={key}>
              <b>
                {c.album} · {c.artist} → {title(c.target)} · {c.target.artist}
              </b>
              <span>{totals(c.songs)}</span>
              <span>
                {c.songs
                  .map((song) =>
                    song.artist === c.artist
                      ? song.track
                      : song.track + " (" + song.artist + ")",
                  )
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
        <p>
          This applies to every listener and future plays of the same songs on
          the original editions. Wrapped will check each album for matching
          tracks. Review them in Match songs.
        </p>
      </>,
    );
  }

  return (
    <section className="wa-sheet wa-album-matches">
      <h2>Match albums</h2>
      <p>
        Select <b>Use album</b> for all listed songs or <b>Choose songs</b> for
        a few. Save your choices, then review the tracks in <b>Match songs</b>.
      </p>
      <Search<{ groups: Group[] }> {...reader} action="albumMatches">
        {({ groups }, search) =>
          groups.length ? (
            <>
              {search && (
                <p>
                  Each result includes all the unconfirmed songs on that album,
                  even if you searched for one song.
                </p>
              )}
              {groups.map((group) => (
                <AlbumRow
                  key={group.source}
                  group={group}
                  reader={reader}
                  choice={choices.get(group.source)}
                  stage={(choice) => {
                    const next = new Map(choices);
                    if (choice) next.set(group.source, choice);
                    else next.delete(group.source);
                    setChoices(next);
                  }}
                />
              ))}
            </>
          ) : search ? (
            <p role="status">No albums match this search.</p>
          ) : (
            <>
              <p role="status">No unconfirmed albums to review.</p>
              <button className="wa-btn" onClick={openSongs}>
                Go to Match songs
              </button>
            </>
          )
        }
      </Search>
      {choices.size > 0 && (
        <div className="wa-row wa-batch">
          <b role="status">
            {count(choices.size, "album")} · {totals(songs)}
          </b>
          {songs.length > 500 && (
            <span role="alert">Select up to 500 songs at a time.</span>
          )}
          <div className="wa-inline">
            <button className="wa-link" onClick={() => setChoices(new Map())}>
              Clear choices
            </button>
            <button
              className="wa-primary"
              disabled={songs.length > 500}
              onClick={review}
            >
              Preview albums
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
