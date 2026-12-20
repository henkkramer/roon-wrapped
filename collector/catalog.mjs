// Store only fields used in the dashboard. Never retain track locations,
// playback flags, local paths, playlist membership or reader responses.
const text = (v) => (typeof v === "string" ? v.trim() : "");
const positive = (v) => Number.isFinite(v) && v > 0;
const performer = (t) =>
  text(t.artist) ||
  (t.mainPerformers?.length === 1 ? text(t.mainPerformers[0]?.name) : "");
const months =
  "January February March April May June July August September October November December".split(
    " ",
  );
export function addedDay(value) {
  const day = text(value);
  const long = day.match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/);
  const iso = long
    ? [
        long[3],
        String(months.indexOf(long[2]) + 1).padStart(2, "0"),
        long[1].padStart(2, "0"),
      ].join("-")
    : day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(Date.parse(iso)))
    return;
  if (new Date(iso).toISOString().slice(0, 10) === iso) return iso;
}
function year(a) {
  for (const date of [a.originalReleaseDate, a.year, a.releaseDate, a.date]) {
    const match = String(date ?? "").match(/\b(1\d{3}|2\d{3})\b/);
    if (match) return Number(match[1]);
  }
}
export function catalogDetail(core, key, a, ordered) {
  if (
    !a ||
    a.status !== "Loaded" ||
    a.key !== key ||
    a._incomplete ||
    !text(a.title)
  )
    return null;
  const credits = [];
  for (const c of Array.isArray(a.credited) ? a.credited : []) {
    if (!/^[1-9]\d*$/.test(c?.key) || !text(c.name)) continue;
    const roles = Array.isArray(c.roles)
      ? c.roles.map(text).filter(Boolean)
      : [];
    credits.push({
      id: core + "/" + c.key,
      name: text(c.name),
      role: roles.join(", ") || text(c.role),
    });
  }
  const info = {
    album: text(a.title),
    artist: text(a.artist) || undefined,
    release: year(a),
    image: text(a.image) || undefined,
    source: "Loom",
    inLibrary: a.inLibrary === true,
    added: a.inLibrary === true ? addedDay(a.added) : undefined,
    genres: Array.isArray(a.genres) ? a.genres.map(text).filter(Boolean) : [],
    credits,
    compilation: a.isCompilation === true || a.compilation === true,
    studio:
      a.isLive === false &&
      a.isBootleg !== true &&
      a.isCompilation === false &&
      a.compilation !== true,
  };
  // Album and track flags are independent. A studio reissue can include
  // concert bonus tracks whose titles don't mention the performance.
  if (a.isLive === true) info.live = true;
  if (Array.isArray(a.tracks)) {
    const live = a.tracks
      .filter(
        (t) =>
          t?.isLive === true &&
          /^[1-9]\d*$/.test(t.key) &&
          (ordered || t.albumKey === key),
      )
      .map((t) => core + "/" + t.key);
    if (live.length) info.liveTrackIds = live;
  }
  if (ordered) {
    if (positive(a.lengthSeconds)) info.seconds = a.lengthSeconds;
    info.recordings = a.tracks
      .filter(
        (t) =>
          t.isLive === false &&
          positive(t.length) &&
          performer(t) &&
          text(t.title),
      )
      .map((t) => ({
        trackId: core + "/" + t.key,
        title: text(t.title),
        artist: performer(t),
        seconds: t.length,
      }));
  }
  return info;
}
