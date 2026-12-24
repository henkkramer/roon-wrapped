import { calendar } from "./core.mjs";

// A repeatable household library used only when explicitly running in demo mode.
const records = [
  ["Blue Hour", "Mira Vale", "Glass Houses", "Indie", 1995],
  ["Daydream", "Mira Vale", "Glass Houses", "Indie", 1995],
  ["Side Streets", "Harbor Atlas", "Low Tide", "Electronic", 1998],
  ["Afterglow", "Harbor Atlas", "Low Tide", "Electronic", 1998],
  ["Soft Focus", "Alma Reed", "Sunday Papers", "Jazz", 1974],
  ["Summer Static", "Night Arcade", "Signals", "Electronic", 1986],
  ["Wildflower", "June Rivers", "Out of Season", "Folk", 1971],
  ["Vertigo", "The Satellites", "Orbit", "Rock", 2003],
  ["Slow Motion", "Studio North", "Parallel Lines", "Ambient", 2017],
  ["Velvet Morning", "Aster Lane", "Pink Noise", "Soul", 2022],
  ["Open Water", "Cedar Field", "Landmarks", "Folk", 2012],
  ["Lost in Stereo", "Echo Park", "Late Checkout", "Indie", 1995],
];

const demoKey = (album, artist) => JSON.stringify([album, artist]);
const sleeves = new Map(
  [
    ...new Set(records.map((r) => r[2])),
    "Early Check-in",
    "The Long Way",
    "Mirror Lake",
    "After the Last Train",
    "The Slow Road",
    "Pocket Radio",
  ].map((name, i) => [name, "sleeve-" + i]),
);
// Geometric covers are generated only for the fictional demo library.
export function demoArt(key) {
  const name = [...sleeves].find(([, id]) => id === key)?.[0];
  if (!name) return null;
  const i = Number(key.split("-")[1]),
    h = (i * 139 + 198) % 360;
  const curves = Array.from(
    { length: 11 },
    (_, j) =>
      `<path d="M-20 ${j * 9 + 110} Q${(i % 5) * 60} ${30 + (i % 3) * 70 + j * 8} 290 ${160 + j * 16}" fill="none" stroke="#fff4dd" stroke-width="2.5"/>`,
  ).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
 <rect width="256" height="256" fill="hsl(${h},36%,24%)"/>
 <circle cx="${56 + (i % 4) * 48}" cy="${60 + (i % 3) * 24}" r="62" fill="hsl(${(h + 140) % 360},76%,71%)"/>
 <g transform="rotate(${((i % 5) - 2) * 16},128,128)">${curves}</g>
 <rect x="14" y="214" width="228" height="31" fill="#221d28"/>
 <text x="24" y="235" fill="#fff4dd" font-family="sans-serif" font-size="16" letter-spacing="1">${name.toUpperCase()}</text></svg>`;
  return { bytes: Buffer.from(svg), mime: "image/svg+xml" };
}

function demoCatalog() {
  const entries = [
    ...records,
    ["", "Echo Park", "Early Check-in", "Indie", 1989],
    ["", "June Rivers", "The Long Way", "Folk", 1977],
    ["", "Alma Reed", "Mirror Lake", "Jazz", 1981],
  ];
  const catalog = new Map(
    entries.map(([, artist, album, genre, release], i) => [
      demoKey(album, artist),
      {
        album,
        artist,
        genres: [genre],
        release,
        added: "2019-02-01",
        inLibrary: true,
        source: "Demo",
        image: sleeves.get(album),
        seconds: i === 1 ? 408 : 1620 + i * 50,
        credits: [
          {
            id: "player-" + (i % 4),
            role: "Drums",
            name: ["Kit Lane", "Jude Moss", "Lou Vale", "Ari Vega"][i % 4],
          },
        ],
      },
    ]),
  );
  catalog.get(demoKey("Late Checkout", "Echo Park")).originals = [
    {
      trackId: "demo-track-11",
      originalId: demoKey("Early Check-in", "Echo Park"),
      originalTrackId: "demo-original-2",
    },
  ];
  return catalog;
}
// Two late-night albums give the demo a discovery in each year, a long
// uninterrupted side, repeat visits, a loan and an incomplete playthrough.
// These fictional rows never enter the collector or the live database.
function evenings(rows, catalog, now) {
  const editions = [];
  const year = calendar(now).year;
  const titles = [
    "Signal Box",
    "Old Maps",
    "A Seat by the Window",
    "Red Sky",
    "Northbound",
    "Crossing",
    "Still Awake",
    "Night Orchard",
    "The Long Bridge",
    "First Light",
    "Daybreak",
    "Home Again",
  ];
  for (const [y, album, artist] of [
    [year - 1, "The Slow Road", "Orchard Street"],
    [year, "After the Last Train", "Pale Lanterns"],
  ]) {
    const id = demoKey(album, artist);
    const tracks = titles.map((title, i) => ({
      disc: i < 6 ? 1 : 2,
      number: (i % 6) + 1,
      trackId: "night-" + id + "-" + i,
      title,
    }));
    const full = tracks.map((_, i) => i);
    const start = Date.UTC(y, 1, 6, 22, 31);
    if (start > now.getTime()) continue;
    const meta = {
      artist,
      album,
      albumId: id,
      genre: "Jazz",
      image: sleeves.get(album),
      release: 2018,
    };
    catalog.set(id, {
      ...meta,
      genres: ["Jazz"],
      added: y + "-02-05",
      inLibrary: true,
      source: "Demo",
      seconds: 5400,
      credits: [],
    });
    editions.push([
      id,
      {
        source: "Demo",
        verified: now.toISOString(),
        expected: tracks.length,
        tracks,
      },
    ]);
    function play(day, profile, order) {
      order.forEach((index, i) => {
        const at = start + day * 86400000 + i * 450000;
        if (at + 450000 > now.getTime()) return;
        rows.push({
          ...meta,
          id: "night-" + y + "-" + day + "-" + i,
          trackId: tracks[index].trackId,
          track: tracks[index].title,
          profile,
          at: new Date(at).toISOString(),
          seconds: 450,
          zone: "Reading room",
          interval: true,
          source: "Demo",
        });
      });
    }
    play(0, "Alex", full);
    play(3, "Sam", [0]);
    play(5, "Alex", [0, 1, 2, 2, 3, 4]);
    if (y === year) play(15, "Alex", full);
  }
  return editions;
}

// This record is a team effort. Two profiles cover the whole tracklist,
// one resumes on another day and one pair recurs away from its album order.
function sharedRecord(rows, catalog, now) {
  const album = "Pocket Radio",
    artist = "The Silhouettes";
  const albumId = demoKey(album, artist),
    release = calendar(now).year - 1;
  const tags = {
    album,
    artist,
    albumId,
    release,
    image: sleeves.get(album),
    genre: "Indie",
    genres: ["Indie", "Electronic"],
  };
  const tracks = [
    "Runway",
    "Green Lights",
    "In Reverse",
    "Half a Mile",
    "Lift Off",
    "Skylight",
  ].map((title, i) => ({
    disc: 1,
    number: i + 1,
    title,
    trackId: "radio-" + i,
  }));
  for (const year of [release, release + 1]) {
    for (const [day, profile, order] of [
      [5, "Taylor", [0, 1]],
      [6, "Taylor", [2, 3]],
      [9, "Sam", [4, 5]],
      [14, "Taylor", [0, 3]],
      [21, "Taylor", [0, 3]],
    ]) {
      order.forEach((index, i) => {
        const start = Date.UTC(year, 0, day, 10, 0) + i * 180000;
        if (start + 180000 > now.getTime()) return;
        rows.push({
          ...tags,
          id: "radio-" + start,
          trackId: tracks[index].trackId,
          track: tracks[index].title,
          profile,
          at: new Date(start).toISOString(),
          seconds: 180,
          zone: "Study",
          interval: true,
          source: "Demo",
        });
      });
    }
  }
  catalog.set(albumId, {
    ...tags,
    inLibrary: true,
    added: release + "-01-03",
    source: "Demo",
    seconds: 1080,
    credits: [],
  });
  return [
    albumId,
    {
      verified: now.toISOString(),
      expected: tracks.length,
      source: "Demo",
      tracks,
    },
  ];
}

export function demoData(now = new Date()) {
  let seed = 8123;
  const rand = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  const rows = [],
    start = Date.UTC(calendar(now).year - 1, 0, 1);
  for (let day = start; day < now.getTime(); day += 86400000) {
    for (const [index, profile] of ["Taylor", "Alex", "Sam"].entries()) {
      if (rand() < 0.42) continue;
      let at =
        day +
        ((index === 0 ? 17 : index === 1 ? 8 : 13) + Math.floor(rand() * 5)) *
          3600000;
      let song = Math.floor(rand() * records.length);
      const n = 2 + Math.floor(rand() * 10);
      for (let j = 0; j < n && at <= now.getTime(); j++) {
        if (j && rand() > 0.29)
          song = Math.floor(rand() ** 1.5 * records.length);
        const [track, artist, album, genre, release] = records[song],
          seconds = 156 + Math.floor(rand() * 110);
        rows.push({
          id: "demo-" + rows.length,
          trackId: "demo-track-" + song,
          track,
          artist,
          album,
          image: sleeves.get(album),
          albumId:
            album === "Glass Houses" || album === "Signals"
              ? demoKey(album, artist)
              : null,
          genre,
          release,
          profile,
          at: new Date(at).toISOString(),
          seconds,
          zone: profile + " room",
          interval: true,
          source: "Demo",
        });
        at += seconds * 1000;
      }
    }
  }
  const catalog = demoCatalog();
  const nights = evenings(rows, catalog, now);
  return {
    rows,
    catalog,
    artKeys: new Set(sleeves.values()),
    tracklists: new Map([
      ...nights,
      sharedRecord(rows, catalog, now),
      [
        demoKey("Signals", "Night Arcade"),
        {
          verified: now.toISOString(),
          expected: 4,
          source: "Demo",
          tracks: ["Summer Static", "Waves", "Reflections", "Neon School"].map(
            (title, i) => ({
              disc: 1,
              number: i + 1,
              trackId: i ? "signal-" + i : "demo-track-5",
              title,
            }),
          ),
        },
      ],
      [
        demoKey("Early Check-in", "Echo Park"),
        {
          verified: now.toISOString(),
          expected: 3,
          source: "Demo",
          tracks: ["An Open Door", "Lost in Stereo", "Radio Silence"].map(
            (title, i) => ({
              disc: 1,
              number: i + 1,
              trackId: "demo-original-" + (i + 1),
              title,
            }),
          ),
        },
      ],
      [
        JSON.stringify(["Glass Houses", "Mira Vale"]),
        {
          verified: now.toISOString(),
          expected: 2,
          source: "Demo",
          tracks: [
            { disc: 1, number: 1, trackId: "demo-track-0", title: "Blue Hour" },
            { disc: 1, number: 2, trackId: "demo-track-1", title: "Daydream" },
          ],
        },
      ],
    ]),
    coverage: [{ start, end: now.getTime(), profile: null }],
    status: "Demo library",
    mode: "demo",
  };
}
