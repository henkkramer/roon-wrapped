import React, { useEffect, useRef, useState } from "react";
import { caption, day, heard, paint, period, type Display } from "./poster";
import { playCount, count, elapsed } from "./format";
import "./studio.css";

type Inspect = (key: string) => void;
type Slide = {
  title: string;
  headline: string;
  copy: string;
  image?: string;
  wheel?: "calendar" | "clock";
  evidence: string | null;
};
function slides(d: Display) {
  const list: Slide[] = [
    {
      title: "Listening over time",
      headline: heard(d),
      copy: period(d),
      wheel: "calendar",
      evidence: d.evidence,
    },
  ];
  for (const [i, entry] of d.albums.entries()) {
    list.push({
      title: "Album " + String(i + 1).padStart(2, "0"),
      headline: entry.label,
      copy: entry.artist + " · " + count(entry.count, "track play"),
      image: entry.image,
      evidence: entry.evidence,
    });
    if (i === 0 && d.peak)
      list.push({
        title: "Biggest listening day",
        headline: day(d.peak.day),
        copy:
          heard({ ...d, seconds: d.peak.seconds }) + " of recorded listening",
        evidence: d.peak.evidence,
      });
    if (i === 1 && d.age.value != null)
      list.push({
        title: "Music age",
        headline: String(d.age.value),
        copy:
          "The middle release year was " +
          d.age.median +
          ". Imagine being 16 back then.",
        evidence: d.age.evidence,
      });
    if (i === 2 && d.artists[0])
      list.push({
        title: "Top artist",
        headline: d.artists[0].label,
        copy: playCount(d.artists[0].count),
        evidence: d.artists[0].evidence,
      });
  }
  list.splice(Math.ceil(list.length / 2), 0, {
    title: "When you tune in",
    headline: heard(d),
    copy: period(d),
    wheel: "clock",
    evidence: d.evidence,
  });
  if (d.tracks[0])
    list.push({
      title: "Most played song",
      headline: d.tracks[0].label,
      copy: d.tracks[0].artist + " · " + playCount(d.tracks[0].count),
      evidence: d.tracks[0].evidence,
    });
  return list;
}
function Print({
  data: d,
  mode,
  name = false,
  showFilters = false,
}: {
  data: Display;
  mode: "calendar" | "clock" | "poster";
  name?: boolean;
  showFilters?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    const update = () => {
      if (active && ref.current)
        paint(
          ref.current,
          d,
          mode,
          name,
          mode === "poster" ? 1.5 : 2,
          showFilters,
        );
    };
    update();
    void document.fonts.ready.then(update);
    return () => {
      active = false;
    };
  }, [d, mode, name, showFilters]);
  return (
    <canvas
      aria-label={
        (mode === "clock" ? "Listening by hour" : "Listening over time") +
        " · " +
        period(d) +
        " · " +
        heard(d) +
        " · " +
        caption(d, showFilters) +
        (name && d.profile ? " · " + d.profile : "")
      }
      role="img"
      ref={ref}
    />
  );
}
function Gallery({
  data: d,
  scope,
  inspect,
  exit,
}: {
  data: Display;
  inspect: Inspect;
  exit: () => void;
  scope: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const leave = useRef(exit);
  leave.current = exit;
  const [position, setPosition] = useState(0);
  const [paused, setPaused] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const list = slides(d),
    n = list.length,
    index = position % n;
  const advance = (by: number) => setPosition((i) => (i + by + n) % n);
  const current = list[index];
  useEffect(() => {
    const el = ref.current!;
    let active = true;
    let ownsFullscreen = false;
    // Fullscreen and modal dialogs both join the browser's top layer. Open
    // the modal last so the underlying dashboard cannot cover the slides.
    const show = async () => {
      if (document.fullscreenEnabled && !document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen();
          ownsFullscreen =
            document.fullscreenElement === document.documentElement;
        } catch {
          /* iOS and embedded browsers can use the viewport-sized modal. */
        }
      }
      if (active) el.showModal();
      else if (ownsFullscreen) void document.exitFullscreen().catch(() => {});
    };
    void show();
    const onFullscreenChange = () => {
      if (ownsFullscreen && !document.fullscreenElement) leave.current();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    const pause = () => {
      if (document.hidden) setPaused(true);
    };
    document.addEventListener("visibilitychange", pause);
    return () => {
      active = false;
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      el.close();
      if (
        ownsFullscreen &&
        document.fullscreenElement === document.documentElement
      )
        void document.exitFullscreen().catch(() => {});
      document.removeEventListener("visibilitychange", pause);
    };
  }, []);
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => setPosition((i) => (i + 1) % n), 8500);
    return () => clearTimeout(timer);
  }, [position, paused, n]);
  return (
    <dialog
      ref={ref}
      className="studio-gallery"
      aria-label="Living-room gallery"
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") advance(-1);
        else if (e.key === "ArrowRight") advance(1);
        else if (e.key === " ") setPaused((p) => !p);
        else if (e.key === "Escape") exit();
        else return;
        e.preventDefault();
      }}
    >
      <div className="gallery-head">
        <span>
          Roon Wrapped · {index + 1} / {n}
        </span>
        <button onClick={exit}>Exit ×</button>
      </div>
      <div
        className={"gallery-stage" + (current.wheel ? " gallery-wheel" : "")}
        key={index}
        aria-live={paused ? "polite" : "off"}
      >
        {current.wheel ? (
          <Print data={d} mode={current.wheel} />
        ) : (
          <div className="gallery-art" aria-hidden="true">
            {current.image && (
              <img
                alt=""
                src={"/api/art/" + encodeURIComponent(current.image)}
                onError={(e) => (e.currentTarget.hidden = true)}
              />
            )}
          </div>
        )}
        <div>
          <div className="eyebrow">{current.title}</div>
          <h2>{current.headline}</h2>
          <p>{current.copy}</p>
          <small>
            {current.wheel ? "" : period(d) + " · "}
            {scope}
          </small>
          {current.evidence && (
            <button
              onClick={() => {
                setPaused(true);
                inspect(current.evidence!);
              }}
            >
              See plays ↗
            </button>
          )}
        </div>
      </div>
      <div className="gallery-controls">
        <button onClick={() => advance(-1)}>← Previous</button>
        <button onClick={() => setPaused(!paused)}>
          {paused ? "Play" : "Pause"}
        </button>
        <button onClick={() => advance(1)}>Next →</button>
      </div>
    </dialog>
  );
}

export default function Studio({
  data: d,
  inspect,
}: {
  data: Display;
  inspect: Inspect;
}) {
  const [gallery, setGallery] = useState(false);
  const [shownFilters, setShownFilters] = useState<string | null>(null);
  const filterKey = JSON.stringify([d.profile, d.filterLabels]);
  const showFilters = shownFilters === filterKey;
  const [named, setNamed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const showName = !!d.profile && named === d.profile;
  async function save() {
    setBusy(true);
    setError("");
    try {
      await document.fonts.ready;
      const canvas = document.createElement("canvas");
      paint(canvas, d, "poster", showName, 4, showFilters);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw Error();
      const url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.download = "Roon-Wrapped-" + d.from + "-" + d.to + ".png";
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setError("Couldn’t create the PNG. Try a browser with more memory.");
    } finally {
      setBusy(false);
    }
  }
  if (!d.plays && !d.seconds)
    return (
      <p className="notice">
        There’s nothing to display for these filters. Try another period or
        profile.
      </p>
    );
  return (
    <div className="studio">
      <div className="studio-poster">
        <Print
          data={d}
          mode="poster"
          name={showName}
          showFilters={showFilters}
        />
      </div>
      <div>
        <section className="panel studio-print">
          <div className="eyebrow">01 · Poster</div>
          <h2>Put the year on your wall</h2>
          <p>
            {period(d)} · {heard(d)} · {playCount(d.plays)}
          </p>
          <p>
            Each bar shows time spent listening to a primary genre. The poster
            lists up to five most-played tracks. The preview shows what you’ll
            share.
          </p>
          {!!d.filterLabels.length && (
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={showFilters}
                onChange={(e) =>
                  setShownFilters(e.target.checked ? filterKey : null)
                }
              />{" "}
              Include filter names on the poster and in the gallery (
              {d.filterLabels.join(", ")})
            </label>
          )}
          {d.profile ? (
            <label>
              <input
                disabled={busy}
                type="checkbox"
                checked={showName}
                onChange={(e) => setNamed(e.target.checked ? d.profile : null)}
              />{" "}
              Include my profile name on the poster and in the gallery
            </label>
          ) : (
            <p>The household poster omits all profile names.</p>
          )}
          <button className="ink-link" disabled={busy} onClick={save}>
            {busy ? "Preparing…" : "Save poster · PNG"}
          </button>
          <small>3,200 × 4,000 pixels · Created on this device</small>
          {error && <p role="alert">{error}</p>}
        </section>
        <section className="panel studio-tv">
          <div className="eyebrow">02 · Living room</div>
          <h2>Turn the room into a gallery</h2>
          <p>
            Cycle through album covers, personal records and listening wheels.
            Use the arrows to move, Space to pause and Escape to leave.
          </p>
          <button className="ink-link" onClick={() => setGallery(true)}>
            Start gallery
          </button>
        </section>
        <details className="panel">
          <summary>Poster details & plays</summary>
          <button
            className="ink-link"
            onClick={() => d.evidence && inspect(d.evidence)}
          >
            {playCount(d.plays)} in this selection ↗
          </button>
          <p>
            {count(d.known, "timed play")} ·{" "}
            {count(d.plays - d.known, "missing duration")}
          </p>
          <ol>
            {d.tracks.map((t) => (
              <li key={t.value}>
                <button onClick={() => inspect(t.evidence)}>
                  {t.label} · {t.artist} · {playCount(t.count)} ↗
                </button>
              </li>
            ))}
          </ol>
          {d.atlas.buckets.map((b) => (
            <div key={b.key}>
              <b>{b.label}</b>{" "}
              {b.genres
                .filter((g) => g.seconds)
                .map((g) => g.name + " " + elapsed(g.seconds))
                .join(" · ") || "No timed plays"}
            </div>
          ))}
        </details>
      </div>
      {gallery && (
        <Gallery
          data={d}
          scope={caption(d, showFilters) + (showName ? " · " + d.profile : "")}
          inspect={inspect}
          exit={() => setGallery(false)}
        />
      )}
    </div>
  );
}
