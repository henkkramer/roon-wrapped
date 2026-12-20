import React, { useState } from "react";
import type {
  AtlasReport,
  Filters,
  GenreTime,
  TimeBucket,
  Summary,
} from "./model";
import "./wheel.css";

import {
  other,
  groupLabel,
  nextUnit,
  monthNames,
  plainDate,
  number,
  time,
  periodName,
  axisLabel,
  genreColours,
  groupGenres,
  barsFor,
  point,
  sectorStart,
  arc,
  type Bar,
} from "./radial";
type Props = {
  atlas: AtlasReport;
  filters: Filters;
  loading: boolean;
  change: (updates: Filters) => void;
  detail: (updates: Filters) => void;
  missing: number;
  coverage?: Summary["genreCoverage"];
};

export function GenreProgress({ coverage }: Pick<Props, "coverage">) {
  if (!coverage) return null;
  const { total, checked, tagged } = coverage;
  return (
    <p className="genre-progress" role="status">
      <strong>Genre lookup</strong> · {number(checked)} of {number(total)}{" "}
      {total === 1 ? "album" : "albums"} checked · {number(tagged)} tagged
      {checked < total && (
        <span>
          {number(total - checked)}{" "}
          {total - checked === 1 ? "album is" : "albums are"} waiting for a
          genre check. Untagged music stays under Unknown.
        </span>
      )}
    </p>
  );
}

function Wheel({
  atlas,
  palette,
  pick,
  highlight,
  selected,
}: {
  atlas: AtlasReport;
  palette: Map<string, string>;
  pick: (b: TimeBucket) => void;
  highlight?: string;
  selected?: string;
}) {
  const [preview, setPreview] = useState<{ bucket: TimeBucket; bar?: Bar }>();
  const { buckets, level } = atlas;
  const sectors = buckets.map((bucket) => ({
    bucket,
    bars: barsFor(bucket, palette),
  }));
  const peak = Math.max(
    1,
    ...sectors.flatMap((s) => s.bars.map((bar) => bar.seconds)),
  );
  const total = buckets.reduce((sum, b) => sum + b.seconds, 0);
  const plays = buckets.reduce((sum, b) => sum + b.plays, 0);
  const angle = 360 / Math.max(1, sectors.length);
  const active = preview?.bucket;
  const label = active ? periodName(level, active) : "Listening time";
  const seconds = active?.seconds ?? total;
  const bright = highlight || preview?.bar?.name;
  return (
    <div className="wheel-figure">
      <svg
        className="wheel-plot"
        viewBox="-310 -310 620 620"
        role="group"
        aria-label={
          "Listening hours by " + nextUnit[level] + " and primary genre"
        }
        onPointerLeave={() => setPreview(undefined)}
      >
        <circle r="169" fill="#262635" stroke="#424153" />
        {[208, 248, 288].map((r) => (
          <circle
            key={r}
            r={r}
            fill="none"
            stroke="#494759"
            strokeDasharray="1 5"
            strokeLinecap="round"
          />
        ))}
        {sectors.map(({ bucket, bars }, i) => {
          const start = sectorStart(i, angle, nextUnit[level]),
            mid = start + angle / 2;
          const space = Math.min(1.7, angle * 0.09);
          const width = (angle - space) / Math.max(1, bars.length);
          const rotate = mid > 90 && mid < 270 ? mid - 180 : mid;
          const showDuration = angle >= 30 && bucket.seconds > 0;
          const [x, y] = point(mid, 149);
          const name = periodName(level, bucket);
          const focused = active?.key === bucket.key;
          return (
            <g
              key={bucket.key}
              role="button"
              className={"wheel-slice" + (focused ? " is-preview" : "")}
              tabIndex={0}
              aria-label={
                name +
                ", " +
                time(bucket.seconds) +
                ", " +
                number(bucket.plays) +
                (bucket.plays === 1 ? " play" : " plays")
              }
              onClick={() => pick(bucket)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  pick(bucket);
                }
              }}
              onFocus={() => setPreview({ bucket })}
              onBlur={() => setPreview(undefined)}
              onPointerEnter={() => setPreview({ bucket })}
              onPointerLeave={() => setPreview(undefined)}
            >
              <path
                d={arc(start + 0.1, start + angle - 0.1, 129, 305)}
                fill="transparent"
              />
              <path
                className="wheel-label-bg"
                d={arc(start + 0.2, start + angle - 0.2, 130, 168)}
                fill={bucket.plays ? "#373747" : "#2c2c3b"}
              />
              <g
                transform={`translate(${x} ${y}) rotate(${rotate})`}
                textAnchor="middle"
              >
                <text
                  y={showDuration ? -7 : 0}
                  dominantBaseline="central"
                  fill={bucket.plays ? "#f6efe9" : "#9d99ac"}
                  fontSize={level === "day" ? 12 : 13}
                >
                  {axisLabel(level, bucket).toUpperCase()}
                </text>
                {showDuration && (
                  <text
                    className="wheel-duration"
                    y={8}
                    dominantBaseline="central"
                    fill="#d1cedc"
                    fontSize={11}
                  >
                    {time(bucket.seconds)}
                  </text>
                )}
              </g>
              {bars.map((bar, j) => {
                const a = start + space / 2 + width * j;
                const gap = Math.min(0.25, width * 0.08);
                const endRadius = 174 + (124 * bar.seconds) / peak;
                return (
                  <path
                    key={bar.name}
                    className="wheel-bar"
                    fill={bar.colour}
                    opacity={
                      bright
                        ? bright === bar.name
                          ? 1
                          : 0.29
                        : active && !focused
                          ? 0.54
                          : 1
                    }
                    d={arc(a + gap / 2, a + width - gap / 2, 174, endRadius)}
                    onPointerEnter={() => setPreview({ bucket, bar })}
                    onPointerLeave={() => setPreview({ bucket })}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="wheel-summary">
        <span>{label}</span>
        <strong>{time(seconds)}</strong>
        <i />
        {preview?.bar ? (
          <div style={{ color: preview.bar.colour }}>
            {preview.bar.name}
            <br />
            {time(preview.bar.seconds)}
          </div>
        ) : (
          <div>
            {selected && <span>{selected}</span>}
            {number(active?.plays ?? plays)}{" "}
            {(active?.plays ?? plays) === 1 ? "play" : "plays"}
          </div>
        )}
      </div>
    </div>
  );
}

function GenreKey({
  atlas,
  palette,
  selected,
  change,
  onHighlight,
}: {
  atlas: AtlasReport;
  palette: Map<string, string>;
  selected?: string;
  change: (name: string) => void;
  onHighlight: (name?: string) => void;
}) {
  const { shown, rest, remainder } = groupGenres(atlas.genres, palette);
  const max = Math.max(1, ...shown.map((g) => g.seconds));
  function line(g: GenreTime) {
    const active = g.name === selected;
    const colour = palette.get(g.name) || other;
    return (
      <button
        type="button"
        className="genre-row"
        key={g.name}
        aria-pressed={active}
        onClick={() => change(active ? "" : g.name)}
        onPointerEnter={() =>
          onHighlight(palette.has(g.name) ? g.name : groupLabel)
        }
        onPointerLeave={() => onHighlight()}
        onFocus={() => onHighlight(palette.has(g.name) ? g.name : groupLabel)}
        onBlur={() => onHighlight()}
      >
        <span className="genre-dot" style={{ background: colour }} />
        <span className="genre-name">{g.name}</span>
        <span className="genre-value">{time(g.seconds)}</span>
        <span className="genre-track">
          <i
            style={{ width: (100 * g.seconds) / max + "%", background: colour }}
          />
        </span>
      </button>
    );
  }
  return (
    <div className="wheel-key">
      <div className="key-header">
        <h3>Primary genres</h3>
        {selected && (
          <button
            type="button"
            className="genre-reset"
            onClick={() => change("")}
          >
            All genres ×
          </button>
        )}
      </div>
      {!atlas.genres.length && <p>No plays in this period.</p>}
      <div className="genre-list">
        {shown.map(line)}
        {rest.length > 0 && (
          <details>
            <summary
              onPointerEnter={() => onHighlight(groupLabel)}
              onPointerLeave={() => onHighlight()}
            >
              <span className="genre-dot" style={{ background: other }} />
              <span className="genre-name">
                {groupLabel} ({rest.length})
              </span>
              <span className="genre-value">{time(remainder)}</span>
            </summary>
            <div className="genre-rest">{rest.map(line)}</div>
          </details>
        )}
      </div>
      <p className="wheel-note">
        Select a genre to filter the chart. Each play counts once, under its
        first listed genre.
      </p>
    </div>
  );
}

export function PeriodPath({
  atlas,
  filters,
  change,
}: Pick<Props, "atlas" | "filters" | "change">) {
  const { year, month, atlasDay } = filters;
  const path = [{ label: year === "all" ? "All time" : year, clear: "month" }];
  if (year !== "all" && month && month !== "all")
    path.push({
      label: monthNames[Number(month) - 1] || month,
      clear: "atlasWeek",
    });
  if (atlas.weekLabel) path.push({ label: atlas.weekLabel, clear: "atlasDay" });
  if (atlas.level === "day")
    path.push({ label: plainDate(atlasDay), clear: "hour" });
  return (
    <div className="wheel-path" role="group" aria-label="Listening period">
      {path.map(({ label, clear }, i) => (
        <React.Fragment key={clear}>
          {i > 0 && <span aria-hidden="true">/</span>}
          {i < path.length - 1 ? (
            <button type="button" onClick={() => change({ [clear]: "" })}>
              {label}
            </button>
          ) : (
            <h2>{label}</h2>
          )}
        </React.Fragment>
      ))}
    </div>
  );
}

export function ListeningWheel({
  atlas,
  coverage,
  filters,
  loading,
  change,
  detail,
  missing,
}: Props) {
  const [highlight, setHighlight] = useState<string>();
  const { primaryGenre } = filters;
  const { level, buckets } = atlas;
  const palette = genreColours(atlas, primaryGenre);
  const peak = buckets.reduce<TimeBucket | undefined>(
    (best, b) => (!best || b.seconds > best.seconds ? b : best),
    undefined,
  );
  const total = atlas.genres.reduce((n, g) => n + g.seconds, 0);
  const tagged =
    total - (atlas.genres.find((g) => g.name === "Unknown")?.seconds ?? 0);
  const leader = atlas.genres.find(
    (g) => g.name !== "Unknown" && g.seconds > 0,
  );
  function pick(bucket: TimeBucket) {
    switch (level) {
      case "all":
        change({ year: bucket.key });
        break;
      case "year":
        change({ month: bucket.key });
        break;
      case "month":
        change({ atlasWeek: bucket.key });
        break;
      case "week":
        change({ atlasDay: bucket.key });
        break;
      case "day":
        detail({ hour: bucket.key, timeline: "time" });
        break;
    }
  }
  return (
    <section
      className="listening-wheel"
      tabIndex={-1}
      id="genres"
      inert={loading}
      aria-label="Listening hours"
      data-level={level}
    >
      <div className="wheel-toolbar">
        <PeriodPath atlas={atlas} filters={filters} change={change} />
        <select
          value=""
          aria-label={"Choose " + nextUnit[level]}
          onChange={(event) => {
            const bucket = buckets.find((b) => b.key === event.target.value);
            if (bucket) pick(bucket);
          }}
        >
          <option value="" disabled>
            Choose {nextUnit[level]}
          </option>
          {buckets.map((b) => (
            <option key={b.key} value={b.key}>
              {periodName(level, b)} · {time(b.seconds)}
            </option>
          ))}
        </select>
        <button
          className="wheel-plays"
          type="button"
          onClick={() => detail({ timeline: "time" })}
        >
          View plays <span aria-hidden="true">↗</span>
        </button>
      </div>
      {peak && peak.seconds > 0 && (
        <p className="wheel-answer">
          <strong>{periodName(level, peak)}</strong>{" "}
          {buckets.length > 1 ? "had the most listening time" : "had"} ·{" "}
          {time(peak.seconds)}.{" "}
          {!primaryGenre && leader && (
            <>
              Your leading named genre was <strong>{leader.name}</strong> with{" "}
              {time(leader.seconds)}.
            </>
          )}
        </p>
      )}
      {total > 0 && tagged < total && (
        <p className="wheel-note">
          {((100 * tagged) / total).toFixed(1)}% of listening time in this
          period has a known genre.
        </p>
      )}
      {coverage && <GenreProgress coverage={coverage} />}
      <div className="wheel-body">
        <Wheel
          atlas={atlas}
          palette={palette}
          pick={pick}
          selected={primaryGenre}
          highlight={highlight}
        />
        <GenreKey
          atlas={atlas}
          palette={palette}
          selected={primaryGenre}
          change={(name) => {
            setHighlight(undefined);
            change({ primaryGenre: name });
          }}
          onHighlight={setHighlight}
        />
      </div>
      {missing > 0 && (
        <p className="missing-hours">
          {number(missing)} {missing === 1 ? "play lacks" : "plays lack"} a
          recorded duration.
        </p>
      )}
    </section>
  );
}
