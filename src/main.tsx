import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { days, months } from "./labels";
import { currentYear, formatDate } from "./timezone";
import { History, DateRange, storyNames } from "./History";
import { count, playCount } from "./format";
import { time as duration } from "./radial";
import { ListeningWheel } from "./ListeningWheel";
import { CartWheels, ChartPreviews } from "./CartWheels";
import { SyncStatus } from "./SyncStatus";
import type { Filters, Summary, Grain, Rank } from "./model";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/bricolage-grotesque/latin-700.css";
import "./style.css";
import { Insight, views, type Analysis } from "./Insights";
const tabs = ["Wrapped", "Record Room", "Rhythm Atlas", "Listening Console"];
const Admin = React.lazy(() => import("./Admin"));
const Chart = React.lazy(async () => ({
  default: (await import("./Chart")).Chart,
}));
const names: Record<string, string> = {
  trackId: "Tracks",
  album: "Albums",
  artist: "Artists",
  genre: "Genres",
  hour: "Hour",
  weekday: "Weekday",
  week: "Week",
  month: "Month",
  primaryGenre: "Primary genre",
  from: "From",
  to: "Through",
  timeline: "Listening time",
  atlasWeek: "Week starting",
  atlasDay: "Day",
};
const fmt = (v: number) => v.toLocaleString("en-GB");
function read() {
  return Object.fromEntries(new URLSearchParams(location.search));
}
function Mark() {
  return (
    <span className="mark" aria-hidden="true">
      {[11, 20, 28, 21, 13].map((h, i) => (
        <i key={i} style={{ height: h }} />
      ))}
    </span>
  );
}
function Sleeve({
  album,
  image,
  large = false,
}: {
  album: string;
  image?: string;
  large?: boolean;
}) {
  const n = Array.from(album || "?").reduce(
    (s, c) => (s * 31 + c.charCodeAt(0)) >>> 0,
    0,
  );
  return (
    <span
      aria-hidden="true"
      className={"sleeve sleeve" + (n % 6) + (large ? " large" : "")}
      style={{ "--h": n % 360 } as React.CSSProperties}
    >
      {image ? (
        <img
          alt=""
          src={"/api/art/" + encodeURIComponent(image)}
          loading="lazy"
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      ) : null}
      {large && <b>{album}</b>}
    </span>
  );
}
function App() {
  const targetChart = useRef<string | null>(null);
  const reload = useRef<(revision: string) => void>(() => {});
  const [showTrend, setShowTrend] = useState(false);
  const [params, setParams] = useState<Filters>(read),
    [report, setReport] = useState<{
      data: Summary | Analysis;
      revision: string | null;
      filters: Filters;
    }>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [retry, setRetry] = useState(0);
  const [search, setSearch] = useState(""),
    [limit, setLimit] = useState(24);
  const [grain, setGrain] = useState<Grain>("month"),
    [hours, setHours] = useState(false),
    [rank, setRank] = useState<Rank>("album");
  const info = report?.data;
  const tab = tabs.includes(params.tab) ? params.tab : tabs[0],
    year = params.year || (params.from || params.to ? "all" : currentYear());
  // A report for the previous tab may have compact rankings and no console choices.
  const data =
    info && !("plugin" in info) && report.filters.tab === tab
      ? info
      : undefined;
  const reversed = !!(params.from && params.to && params.from > params.to);
  const menu = views.filter((item) => item.tab === tab);
  const view = menu.find((item) => item.key === params.view)?.key;
  function go(next: Filters, replace = false) {
    const q = new URLSearchParams(next);
    if (replace) history.replaceState(history.state, "", "?" + q);
    else history.pushState({ inspection: !!next.inspect }, "", "?" + q);
    setParams(next);
  }
  function inspect(key: string, part?: number) {
    if (key)
      return go(
        { ...params, inspect: key, part: String(part || 1) },
        !!params.inspect,
      );
    if (history.state?.inspection) return history.back();
    const next = { ...params };
    delete next.inspect;
    delete next.part;
    go(next, true);
  }
  function change(updates: Filters) {
    const next: Filters = { ...params, page: "1", evidence: "" };
    delete next.inspect;
    delete next.part;
    if ("tab" in updates || "view" in updates || params.evidence) {
      delete next.order;
      delete next.timeline;
    }
    if ("tab" in updates || "view" in updates) {
      delete next.view;
      for (const k in next) if (k.startsWith("opt.")) delete next[k];
    }
    // Parent periods own their descendants. Changing the year or backing up
    // through the wheel must also discard narrower calendar selections.
    if ("year" in updates) delete next.month;
    if ("profile" in updates) {
      delete next["opt.aProfile"];
      delete next["opt.bProfile"];
    }
    if ("profile" in updates || "year" in updates) {
      for (const name of ["page", "cratePage", "date", "scrapDay", "chartYear"])
        delete next["opt." + name];
    }
    if (
      ["year", "month", "from", "to", "atlasWeek", "atlasDay"].some(
        (k) => k in updates,
      )
    ) {
      for (const name of [
        "aFrom",
        "aTo",
        "bFrom",
        "bTo",
        "sunday",
        "calendarMonth",
        "cohort",
      ])
        delete next["opt." + name];
    }
    if ("year" in updates || "month" in updates) delete next.atlasWeek;
    if (!next.atlasWeek || "atlasWeek" in updates) delete next.atlasDay;
    if (params.atlasDay && (!next.atlasDay || "atlasDay" in updates))
      delete next.hour;
    Object.assign(next, updates);
    for (const k in next) if (!next[k]) delete next[k];
    go(next);
  }
  function detail(updates: Filters) {
    // Opening the plays behind a chart must keep every narrower date
    // constraint. Only navigating up the calendar discards descendants.
    const next: Filters = {
      ...params,
      year,
      page: "1",
      tab: "Listening Console",
    };
    for (const key of Object.keys(next)) {
      if (
        key.startsWith("opt.") ||
        ["view", "inspect", "part", "evidence", "order"].includes(key)
      )
        delete next[key];
    }
    if (updates.evidence) next.order = "asc";
    Object.assign(next, updates);
    for (const key in next) if (!next[key]) delete next[key];
    go(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  useEffect(() => {
    const on = () => setParams(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>(".views");
    const selected = nav?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (nav && selected && nav.scrollWidth > nav.clientWidth)
      nav.scrollLeft = selected.offsetLeft - nav.offsetLeft - 16;
  }, [tab, view]);
  useEffect(() => {
    if (reversed) {
      setLoading(false);
      setError("");
      reload.current = () => {};
      return;
    }
    const ctrl = new AbortController();
    let current = true;
    let pending = false;
    let loaded = false;
    let keepGame = false;
    let loadedRevision: string | null = null;
    let queuedRevision: string | undefined;
    const filters = { ...params, year, tab };
    const query = new URLSearchParams(filters);
    if (!view) query.set("format", "dashboard");
    setLoading(true);
    setError("");
    async function load(revision?: string) {
      if (keepGame || revision === loadedRevision) return;
      if (pending) {
        queuedRevision = revision;
        return;
      }
      pending = true;
      try {
        const res = await fetch(
          (view ? "/api/insights?" : "/api/report?") + query,
          {
            signal: ctrl.signal,
          },
        );
        if (!res.ok)
          throw Error(
            res.status === 400
              ? await res.text()
              : "The listening database is unavailable.",
          );
        const json: Summary | Analysis = await res.json();
        if (current) {
          loaded = true;
          // A new revision can redeal the quiz and reset everyone's scores.
          // Keep this deck until a deliberate navigation or new deal.
          keepGame =
            "plugin" in json &&
            ((json.plugin === "family" &&
              "rounds" in json.result &&
              json.result.rounds.length > 0) ||
              (json.plugin === "stories" && json.result.quiz.length > 0));
          loadedRevision = res.headers.get("X-Wrapped-Revision");
          setReport({ data: json, filters, revision: loadedRevision });
          setError("");
        }
      } catch (e) {
        if (current && !loaded)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        pending = false;
        if (current) setLoading(false);
        // Keep only the newest change during a slow load. The response may
        // already contain that revision, in which case load() skips the fetch.
        if (current && queuedRevision !== undefined) {
          const next = queuedRevision;
          queuedRevision = undefined;
          if (document.visibilityState === "visible") void load(next);
        }
      }
    }
    reload.current = load;
    void load();
    return () => {
      current = false;
      ctrl.abort();
    };
  }, [params, year, tab, view, retry, reversed]);
  useEffect(() => {
    if (
      !targetChart.current ||
      loading ||
      report?.filters.tab !== "Rhythm Atlas"
    )
      return;
    const el = document.getElementById(targetChart.current);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center" });
    targetChart.current = null;
  }, [loading, report]);
  const chips = Object.entries(params).filter(
    ([k, v]) =>
      v &&
      ![
        "year",
        "tab",
        "page",
        "profile",
        "view",
        "inspect",
        "part",
        "order",
      ].includes(k) &&
      !k.startsWith("opt.") &&
      !(
        !view &&
        tab === "Rhythm Atlas" &&
        year !== "all" &&
        (k === "month" ||
          (!!params.month && ["atlasWeek", "atlasDay"].includes(k)))
      ) &&
      !(!view && tab === "Rhythm Atlas" && k === "primaryGenre"),
  );
  function label(k: string, v: string) {
    if (k === "evidence")
      return Object.hasOwn(storyNames, v) ? storyNames[v] : "Selected plays";
    if (k === "timeline") return "By clock";
    if (k === "hour") return v.padStart(2, "0") + ":00";
    if ((k === "from" || k === "to") && Number.isFinite(Date.parse(v)))
      return formatDate(v);
    if (info && "plugin" in info) {
      if (k === "album" && info.scope.album) return info.scope.album;
      if (k === "trackId" && info.scope.track) return info.scope.track;
    }
    if (k === "album")
      return (
        data?.ranked.album.find((g) => g.value === v)?.label ||
        data?.plays[0]?.album ||
        "Album"
      );
    if (k === "atlasWeek" || k === "atlasDay")
      return new Date(v).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
    if (k === "weekday") return days[Number(v)];
    if (k === "month") return months[Number(v) - 1];
    if (k === "trackId")
      return (
        data?.ranked.trackId.find((g) => g.value === v)?.label ||
        data?.plays.find((p) => p.trackId === v)?.track ||
        "Track"
      );
    return v;
  }
  function timeChart() {
    return (
      data && (
        <section className="panel timeline">
          <div className="section-head">
            <div>
              <div className="eyebrow">LISTENING PATTERNS</div>
              <h2>Listening over time</h2>
            </div>
            <div className="tools">
              <select
                aria-label="Time grouping"
                value={grain}
                onChange={(e) => setGrain(e.target.value as Grain)}
              >
                {["hour", "weekday", "week", "month", "year"].map((g) => (
                  <option key={g} value={g}>
                    By {g}
                  </option>
                ))}
              </select>
              <select
                aria-label="Measure"
                value={hours ? "hours" : "plays"}
                onChange={(e) => setHours(e.target.value === "hours")}
              >
                <option value="plays">Plays</option>
                <option value="hours">Hours</option>
              </select>
            </div>
          </div>
          <React.Suspense fallback={<p role="status">Loading chart…</p>}>
            <Chart
              data={data}
              grain={grain}
              hours={hours}
              choose={(v) =>
                detail({
                  [grain === "week" ? "atlasWeek" : grain]: v,
                  timeline: hours ? "time" : "",
                })
              }
            />
          </React.Suspense>
        </section>
      )
    );
  }
  function card(
    key: string,
    title: string,
    value: string,
    sub: string,
    drill: Filters,
    accent: string,
  ) {
    return (
      <button
        className={"stat " + accent}
        key={key}
        disabled={!value}
        onClick={() => detail(drill)}
      >
        <span>
          {title}
          <b>↗</b>
        </span>
        <strong>{value || "—"}</strong>
        <small>{sub}</small>
      </button>
    );
  }
  const records = (data?.ranked[rank] || [])
    .map((g, index) => ({ ...g, position: index + 1 }))
    .filter((g) => {
      const visible =
        rank === "album" || rank === "trackId"
          ? g.label + " " + g.artist
          : g.label;
      return visible.toLowerCase().includes(search.trim().toLowerCase());
    });
  const hour = (n: number) => String(n % 24).padStart(2, "0") + ":00";
  const who = params.profile || "Your household";
  function clearExtras() {
    const next: Filters = { tab, year };
    if (view) next.view = view;
    if (params.profile) next.profile = params.profile;
    if (view && params["opt.panel"]) next["opt.panel"] = params["opt.panel"];
    go(next);
  }
  const age = data?.stories.age,
    streak = data?.stories.streak;
  return (
    <>
      <header>
        <div className="headerin">
          <a
            className="brand"
            href="?"
            onClick={(e) => {
              e.preventDefault();
              go({});
            }}
          >
            <Mark />
            Roon <strong>Wrapped</strong>
          </a>
          <nav aria-label="Dashboard tabs">
            {tabs.map((t) => (
              <button
                key={t}
                aria-current={t === tab ? "page" : undefined}
                onClick={() => change({ tab: t })}
              >
                {t}
              </button>
            ))}
            <a
              href="?admin=1"
              className="admin-link"
              title="Group editions, review track matches or move plays"
            >
              Admin
            </a>
          </nav>
          {report?.data.mode === "live" ? (
            <SyncStatus
              filters={report.filters}
              rank={rank}
              reload={reload}
              revision={report.revision}
            />
          ) : (
            <span className="source">
              <i />
              {info?.mode === "demo" ? "Demo library" : "Roon Server"}
            </span>
          )}
        </div>
      </header>
      <main aria-busy={loading}>
        <div className="heading">
          <div>
            <div className="eyebrow">
              <span className="line" />
              {year === "all" ? "ALL TIME" : year} &nbsp; / &nbsp;{" "}
              {params.profile || "HOUSEHOLD"}
            </div>
            <h1>{tab === "Wrapped" ? "Listening Wrapped" : tab}</h1>
          </div>
          <div className="tools">
            <select
              aria-label="Listener profile"
              value={params.profile || ""}
              onChange={(e) => change({ profile: e.target.value })}
            >
              <option value="">All profiles</option>
              {info?.profiles.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <select
              aria-label="Listening year"
              value={year}
              onChange={(e) =>
                change({ year: e.target.value, from: "", to: "" })
              }
            >
              <option value="all">All time</option>
              {(info?.years || [currentYear()]).map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </div>
        </div>
        {menu.length > 0 && (
          <div className="views" role="group" aria-label={tab + " views"}>
            <button aria-pressed={!view} onClick={() => change({ view: "" })}>
              Overview
            </button>
            {menu.map((item) => (
              <button
                key={item.key}
                aria-pressed={view === item.key}
                onClick={() => change({ view: item.key })}
              >
                {item.title}
              </button>
            ))}
            {tab === "Wrapped" && !view && data && (
              <button
                className="explain-plays"
                onClick={() =>
                  change({ tab: "Listening Console", view: "counts" })
                }
              >
                {fmt(data.count)} of {playCount(data.allTime)} ↗
              </button>
            )}
          </div>
        )}
        {chips.length > 0 && (
          <div className="chips">
            {chips.map(([k, v]) => (
              <button key={k} onClick={() => change({ [k]: "" })}>
                {k === "evidence" ? "Story" : names[k] || k} · {label(k, v)} ×
              </button>
            ))}
            <button onClick={clearExtras}>Clear extra filters</button>
            <button onClick={() => go({})}>Reset dashboard</button>
          </div>
        )}
        {reversed ? (
          <section className="panel">
            <h2>Check your dates</h2>
            <DateRange filters={params} change={change} />
          </section>
        ) : error ? (
          <div className="panel">
            <p role="alert">{error}</p>
            <button onClick={() => setRetry(retry + 1)}>Retry</button>
          </div>
        ) : view ? (
          info && "plugin" in info && info.plugin === view && report ? (
            <Insight
              info={info}
              params={report.filters}
              inspect={inspect}
              change={change}
            />
          ) : (
            <p role="status">Loading listening history…</p>
          )
        ) : !data ? (
          <p>Loading listening history…</p>
        ) : (
          <>
            {data.count === 0 && !data.total && tab !== "Rhythm Atlas" && (
              <div className="notice">
                {data.mode === "live" && data.profiles.length === 0 ? (
                  data.status
                ) : (
                  <>
                    {data.seconds > 0 ? (
                      <>
                        No tracks started in this selection. Music was already
                        playing for {duration(data.seconds)}.{" "}
                        <button
                          className="ink-link"
                          onClick={() => detail({ timeline: "time" })}
                        >
                          View contributing plays
                        </button>{" "}
                      </>
                    ) : (
                      "No plays match this selection. "
                    )}
                    <button
                      className="ink-link"
                      onClick={() =>
                        go({
                          tab,
                          year: "all",
                          ...(params.profile && { profile: params.profile }),
                        })
                      }
                    >
                      Show all dates
                    </button>
                  </>
                )}
              </div>
            )}
            {tab === "Wrapped" && data.count > 0 && (
              <>
                <div className="lead-grid">
                  <section className="hero">
                    <div className="vinyl" aria-hidden="true">
                      <div className="labeldisc">
                        <i />
                      </div>
                    </div>
                    <div className="heroin">
                      <span className="eyebrow">
                        ✦ &nbsp; {year === "all" ? "ALL TIME" : year} · WRAPPED
                      </span>
                      <h2>
                        {params.profile
                          ? params.profile + "’s music age"
                          : "Family music age"}
                      </h2>
                      <strong>
                        {age?.value ?? "—"}
                        <em>.</em>
                      </strong>
                      <p>
                        {age
                          ? "The middle release year was " +
                            age.median +
                            ". Imagine being 16 back then."
                          : "Waiting for dated releases."}
                      </p>
                      <button
                        disabled={!age}
                        onClick={() => detail({ evidence: "age" })}
                      >
                        See the tracks <b>↗</b>
                      </button>
                      <button
                        className="explain-age"
                        onClick={() => change({ view: "age" })}
                      >
                        How it works
                      </button>
                    </div>
                  </section>
                  <section className="panel repeat">
                    <div className="eyebrow">TOP 5</div>
                    <h2>
                      On repeat
                      <span className="loop" aria-hidden="true">
                        ↻
                      </span>
                    </h2>
                    <p className="muted">
                      {params.profile
                        ? params.profile + "’s"
                        : "Your household’s"}{" "}
                      most-played tracks this period.
                    </p>
                    {data.ranked.trackId.length ? (
                      data.ranked.trackId.slice(0, 5).map((track, i) => (
                        <button
                          className="rankrow"
                          key={track.value}
                          onClick={() => detail({ trackId: track.value })}
                        >
                          <small>{String(i + 1).padStart(2, "0")}</small>
                          <Sleeve album={track.album} image={track.image} />
                          <span>
                            <b>{track.label}</b>
                            <small>{track.artist}</small>
                          </span>
                          <strong>
                            {fmt(track.count)}{" "}
                            {track.count === 1 ? "play" : "plays"}
                          </strong>
                        </button>
                      ))
                    ) : (
                      <p>No plays in this selection.</p>
                    )}
                  </section>
                </div>
                <div className="stats">
                  {card(
                    "song",
                    "Top track",
                    data.ranked.trackId[0]?.label || "",
                    data.ranked.trackId[0]
                      ? data.ranked.trackId[0].artist +
                          " · Played on " +
                          count(data.topDays, "day")
                      : "",
                    { trackId: data.ranked.trackId[0]?.value },
                    "peach",
                  )}
                  {card(
                    "artist",
                    "Top artist",
                    data.topArtist?.label || "",
                    data.topArtist
                      ? playCount(data.topArtist.count)
                      : "Artist names unavailable",
                    { artist: data.topArtist?.value || "" },
                    "lilac",
                  )}
                  {card(
                    "streak",
                    "Longest streak",
                    streak
                      ? streak.value + (streak.value === 1 ? " day" : " days")
                      : "",
                    streak?.from && streak.to
                      ? (params.profile ? "" : "Across all profiles · ") +
                          formatDate(streak.from) +
                          " – " +
                          formatDate(streak.to)
                      : "Consecutive listening days",
                    { evidence: "streak" },
                    "sage",
                  )}
                </div>
                {data.atlas && report && (
                  <ChartPreviews
                    atlas={data.atlas}
                    weekly={data.weekly}
                    filters={report.filters}
                    expand={(id) => {
                      targetChart.current = id;
                      change({ tab: "Rhythm Atlas" });
                    }}
                  />
                )}
                {data.peak && (
                  <button
                    className="habit"
                    onClick={() =>
                      detail({
                        weekday: String(data.peak!.weekday),
                        hour: String(data.peak!.hour),
                      })
                    }
                  >
                    <span className="eyebrow">MOST TRACK STARTS · {who}</span>
                    <strong>
                      {
                        [
                          "Monday",
                          "Tuesday",
                          "Wednesday",
                          "Thursday",
                          "Friday",
                          "Saturday",
                          "Sunday",
                        ][data.peak.weekday]
                      }
                      {data.peakWeeks >= 4 &&
                      data.peakWeeks * 2 >= data.activeWeeks
                        ? " is a regular listening day"
                        : ""}{" "}
                      · {hour(data.peak.hour)} – {hour(data.peak.hour + 1)} ↗
                    </strong>
                    <span>
                      {count(data.peak.count, "track")} started in this hour
                      {data.peakWeeks > 1
                        ? " across " + count(data.peakWeeks, "different week")
                        : ""}
                      . The time wheel shows minutes spent listening.
                    </span>
                  </button>
                )}
                <div className="stats two">
                  {(["continuous", "quiet"] as const).map((k) =>
                    card(
                      k,
                      data.stories[k]?.kind === "Estimated gap"
                        ? "Longest estimated gap"
                        : data.stories[k]?.kind === "Estimated session"
                          ? "Longest estimated session"
                          : k === "quiet"
                            ? "Longest observed silence"
                            : "Longest continuous listen",
                      data.stories[k] ? duration(data.stories[k]!.value) : "",
                      data.stories[k]?.kind === "Estimated session"
                        ? count(data.stories[k]!.count, "track") +
                            " · Up to 1 minute between tracks"
                        : data.stories[k]?.kind === "Estimated gap"
                          ? "Estimated end to next start"
                          : data.stories[k]
                            ? "See the listening record"
                            : k === "quiet"
                              ? "No gap we can confirm here"
                              : "No measured session in this view",
                      { evidence: k },
                      "neutral",
                    ),
                  )}
                </div>
              </>
            )}
            {tab === "Record Room" && (
              <section className="panel">
                <div className="section-head">
                  <h2>Most played</h2>
                  <div className="seg">
                    {(["album", "artist", "trackId", "genre"] as Rank[]).map(
                      (k) => (
                        <button
                          aria-pressed={rank === k}
                          key={k}
                          onClick={() => {
                            setRank(k);
                            setLimit(24);
                            setSearch("");
                          }}
                        >
                          {names[k]}
                        </button>
                      ),
                    )}
                  </div>
                </div>
                <input
                  className="recordsearch"
                  aria-label="Search record room"
                  placeholder={"Search " + names[rank].toLowerCase()}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLimit(24);
                  }}
                />
                {search && (
                  <button
                    className="ink-link clear-search"
                    onClick={() => setSearch("")}
                  >
                    Clear search
                  </button>
                )}
                {rank === "genre" && (
                  <p className="muted">
                    Every genre tag counts here. A song can appear under several
                    genres. The Atlas uses one primary genre per song.
                  </p>
                )}
                {rank === "album" && (
                  <p className="muted">
                    Ranked by track plays. Open an album journey to check how
                    often you played the whole tracklist in order.
                  </p>
                )}
                {!records.length && search && (
                  <p role="status">
                    No matching {names[rank].toLowerCase()}. Try a shorter
                    search.
                  </p>
                )}
                <div className="shelf">
                  {records.slice(0, limit).map((g) => (
                    <div className="ranked-cover" key={g.value}>
                      <button onClick={() => detail({ [rank]: g.value })}>
                        <Sleeve album={g.album} image={g.image} large />
                        <small>
                          #{g.position} ·{" "}
                          {rank === "album"
                            ? count(g.count, "track play")
                            : playCount(g.count)}
                        </small>
                        <strong>{g.label}</strong>
                        <span>
                          {rank === "trackId" || rank === "album"
                            ? g.artist
                            : g.known
                              ? duration(g.seconds)
                              : "Duration unavailable"}
                        </span>
                      </button>
                      {rank === "album" && (
                        <button
                          className="album-journey"
                          onClick={() =>
                            change({
                              view: "records",
                              "opt.panel": "journeys",
                              "opt.albumId": g.value,
                            })
                          }
                        >
                          Album journey ↗
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {records.length > limit && (
                  <button className="more" onClick={() => setLimit(limit + 24)}>
                    Show more
                  </button>
                )}
              </section>
            )}
            {tab === "Rhythm Atlas" && (
              <>
                {data.atlas && report ? (
                  <ListeningWheel
                    key={new URLSearchParams(report.filters).toString()}
                    atlas={data.atlas}
                    coverage={data.genreCoverage}
                    filters={report.filters}
                    loading={loading}
                    change={change}
                    detail={detail}
                    missing={data.count - data.known}
                  />
                ) : (
                  <p role="status">Loading listening hours…</p>
                )}
                {data.atlas && report && (
                  <CartWheels
                    atlas={data.atlas}
                    weekly={data.weekly}
                    filters={report.filters}
                    change={change}
                    loading={loading}
                  />
                )}
                <details
                  className="trend-option"
                  onToggle={(e) => setShowTrend(e.currentTarget.open)}
                >
                  <summary>Compare periods in a bar chart</summary>
                  {showTrend && timeChart()}
                </details>
              </>
            )}
            {tab === "Listening Console" && (
              <History
                data={data}
                filters={{ ...params, year, tab }}
                go={go}
                change={change}
                detail={detail}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  new URLSearchParams(location.search).get("admin") === "1" ? (
    <React.Suspense fallback={<main role="status">Opening admin…</main>}>
      <Admin />
    </React.Suspense>
  ) : (
    <App />
  ),
);
