import { useEffect, useState } from "react";
import type { Filters, ListeningStats } from "./model";
import { formatDate, timeZone } from "./timezone";
import { elapsed, playCount } from "./format";
import "./snapshots.css";

type Info = ListeningStats & {
  id: string;
  at: string;
  filters: Filters;
  timeZone: string;
  track?: string;
  album?: string;
  current: boolean;
  bytes: number;
};
type Library = { items: Info[]; limit: number };
type Play = {
  selected: boolean;
  at: string;
  seconds: number | null;
  profile: string;
  artist: string;
  album: string;
  track: string;
  genres: string[];
  archived: boolean;
  zone?: string;
  albumId: string;
  trackId: string;
};
type Totals = { entered: number; left: number; updated: number };
type Delta = {
  totals: Totals;
  reasons: Record<string, Totals>;
  total: number;
  page: number;
  pages: number;
  rows: {
    kind: keyof Totals;
    changes: string[];
    before?: Play;
    after?: Play;
  }[];
};
type Input =
  | { action: "list" }
  | { action: "save"; revision: string }
  | { action: "remove"; id: string }
  | {
      action: "compare";
      before: string;
      after: string;
      reason: string;
      page: number;
    };
const number = (n: number) => n.toLocaleString("en-GB");
function signed(n: number) {
  return (n > 0 ? "+" : "") + number(n);
}
function viewLabel(info: Info) {
  const fields: Filters = {
    trackId: "Song",
    primaryGenre: "Primary genre",
    atlasDay: "Day",
    atlasWeek: "Week of",
    weekday: "Weekday",
  };
  return Object.entries(info.filters)
    .map(([k, v]) => {
      if (k === "year") return v === "all" ? "All time" : v;
      if (k === "trackId") v = info.track ?? "Selected song";
      if (k === "album") v = info.album ?? "Selected album";
      if (k === "weekday")
        v =
          [
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
            "Sunday",
          ][+v] ?? v;
      if (k === "hour") v = v.padStart(2, "0") + ":00";
      return (fields[k] ?? k.charAt(0).toUpperCase() + k.slice(1)) + " · " + v;
    })
    .join(" / ");
}
async function request<T>(
  scope: string,
  input: Input,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/snapshots?" + scope, {
    method: "POST",
    headers: { "X-Wrapped": "snapshots", "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!response.ok)
    throw Error(
      response.status < 500
        ? await response.text()
        : "Snapshot storage is unavailable. Try again shortly.",
    );
  return response.json();
}
function PlayDetails({ row, other }: { row?: Play; other?: Play }) {
  if (!row) return <p className="more-note">Absent from saved history</p>;
  return (
    <div>
      <small>
        {row.selected ? "In selection" : "Outside selection"} ·{" "}
        {formatDate(row.at, true)}
      </small>
      <b>
        {row.track} · {row.artist}
      </b>
      <div>
        {row.profile} · {row.album} · {row.genres.join(", ")}
      </div>
      <small>
        {row.seconds == null ? "Duration unavailable" : elapsed(row.seconds)}
        {row.zone && " · " + row.zone}
        {row.archived && " · Archived"}
      </small>
      {other && row.album === other.album && row.albumId !== other.albumId && (
        <small>Edition · {row.albumId}</small>
      )}
      {other && row.track === other.track && row.trackId !== other.trackId && (
        <small>Track · {row.trackId}</small>
      )}
    </div>
  );
}
function label(info: Info) {
  return formatDate(info.at, true) + " · " + playCount(info.plays);
}
function Comparison({ items, scope }: { items: Info[]; scope: string }) {
  const [before, pickBefore] = useState(items[1].id),
    [after, pickAfter] = useState(items[0].id);
  const first = items.find((v) => v.id === before)!,
    last = items.find((v) => v.id === after)!;
  const [result, set] = useState<Delta>();
  const [reason, choose] = useState("");
  const [error, warn] = useState("");
  const [loading, busy] = useState(false);
  const pair = (a: string, b: string) => {
    pickBefore(a);
    pickAfter(b);
    set(undefined);
    choose("");
    warn("");
  };
  async function compare(key: string, page = 1) {
    busy(true);
    warn("");
    try {
      const changes = await request<Delta>(scope, {
        action: "compare",
        before,
        after,
        reason: key,
        page,
      });
      choose(key);
      set(changes);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      busy(false);
    }
  }
  return (
    <div className="more-card more-stack">
      <h3>Compare saved totals</h3>
      <div className="more-controls">
        <label>
          Earlier snapshot
          <select
            disabled={loading}
            value={before}
            onChange={(e) => pair(e.target.value, after)}
          >
            {items.slice(items.indexOf(last) + 1).map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Later snapshot
          <select
            disabled={loading}
            value={after}
            onChange={(e) => pair(before, e.target.value)}
          >
            {items.slice(0, items.indexOf(first)).map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={loading}
          className="more-button primary"
          onClick={() => compare("")}
        >
          {loading ? "Comparing…" : "Compare snapshots"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div className="more-stack" aria-live="polite">
          <div className="more-hero">
            <div className="eyebrow">
              {playCount(first.plays)} → {playCount(last.plays)}
            </div>
            <h3>
              {first.plays === last.plays
                ? "Same number of plays"
                : signed(last.plays - first.plays) + " plays"}
            </h3>
            <p>
              {number(result.totals.entered)} entered ·{" "}
              {number(result.totals.left)} left ·{" "}
              {number(result.totals.updated)} changed within this selection
            </p>
            <p className="more-note">
              Measured time · {elapsed(first.seconds)} → {elapsed(last.seconds)}
              . Missing durations · {first.plays - first.known} →{" "}
              {last.plays - last.known}.
            </p>
          </div>
          {!Object.keys(result.reasons).length ? (
            <p>No recorded differences in this selection.</p>
          ) : (
            <>
              <div className="sn-reasons">
                <button
                  className="more-button"
                  disabled={loading}
                  aria-pressed={!reason}
                  onClick={() => compare("")}
                >
                  All changes
                </button>
                {Object.entries(result.reasons).map(([name, n]) => (
                  <button
                    key={name}
                    disabled={loading}
                    aria-pressed={reason === name}
                    className="more-button"
                    onClick={() => compare(name)}
                  >
                    {name}
                    <small>
                      {n.entered} in · {n.left} out · {n.updated} updated
                    </small>
                  </button>
                ))}
              </div>
              <p className="more-note">
                Each play counts under its first difference. The rows show every
                change. “New to history” includes backfilled plays. Comparisons
                use saved play IDs, so a replacement ID appears as a removal and
                an addition.
              </p>
              <div>
                {result.rows.map(
                  ({ before: a, after: b, kind, changes }, i) => (
                    <article key={i} className="sn-row">
                      <strong>
                        {
                          {
                            entered: "Entered",
                            left: "Left",
                            updated: "Updated",
                          }[kind]
                        }{" "}
                        · {changes.join(" · ")}
                      </strong>
                      <div className="more-grid">
                        <div>
                          <small>Before</small>
                          <PlayDetails row={a} other={b} />
                        </div>
                        <div>
                          <small>After</small>
                          <PlayDetails row={b} other={a} />
                        </div>
                      </div>
                    </article>
                  ),
                )}
              </div>
              {result.pages > 1 && (
                <div className="pager">
                  <button
                    disabled={loading || result.page <= 1}
                    onClick={() => compare(reason, result.page - 1)}
                  >
                    Previous
                  </button>
                  <span>
                    {result.page} / {result.pages}
                  </span>
                  <button
                    disabled={loading || result.page >= result.pages}
                    onClick={() => compare(reason, result.page + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
function Saved({
  scope,
  revision,
  mode,
}: {
  scope: string;
  revision: string;
  mode: string;
}) {
  const [library, set] = useState<Library>();
  const [error, warn] = useState("");
  const [loading, busy] = useState(true);
  const [message, say] = useState("");
  async function run(input: Input, signal?: AbortSignal) {
    warn("");
    busy(true);
    say("");
    try {
      const result = await request<Library>(scope, input, signal);
      if (signal?.aborted) return;
      set(result);
      if (input.action === "save") say("Snapshot saved for this selection.");
      if (input.action === "remove")
        say("Snapshot removed. Play history is unchanged.");
    } catch (e) {
      if (!signal?.aborted) warn((e as Error).message);
    } finally {
      if (!signal?.aborted) busy(false);
    }
  }
  useEffect(() => {
    const ctrl = new AbortController();
    void run({ action: "list" }, ctrl.signal);
    return () => ctrl.abort();
  }, [scope]);
  const current = library?.items.filter((s) => s.current) ?? [];
  const total = library?.items.length ?? 0;
  return (
    <div className="more-stack">
      <div className="more-hero more-stack">
        <h3>
          {current.length >= 2
            ? "Compare this view over time"
            : current.length
              ? "Save this view again after a change"
              : "Save a starting point"}
        </h3>
        <p>
          Save a snapshot now, then another after an import or a correction.
          Only snapshots with the same filters and time zone can be compared.
        </p>
        <div className="more-controls">
          <button
            className="more-button"
            disabled={loading || !library || total >= library.limit}
            onClick={() => run({ action: "save", revision })}
          >
            Save snapshot
          </button>
          <button
            disabled={loading}
            className="more-button"
            onClick={() => run({ action: "list" })}
          >
            Reload list
          </button>
          {library && (
            <span>
              {total} of {library.limit} saved ·{" "}
              {Math.ceil(
                library.items.reduce((s, i) => s + i.bytes, 0) / 1024,
              ).toLocaleString("en-GB")}{" "}
              KB
            </span>
          )}
        </div>
        <p className="more-note">
          Everyone with access to Wrapped can view and remove snapshots. Each
          stores compressed play details for all profiles, including plays
          outside the filter so you can trace moves.{" "}
          {mode === "demo"
            ? "Demo snapshots disappear on restart."
            : "No automatic saves. Snapshots stay in Wrapped until removed."}
        </p>
        {library && total >= library.limit && (
          <p>Remove an older snapshot below to make space.</p>
        )}
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      {current.length >= 2 && (
        <Comparison
          scope={scope}
          items={current}
          key={current.map((v) => v.id).join()}
        />
      )}
      {library && total > 0 && (
        <section className="more-card more-stack">
          <h3>Saved snapshots</h3>
          {library.items.map((i) => (
            <article key={i.id} className="sn-item">
              <div>
                <b>{label(i)}</b>
                <p>
                  {viewLabel(i)} · {i.timeZone}
                </p>
                {i.current ? (
                  <small>This selection</small>
                ) : i.timeZone === timeZone ? (
                  <a
                    href={
                      "?" +
                      new URLSearchParams({
                        ...i.filters,
                        tab: "Listening Console",
                        view: "consoleMore",
                        "opt.panel": "141",
                      })
                    }
                  >
                    Open this selection ↗
                  </a>
                ) : (
                  <small>Different listening time zone</small>
                )}
              </div>
              <button
                className="more-button"
                disabled={loading}
                onClick={() => {
                  if (
                    window.confirm(
                      "Remove the shared snapshot from " +
                        label(i) +
                        "? This cannot be undone. Your plays will stay in Wrapped.",
                    )
                  )
                    void run({ action: "remove", id: i.id });
                }}
              >
                Remove
              </button>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
export default function Snapshots({
  params,
  revision,
  mode,
}: {
  params: Filters;
  revision: string;
  mode: string;
}) {
  const scope = new URLSearchParams(params).toString();
  return <Saved key={scope} scope={scope} revision={revision} mode={mode} />;
}
