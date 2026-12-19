import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { count, playCount } from "./format";
import { formatDate as date } from "./timezone";
import "./admin.css";

type Edition = {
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
type ChangeEntry = { id: string; label: string; at: string; count: number };
type Overview = {
  version: number;
  revision: string;
  timeZone: string;
  profiles: string[];
  albums: Edition[];
  changes: ChangeEntry[];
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
  | { kind: "albums"; sources: string[]; target: string }
  | { kind: "profile"; ids: string[]; target: string };
type Preview = { label: string; count: number };
type Review = Preview & { change: Change | null; detail: ReactNode };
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

function Pages({
  page,
  pages,
  go,
}: {
  page: number;
  pages: number;
  go: (page: number) => void;
}) {
  if (pages < 2) return null;
  return (
    <div className="wa-pages">
      <button
        className="wa-btn"
        disabled={page <= 1}
        onClick={() => go(page - 1)}
      >
        ← Previous
      </button>
      <span>
        {page} / {pages}
      </span>
      <button
        className="wa-btn"
        disabled={page >= pages}
        onClick={() => go(page + 1)}
      >
        Next →
      </button>
    </div>
  );
}

function Cover({ item }: { item: Edition }) {
  const hue = Array.from(item.album).reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) >>> 0,
    0,
  );
  return (
    <span
      aria-hidden="true"
      className={"sleeve sleeve" + (hue % 6)}
      style={{ "--h": hue % 360 } as CSSProperties}
    >
      {item.image && (
        <img
          alt=""
          loading="lazy"
          src={"/api/art/" + encodeURIComponent(item.image)}
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}

const fold = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
const title = (a: Edition) => a.album + (a.release ? " · " + a.release : "");
const dates = (a: Edition) =>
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
            : "Choose the main edition for the group. Wrapped will use its title and cover. Song credits stay unchanged."}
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
  const kind = review.change?.kind;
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
      <h2 id="wa-title">
        {kind === "albums"
          ? "Group these editions?"
          : kind === "profile"
            ? "Move these plays?"
            : "Undo the latest change?"}
      </h2>
      <p>
        {review.label} · {playCount(review.count)}{" "}
        {kind === "albums" ? "will join the main edition" : "affected"}
      </p>
      {review.detail}
      <p>
        Changes apply to everyone who uses this dashboard. Roon stays unchanged.
      </p>
      <div className="wa-row">
        <button className="wa-btn" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button className="wa-primary" disabled={busy} onClick={confirm}>
          {busy
            ? "Saving…"
            : kind === "albums"
              ? "Confirm group"
              : kind === "profile"
                ? "Confirm move"
                : "Confirm undo"}
        </button>
      </div>
    </dialog>
  );
}

const panels = ["Album editions", "Move plays", "Change log"] as const;
type Panel = (typeof panels)[number];

export default function Admin() {
  const [panel, setPanel] = useState<Panel>("Album editions");
  const [overview, setOverview] = useState<Overview>();
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState("Loading saved history…");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const alert = useRef<HTMLDivElement>(null);
  function stale() {
    setBlocked(true);
    setError(
      "The history changed while this page was open. Your change wasn’t saved. Reload the latest history, then select and review the entries again.",
    );
  }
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
    action: "preview" | "apply" | "undo",
    change: Change | null,
    detail?: ReactNode,
  ) {
    if (!overview || blocked || busy) return;
    const { version, revision } = overview;
    const body = { action, version, revision, ...(change && { change }) };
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
        setSaved(
          action === "undo"
            ? "Latest change undone."
            : change?.kind === "albums"
              ? "Editions grouped in Wrapped."
              : "Plays moved to " + change?.target + ".",
        );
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
  function show(next: Panel) {
    setPanel(next);
    setSaved("");
    setError("");
  }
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
              Group album editions or give the right listener credit for a play.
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
                  aria-pressed={name === panel}
                  onClick={() => show(name)}
                >
                  {name}
                </button>
              ))}
            </div>
            <div hidden={panel !== "Album editions"}>
              <Editions overview={overview} preview={preview} />
            </div>
            <div hidden={panel !== "Move plays"}>
              <Listeners overview={overview} preview={preview} stale={stale} />
            </div>
            {panel === "Change log" && (
              <section className="wa-sheet">
                <h2>Change log</h2>
                <p>
                  Newest first · {overview.timeZone}. Undo the latest change
                  first to keep earlier changes intact.
                </p>
                {!overview.changes.length ? (
                  <p>No active changes.</p>
                ) : (
                  <ol className="wa-log">
                    {overview.changes.map((item, i) => (
                      <li key={item.id}>
                        <span className="wa-item">
                          <b>{item.label}</b>
                          <span>
                            {playCount(item.count)} affected ·{" "}
                            <time dateTime={item.at}>
                              {date(item.at, true)}
                            </time>
                          </span>
                        </span>
                        {!i && (
                          <button
                            className="wa-btn"
                            onClick={() =>
                              setReview({
                                ...item,
                                change: null,
                                detail: (
                                  <p>
                                    This restores the entries as they were
                                    before the change on {date(item.at, true)}.
                                  </p>
                                ),
                              })
                            }
                          >
                            Undo latest
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}
          </fieldset>
        )}
        {review && (
          <Confirm
            review={review}
            busy={!!busy}
            cancel={() => setReview(undefined)}
            confirm={() =>
              void submit(review.change ? "apply" : "undo", review.change)
            }
          />
        )}
      </main>
    </div>
  );
}
