import { useRef, useState, type ReactNode } from "react";
import { Cover, title } from "./AdminControls";
import {
  AlbumLabel,
  Search,
  type Destination,
  type Reader,
} from "./MatchAlbums";
import { count, playCount } from "./format";

export type SongAlbums = {
  kind: "songAlbums";
  decisions: { source: string; target: string }[];
};

type Candidate = Destination & {
  strong?: boolean;
  disc?: number;
  number?: number;
};
type Song = Pick<Destination, "id" | "album" | "artist" | "image" | "count"> & {
  track: string;
  reasons: string[];
  candidates: Candidate[];
};
type Choice = { song: Song; target: Candidate; staged: boolean };

const limit = 100;
const flags: Record<string, string> = {
  archive: "No confirmed album",
  metadata: "Missing artist or album",
  mismatch: "Tracklist mismatch",
};

function strongMatch(song: Song) {
  const strong = song.candidates.filter((a) => a.strong);
  return strong.length === 1 ? strong[0] : undefined;
}

function SongRow({
  song,
  reader,
  choice,
  full,
  change,
}: {
  song: Song;
  reader: Reader;
  choice?: Choice;
  full: boolean;
  change: (choice: Choice) => void;
}) {
  const [searching, setSearching] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { candidates } = song;
  const strong = strongMatch(song);
  const target =
    choice?.target ??
    strong ??
    (candidates.length === 1 ? candidates[0] : undefined);
  const options =
    target && !candidates.some((a) => a.id === target.id)
      ? [target, ...candidates]
      : candidates;

  function choose(album: Candidate) {
    if (album.id !== target?.id)
      change({
        song,
        target: candidates.find((a) => a.id === album.id) ?? album,
        staged: false,
      });
    if (searching) {
      setSearching(false);
      requestAnimationFrame(() => button.current?.focus());
    }
  }

  return (
    <div
      className="wa-suggestion"
      role="group"
      aria-label={song.track + " by " + song.artist}
    >
      <div className="wa-album-caption">
        <Cover item={song} />
        <span className="wa-item">
          <b>{song.track}</b>
          <span>
            {song.artist} · {song.album}
          </span>
          <small>{playCount(song.count)}</small>
          <small className="wa-reason">
            {song.reasons
              .map((r) => flags[r])
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
      </div>
      <div className="wa-item">
        {options.length > 1 && (
          <label className="wa-label">
            Choose an album
            <select
              value={target?.id ?? ""}
              onChange={(event) => {
                const album = options.find((a) => a.id === event.target.value);
                if (album) choose(album);
              }}
            >
              {!target && <option value="">Select an edition…</option>}
              {options.map((a) => (
                <option key={a.id} value={a.id}>
                  {title(a)} · {a.library ? "In library" : "From history"}
                  {a.artist !== song.artist && " · " + a.artist}
                  {options.some(
                    (other) =>
                      other.id !== a.id &&
                      other.artist === a.artist &&
                      title(other) === title(a) &&
                      other.library === a.library,
                  ) && " · " + playCount(a.count)}
                </option>
              ))}
            </select>
          </label>
        )}
        {target ? (
          <>
            <div className="wa-album-caption">
              <AlbumLabel album={target} />
            </div>
            <small>
              {target.id === strong?.id && <b>Strong match · </b>}
              {target.reason || "Your choice"}
              {target.disc && target.number && (
                <span className="wa-position">
                  {" "}
                  · Disc {target.disc}, track {target.number}
                </span>
              )}
            </small>
          </>
        ) : options.length ? (
          <span>Several albums could fit. Choose the edition you heard.</span>
        ) : (
          <span>No close match. Try searching by album or artist.</span>
        )}
      </div>
      <div className="wa-inline">
        <button
          className="wa-btn"
          ref={button}
          disabled={!target || (full && !choice?.staged)}
          aria-pressed={!!choice?.staged}
          onClick={() =>
            target && change({ song, target, staged: !choice?.staged })
          }
        >
          {choice?.staged ? "Remove choice" : "Use album"}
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
            initial={(!song.album || /^unknown( album)?$/i.test(song.album)
              ? song.track
              : song.album
            )
              .trim()
              .slice(0, 256)}
          >
            {({ albums }) =>
              albums.length ? (
                <div className="wa-destinations">
                  {albums.map(({ tracks: _, ...a }) => (
                    <button
                      key={a.id}
                      className="wa-choice"
                      onClick={() => choose(a)}
                    >
                      <AlbumLabel album={a} />
                    </button>
                  ))}
                </div>
              ) : (
                <p role="status">
                  No albums found. Try a different title or artist.
                </p>
              )
            }
          </Search>
        </div>
      )}
    </div>
  );
}

export default function AlbumFinder({
  preview,
  openSongs,
  ...reader
}: Reader & {
  preview: (change: SongAlbums, detail: ReactNode) => void;
  openSongs: () => void;
}) {
  // Retain overrides and explicit removals across searches. A bulk selection
  // must never replace a listener's choice with the first suggestion.
  const [choices, setChoices] = useState(new Map<string, Choice>());
  const selected = [...choices.values()].filter((c) => c.staged);
  const remaining = limit - selected.length;

  function review() {
    preview(
      {
        kind: "songAlbums",
        decisions: selected.map(({ song, target }) => ({
          source: song.id,
          target: target.id,
        })),
      },
      <>
        <ul className="wa-list">
          {selected.map(({ song, target }) => (
            <li key={song.id}>
              <b>
                {song.track} · {song.artist}
              </b>
              <span>
                {song.album} · {playCount(song.count)}
              </span>
              <strong>
                Link to {title(target)} · {target.artist}
              </strong>
              <span>{target.library ? "In library" : "From history"}</span>
            </li>
          ))}
        </ul>
        <p>
          These links apply to all listeners and future plays of the selected
          songs. Album groups stay as they are. Review the tracks in{" "}
          <b>Match songs</b> after saving.
        </p>
      </>,
    );
  }

  return (
    <section className="wa-sheet wa-album-matches">
      <h2>Album finder</h2>
      <p>
        Wrapped uses the saved song title, artist and album to suggest an
        edition for each flagged song. Choose <b>Use album</b> or search for a
        different one. Preview your choices before saving, then review the
        tracks in <b>Match songs</b>.
      </p>
      <Search<{ songs: Song[] }> {...reader} action="songAlbums">
        {({ songs }, search) => {
          if (!songs.length)
            return search ? (
              <p role="status">No flagged songs match this search.</p>
            ) : (
              <>
                <p role="status">No songs need an album review.</p>
                <button className="wa-btn" onClick={openSongs}>
                  Go to Match songs
                </button>
              </>
            );
          const ready = songs.flatMap((song) => {
            const target = strongMatch(song);
            return target && !choices.has(song.id)
              ? [{ song, target, staged: true }]
              : [];
          });
          return (
            <>
              <div className="wa-row">
                <span>
                  Strong matches have a verified track position and matching
                  artist. Your own choices take priority.
                </span>
                <button
                  className="wa-btn"
                  disabled={!ready.length || ready.length > remaining}
                  onClick={() => {
                    const next = new Map(choices);
                    for (const choice of ready)
                      next.set(choice.song.id, choice);
                    setChoices(next);
                  }}
                >
                  Use strong matches on page
                </button>
              </div>
              {(!remaining || ready.length > remaining) && (
                <p role="status">
                  Choose up to {limit} songs at a time. Preview your choices
                  before starting another batch.
                </p>
              )}
              {songs.map((song) => (
                <SongRow
                  key={song.id}
                  reader={reader}
                  song={song}
                  choice={choices.get(song.id)}
                  full={!remaining}
                  change={(choice) =>
                    setChoices(new Map(choices).set(song.id, choice))
                  }
                />
              ))}
            </>
          );
        }}
      </Search>
      {!!choices.size && (
        <div className="wa-row wa-batch">
          <b role="status">
            {selected.length ? (
              <>
                {count(selected.length, "song")} selected ·{" "}
                {playCount(selected.reduce((n, c) => n + c.song.count, 0))}
              </>
            ) : (
              "Select “Use album” to add a song."
            )}
          </b>
          <div className="wa-inline">
            <button className="wa-link" onClick={() => setChoices(new Map())}>
              Clear choices
            </button>
            <button
              className="wa-primary"
              disabled={!selected.length}
              onClick={review}
            >
              Preview links
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
