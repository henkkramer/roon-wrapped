import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { count, playCount } from "./format";
import type { AdminRequest } from "./GenreRecovery";
import "./artwork.css";

export type ArtworkChange = {
  kind: "artwork";
  target: string;
  source: string;
  image: string;
};
type Props = {
  overview: { version: number; revision: string };
  request: AdminRequest;
  preview: (change: ArtworkChange, detail: ReactNode) => void;
  stale: () => void;
};
type Album = {
  id: string;
  album: string;
  artist: string;
  image: string | null;
  count: number;
  release: number | null;
  reason: string;
};
type Result = { albums: Album[]; pages: number; page: number; total: number };
type Filter = "missing" | "manual" | "matched" | "all";
type Query = { filter: Filter; search: string; page: number };
const filters = {
  missing: "Missing covers",
  matched: "Matched editions",
  manual: "Chosen in Wrapped",
  all: "All played albums",
};
const title = (a: Album) => a.album + (a.release ? " · " + a.release : "");
type Scan = {
  state: "queued" | "running" | "paused" | "complete" | "error";
  source: "manual" | "nightly";
  total: number;
  done: number;
  saved: number;
  missing: number;
};
type Status = {
  enabled: boolean;
  reason?: string;
  nightlyStart: string | null;
  timeZone: string;
  playing: boolean;
  connected: boolean;
  job: Scan | null;
};

function Recovery({ request }: { request: AdminRequest }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const job = status?.job;
  const active = !!job && job.state !== "complete" && job.state !== "error";
  const disabled =
    sending ||
    !!error ||
    (active && !(job.state === "paused" && job.source === "nightly"));
  const load = useCallback(
    async (mode?: "missing" | "all") => {
      if (!mode && (document.visibilityState !== "visible" || pending.current))
        return;
      if (mode) setSending(true);
      pending.current?.abort();
      const ctrl = new AbortController();
      pending.current = ctrl;
      try {
        const data = await request<Status>(
          mode
            ? { action: "artScan", mode, confirmAll: mode === "all" }
            : { action: "artStatus" },
          AbortSignal.any([ctrl.signal, AbortSignal.timeout(15000)]),
        );
        if (ctrl.signal.aborted) return;
        setStatus(data);
        setError("");
      } catch {
        if (!ctrl.signal.aborted)
          setError(
            mode
              ? "Couldn’t confirm the request. Check the scan status before trying again."
              : "Couldn’t check the artwork scan.",
          );
      } finally {
        if (pending.current === ctrl) {
          pending.current = null;
          setSending(false);
        }
      }
    },
    [request],
  );
  useEffect(() => {
    const refresh = () => void load();
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      pending.current?.abort();
      pending.current = null;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  useEffect(() => {
    if (!status?.enabled) return;
    const id = window.setInterval(() => void load(), active ? 5000 : 60000);
    return () => window.clearInterval(id);
  }, [load, status?.enabled, active]);

  return (
    <section className="wa-recovery" aria-label="Cover recovery">
      <div className="wa-recovery-head">
        <div>
          <h2>Cover recovery</h2>
          {!status && !error && <p role="status">Checking scan status…</p>}
          {status && (
            <p>
              {status.reason ||
                (status.nightlyStart ? (
                  <>
                    Wrapped checks missing covers during the{" "}
                    <b>{status.nightlyStart}</b> ({status.timeZone}) nightly
                    sync. Scans pause during playback.
                  </>
                ) : (
                  "Nightly checks are off. Manual scans wait until playback stops."
                ))}
            </p>
          )}
        </div>
        {status?.enabled && (
          <div className="wa-recovery-actions">
            <button
              type="button"
              className="wa-primary"
              disabled={disabled}
              onClick={() => void load("missing")}
            >
              Retry missing covers
            </button>
            <button
              type="button"
              className="wa-btn"
              disabled={disabled}
              onClick={() => dialog.current?.showModal()}
            >
              Rescan all covers
            </button>
          </div>
        )}
      </div>
      {error && (
        <div className="wa-row">
          <span role="alert">{error}</span>
          <button type="button" className="wa-btn" onClick={() => void load()}>
            Check status
          </button>
        </div>
      )}
      {job && (
        <div className="wa-recovery-progress">
          <div role="status">
            <b>
              {job.state === "complete"
                ? "Scan complete"
                : job.state === "error"
                  ? "Scan stopped. You can try again."
                  : !status.connected
                    ? "Waiting for Roon to reconnect"
                    : status.playing
                      ? "Paused for playback"
                      : job.state === "paused"
                        ? "Waiting to resume"
                        : job.state === "queued"
                          ? "Scan queued"
                          : "Scanning covers"}
            </b>{" "}
            · {job.done.toLocaleString("en-GB")} of {count(job.total, "album")}{" "}
            checked
          </div>
          {job.total > 0 && (
            <progress
              aria-label="Cover scan"
              max={job.total}
              value={job.done}
            />
          )}
          {job.done > 0 && (
            <div className="wa-row">
              <span>
                {count(job.saved, "cover")} available ·{" "}
                {job.missing.toLocaleString("en-GB")} unresolved
              </span>
              <button
                type="button"
                className="wa-btn"
                onClick={() => location.reload()}
              >
                Reload covers
              </button>
            </div>
          )}
        </div>
      )}
      <dialog
        ref={dialog}
        className="wa-dialog"
        aria-labelledby="wa-art-confirm"
      >
        <h2 id="wa-art-confirm">Rescan all played albums?</h2>
        <p>
          Wrapped will check for updated cover references across all profiles.
          Your handpicked covers stay in place. If a lookup fails, Wrapped keeps
          the previous cover.
        </p>
        <div className="wa-row">
          <button
            type="button"
            className="wa-btn"
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            className="wa-primary"
            disabled={disabled}
            onClick={() => {
              dialog.current?.close();
              void load("all");
            }}
          >
            Confirm cover rescan
          </button>
        </div>
      </dialog>
    </section>
  );
}

function Cover({ album }: { album: Album }) {
  return (
    <span aria-hidden="true" className="sleeve sleeve2 wa-art-cover">
      {album.image && (
        <img
          alt=""
          loading="lazy"
          src={"/api/art/" + encodeURIComponent(album.image)}
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}

function Albums({
  overview,
  request,
  stale,
  choose,
  selected,
  target,
}: Pick<Props, "overview" | "request" | "stale"> & {
  choose: (a?: Album) => void;
  selected?: Album;
  target?: Album;
}) {
  const [search, setSearch] = useState(target?.artist ?? "");
  const [query, setQuery] = useState<Query>({
    search,
    filter: "missing",
    page: 1,
  });
  const [result, setResult] = useState<{ query: Query; data?: Result }>();
  const id = target?.id;
  const current = result?.query === query ? result : null;
  const data = current?.data;
  const { version, revision } = overview;
  useEffect(() => {
    const ctrl = new AbortController();
    request<Result>(
      {
        action: id ? "artSources" : "artAlbums",
        target: id,
        version,
        revision,
        ...query,
      },
      AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)]),
    )
      .then((data) => {
        if (!ctrl.signal.aborted) setResult({ query, data });
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        if (error?.status === 409) return stale();
        setResult({ query });
      });
    return () => ctrl.abort();
  }, [query, request, revision, stale, version, id]);
  function find(next: Query) {
    choose();
    setSearch(next.search);
    setQuery({ ...next });
  }
  return (
    <>
      <form
        className="wa-cover-search"
        onSubmit={(e) => {
          e.preventDefault();
          find({ ...query, search: search.trim(), page: 1 });
        }}
      >
        {!target && (
          <label className="wa-label">
            Show albums
            <select
              value={query.filter}
              onChange={(e) =>
                find({
                  search: search.trim(),
                  page: 1,
                  filter: e.target.value as Filter,
                })
              }
            >
              {Object.entries(filters).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="wa-label">
          {target ? "Find a saved cover" : "Album or artist"}
          <input
            type="search"
            maxLength={256}
            placeholder="Album or artist"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button className="wa-btn">
          {target ? "Find covers" : "Find albums"}
        </button>
      </form>
      {!current ? (
        <p role="status">Loading albums…</p>
      ) : !data ? (
        <p role="alert">
          Couldn’t load albums.{" "}
          <button className="wa-link" onClick={() => find(query)}>
            Try again
          </button>
        </p>
      ) : (
        <>
          <div className="wa-row">
            <b role="status">
              {data.total
                ? count(data.total, "album")
                : query.search || query.filter !== "missing"
                  ? "No albums match."
                  : target
                    ? "No other covers available."
                    : "All played albums have covers."}
            </b>
            {(search || query.search) && (
              <button
                type="button"
                className="wa-link"
                onClick={() => find({ ...query, search: "", page: 1 })}
              >
                Clear search
              </button>
            )}
          </div>
          <div
            className={target ? "wa-destinations" : "wa-play-list"}
            key={data.page}
          >
            {data.albums.map((a) => (
              <label key={a.id} className="wa-choice">
                <input
                  type="radio"
                  name={target ? "art-source" : "art-album"}
                  checked={selected?.id === a.id}
                  onChange={() => choose(a)}
                />
                <Cover album={a} />
                <span className="wa-item">
                  <b>{title(a)}</b>
                  <span>
                    {a.artist} · {playCount(a.count)}
                  </span>
                  {!target && <small>{a.reason}</small>}
                </span>
              </label>
            ))}
          </div>
          {data.pages > 1 && (
            <div className="wa-pages">
              <button
                type="button"
                className="wa-btn"
                disabled={data.page === 1}
                onClick={() => find({ ...query, page: data.page - 1 })}
              >
                ← Previous
              </button>
              {data.page} / {data.pages}
              <button
                type="button"
                className="wa-btn"
                disabled={data.page === data.pages}
                onClick={() => find({ ...query, page: data.page + 1 })}
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

export default function Artwork({ overview, request, preview, stale }: Props) {
  const [target, setTarget] = useState<Album>();
  const [source, setSource] = useState<Album>();
  const heading = useRef<HTMLHeadingElement>(null);
  const common = { overview, request, stale };
  return (
    <div className="wa-columns wa-artwork">
      <Recovery request={request} />
      <section className="wa-sheet">
        <h2>Album covers</h2>
        <p>
          Choose an album to see why its cover is missing or pick a different
          cover from your saved music.
        </p>
        <Albums
          {...common}
          selected={target}
          choose={(a) => {
            setTarget(a);
            setSource(undefined);
          }}
        />
        {target && (
          <button
            type="button"
            className="wa-btn wa-jump"
            onClick={() => heading.current?.focus()}
          >
            Choose a cover ↓
          </button>
        )}
      </section>
      <section className="wa-sheet wa-selection">
        <div className="eyebrow">
          <span className="line" />
          Wrapped only
        </div>
        <h2 tabIndex={-1} ref={heading}>
          {target ? title(target) : "Choose an album"}
        </h2>
        <p>
          Your cover choice applies to everyone in Wrapped and survives a
          rescan. You can undo it in the change log.
        </p>
        {target && (
          <>
            <p>
              <b>{target.artist}</b> · {playCount(target.count)}
              <br />
              {target.reason}
            </p>
            <Albums
              key={target.id}
              {...common}
              target={target}
              selected={source}
              choose={setSource}
            />
            <button
              type="button"
              className="wa-primary"
              disabled={!source?.image}
              onClick={() => {
                if (source?.image)
                  preview(
                    {
                      kind: "artwork",
                      target: target.id,
                      source: source.id,
                      image: source.image,
                    },
                    <p className="wa-art-preview">
                      <Cover album={source} />
                      Use the cover from {title(source)} by {source.artist} for{" "}
                      {title(target)} by {target.artist}.
                    </p>,
                  );
              }}
            >
              Preview cover
            </button>
          </>
        )}
      </section>
    </div>
  );
}
