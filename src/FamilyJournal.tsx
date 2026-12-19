import React, { useState } from "react";
import type { Filters } from "./model";
import { useBallot, useJournal } from "./journal";
import { formatDate as date } from "./timezone";

type Inspect = (key: string) => void;
type Controls = { inspect: Inspect; setOptions: (updates: Filters) => void };
type Track = {
  trackId: string;
  label: string;
  detail: string;
  album: string;
  count: number;
  evidence?: string;
};
export type ChartData = {
  year: string;
  years: string[];
  profiles: string[];
  songs: Track[];
};
type Attachment = {
  id: string;
  kind: "song" | "album";
  label: string;
  detail: string;
};
export type ScrapData = {
  from: string;
  to: string;
  day: string;
  days: string[];
  attachments: (Attachment & { evidence: string })[];
  around: string | null;
  evidence: string | null;
  total: number;
  tracks: { label: string; detail: string }[];
};

function ChartResults({
  songs,
  results,
  inspect,
}: {
  songs: Map<string, Track>;
  results: {
    trackId: string;
    points: number;
    topVotes: string[];
    rank?: number;
  }[];
  inspect: Inspect;
}) {
  const [shown, setShown] = useState(1);
  // Legacy charts did not store ranks. Retain their published order.
  const groups: [number, typeof results][] = [];
  results.forEach((song, i) => {
    const rank = song.rank ?? i + 1,
      previous = groups.at(-1);
    if (previous?.[0] === rank) previous[1].push(song);
    else groups.push([rank, [song]]);
  });
  const index = Math.max(0, groups.length - shown);
  if (!groups.length) return <p>No songs in this countdown.</p>;
  const [rank, leaders] = groups[index];
  return (
    <>
      <div className="fn-countdown">
        <div aria-live="polite">
          <small className="eyebrow">
            {index
              ? "Counting down"
              : leaders.length > 1
                ? "Joint family favourites"
                : "The family favourite"}
          </small>
          <strong>#{rank}</strong>
          {leaders.map((current) => {
            const track = songs.get(current.trackId);
            return (
              <React.Fragment key={current.trackId}>
                <h2>{track?.label || "Song unavailable"}</h2>
                <p>
                  {track?.detail} · {current.points} points
                </p>
                {!index && (
                  <p>
                    {current.topVotes.length
                      ? "First choice of " + current.topVotes.join(", ")
                      : "This song won without a single first-place vote."}
                  </p>
                )}
              </React.Fragment>
            );
          })}
        </div>
        <div className="fn-controls">
          {index > 0 && (
            <>
              <button
                className="fn-primary"
                onClick={() => setShown(shown + 1)}
              >
                Reveal #{groups[index - 1][0]}
              </button>
              <button
                className="fn-subtle"
                onClick={() => setShown(groups.length)}
              >
                Reveal full chart
              </button>
            </>
          )}
          {shown > 1 && (
            <button className="fn-subtle" onClick={() => setShown(1)}>
              Restart countdown
            </button>
          )}
        </div>
      </div>
      <ol className="fn-list" start={rank}>
        {results.slice(rank - 1).map((r) => {
          const song = songs.get(r.trackId);
          return (
            <li key={r.trackId} value={r.rank}>
              <button
                className="fn-line"
                disabled={!song?.evidence}
                onClick={() => song?.evidence && inspect(song.evidence)}
              >
                <span>
                  {song?.label || "Song unavailable"}
                  <small>{song?.detail}</small>
                </span>
                <b>
                  {r.points} pts{song?.evidence ? " ↗" : ""}
                </b>
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
}

export function FamilyChart({
  data,
  inspect,
  setOptions,
}: Controls & { data: ChartData }) {
  const { value, save, busy, error, reload } = useBallot(data.year);
  const [invited, setInvited] = useState(data.profiles);
  const [voter, setVoter] = useState("");
  const [ranking, setRanking] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(18);
  const [confirm, setConfirm] = useState(false);
  const songs = React.useMemo(() => {
    if (!value.catalog) return data.songs;
    const live = new Map(data.songs.map((s) => [s.trackId, s.evidence]));
    return value.catalog.map((s) => ({ ...s, evidence: live.get(s.trackId) }));
  }, [value.catalog, data.songs]);
  const tracks = React.useMemo(
    () => new Map(songs.map((s) => [s.trackId, s])),
    [songs],
  );
  const required = Math.min(10, songs.length);
  const options = React.useMemo(() => {
    // Stop one past the visible page. Most households only need the
    // first few matches even with thousands of distinct songs in a year.
    const query = search.trim().toLowerCase();
    const matches: Track[] = [];
    for (const song of songs) {
      if (ranking.includes(song.trackId)) continue;
      if (
        query &&
        ![song.label, song.detail, song.album]
          .join(" ")
          .toLowerCase()
          .includes(query)
      )
        continue;
      matches.push(song);
      if (matches.length > limit) break;
    }
    return matches;
  }, [songs, search, ranking, limit]);
  const participants = value.participants.length ? value.participants : invited;
  const voting =
    voter && participants.includes(voter) && !value.voted.includes(voter);
  function reset() {
    setVoter("");
    setRanking([]);
    setSearch("");
    setLimit(18);
    setConfirm(false);
  }
  function move(i: number, by: number) {
    const changed = [...ranking];
    [changed[i], changed[i + by]] = [changed[i + by], changed[i]];
    setRanking(changed);
  }
  const eligible =
    ranking.length === required && ranking.every((id) => tracks.has(id));
  const reviewing = confirm && eligible;
  async function submit() {
    if (!voting || busy || !eligible) return;
    if (await save({ participants, profile: voter, tracks: ranking })) reset();
  }
  return (
    <section className="fn-chart">
      <div className="fn-intro">
        <div className="fn-topline">
          <h2>The family Top 40</h2>
          <div className="fn-controls">
            <label>
              Chart year{" "}
              <select
                disabled={!!voting || busy}
                value={data.year}
                onChange={(e) => setOptions({ chartYear: e.target.value })}
              >
                {data.years.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </label>
            <button
              className="fn-subtle"
              disabled={busy}
              onClick={() => void reload()}
            >
              Refresh votes
            </button>
          </div>
        </div>
        <p>
          Whole family · All of {data.year}.{" "}
          {value.results ? (
            "The chart includes up to 40 places. "
          ) : (
            <>
              Rank {required || 10} {required === 1 ? "song" : "songs"},
              starting with your favourite. Votes stay hidden until everyone
              finishes.{" "}
            </>
          )}
          First place earns 10 points, then one less per place.{" "}
          {value.results?.[0]?.rank === undefined && value.results
            ? "This older chart keeps its original order."
            : "First-place votes break ties. If those match too, songs share the place."}
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      {value.results ? (
        <ChartResults
          songs={tracks}
          results={value.results}
          inspect={inspect}
        />
      ) : (value.participants.length || data.profiles.length) < 2 ||
        !required ? (
        <p className="fn-empty">
          You need two profiles and a year with recorded songs.
        </p>
      ) : !voting ? (
        <div className="fn-station">
          {!value.participants.length ? (
            <fieldset disabled={busy}>
              <legend>Who’s voting this year?</legend>
              <p>
                Pick at least two people who can finish voting. The first vote
                locks the voters and the songs for {data.year}.
              </p>
              <div className="fn-checks">
                {data.profiles.map((p) => (
                  <label key={p}>
                    <input
                      type="checkbox"
                      checked={invited.includes(p)}
                      onChange={(e) =>
                        setInvited(
                          e.target.checked
                            ? [...invited, p]
                            : invited.filter((i) => i !== p),
                        )
                      }
                    />
                    {p}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p>
              {value.voted.length} of {participants.length} votes in. Waiting
              for{" "}
              {participants.filter((p) => !value.voted.includes(p)).join(", ")}.
              Refresh to see votes from other devices.
            </p>
          )}
          <h3>Choose your name</h3>
          <p>
            Anyone with access can vote under a name. Take turns using your own
            name.
          </p>
          <div className="fn-controls">
            {participants.map((p) => (
              <button
                className="fn-primary"
                key={p}
                disabled={
                  busy || participants.length < 2 || value.voted.includes(p)
                }
                onClick={() => {
                  reset();
                  setVoter(p);
                }}
              >
                {p}
                {value.voted.includes(p) ? " · Voted" : ""}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="fn-voting">
          <div className="fn-station">
            <div className="fn-topline">
              <h3>{voter}’s ballot</h3>
              <span aria-live="polite">
                {ranking.length} / {required}
              </span>
            </div>
            {ranking.length === 0 && (
              <p>
                Pick your songs, then use the arrows to move your favourites to
                the top.
              </p>
            )}
            <ol className="fn-list">
              {ranking.map((id, i) => (
                <li key={id}>
                  <div className="fn-line">
                    <span>
                      {tracks.get(id)?.label || "Unavailable song"}
                      <small>
                        {tracks.get(id)?.detail} · {10 - i} pts
                      </small>
                    </span>
                    {!reviewing && (
                      <span className="fn-move">
                        <button
                          aria-label={"Move song " + (i + 1) + " up"}
                          disabled={!i}
                          onClick={() => move(i, -1)}
                        >
                          ↑
                        </button>
                        <button
                          aria-label={"Move song " + (i + 1) + " down"}
                          disabled={i === ranking.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          ↓
                        </button>
                        <button
                          aria-label={"Remove song " + (i + 1)}
                          onClick={() =>
                            setRanking(ranking.filter((t) => t !== id))
                          }
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            {ranking.some((id) => !tracks.has(id)) && (
              <p role="alert">
                The voting list changed. Remove any unavailable songs and choose
                again.
              </p>
            )}
            {reviewing ? (
              <>
                <p>
                  Ready to seal this vote for {voter}? It can’t be changed. If
                  your first choice wins, your name will appear with the winner.
                </p>
                <div className="fn-controls">
                  <button
                    className="fn-primary"
                    disabled={busy}
                    onClick={() => void submit()}
                  >
                    Seal vote
                  </button>
                  <button
                    className="fn-subtle"
                    disabled={busy}
                    onClick={() => setConfirm(false)}
                  >
                    Edit order
                  </button>
                </div>
              </>
            ) : (
              <div className="fn-controls">
                <button
                  className="fn-primary"
                  disabled={busy || !eligible}
                  onClick={() => setConfirm(true)}
                >
                  Review vote
                </button>
                <button className="fn-subtle" onClick={reset}>
                  Discard ballot
                </button>
              </div>
            )}
          </div>
          {!reviewing && ranking.length < required && (
            <div className="fn-station">
              <label>
                Find a song
                <input
                  type="search"
                  value={search}
                  placeholder="Title, artist or album"
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLimit(18);
                  }}
                />
              </label>
              {!options.length && <p>No other songs match.</p>}
              <div className="fn-candidates">
                {options.slice(0, limit).map((t) => (
                  <button
                    key={t.trackId}
                    className="fn-line"
                    onClick={() => {
                      setRanking([...ranking, t.trackId]);
                      setSearch("");
                      setLimit(18);
                    }}
                  >
                    <span>
                      {t.label}
                      <small>
                        {t.detail} · {t.album}
                      </small>
                    </span>
                    <b>＋</b>
                  </button>
                ))}
              </div>
              {options.length > limit && (
                <button
                  className="fn-subtle"
                  onClick={() => setLimit(limit + 18)}
                >
                  More songs
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
type Memory = {
  id: string;
  day: string;
  profile: string | null;
  title: string;
  text: string;
  attachment: Attachment | null;
};

// Other devices can edit this shared journal. Unknown entries must survive
// a reload, so reject unexpected formats before offering any write actions.
function validJournal(value: Memory[]): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (n) =>
        n &&
        typeof n.id === "string" &&
        n.id &&
        typeof n.day === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(n.day) &&
        Number.isFinite(Date.parse(n.day)) &&
        new Date(n.day).toISOString().slice(0, 10) === n.day &&
        typeof n.title === "string" &&
        typeof n.text === "string" &&
        (n.profile === null || typeof n.profile === "string") &&
        (n.attachment === null ||
          (n.attachment &&
            typeof n.attachment.id === "string" &&
            typeof n.attachment.label === "string" &&
            typeof n.attachment.detail === "string" &&
            ["song", "album"].includes(n.attachment.kind))),
    ) &&
    new Set(value.map((n) => n.id)).size === value.length
  );
}
const attachmentKey = (a: Attachment | null) =>
  a ? JSON.stringify([a.kind, a.id]) : "";
const attachmentTitle = (a: Attachment) => a.label + " · " + a.detail;

export function Scrapbook({
  data,
  profile,
  inspect,
  setOptions,
}: Controls & { data: ScrapData; profile: string | null }) {
  const { value, busy, save, reload, error } = useJournal<Memory[]>(
    "scrapbook",
    "family",
    [],
  );
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Memory | null>(null);
  const [original, setOriginal] = useState<Memory | null>(null);
  const [removing, setRemoving] = useState("");
  const [message, setMessage] = useState("");
  const [limit, setLimit] = useState(12);
  const [opened, setOpened] = useState("");
  const actualDay = data.day;
  const panel = React.useRef<HTMLDivElement>(null);
  const valid = validJournal(value);
  const memories = valid ? value : [];
  const shown = memories
    .filter(
      (n) =>
        (!profile || profile === n.profile || n.profile === null) &&
        n.day >= data.from &&
        n.day <= data.to &&
        [
          n.title,
          n.text,
          n.attachment?.label,
          n.attachment?.detail,
          n.profile,
          n.day,
        ]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => b.day.localeCompare(a.day));
  const pending = !!draft || busy;
  function showDay(day: string) {
    setOptions({ scrapDay: day });
    setRemoving("");
    setMessage("");
    setOpened("");
  }
  function openMemory(n: Memory, edit: boolean) {
    if (n.day !== actualDay) showDay(n.day);
    setOpened(n.id);
    if (edit) {
      setOriginal(n);
      setDraft(n);
    }
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "start" });
  }
  function start() {
    setOriginal(null);
    setMessage("");
    setRemoving("");
    setOpened("");
    setDraft({
      id: "",
      day: actualDay,
      profile,
      title: "",
      text: "",
      attachment: null,
    });
  }
  const latest = draft?.id ? memories.find((n) => n.id === draft.id) : null;
  const conflict = !!(
    draft?.id &&
    original &&
    (!latest ||
      latest.title !== original.title ||
      latest.text !== original.text ||
      latest.profile !== original.profile ||
      latest.day !== original.day ||
      attachmentKey(latest.attachment) !== attachmentKey(original.attachment) ||
      latest.attachment?.label !== original.attachment?.label ||
      latest.attachment?.detail !== original.attachment?.detail)
  );
  async function commit(resolution?: "copy" | "replace") {
    if (conflict && (!resolution || (!latest && resolution === "replace")))
      return;
    if (
      !draft ||
      !draft.title.trim() ||
      !draft.text.trim() ||
      busy ||
      draft.day !== data.day ||
      !valid
    )
      return;
    const updated = {
      ...draft,
      id:
        (resolution !== "copy" && draft.id) ||
        Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),
      title: draft.title.trim(),
      text: draft.text.trim(),
    };
    const next =
      draft.id && resolution !== "copy"
        ? memories.map((n) => (n.id === draft.id ? updated : n))
        : [updated, ...memories];
    if (await save(next)) {
      setMessage("Memory saved.");
      setDraft(null);
      setOpened(updated.id);
      setQuery("");
      setLimit(12);
    }
  }
  async function remove(id: string) {
    if (!valid || pending) return;
    if (await save(memories.filter((n) => n.id !== id))) {
      setMessage("Memory deleted.");
      setRemoving("");
      if (opened === id) setOpened("");
    }
  }
  const current = memories.find((n) => n.id === opened && n.day === actualDay);
  const selected = draft?.attachment ?? null;
  const matched = data.attachments.find(
    (a) => attachmentKey(a) === attachmentKey(current?.attachment ?? null),
  );
  return (
    <section className="fn-scrapbook">
      <div className="fn-intro">
        <h2>Our musical scrapbook</h2>
        <p>
          Pick a day and leave a note with its soundtrack, a song or an album.
          Everyone with dashboard access can read and edit these memories.
          Family notes appear on every profile.
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      {!valid && (
        <p role="alert">
          This scrapbook has an unfamiliar format. Changes are disabled to
          protect the existing memories.
        </p>
      )}
      <div className="fn-papers">
        <div className="fn-station" tabIndex={-1} ref={panel}>
          <div className="fn-topline">
            <span className="eyebrow">{profile || "Family"} · Soundtrack</span>
            <button
              className="fn-subtle"
              disabled={busy}
              onClick={() => void reload()}
            >
              Reload memories
            </button>
          </div>
          {data.from <= data.to ? (
            <>
              <div className="fn-controls">
                <label>
                  Date{" "}
                  <input
                    type="date"
                    aria-label="Memory date"
                    key={actualDay}
                    disabled={pending}
                    min={data.from}
                    max={data.to}
                    defaultValue={actualDay}
                    onChange={(e) => {
                      if (e.target.value && e.target.validity.valid)
                        showDay(e.target.value);
                    }}
                  />
                </label>
                {data.days.length > 0 && (
                  <label>
                    Days with plays{" "}
                    <select
                      value={data.days.includes(actualDay) ? actualDay : ""}
                      disabled={pending}
                      onChange={(e) => showDay(e.target.value)}
                    >
                      <option value="" disabled>
                        Choose date
                      </option>
                      {data.days
                        .slice()
                        .reverse()
                        .map((d) => (
                          <option key={d} value={d}>
                            {date(d)}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
              </div>
              {current && !draft && (
                <div className="fn-note">
                  <h3>{current.title}</h3>
                  <p>{current.text}</p>
                  {current.attachment &&
                    (matched ? (
                      <button
                        className="fn-link"
                        onClick={() => inspect(matched.evidence)}
                      >
                        {attachmentTitle(current.attachment)} ↗
                      </button>
                    ) : (
                      <p>{attachmentTitle(current.attachment)}</p>
                    ))}
                </div>
              )}
              {data.total ? (
                <>
                  <ol className="fn-clues">
                    {data.tracks.map((t, i) => (
                      <li key={i}>
                        <b>{t.label}</b> · {t.detail}
                      </li>
                    ))}
                  </ol>
                  <button
                    className="fn-link"
                    onClick={() => inspect(data.evidence!)}
                  >
                    Full soundtrack · {data.total}{" "}
                    {data.total === 1 ? "play" : "plays"} ↗
                  </button>
                </>
              ) : (
                <p>No plays for this day in the selection.</p>
              )}
              {data.around && (
                <button
                  className="fn-link"
                  onClick={() => inspect(data.around!)}
                >
                  Include adjacent days in this selection ↗
                </button>
              )}
              {draft ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commit();
                  }}
                >
                  <fieldset disabled={busy || draft.day !== actualDay}>
                    <legend>
                      {draft.id ? "Edit memory" : "New memory"} ·{" "}
                      {date(draft.day)}
                    </legend>
                    <label>
                      Attach to
                      <select
                        value={attachmentKey(selected)}
                        onChange={(e) => {
                          const match = data.attachments.find(
                            (a) => attachmentKey(a) === e.target.value,
                          );
                          const attachment = match
                            ? {
                                id: match.id,
                                kind: match.kind,
                                label: match.label,
                                detail: match.detail,
                              }
                            : null;
                          setDraft({ ...draft, attachment });
                        }}
                      >
                        <option value="">This date</option>
                        {selected &&
                          !data.attachments.some(
                            (a) => attachmentKey(a) === attachmentKey(selected),
                          ) && (
                            <option value={attachmentKey(selected)}>
                              {attachmentTitle(selected)}
                            </option>
                          )}
                        {["song", "album"].map((kind) => (
                          <optgroup
                            key={kind}
                            label={kind === "song" ? "Songs" : "Albums"}
                          >
                            {data.attachments
                              .filter((a) => a.kind === kind)
                              .map((a) => (
                                <option
                                  value={attachmentKey(a)}
                                  key={attachmentKey(a)}
                                >
                                  {attachmentTitle(a)}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    <label>
                      Memory title
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={draft.title}
                        placeholder="That rainy camping trip"
                        onChange={(e) =>
                          setDraft({ ...draft, title: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      What happened?
                      <textarea
                        required
                        maxLength={1500}
                        value={draft.text}
                        rows={4}
                        onChange={(e) =>
                          setDraft({ ...draft, text: e.target.value })
                        }
                      />
                    </label>
                    {conflict ? (
                      <section
                        className="fn-conflict"
                        aria-label="Review changed memory"
                      >
                        <h3>
                          {latest
                            ? "Someone changed this memory"
                            : "This memory was deleted"}
                        </h3>
                        <p>
                          Your version is still in the form above.{" "}
                          {latest
                            ? "Compare it with the latest version below."
                            : "Save it as a new memory if you want to keep it."}
                        </p>
                        {latest && (
                          <article className="fn-note">
                            <small>
                              {date(latest.day)} · {latest.profile || "Family"}{" "}
                              · Latest version
                            </small>
                            <h3>{latest.title}</h3>
                            {latest.attachment && (
                              <b>{attachmentTitle(latest.attachment)}</b>
                            )}
                            <p>{latest.text}</p>
                          </article>
                        )}
                        <div className="fn-controls">
                          <button
                            type="button"
                            className="fn-primary"
                            disabled={
                              !draft.title.trim() ||
                              !draft.text.trim() ||
                              !valid
                            }
                            onClick={() => void commit("copy")}
                          >
                            {latest ? "Save both" : "Save as new memory"}
                          </button>
                          <button
                            type="button"
                            className="fn-subtle"
                            onClick={() => {
                              setDraft(null);
                              setMessage(
                                latest
                                  ? "Kept the latest version."
                                  : "Draft discarded.",
                              );
                            }}
                          >
                            {latest ? "Keep theirs" : "Discard draft"}
                          </button>
                          {latest && (
                            <button
                              type="button"
                              className="fn-subtle"
                              disabled={
                                !draft.title.trim() ||
                                !draft.text.trim() ||
                                !valid
                              }
                              onClick={() => void commit("replace")}
                            >
                              Replace with mine
                            </button>
                          )}
                        </div>
                      </section>
                    ) : (
                      <button
                        type="submit"
                        className="fn-primary"
                        disabled={
                          !draft.title.trim() || !draft.text.trim() || !valid
                        }
                      >
                        Save memory
                      </button>
                    )}
                  </fieldset>
                  {!conflict && (
                    <button
                      type="button"
                      className="fn-subtle"
                      disabled={busy}
                      onClick={() => setDraft(null)}
                    >
                      Cancel
                    </button>
                  )}
                </form>
              ) : (
                <div className="fn-controls">
                  <button
                    className="fn-primary"
                    onClick={start}
                    disabled={busy || !valid}
                  >
                    Add a memory
                  </button>
                </div>
              )}
            </>
          ) : (
            <p>Choose a period with recorded dates.</p>
          )}
          <p role="status">{message}</p>
        </div>
        <div className="fn-station">
          <label>
            Find a memory
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(12);
              }}
              placeholder="Search notes, music or dates"
            />
          </label>
          {shown.slice(0, limit).map((n) => (
            <article className="fn-note" key={n.id}>
              <small>
                {date(n.day)} · {n.profile || "Family"}
              </small>
              <h3>{n.title}</h3>
              {n.attachment && (
                <b>
                  {n.attachment.kind === "song" ? "Song" : "Album"} ·{" "}
                  {attachmentTitle(n.attachment)}
                </b>
              )}
              <p>{n.text}</p>
              <div className="fn-controls">
                {removing === n.id ? (
                  <>
                    <b>Delete this memory?</b>
                    <button
                      className="fn-primary"
                      disabled={pending}
                      onClick={() => void remove(n.id)}
                    >
                      Delete memory
                    </button>
                    <button
                      className="fn-subtle"
                      onClick={() => setRemoving("")}
                    >
                      Keep it
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="fn-primary"
                      disabled={pending}
                      onClick={() => openMemory(n, false)}
                    >
                      Revisit day
                    </button>
                    <button
                      className="fn-subtle"
                      disabled={pending}
                      onClick={() => openMemory(n, true)}
                    >
                      Edit
                    </button>
                    <button
                      className="fn-subtle"
                      disabled={pending}
                      onClick={() => setRemoving(n.id)}
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
          {shown.length > limit && (
            <button className="fn-subtle" onClick={() => setLimit(limit + 12)}>
              More memories
            </button>
          )}
          {!busy && !shown.length && (
            <p>No memories match these dates, profile and search.</p>
          )}
        </div>
      </div>
    </section>
  );
}
