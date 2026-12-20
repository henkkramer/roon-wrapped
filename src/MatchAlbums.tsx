import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Cover,
  Pages,
  title,
  MatchPageSize,
  useMatchPageSize,
} from "./AdminControls";
import { count, playCount } from "./format";
import type { AdminRequest } from "./useScanStatus";
import "./album-matches.css";

type Credits = { album: string; artist: string; image: string | null };
export type Destination = Credits & {
  id: string;
  library: boolean;
  release: number | null;
  count: number;
  reason?: string;
};
type Song = { id: string; track: string; artist: string; count: number };
type Group = Credits & {
  source: string;
  previous?: boolean;
  songs: Song[];
  count: number;
  candidates: Destination[];
};
type Choice = { group: Group; target: Destination };
export type Reader = {
  overview: { version: number; revision: string };
  request: AdminRequest;
  stale: () => void;
};
export type AlbumGroupMatches = {
  kind: "groupMatches";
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

export function Search<T>({
  overview: { version, revision },
  request,
  stale,
  action,
  initial = "",
  children,
}: Reader & {
  action: "albumMatches" | "songAlbums" | "destinations";
  initial?: string;
  children: (data: Page & T, search: string) => ReactNode;
}) {
  const queue = action !== "destinations";
  const finder = action === "songAlbums";
  const [pageSize, setPageSize] = useMatchPageSize();
  const [term, setTerm] = useState(initial);
  const [query, setQuery] = useState({ search: initial, page: 1 });
  const [data, setData] = useState<(Page & T) | null>();
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    request<Page & T>(
      { action, version, revision, ...query, ...(queue && { pageSize }) },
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
  }, [action, version, revision, query, request, stale, queue, pageSize]);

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
          {finder
            ? "Search flagged songs"
            : queue
              ? "Search album matches"
              : "Album, artist or song"}
          <input
            type="search"
            maxLength={256}
            placeholder="Album, artist or song"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
          />
        </label>
        <button className="wa-btn">
          {finder ? "Find songs" : queue ? "Find albums" : "Search"}
        </button>
        {queue && (
          <MatchPageSize
            size={pageSize}
            change={(size) => {
              setPageSize(size);
              setData(undefined);
              setQuery({ ...query, page: 1 });
            }}
          />
        )}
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
              <b role="status">
                {count(data.total, finder ? "song" : "edition")} to review
              </b>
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

export function AlbumLabel({ album }: { album: Destination }) {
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
  const [searching, setSearching] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const options =
    target && !candidates.some((a) => a.id === target.id)
      ? [target, ...candidates]
      : candidates;

  function changeTarget(next: Destination) {
    if (next.id !== target?.id) stage();
    setTarget(next);
    if (searching) {
      setSearching(false);
      requestAnimationFrame(() => button.current?.focus());
    }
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
            {group.previous && (
              <small className="wa-reason">Songs linked earlier</small>
            )}
          </span>
        </div>
        <details>
          <summary>View songs</summary>
          <ul className="wa-list">
            {songs.map((song) => (
              <li key={song.id}>
                <b>{song.track}</b>
                <span>
                  {song.artist} · {playCount(song.count)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </div>
      <div className="wa-item">
        {target ? (
          <>
            {options.length > 1 ? (
              <label className="wa-label">
                Main edition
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
              <b>Main edition</b>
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
          disabled={!target}
          onClick={() =>
            stage(choice || !target ? undefined : { group, target })
          }
        >
          {choice ? "Remove choice" : "Group editions"}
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
  preview: (change: AlbumGroupMatches, detail: ReactNode) => void;
  openSongs: () => void;
}) {
  const [choices, setChoices] = useState(new Map<string, Choice>());
  const selected = Array.from(choices.values());
  const songs = selected.flatMap((c) => c.group.songs);

  function review() {
    preview(
      {
        kind: "groupMatches",
        decisions: selected.map(({ group, target }) => ({
          source: group.source,
          target: target.id,
        })),
      },
      <>
        <ul className="wa-list">
          {selected.map(({ group, target }) => (
            <li key={group.source}>
              <b>
                {group.album} · {group.artist}
              </b>
              <strong>
                Main edition · {title(target)} · {target.artist}
              </strong>
              <span>{totals(group.songs)}</span>
              {group.previous && (
                <b>
                  The group replaces the earlier song links for this edition.
                </b>
              )}
              <span>
                {group.songs
                  .map((song) =>
                    song.artist === group.artist
                      ? song.track
                      : song.track + " (" + song.artist + ")",
                  )
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
        <p>
          Each group includes past and future plays for everyone. Individual
          song corrections stay in place. You can change the main edition or
          split the group in <b>Manage groups</b>.
        </p>
      </>,
    );
  }

  return (
    <section className="wa-sheet wa-album-matches">
      <h2>Match albums</h2>
      <p>
        Choose a main edition for each album. You can edit or split these groups
        in <b>Manage groups</b>. Wrapped matches clear song titles
        automatically. Review close matches in <b>Match songs</b>. To move just
        one song, use <b>Check credits</b>.
      </p>
      <Search<{ groups: Group[] }> {...reader} action="albumMatches">
        {({ groups }, search) =>
          groups.length ? (
            <>
              {search && (
                <p>
                  Grouping applies to the whole edition, even if you searched
                  for one song.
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
              <p role="status">No albums to group.</p>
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
            {count(choices.size, "edition")} · {totals(songs)}
          </b>
          {choices.size > 100 && (
            <span role="alert">Select up to 100 editions at a time.</span>
          )}
          <div className="wa-inline">
            <button className="wa-link" onClick={() => setChoices(new Map())}>
              Clear choices
            </button>
            <button
              className="wa-primary"
              disabled={choices.size > 100}
              onClick={review}
            >
              Preview groups
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
