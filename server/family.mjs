import { createHash } from "node:crypto";
import { albumKey, dayMs, hasArtist, hasRelease } from "./core.mjs";

export const familyOptions = ["panel", "deal", "chartYear", "scrapDay"];
const days = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const games = { truths, sleeve, mystery, higher };
const maxRounds = 6;
const hash = (value) =>
  // Evidence keys change with each import, even when the questions stay
  // identical. Keep an in-progress game's answers and score in that case.
  createHash("sha256")
    .update(JSON.stringify(value, (k, v) => (k === "evidence" ? undefined : v)))
    .digest("hex")
    .slice(0, 16);

// Draw a repeatable deck. Opening an evidence dialog reruns the same query.
// A new deal changes the seed without changing any dashboard filters.
function dealer(key) {
  let n = parseInt(hash(key).slice(0, 8), 16);
  return (list) => {
    const pool = [...list];
    for (let i = pool.length - 1; i > 0; i--) {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      const j = Math.floor((n / 4294967296) * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool;
  };
}

function truths(ctx, shuffle) {
  const facts = [];
  // Compare like units. Reverse a strict inequality for the false statement,
  // never turn a tied count or an artist with a missing name into a question.
  function compare(a, b, x, y, genre = false) {
    if (!x.length || !y.length || x.length === y.length || a === b) return;
    facts.push((lie) => {
      const first = lie ? x.length < y.length : x.length > y.length;
      const [left, right] = first ? [a, b] : [b, a];
      const [m, n] = first ? [x, y] : [y, x];
      return {
        label: left + " had more plays than " + right + ".",
        genre,
        feedback:
          (lie ? "Actually, " : "") +
          left +
          " had " +
          m.length +
          (m.length === 1 ? " play. " : " plays. ") +
          right +
          " had " +
          n.length +
          ".",
        evidence: ctx.evidence(left + " and " + right, [...m, ...n]),
      };
    });
  }
  const split = (rows, key, label, genre = false) => {
    const groups = [...Map.groupBy(rows, key)]
      .filter(([k]) => k && k !== "Unknown")
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 12);
    const pairs = shuffle(groups);
    for (let i = 1; i < pairs.length; i += 2) {
      const [[a, x], [b, y]] = pairs.slice(i - 1, i + 1);
      compare(label(a), label(b), x, y, genre);
    }
  };
  split(
    ctx.rows.filter(hasArtist),
    (r) => r.artist,
    (x) => x,
  );
  split(
    ctx.rows,
    (r) => r.genre,
    (x) => x,
    true,
  );
  // Mix in household rituals, comparing a single weekday with the whole
  // weekend for the same genre over exactly the selected dates.
  const styles = [...Map.groupBy(ctx.rows, (r) => r.genre)]
    .filter(([name]) => name && name !== "Unknown")
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6);
  for (const [name, rows] of shuffle(styles).slice(0, 3)) {
    const weekday = shuffle([0, 1, 2, 3, 4]).find((i) =>
      rows.some((r) => r.weekday === i),
    );
    if (weekday == null) continue;
    compare(
      name + " on " + days[weekday] + "s",
      name + " on weekends",
      rows.filter((r) => r.weekday === weekday),
      rows.filter((r) => r.weekday >= 5),
      true,
    );
  }
  split(
    ctx.rows.filter(hasRelease),
    (r) => Math.floor(r.release / 10) * 10,
    (x) => "The " + x + "s",
  );
  split(
    ctx.rows,
    (r) => days[r.weekday] + "s",
    (x) => x,
  );
  split(
    ctx.rows,
    (r) =>
      r.hour < 6
        ? "Midnight to 6 am"
        : r.hour < 12
          ? "6 am to noon"
          : r.hour < 18
            ? "Noon to 6 pm"
            : "6 pm to midnight",
    (x) => x,
  );
  // A different kind of fact gives the game a second source of questions
  // even when a selection contains just a handful of distinct albums.
  const songs = [
    ...Map.groupBy(ctx.rows.filter(hasArtist), (r) =>
      JSON.stringify([r.track, r.artist]),
    ).values(),
  ]
    .sort((a, b) => b.length - a.length)
    .slice(0, 16);
  for (const rows of shuffle(songs).slice(
    0,
    Math.max(3, Math.floor(facts.length / 2)),
  )) {
    const name = "“" + rows[0].track + "” by " + rows[0].artist;
    const count = new Set(rows.map((r) => r.day)).size;
    const delta = count > 1 ? shuffle([-1, 1])[0] : 1;
    facts.push((lie) => {
      const shown = count + (lie ? delta : 0);
      return {
        label:
          name +
          " played on " +
          shown +
          (shown === 1 ? " day." : " different days."),
        feedback:
          count +
          " listening " +
          (count === 1 ? "day" : "days") +
          " · " +
          rows.length +
          (rows.length === 1 ? " play" : " plays"),
        evidence: ctx.evidence(name, rows),
      };
    });
  }
  const deck = shuffle(facts);
  const rounds = [];
  while (deck.length >= 3 && rounds.length < maxRounds) {
    const answer = shuffle([0, 1, 2])[0];
    rounds.push({
      answer,
      choices: deck.splice(0, 3).map((question, i) => question(i === answer)),
    });
  }
  return rounds;
}

function albums(ctx) {
  return [...Map.groupBy(ctx.rows, albumKey).values()]
    .filter((rows) => rows[0].album && rows[0].album !== "Unknown album")
    .map((rows) => ({
      label: rows[0].album,
      detail: rows[0].artist,
      image:
        rows.find((r) => r.image && ctx.artKeys?.has(r.image))?.image || null,
      count: rows.length,
      rows,
    }));
}
function record(ctx, { rows, ...record }) {
  return { ...record, evidence: ctx.evidence(record.label, rows) };
}
function sleeve(ctx, shuffle) {
  const covers = albums(ctx).filter((a) => a.image);
  // Omit ambiguous artwork. A shared cover can otherwise represent multiple albums.
  const unique = [...Map.groupBy(covers, (a) => a.image).values()]
    .filter((group) => new Set(group.map((a) => a.label)).size === 1)
    .map((group) => group[0]);
  // Draw from the 60 most familiar titles. Count distinct days first so
  // hearing a long album once does not crowd out a shorter favourite.
  const familiar = unique
    .map((a) => ({ ...a, days: new Set(a.rows.map((r) => r.day)).size }))
    .sort((a, b) => b.days - a.days || b.count - a.count);
  const titles = shuffle(
    [...Map.groupBy(familiar, (a) => a.label).values()]
      .slice(0, 60)
      .map((group) => group[0]),
  );
  if (titles.length < 2) return [];
  return titles.slice(0, maxRounds).map((target) => {
    const others = shuffle(titles.filter((a) => a !== target)).slice(0, 3);
    const choices = shuffle([target, ...others]);
    return {
      image: target.image,
      answer: choices.indexOf(target),
      choices: choices.map((a) => ({ label: a.label })),
      evidence: ctx.evidence(target.label, target.rows),
      tiles: shuffle(Array.from({ length: 16 }, (_, i) => i)),
    };
  });
}

function mystery(ctx, shuffle) {
  const songKey = (r) => JSON.stringify([r.track, r.artist]);
  const dates = [...Map.groupBy(ctx.rows, (r) => r.day)]
    .map(([day, rows]) => ({ day, rows, songs: Map.groupBy(rows, songKey) }))
    .filter((d) => d.songs.size >= 5);
  if (dates.length < 2) return [];
  // Always choose at least one distinguishing clue. Dates with identical
  // playlists cannot serve as decoys even if one has more repetitions.
  const frequency = new Map();
  for (const d of dates) {
    for (const key of d.songs.keys())
      frequency.set(key, (frequency.get(key) ?? 0) + 1);
  }
  const deck = shuffle(dates);
  const rounds = [];
  for (const target of deck) {
    const candidates = shuffle(target.songs.keys());
    const distinctive = candidates.find(
      (key) => frequency.get(key) < dates.length,
    );
    if (!distinctive) continue;
    const clues = [
      distinctive,
      ...candidates.filter((key) => key !== distinctive).slice(0, 4),
    ];
    // Dates containing every clue would also be valid answers.
    const options = deck.filter(
      (d) => d !== target && clues.some((k) => !d.songs.has(k)),
    );
    if (!options.length) continue;
    const choices = shuffle([target, ...shuffle(options).slice(0, 3)]);
    const rows = clues
      .map((k) => target.songs.get(k)[0])
      .sort((a, b) => a.ms - b.ms);
    rounds.push({
      answer: choices.indexOf(target),
      choices: choices.map((d) => ({ label: d.day })),
      tracks: rows.map((r) => ({ label: r.track, detail: r.artist })),
      evidence: ctx.evidence("Soundtrack · " + target.day, target.rows),
    });
    if (rounds.length === maxRounds) break;
  }
  return rounds;
}

function higher(ctx, shuffle) {
  const pool = shuffle(albums(ctx));
  const groups = Map.groupBy(pool, (a) => a.count);
  if (groups.size < 2) return [];
  // Start with a clear difference and work towards tighter calls. Choose
  // independent pairs to avoid painting a player into a one-way ladder.
  const counts = shuffle(groups.keys());
  const pairs = [];
  const used = new Set();
  for (let i = 0; i < pool.length && pairs.length < 48; i++) {
    const a = pool[i];
    const other = counts.find((x) => x !== a.count);
    counts.push(counts.shift());
    const candidates = groups.get(other);
    const b = candidates.pop();
    candidates.unshift(b);
    const key = JSON.stringify(
      [albumKey(a.rows[0]), albumKey(b.rows[0])].sort(),
    );
    if (used.has(key) || (a.label === b.label && a.detail === b.detail))
      continue;
    used.add(key);
    pairs.push(shuffle([a, b]));
  }
  const gap = ([a, b]) => Math.abs(a.count - b.count);
  // Sample the whole range rather than keeping only the widest gaps.
  const sorted = pairs.sort((a, b) => gap(b) - gap(a));
  const size = Math.min(sorted.length, maxRounds);
  return Array.from({ length: size }, (_, i) => {
    const [a, b] =
      sorted[Math.round((i * (sorted.length - 1)) / Math.max(size - 1, 1))];
    return {
      pair: [record(ctx, a), record(ctx, b)],
      answer: b.count > a.count ? 0 : 1,
      choices: [{ label: "Higher ↑" }, { label: "Lower ↓" }],
    };
  });
}
function trophies(ctx) {
  function contest(title, description, unit, eligible, measure) {
    const contenders = Map.groupBy(ctx.rows.filter(eligible), (r) =>
      JSON.stringify([r.profile, r.day]),
    );
    // First crossing wins. Keep the exact play that broke the previous
    // best, rather than assigning a whole day's tally to its first play.
    const marks = [];
    for (const rows of contenders.values()) {
      const tally = measure();
      let previous = 0;
      rows.forEach((r, index) => {
        const score = tally(r);
        if (score > previous) marks.push({ r, score, rows, index });
        previous = score;
      });
    }
    const records = [];
    let best = 0;
    // A timestamp cannot tell us which profile got there first. Share a
    // simultaneous record, keeping the previous holder on later equal scores.
    const times = Map.groupBy(
      marks.sort((a, b) => a.r.ms - b.r.ms),
      (m) => m.r.ms,
    );
    for (const sameTime of times.values()) {
      const score = sameTime.reduce((top, m) => Math.max(top, m.score), 0);
      if (score <= best) continue;
      const leaders = sameTime.filter((m) => m.score === score);
      const profile = leaders
        .map((m) => m.r.profile)
        .sort()
        .join(" & ");
      const r = leaders[0].r;
      records.push({
        profile,
        at: r.at,
        score,
        evidence: ctx.evidence(
          title + " · " + profile + " · " + r.day,
          leaders.flatMap((m) => m.rows.slice(0, m.index + 1)),
        ),
      });
      best = score;
    }
    return { title, description, unit, records: records.reverse() };
  }
  const distinct = (key) => () => {
    const values = new Set();
    return (r) => values.add(r[key]).size;
  };
  return [
    contest(
      "Time traveller",
      "Biggest gap between release years in one evening, from 6 pm to midnight.",
      "years",
      (r) => r.hour >= 18 && hasRelease(r),
      () => {
        let lo = Infinity,
          hi = -Infinity;
        return (r) => {
          lo = Math.min(lo, r.release);
          hi = Math.max(hi, r.release);
          return hi - lo;
        };
      },
    ),
    contest(
      "Festival director",
      "Most different artists played on one day.",
      "artists",
      hasArtist,
      distinct("artist"),
    ),
    contest(
      "Genre explorer",
      "Most primary genres heard in one day.",
      "genres",
      (r) => !!r.genre && r.genre !== "Unknown",
      distinct("genre"),
    ),
    contest(
      "Around the clock",
      "Most different clock hours with a play starting on one day.",
      "hours",
      () => true,
      distinct("hour"),
    ),
  ];
}

function chart(ctx, options) {
  // A single household ballot always covers the entire calendar year.
  const years = [
    ...new Set([Number(ctx.asOf.slice(0, 4)), ...ctx.all.map((r) => r.year)]),
  ].sort((a, b) => b - a);
  const preferred = [
    options.chartYear,
    ctx.filters.year,
    ctx.to.slice(0, 4),
  ].map(Number);
  const year = preferred.find((y) => years.includes(y)) ?? years[0];
  const yearRows = ctx.all.filter((r) => r.year === year);
  const songs = [...Map.groupBy(yearRows, (r) => r.trackId).values()]
    .map((rows) => ({
      trackId: rows[0].trackId,
      label: rows[0].track,
      detail: rows[0].artist,
      album: rows[0].album,
      count: rows.length,
      evidence: ctx.evidence(rows[0].track + " · " + year, rows),
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return {
    year: String(year),
    years: years.map(String),
    profiles: [...ctx.indexes.profile.keys()].sort(),
    songs,
  };
}

function scrapbook(ctx, options) {
  const validDay =
    options.scrapDay &&
    /^\d{4}-\d{2}-\d{2}$/.test(options.scrapDay) &&
    options.scrapDay >= ctx.from &&
    options.scrapDay <= ctx.to &&
    Number.isFinite(Date.parse(options.scrapDay)) &&
    new Date(options.scrapDay).toISOString().slice(0, 10) === options.scrapDay;
  const day = validDay ? options.scrapDay : ctx.rows.at(-1)?.day || ctx.to;
  const rows = ctx.rows.filter((r) => r.day === day);
  const attachments = [];
  for (const kind of ["album", "song"]) {
    for (const [id, plays] of Map.groupBy(
      rows,
      kind === "album" ? albumKey : (r) => r.trackId,
    )) {
      const r = plays[0],
        label = kind === "album" ? r.album : r.track;
      attachments.push({
        id,
        kind,
        label,
        detail: r.artist,
        evidence: ctx.evidence(label + " · " + day, plays),
      });
    }
  }
  const days = [...new Set(ctx.rows.map((r) => r.day))];
  const around = ctx.rows.filter(
    (r) => Math.abs(Date.parse(r.day) - Date.parse(day)) <= dayMs,
  );
  return {
    day,
    from: ctx.from,
    to: ctx.to,
    attachments,
    days,
    evidence: ctx.evidence("Soundtrack · " + day, rows),
    around:
      around.length > rows.length
        ? ctx.evidence("Around " + day, around)
        : null,
    total: rows.length,
    tracks: rows.slice(0, 4).map((r) => ({ label: r.track, detail: r.artist })),
  };
}

export function family(ctx, options = {}) {
  const panel =
    Object.hasOwn(games, options.panel) ||
    ["trophies", "chart", "scrapbook"].includes(options.panel)
      ? options.panel
      : "truths";
  const profile =
    ctx.filters.profile && ctx.filters.profile !== "all"
      ? ctx.filters.profile
      : null;
  if (panel === "chart") return { panel, profile, chart: chart(ctx, options) };
  if (panel === "trophies")
    return {
      panel,
      profile,
      trophies: trophies(ctx),
      from: ctx.from,
      to: ctx.to,
    };
  if (panel === "scrapbook")
    return { panel, profile, scrapbook: scrapbook(ctx, options) };
  const shuffle = dealer([ctx.filters, panel, options.deal]);
  const rounds = games[panel](ctx, shuffle);
  return {
    panel,
    profile,
    rounds,
    deck: hash([ctx.filters, options.deal, rounds]),
  };
}
