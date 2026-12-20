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
  year?: number;
  kind?: string;
  count: number;
  from?: string;
  to?: string;
  listener?: string;
  room?: string | null;
  pause?: number;
}
export interface Play {
  id: string;
  track: string;
  trackId: string;
  album: string;
  albumId?: string | null;
  artist: string;
  genre: string;
  profile: string;
  seconds: number | null;
  zone: string | null;
  at: string;
  source: string;
  archived?: boolean;
  relinked?: boolean;
  grouped?: boolean;
  remapped?: boolean;
  genreOverride?: boolean;
  contribution?: number | null;
}
export interface ArchiveCounts {
  imported: number;
  archived: number;
  relinked: number;
  grouped?: number;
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
  archive: ArchiveCounts;
  seconds: number;
  known: number;
  tagCheckedAt?: number | null;
  choices: Record<"artist" | "genre", Pick<Group, "value" | "count">[]>;
  peakWeeks: number;
  activeWeeks: number;
  lastSyncedAt?: number | null;
  topDays: number;
  topArtist?: Group;
  detailFrom?: string;
  detailTo?: string;
  selectedFrom: string;
  selectedTo: string;
  peak: { weekday: number; hour: number; count: number } | null;
  ranked: Record<Rank | "profile", Group[]>;
  stories: Record<string, Highlight | null>;
  periods: Record<
    Grain,
    {
      plays: number;
      seconds: number;
      year?: number;
      weekStart?: string;
      from?: string;
      to?: string;
      known: number;
    }[]
  >;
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
