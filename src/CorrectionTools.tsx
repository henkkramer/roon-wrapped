import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AdminRequest } from "./useScanStatus";
import {
  Cover,
  Pages,
  fold,
  title,
  MatchPageSize,
  useMatchPageSize,
} from "./AdminControls";
import { count, playCount } from "./format";
import { formatDate as date } from "./timezone";

type Member = {
  id: string;
  album: string;
  artist: string;
  count: number;
  tracks: number;
  release?: number | null;
  image?: string | null;
  verified: boolean;
  expected?: number | null;
  archived: boolean;
  inLibrary: boolean;
  example?: string;
};
type Group = {
  target: string;
  album: string;
  artist: string;
  count: number;
  members: Member[];
  matched: number;
  unmatched: number;
};
type Candidate = {
  trackId: string;
  track: string;
  artist: string;
  reason?: string;
  performanceMismatch?: boolean;
  sameTrack?: boolean;
  otherAlbum?: string;
  partial?: boolean;
  added?: boolean;
  disc?: number;
  number?: number;
};
type Suggestion = {
  source: string;
  target: string;
  sourceAlbum: string;
  album: string;
  artist: string;
  track: string;
  count: number;
  assigned?: boolean;
  noMatchReason?: string;
  candidates: Candidate[];
};
const kinds = {
  albums: "Group editions",
  regroup: "Edit group",
  track: "Song credits",
  songAlbums: "Song album links",
  assignments: "Album links",
  matches: "Song matches",
  genre: "Genre",
  artwork: "Artwork",
  profile: "Move plays",
};
type ChangeEntry = {
  id: string;
  label: string;
  at: string;
  toggledAt?: string;
  count: number;
  kind: keyof typeof kinds;
  active: boolean;
  keywords: string;
  blocked?: string;
};

export type Edition = {
  id: string;
  album: string;
  artist: string;
  count: number;
  image?: string | null;
  first: string;
  last: string;
  tracks: number;
  release?: number | null;
};
export type AdminTools = {
  version: number;
  revision: string;
  albums: Edition[];
  groups: Group[];
  suggestions: Suggestion[];
  changes: ChangeEntry[];
  timeZone: string;
};
export type ToolChange =
  | { kind: "toggle"; id: string; active: boolean }
  | { kind: "regroup"; target: string; main: string; members: string[] }
  | {
      kind: "matches";
      decisions: {
        source: string;
        trackId: string | null;
        addToAlbum?: true;
        manual?: true;
        allowPerformanceChange?: true;
      }[];
    };
type Preview = (change: ToolChange, detail: ReactNode) => void;
type Tools = { overview: AdminTools; preview: Preview };
const impactLabels = {
  albums: "Album",
  tracks: "Song",
  genres: "Genre",
  profiles: "Listener",
  artwork: "Cover",
};
export type Impact = Record<keyof typeof impactLabels, number> & {
  autoMatched: number;
  unmatched: number;
  related: string[];
  warnings: string[];
};

export function ImpactSummary({ impact }: { impact: Impact }) {
  const fields = (
    Object.keys(impactLabels) as (keyof typeof impactLabels)[]
  ).filter((key) => impact[key] > 0);
  return (
    <div className="wa-impact">
      {fields.length > 0 && (
        <>
          <b>What changes</b>
          <dl>
            {fields.map((key) => (
              <div key={key}>
                <dt>{impactLabels[key]}</dt>
                <dd>{playCount(impact[key])}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {(impact.autoMatched > 0 || impact.unmatched > 0) && (
        <p>
          After this change, {playCount(impact.autoMatched)} matched
          automatically · {playCount(impact.unmatched)} without a song match.
        </p>
      )}
      {impact.warnings.map((message, index) => (
        <p className="wa-warning" key={index}>
          {message}
        </p>
      ))}
      {impact.related.length > 0 && (
        <details>
          <summary>
            {count(impact.related.length, "related edit")} will stay saved
          </summary>
          {impact.related.map((label, index) => (
            <p key={index}>{label}</p>
          ))}
        </details>
      )}
    </div>
  );
}

function includesWords(term: string, parts: string[]) {
  const text = fold(parts.join(" "));
  return fold(term)
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function ManageGroups({
  overview,
  initialGroup,
  preview,
  openMatches,
}: Tools & { initialGroup: string; openMatches: (target: string) => void }) {
  const [query, search] = useState("");
  const [chosen, select] = useState(initialGroup);
  const groups = overview.groups.filter((g) =>
    includesWords(query, [
      g.artist,
      g.album,
      ...g.members.flatMap((m) => [m.album, m.artist]),
    ]),
  );
  const group = groups.find((g) => g.target === chosen) ?? groups[0];
  return (
    <div className="wa-columns wa-groups">
      <section className="wa-sheet">
        <h2>Manage groups</h2>
        <p>
          Switch the main edition or separate copies without undoing other
          edits.
        </p>
        <label className="wa-label">
          Find an album group
          <input
            type="search"
            placeholder="Album or artist"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div className="wa-row">
          <b role="status">{count(groups.length, "group")}</b>
          {query && (
            <button className="wa-link" onClick={() => search("")}>
              Clear search
            </button>
          )}
        </div>
        {groups.length === 0 && (
          <p>
            {query
              ? "No groups found. Try another album or artist."
              : "Choose Group editions to combine copies of a record."}
          </p>
        )}
        <div className="wa-play-list">
          {groups.map((g) => (
            <button
              type="button"
              className="wa-group-pick"
              key={g.target}
              onClick={() => select(g.target)}
              aria-pressed={g === group}
            >
              <Cover item={g.members.find((m) => m.id === g.target) ?? g} />
              <span className="wa-item">
                <b>{g.album}</b>
                <span>{g.artist}</span>
                <small>
                  {count(g.members.length, "edition")} · {playCount(g.count)}
                </small>
              </span>
            </button>
          ))}
        </div>
      </section>
      {group && (
        <GroupEditor
          key={group.target}
          group={group}
          suggestions={
            overview.suggestions.filter((s) => s.target === group.target).length
          }
          preview={preview}
          openMatches={openMatches}
        />
      )}
    </div>
  );
}

function GroupEditor({
  group,
  suggestions,
  preview,
  openMatches,
}: {
  group: Group;
  suggestions: number;
  preview: Preview;
  openMatches: (target: string) => void;
}) {
  const [main, choose] = useState(group.target);
  const [removed, remove] = useState<string[]>([]);
  const retained = group.members.filter((m) => !removed.includes(m.id));
  const selected = retained.find((m) => m.id === main);
  const dirty = removed.length > 0 || main !== group.target;
  const separate = (id: string) =>
    remove(
      removed.includes(id) ? removed.filter((k) => k !== id) : [...removed, id],
    );
  function review(dissolve: boolean) {
    if (!selected) return;
    preview(
      {
        kind: "regroup",
        target: group.target,
        main: dissolve ? group.target : main,
        members: dissolve ? [] : retained.map((m) => m.id),
      },
      <>
        <p>
          {dissolve
            ? "Wrapped will show all editions separately. Your saved plays stay in place."
            : "Wrapped will use the selected main edition’s title and cover. Your saved plays stay in place."}
        </p>
        <ul className="wa-list">
          {group.members.map((m) => (
            <li key={m.id} className="wa-group-entry">
              <Cover item={m} />
              <span className="wa-item">
                <b>
                  {title(m)} · {playCount(m.count)}
                </b>
                <span>{m.example}</span>
                <small>
                  {dissolve || removed.includes(m.id)
                    ? "Show separately"
                    : m.id === main
                      ? "Main edition"
                      : "Keep in group"}
                </small>
              </span>
            </li>
          ))}
        </ul>
      </>,
    );
  }
  return (
    <section className="wa-sheet wa-group-editor">
      <div className="eyebrow">
        <span className="line" />
        {group.artist}
      </div>
      <h2>{group.album}</h2>
      <p>
        {playCount(group.count)} across {count(group.members.length, "edition")}
        . Other editions · {playCount(group.matched)} linked ·{" "}
        {playCount(group.unmatched)} without a song match.
      </p>
      {suggestions > 0 && (
        <button className="wa-link" onClick={() => openMatches(group.target)}>
          Review {count(suggestions, "suggestion")} →
        </button>
      )}
      <fieldset>
        <legend>Main edition</legend>
        <p>
          Choose the title and cover to show. A verified tracklist helps Wrapped
          match songs and recognise complete albums.
        </p>
        {group.members.map((m) => {
          const outside = removed.includes(m.id);
          return (
            <div className="wa-group-entry" key={m.id}>
              <label>
                <input
                  type="radio"
                  name="group-main"
                  disabled={outside}
                  checked={main === m.id}
                  onChange={() => choose(m.id)}
                />
                <Cover item={m} />
                <span className="wa-item">
                  <b>
                    {title(m)}
                    {m.id === group.target && " · Current main"}
                  </b>
                  <span>
                    {m.artist} · {playCount(m.count)} ·{" "}
                    {count(m.tracks, "track")} played
                  </span>
                  <small>
                    {m.verified
                      ? "Verified" +
                        (m.expected ? " · " + count(m.expected, "track") : "")
                      : "Unverified tracklist"}
                    {m.inLibrary
                      ? " · In library"
                      : m.archived
                        ? " · Archived plays"
                        : ""}
                  </small>
                  {m.example && <small>Includes “{m.example}”</small>}
                  {outside && <strong>Will show separately</strong>}
                </span>
              </label>
              {m.id !== main && group.members.length > 2 && (
                <button
                  className="wa-btn"
                  onClick={() => separate(m.id)}
                  disabled={!outside && retained.length <= 2}
                  aria-label={
                    (outside ? "Keep " : "Separate ") +
                    title(m) +
                    " · " +
                    playCount(m.count)
                  }
                >
                  {outside ? "Keep" : "Separate"}
                </button>
              )}
            </div>
          );
        })}
      </fieldset>
      <div className="wa-row">
        <button className="wa-link" onClick={() => review(true)}>
          Dissolve group
        </button>
        <button
          className="wa-primary"
          disabled={!selected || !dirty}
          onClick={() => review(false)}
        >
          Preview update
        </button>
      </div>
    </section>
  );
}

const position = (c: Candidate) =>
  c.number
    ? " · " + (c.disc ? "Disc " + c.disc + ", " : "") + "track " + c.number
    : "";
const candidateLabel = (c: Candidate) =>
  c.track +
  " · " +
  c.artist +
  position(c) +
  (c.added
    ? " · Added in Wrapped"
    : c.otherAlbum
      ? " · From " + c.otherAlbum
      : c.partial
        ? " · Partial list"
        : "");
const maxBatch = 500;
// Local select value only. The server derives every credit from the pending song.
const addToAlbum = ":add-to-album";

type TrackReader = {
  request: AdminRequest;
  stale: () => void;
  overview: AdminTools;
};
function ManualTrack({
  request,
  stale,
  overview: { version, revision },
  song,
  selected,
  choose,
}: TrackReader & {
  song: Suggestion;
  selected?: Candidate;
  choose: (track: Candidate | null) => void;
}) {
  const { source } = song;
  const [tracks, setTracks] = useState<Candidate[] | null>();
  useEffect(() => {
    const controller = new AbortController();
    request<{ tracks: Candidate[] }>(
      { action: "matchTracks", source, version, revision },
      AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
    )
      .then((result) => {
        if (!controller.signal.aborted) setTracks(result.tracks);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error?.status === 409) stale();
        else setTracks(null);
      });
    return () => controller.abort();
  }, [source, version, revision, request, stale]);
  if (tracks === undefined)
    return <span role="status">Loading album tracks…</span>;
  if (!tracks)
    return (
      <span role="alert">
        Couldn’t load the tracks. Close the picker and try again.
      </span>
    );
  return (
    <>
      <label className="wa-label">
        Album track
        <select
          aria-label="Album track"
          value={selected?.trackId ?? ""}
          onChange={(event) =>
            choose(
              event.target.value === addToAlbum
                ? {
                    trackId: addToAlbum,
                    track: song.track,
                    artist: song.artist,
                  }
                : (tracks.find((t) => t.trackId === event.target.value) ??
                    null),
            )
          }
        >
          <option value="">Select a track…</option>
          <option value={addToAlbum}>Add to Album</option>
          {tracks.map((t) => (
            <option key={t.trackId} value={t.trackId}>
              {candidateLabel(t)}
            </option>
          ))}
        </select>
      </label>
      {selected && <b>{candidateLabel(selected)}</b>}
      <small role="status">
        {selected?.trackId === addToAlbum ? (
          <>
            Add “{song.track}” to {song.album} in Wrapped. Your plays stay the
            same. No disc or track number is assigned.
          </>
        ) : !selected ? (
          tracks.length ? (
            "Missing a song? Choose Add to Album to include it in Wrapped."
          ) : (
            "No tracks found. Choose Add to Album to include this song in Wrapped."
          )
        ) : selected.performanceMismatch ? (
          "Live and studio labels differ. Choose Override match only if you know this is the same recording."
        ) : (
          "Choose Override match to use this recording for this song only."
        )}
      </small>
    </>
  );
}

export function MatchSongs({
  overview,
  preview,
  request,
  stale,
  group,
  setGroup,
}: Tools & TrackReader & { group: string; setGroup: (id: string) => void }) {
  const [query, search] = useState("");
  const [matchPageSize, setMatchPageSize] = useMatchPageSize();
  const filters = useRef<HTMLDivElement>(null);
  const [page, go] = useState(1);
  const [choices, setChoices] = useState(new Map<string, string>());
  const [manual, setManual] = useState(new Map<string, Candidate | null>());
  const [decisions, setDecisions] = useState(new Map<string, string | null>());
  const albumIds = new Set(overview.suggestions.map((s) => s.target));
  if (group) albumIds.add(group);
  const albums = overview.albums.filter((a) => albumIds.has(a.id));
  const matches = overview.suggestions.filter(
    (s) =>
      (!group || s.target === group) &&
      includesWords(query, [
        s.track,
        s.album,
        s.artist,
        s.sourceAlbum,
        ...s.candidates.flatMap((c) => [c.track, c.artist]),
      ]),
  );
  const shown = matches.slice((page - 1) * matchPageSize, page * matchPageSize);
  function override(source: string, track?: Candidate | null) {
    const next = new Map(manual);
    if (track === undefined) next.delete(source);
    else next.set(source, track);
    setManual(next);
    const saved = new Map(decisions);
    saved.delete(source);
    setDecisions(saved);
  }
  const choice = (s: Suggestion) =>
    manual.has(s.source)
      ? (manual.get(s.source) ?? undefined)
      : s.candidates.length === 1
        ? s.candidates[0]
        : s.candidates.find((c) => c.trackId === choices.get(s.source));
  const onlyConfirmations =
    shown.length > 0 && shown.every((s) => choice(s)?.sameTrack);
  const selected = overview.suggestions.filter((s) => decisions.has(s.source));
  const ties = shown.filter(
    (s) => !manual.has(s.source) && s.candidates.length > 1 && !choice(s),
  );
  const addPage = (approve: boolean) => {
    const next = new Map(decisions);
    for (const s of shown) {
      if (next.has(s.source) || manual.has(s.source)) continue;
      const c = choice(s);
      if (approve && c) next.set(s.source, c.trackId);
      if (!approve && !c?.sameTrack) next.set(s.source, null);
    }
    setDecisions(next);
  };
  function decide(source: string, trackId: string | null) {
    const next = new Map(decisions);
    if (next.get(source) === trackId) next.delete(source);
    else next.set(source, trackId);
    setDecisions(next);
  }
  function review() {
    preview(
      {
        kind: "matches",
        decisions: Array.from(decisions, ([source, trackId]) =>
          trackId === addToAlbum
            ? { source, trackId: null, addToAlbum: true as const }
            : {
                source,
                trackId,
                ...(trackId &&
                  manual.has(source) && {
                    manual: true as const,
                    ...(manual.get(source)?.performanceMismatch && {
                      allowPerformanceChange: true as const,
                    }),
                  }),
              },
        ),
      },
      <ul className="wa-list">
        {selected.map((s) => {
          const link = decisions.get(s.source) === null ? undefined : choice(s);
          return (
            <li key={s.source}>
              <b>
                {s.track} · {s.artist}
              </b>
              <span>
                {s.sourceAlbum} · {playCount(s.count)}
              </span>
              <span>
                {link?.trackId === addToAlbum
                  ? "Add to " +
                    s.album +
                    " in Wrapped without a track number. Play counts stay the same."
                  : link?.sameTrack
                    ? "Confirm “" +
                      candidateLabel(link) +
                      "” on " +
                      s.album +
                      ". Play counts stay the same."
                    : link
                      ? (manual.has(s.source)
                          ? "Manually match with “"
                          : "Match with “") +
                        candidateLabel(link) +
                        "” on " +
                        s.album
                      : "Keep separate"}
              </span>
              {link?.performanceMismatch && (
                <strong>
                  Override the live and studio labels for this recording.
                </strong>
              )}
            </li>
          );
        })}
      </ul>,
    );
  }
  const picked = selected.length;
  const approved = selected.filter(
    (s) => decisions.get(s.source) !== null,
  ).length;
  const confirmations = selected.filter(
    (s) => decisions.get(s.source) !== null && choice(s)?.sameTrack,
  ).length;
  const additions = selected.filter(
    (s) => decisions.get(s.source) === addToAlbum,
  ).length;
  const matchesPicked = approved - confirmations - additions;
  return (
    <section className="wa-sheet">
      <h2>Match songs</h2>
      <p>
        {onlyConfirmations
          ? "These songs already match their album tracklists. Confirm them to finish the review. Your play counts and song titles stay the same."
          : "Review the tracks on your linked albums and grouped editions. Wrapped matches live and studio recordings separately. Use Choose track to override a suggestion or pick a track when none was found."}
      </p>
      <div className="wa-match-filters" ref={filters} tabIndex={-1}>
        <label className="wa-label">
          Search suggestions
          <input
            type="search"
            placeholder="Song, artist or album"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              go(1);
            }}
          />
        </label>
        <label className="wa-label">
          Album
          <select
            value={group}
            onChange={(e) => {
              setGroup(e.target.value);
              go(1);
            }}
          >
            <option value="">All albums</option>
            {albums.map((a) => (
              <option key={a.id} value={a.id}>
                {title(a)} · {a.artist}
              </option>
            ))}
          </select>
        </label>
        <MatchPageSize
          size={matchPageSize}
          change={(size) => {
            setMatchPageSize(size);
            go(1);
          }}
        />
      </div>
      {matches.length === 0 ? (
        <p role="status">
          {query || group
            ? "No suggestions match these filters."
            : "No close matches to review. You can still link a song manually under Check credits."}
        </p>
      ) : (
        <>
          <div className="wa-row">
            <b role="status">{count(matches.length, "song")} to review</b>
            <div className="wa-inline">
              <button
                className="wa-btn"
                disabled={
                  !shown.some(
                    (s) =>
                      !manual.has(s.source) &&
                      !decisions.has(s.source) &&
                      choice(s),
                  )
                }
                onClick={() => addPage(true)}
              >
                {onlyConfirmations
                  ? "Confirm remaining on page"
                  : "Match remaining on page"}
              </button>
              {!onlyConfirmations && (
                <button
                  className="wa-btn"
                  disabled={shown.every(
                    (s) =>
                      manual.has(s.source) ||
                      decisions.has(s.source) ||
                      choice(s)?.sameTrack,
                  )}
                  onClick={() => addPage(false)}
                >
                  Keep remaining separate
                </button>
              )}
            </div>
          </div>
          {shown.some((s) => !s.candidates.length) && (
            <p>
              Match remaining on page skips songs without a suggestion and any
              track you’re choosing manually.
            </p>
          )}
          {ties.length > 0 && (
            <p>
              Some songs have more than one possible match. Pick a track for
              each one before matching the page.
            </p>
          )}
          {shown.map((s) => {
            const candidate = choice(s);
            const isMatch =
              !!candidate && decisions.get(s.source) === candidate.trackId;
            const keep = decisions.get(s.source) === null;
            return (
              <div
                key={s.source}
                className="wa-suggestion"
                role="group"
                aria-label={s.track + " by " + s.artist}
              >
                <span className="wa-item">
                  <b>{s.track}</b>
                  <span>
                    {s.artist} · {s.sourceAlbum}
                  </span>
                  <small>{playCount(s.count)}</small>
                </span>
                <div className="wa-item">
                  {manual.has(s.source) ? (
                    <ManualTrack
                      request={request}
                      stale={stale}
                      overview={overview}
                      song={s}
                      selected={candidate}
                      choose={(track) => override(s.source, track)}
                    />
                  ) : !s.candidates.length ? (
                    <b>No suggested track</b>
                  ) : s.candidates.length === 1 ? (
                    <b>{candidateLabel(s.candidates[0])}</b>
                  ) : (
                    <label className="wa-label">
                      Choose a match
                      <select
                        value={choices.get(s.source) ?? ""}
                        onChange={(e) => {
                          setChoices(
                            new Map(choices).set(s.source, e.target.value),
                          );
                          const next = new Map(decisions);
                          next.delete(s.source);
                          setDecisions(next);
                        }}
                      >
                        <option value="">Select a track…</option>
                        {s.candidates.map((c) => (
                          <option key={c.trackId} value={c.trackId}>
                            {candidateLabel(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <span>
                    {s.assigned ? "Linked album" : "Main edition"} · {s.album}
                  </span>
                  {!manual.has(s.source) && (
                    <small>
                      {s.noMatchReason ??
                        candidate?.reason ??
                        "Several tracks have similar titles."}
                    </small>
                  )}
                  <button
                    className="wa-link"
                    aria-expanded={manual.has(s.source)}
                    onClick={() =>
                      override(
                        s.source,
                        manual.has(s.source) ? undefined : null,
                      )
                    }
                  >
                    {manual.has(s.source) ? "Cancel override" : "Choose track"}
                  </button>
                </div>
                <div className="wa-inline">
                  <button
                    className="wa-btn"
                    aria-pressed={isMatch}
                    disabled={!candidate}
                    onClick={() =>
                      candidate && decide(s.source, candidate.trackId)
                    }
                  >
                    {candidate?.trackId === addToAlbum
                      ? "Add to Album"
                      : manual.has(s.source)
                        ? "Override match"
                        : candidate?.sameTrack
                          ? "Confirm"
                          : "Match"}
                  </button>
                  {!candidate?.sameTrack && (
                    <button
                      className="wa-btn"
                      aria-pressed={keep}
                      onClick={() => decide(s.source, null)}
                    >
                      Keep separate
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          <Pages
            page={page}
            pages={Math.ceil(matches.length / matchPageSize)}
            go={(page) => {
              go(page);
              filters.current?.focus();
            }}
          />
        </>
      )}
      {picked > 0 && (
        <div className="wa-row wa-batch">
          <b role="status">
            {[
              confirmations && count(confirmations, "confirmation"),
              additions && count(additions, "addition"),
              matchesPicked && count(matchesPicked, "match", "matches"),
              picked > approved && picked - approved + " kept separate",
            ]
              .filter(Boolean)
              .join(" · ")}
          </b>
          {picked > maxBatch && (
            <span role="alert">Choose up to {maxBatch} songs at a time.</span>
          )}
          <div className="wa-inline">
            <button className="wa-link" onClick={() => setDecisions(new Map())}>
              Clear decisions
            </button>
            <button
              className="wa-primary"
              disabled={picked > maxBatch}
              onClick={review}
            >
              Preview decisions
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export const initialHistory = {
  search: "",
  from: "",
  through: "",
  kind: "",
  status: "",
  page: 1,
};
type HistoryQuery = typeof initialHistory;
const logPageSize = 15;

export function ChangeLog({
  overview,
  preview,
  query,
  setQuery,
}: Tools & { query: HistoryQuery; setQuery: (q: HistoryQuery) => void }) {
  const { changes, timeZone } = overview;
  const { search, from, through, kind, status } = query;
  const edit = (values: Partial<HistoryQuery>) =>
    setQuery({ ...query, page: 1, ...values });
  const calendar = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const latest = changes.find((c) => c.active);
  const invalid = !!(from && through && from > through);
  const matches = changes.filter((c) => {
    if ((status === "active" && !c.active) || (status === "undone" && c.active))
      return false;
    if (kind && c.kind !== kind) return false;
    if (from || through) {
      const day = calendar.format(new Date(c.at));
      if ((from && from > day) || (through && through < day)) return false;
    }
    return includesWords(search, [c.label, c.keywords, kinds[c.kind]]);
  });
  const pages = Math.max(1, Math.ceil(matches.length / logPageSize));
  const page = Math.min(query.page, pages);
  const active = changes.filter((c) => c.active).length;
  function toggle(item: ChangeEntry) {
    preview(
      { kind: "toggle", id: item.id, active: !item.active },
      <>
        <p>
          {kinds[item.kind]} · {date(item.at, true)}
        </p>
        <p>
          {item.active
            ? "You can redo this change from the log."
            : "Wrapped will restore this change in its original place in the log."}{" "}
          Other edits stay saved.
        </p>
      </>,
    );
  }
  return (
    <section className="wa-sheet">
      <h2>Change log</h2>
      <p>
        Newest first · {timeZone}. Undo or redo a single correction. Preview how
        it affects related edits before you confirm.
      </p>
      <div className="wa-history-filters">
        <label className="wa-label">
          Search changes
          <input
            type="search"
            value={search}
            placeholder="Artist, album, song or listener"
            onChange={(e) => edit({ search: e.target.value })}
          />
        </label>
        <label className="wa-label">
          Change type
          <select value={kind} onChange={(e) => edit({ kind: e.target.value })}>
            <option value="">All types</option>
            {Object.entries(kinds).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="wa-label">
          Status
          <select
            value={status}
            onChange={(e) => edit({ status: e.target.value })}
          >
            <option value="">All changes</option>
            <option value="active">Active</option>
            <option value="undone">Undone</option>
          </select>
        </label>
        <label className="wa-label">
          Edited from
          <input
            type="date"
            value={from}
            onChange={(e) => edit({ from: e.target.value })}
          />
        </label>
        <label className="wa-label">
          Through
          <input
            type="date"
            value={through}
            onChange={(e) => edit({ through: e.target.value })}
          />
        </label>
      </div>
      <div className="wa-row">
        {invalid ? (
          <span role="alert">
            Choose an end date on or after the start date.
          </span>
        ) : (
          <b role="status">
            {count(matches.length, "change")} · {active} active in total
          </b>
        )}
        {(search || kind || status || from || through) && (
          <button className="wa-link" onClick={() => setQuery(initialHistory)}>
            Clear filters
          </button>
        )}
      </div>
      {!active && <p>No active changes.</p>}
      {!invalid && !matches.length && changes.length > 0 && (
        <p>No changes match these filters.</p>
      )}
      <ol className="wa-log">
        {matches
          .slice((page - 1) * logPageSize, page * logPageSize)
          .map((item) => (
            <li key={item.id}>
              <span className="wa-item">
                <small>
                  {kinds[item.kind]} ·{" "}
                  <time dateTime={item.at}>{date(item.at, true)}</time>
                </small>
                <b>{item.label}</b>
                <span>
                  {playCount(item.count)} when saved ·{" "}
                  {item.active
                    ? item.toggledAt
                      ? "Restored"
                      : "Active"
                    : "Undone"}
                  {item.toggledAt && (
                    <time dateTime={item.toggledAt}>
                      {" "}
                      {date(item.toggledAt, true)}
                    </time>
                  )}
                </span>
                {item.blocked && (
                  <small className="wa-reason">{item.blocked}</small>
                )}
              </span>
              <button
                className="wa-btn"
                disabled={!!item.blocked}
                onClick={() => toggle(item)}
              >
                {item.active
                  ? item === latest
                    ? "Undo latest"
                    : "Undo"
                  : "Redo"}
              </button>
            </li>
          ))}
      </ol>
      <Pages page={page} pages={pages} go={(page) => edit({ page })} />
    </section>
  );
}
