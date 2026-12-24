import {
  albumKey,
  dayMs,
  hasArtist,
  hasRelease,
  matches,
  measures,
  musicAge,
} from "./core.mjs";
import { calendarDay, primaryGenre } from "./atlas.mjs";
import { knownGenre } from "./genre-review.mjs";
import { listeningSlices, mergeSlices } from "./hours.mjs";
import { timeZone } from "./timezone.mjs";

export const atlasMoreOptions = [
  "panel",
  "page",
  "slot",
  "order",
  "gap",
  "direction",
  "genreA",
  "genreB",
];
const minute = new Intl.DateTimeFormat("en-GB", {
  minute: "2-digit",
  timeZone,
});
const quarter = (r) =>
  4 * r.hour + Math.floor(Number(minute.format(r.ms)) / 15);
const half = (r) => Math.floor(quarter(r) / 2);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const shift = (day, offset) => iso(Date.parse(day) + dayMs * offset);
const series = (length, fn) => Array.from({ length }, (_, i) => fn(i));
const groups = (list, key) => [...Map.groupBy(list, key)];
const distinct = (rows, key) => new Set(rows.map((r) => r[key])).size;
const dates = (rows) => distinct(rows, "day");
const byPlays = (a, b) =>
  b[1].length - a[1].length || String(a[0]).localeCompare(String(b[0]), "en");
const top = (items, score) =>
  items.reduce((best, x) => (!best || score(x) > score(best) ? x : best), null);
const label = (r) => ({
  track: r.track,
  artist: r.artist,
  album: r.album,
  image: r.image || null,
});
const evidence = (ctx, title, rows) =>
  rows.length ? ctx.evidence(title, rows) : null;
const number = (raw, min, max, fallback) =>
  /^\d+$/.test(raw) && +raw >= min && +raw <= max ? +raw : fallback;
function page(items, o, format) {
  const total = items.length,
    pages = Math.ceil(total / 8),
    page = number(o.page, 1, pages, 1);
  return {
    total,
    pages,
    page,
    items: items.slice((page - 1) * 8, page * 8).map(format),
  };
}

// The collector has no daily "complete" flag. Bound comparisons by each
// selection's recorded span and label empty dates as unobserved, never silent.
function calendarDates(ctx) {
  if (!ctx.history.length) return [];
  const first = Math.max(Date.parse(ctx.from), Date.parse(ctx.history[0].day));
  const last = Math.min(Date.parse(ctx.to), Date.parse(ctx.history.at(-1).day));
  const { weekday, week, month, year, atlasDay, atlasWeek } = ctx.filters;
  const list = [];
  for (let ms = first; ms <= last; ms += dayMs) {
    const d = calendarDay(iso(ms));
    if (matches(d, { weekday, week, month, year, atlasDay, atlasWeek }))
      list.push(d);
  }
  return list;
}
function watch(ctx, o) {
  const days = Map.groupBy(calendarDates(ctx), (d) => d.weekday);
  const hits = groups(
    ctx.rows.filter((r) => r.trackId),
    (r) => JSON.stringify([r.trackId, r.weekday, quarter(r)]),
  )
    .map(([, rows]) => ({ rows, days: dates(rows) }))
    .filter((s) => s.days >= 2)
    .sort(
      (a, b) =>
        b.days - a.days ||
        b.rows.length - a.rows.length ||
        a.rows[0].track.localeCompare(b.rows[0].track),
    );
  return page(hits, o, ({ rows, days: hitCount }) => {
    const first = rows[0],
      found = Map.groupBy(rows, (r) => r.day);
    return {
      ...label(first),
      weekday: first.weekday,
      slot: quarter(first),
      hitCount,
      evidence: evidence(ctx, first.track + " · repeated starts", rows),
      weeks: days.get(first.weekday).map(({ day }) => ({
        day,
        evidence: evidence(
          ctx,
          first.track + " · " + day,
          found.get(day) || [],
        ),
      })),
    };
  });
}
function times(ctx) {
  return listeningSlices({ rows: ctx.all, asOf: ctx.asOf }, ctx.filters).filter(
    (r) => r.seconds > 0,
  );
}
function dial(ctx, o) {
  const days = new Set(calendarDates(ctx).map((d) => d.day));
  const timed = times(ctx);
  // A measured play may cross midnight after the last recorded start.
  for (const r of timed) days.add(r.day);
  const hours = Map.groupBy(timed, (r) => r.hour);
  const slots = series(24, (hour) => {
    const rows = hours.get(hour) || [];
    return {
      hour,
      seconds: measures(rows).seconds,
      days: dates(rows),
      evidence: evidence(ctx, hour + ":00 · measured time", mergeSlices(rows)),
    };
  });
  const hour = number(o.slot, 0, 23, top(slots, (s) => s.seconds).hour);
  const calendar = groups(hours.get(hour) || [], (r) => r.day)
    .map(([day, rows]) => ({
      day,
      seconds: measures(rows).seconds,
      evidence: evidence(ctx, day + " · " + hour + ":00", mergeSlices(rows)),
    }))
    .sort((a, b) => b.seconds - a.seconds);
  return {
    slots,
    hour,
    days: days.size,
    calendar,
    missing: ctx.rows.filter((r) => r.seconds == null).length,
  };
}
function owns(ctx, o) {
  const rows = ctx.rows.filter(hasArtist);
  const allHours = ctx.filters.hour
    ? ctx.history.filter(
        (r) => hasArtist(r) && matches(r, { ...ctx.filters, hour: undefined }),
      )
    : rows;
  const totals = Map.groupBy(allHours, (r) => r.artist);
  const slots = Map.groupBy(rows, half);
  const halves = series(48, (slot) => {
    const plays = slots.get(slot) || [];
    const artists = groups(plays, (r) => r.artist)
      .map(([artist, list]) => ({
        artist,
        list,
        days: dates(list),
        plays: list.length,
        total: totals.get(artist).length,
        lift:
          list.length / plays.length -
          totals.get(artist).length / allHours.length,
      }))
      .filter((a) => a.days >= 3)
      .sort(
        (a, b) =>
          b.lift - a.lift ||
          b.days - a.days ||
          a.artist.localeCompare(b.artist),
      );
    return { slot, plays: plays.length, artists };
  });
  const mornings = halves.slice(12, 24).filter((s) => s.artists.length);
  const slot = number(
    o.slot,
    0,
    47,
    top(
      mornings.length ? mornings : halves,
      (s) => s.artists[0]?.lift ?? -Infinity,
    ).slot,
  );
  return {
    slot,
    total: allHours.length,
    slots: halves.map((s) => ({
      slot: s.slot,
      plays: s.plays,
      artist: s.artists[0]?.artist,
      lift: s.artists[0]?.lift,
    })),
    artists: halves[slot].artists.map(({ list, ...a }) => ({
      ...a,
      evidence: evidence(ctx, a.artist + " · half hour", list),
    })),
  };
}
function weekend(ctx) {
  const named = ctx.rows.filter(hasArtist);
  const satSun = named.filter((r) => r.weekday >= 5);
  const monThu = named.filter((r) => r.weekday < 4);
  const weekdayCounts = Map.groupBy(monThu, (r) => r.artist);
  const favorites = new Set(
    groups(satSun, (r) => r.artist)
      .filter(
        ([artist, list]) =>
          monThu.length > 0 &&
          dates(list) >= 2 &&
          list.length / satSun.length >
            (weekdayCounts.get(artist)?.length || 0) / monThu.length,
      )
      .map(([artist]) => artist),
  );
  const fri = Map.groupBy(
      named.filter((r) => r.weekday === 4),
      half,
    ),
    weekdays = Map.groupBy(monThu, half);
  function stats(list = []) {
    const hits = list.filter((r) => favorites.has(r.artist));
    return {
      days: dates(list),
      plays: list.length,
      hits: hits.length,
      artists: groups(hits, (r) => r.artist)
        .sort(byPlays)
        .slice(0, 3)
        .map(([artist]) => artist),
      evidence: evidence(ctx, "Weekend favorites", hits),
      all: evidence(ctx, "All named artists in this half hour", list),
    };
  }
  const slots = series(24, (i) => {
    const slot = i + 24,
      friday = stats(fri.get(slot)),
      other = stats(weekdays.get(slot));
    return {
      slot,
      friday,
      other,
      ahead:
        friday.days >= 2 &&
        other.days >= 2 &&
        friday.hits / friday.plays > other.hits / other.plays,
    };
  });
  return {
    artists: favorites.size,
    slots,
    first: slots.find((s, i) => s.ahead && slots[i + 1]?.ahead)?.slot ?? null,
  };
}

// Split each already-filtered hour into quarters. Each occupied quarter belongs
// to exactly four sliding windows. Windows crossing midnight use the start
// date, and only count when both local calendar dates are in scope.
function quiet(ctx) {
  const timed = times(ctx);
  const days = new Set(calendarDates(ctx).map((d) => d.day));
  for (const r of timed) days.add(r.day);

  const nights = new Set([...days].filter((day) => days.has(shift(day, 1))));
  const windows = series(96, () => ({ active: new Set(), slices: [] }));
  for (const r of timed) {
    let elapsed = 0;
    const intoHour =
      Number(minute.format(r.ms)) * 60000 + (((r.ms % 60000) + 60000) % 60000);
    const end = Math.round(r.seconds * 1000);
    while (elapsed < end) {
      const offset = intoHour + elapsed,
        q = r.hour * 4 + Math.floor(offset / 900000);
      const duration = Math.min(end - elapsed, 900000 - (offset % 900000));
      const ms = r.ms + elapsed;
      const slice = {
        ...r,
        ms,
        at: new Date(ms).toISOString(),
        seconds: duration / 1000,
      };
      for (let j = 0; j < 4; j++) {
        const slot = (q - j + 96) % 96;
        const day = q < j ? shift(r.day, -1) : r.day;
        if (slot > 92 && !nights.has(day)) continue;
        windows[slot].active.add(day);
        windows[slot].slices.push(slice);
      }
      elapsed += duration;
    }
  }
  const slots = windows.map(({ active, slices }, slot) => ({
    slot,
    days: slot > 92 ? nights.size : days.size,
    active: active.size,
    seconds: measures(slices).seconds,
    evidence: evidence(
      ctx,
      "Listening in the hour from " +
        Math.floor(slot / 4) +
        ":" +
        String((slot % 4) * 15).padStart(2, "0"),
      mergeSlices(slices),
    ),
  }));
  const candidates = slots.filter((s) => s.days > 0);
  const best = top(candidates, (s) => -s.active / s.days);
  return {
    slots,
    best: best?.slot ?? null,
    ties: best
      ? candidates.filter((s) => s.active / s.days === best.active / best.days)
          .length
      : 0,
    missing: ctx.rows.filter((r) => r.seconds == null).length,
  };
}

// Keep only genuinely adjacent, unambiguous stretches in the filtered result.
// Dropping a song from view must never manufacture an encore or a leap.
function ordered(session, i) {
  const list = session.rows,
    row = list[i];
  return row.ms !== list[i - 1]?.ms && row.ms !== list[i + 1]?.ms;
}
function runs(ctx, valid) {
  const scope = new Set(ctx.rows);
  const result = [];
  for (const s of ctx.sessions) {
    let chunk;
    for (const [i, r] of s.rows.entries()) {
      if (!scope.has(r) || !valid(r) || !ordered(s, i)) {
        chunk = null;
        continue;
      }
      if (!chunk) result.push((chunk = []));
      chunk.push(r);
    }
  }
  return result;
}
function encore(ctx, o) {
  const totals = Map.groupBy(ctx.rows, (r) => r.trackId);
  const encores = new Map();
  for (const list of runs(ctx, (r) => r.trackId)) {
    for (let i = 0; i < list.length;) {
      const id = list[i].trackId;
      let j = i + 1;
      while (list[j]?.trackId === id) j++;
      if (j - i >= 2) {
        if (!encores.has(id)) encores.set(id, []);
        encores.get(id).push(list.slice(i, j));
      }
      i = j;
    }
  }
  return page([...encores].sort(byPlays), o, ([id, streaks]) => {
    const all = totals.get(id);
    return {
      ...label(all[0]),
      plays: all.length,
      runs: streaks.length,
      longest: top(streaks, (s) => s.length).length,
      evidence: evidence(ctx, "Back-to-back runs", streaks.flat()),
      all: evidence(ctx, "All plays · " + all[0].track, all),
    };
  });
}
function jukebox(ctx, o) {
  const order = ["switches", "recent"].includes(o.order) ? o.order : "record";
  const lists = runs(
    ctx,
    (r) => r.albumId || (r.album && !/^unknown( album)?$/i.test(r.album)),
  ).filter((l) => l.length >= 2);
  const items = lists
    .map((list) => {
      const visits = [],
        ids = new Map();
      for (const r of list) {
        const key = albumKey(r);
        if (!ids.has(key)) ids.set(key, ids.size);
        const color = ids.get(key);
        if (visits.at(-1)?.color !== color)
          visits.push({ color, album: r.album, artist: r.artist, plays: 0 });
        visits.at(-1).plays++;
      }
      return {
        list,
        visits,
        albums: ids.size,
        changes: (visits.length - 1) / (list.length - 1),
        longest: top(visits, (x) => x.plays).plays,
      };
    })
    .sort(
      (a, b) =>
        (order === "record"
          ? b.longest - a.longest
          : order === "switches"
            ? b.changes - a.changes
            : b.list[0].ms - a.list[0].ms) || b.list.length - a.list.length,
    );
  return {
    order,
    ...page(items, o, ({ list, ...item }) => ({
      ...item,
      plays: list.length,
      profile: list[0].profile,
      at: list[0].at,
      evidence: evidence(ctx, "Album sequence", list),
    })),
  };
}
function breaks(ctx, o) {
  const selected = new Set(ctx.rows);
  const streams = Map.groupBy(ctx.sessions, (s) =>
    JSON.stringify([
      s.rows[0].profileId ?? s.rows[0].profile,
      s.rows[0].zone ?? null,
    ]),
  );
  const limits = [600, 3600, 6 * 3600, 24 * 3600, 72 * 3600, Infinity];
  const buckets = limits.map(() => []);
  for (const sessions of streams.values()) {
    for (let i = 1; i < sessions.length; i++) {
      const before = sessions[i - 1],
        after = sessions[i];
      const a = before.rows.at(-1),
        b = after.rows[0];
      if (
        !selected.has(a) ||
        !selected.has(b) ||
        a.seconds == null ||
        b.seconds == null ||
        !hasArtist(a) ||
        !hasArtist(b) ||
        !ordered(before, before.rows.length - 1) ||
        !ordered(after, 0)
      )
        continue;
      const seconds = (after.start - before.end) / 1000;
      if (seconds <= 60) continue;
      buckets[limits.findIndex((limit) => seconds < limit)].push({
        a,
        b,
        seconds,
      });
    }
  }
  const requested = number(o.gap, 0, limits.length - 1, 0);
  const gap = buckets[requested].length
    ? requested
    : Math.max(
        0,
        buckets.findIndex((b) => b.length),
      );
  const details = buckets[gap].sort((a, b) => b.b.ms - a.b.ms);
  return {
    gap,
    buckets: buckets.map((arr) => ({
      total: arr.length,
      same: arr.filter((x) => x.a.artist === x.b.artist).length,
    })),
    ...page(details, o, ({ a, b, seconds }) => ({
      from: a.artist,
      to: b.artist,
      seconds,
      at: b.at,
      profile: b.profile,
      evidence: evidence(ctx, "Either side of the break", [a, b]),
    })),
  };
}
function leap(ctx, o) {
  const direction = ["past", "future"].includes(o.direction)
    ? o.direction
    : "both";
  const jumps = [];
  for (const list of runs(ctx, hasRelease)) {
    for (let i = 1; i < list.length; i++) {
      const delta = list[i].release - list[i - 1].release;
      if (
        delta &&
        (direction === "both" ||
          (direction === "future" ? delta > 0 : delta < 0))
      )
        jumps.push({ list, i, years: Math.abs(delta) });
    }
  }
  jumps.sort((a, b) => b.years - a.years);
  return {
    direction,
    ...page(jumps, o, ({ list, i, years }) => ({
      years,
      at: list[i].at,
      profile: list[i].profile,
      position: i,
      from: list[i - 1].track,
      to: list[i].track,
      path: list.map((r) => r.release),
      evidence: evidence(ctx, "Consecutive tracks", [list[i - 1], list[i]]),
      all: evidence(ctx, "Release years in order", list),
    })),
  };
}
function different(ctx, o) {
  const items = [];
  for (const list of runs(ctx, hasArtist)) {
    const seen = new Map();
    let left = 0,
      best = 0,
      start = 0;
    for (const [i, r] of list.entries()) {
      left = Math.max(left, (seen.get(r.artist) ?? -1) + 1);
      seen.set(r.artist, i);
      if (i - left + 1 > best) {
        best = i - left + 1;
        start = left;
      }
    }
    if (best >= 2)
      items.push({
        rows: list.slice(start, start + best),
        repeat: list[start + best],
      });
  }
  items.sort((a, b) => b.rows.length - a.rows.length);
  return page(items, o, ({ rows, repeat }) => ({
    profile: rows[0].profile,
    at: rows[0].at,
    tracks: rows.map(label),
    repeat: repeat ? label(repeat) : null,
    evidence: evidence(ctx, "Different artists", rows),
    next: repeat ? evidence(ctx, "The artist who came back", [repeat]) : null,
  }));
}
function leaders(ctx, o) {
  const genres = groups(
    ctx.rows.filter((r) => knownGenre(r.genre)),
    primaryGenre,
  ).sort(byPlays);
  return page(genres, o, ([genre, list]) => {
    const named = list.filter(hasArtist),
      artists = groups(named, (r) => r.artist).sort(byPlays);
    return {
      genre,
      plays: list.length,
      named: named.length,
      artists: artists.map(([artist, rows]) => ({
        artist,
        plays: rows.length,
        evidence: evidence(ctx, genre + " · " + artist, rows),
      })),
      evidence: evidence(ctx, genre, list),
    };
  });
}
function roots(ctx, o) {
  const chosen = new Set(
    ctx.rows.filter((r) => knownGenre(r.genre)).map(primaryGenre),
  );
  const {
    year,
    month,
    from,
    to,
    week,
    weekday,
    hour,
    atlasWeek,
    atlasDay,
    ...filters
  } = ctx.filters;
  const history = ctx.history.filter(
    (r) => chosen.has(r.genre) && r.day <= ctx.to && matches(r, filters),
  );
  const groupsByFirst = groups(history, primaryGenre);
  return page(groupsByFirst, o, ([genre, rows]) => {
    const dateSet = new Set(),
      artists = new Set();
    function milestone(r) {
      return {
        day: r.day,
        days: (Date.parse(r.day) - Date.parse(rows[0].day)) / dayMs,
        track: r.track,
        artist: r.artist,
        evidence: evidence(ctx, genre + " · " + r.day, [r]),
      };
    }
    let returns = null,
      range = null;
    for (const r of rows) {
      dateSet.add(r.day);
      if (hasArtist(r)) artists.add(r.artist);
      if (!returns && dateSet.size === 4) returns = milestone(r);
      if (!range && artists.size === 5) range = milestone(r);
    }
    return {
      genre,
      first: milestone(rows[0]),
      returns,
      range,
      days: dateSet.size,
      artists: artists.size,
      evidence: evidence(ctx, genre + " · through " + ctx.to, rows),
    };
  });
}
function years(ctx) {
  function spread(profile, list) {
    const byYear = groups(list.filter(hasRelease), (r) => r.release).sort(
      ([a], [b]) => a - b,
    );
    return {
      profile,
      ...musicAge(list, Number(ctx.to.slice(0, 4))),
      years: byYear.map(([year, rows]) => ({
        year,
        plays: rows.length,
        evidence: evidence(ctx, (profile ?? "Household") + " · " + year, rows),
      })),
    };
  }
  const household = ctx.household;
  return {
    selected:
      ctx.filters.profile === "all" ? null : ctx.filters.profile || null,
    people: [
      spread(null, household),
      ...groups(household, (r) => r.profile)
        .sort(byPlays)
        .map(([name, rows]) => spread(name, rows)),
    ],
  };
}
function overlap(ctx, o) {
  // Use observed Roon tags on the effective edition, excluding local fills.
  const albums = groups(
    ctx.rows.filter(
      (r) => r.albumId || (r.album && !/^unknown( album)?$/i.test(r.album)),
    ),
    albumKey,
  ).map(([, rows]) => {
    const tags = new Set();
    for (const r of rows)
      if (!r.genreOverride)
        for (const tag of r.genres?.length ? r.genres : [r.genre])
          if (knownGenre(tag)) tags.add(tag);
    return { rows, tags };
  });
  const counts = new Map();
  for (const { tags } of albums)
    for (const key of tags) counts.set(key, (counts.get(key) ?? 0) + 1);
  const tags = [...counts].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const firstCombined = albums.find((a) => a.tags.size > 1);
  const first = counts.has(o.genreA)
    ? o.genreA
    : firstCombined
      ? [...firstCombined.tags][0]
      : tags[0]?.[0];
  const pairs = new Map();
  for (const { tags } of albums)
    if (tags.has(first)) {
      for (const tag of tags)
        if (tag !== first) pairs.set(tag, (pairs.get(tag) || 0) + 1);
    }
  const second =
    o.genreB !== first && counts.has(o.genreB)
      ? o.genreB
      : (top([...pairs], (item) => item[1])?.[0] ??
        tags.find(([key]) => key !== first)?.[0]);
  const both = albums
    .filter(({ tags }) => tags.has(first) && tags.has(second))
    .sort((a, b) => b.rows.length - a.rows.length);
  return {
    first,
    second,
    tags: tags.map(([genre, n]) => ({ genre, n, both: pairs.get(genre) || 0 })),
    ...page(both, o, ({ rows, tags }) => ({
      ...label(rows[0]),
      tags: [...tags],
      plays: rows.length,
      evidence: evidence(ctx, rows[0].album, rows),
    })),
  };
}
function releaseHabit(ctx) {
  const timed = times(ctx);
  // A return is evaluated on actual starts, never a continuation after midnight.
  const previously = new Map();
  for (const r of ctx.history)
    if (!previously.has(albumKey(r))) previously.set(albumKey(r), r.day);
  const {
    year,
    month,
    from,
    to,
    week,
    weekday,
    hour,
    atlasWeek,
    atlasDay,
    ...filters
  } = ctx.filters;
  const history = Map.groupBy(
    ctx.history.filter((r) => matches(r, filters)),
    albumKey,
  );
  const years = groups(timed, (r) => r.year)
    .sort(([a], [b]) => b - a)
    .map(([year, rows]) => {
      const unknown = rows.filter((r) => !hasRelease(r)),
        dated = rows.filter(hasRelease),
        recent = dated.filter((r) => r.release === year),
        older = dated.filter((r) => r.release < year);
      const newAlbums = groups(recent, albumKey);
      const returns = [];
      let pending = 0;
      for (const [key, plays] of newAlbums) {
        const debut = previously.get(key);
        if (debut.slice(0, 4) !== String(year)) continue;
        // Use a calendar anniversary, clamping a leap day to February 28.
        const anniversary =
          String(year + 1) +
          (debut.endsWith("02-29") ? "-02-28" : debut.slice(4));
        const later = (history.get(key) || []).filter(
          (r) => r.day >= anniversary,
        );
        if (anniversary > ctx.asOf) {
          pending++;
          continue;
        }
        if (later.length)
          returns.push({
            ...label(plays[0]),
            debut,
            back: later[0].day,
            evidence: evidence(
              ctx,
              plays[0].album + " · from the anniversary",
              later,
            ),
          });
      }
      return {
        year,
        newAlbums: newAlbums.length,
        pending,
        returns,
        recent: measures(recent).seconds,
        older: measures(older).seconds,
        total: measures(rows).seconds,
        unknown: measures(unknown).seconds,
        recentProof: evidence(
          ctx,
          "New releases · " + year,
          mergeSlices(recent),
        ),
        olderProof: evidence(
          ctx,
          "Older releases · " + year,
          mergeSlices(older),
        ),
        missingProof: evidence(
          ctx,
          "Missing release dates · " + year,
          mergeSlices(unknown),
        ),
      };
    });
  return {
    years,
    asOf: ctx.asOf,
    missing: ctx.rows.filter((r) => r.seconds == null).length,
  };
}

const panels = new Map([
  [112, watch],
  [113, dial],
  [114, owns],
  [115, weekend],
  [116, quiet],
  [117, encore],
  [118, jukebox],
  [119, breaks],
  [120, leap],
  [121, different],
  [122, leaders],
  [123, roots],
  [124, years],
  [125, overlap],
  [126, releaseHabit],
]);
export function atlasMore(ctx, options = {}) {
  const panel = number(options.panel, 112, 126, 112);
  return { panel, ...panels.get(panel)(ctx, options) };
}
