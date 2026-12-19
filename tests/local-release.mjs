// Optional smoke check for an installed dashboard. It contacts only the
// specified HTTP origin, never Roon, PostgreSQL, or a redirect destination.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

class ChangedSnapshot extends Error {}

// Measured live durations can include milliseconds. Regrouping them by hour,
// genre or artist changes the order of floating point additions.
function sameDuration(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.001);
}

async function verify(base, request) {
  let revision;
  async function get(view, params = {}) {
    const url = new URL(view ? "/api/insights" : "/api/report", base);
    url.search = new URLSearchParams({
      year: "all",
      ...params,
      ...(view && { view }),
    });
    const response = await request(url, {
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.ok(data.revision);
    if (revision && revision !== data.revision) throw new ChangedSnapshot();
    revision = data.revision;
    return data;
  }

  const summary = await get("", { tab: "Wrapped", format: "dashboard" });
  assert.ok(["demo", "live"].includes(summary.mode));
  assert.ok(Number.isInteger(summary.count) && summary.count >= 0);
  assert.equal(summary.count, summary.allTime);
  const year = summary.asOf.slice(0, 4);
  const current =
    summary.periods.year.find((r) => String(r.year) === year)?.plays ?? 0;

  async function view(name, params = {}) {
    const result = await get(name, params);
    assert.equal(result.plugin, name);
    assert.equal(result.mode, summary.mode);
    assert.equal(result.timeZone, summary.timeZone);
    assert.equal(result.scope.allTime, summary.count);
    assert.equal(
      result.scope.plays,
      params.year === year ? current : summary.count,
    );
    return result.result;
  }
  const counts = await view("counts", { year });
  assert.equal(counts.visible, current);
  assert.equal(
    counts.stages.reduce((n, r) => n + r.removed, current),
    summary.count,
  );
  for (const rows of [counts.byYear, counts.byProfile]) {
    assert.equal(
      rows.reduce((n, r) => n + r.visible, 0),
      current,
    );
    assert.equal(
      rows.reduce((n, r) => n + r.total, 0),
      summary.count,
    );
  }

  const age = await view("age");
  assert.equal(age.value, summary.stories.age?.value ?? null);
  assert.equal(age.count + age.excluded, summary.count);
  const firsts = await view("firsts");
  assert.equal(firsts.plays, summary.count);
  const session = firsts.openers.ranking[0]?.sessions[0];
  const first = firsts.months.find((m) => m.first)?.first;
  if (summary.count) {
    assert.ok(first?.evidence);
    const { proof } = await get("firsts", {
      inspect: session?.evidence ?? first.evidence,
    });
    assert.equal(proof.plays, session?.plays ?? 1);
    assert.equal(proof.rows[0].at, session?.start ?? first.at);
    assert.ok(
      proof.rows.every(
        (r) => r.profile === (session?.profile ?? first.profile),
      ),
    );
  }
  const stories = await view("stories");
  if (summary.count)
    assert.ok(stories.cards.length > 0 && stories.cards.length <= 10);
  else assert.equal(stories.cards.length, 0);
  assert.equal(stories.original.plays, summary.count);
  assert.equal(stories.original.age.value, age.value);
  for (const panel of ["change", "wheels", "race", "genres", "typical"]) {
    const result = await view("trends", { "opt.panel": panel, year });
    assert.equal(result.panel, panel);
    const [a, b] = result.sides;
    assert.equal(b.plays, current);
    if (panel === "change" && result.difference !== null)
      sameDuration(
        result.steps.reduce((n, r) => n + r.delta, a.seconds),
        b.seconds,
      );
    if (panel === "wheels")
      sameDuration(
        result.clocks[1].reduce((n, r) => n + r.seconds, 0),
        b.seconds,
      );
    if (panel === "genres")
      sameDuration(
        result.currents[1]
          .flatMap((m) => m.bands)
          .reduce((n, r) => n + r.seconds, 0),
        b.seconds,
      );
    if (panel === "race" && current)
      assert.ok(result.races[1].some((m) => m.top.length || m.excluded));
    if (panel === "typical")
      assert.equal(
        result.days[1].slice(0, 7).reduce((n, r) => n + r.dates, 0),
        result.days[1][7].dates + result.days[1][8].dates,
      );
  }
  for (const panel of [
    "calendar",
    "artist",
    "forgotten",
    "discoveries",
    "journeys",
  ]) {
    const result = await view("records", { "opt.panel": panel });
    assert.equal(result.panel, panel);
    if (panel === "calendar" && summary.count)
      assert.ok(result.calendar.days.some((d) => d.state === "played"));
    if (panel === "forgotten")
      assert.ok(
        result.forgotten.items.every(
          (t) => t.last <= result.forgotten.threshold,
        ),
      );
    if (panel === "discoveries")
      assert.ok(
        result.discoveries.cohorts.every(
          (c) => c.known + c.pending === c.total,
        ),
      );
    if (panel === "journeys" && result.journeys.journey) {
      const album = result.journeys.journey;
      assert.equal(album.tracks.length, album.expected);
      assert.ok(album.heard <= album.expected);
    }
  }
  const studio = await view("studio");
  assert.deepEqual(
    studio.tracks.map((t) => t.value),
    summary.ranked.trackId.slice(0, 5).map((t) => t.value),
  );
  sameDuration(studio.seconds, summary.seconds);
  const capsules = await view("capsules");
  assert.equal(capsules.anniversary.anchor, summary.asOf);
  return summary.mode;
}

export async function smokeDashboard(origin, request = fetch) {
  const base = new URL(origin);
  if (
    !["https:", "http:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.hash ||
    base.search
  )
    throw new Error("Provide an HTTP(S) origin without credentials or path.");
  try {
    return await verify(base, request);
  } catch (error) {
    // The collector can replace a snapshot while a long smoke check is running.
    if (error instanceof ChangedSnapshot) return verify(base, request);
    throw error;
  }
}

const fromCompose = process.argv[1] === "-" && import.meta.main;
if (
  fromCompose ||
  (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
) {
  try {
    const mode = await smokeDashboard(
      (!fromCompose && process.env.DASHBOARD_URL) || "http://127.0.0.1:3120",
    );
    if (fromCompose) assert.equal(mode, process.argv[2]);
    console.log("Dashboard smoke checks passed (" + mode + " mode).");
  } catch (error) {
    // Keep hostnames, response data and listening history out of shared logs.
    console.error(
      error instanceof ChangedSnapshot
        ? "Listening data changed during both checks. Try again after import."
        : error instanceof assert.AssertionError
          ? "Dashboard checks failed. Check the service version and data consistency."
          : "Cannot verify the dashboard. Check DASHBOARD_URL and service availability.",
    );
    process.exitCode = 1;
  }
}
