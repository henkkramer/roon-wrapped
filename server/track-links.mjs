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
const words = (value) =>
  (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const credit = (artist) => {
  const name = words(artist);
  return /^(unknown( artist)?|various( artists)?)$/.test(name) ? "" : name;
};
// Recognise concert labels without treating ordinary titles like "Live
// and Let Die" as a performance annotation.
const live = (name) =>
  /(?:[(\[][^)\]]*|\s[–—-]\s*)\blive\b|\blive(?:[!)]?$|\s+(?:at|from|in|on|recording|version|performance|concert|\d{4})\b)/i.test(
    name ?? "",
  );
const version =
  /\b(?:remaster(?:ed)?|dolby|atmos|stereo|mono|surround|spatial audio|remix|mix|edit|version|acoustic|demo|take|instrumental|bonus track|reissue|deluxe|re-recorded|extended|anniversary edition|radio single)\b/i;

export function title(track, album) {
  let base = (track ?? "").trim().replace(/^[a-h]\d{1,2}[\s.:–—-]+/i, "");
  const concert = live(base) || live(album);
  // Drop only recording labels. A parenthetical such as "(Under the Stars)"
  // can be part of a title, so a partial title needs a listener's decision.
  for (;;) {
    const suffix = base.match(
      /(?:\s*\([^()]*\)|\s*\[[^\[\]]*\]|\s+[–—-]\s+[^–—-]+|\s+(?:\d{4} )?(?:remaster(?:ed)?(?: \d{4})?|dolby(?: atmos)?(?: mix)?))$/i,
    );
    if (!suffix || !suffix.index || !version.test(suffix[0]) || live(suffix[0]))
      break;
    base = base.slice(0, suffix.index).trim();
  }
  return { base: words(base), concert: concert || live(base) };
}

function verified(edition) {
  const tracks = edition?.tracks;
  if (
    !edition?.verified ||
    !tracks?.length ||
    tracks.length !== edition.expected ||
    tracks.some(
      (t) => !t.trackId || !t.title?.trim() || !t.disc || !t.number,
    ) ||
    new Set(tracks.map((t) => t.trackId)).size !== tracks.length
  )
    return;
  return tracks;
}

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

function trackInfo(trackId, track, artist, album, position = {}) {
  const { base, concert } = title(track, album);
  return {
    trackId,
    track,
    artist: artist || "Unknown artist",
    base,
    concert,
    credit: credit(artist),
    ...position,
  };
}

function liveEvidence(edition) {
  const details = edition?.details;
  if (details?.live || live(details?.album)) return () => true;
  const ids = new Set(details?.liveTrackIds);
  for (const t of edition?.tracks ?? [])
    if (t.isLive || live(t.title)) ids.add(t.trackId);
  return (trackId) => ids.has(trackId);
}

function targets(group, heard, edition, concert) {
  const tracks = verified(edition);
  const performers = new Map(
    edition?.details?.recordings?.map((t) => [t.trackId, t.artist]),
  );
  const album = edition?.details?.album || group.album;
  const items = tracks
    ? tracks.map((t) => {
        const row = heard?.get(t.trackId);
        const artist =
          row?.artist ||
          t.artist ||
          performers.get(t.trackId) ||
          (edition.details?.compilation ? undefined : edition.details?.artist);
        const info = trackInfo(t.trackId, t.title, artist, album, {
          disc: t.disc,
          number: t.number,
        });
        if (live(row?.track) || live(row?.album)) info.concert = true;
        return info;
      })
    : [...(heard?.values() || [])].map((r) =>
        trackInfo(r.trackId, r.track, r.artist, r.album),
      );
  for (const item of items) if (concert(item.trackId)) item.concert = true;
  return {
    verified: !!tracks,
    items,
    byId: new Map(items.map((t) => [t.trackId, t])),
    byName: Map.groupBy(items, (t) => t.base),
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
          t.concert === song.concert && similarity(song.base, t.base) >= 60,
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
  for (const [id, g] of mains)
    main.set(id, targets(g, heard.get(id), byId.get(id), concertFor(id)));
  for (const [id, g] of albums)
    orders.set(id, ordered(byId.get(id), byId.get(g.target)));
  const decisions = decisionsFor(changes, sources);
  const signature = ({ id, song }) =>
    JSON.stringify([id, song.credit, song.concert, song.base]);
  const names = Map.groupBy(
    sources.values().filter((member) => !member.assignment),
    signature,
  );
  const links = new Map();
  for (const member of sources.values()) {
    const { id, source, target, sourceAlbum, row, song, assignment } = member;
    // A direct song correction, including "keep as is", takes priority
    // over all automatic links when the main edition changes.
    if (row.reviewed && !assignment) continue;
    const choice = decisions.get(decisionKey(member));
    const dest = main.get(target);
    // A credit edit on the very same edition can retain an independently
    // verified position. Moving the play to a different edition cannot.
    const sameTrack =
      assignment &&
      id === target &&
      dest.verified &&
      compatibleTrack(song, dest.byId.get(song.trackId));
    const unmatchedEdition = !sameTrack;
    const exact = dest.byId.get(orders.get(id)?.get(row.trackId));
    const possible = dest.byName
      .get(song.base)
      ?.filter((t) => t.concert === song.concert);
    // Keep an approval in the journal if a refresh reveals a live recording,
    // but do not use it to bridge live and studio performances.
    const changedPerformance =
      choice?.trackId &&
      (dest.byId.get(choice.trackId)?.concert ?? choice.concert) !==
        song.concert;
    // Keep the saved confirmation if metadata is temporarily unavailable.
    // Reopen review when a refreshed tracklist contradicts it.
    const conflict = choice?.sameTrack && dest.verified && !sameTrack;
    if (choice && !changedPerformance && !conflict) {
      if (choice.sameTrack)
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
    if (assignment && missingTitle(item.base)) continue;
    const score = similarity(song.base, item.base);
    if (score < 60) continue;
    const { trackId, track, artist, disc, number } = item;
    const pick = { trackId, track, artist, disc, number, score };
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
    return "This play has no usable song title. Choose a track in Review songs.";
  if (!dest.items.length)
    return "There’s no confirmed tracklist or other play to compare yet.";
  if (
    dest.items.some(
      (t) => t.concert !== song.concert && similarity(song.base, t.base) >= 60,
    )
  )
    return "The closest titles are a different performance. Live and studio recordings stay separate.";
  const sameId = dest.byId.get(song.trackId);
  if (sameId && !compatibleTrack(song, sameId))
    return "The track ID matches, but the title or artist differs. Check the credits before linking these recordings.";
  if (sameId && !dest.verified)
    return "Wrapped needs a verified tracklist to confirm this song on its original album.";
  return "No similar title was found on this album. Choose a track in Review songs or keep this one separate.";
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

export function matchChange(data, input) {
  const { decisions } = input;
  if (!Array.isArray(decisions) || !decisions.length || decisions.length > 500)
    throw new SubmissionError(400, "Review between 1 and 500 songs at a time.");
  const suggestions = new Map(matchSuggestions(data).map((s) => [s.source, s]));
  let count = 0;
  const saved = decisions.map((d) => {
    const song = suggestions.get(d?.source);
    const choice = song?.candidates.find((t) => t.trackId === d.trackId);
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
      ? (saved[0].sameTrack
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
