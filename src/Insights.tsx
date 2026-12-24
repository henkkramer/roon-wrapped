import React, { useEffect, useRef } from "react";
import type { Filters, ListeningStats, Play } from "./model";
import { Age, Counts, Firsts } from "./Foundations";
import { elapsed, playCount } from "./format";
import { timeZone } from "./timezone";
import "./insights.css";
import { More } from "./More";
const WrappedMore = React.lazy(() => import("./WrappedMore"));
const AlbumHabits = React.lazy(() => import("./AlbumHabits"));
const AtlasMore = React.lazy(() => import("./AtlasMore"));
const ConsoleMore = React.lazy(() => import("./ConsoleMore"));
const Snapshots = React.lazy(() => import("./Snapshots"));

const Stories = React.lazy(() => import("./Stories"));
const Studio = React.lazy(() => import("./Studio"));
const Records = React.lazy(() => import("./Records"));
const Capsules = React.lazy(() => import("./Capsules"));
const Trends = React.lazy(() => import("./Trends"));
const Family = React.lazy(() => import("./Family"));
const Crates = React.lazy(() => import("./Crates"));
const Patterns = React.lazy(() => import("./Patterns"));

export const views = [
  { tab: "Wrapped", key: "stories", title: "Stories & quiz" },
  { tab: "Wrapped", key: "family", title: "Family night" },
  { tab: "Wrapped", key: "wrappedMore", title: "Charts & games" },
  { tab: "Wrapped", key: "age", title: "Music age" },
  { tab: "Wrapped", key: "firsts", title: "First songs & milestones" },
  { tab: "Wrapped", key: "studio", title: "Poster & gallery" },
  { tab: "Record Room", key: "records", title: "Explore records" },
  { tab: "Record Room", key: "crates", title: "Rediscover" },
  { tab: "Record Room", key: "recordMore", title: "Album habits" },
  { tab: "Wrapped", key: "capsules", title: "Time capsules" },
  { tab: "Rhythm Atlas", key: "trends", title: "Compare & explore" },
  { tab: "Rhythm Atlas", key: "patterns", title: "Deep dives" },
  { tab: "Rhythm Atlas", key: "atlasMore", title: "Listening habits" },
  { tab: "Listening Console", key: "consoleMore", title: "Chart lab" },
  { tab: "Listening Console", key: "counts", title: "Where did my plays go?" },
];
type Results = {
  wrappedMore: React.ComponentProps<typeof WrappedMore>["data"];
  recordMore: React.ComponentProps<typeof AlbumHabits>["data"];
  atlasMore: React.ComponentProps<typeof AtlasMore>["data"];
  consoleMore:
    React.ComponentProps<typeof ConsoleMore>["data"] | { panel: 141 };
  family: React.ComponentProps<typeof Family>["data"];
  crates: React.ComponentProps<typeof Crates>["data"];
  patterns: React.ComponentProps<typeof Patterns>["data"];
  age: React.ComponentProps<typeof Age>["data"];
  studio: React.ComponentProps<typeof Studio>["data"];
  records: React.ComponentProps<typeof Records>["data"];
  capsules: React.ComponentProps<typeof Capsules>["data"];
  trends: React.ComponentProps<typeof Trends>["data"];
  counts: React.ComponentProps<typeof Counts>["data"];
  firsts: React.ComponentProps<typeof Firsts>["data"];
  stories: React.ComponentProps<typeof Stories>["data"];
};
type Evidence =
  | { expired: true }
  | (ListeningStats & {
      label: string;
      page: number;
      pages: number;
      rows: (Pick<
        Play,
        | "id"
        | "track"
        | "artist"
        | "album"
        | "at"
        | "profile"
        | "seconds"
        | "genre"
      > & { release: number | null })[];
    });
export type Analysis = {
  [P in keyof Results]: { plugin: P; result: Results[P] };
}[keyof Results] & {
  revision: string;
  mode: string;
  timeZone: string;
  asOf: string;
  profiles: string[];
  years: number[];
  scope: ListeningStats & {
    from: string;
    to: string;
    allTime: number;
    album?: string;
    track?: string;
    earliest?: string;
    latest?: string;
  };
  proof: Evidence | null;
};
type Inspect = (key: string, part?: number) => void;
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
});
const day = (v: string) =>
  new Date(v).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
function EvidenceDialog({
  proof,
  inspect,
  id,
}: {
  proof: Evidence;
  inspect: Inspect;
  id: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    ref.current?.scrollTo(0, 0);
  }, [id, "page" in proof ? proof.page : 0]);
  return (
    <dialog
      className="proof"
      ref={ref}
      aria-labelledby="proof-title"
      onCancel={(e) => {
        e.preventDefault();
        inspect("");
      }}
    >
      <div className="proof-heading">
        <div>
          <div className="eyebrow">Listening Console · {timeZone}</div>
          <h2 id="proof-title">
            {"expired" in proof ? "Selection changed" : proof.label}
          </h2>
        </div>
        <button className="ink-link" onClick={() => inspect("")}>
          Close ×
        </button>
      </div>
      {"expired" in proof ? (
        <p>
          This list has expired. Close it and open the refreshed result to see
          its plays.
        </p>
      ) : (
        <>
          <div className="proof-summary">
            <p>
              {playCount(proof.plays)} ·{" "}
              {proof.known ? elapsed(proof.seconds) : "Duration unavailable"} ·
              Oldest first
              {proof.known < proof.plays
                ? " · " + (proof.plays - proof.known) + " missing durations"
                : ""}
            </p>
            {proof.pages > 1 && (
              <div className="pager">
                <button
                  disabled={proof.page === 1}
                  onClick={() => inspect(id, proof.page - 1)}
                >
                  Previous
                </button>
                <span aria-live="polite">
                  {proof.page} / {proof.pages}
                </span>
                <button
                  disabled={proof.page === proof.pages}
                  onClick={() => inspect(id, proof.page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </div>
          <ol start={(proof.page - 1) * 30 + 1}>
            {proof.rows.map((r) => (
              <li key={r.id}>
                <div>
                  <time dateTime={r.at}>{clock.format(new Date(r.at))}</time> ·{" "}
                  {r.profile}
                </div>
                <b>{r.track}</b> · {r.artist}
                <div>
                  {r.album} {r.release ? "(" + r.release + ")" : ""} ·{" "}
                  {r.genre || "Unknown"} ·{" "}
                  {r.seconds == null
                    ? "Duration unavailable"
                    : elapsed(r.seconds)}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </dialog>
  );
}

export function Insight({
  info,
  params,
  inspect,
  change,
}: {
  info: Analysis;
  params: Filters;
  inspect: Inspect;
  change: (updates: Filters) => void;
}) {
  const options = Object.fromEntries(
    Object.entries(params)
      .filter(([k]) => k.startsWith("opt."))
      .map(([k, v]) => [k.slice(4), v]),
  );
  const setOptions = (updates: Filters) =>
    change(
      Object.fromEntries(
        Object.entries(updates).map(([k, v]) => ["opt." + k, v]),
      ),
    );
  const props = { options, setOptions, inspect, change, params };
  const { scope } = info;
  const period =
    scope.from <= scope.to
      ? day(scope.from) + " – " + day(scope.to)
      : "Outside recorded dates";
  return (
    <div className="insight" data-view={info.plugin}>
      <div className="analysis-scope">
        <span>
          {period} · {params.profile || "All profiles"} ·{" "}
          {playCount(scope.plays)}
        </span>
        <span>
          {scope.earliest && scope.latest
            ? "History from " + day(scope.earliest) + " to " + day(scope.latest)
            : "No recorded history"}{" "}
          · {timeZone}
        </span>
      </div>
      <React.Suspense fallback={<p role="status">Loading this view…</p>}>
        {(info.plugin === "wrappedMore" ||
          info.plugin === "recordMore" ||
          info.plugin === "atlasMore" ||
          info.plugin === "consoleMore") && (
          <More view={info.plugin} panel={info.result.panel} {...props}>
            {info.plugin === "wrappedMore" && (
              <WrappedMore
                key={info.result.panel}
                data={info.result}
                {...props}
              />
            )}
            {info.plugin === "recordMore" && (
              <AlbumHabits data={info.result} {...props} />
            )}
            {info.plugin === "atlasMore" && (
              <AtlasMore
                key={info.result.panel}
                data={info.result}
                {...props}
              />
            )}
            {info.plugin === "consoleMore" &&
              (info.result.panel === 141 ? (
                <Snapshots
                  params={params}
                  revision={info.revision}
                  mode={info.mode}
                />
              ) : (
                <ConsoleMore
                  key={info.result.panel}
                  data={info.result}
                  {...props}
                />
              ))}
          </More>
        )}
        {info.plugin === "stories" && <Stories data={info.result} {...props} />}
        {info.plugin === "family" && <Family data={info.result} {...props} />}
        {info.plugin === "crates" && <Crates data={info.result} {...props} />}
        {info.plugin === "patterns" && (
          <Patterns data={info.result} {...props} />
        )}
        {info.plugin === "age" && <Age data={info.result} {...props} />}
        {info.plugin === "studio" && <Studio data={info.result} {...props} />}
        {info.plugin === "records" && <Records data={info.result} {...props} />}
        {info.plugin === "capsules" && (
          <Capsules data={info.result} {...props} />
        )}
        {info.plugin === "trends" && <Trends data={info.result} {...props} />}
        {info.plugin === "firsts" && <Firsts data={info.result} {...props} />}
        {info.plugin === "counts" && <Counts data={info.result} {...props} />}
      </React.Suspense>
      {info.proof && (
        <EvidenceDialog
          proof={info.proof}
          inspect={inspect}
          id={params.inspect}
        />
      )}
    </div>
  );
}
