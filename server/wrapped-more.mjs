import { createHash } from "node:crypto";
import { albumKey, dayMs, hasArtist, hasRelease, matches } from "./core.mjs";
import { verified } from "./edition-tracks.mjs";
import { verifiedEdition } from "./records.mjs";

export const wrappedMoreOptions = [
  "panel",
  "pick",
  "query",
  "page",
  "date",
  "deal",
  "chartYear",
];
const songId = (r) => r.trackId;
const byProfile = (r) => r.profile;
const day = (r) => r.day;
const month = (r) => r.day.slice(0, 7);
const artist = (r) => r.artist;
const names = (rows) => [...new Set(rows.map(byProfile))].sort();
const days = (rows) => new Set(rows.map(day)).size;
const played = (r) => ({
  track: r.track,
  artist: r.artist,
  album: r.album,
  image: r.image ?? null,
});
const iso = (d, offset) =>
  new Date(Date.parse(d) + offset * dayMs).toISOString().slice(0, 10);
const dated = (r) => ({ ...played(r), at: r.at, profile: r.profile });
function proof(ctx, rows, label = rows[0]?.track) {
  return { plays: rows.length, evidence: ctx.evidence(label, rows) };
}

// Use competition ranks throughout. Alphabetical order only decides where
// to draw songs on the same line in the chart.
function chart(rows, score = (group) => group.length) {
  const list = [...Map.groupBy(rows, songId)].map(([id, plays]) => ({
    id,
    rows: plays,
    score: score(plays),
  }));
  list.sort(
    (a, b) =>
      b.score - a.score || a.rows[0].track.localeCompare(b.rows[0].track),
  );
  const result = new Map();
  let rank = 0;
  for (const [i, t] of list.entries()) {
    if (t.score !== list[i - 1]?.score) rank = i + 1;
    result.set(t.id, {
      ...t,
      rank,
      tied: t.score === list[i - 1]?.score || t.score === list[i + 1]?.score,
    });
  }
  return result;
}

function browse(entries, opt, describe) {
  const search = (opt.query || "").trim().slice(0, 120),
    needle = search.toLowerCase();
  const found = entries
    .map((value, index) => ({ value, ...describe(value), id: String(index) }))
    .filter(
      ({ title, note }) =>
        !needle || (title + " " + note).toLowerCase().includes(needle),
    );
  const perPage = 8,
    pages = Math.max(1, Math.ceil(found.length / perPage)),
    page = Math.min(pages, Math.max(1, Math.trunc(+opt.page) || 1));
  const visible = found.slice((page - 1) * perPage, page * perPage);
  const selected = visible.find((v) => v.id === opt.pick) || visible[0];
  return {
    list: {
      search,
      page,
      pages,
      total: found.length,
      selected: selected?.id,
      items: visible.map(({ value, ...v }) => v),
    },
    value: selected?.value,
  };
}
const albumChoice = (r, note) => ({
  title: r.album,
  note: r.artist + " · " + note,
  image: r.image ?? null,
});
function nobody(ctx, opt) {
  const rows = ctx.household;
  const personal = [...Map.groupBy(rows, byProfile)].map(
    ([profile, plays]) => ({ profile, ranks: chart(plays) }),
  );
  const leaders = [...chart(rows).values()].filter((t) => t.rank === 1);
  const qualified = new Set(
    leaders.filter((t) => personal.every((p) => p.ranks.get(t.id)?.rank !== 1)),
  );
  const { list, value } = browse(
    [...qualified, ...leaders.filter((t) => !qualified.has(t))],
    opt,
    (t) => {
      const r = t.rows[0];
      return {
        title: r.track,
        note: r.artist + " · " + r.album,
        image: r.image ?? null,
      };
    },
  );
  return {
    list,
    winners: leaders.length,
    qualified: qualified.size,
    profiles: personal.length,
    detail: value
      ? {
          ...played(value.rows[0]),
          ...proof(ctx, value.rows),
          surprise: qualified.has(value),
          split: personal
            .map((p) => {
              const song = p.ranks.get(value.id);
              return {
                profile: p.profile,
                rank: song?.rank ?? null,
                tied: song?.tied,
                ...proof(
                  ctx,
                  song?.rows ?? [],
                  p.profile + " · " + value.rows[0].track,
                ),
              };
            })
            .sort((a, b) => b.plays - a.plays),
        }
      : null,
  };
}

// Replay the two finalists. Treat simultaneous starts as one event, so the
// order of database IDs can never manufacture a temporary lead.
function finish(ctx) {
  const all = [...chart(ctx.rows).values()];
  if (all.length < 2) return { race: null };
  const finalists = all.slice(0, 2);
  const start = [ctx.from, iso(ctx.to, -6)].sort().at(-1);
  const isFinalist = (r) =>
    r.trackId === finalists[0].id || r.trackId === finalists[1].id;
  const plays = ctx.rows.filter(isFinalist);
  const initial = finalists.map(
    (t) => t.rows.filter((r) => r.day < start).length,
  );
  const scores = [...initial];
  const steps = [];
  for (const rows of Map.groupBy(
    plays.filter((r) => r.day >= start),
    (r) => r.ms,
  ).values()) {
    for (const r of rows) scores[r.trackId === finalists[0].id ? 0 : 1]++;
    steps.push({
      at: rows[0].at,
      scores: [...scores],
      tracks: rows.map((r) => r.track),
      ...proof(ctx, rows, "Final week"),
    });
  }
  const tied = scores[0] === scores[1];
  const previousTieOrLoss = steps.findLastIndex(
    (s) => s.scores[0] <= s.scores[1],
  );
  const decisive = tied
    ? null
    : previousTieOrLoss >= 0
      ? previousTieOrLoss + 1
      : initial[0] > initial[1]
        ? null
        : 0;
  const boundary = all.filter((t) => t.score === finalists[1].score);
  return {
    race: {
      start,
      end: ctx.to,
      initial,
      steps,
      tied,
      decisive,
      finalists: finalists.map((t) => ({
        ...played(t.rows[0]),
        ...proof(ctx, t.rows),
      })),
      otherTies: boundary
        .filter((t) => !finalists.includes(t))
        .map((t) => ({ ...played(t.rows[0]), ...proof(ctx, t.rows) })),
    },
  };
}

function hits(ctx, opt) {
  const artists = [...Map.groupBy(ctx.rows.filter(hasArtist), artist)]
    .map(([name, plays]) => ({
      name,
      plays,
      albums: Map.groupBy(plays, albumKey),
    }))
    .sort(
      (a, b) =>
        b.albums.size - a.albums.size || b.plays.length - a.plays.length,
    );
  const { list, value } = browse(artists, opt, (a) => ({
    title: a.name,
    note: a.albums.size + (a.albums.size === 1 ? " album" : " albums"),
    image: a.plays[0].image ?? null,
  }));
  const records = [];
  if (value)
    for (const rows of value.albums.values()) {
      const tracks = [...chart(rows).values()];
      const second = tracks.find((t) => t.rank > 1)?.score;
      const disk = (score) =>
        tracks
          .filter((t) => t.score === score)
          .map((t) => ({ title: t.rows[0].track, ...proof(ctx, t.rows) }));
      records.push({
        ...played(rows[0]),
        release: rows.find(hasRelease)?.release ?? null,
        top: disk(tracks[0].score),
        next: disk(second),
      });
    }
  records.sort(
    (a, b) =>
      (a.release ?? Infinity) - (b.release ?? Infinity) ||
      a.album.localeCompare(b.album),
  );
  return { list, artist: value?.name, records };
}

function soundtrack(ctx) {
  const rows = ctx.rows.filter(hasArtist),
    baseline = Map.groupBy(rows, artist);
  const candidates = [];
  for (const [date, plays] of Map.groupBy(rows, day)) {
    if (plays.length < 5) continue;
    const groups = Map.groupBy(plays, artist);
    let overlap = 0;
    for (const [name, items] of groups)
      overlap += Math.min(
        items.length / plays.length,
        baseline.get(name).length / rows.length,
      );
    candidates.push({
      date,
      plays,
      overlap: Math.round(overlap * 10000),
      groups,
    });
  }
  candidates.sort(
    (a, b) => b.overlap - a.overlap || b.plays.length - a.plays.length,
  );
  const best = candidates[0];
  return {
    eligible: candidates.length,
    excluded: ctx.rows.length - rows.length,
    known: rows.length,
    best: best
      ? {
          date: best.date,
          overlap: best.overlap,
          ...proof(ctx, best.plays, best.date),
          ties: candidates.filter((c) => c.overlap === best.overlap).length,
          mix: [...best.groups]
            .sort((a, b) => b[1].length - a[1].length)
            .map(([name, items]) => ({
              name,
              baseline: baseline.get(name).length,
              ...proof(ctx, items, name),
            })),
          sequence: best.plays.map(dated),
        }
      : null,
  };
}

// One point per song per Monday. Gaps and any top-five finish both interrupt
// a streak, including a tie for fifth place.
function outlast(ctx, opt) {
  const series = new Map(),
    weekly = new Map();
  for (const [week, rows] of Map.groupBy(ctx.rows, (r) => r.weekStart)) {
    const ranking = chart(rows);
    weekly.set(
      week,
      [...ranking.values()].filter((t) => t.rank === 1),
    );
    for (const [id, t] of ranking) {
      const item = series.get(id) ?? {
        first: t.rows[0],
        points: [],
        run: 0,
        best: 0,
        end: -1,
      };
      if (t.rank <= 5) item.run = 0;
      else
        item.run =
          item.run && iso(item.points.at(-1).week, 7) === week
            ? item.run + 1
            : 1;
      if (item.run > item.best) {
        item.best = item.run;
        item.end = item.points.length;
      }
      item.points.push({ week, ...t });
      series.set(id, item);
    }
  }
  const sorted = [...series.values()].sort(
    (a, b) => b.best - a.best || b.points.length - a.points.length,
  );
  const longest = sorted[0]?.best ?? 0;
  const { list, value } = browse(sorted, opt, (item) => ({
    title: item.first.track,
    note:
      item.first.artist +
      " · " +
      item.best +
      (item.best === 1 ? " week" : " weeks"),
    image: item.first.image ?? null,
  }));
  return {
    list,
    longest,
    ties: sorted.filter((s) => s.best === longest).length,
    detail: value
      ? {
          ...played(value.first),
          best: value.best,
          points: value.points.map(({ week, rows, rank, tied }, i) => {
            const inside = i <= value.end && i > value.end - value.best;
            const winners = weekly.get(week);
            return {
              inside,
              week,
              rank,
              tied,
              ...proof(ctx, rows, week + " · " + rows[0].track),
              winner: inside
                ? {
                    ...played(winners[0].rows[0]),
                    ties: winners.length,
                    ...proof(
                      ctx,
                      winners.flatMap((t) => t.rows),
                      week + " · Number one",
                    ),
                  }
                : null,
            };
          }),
        }
      : null,
  };
}

function together(ctx, opt) {
  const eligible = [];
  let checked = 0;
  for (const [id, plays] of Map.groupBy(ctx.household, albumKey)) {
    if (!verifiedEdition(ctx, id, plays)) continue;
    const tracks = verified(ctx.tracklists.get(id));
    if (!tracks || tracks.length < 2) continue;
    checked++;
    if (new Set(plays.map(songId)).size !== tracks.length) continue;
    const people = Map.groupBy(plays, byProfile);
    if (
      [...people.values()].some(
        (p) => new Set(p.map(songId)).size === tracks.length,
      )
    )
      continue;
    eligible.push({ tracks, plays });
  }
  eligible.sort((a, b) => b.tracks.length - a.tracks.length);
  const { list, value } = browse(eligible, opt, (a) =>
    albumChoice(a.plays[0], a.tracks.length + " tracks"),
  );
  if (!value) return { list, checked, detail: null };
  const songs = Map.groupBy(value.plays, songId);
  const last = Math.max(...[...songs.values()].map((g) => g[0].ms));
  const finishers = value.plays.filter(
    (r) => r.ms === last && songs.get(r.trackId)[0].ms === last,
  );
  return {
    list,
    checked,
    detail: {
      ...played(value.plays[0]),
      profiles: names(value.plays),
      finishers: finishers.map(dated),
      gap: proof(ctx, finishers, "Final missing tracks"),
      tracks: value.tracks.map((t) => {
        const rows = songs.get(t.trackId);
        return {
          disc: t.disc,
          number: t.number,
          title: t.title,
          profiles: names(rows),
          ...proof(ctx, rows, t.title),
        };
      }),
    },
  };
}

function favorites(ctx, opt) {
  const entries = [];
  for (const rows of Map.groupBy(ctx.household, albumKey).values()) {
    const profiles = Map.groupBy(rows, byProfile);
    if (profiles.size < 2 || new Set(rows.map(songId)).size < 2) continue;
    const used = new Set();
    let different = true;
    const fans = [...profiles].map(([profile, items]) => {
      const picks = [...chart(items, days).values()].filter(
        (t) => t.rank === 1,
      );
      for (const t of picks) {
        if (used.has(t.id)) different = false;
        used.add(t.id);
      }
      return { profile, picks };
    });
    entries.push({ rows, different, fans });
  }
  entries.sort(
    (a, b) =>
      Number(b.different) - Number(a.different) ||
      b.fans.length - a.fans.length ||
      b.rows.length - a.rows.length,
  );
  const { list, value } = browse(entries, opt, (a) =>
    albumChoice(a.rows[0], a.different ? "Different picks" : "Shared picks"),
  );
  return {
    list,
    distinct: entries.filter((a) => a.different).length,
    shared: entries.length,
    detail: value
      ? {
          ...played(value.rows[0]),
          different: value.different,
          fans: value.fans.map(({ profile, picks }) => ({
            profile,
            days: picks[0].score,
            picks: picks.map((t) => ({
              track: t.rows[0].track,
              ...proof(ctx, t.rows, profile + " · " + t.rows[0].track),
            })),
          })),
        }
      : null,
  };
}

// One coincidence per song, local date and pair of listeners. Of several
// possible pairings keep the closest starts with both durations known.
function coincidences(ctx, opt) {
  const events = [];
  const measured = ctx.household.filter((r) => r.seconds > 0);
  for (const rows of Map.groupBy(measured, (r) =>
    JSON.stringify([r.day, r.trackId]),
  ).values()) {
    if (rows.length < 2) continue;
    const byEnd = rows
      .slice()
      .sort((a, b) => a.ms + a.seconds * 1000 - b.ms - b.seconds * 1000);
    let pos = 0;
    const finished = new Map(),
      best = new Map();
    for (const r of rows) {
      while (
        pos < byEnd.length &&
        byEnd[pos].ms + byEnd[pos].seconds * 1000 <= r.ms
      ) {
        const earlier = byEnd[pos++];
        if (
          !finished.has(earlier.profile) ||
          finished.get(earlier.profile).ms < earlier.ms
        )
          finished.set(earlier.profile, earlier);
      }
      for (const [profile, a] of finished) {
        if (profile === r.profile) continue;
        const id = JSON.stringify([profile, r.profile].sort());
        const distance = (r.ms - a.ms) / 1000;
        if (!best.has(id) || distance < best.get(id).distance)
          best.set(id, { a, b: r, distance });
      }
    }
    for (const pair of best.values()) events.push(pair);
  }
  const months = Map.groupBy(events, (x) => month(x.a));
  const chosen = months.has(opt.date) ? opt.date : [...months.keys()].at(-1);
  const records = months.get(chosen) ?? [];
  const calendar = [...Map.groupBy(records, (x) => x.a.day)].map(
    ([date, pairs]) => ({
      date,
      pairs: pairs
        .map(({ a, b, distance }) => ({
          ...played(a),
          distance,
          left: dated(a),
          right: dated(b),
          ...proof(ctx, [a, b], a.track + " · " + date),
        }))
        .sort((a, b) => a.distance - b.distance),
    }),
  );
  return {
    total: events.length,
    dates: new Set(events.map((x) => x.a.day)).size,
    months: [...months.keys()],
    chosen,
    calendar,
  };
}

function turnovers(ctx, opt) {
  const albums = [];
  for (const rows of Map.groupBy(ctx.household, albumKey).values()) {
    const profiles = names(rows);
    if (profiles.length < 2) continue;
    const points = [...Map.groupBy(rows, month)].map(([date, items]) => {
      const counts = Map.groupBy(items, byProfile);
      const scores = profiles.map((profile) => days(counts.get(profile) ?? []));
      const top = Math.max(...scores);
      const leader =
        scores.indexOf(top) === scores.lastIndexOf(top)
          ? profiles[scores.indexOf(top)]
          : null;
      const last = iso(date + "-01", 32).slice(0, 7) + "-01";
      return {
        date,
        scores,
        items,
        leader,
        full: ctx.from <= date + "-01" && ctx.to >= iso(last, -1),
        next: last.slice(0, 7),
      };
    });
    if (points.length < 2) continue;
    let changes = 0;
    for (const [i, p] of points.entries()) {
      const before = points[i - 1],
        after = points[i + 1];
      if (
        p.leader &&
        before?.leader &&
        before.leader !== p.leader &&
        before.next === p.date &&
        p.next === after?.date &&
        after.leader === p.leader &&
        before.full &&
        p.full &&
        after.full
      ) {
        changes++;
        p.from = before.leader;
      }
    }
    albums.push({ rows, points, profiles, changes });
  }
  albums.sort(
    (a, b) =>
      b.changes - a.changes ||
      b.points.length - a.points.length ||
      b.rows.length - a.rows.length,
  );
  const { list, value } = browse(albums, opt, (a) =>
    albumChoice(
      a.rows[0],
      a.changes + (a.changes === 1 ? " change" : " changes"),
    ),
  );
  return {
    list,
    total: albums.filter((a) => a.changes).length,
    detail: value
      ? {
          ...played(value.rows[0]),
          profiles: value.profiles,
          points: value.points.map(({ items, ...p }) => ({
            ...p,
            ...proof(ctx, items, p.date + " · " + items[0].album),
          })),
        }
      : null,
  };
}

function votes(ctx, opt) {
  const year = [opt.chartYear, ctx.filters.year, ctx.asOf.slice(0, 4)].find(
    (y) => /^[1-9]\d{3}$/.test(y),
  );
  const years = [
    ...new Set([
      year,
      ctx.asOf.slice(0, 4),
      ...ctx.all.map((r) => String(r.year)),
    ]),
  ]
    .sort()
    .reverse();
  const { results, catalog, voted = [], participants = [] } = ctx.ballot ?? {};
  const base = {
    year,
    years,
    voted: voted.length,
    participants: participants.length,
  };
  if (!results?.length) return { ...base, chart: [] };
  const byPlays = chart(ctx.all.filter((r) => String(r.year) === year));
  const byVote = new Map(
    results.map((t, i) => [t.trackId, { ...t, rank: t.rank ?? i + 1 }]),
  );
  const frozen = new Map((catalog ?? []).map((t) => [t.trackId, t]));
  const ids = new Set([
    ...byVote.keys(),
    ...[...byPlays.values()].filter((t) => t.rank <= 40).map((t) => t.id),
  ]);
  return {
    ...base,
    chart: [...ids].map((id) => {
      const song = byPlays.get(id),
        entry = frozen.get(id),
        vote = byVote.get(id);
      const name =
        entry?.label || song?.rows[0].track || "Song no longer available";
      return {
        track: name,
        artist: entry?.detail || song?.rows[0].artist || "",
        image: song?.rows[0].image ?? null,
        voteRank: vote?.rank ?? null,
        rank: song?.rank ?? null,
        points: vote?.points ?? null,
        ...proof(ctx, song?.rows ?? [], name + " · " + year),
      };
    }),
  };
}

// A deterministic deal lets an evidence link recreate the very same round.
// No guesses or player names go to the server.
function draw(seed) {
  let x = createHash("sha256").update(seed).digest().readUInt32LE();
  return (items) => {
    const list = [...items];
    for (let i = list.length - 1; i > 0; i--) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      const j = Math.floor((x / 4294967296) * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
}

const sleeve = (r) => ({ name: r.album, by: r.artist, image: r.image ?? null });
const card = (answer, choices, shuffle, fields) => {
  const sorted = shuffle(choices);
  return { ...fields, choices: sorted, answer: sorted.indexOf(answer) };
};

function missing(ctx, shuffle) {
  const rounds = [];
  const albums = [...Map.groupBy(ctx.rows, albumKey)].sort(
    (a, b) => b[1].length - a[1].length,
  );
  for (const [id, plays] of shuffle(
    albums
      .filter(([, rows]) => rows.length >= 2)
      .filter(
        ([id, rows]) =>
          verifiedEdition(ctx, id, rows) &&
          verified(ctx.tracklists.get(id))?.length >= 4,
      )
      .slice(0, 100),
  )) {
    const tracks = verified(ctx.tracklists.get(id));
    const sorted = tracks
      .slice()
      .sort((a, b) => a.disc - b.disc || a.number - b.number);
    const unique = new Set(sorted.map((t) => t.title));
    if (unique.size < 4) continue;
    const songPlays = Map.groupBy(plays, songId);
    const usable = sorted
      .map((t, i) => i)
      .filter(
        (i) =>
          i > 0 &&
          i < sorted.length - 1 &&
          sorted[i - 1].disc === sorted[i + 1].disc &&
          sorted[i + 1].number === sorted[i].number + 1 &&
          sorted[i - 1].number === sorted[i].number - 1,
      );
    for (const i of shuffle(usable)
      .sort(
        (a, b) =>
          Number(songPlays.has(sorted[b].trackId)) -
          Number(songPlays.has(sorted[a].trackId)),
      )
      .slice(0, 2)) {
      const target = sorted[i],
        rows = songPlays.get(target.trackId) ?? [];
      const neighbors = [sorted[i - 1], sorted[i + 1]];
      const other = shuffle(
        [...unique].filter((title) => title !== target.title),
      ).sort(
        (a, b) =>
          Number(neighbors.some((t) => t.title === a)) -
          Number(neighbors.some((t) => t.title === b)),
      );
      const answer = { name: target.title };
      rounds.push(
        card(
          answer,
          [answer, ...other.slice(0, 3).map((name) => ({ name }))],
          shuffle,
          {
            question: "Which track goes in the middle?",
            covers: [sleeve(plays[0])],
            clue: neighbors.map((t) => ({ title: t.title, number: t.number })),
            disc: target.disc,
            feedback:
              target.title +
              " played " +
              (rows.length === 1 ? "once" : rows.length + " times") +
              " in this selection.",
            ...proof(ctx, rows, target.title),
          },
        ),
      );
      if (rounds.length === 6) return shuffle(rounds);
    }
  }
  return shuffle(rounds);
}

function splits(ctx, shuffle) {
  const rounds = [];
  for (const rows of shuffle(
    [...Map.groupBy(ctx.household, songId).values()].filter(
      (g) => g.length >= 2,
    ),
  )) {
    const profiles = names(rows);
    if (profiles.length < 2) continue;
    const counts = Map.groupBy(rows, byProfile);
    const real = profiles.map((p) => counts.get(p).length);
    const parts = [real];
    // Transfer one play at a time between two different listeners. Nonzero
    // source counts make both decoys valid and the total identical.
    const [a, b] = shuffle(profiles.map((_, i) => i));
    for (const [i, j] of [
      [a, b],
      [b, a],
    ]) {
      const fake = real.slice();
      fake[i]--;
      fake[j]++;
      parts.push(fake);
    }
    const choices = parts.map((split) => ({
      name: split.map((n, i) => profiles[i] + " × " + n).join(" · "),
    }));
    const r = rows[0];
    rounds.push(
      card(choices[0], choices, shuffle, {
        question: "How did the household split " + rows.length + " plays?",
        covers: [
          { ...sleeve(r), name: r.track, by: r.artist + " · " + r.album },
        ],
        feedback: "Every play counts once, including repeats.",
        ...proof(ctx, rows, r.track),
      }),
    );
    if (rounds.length === 6) break;
  }
  return rounds;
}

function years(ctx, shuffle) {
  // Keeping a single-year filter would disclose the answer in the header.
  const first = new Map();
  const scope = Object.fromEntries(
    ["artist", "album", "genre", "primaryGenre", "trackId", "zone"].map((k) => [
      k,
      ctx.filters[k],
    ]),
  );
  for (const r of ctx.history)
    if (!first.has(albumKey(r))) first.set(albumKey(r), r);
  const pool = Map.groupBy(
    [...first.values()].filter((r) => matches(r, scope) && hasRelease(r)),
    (r) => r.year,
  );
  const byYear = shuffle(pool).map(([year, albums]) => [year, shuffle(albums)]);
  const rounds = [];
  // Alternate between years when possible. Otherwise one busy year can
  // take up every round in a deal.
  for (let i = 0; i < 18; i += 3) {
    for (const [year, records] of byYear) {
      if (i + 2 >= records.length) continue;
      const trio = records.slice(i, i + 3);
      const answer = { name: String(year) };
      const alternatives = shuffle(
        Array.from({ length: 7 }, (_, i) => year - 3 + i).filter(
          (y) => y !== year && y <= Number(ctx.asOf.slice(0, 4)),
        ),
      ).slice(0, 3);
      rounds.push(
        card(
          answer,
          [answer, ...alternatives.map((y) => ({ name: String(y) }))],
          shuffle,
          {
            question:
              "When did all three first appear in your listening history?",
            covers: trio.map((r) => ({
              ...sleeve(r),
              age: year - r.release,
              release: r.release,
            })),
            feedback:
              "Ages use release years and the first recorded play of each album.",
            ...proof(ctx, trio, "First appearances · " + year),
          },
        ),
      );
      if (rounds.length === 6) return shuffle(rounds);
    }
  }
  return shuffle(rounds);
}

function countQuiz(ctx, shuffle) {
  const rows = ctx.rows,
    night = rows.filter((r) => r.hour < 4),
    weekend = rows.filter((r) => r.weekday >= 5);
  const facts = [];
  function ask(question, list, key, explain) {
    if (!list.length) return;
    const answer = key ? new Set(list.map(key)).size : list.length;
    facts.push({
      question,
      answer,
      choices: [],
      feedback: explain,
      ...proof(ctx, list, question),
    });
  }
  ask(
    "How many different artists played between midnight and 04:00?",
    night.filter(hasArtist),
    artist,
    "Count each named artist once, by local start time.",
  );
  ask(
    "How many different albums played on weekends?",
    weekend,
    albumKey,
    "Saturday and Sunday starts, counting each album once.",
  );
  ask(
    "How many different songs did you hear?",
    rows,
    songId,
    "Count each song once, even if it repeated.",
  );
  ask(
    "How many dates had music before breakfast at 08:00?",
    rows.filter((r) => r.hour < 8),
    day,
    "Count dates with a start from midnight up to 08:00.",
  );
  ask(
    "How many different artists did you hear?",
    rows.filter(hasArtist),
    artist,
    "Count each named artist once.",
  );
  const repeated = [...Map.groupBy(rows, songId).values()]
    .filter((a) => a.length > 1)
    .flat();
  ask(
    "How many songs got a second play?",
    repeated,
    songId,
    "Count each song with at least two plays once.",
  );
  ask(
    "How many plays started on a Sunday?",
    rows.filter((r) => r.weekday === 6),
    null,
    "Each Sunday start counts as one play.",
  );
  return shuffle(facts).slice(0, 6);
}

function odd(ctx, shuffle) {
  const selected = new Set(ctx.rows);
  const pool = shuffle(ctx.rows);
  const visibleKey = (r) => JSON.stringify([r.album, r.artist]);
  const rounds = [];
  for (const session of shuffle(ctx.sessions)) {
    if (
      session.rows.length < 3 ||
      !session.rows.every(
        (r, i) => selected.has(r) && r.ms !== session.rows[i - 1]?.ms,
      )
    )
      continue;
    const editions = Map.groupBy(session.rows, albumKey);
    const records = Map.groupBy(
      [...editions.values()].map((group) => group[0]),
      visibleKey,
    );
    if (records.size < 3) continue;
    const dates = new Set(session.rows.map(day));
    const seen = new Set(session.rows.map(visibleKey));
    const guest = pool.find(
      (r) =>
        !editions.has(albumKey(r)) &&
        !seen.has(visibleKey(r)) &&
        !dates.has(r.day),
    );
    if (!guest) continue;
    const trio = shuffle(records.values())
      .slice(0, 3)
      .map((rows) => rows[0]);
    const choices = [...trio, guest].map(sleeve);
    const first = session.rows[0];
    rounds.push(
      card(choices[3], choices, shuffle, {
        question: "Which album was missing from this session?",
        start: first.at,
        profile: first.profile,
        other: guest.at,
        visitor: proof(ctx, [guest], guest.album),
        sequence: session.rows.map(dated),
        feedback: "The other three played in this estimated session.",
        ...proof(
          ctx,
          session.rows,
          "Session · " + first.profile + " · " + first.day,
        ),
      }),
    );
    if (rounds.length === 6) break;
  }
  return rounds;
}

const games = { 92: missing, 93: splits, 94: years, 95: countQuiz, 96: odd };
const charts = {
  82: nobody,
  83: finish,
  84: hits,
  85: soundtrack,
  86: outlast,
  87: together,
  88: favorites,
  89: coincidences,
  90: turnovers,
  91: votes,
};
export function wrappedMore(ctx, opt = {}) {
  const panel = Number(opt.panel);
  if (Object.hasOwn(games, panel)) {
    const deal = JSON.stringify([panel, ctx.filters, opt.deal || ""]);
    const rounds = games[panel](ctx, draw(deal));
    const deck = createHash("sha256")
      .update(deal)
      .update(
        JSON.stringify(rounds, (k, v) => (k === "evidence" ? undefined : v)),
      )
      .digest("hex")
      .slice(0, 16);
    return { panel, rounds, deck };
  }
  if (Object.hasOwn(charts, panel))
    return { panel, ...charts[panel](ctx, opt) };
  return { panel: 82, ...nobody(ctx, opt) };
}
