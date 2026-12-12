import { prepare } from "../server/core.mjs";

// A small catalog covering shelves where the ordinary, randomly sequenced demo
// is unlikely to contain a qualifying run or nine-month quiet regular.
export function pressing(id, n = 4) {
  return {
    verified: "2024-12-31",
    source: "Fixture",
    expected: n,
    tracks: Array.from({ length: n }, (_, i) => ({
      disc: 1,
      number: i + 1,
      trackId: id + "/" + (i + 1),
      title: id + " song " + (i + 1),
    })),
  };
}
export function batch(album, date, tracks = [1], overrides = {}) {
  const when = Date.parse(date.length === 10 ? date + "T19:00:00Z" : date);
  return tracks.map((track, i) => ({
    id: album + "-" + (overrides.profile ?? "Alex") + "-" + date + "-" + i,
    artist: "Foxglove",
    album,
    albumId: album,
    trackId: album + "/" + track,
    track: album + " song " + track,
    at: new Date(when + i * 60000).toISOString(),
    genre: "Jazz",
    seconds: 60,
    profile: "Alex",
    release: 1988,
    ...overrides,
  }));
}
export function regulars() {
  return Array.from({ length: 9 }, (_, i) => {
    const day = "2024-0" + (i + 1) + "-21";
    return [
      ...batch("Quiet", day),
      ...Array.from({ length: 5 }, (_, j) =>
        batch("Star" + j, day, [1, 1]),
      ).flat(),
    ];
  }).flat();
}
export function editionData() {
  const rows = [
    ...batch("Trap", "2024-02-13", [1, 1, 1, 1, 2]),
    ...batch("Once", "2024-05-01", [1, 2, 3, 4], { release: 1980 }),
    ...batch("Borrow", "2024-05-15", [3], { release: 1990 }),
    ...batch("Borrow", "2024-05-16", [1, 2, 3, 4], {
      profile: "Sam",
      release: 1990,
    }),
    ...batch("Borrow", "2024-05-17", [1, 2, 3, 4], {
      profile: "Sam",
      release: 1990,
    }),
    ...regulars(),
  ];
  return prepare({
    rows,
    mode: "demo",
    asOf: "2024-12-31",
    tracklists: new Map(
      ["Trap", "Once", "Borrow"].map((id) => [id, pressing(id)]),
    ),
  });
}
