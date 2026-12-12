export type Grain = "hour" | "weekday" | "week" | "month" | "year";
export type Rank = "trackId" | "artist" | "album" | "genre";
export type Filters = Record<string, string>;
export interface Group {
  value: string;
  label: string;
  artist: string;
  album: string;
  image?: string;
  count: number;
  seconds: number;
  known: number;
}
export interface Highlight {
  value: number;
  median?: number;
  kind?: string;
  count: number;
}
export interface Play {
  id: string;
  track: string;
  trackId: string;
  album: string;
  artist: string;
  genre: string;
  profile: string;
  seconds: number | null;
  zone: string | null;
  at: string;
  source: string;
}
export interface Summary {
  timeZone: string;
  allTime: number;
  genreCoverage?: { total: number; checked: number; tagged: number };
  atlas?: AtlasReport;
  mode: string;
  status: string;
  profiles: string[];
  years: number[];
  count: number;
  seconds: number;
  known: number;
  peak: { weekday: number; hour: number; count: number } | null;
  ranked: Record<Rank | "profile", Group[]>;
  stories: Record<string, Highlight | null>;
  periods: Record<Grain, { plays: number; seconds: number; year?: number }[]>;
  weekly: ListeningStats[][];
  heat: number[][];
  plays: Play[];
  page: number;
  pages: number;
  total: number;
  first?: string;
  last?: string;
}

export interface ListeningStats {
  plays: number;
  seconds: number;
  known: number;
}
export interface GenreTime {
  name: string;
  seconds: number;
  plays: number;
}
export interface TimeBucket {
  weekdays: ListeningStats[];
  key: string;
  label: string;
  from: string;
  to: string;
  seconds: number;
  plays: number;
  genres: GenreTime[];
}
export interface AtlasReport {
  level: "all" | "year" | "month" | "week" | "day";
  weekLabel?: string;
  buckets: TimeBucket[];
  genres: GenreTime[];
  palette: string[];
}
