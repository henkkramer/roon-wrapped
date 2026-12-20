import {
  addedTrack,
  credit,
  liveEvidence,
  reviewTracks,
  trackInfo,
  verified,
} from "./edition-tracks.mjs";
export { title } from "./edition-tracks.mjs";
import { albumKey } from "./core.mjs";
import { SubmissionError } from "./submission.mjs";
import {
  albumAssigned,
  formerAssignment,
  originalSong,
  rememberSong,
  songKey,
} from "./track-review.mjs";

// A song can contribute to one ranking across pressings without certifying a
// disc position. Preserve both the original recording and the stricter proof
// required for an ordered run.
const pending = Symbol("matching candidates");
export const pendingAssigned = (row) => !!row[pending]?.assignment;

// Track identities alone are insufficient evidence of order, even after
// approval. Keep the existing whole-edition proof for unaltered pressings.
function ordered(source, main) {
  const from = verified(source),
    to = verified(main);
  if (!from || !to || from.length !== to.length) return;
  const ids = new Map();
  for (const [i, t] of from.entries()) {
    const other = to[i];
    if (
      t.disc !== other.disc ||
      t.number !== other.number ||
      t.title.trim().normalize() !== other.title.trim().normalize()
    )
      return;
    ids.set(t.trackId, other.trackId);
  }
  return ids;
}

function targets(group, heard, editions, additions) {
  const { items, complete } = reviewTracks(
    editions.get(group.target),
    heard,
    group,
    editions,
    additions,
  );
  // A fallback is useful for review, never for automatic recording links.
  const native = items.filter((t) => !t.otherAlbum && !t.partial && !t.added);
  return {
    verified: complete,
    items,
    byId: new Map(items.map((t) => [t.trackId, t])),
    byName: Map.groupBy(native, (t) => t.base),
  };
}

function resolved(row, target, approvedMatch, ordered) {
  return {
    trackId: target.trackId,
    track: target.track,
    recordingId: row.recordingId ?? row.trackId,
    ...(approvedMatch
      ? { approvedMatch: true, reviewed: true }
      : { autoMatched: true }),
    unmatchedEdition: !ordered,
  };
}

// A later assignment of the same song to the same album is a fresh choice.
// Undoing and redoing the original assignment restores its own decisions.
const decisionKey = ({ source, target, assignment }) =>
  JSON.stringify([source, target, assignment]);

function decisionsFor(changes, sources) {
  const decisions = new Map();
  for (const c of changes)
    if (c.kind === "matches")
      for (const decision of c.decisions) {
        // A converted link and a previous group can have conflicting reviews.
        // Index both under the same song and main edition in newest-first order.
        const { source, target, assignment } = decision;
        const converted =
          assignment &&
          sources.get(source)?.row[formerAssignment] === assignment;
        const key = decisionKey(converted ? { source, target } : decision);
        if (!decisions.has(key)) decisions.set(key, decision);
      }
  return decisions;
}

// Some grouped pressings share a bonus song that is absent from the main
// edition. Choose one heard recording deterministically. Never guess between
// two tracks on one pressing or hide a potential match on the main edition.
function linkCompanions(links) {
  const unknown = Array.from(
    links.values(),
    (result) => result[pending],
  ).filter((r) => r?.song.credit && r.song.trackId && !r.assignment);
  const groups = Map.groupBy(unknown, ({ target, song }) =>
    JSON.stringify([target, song.base, song.credit, song.concert]),
  );
  for (const members of groups.values()) {
    if (
      members.length < 2 ||
      new Set(members.map((r) => r.id)).size !== members.length
    )
      continue;
    const { song, dest } = members[0];
    if (
      dest.items.some(
        (t) =>
          !t.added &&
          !t.otherAlbum &&
          !t.partial &&
          t.concert === song.concert &&
          similarity(song.base, t.base) >= 60,
      )
    )
      continue;
    const anchor = members.reduce(
      (first, m) => (m.song.trackId < first.trackId ? m.song : first),
      song,
    );
    for (const member of members)
      links.set(member.source, resolved(member.song, anchor, false, false));
  }
}

export function linkGroupedSongs(rows, albums, editions = [], changes = []) {
  const mains = new Map([...albums.values()].map((g) => [g.target, g]));
  for (const row of rows) {
    if (!row[albumAssigned]) continue;
    const target = albumKey(row);
    if (!albums.has(target) && !mains.has(target))
      mains.set(target, { target, album: row.album });
  }
  if (!mains.size) return rows;
  const byId =
    editions instanceof Map
      ? editions
      : new Map(editions.map((e) => [e.key, e]));
  const concerts = new Map();
  function concertFor(id) {
    if (!concerts.has(id)) concerts.set(id, liveEvidence(byId.get(id)));
    return concerts.get(id);
  }
  const heard = new Map(),
    sources = new Map();
  for (const row of rows) {
    const id = albumKey(row);
    const assignment = row[albumAssigned];
    const group = albums.get(id) ?? (assignment && mains.get(id));
    if (group) {
      const source = songKey(row);
      if (!sources.has(source)) {
        // Moving a song to a studio album must not erase a concert label
        // from the original edition (or turn a studio play into a live one).
        const from = assignment ? originalSong(row) : row;
        const song = trackInfo(
          from.trackId,
          from.track,
          row.artist,
          from.album,
        );
        const sourceId = albumKey(from);
        if (concertFor(sourceId)(from.trackId)) song.concert = true;
        sources.set(source, {
          source,
          id: sourceId,
          row,
          target: group.target,
          sourceAlbum: from.album,
          song,
          assignment,
        });
      }
    }
    if (assignment || !mains.has(id) || !row.trackId || row.unmatchedEdition)
      continue;
    // A listener can confirm a track on its own edition. That still counts
    // as heard, unlike a song moved into this album from elsewhere.
    if (row.remapped && songKey(row) !== JSON.stringify([id, row.trackId]))
      continue;
    if (!heard.has(id)) heard.set(id, new Map());
    heard.get(id).set(row.trackId, row);
  }
  const main = new Map(),
    orders = new Map();
  const decisions = decisionsFor(changes, sources);
  const additions = new Map();
  for (const member of sources.values()) {
    const { source, target, row, assignment, song } = member;
    if (row.reviewed && !assignment) continue;
    const choice = decisions.get(decisionKey(member));
    if (!choice?.addToAlbum) continue;
    if (!additions.has(target)) additions.set(target, new Map());
    additions.get(target).set(source, {
      ...song,
      trackId: song.trackId || "wrapped:" + source,
      concert: choice.concert,
      added: true,
    });
  }
  for (const [id, g] of mains)
    main.set(id, targets(g, heard.get(id), byId, additions.get(id)));
  for (const [id, g] of albums)
    orders.set(id, ordered(byId.get(id), byId.get(g.target)));
  const signature = ({ id, song }) =>
    JSON.stringify([id, song.credit, song.concert, song.base]);
  const names = Map.groupBy(
    sources.values().filter((member) => !member.assignment),
    signature,
  );
  const links = new Map();
  for (const member of sources.values()) {
    const { id, source, target, sourceAlbum, row, assignment } = member;
    // A direct song correction, including "keep as is", takes priority
    // over all automatic links when the main edition changes.
    if (row.reviewed && !assignment) continue;
    const choice = decisions.get(decisionKey(member));
    const dest = main.get(target);
    // When the source and destination are the very same recording, a
    // refresh changes both. Compare against what the listener confirmed.
    const song =
      choice?.sameTrack && typeof choice.concert === "boolean"
        ? { ...member.song, concert: choice.concert }
        : member.song;
    // A credit edit on the very same edition can retain an independently
    // verified position. Moving the play to a different edition cannot.
    const sameTrack =
      assignment &&
      id === target &&
      dest.verified &&
      !dest.byId.get(song.trackId)?.added &&
      compatibleTrack(song, dest.byId.get(song.trackId));
    const unmatchedEdition = !sameTrack;
    const exact = dest.byId.get(orders.get(id)?.get(row.trackId));
    const possible = dest.byName
      .get(song.base)
      ?.filter((t) => t.concert === song.concert);
    // A conflicting label can only be overruled for this specific song,
    // target edition, recording and assignment by an explicit decision.
    const changedPerformance =
      choice?.trackId &&
      !choice.allowPerformanceChange &&
      (dest.byId.get(choice.trackId)?.concert ?? choice.concert) !==
        song.concert;
    // Keep the saved confirmation if metadata is temporarily unavailable.
    // Reopen review when a refreshed tracklist contradicts it.
    const conflict = choice?.sameTrack && dest.verified && !sameTrack;
    if (choice && !changedPerformance && !conflict) {
      if (choice.addToAlbum)
        links.set(source, {
          [addedTrack]: additions.get(target).get(source),
          unmatchedEdition: true,
          approvedMatch: true,
          reviewed: true,
        });
      else if (choice.sameTrack)
        links.set(source, {
          unmatchedEdition,
          reviewed: true,
          approvedMatch: true,
        });
      else if (choice.trackId)
        links.set(
          source,
          resolved(assignment ? originalSong(row) : row, choice, true, false),
        );
      else links.set(source, { unmatchedEdition, reviewed: true });
    } else if (
      !assignment &&
      !changedPerformance &&
      exact &&
      song.base &&
      song.base === exact.base &&
      song.concert === exact.concert &&
      !(song.credit && exact.credit && song.credit !== exact.credit)
    ) {
      links.set(source, resolved(row, exact, false, true));
    } else if (
      !assignment &&
      !changedPerformance &&
      song.base &&
      song.credit &&
      possible?.length === 1 &&
      possible[0].credit === song.credit &&
      names.get(signature(member)).length === 1
    ) {
      links.set(source, resolved(row, possible[0], false, false));
    } else if (assignment || song.base) {
      links.set(source, {
        unmatchedEdition,
        [pending]: { source, id, target, sourceAlbum, song, dest, assignment },
      });
    }
  }
  linkCompanions(links);
  return rows.map((row) => {
    const group = albums.get(albumKey(row));
    if (!group)
      return row[albumAssigned] ? { ...row, ...links.get(songKey(row)) } : row;
    return rememberSong(row, {
      ...row,
      grouped: true,
      albumId: group.target,
      album: group.album,
      image: group.image,
      unmatchedEdition: true,
      ...links.get(songKey(row)),
    });
  });
}

// Similarity is useful for ranking suggestions only. Never apply fuzzy
// matches automatically, even if the group has a single possible track.
function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (Math.min(a.length, b.length) < 4) return 0;
  if (a.startsWith(b + " ") || b.startsWith(a + " ")) return 86;
  const pairs = new Map();
  for (let i = 1; i < a.length; i++) {
    const pair = a.slice(i - 1, i + 1);
    pairs.set(pair, (pairs.get(pair) || 0) + 1);
  }
  let same = 0;
  for (let i = 1; i < b.length; i++) {
    const pair = b.slice(i - 1, i + 1);
    const n = pairs.get(pair);
    if (n) {
      pairs.set(pair, n - 1);
      same++;
    }
  }
  return Math.min(95, Math.round((200 * same) / (a.length + b.length - 2)));
}

const missingTitle = (base) =>
  !base || /^unknown( song| track| title)?$/.test(base);

function compatibleTrack(song, item) {
  return (
    !!item &&
    !missingTitle(song.base) &&
    song.base === item.base &&
    song.concert === item.concert &&
    !(song.credit && item.credit && song.credit !== item.credit)
  );
}

function candidates({ song, dest, assignment, id, target }) {
  if (assignment && missingTitle(song.base)) return [];
  const picks = [];
  for (const item of dest.items) {
    if (item.concert !== song.concert) continue;
    if (item.otherAlbum && !assignment) continue;
    if (assignment && missingTitle(item.base)) continue;
    const score = similarity(song.base, item.base);
    if (score < 60) continue;
    const { trackId, track, artist, disc, number } = item;
    const pick = { trackId, track, artist, disc, number, score };
    if (item.otherAlbum || item.partial || item.added) {
      if (item.trackId === song.trackId && !compatibleTrack(song, item))
        continue;
      const reason = item.added
        ? "A listener added this track in Wrapped."
        : item.otherAlbum
          ? "This track comes from another grouped edition. The full main tracklist is unavailable."
          : "This track appears on a partial list from Roon.";
      picks.push({
        ...pick,
        reason,
        ...(item.added && { added: true }),
        otherAlbum: item.otherAlbum,
        partial: item.partial,
      });
      continue;
    }
    if (assignment && item.trackId === song.trackId) {
      if (!compatibleTrack(song, item)) continue;
      // A verified tracklist is independent evidence even on the original
      // edition. A play must never corroborate itself via the history fallback.
      if (id === target) {
        if (!dest.verified) continue;
        return [
          {
            ...pick,
            sameTrack: true,
            reason:
              "Already on this album. The verified tracklist confirms the song.",
          },
        ];
      }
      return [{ ...pick, reason: "Same track ID and title on this album" }];
    }
    const reason =
      score < 100
        ? "Similar title"
        : !song.credit || !item.credit
          ? "Same title, artist unconfirmed"
          : song.credit !== item.credit
            ? "Same title, different artist"
            : assignment
              ? "Same title and artist"
              : "Multiple tracks share this title";
    picks.push({ ...pick, reason });
  }
  const priority = (pick) => {
    if (!assignment || !song.credit) return 0;
    const artist = credit(pick.artist);
    return artist === song.credit ? 2 : artist ? 0 : 1;
  };
  return picks
    .sort((a, b) => b.score - a.score || priority(b) - priority(a))
    .slice(0, 8);
}

function noMatchReason({ song, dest }) {
  if (missingTitle(song.base))
    return "This play has no usable song title. Choose the track yourself.";
  if (!dest.items.length)
    return "There’s no confirmed tracklist or other play to compare yet.";
  if (
    dest.items.some(
      (t) => t.concert !== song.concert && similarity(song.base, t.base) >= 60,
    )
  )
    return "Live and studio labels differ. If the labels are wrong, choose the track yourself.";
  const sameId = dest.byId.get(song.trackId);
  if (sameId && !compatibleTrack(song, sameId))
    return "The track ID matches, but the title or artist differs. Check the credits before linking these recordings.";
  if (sameId && !dest.verified)
    return "Wrapped needs a verified tracklist to confirm this song on its original album.";
  return "No similar title was found on this album. Choose a track or keep this song separate.";
}

export function matchSuggestions(data) {
  const bySource = new Map();
  for (const row of data.rows) {
    const request = row[pending];
    if (!request) continue;
    const { source, sourceAlbum, assignment } = request;
    if (!bySource.has(source)) {
      const picks = candidates(request);
      bySource.set(source, {
        source,
        sourceAlbum: sourceAlbum || "Unknown album",
        concert: request.song.concert,
        target: albumKey(row),
        album: row.album,
        artist: row.artist || "Unknown artist",
        track: row.track || "Unknown track",
        count: 0,
        candidates: picks,
        ...(assignment && {
          assigned: true,
          [albumAssigned]: assignment,
          ...(!picks.length && { noMatchReason: noMatchReason(request) }),
        }),
      });
    }
    bySource.get(source).count++;
  }
  return [...bySource.values()]
    .filter((s) => s.assigned || s.candidates.length)
    .sort((a, b) => b.count - a.count || a.track.localeCompare(b.track));
}

// A track selector is only opened for one pending song. Keep very long
// discographies out of the admin overview and use the exact same snapshot
// for listing and validating manual choices.
export function matchTracks(data, { source }) {
  const request = data.rows.find((row) => row[pending]?.source === source)?.[
    pending
  ];
  if (!request || (!request.assignment && !candidates(request).length))
    throw new SubmissionError(400, "Choose a song awaiting a match.");
  return {
    tracks: request.dest.items.map(
      ({
        trackId,
        track,
        artist,
        disc,
        number,
        concert,
        added,
        otherAlbum,
        partial,
      }) => ({
        trackId,
        track,
        artist,
        disc,
        number,
        otherAlbum,
        partial,
        ...(added && { added: true }),
        performanceMismatch: concert !== request.song.concert,
      }),
    ),
  };
}

export function matchChange(data, input) {
  const { decisions } = input;
  if (!Array.isArray(decisions) || !decisions.length || decisions.length > 500)
    throw new SubmissionError(400, "Review between 1 and 500 songs at a time.");
  const suggestions = new Map(matchSuggestions(data).map((s) => [s.source, s]));
  const destinations = new Map();
  if (decisions.some((d) => d?.manual))
    for (const row of data.rows) {
      const request = row[pending];
      if (request) destinations.set(request.source, request.dest);
    }
  let count = 0;
  const saved = decisions.map((d) => {
    const song = suggestions.get(d?.source);
    const suggested = song?.candidates.find((t) => t.trackId === d.trackId);
    if (
      d?.addToAlbum !== undefined &&
      (d.addToAlbum !== true ||
        d.trackId !== null ||
        d.manual !== undefined ||
        d.allowPerformanceChange !== undefined)
    )
      throw new SubmissionError(
        400,
        "Add the song or choose an existing track.",
      );
    let choice = suggested;
    if (d?.manual === true) {
      const item = destinations.get(d.source)?.byId.get(d.trackId);
      if (!song || !item)
        throw new SubmissionError(400, "Choose a track on the linked album.");
      const mismatch = item.concert !== song.concert;
      if (
        mismatch !== (d.allowPerformanceChange === true) ||
        (d.allowPerformanceChange !== undefined &&
          typeof d.allowPerformanceChange !== "boolean")
      )
        throw new SubmissionError(
          400,
          "Check the live and studio labels before overriding this match.",
        );
      choice = suggested ?? item;
    } else if (
      d?.allowPerformanceChange !== undefined ||
      d?.manual !== undefined
    ) {
      throw new SubmissionError(
        400,
        "Choose a track before overriding a match.",
      );
    }
    if (!song || (!choice && d.trackId !== null))
      throw new SubmissionError(
        400,
        "Choose one suggested track or keep the song separate.",
      );
    suggestions.delete(d.source);
    count += song.count;
    return {
      source: song.source,
      target: song.target,
      ...(song.assigned && { assignment: song[albumAssigned] }),
      ...(choice?.sameTrack && { sameTrack: true }),
      ...(d.addToAlbum && { addToAlbum: true }),
      ...(d.manual && { manual: true }),
      ...(d.allowPerformanceChange && { allowPerformanceChange: true }),
      trackId: d.trackId,
      concert: song.concert,
      sourceTrack: song.track,
      track: choice?.track ?? song.track,
      album: song.album,
      artist: song.artist,
      count: song.count,
    };
  });
  const n = saved.length;
  const label =
    n === 1
      ? (saved[0].addToAlbum
          ? "Added to album · "
          : saved[0].manual
            ? "Manually matched "
            : saved[0].sameTrack
              ? "Confirmed "
              : saved[0].trackId
                ? "Matched "
                : "Kept separate ") +
        saved[0].track +
        " · " +
        saved[0].album
      : "Reviewed " + n + " song matches";
  return { kind: "matches", decisions: saved, label, count };
}
