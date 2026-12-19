import React from "react";
import { timeZone } from "./timezone";
import { playCount as plays, count } from "./format";
import "./capsules.css";

type Handle = string | null;
type Inspect = (key: string) => void;
type Options = Record<string, string>;
type SetOptions = (updates: Options) => void;
type Measured = {
  continued: number;
  plays: number;
  seconds: number;
  known: number;
  available: boolean;
  evidence: Handle;
};
type Day = Measured & { day: string };
type Period = Measured & {
  from: string;
  to: string;
  late: string[];
  days: Day[];
};
type Art = string | null;
type Week = {
  from: string;
  to: string;
  end: string;
  previous: string | null;
  next: string | null;
  current: Period;
  prior: Period;
  partial: boolean;
  inProgress: boolean;
  onlyToday: boolean;
  selectedDate: string;
  deltaPlays: number | null;
  deltaSeconds: number | null;
  discovery: {
    artist: string;
    track: string;
    image: Art;
    day: string;
    count: number;
    artists: number;
    tied: boolean;
    firstEvidence: string;
    evidence: string;
  } | null;
  returning: {
    track: string;
    artist: string;
    image: Art;
    gap: number;
    renewed: number;
    priorDay: string;
    returnDay: string;
    priorCount: number;
    evidence: string;
    priorEvidence: string;
    renewedEvidence: string;
  } | null;
};
type Item = {
  tied: boolean;
  title: string;
  artist: string;
  count: number;
  evidence: string;
};
type Anniversary = {
  anchor: string;
  nonLeap: number;
  suggested: string | null;
  dates: (Day & {
    late: string[];
    album: (Item & { image: Art }) | null;
    track: Item | null;
  })[];
};
type Props = {
  data: {
    asOf: string;
    coverage: { profile: string; from: string; to: string }[];
    week: Week | null;
    anniversary: Anniversary;
  };
  options: Options;
  setOptions: SetOptions;
  inspect: Inspect;
};
const num = (n: number) => n.toLocaleString("en-GB");

const date = (v: string, format: "long" | "short" | "weekday" = "long") =>
  new Date(v).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    ...(format === "weekday"
      ? { weekday: "short", day: "numeric" }
      : {
          day: "numeric",
          month: "short",
          ...(format === "long" ? { year: "numeric" } : {}),
        }),
  });
const range = (period: Period) =>
  period.from === period.to
    ? date(period.from)
    : date(period.from, "short") + " – " + date(period.to);
function duration(seconds: number) {
  const n = Math.abs(seconds),
    minutes = Math.round(n / 60);
  if (n < 60) return Math.round(n) + "s";
  return minutes < 60
    ? minutes + "m"
    : num(Math.floor(minutes / 60)) +
        "h " +
        String(minutes % 60).padStart(2, "0") +
        "m";
}
function measured(day: Measured) {
  if (!day.available) return "No history";
  if (day.seconds) return duration(day.seconds);
  if (!day.plays) return "No plays";
  return day.known ? duration(day.seconds) : "Time unknown";
}
const sign = (n: number) => (n === 0 ? "" : n > 0 ? "+" : "−");

function Link({
  inspect,
  value,
  children,
}: {
  inspect: Inspect;
  value: Handle;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="cp-link"
      disabled={!value}
      onClick={() => value && inspect(value)}
    >
      {children}
      {value && " ↗"}
    </button>
  );
}
function Cover({ image }: { image: Art }) {
  return (
    <span className="cp-cover" aria-hidden="true">
      {image && (
        <img
          key={image}
          alt=""
          src={"/api/art/" + encodeURIComponent(image)}
          loading="lazy"
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
function PeriodSummary({
  period,
  inspect,
  label,
}: {
  period: Period;
  inspect: Inspect;
  label: string;
}) {
  return (
    <div className="cp-column">
      <div className="cp-kicker">{label}</div>
      <p>{range(period)}</p>
      <strong>{measured(period)}</strong>
      <Link inspect={inspect} value={period.evidence}>
        {period.available ? plays(period.plays) : "Outside history"}
      </Link>
      {period.plays > period.known && (
        <small>{count(period.plays - period.known, "missing duration")}</small>
      )}
      {period.continued > 0 && (
        <small>
          {count(period.continued, "track")} continued into this period.
        </small>
      )}
      {period.available && period.late.length > 0 && (
        <small>History starts later for {period.late.join(", ")}.</small>
      )}
    </div>
  );
}
function WeeklyBars({ week, inspect }: { week: Week; inspect: Inspect }) {
  const max = Math.max(
    1,
    ...[...week.current.days, ...week.prior.days].map((d) => d.seconds),
  );
  return (
    <div className="cp-chart">
      <div className="cp-legend">
        <span>Selected dates</span>
        <span>Preceding week</span>
      </div>
      {week.current.days.map((d, i) => (
        <div key={d.day} className="cp-day">
          {[d, week.prior.days[i]].map((day) => (
            <button
              type="button"
              key={day.day}
              disabled={!day.evidence}
              onClick={() => day.evidence && inspect(day.evidence)}
              aria-label={
                date(day.day) + ", " + measured(day) + ", " + plays(day.plays)
              }
            >
              <span>{date(day.day, "short")}</span>
              <span className="cp-scale">
                <span style={{ width: (100 * day.seconds) / max + "%" }} />
              </span>
              <span>
                {measured(day)}
                {day.evidence && " ↗"}
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function Sunday({
  week,
  setOptions,
  inspect,
}: {
  week: Week;
  setOptions: SetOptions;
  inspect: Inspect;
}) {
  const { current, prior, deltaPlays, deltaSeconds, discovery, returning } =
    week;
  return (
    <>
      <div className="cp-banner">
        <div className="cp-heading">
          <div>
            <div className="cp-kicker">
              {week.partial ? "Partial week" : "Full calendar week"}
            </div>
            <h2>Sunday recap</h2>
            <p>Week ending Sunday {date(week.end)}</p>
          </div>
          <div className="cp-picker">
            <button
              type="button"
              className="cp-link"
              aria-label="Previous week"
              disabled={!week.previous}
              onClick={() =>
                week.previous && setOptions({ sunday: week.previous })
              }
            >
              ←
            </button>
            <input
              type="date"
              aria-label="Choose a date in the recap week"
              value={week.selectedDate}
              min={week.from}
              max={week.to}
              onChange={(e) => {
                if (e.target.value) setOptions({ sunday: e.target.value });
              }}
            />
            <button
              type="button"
              className="cp-link"
              aria-label="Next week"
              disabled={!week.next}
              onClick={() => week.next && setOptions({ sunday: week.next })}
            >
              →
            </button>
          </div>
        </div>
        <div className="cp-summary">
          <div className="cp-totals">
            <div className="cp-periods">
              <PeriodSummary
                label={week.onlyToday ? "Today so far" : "This week"}
                period={current}
                inspect={inspect}
              />
              {!week.onlyToday && (
                <PeriodSummary
                  label="Previous week"
                  period={prior}
                  inspect={inspect}
                />
              )}
            </div>
            {week.onlyToday ? (
              <p className="cp-change">
                Today is still in progress. Choose a finished day or come back
                tomorrow to compare.
              </p>
            ) : deltaPlays === null ? (
              <p className="cp-change">
                A comparison needs recorded history for every selected listener
                from the start of the earlier window.
              </p>
            ) : (
              <div className="cp-change">
                <strong>
                  {deltaSeconds === null
                    ? "Time change unavailable"
                    : sign(deltaSeconds) + duration(deltaSeconds)}
                </strong>
                <span>{sign(deltaPlays) + plays(Math.abs(deltaPlays))}</span>
              </div>
            )}
            {!week.onlyToday && (
              <p>
                Matched weekdays, seven dates apart.{" "}
                {week.inProgress
                  ? "Today is still in progress, so this recap covers completed days only. "
                  : ""}
                {deltaPlays !== null &&
                  deltaSeconds === null &&
                  "Missing durations prevent a full time comparison."}
              </p>
            )}
          </div>
          {!week.onlyToday && <WeeklyBars week={week} inspect={inspect} />}
        </div>
      </div>
      <div className="cp-stories">
        <article className="cp-card cp-new">
          <div className="cp-kicker">Biggest discovery</div>
          {discovery ? (
            <>
              <div className="cp-feature">
                <Cover image={discovery.image} />
                <div>
                  <h3>{discovery.artist}</h3>
                  <p>
                    First recorded on {date(discovery.day)} with “
                    {discovery.track}”.
                  </p>
                </div>
              </div>
              <p>
                {discovery.tied ? "Joint leader" : "Most played"} among{" "}
                {num(discovery.artists)}{" "}
                {discovery.artists === 1 ? "artist" : "artists"} first heard in
                this window.
              </p>
              <div className="cp-actions">
                <Link value={discovery.firstEvidence} inspect={inspect}>
                  First play
                </Link>
                <Link value={discovery.evidence} inspect={inspect}>
                  {plays(discovery.count)} this week
                </Link>
              </div>
            </>
          ) : (
            <>
              <h3>No new artist recorded</h3>
              <p>
                Discovery counts an artist’s first recorded play across the
                selected profiles’ complete history. Try an earlier week.
              </p>
            </>
          )}
        </article>
        <article className="cp-card cp-back">
          <div className="cp-kicker">Surprise comeback</div>
          {returning ? (
            <>
              <div className="cp-feature">
                <Cover image={returning.image} />
                <div>
                  <h3>{returning.track}</h3>
                  <p>
                    {returning.artist} · {num(returning.gap)} days between
                    recorded plays
                  </p>
                </div>
              </div>
              <p>
                Last heard on {date(returning.priorDay)}, back on{" "}
                {date(returning.returnDay)}.
              </p>
              <div className="cp-actions">
                <Link value={returning.priorEvidence} inspect={inspect}>
                  {plays(returning.priorCount)} before
                </Link>
                <Link value={returning.renewedEvidence} inspect={inspect}>
                  {plays(returning.renewed)} on return
                </Link>
                <Link value={returning.evidence} inspect={inspect}>
                  See the gap
                </Link>
              </div>
            </>
          ) : (
            <>
              <h3>No comeback this week</h3>
              <p>
                This story needs two earlier plays of a song, 90 days between
                recorded plays, then a return and at least one more play in the
                selected week.
              </p>
            </>
          )}
        </article>
      </div>
    </>
  );
}

function AnniversaryView({
  data: { anniversary, asOf },
  setOptions,
  inspect,
}: Props) {
  const { anchor, dates, suggested, nonLeap } = anniversary;
  return (
    <section className="cp-anniversary">
      <div className="cp-heading">
        <div>
          <div className="cp-kicker">
            {date(anchor)} · {timeZone}
          </div>
          <h2>On this day</h2>
        </div>
        <div className="cp-picker">
          <input
            type="date"
            value={anchor}
            max={asOf}
            aria-label="Anniversary date"
            onChange={(e) => {
              if (e.target.value) setOptions({ anniversary: e.target.value });
            }}
          />
          <button
            type="button"
            className="cp-link"
            disabled={anchor === asOf}
            onClick={() => setOptions({ anniversary: "" })}
          >
            Today
          </button>
        </div>
      </div>
      <p>
        Looking back through every earlier year for {date(anchor, "short")}.
        Your profile, music, weekday and hour filters still apply.
      </p>
      {nonLeap > 0 && (
        <p>
          29 February occurred only in leap years. Skipped {nonLeap}{" "}
          {nonLeap === 1 ? "year" : "years"} without this date.
        </p>
      )}
      {!dates.some((d) => d.plays || d.seconds) && (
        <div className="cp-card">
          <h3>No earlier plays for {date(anchor, "short")}</h3>
          <p>
            {dates.some((d) => d.available)
              ? "Try another date or remove a filter."
              : "This date falls outside the available history in earlier years."}
          </p>
          {suggested && (
            <div>
              <button
                type="button"
                className="cp-link"
                onClick={() => setOptions({ anniversary: suggested })}
              >
                Try {date(suggested)} with recorded history
              </button>
            </div>
          )}
        </div>
      )}
      <div className="cp-stories">
        {dates.map((day) => (
          <article key={day.day} className="cp-card">
            <div className="cp-kicker">
              {date(day.day)} · {measured(day)}
            </div>
            {day.album && day.track ? (
              <>
                <div className="cp-feature">
                  <Cover image={day.album.image} />
                  <div>
                    <small>
                      {day.album.tied ? "Joint top album" : "Top album"}
                    </small>
                    <h3>{day.album.title}</h3>
                    <p>{day.album.artist}</p>
                    <Link value={day.album.evidence} inspect={inspect}>
                      {plays(day.album.count)}
                    </Link>
                  </div>
                </div>
                <div>
                  <small>
                    {day.track.tied ? "Joint top track" : "Top track"}
                  </small>
                  <p>
                    {day.track.title} · {day.track.artist}
                  </p>
                  <Link value={day.track.evidence} inspect={inspect}>
                    {plays(day.track.count)}
                  </Link>
                </div>
                {day.known !== day.plays && (
                  <p>{count(day.plays - day.known, "missing duration")}.</p>
                )}
                <div>
                  <Link value={day.evidence} inspect={inspect}>
                    Open {plays(day.plays)} in order
                    {day.continued > 0 && " plus tracks already playing"}
                  </Link>
                </div>
              </>
            ) : day.continued > 0 ? (
              <Link value={day.evidence} inspect={inspect}>
                See tracks already playing at the start of this day
              </Link>
            ) : (
              <p>
                {day.available
                  ? "No matching plays recorded."
                  : "Earlier than the available history."}
              </p>
            )}
            {day.available && day.late.length > 0 && (
              <p>History starts later for {day.late.join(", ")}.</p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export default function Capsules(props: Props) {
  const {
    data: { week, coverage },
    setOptions,
    inspect,
  } = props;
  return (
    <div className="capsules">
      {week ? (
        <Sunday week={week} inspect={inspect} setOptions={setOptions} />
      ) : (
        <div className="cp-card">
          <h2>Sunday recap</h2>
          <p>No eligible dates in this period. Pick a period through today.</p>
        </div>
      )}
      <details className="cp-coverage">
        <summary>Recorded history by profile</summary>
        <p>
          These are the first and last imported plays. A gap in recorded plays
          cannot confirm silence.
        </p>
        {coverage.length ? (
          coverage.map((p) => (
            <p key={p.profile}>
              <b>{p.profile}</b> · {date(p.from)} – {date(p.to)}
            </p>
          ))
        ) : (
          <p>No imported history for this profile.</p>
        )}
      </details>
      <AnniversaryView {...props} />
    </div>
  );
}
