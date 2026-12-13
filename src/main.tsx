import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { days, months } from "./labels";
import { currentYear, timeZone } from "./timezone";
import { GenreProgress, ListeningWheel } from "./ListeningWheel";
import { CartWheels, ChartPreviews } from "./CartWheels";
import { SyncStatus } from "./SyncStatus";
import type { Filters, Summary, Grain, Rank } from "./model";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/bricolage-grotesque/latin-700.css";
import "./style.css";
import { Insight, views, type Analysis } from "./Insights";
const tabs = ["Wrapped", "Record Room", "Rhythm Atlas", "Listening Console"];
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
  atlasWeek: "Week starting",
  atlasDay: "Day",
};
const fmt = (v: number) => v.toLocaleString("en-GB");
function duration(v: number) {
  const m = Math.round(v / 60);
  return m >= 1440
    ? Math.floor(m / 1440) + "d " + Math.floor((m % 1440) / 60) + "h"
    : m >= 60
      ? Math.floor(m / 60) + "h " + (m % 60) + "m"
      : m + "m";
}
const date = (v: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(v));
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
  const reload = useRef<() => void>(() => {});
  const [showTrend, setShowTrend] = useState(false);
  const [params, setParams] = useState<Filters>(read),
    [report, setReport] = useState<{
      data: Summary | Analysis;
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
  const data = info && !("plugin" in info) ? info : undefined;
  const tab = tabs.includes(params.tab) ? params.tab : tabs[0],
    year = params.year || (params.from || params.to ? "all" : currentYear());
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
    change({ ...updates, tab: "Listening Console" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  useEffect(() => {
    const on = () => setParams(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    let current = true;
    let pending = false;
    let loaded = false;
    let keepGame = false;
    const filters = { ...params, year, tab };
    const query = new URLSearchParams(filters);
    if (!view) query.set("format", "dashboard");
    setLoading(true);
    setError("");
    async function load() {
      if (pending || keepGame) return;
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
          setReport({ data: json, filters });
          setError("");
        }
      } catch (e) {
        if (current && !loaded) setError(String(e));
      } finally {
        pending = false;
        if (current) setLoading(false);
      }
    }
    reload.current = load;
    void load();
    return () => {
      current = false;
      ctrl.abort();
    };
  }, [params, year, tab, view, retry]);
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
      !["year", "tab", "page", "profile", "view", "inspect", "part"].includes(
        k,
      ) &&
      !k.startsWith("opt.") &&
      !(
        !view &&
        tab === "Rhythm Atlas" &&
        year !== "all" &&
        ["month", "atlasWeek", "atlasDay"].includes(k)
      ) &&
      !(!view && tab === "Rhythm Atlas" && k === "primaryGenre"),
  );
  function label(k: string, v: string) {
    if (info && "plugin" in info) {
      if (k === "album" && info.scope.album) return info.scope.album;
      if (k === "trackId" && info.scope.track) return info.scope.track;
    }
    if (k === "album")
      return data?.ranked.album.find((g) => g.value === v)?.label || "Album";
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
      return data?.ranked.trackId.find((g) => g.value === v)?.label || "Track";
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
              choose={(v) => detail({ [grain]: v })}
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
          </nav>
          {report?.data.mode === "live" ? (
            <SyncStatus filters={report.filters} rank={rank} reload={reload} />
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
                {fmt(data.count)} of {fmt(data.allTime)} plays ↗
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
            <button
              onClick={() => go(view ? { tab, year, view } : { tab, year })}
            >
              Clear filters
            </button>
          </div>
        )}
        {error ? (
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
            {data.count === 0 && tab !== "Rhythm Atlas" && (
              <div className="notice">
                {data.mode === "live" && data.profiles.length === 0
                  ? data.status
                  : "No plays match this selection."}
              </div>
            )}
            {tab === "Wrapped" && (
              <>
                <div className="lead-grid">
                  <section className="hero">
                    <div className="vinyl" aria-hidden="true">
                      <div className="labeldisc">
                        <i />
                      </div>
                    </div>
                    <div className="heroin">
                      <span className="eyebrow">✦ &nbsp; MUSIC AGE</span>
                      <h2>Your ears are</h2>
                      <strong>
                        {age?.value ?? "—"}
                        <em>.</em>
                      </strong>
                      <p>
                        {age
                          ? "Your listening leans toward " + age.median + "."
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
                      Your most-played tracks this period.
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
                    data.ranked.trackId[0]?.artist || "",
                    { trackId: data.ranked.trackId[0]?.value },
                    "peach",
                  )}
                  {card(
                    "artist",
                    "Top artist",
                    data.ranked.artist[0]?.label || "",
                    fmt(data.ranked.artist[0]?.count || 0) + " plays",
                    { artist: data.ranked.artist[0]?.value },
                    "lilac",
                  )}
                  {card(
                    "streak",
                    "Longest streak",
                    streak
                      ? streak.value + (streak.value === 1 ? " day" : " days")
                      : "",
                    "Consecutive listening days",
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
                    <span className="eyebrow">LISTENING HABIT</span>
                    <strong>
                      Your{" "}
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
                      }{" "}
                      residency ↗
                    </strong>
                    <span>
                      At {String(data.peak.hour).padStart(2, "0")}:00, your
                      speakers have a standing appointment.{" "}
                      {fmt(data.peak.count)} plays landed in this slot.
                    </span>
                  </button>
                )}
                <div className="stats two">
                  {(["continuous", "quiet"] as const).map((k) =>
                    card(
                      k,
                      data.stories[k]?.kind === "Between recorded plays"
                        ? "Longest gap between plays"
                        : data.stories[k]?.kind === "Estimated session"
                          ? "Longest estimated session"
                          : k === "quiet"
                            ? "Longest verified silence"
                            : "Longest continuous listen",
                      data.stories[k] ? duration(data.stories[k]!.value) : "",
                      data.stories[k]?.kind === "Estimated session"
                        ? "Up to 1 minute between tracks"
                        : data.stories[k]?.kind === "Between recorded plays"
                          ? "Time between consecutive records"
                          : data.stories[k]
                            ? "See the listening record"
                            : "Needs verified playback intervals",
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
                <div className="shelf">
                  {data.ranked[rank]
                    .filter((g) =>
                      (g.label + " " + g.artist)
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                    )
                    .slice(0, limit)
                    .map((g, i) => (
                      <button
                        key={g.value}
                        onClick={() => detail({ [rank]: g.value })}
                      >
                        <Sleeve album={g.album} image={g.image} large />
                        <small>
                          #{i + 1} · {fmt(g.count)} plays
                        </small>
                        <strong>{g.label}</strong>
                        <span>
                          {rank === "trackId" || rank === "album"
                            ? g.artist
                            : duration(g.seconds)}
                        </span>
                      </button>
                    ))}
                </div>
                {data.ranked[rank].filter((g) =>
                  (g.label + " " + g.artist)
                    .toLowerCase()
                    .includes(search.toLowerCase()),
                ).length > limit && (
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
                    open={detail}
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
              <>
                <section className="panel filters">
                  <div>
                    <h2>Explore plays</h2>
                    <p className="muted">
                      {fmt(data.count)} plays · {duration(data.seconds)}{" "}
                      measured · {data.known} with duration
                    </p>
                    <GenreProgress coverage={data.genreCoverage} />
                  </div>
                  <div className="tools">
                    {(["artist", "genre"] as Rank[]).map((k) => (
                      <select
                        key={k}
                        aria-label={k}
                        value={params[k] || ""}
                        onChange={(e) => change({ [k]: e.target.value })}
                      >
                        <option value="">All {names[k].toLowerCase()}</option>
                        {data.ranked[k].map((g) => (
                          <option key={g.value}>{g.value}</option>
                        ))}
                      </select>
                    ))}
                    {["from", "to"].map((k) => (
                      <label key={k}>
                        {k}
                        <input
                          type="date"
                          value={params[k] || ""}
                          onChange={(e) =>
                            change({ [k]: e.target.value, year: "all" })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </section>
                {params.evidence === "age" && age && (
                  <p className="notice">
                    Music age is 16 plus the years since your play-weighted
                    median release ({age.median}). {age.count} of {data.count}{" "}
                    plays have usable release years.
                  </p>
                )}
                <div className="console-ranks">
                  {(["profile", "artist", "genre"] as const).map((k) => (
                    <section className="panel" key={k}>
                      <h2>{k === "profile" ? "Listeners" : names[k]}</h2>
                      {data.ranked[k].slice(0, 4).map((g) => (
                        <button
                          className="minirow"
                          key={g.value}
                          onClick={() => detail({ [k]: g.value })}
                        >
                          <span>{g.label}</span>
                          <b>{fmt(g.count)}</b>
                        </button>
                      ))}
                    </section>
                  ))}
                </div>
                <section className="panel">
                  <div className="section-head">
                    <h2>Listening history</h2>
                    <span>{fmt(data.total)} records</span>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          {[
                            "Played",
                            "Track / Artist",
                            "Album",
                            "Genre",
                            "Profile",
                            "Listened",
                            "Source",
                          ].map((v) => (
                            <th key={v}>{v}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.plays.map((p) => (
                          <tr key={p.id}>
                            <td>{date(p.at)}</td>
                            <td>
                              <button
                                onClick={() => detail({ trackId: p.trackId })}
                              >
                                {p.track}
                              </button>
                              <small>{p.artist}</small>
                            </td>
                            <td>{p.album}</td>
                            <td>{p.genre}</td>
                            <td>{p.profile}</td>
                            <td>
                              {p.seconds === null
                                ? "—"
                                : Math.floor(p.seconds / 60) +
                                  ":" +
                                  String(Math.floor(p.seconds % 60)).padStart(
                                    2,
                                    "0",
                                  )}
                            </td>
                            <td>{p.source}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="pager">
                    <button
                      disabled={data.page <= 1}
                      onClick={() =>
                        go({ ...params, page: String(data.page - 1) })
                      }
                    >
                      Previous
                    </button>{" "}
                    {data.page} / {data.pages}{" "}
                    <button
                      disabled={data.page >= data.pages}
                      onClick={() =>
                        go({ ...params, page: String(data.page + 1) })
                      }
                    >
                      Next
                    </button>
                  </div>
                </section>
                <p className="muted">
                  {data.status} · {data.first || "—"} through {data.last || "—"}{" "}
                  · {timeZone}
                </p>
              </>
            )}
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
