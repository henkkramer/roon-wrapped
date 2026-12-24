import { albumKey, dayMs, hasArtist, measures, matches } from "./core.mjs";
import { listeningSlices, mergeSlices } from "./hours.mjs";
import { knownGenre } from "./genre-review.mjs";
import { verified } from "./edition-tracks.mjs";
import { archiveCounts } from "./foundations.mjs";

export const consoleMoreOptions = [
  "panel",
  "page",
  "metric",
  "minimum",
  "dimension",
  "date",
  "order",
  "copies",
  "visitsFor",
  "visitPage",
];

const group = (rows, key) => [...Map.groupBy(rows, key).values()];
const byDay = (r) => r.day;
const byMonth = (r) => r.day.slice(0, 7);
const artist = (r) => r.artist;
const song = (r) => r.trackId;
const profile = (r) => r.profile;
const unique = (rows, key) => new Set(rows.map(key)).size;
const sum = (list) => list.reduce((a, b) => a + b, 0);
const duration = (rows) => Math.round(measures(rows).seconds * 1000) / 1000;
const compare = (a, b) => a.localeCompare(b, "en");
const proof = (ctx, label, rows) =>
  rows.length ? ctx.evidence(label, rows) : null;
const summary = (ctx, label, rows) => ({
  ...measures(rows),
  evidence: proof(ctx, label, rows),
});
const midnight = (day) => Date.parse(day + "T00:00:00Z");
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const valid = (value, list) => (list.includes(value) ? value : list[0]);
function page(items, o, format, size = 12) {
  const pages = Math.ceil(items.length / size);
  const number = Number(o.page);
  const page =
    number > 0 && number <= pages && Number.isInteger(number) ? number : 1;
  return {
    page,
    pages,
    total: items.length,
    items: items.slice((page - 1) * size, page * size).map(format),
  };
}

// Competition ranks (1, 1, 3) keep ties intact even across pages. No
// measurement is different from a measured zero and receives no time rank.
function ranks(entries, score) {
  const sorted = entries
    .filter((item) => score(item) != null)
    .sort((a, b) => score(b) - score(a));
  const result = new Map();
  let place = 0;
  sorted.forEach((v, i) => {
    if (!i || score(v) !== score(sorted[i - 1])) place = i + 1;
    result.set(v, place);
  });
  return result;
}
function chart(rows, key) {
  const grouped = group(rows, key);
  const positions = ranks(grouped, (rs) => rs.length);
  return new Map(
    grouped.map((rs) => [key(rs[0]), { rank: positions.get(rs), rows: rs }]),
  );
}
const identity = (r, key) => ({
  label: key === song ? r.track : key === artist ? r.artist : r.album,
  by: key === artist ? null : r.artist,
});
function item(ctx, rs, key, rank) {
  const name = identity(rs[0], key);
  return {
    ...name,
    rank,
    plays: rs.length,
    evidence: proof(ctx, name.label, rs),
  };
}
function charts(rows, other, key) {
  const baseline = chart(rows, key);
  const second = chart(other, key);
  const list = [];
  for (const [id, entry] of baseline) {
    const next = second.get(id);
    list.push({ ...entry, next, ...identity(entry.rows[0], key) });
  }
  return list;
}
const byRank = (a, b) => a.rank - b.rank || compare(a.label, b.label);
const byNew = (a, b) =>
  (a.next?.rank ?? Infinity) - (b.next?.rank ?? Infinity) || byRank(a, b);
function pair(ctx, entry, key) {
  const { rows, rank, next } = entry;
  return {
    ...item(ctx, rows, key, rank),
    after: next ? item(ctx, next.rows, key, next.rank) : null,
  };
}

function three(ctx, o) {
  const metric = valid(o.metric, ["plays", "time", "days", "jump"]);
  const named = ctx.rows.filter(hasArtist);
  const data = group(named, artist).map((rows) => {
    const totals = measures(rows);
    return { name: rows[0].artist, rows, ...totals, days: unique(rows, byDay) };
  });
  const plays = ranks(data, (t) => t.plays),
    time = ranks(data, (t) => (t.known ? Math.round(t.seconds * 1000) : null)),
    days = ranks(data, (t) => t.days);
  const list = data.map((t) => {
    const positions = {
      plays: plays.get(t),
      days: days.get(t),
      time: time.get(t) ?? null,
    };
    const values = Object.values(positions).filter((x) => x != null);
    const jump = Math.max(...values) - Math.min(...values);
    return { ...t, positions, jump, best: Math.min(...values) };
  });
  const biggest = (a, b) =>
    b.jump - a.jump || a.best - b.best || compare(a.name, b.name);
  const highlight = list.filter((t) => t.best <= 10).sort(biggest)[0];
  const format = ({ rows, ...t }) => ({
    ...t,
    evidence: proof(ctx, t.name, rows),
  });
  list.sort(
    metric === "jump"
      ? biggest
      : (a, b) =>
          (a.positions[metric] ?? Infinity) -
            (b.positions[metric] ?? Infinity) || compare(a.name, b.name),
  );
  return {
    metric,
    highlight: highlight ? format(highlight) : null,
    missing: named.filter((r) => r.seconds == null).length,
    ...page(list, o, format),
  };
}

// Re-ranking every track on every date would scale badly on a long history.
// Work on the frequency histogram instead. A position outside the top five
// scores zero. Each step in the top five is worth one point, including ties.
function points(hist) {
  let left = 5;
  const scores = new Map();
  for (const [n, k] of [...hist].sort((a, b) => b[0] - a[0])) {
    if (left <= 0) break;
    if (n > 0 && k > 0) {
      scores.set(n, left);
      left -= k;
    }
  }
  return scores;
}
function dayOff(ctx, o) {
  const totals = new Map(),
    hist = new Map();
  for (const rs of group(ctx.rows, song)) {
    totals.set(song(rs[0]), rs.length);
    hist.set(rs.length, (hist.get(rs.length) || 0) + 1);
  }
  const scores = points(hist);
  const dates = group(ctx.rows, byDay)
    .map((rows) => {
      const left = new Map(hist);
      const changes = group(rows, song).map((rs) => {
        const before = totals.get(song(rs[0]));
        left.set(before, left.get(before) - 1);
        return [before, before - rs.length];
      });
      const after = new Map(left);
      for (const [, n] of changes)
        if (n > 0) after.set(n, (after.get(n) ?? 0) + 1);
      const updated = points(after);
      const movement = (a, b) =>
        Math.abs((scores.get(a) ?? 0) - (updated.get(b) ?? 0));
      const impact =
        sum([...left].map(([n, k]) => k * movement(n, n))) +
        sum(changes.map(([a, b]) => movement(a, b)));
      return { day: rows[0].day, impact, plays: rows.length };
    })
    .sort((a, b) => b.impact - a.impact || compare(a.day, b.day));
  const day = dates.find((d) => d.day === o.date)?.day ?? dates[0]?.day;
  const other = ctx.rows.filter((r) => r.day !== day);
  const top = charts(ctx.rows, other, song).filter(
    (t) => t.rank <= 5 || t.next?.rank <= 5,
  );
  const order = valid(o.order, ["before", "after"]);
  top.sort(order === "before" ? byRank : byNew);
  return {
    dates,
    day,
    order,
    removed: summary(
      ctx,
      "Day left out · " + day,
      ctx.rows.filter((r) => r.day === day),
    ),
    ...page(top, o, (t) => pair(ctx, t, song)),
  };
}

function votes(ctx, o) {
  const named = ctx.rows.filter(hasArtist);
  const people = Map.groupBy(named, profile);
  const artists = group(named, artist).map((rows) => {
    const split = group(rows, profile).map((v) => ({
      person: profile(v[0]),
      plays: v.length,
      share: v.length / people.get(profile(v[0])).length,
    }));
    return {
      name: artist(rows[0]),
      plays: rows.length,
      share: rows.length / named.length,
      equal:
        Math.round((sum(split.map((t) => t.share)) / people.size) * 1e12) /
        1e12,
      split,
      rows,
    };
  });
  const rank = ranks(artists, (t) => t.plays);
  const equal = ranks(artists, (t) => t.equal);
  const list = artists.map((t) => ({
    ...t,
    rank: rank.get(t),
    adjusted: equal.get(t),
    gain: rank.get(t) - equal.get(t),
  }));
  const order = valid(o.order, ["equal", "total", "gain"]);
  const byEqual = (a, b) => a.adjusted - b.adjusted || compare(a.name, b.name);
  list.sort(
    order === "gain"
      ? (a, b) => b.gain - a.gain || byEqual(a, b)
      : order === "total"
        ? (a, b) => a.rank - b.rank || byEqual(a, b)
        : byEqual,
  );
  return {
    order,
    people: [...people.keys()].sort(compare),
    ...page(list, o, ({ rows, ...entry }) => ({
      ...entry,
      evidence: proof(ctx, entry.name, rows),
    })),
  };
}

function threshold(ctx, o) {
  const minimum =
    /^\d+$/.test(o.minimum) && Number(o.minimum) <= 120 ? Number(o.minimum) : 0;
  const missing = ctx.rows.filter((r) => r.seconds == null);
  const shorter = ctx.rows.filter(
    (r) => r.seconds != null && r.seconds < minimum,
  );
  const included = minimum
    ? ctx.rows.filter((r) => r.seconds != null && r.seconds >= minimum)
    : ctx.rows;
  const entries = charts(ctx.rows, included, song).sort(byNew);
  return {
    minimum,
    missing: summary(ctx, "No measured length", missing),
    shorter: summary(ctx, "Shorter than " + minimum + " seconds", shorter),
    kept: summary(ctx, "Qualifying plays", included),
    ...page(entries, o, (t) => pair(ctx, t, song)),
  };
}

function copies(ctx, o) {
  // Select using today's filters, then attribute exactly those play IDs to
  // their edition after song corrections but before any grouping.
  const source = new Map((ctx.editionRows || ctx.rows).map((r) => [r.id, r]));
  const before = (r) => source.get(r.id) ?? r;
  const original = (r) => albumKey(before(r));
  const editions = chart(ctx.rows, original);
  const groups = chart(ctx.rows, albumKey);
  const showCopies = o.copies === "yes";
  const numbers = new Map();
  for (const entry of groups.values()) {
    const copies = group(entry.rows, original).sort(
      (a, b) => b.length - a.length,
    );
    if (copies.length > 1)
      copies.forEach((v, i) => numbers.set(original(v[0]), i + 1));
  }
  const list = [...(showCopies ? editions : groups).values()]
    .map(({ rows, rank }) => {
      const first = showCopies ? before(rows[0]) : rows[0];
      const parts = group(rows, showCopies ? albumKey : original);
      return { rows, rank, first, parts, label: first.album };
    })
    .sort(byRank);
  const entry = (rows, first, rank) => ({
    ...identity(first, albumKey),
    copy: numbers.get(albumKey(first)),
    rank,
    plays: rows.length,
    release: first.release || null,
    day: rows[0].day,
    evidence: proof(ctx, first.album + " · " + first.artist, rows),
  });
  return {
    copies: showCopies,
    editions: editions.size,
    groups: groups.size,
    ...page(list, o, ({ rows, rank, first, parts }) => ({
      ...entry(rows, first, rank),
      parts: parts
        .map((rs) => {
          const r = rs[0];
          return showCopies
            ? entry(rs, r, groups.get(albumKey(r)).rank)
            : entry(rs, before(r), editions.get(original(r)).rank);
        })
        .sort((a, b) => b.plays - a.plays),
    })),
  };
}

function fresh(ctx, o) {
  const blocks = [],
    profiles = [];
  for (const rows of group(ctx.rows, profile)) {
    const name = profile(rows[0]);
    const start = blocks.length;
    for (let i = 0; i + 100 <= rows.length; i += 100) {
      const part = rows.slice(i, i + 100);
      blocks.push({
        profile: name,
        index: i / 100 + 1,
        rows: part,
        distinct: unique(part, song),
        first: part[0].day,
        last: part[99].day,
      });
    }
    const mine = blocks.slice(start);
    profiles.push({
      name,
      blocks: mine.length,
      remainder: rows.length % 100,
      mean: mine.length ? sum(mine.map((b) => b.distinct)) / mine.length : null,
    });
  }
  const order = valid(o.order, ["repeat", "index", "fresh"]);
  blocks.sort(
    (a, b) =>
      (order === "index"
        ? 0
        : order === "repeat"
          ? a.distinct - b.distinct
          : b.distinct - a.distinct) ||
      a.index - b.index ||
      compare(a.profile, b.profile),
  );
  return {
    order,
    profiles,
    ...page(blocks, o, ({ rows, ...b }) => ({
      ...b,
      evidence: proof(ctx, b.profile + " · Block " + b.index, rows),
      repeats: [...chart(rows, song).values()]
        .filter((t) => t.rows.length > 1)
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 5)
        .map((t) => item(ctx, t.rows, song, t.rank)),
    })),
  };
}

function historyFilters(ctx) {
  const { year, month, from, to, atlasDay, atlasWeek, week, ...filters } =
    ctx.filters;
  return filters;
}
function slices(ctx, filters = ctx.filters) {
  return listeningSlices({ rows: ctx.all, asOf: ctx.asOf }, filters);
}
const dated = (rows) => ({
  day: rows[0].day,
  seconds: duration(rows),
  rows,
});

function bigDay(ctx, o) {
  const selected = group(slices(ctx), byDay)
    .map(dated)
    .filter((t) => t.seconds > 0)
    .reverse();
  const day = selected.find((t) => t.day === o.date) ?? selected[0];
  if (!day) return { dates: [], day: null };
  const source = slices(ctx, {
    ...historyFilters(ctx),
    weekday: String(day.rows[0].weekday),
  });
  const all = group(source, byDay)
    .map(dated)
    .filter((t) => t.seconds > 0);
  const other = all.filter((t) => t.day !== day.day);
  const more = other.filter((t) => t.seconds > day.seconds).length;
  const tied = other.filter((t) => t.seconds === day.seconds).length;
  other.sort(
    (a, b) =>
      Math.abs(day.seconds - a.seconds) - Math.abs(day.seconds - b.seconds) ||
      compare(b.day, a.day),
  );
  const entry = (t) => ({
    day: t.day,
    seconds: t.seconds,
    evidence: proof(ctx, "Listening time · " + t.day, mergeSlices(t.rows)),
  });
  return {
    day: entry(day),
    dates: selected.map((t) => t.day),
    total: all.length,
    more,
    tied,
    closest: other.slice(0, 8).map(entry),
    missing: source.filter((r) => r.seconds == null).length,
    from: all[0].day,
    to: all.at(-1).day,
  };
}

function halfway(ctx) {
  const filters = historyFilters(ctx);
  const rows = ctx.history.filter((r) => matches(r, filters));
  const timed = Map.groupBy(slices(ctx, filters), (r) => r.year);
  const plays = Map.groupBy(rows, (r) => r.year);
  const allYears = [...new Set([...timed.keys(), ...plays.keys()])].sort(
    (a, b) => b - a,
  );
  function point(list, score, total, label) {
    if (!total) return null;
    let n = 0;
    // Hour slices of parallel profiles can cross midnight out of order.
    // Group by local day before finding the crossing and show the whole day.
    const days = Map.groupBy(list, byDay);
    for (const day of [...days.keys()].sort()) {
      const rows = days.get(day);
      n += sum(rows.map(score));
      if (n * 2 >= total - 1e-6)
        return {
          day,
          evidence: proof(ctx, label + " · " + day, mergeSlices(rows)),
        };
    }
    return null;
  }
  return {
    years: allYears.map((year) => {
      const played = plays.get(year) || [];
      const clock = timed.get(year) || [];
      const artists = group(played.filter(hasArtist), artist).map(
        (rs) => rs[0],
      );
      const seconds = duration(clock);
      return {
        year,
        seconds,
        plays: played.length,
        artists: artists.length,
        missing: played.filter((r) => r.seconds == null).length,
        partial:
          ctx.history[0].day > year + "-01-01" || ctx.asOf <= year + "-12-31",
        time: point(
          clock,
          (r) => r.seconds || 0,
          seconds,
          "Half of measured time",
        ),
        count: point(played, () => 1, played.length, "Half of plays"),
        unique: point(
          artists,
          () => 1,
          artists.length,
          "Half of distinct artists",
        ),
      };
    }),
  };
}

function fifty(ctx, o) {
  const months = group(ctx.rows, byMonth)
    .reverse()
    .map((rows) => {
      const label = byMonth(rows[0]);
      const seen = new Set(),
        curve = [];
      let seconds = 0,
        missing = 0;
      for (const r of rows) {
        if (hasArtist(r) && !seen.has(artist(r))) {
          seen.add(artist(r));
          if (seen.size <= 50) curve.push({ at: seconds, row: r, missing });
        }
        if (r.seconds == null) missing++;
        else seconds += r.seconds;
      }
      const first = label + "-01";
      const end = iso(
        Date.UTC(Number(label.slice(0, 4)), Number(label.slice(5)), 0),
      );
      return {
        label,
        rows,
        curve,
        artists: seen.size,
        seconds,
        missing,
        partial:
          first < ctx.from ||
          first < ctx.history[0].day ||
          end >= ctx.asOf ||
          end > ctx.to,
      };
    });
  return {
    reached: months.filter((m) => m.artists >= 50).length,
    ...page(months, o, ({ rows, curve, ...t }) => {
      const mark = curve[49];
      return {
        ...t,
        curve: curve.map((x) => x.at),
        evidence: proof(ctx, t.label, rows),
        target: mark
          ? {
              artist: artist(mark.row),
              day: mark.row.day,
              seconds: mark.at,
              missing: mark.missing,
              evidence: proof(ctx, "Artist 50 · " + t.label, [mark.row]),
            }
          : null,
      };
    }),
  };
}

function median(values) {
  const nums = values.slice().sort((a, b) => a - b);
  const n = nums.length;
  return (nums[Math.floor(n / 2)] + nums[Math.floor((n - 1) / 2)]) / 2;
}
function typical(ctx, o) {
  const edges = ctx.history[0]?.day;
  const full = group(slices(ctx), (r) => r.weekStart)
    .map((rows) => {
      const week = rows[0].weekStart;
      const end = iso(midnight(week) + 6 * dayMs);
      const seconds = duration(rows);
      if (
        week < ctx.from ||
        week < edges ||
        end > ctx.to ||
        end >= ctx.asOf ||
        !seconds
      )
        return null;
      return {
        week,
        seconds,
        days: unique(rows, byDay),
        artists: unique(rows.filter(hasArtist), artist),
        rows,
      };
    })
    .filter(Boolean);
  if (!full.length) return { middle: null };
  const fields = ["seconds", "days", "artists"];
  const middle = Object.fromEntries(
    fields.map((k) => [k, median(full.map((w) => w[k]))]),
  );
  for (const w of full)
    w.score = sum(
      fields.map((k) => Math.abs(w[k] - middle[k]) / Math.max(1, middle[k])),
    );
  full.sort((a, b) => a.score - b.score || compare(a.week, b.week));
  const busiest = full.reduce((a, b) => (b.seconds > a.seconds ? b : a));
  const entry = ({ rows, ...w }) => ({
    ...w,
    evidence: proof(ctx, "Week of " + w.week, mergeSlices(rows)),
  });
  return {
    middle,
    busiest: entry(busiest),
    typical: entry(full[0]),
    typicalTies: full.filter((w) => w.score === full[0].score).length,
    busiestTies: full.filter((w) => w.seconds === busiest.seconds).length,
    ...page(full, o, entry),
  };
}

function genreRace(ctx, o) {
  const rows = slices(ctx);
  const genres = group(
    rows.filter((r) => knownGenre(r.genre)),
    (r) => r.genre,
  )
    .map((rs) => ({
      label: rs[0].genre,
      seconds: duration(rs),
      rows: rs,
    }))
    .filter((g) => g.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds || compare(a.label, b.label));
  const unknown = rows.filter((r) => !knownGenre(r.genre));
  const albums = group(unknown, albumKey)
    .map((rs) => ({ rows: rs, seconds: duration(rs) }))
    .sort((a, b) => b.seconds - a.seconds);
  return {
    missing: rows.filter((r) => r.seconds == null).length,
    unknown: {
      seconds: duration(unknown),
      evidence: proof(ctx, "Missing genre", mergeSlices(unknown)),
    },
    leaders: genres.slice(0, 2).map(({ label, seconds, rows }) => ({
      label,
      seconds,
      evidence: proof(ctx, label, mergeSlices(rows)),
    })),
    tied: genres.filter((t) => t.seconds === genres[0].seconds).length,
    ...page(albums, o, ({ rows, seconds }) => ({
      ...identity(rows[0], albumKey),
      seconds,
      evidence: proof(ctx, rows[0].album, mergeSlices(rows)),
    })),
  };
}

function gaps(ctx, o) {
  const missing = ctx.rows.filter((r) => r.seconds == null);
  const list = group(ctx.rows, (r) =>
    JSON.stringify([byMonth(r), profile(r)]),
  ).map((rows) => ({
    label: byMonth(rows[0]),
    profile: profile(rows[0]),
    rows,
    missing: rows.filter((r) => r.seconds == null),
  }));
  const order = valid(o.order, ["missing", "recent"]);
  list.sort(
    (a, b) =>
      (order === "missing" ? b.missing.length - a.missing.length : 0) ||
      compare(b.label, a.label) ||
      compare(a.profile, b.profile),
  );
  return {
    order,
    all: summary(ctx, "All plays", ctx.rows),
    missing: summary(ctx, "Plays without durations", missing),
    ...page(list, o, ({ label, profile, rows, missing }) => ({
      label,
      profile,
      ...summary(ctx, profile + " · " + label, rows),
      gaps: proof(ctx, "Unmeasured · " + profile + " · " + label, missing),
    })),
  };
}

function archive(ctx, o) {
  const dimension = valid(o.dimension, ["songs", "albums", "artists"]);
  const key =
    dimension === "songs" ? song : dimension === "albums" ? albumKey : artist;
  const rows = key === artist ? ctx.rows.filter(hasArtist) : ctx.rows;
  const archived = rows.filter((r) => r.archived);
  const saved = archiveCounts(archived, ctx.evidence);
  const order = valid(o.order, ["all", "without", "rescued"]);
  let list = charts(
    rows,
    rows.filter((r) => !r.archived),
    key,
  );
  const rescued = list.filter((t) => !t.next);
  if (order === "rescued") list = rescued;
  list.sort(order === "without" ? byNew : byRank);
  return {
    dimension,
    order,
    rescued: rescued.length,
    archive: summary(ctx, "Archived plays", archived),
    relinked: { plays: saved.relinked, evidence: saved.relinkedEvidence },
    corrected: { plays: saved.grouped ?? 0, evidence: saved.groupedEvidence },
    original: {
      plays: archived.length - saved.relinked - (saved.grouped ?? 0),
      evidence: saved.originalEvidence,
    },
    ...page(list, o, (t) => pair(ctx, t, key)),
  };
}

function waiting(ctx, o) {
  const scope = new Set(ctx.rows);
  const pending = new Map();
  const unlinked = (r) => !r.albumId || r.albumId.startsWith("wrapped:");
  for (const rows of group(ctx.rows, (r) => r.albumId)) {
    const id = rows[0].albumId;
    if (unlinked(rows[0]) || verified(ctx.tracklists.get(id))) continue;
    pending.set(id, { rows, visits: [] });
  }
  for (const s of ctx.sessions) {
    const hits = s.rows.filter((r) => pending.has(r.albumId) && scope.has(r));
    for (const rs of group(hits, (r) => r.albumId))
      pending.get(rs[0].albumId).visits.push(rs);
  }
  const albums = [...pending.values()].sort(
    (a, b) =>
      b.visits.length - a.visits.length ||
      b.rows.length - a.rows.length ||
      compare(a.rows[0].album, b.rows[0].album),
  );
  return {
    unlinked: summary(ctx, "No album identifier", ctx.rows.filter(unlinked)),
    ...page(albums, o, ({ rows, visits }) => ({
      ...identity(rows[0], albumKey),
      plays: rows.length,
      evidence: proof(ctx, rows[0].album + " · Waiting for a tracklist", rows),
      albumId: rows[0].albumId,
      visits: page(
        visits,
        { page: o.visitsFor === rows[0].albumId ? o.visitPage : 1 },
        (rs) => ({
          profile: rs[0].profile,
          at: rs[0].at,
          tracks: unique(rs, song),
          ...summary(ctx, rs[0].album + " · " + rs[0].profile, rs),
        }),
        20,
      ),
    })),
  };
}

const analyses = [
  three,
  dayOff,
  votes,
  threshold,
  copies,
  fresh,
  bigDay,
  halfway,
  fifty,
  typical,
  genreRace,
  gaps,
  archive,
  waiting,
];
export function consoleMore(ctx, o = {}) {
  const panel = Number(o.panel);
  if (!Number.isInteger(panel) || panel < 127 || panel > 140)
    return { panel: 127, ...three(ctx, o) };
  return { panel, ...analyses[panel - 127](ctx, o) };
}
