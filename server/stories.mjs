import {
  albumKey,
  dayMs,
  hasRelease,
  hasArtist,
  measures,
  musicAge,
  ranking,
} from "./core.mjs";
import { recapMilestone, recapOpener } from "./sessions.mjs";
import { listeningSlices, mergeSlices } from "./hours.mjs";
import { timeZone } from "./timezone.mjs";

const songInfo = (row) => ({
  id: row.trackId,
  track: row.track,
  artist: row.artist,
  image: row.image || null,
});
const fmt = (n) => n.toLocaleString("en-GB");
const plays = (n) => fmt(n) + (n === 1 ? " play" : " plays");
const duration = (seconds) => {
  if (seconds < 60) return Math.round(seconds) + "s";
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? fmt(minutes) + "m"
    : fmt(Math.floor(minutes / 60)) +
        "h " +
        String(minutes % 60).padStart(2, "0") +
        "m";
};
const shortDay = (day) =>
  new Date(day).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const clock = (h) => String(h).padStart(2, "0") + ":00";
const iso = (n) => new Date(n * dayMs).toISOString().slice(0, 10);
const dayIndex = (day) => Date.parse(day) / dayMs;
const byTime = (a, b) => a.ms - b.ms || a.id.localeCompare(b.id);
const strongest = (groups) =>
  [...groups].sort(
    ([a, x], [b, y]) =>
      y.length - x.length || String(a).localeCompare(String(b), "en"),
  )[0];
function link(ctx, label, rows) {
  return rows.length ? ctx.evidence(label, rows) : null;
}

function alterEgo(ctx, tracks, artists, dated) {
  const { rows } = ctx;
  if (rows.length < 20) {
    return {
      title: "The opening act",
      facts: [
        {
          text:
            plays(rows.length) +
            " across " +
            fmt(tracks.length) +
            (tracks.length === 1 ? " track." : " different tracks.") +
            " Your listening nickname unlocks after 20 plays.",
          evidence: link(ctx, "Opening act", rows),
        },
      ],
    };
  }
  const [band, shift] = strongest(
    Map.groupBy(rows, (r) => Math.floor(r.hour / 6)),
  );
  const era = strongest(
    Map.groupBy(dated, (r) => Math.floor(r.release / 10) * 10),
  );
  const explorer = tracks.length / rows.length >= 0.6;
  const timeName = ["Midnight", "Breakfast", "Matinée", "Evening"][band];
  const role =
    era && Number(ctx.to.slice(0, 4)) - era[0] >= 25
      ? "Archivist"
      : explorer
        ? "Scout"
        : "Resident DJ";
  const facts = [
    {
      text:
        plays(shift.length) +
        " between " +
        clock(6 * band) +
        " and " +
        clock(6 * band + 6) +
        ", a favorite six-hour stretch.",
      evidence: ctx.evidence("Favorite listening hours", shift),
    },
  ];
  if (era)
    facts.push({
      text:
        "The " +
        era[0] +
        "s led with " +
        plays(era[1].length) +
        " out of " +
        fmt(dated.length) +
        " with a release year.",
      evidence: ctx.evidence(era[0] + "s releases", era[1]),
    });
  facts.push({
    text:
      fmt(tracks.length) +
      (tracks.length === 1 ? " track and " : " different tracks and ") +
      fmt(artists.length) +
      (artists.length === 1 ? " named artist in " : " named artists in ") +
      plays(rows.length) +
      ". " +
      (explorer
        ? "The crates are still full of discoveries."
        : "Some records have a permanent spot on the turntable."),
    evidence: ctx.evidence("Listening variety", rows),
  });
  return { title: "The " + timeName + " " + role, facts };
}

// A start instant on a local wall clock can be 23 or 25 hours from
// yesterday. Slide over ISO day labels, keeping all seven dates in scope.
export function obsession(ctx, slices = ctx.rows) {
  const first = dayIndex(ctx.from),
    last = dayIndex(ctx.to) - 6;
  if (last < first || ctx.rows.length < 20) return null;
  const windows = new Map();
  for (const row of slices) {
    const date = dayIndex(row.day);
    for (
      let start = Math.max(first, date - 6);
      start <= Math.min(last, date);
      start++
    ) {
      if (!windows.has(start))
        windows.set(start, { plays: 0, seconds: 0, artists: new Map() });
      const w = windows.get(start);
      if (row.first !== false) w.plays++;
      const seconds = row.seconds ?? 0;
      w.seconds += seconds;
      if (hasArtist(row) && seconds > 0)
        w.artists.set(row.artist, (w.artists.get(row.artist) || 0) + seconds);
    }
  }
  let winner;
  for (const [start, w] of windows) {
    if (w.plays < 20 || w.seconds < 7200) continue;
    for (const [artist, seconds] of w.artists) {
      const share = seconds / w.seconds;
      if (
        !winner ||
        share > winner.share ||
        (share === winner.share && seconds > winner.seconds)
      ) {
        winner = {
          artist,
          from: iso(start),
          to: iso(start + 6),
          seconds,
          total: w.seconds,
          share,
          plays: w.plays,
        };
      }
    }
  }
  if (!winner) return null;
  const week = mergeSlices(
    slices.filter((r) => r.day >= winner.from && r.day <= winner.to),
  );
  return {
    ...winner,
    unknown: week.filter((r) => r.seconds == null).length,
    evidence: ctx.evidence("All seven days", week),
    artistEvidence: ctx.evidence(
      winner.artist + " during the seven days",
      week.filter((r) => r.artist === winner.artist),
    ),
  };
}

// The previous play must be the actual preceding event. An excluded play
// may break a gap, but it can never create one.
export function comeback(ctx) {
  const selected = new Set(ctx.rows.map((r) => r.id));
  const tracks = new Set(ctx.rows.map((r) => r.trackId));
  const groups = Map.groupBy(
    ctx.history.filter((r) => tracks.has(r.trackId)),
    (r) => r.trackId,
  );
  let winner;
  for (const events of groups.values()) {
    const gaps = [];
    for (let i = 1; i < events.length; i++) {
      const gap = dayIndex(events[i].day) - dayIndex(events[i - 1].day);
      if (gap >= 90) gaps.push({ i, gap });
    }
    for (const [k, { i, gap }] of gaps.entries()) {
      if (i < 2 || !selected.has(events[i].id)) continue;
      const renewed = events
        .slice(i, gaps[k + 1]?.i)
        .filter((r) => selected.has(r.id));
      if (renewed.length < 2) continue;
      if (
        !winner ||
        renewed.length > winner.renewed.length ||
        (renewed.length === winner.renewed.length && gap > winner.gap)
      ) {
        winner = { events, i, gap, renewed };
      }
    }
  }
  if (!winner) return null;
  const { events, i, gap, renewed } = winner;
  const previous = events[i - 1];
  return {
    ...songInfo(events[i]),
    priorDay: previous.day,
    returnDay: events[i].day,
    gap,
    priorCount: i,
    renewed: renewed.length,
    evidence: ctx.evidence("Last play before the break and the return", [
      previous,
      ...renewed,
    ]),
    priorEvidence: ctx.evidence(
      "All earlier plays of this track",
      events.slice(0, i),
    ),
    renewedEvidence: ctx.evidence("Plays since the return", renewed),
  };
}

function anthem(ctx, participants, songs) {
  if (participants.length < 2) return [];
  const shared = [];
  for (const events of songs.values()) {
    const byListener = Map.groupBy(events, (r) => r.profile);
    if (byListener.size !== participants.length) continue;
    const counts = participants.map(
      (name) => new Set(byListener.get(name).map((r) => r.day)).size,
    );
    shared.push({
      events,
      counts,
      minimum: Math.min(...counts),
      total: counts.reduce((s, n) => s + n, 0),
    });
  }
  shared.sort(
    (a, b) =>
      b.minimum - a.minimum ||
      b.total - a.total ||
      a.events[0].track.localeCompare(b.events[0].track, "en") ||
      a.events[0].trackId.localeCompare(b.events[0].trackId),
  );
  return shared.slice(0, 5).map(({ events, counts, minimum, total }) => ({
    ...songInfo(events[0]),
    minimum,
    total,
    listeners: participants.map((profile, i) => ({
      profile,
      days: counts[i],
      evidence: ctx.evidence(
        profile + " · " + events[0].track,
        events.filter((r) => r.profile === profile),
      ),
    })),
    evidence: ctx.evidence("Household anthem · " + events[0].track, events),
  }));
}

function firstPlays(ctx, profiles, options, defaultTrack) {
  // Search every stored track, even when the period or profile currently
  // selected has no plays of it. Show which listeners have no entry.
  const songs = ctx.indexes?.trackId ?? Map.groupBy(ctx.all, (r) => r.trackId);
  const search = String(options.search || "")
    .trim()
    .slice(0, 100)
    .toLocaleLowerCase("en");
  const matches = [...songs.values()].filter(
    ([r]) =>
      !search ||
      [r.track, r.artist, r.album].some((s) =>
        s?.toLocaleLowerCase("en").includes(search),
      ),
  );
  matches.sort(
    (a, b) => b.length - a.length || a[0].track.localeCompare(b[0].track, "en"),
  );
  const events = options.song
    ? songs.get(options.song)
    : songs.get(defaultTrack) || matches[0];
  const pages = Math.max(1, Math.ceil(matches.length / 10));
  const page = /^\d+$/.test(options.searchPage)
    ? Math.max(1, Math.min(pages, Number(options.searchPage)))
    : 1;
  const lookup = {
    choices: matches.slice((page - 1) * 10, page * 10).map((events) => ({
      ...songInfo(events[0]),
      album: events[0].album,
      count: events.length,
    })),
    count: matches.length,
    page,
    pages,
  };
  if (!events) return { ...lookup, selected: null };
  const first = [...Map.groupBy(events, (r) => r.profile).values()]
    .map((group) => group[0])
    .sort(byTime);
  const byStart = Map.groupBy(first, (r) => r.ms);
  const ranks = new Map();
  let place = 1;
  for (const [ms, group] of byStart) {
    ranks.set(ms, place);
    place += group.length;
  }
  const absent = profiles.filter(
    (profile) => !first.some((r) => r.profile === profile),
  );
  return {
    ...lookup,
    selected: {
      ...songInfo(events[0]),
      album: events[0].album,
      absent,
      history: first.map((r) => ({
        profile: r.profile,
        at: r.at,
        rank: ranks.get(r.ms),
        tied: byStart.get(r.ms).length > 1,
        evidence: ctx.evidence(r.profile + " · First recorded play", [r]),
      })),
      evidence: ctx.evidence("First recorded plays across profiles", first),
    },
  };
}

const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
function quiz(ctx, rows, participants, tracks) {
  if (participants.length < 2 || new Set(rows.map((r) => r.profile)).size < 2)
    return [];
  const categories = [
    ["Song", tracks, (r) => r.track, (r) => r.artist],
    ["Album", Map.groupBy(rows, albumKey), (r) => r.album, (r) => r.artist],
    [
      "Habit",
      Map.groupBy(rows, (r) => r.weekday * 24 + r.hour),
      (r) =>
        weekdays[r.weekday] +
        "s between " +
        clock(r.hour) +
        " and " +
        clock((r.hour + 1) % 24),
      () => timeZone,
    ],
  ];
  const pools = categories.map(([kind, groups, title, subtitle]) => {
    const candidates = [...groups.values()].filter((events) =>
      title(events[0]),
    );
    candidates.sort((a, b) => b.length - a.length || byTime(a[0], b[0]));
    return candidates.slice(0, 8).map((events) => {
      const byProfile = Map.groupBy(events, (r) => r.profile);
      const scores = participants
        .map((profile) => ({
          profile,
          plays: byProfile.get(profile)?.length || 0,
        }))
        .sort((a, b) => b.plays - a.plays);
      const winners = scores
        .filter((s) => s.plays === scores[0].plays)
        .map((s) => s.profile);
      const item = events[0];
      return {
        kind,
        title: title(item),
        question:
          kind === "Habit"
            ? "Who started the most songs on " + title(item) + "?"
            : kind === "Album"
              ? "Who played the most tracks from this album?"
              : "Who played this song most often?",
        subtitle: subtitle(item),
        image: kind === "Habit" ? null : item.image || null,
        scores,
        winners,
        evidence: ctx.evidence(kind + " · " + title(item), events),
      };
    });
  });
  return Array.from({ length: 8 }, (_, i) =>
    pools.map((pool) => pool[i]).filter(Boolean),
  ).flat();
}

function scenario(ctx, rows, artists, tracks, dated, label, slices) {
  function top(groups, key) {
    return groups.slice(0, 5).map((g) => ({
      label: g.label,
      artist: g.artist,
      count: g.count,
      image: g.image,
      evidence: link(
        ctx,
        label + " · " + g.label,
        rows.filter((r) => (r[key] || "Unknown") === g.value),
      ),
    }));
  }
  return {
    ...measures(rows),
    seconds: measures(slices).seconds,
    age: musicAge(rows, Number(ctx.to.slice(0, 4))),
    artists: top(artists, "artist"),
    tracks: top(tracks, "trackId"),
    evidence: link(ctx, label, mergeSlices(slices)),
    ageEvidence: link(ctx, label + " · Music age", dated),
  };
}

function recap(ctx, base, ego, week, returning, opener, milestone, slices) {
  if (!base.plays) return [];
  const track = base.tracks[0],
    artist = base.artists[0],
    age = base.age;
  const hours = Array.from(
    Map.groupBy(slices, (r) => r.hour),
    ([hour, events]) => ({ hour, events, seconds: measures(events).seconds }),
  ).sort((a, b) => b.seconds - a.seconds || a.hour - b.hour);
  const peak = hours[0]?.seconds > 0 ? hours[0] : null;
  const cards = [
    {
      title: "Listening time",
      headline: base.known ? duration(base.seconds) : plays(base.plays),
      text: base.known
        ? plays(base.plays) +
          " in this selection." +
          (base.plays === base.known
            ? ""
            : " Durations missing for " + plays(base.plays - base.known) + ".")
        : "No durations were recorded for these plays.",
      evidence: base.evidence,
    },
  ];
  if (peak) {
    const timed = mergeSlices(peak.events.filter((r) => r.seconds));
    cards.push({
      title:
        hours[1]?.seconds === peak.seconds ? "Joint peak hour" : "Peak hour",
      headline: clock(peak.hour),
      text:
        duration(peak.seconds) +
        " of listening between " +
        clock(peak.hour) +
        " and " +
        clock((peak.hour + 1) % 24) +
        " (" +
        timeZone +
        "). Each minute counts in the hour it played.",
      evidence: ctx.evidence("Listening during the peak hour", timed),
    });
  }
  if (track)
    cards.push({
      title:
        base.tracks[1]?.count === track.count ? "Joint top track" : "Top track",
      headline: track.label,
      image: track.image,
      text:
        (hasArtist(track) ? track.artist + " · " : "") +
        plays(track.count) +
        (track.count > 1 ? ". Someone knew where the replay button was." : "."),
      evidence: track.evidence,
    });
  if (artist)
    cards.push({
      title:
        base.artists[1]?.count === artist.count
          ? "Joint top artist"
          : "Top artist",
      headline: artist.label,
      image: artist.image,
      text: plays(artist.count) + " in this selection.",
      evidence: artist.evidence,
    });
  if (age.value != null)
    cards.push({
      title: "Music age",
      headline: fmt(age.value) + " years",
      text:
        "The middle release year across " +
        plays(age.count) +
        " was " +
        age.median +
        ". Imagine being 16 back then.",
      evidence: base.ageEvidence,
    });
  if (week)
    cards.push({
      title: "Seven days, one obsession",
      headline: week.artist,
      text:
        (100 * week.share).toFixed(1) +
        "% of measured listening time, " +
        shortDay(week.from) +
        " – " +
        shortDay(week.to) +
        ".",
      evidence: week.evidence,
    });
  if (returning)
    cards.push({
      title: "The comeback tour",
      headline: returning.track,
      image: returning.image,
      text:
        "Back after " +
        fmt(returning.gap) +
        " days between recorded plays of this track. " +
        plays(returning.renewed) +
        " since its return. Includes earlier history.",
      evidence: returning.evidence,
    });
  if (opener)
    cards.push({
      title: "Opening act",
      headline: opener.track,
      image: opener.image,
      text:
        (opener.qualified === 1
          ? "This song opened the only long session."
          : "This song opened " +
            fmt(opener.count) +
            " of " +
            fmt(opener.qualified) +
            " long sessions.") +
        " We counted sessions of at least 30 minutes with three or more plays." +
        (opener.tied ? " Tied for first." : ""),
      evidence: opener.evidence,
    });
  if (milestone)
    cards.push({
      title: "Milestone",
      headline: "Play " + fmt(milestone.count),
      text: milestone.tied
        ? "Several plays started at the same time, including “" +
          milestone.track +
          "”. Their exact order is unknown."
        : "“" +
          milestone.track +
          "”" +
          (hasArtist(milestone) ? " by " + milestone.artist : "") +
          " reached this milestone in the selection.",
      image: milestone.image,
      evidence: milestone.evidence,
    });
  if (base.plays >= 20)
    cards.push({
      title: "Listening alter ego",
      headline: ego.title,
      text: ego.facts[0].text,
      evidence: ego.facts[0].evidence,
    });
  return cards;
}

export function stories(ctx, options = {}) {
  const { rows } = ctx;
  const tracks = ranking(rows, "trackId"),
    artists = ranking(rows.filter(hasArtist), "artist");
  const dated = rows.filter(hasRelease);
  const ego = alterEgo(ctx, tracks, artists, dated);
  const slices = listeningSlices(
    { rows: ctx.all, asOf: ctx.asOf },
    ctx.filters,
  );
  const week = obsession(ctx, slices),
    returning = comeback(ctx);
  const original = scenario(
    ctx,
    rows,
    artists,
    tracks,
    dated,
    "Original selection",
    slices,
  );
  const frozen = new Set(artists.slice(0, 5).map((g) => g.value));
  const remaining = rows.filter((r) => !frozen.has(r.artist || "Unknown"));
  const alternative = scenario(
    ctx,
    remaining,
    ranking(remaining.filter(hasArtist), "artist"),
    ranking(remaining, "trackId"),
    remaining.filter(hasRelease),
    "Without the original top five",
    slices.filter((r) => !frozen.has(r.artist)),
  );
  const profiles = [...new Set(ctx.all.map((r) => r.profile))].sort((a, b) =>
    a.localeCompare(b, "en"),
  );
  let participants = profiles;
  if (options.people) {
    try {
      const names = JSON.parse(options.people);
      if (Array.isArray(names) && names.every((p) => profiles.includes(p)))
        participants = profiles.filter((p) => names.includes(p));
    } catch {
      /* An invalid URL selection falls back to the full household. */
    }
  }
  const household = ctx.household.filter((r) =>
    participants.includes(r.profile),
  );
  const householdTracks = Map.groupBy(household, (r) => r.trackId);
  const anthems = anthem(ctx, participants, householdTracks);
  const firsts = firstPlays(
    ctx,
    profiles,
    options,
    ctx.filters.trackId || anthems[0]?.id || tracks[0]?.value,
  );
  return {
    resetYear: ctx.all.some((r) => String(r.year) === ctx.filters.year)
      ? ctx.filters.year
      : "all",
    cards: recap(
      ctx,
      original,
      ego,
      week,
      returning,
      recapOpener(ctx),
      recapMilestone(ctx),
      slices,
    ),
    original,
    alternative,
    ego,
    week,
    returning,
    profiles,
    participants,
    anthems,
    firsts,
    inactive: participants.filter(
      (p) => !household.some((r) => r.profile === p),
    ),
    quiz: quiz(ctx, household, participants, householdTracks),
    from: ctx.from,
    to: ctx.to,
    asOf: ctx.asOf,
  };
}
