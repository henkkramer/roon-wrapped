import { createHash } from "node:crypto";
import { matches, measures, selection, dimensions, basis } from "./core.mjs";
import { ages, counts } from "./foundations.mjs";
import { firsts, buildSessions } from "./sessions.mjs";
import { stories } from "./stories.mjs";
import { studio } from "./studio.mjs";
import { records } from "./records.mjs";
import { capsules } from "./capsules.mjs";
import { trends } from "./trends.mjs";
import { family, familyOptions } from "./family.mjs";
import { crates, crateOptions } from "./crates.mjs";
import { patterns, patternOptions } from "./patterns.mjs";

import { albumHabits, habitOptions } from "./album-habits.mjs";
import { wrappedMore, wrappedMoreOptions } from "./wrapped-more.mjs";
import { atlasMore, atlasMoreOptions } from "./atlas-more.mjs";
import { consoleMore, consoleMoreOptions } from "./console-more.mjs";

// Only explicitly registered analyses can run. Options live in an opt.
// namespace so a plugin choice can never silently narrow the base report.
const plugins = new Map([
  ["wrappedMore", { run: wrappedMore, options: wrappedMoreOptions }],
  ["recordMore", { run: albumHabits, options: habitOptions }],
  ["atlasMore", { run: atlasMore, options: atlasMoreOptions }],
  [
    "consoleMore",
    {
      run: (ctx, options) =>
        options.panel === "141" ? { panel: 141 } : consoleMore(ctx, options),
      options: consoleMoreOptions,
    },
  ],
  ["family", { run: family, options: familyOptions }],
  ["crates", { run: crates, options: crateOptions }],
  ["patterns", { run: patterns, options: patternOptions }],
  ["age", { run: ages }],
  ["studio", { run: studio, options: [] }],
  [
    "records",
    {
      run: records,
      options: [
        "panel",
        "calendarMonth",
        "artistId",
        "albumId",
        "cutoff",
        "followup",
        "cohort",
        "recordPage",
        "recordSearch",
        "completedOnly",
      ],
    },
  ],
  ["capsules", { run: capsules, options: ["sunday", "anniversary"] }],
  [
    "trends",
    {
      run: trends,
      options: [
        "panel",
        "aFrom",
        "aTo",
        "aProfile",
        "bFrom",
        "bTo",
        "bProfile",
        "dimension",
      ],
    },
  ],
  [
    "stories",
    { run: stories, options: ["people", "song", "search", "searchPage"] },
  ],
  ["counts", { run: counts }],
  [
    "firsts",
    { run: firsts, options: ["sessionGap", "sessionMinutes", "sessionTracks"] },
  ],
]);
const cachedSessions = new WeakMap();
const filterKeys = [
  ...dimensions,
  "primaryGenre",
  "from",
  "to",
  "atlasWeek",
  "atlasDay",
];
export class InvalidSelection extends Error {}

export function validateDates(filters) {
  for (const key of ["from", "to", "atlasDay", "atlasWeek"]) {
    const date = filters[key];
    if (
      date &&
      (!/^[1-9]\d{3}-\d\d-\d\d$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date)
    )
      throw new InvalidSelection("Choose a valid date.");
  }
  if (
    filters.year &&
    filters.year !== "all" &&
    !/^[1-9]\d{3}$/.test(filters.year)
  )
    throw new InvalidSelection("Choose a valid year.");
  if (filters.from && filters.to && filters.to < filters.from)
    throw new InvalidSelection("Choose an end date on or after the start.");
}

export function analysisFilters(params, data) {
  const filters = Object.fromEntries(
    filterKeys.filter((k) => params[k]).map((k) => [k, params[k]]),
  );
  filters.year ||= filters.from || filters.to ? "all" : data.asOf.slice(0, 4);
  validateDates(filters);
  return filters;
}

function parameters(params, plugin, data) {
  const filters = analysisFilters(params, data);
  const options = {};
  for (const key of plugin.options || []) {
    const value = params["opt." + key];
    if (typeof value === "string" && value.length <= 2048) options[key] = value;
  }
  return { filters, options };
}

function evidenceFor(ctx, requested, part) {
  let found;
  function evidence(label, rows) {
    if (!rows.length) return null;
    // Content addressing means a stale link cannot accidentally point to the
    // next item in a ranking after the collector has refreshed.
    const key = createHash("sha256")
      .update(JSON.stringify([ctx, label, rows.map((r) => r.id)]))
      .digest("base64url")
      .slice(0, 22);
    if (requested === key) {
      const sorted = [...rows].sort(
        (a, b) => a.ms - b.ms || a.id.localeCompare(b.id),
      );
      const pages = Math.ceil(sorted.length / 30);
      const page = Math.min(pages, Math.max(1, parseInt(part, 10) || 1));
      found = {
        label,
        ...measures(sorted),
        page,
        pages,
        rows: sorted
          .slice((page - 1) * 30, page * 30)
          .map(
            ({
              id,
              profile,
              at,
              track,
              artist,
              album,
              genre,
              release,
              seconds,
              image,
            }) => ({
              id,
              profile,
              at,
              track,
              artist,
              album,
              genre,
              release,
              seconds,
              image,
            }),
          ),
      };
    }
    return key;
  }
  return {
    evidence,
    resolve: () => (requested ? found || { expired: true } : null),
  };
}

export function insights(data, params, { ballot } = {}) {
  const view = params.view;
  const plugin = plugins.get(view);
  if (!plugin) throw new InvalidSelection("Unknown analysis.");
  const { filters, options } = parameters(params, plugin, data);
  const selected = selection(data, filters);
  const { revision, asOf, rows: all, indexes } = data;
  const { evidence, resolve } = evidenceFor(
    { revision, view, filters, options },
    params.inspect,
    params.part,
  );
  const householdFilters = { ...filters, profile: undefined };
  const ctx = {
    ...selected,
    ballot,
    editionRows: data[basis]?.rows,
    tracklists: data.tracklists || new Map(),
    catalog: data.catalog || new Map(),
    libraryNotice: data.libraryNotice,
    lastSyncedAt: data.lastSyncedAt,
    artKeys: data.artKeys || new Set(),
    all,
    indexes,
    revision,
    asOf,
    evidence,
    get household() {
      return !filters.profile
        ? selected.rows
        : all.filter((r) => matches(r, householdFilters));
    },
    get sessions() {
      if (!cachedSessions.has(data))
        cachedSessions.set(data, buildSessions(all));
      return cachedSessions.get(data);
    },
  };
  const result = plugin.run(ctx, options);
  return {
    plugin: view,
    revision,
    mode: data.mode,
    timeZone: data.timeZone,
    asOf,
    profiles: [...indexes.profile.keys()].sort(),
    years: [
      ...new Set([Number(asOf.slice(0, 4)), ...all.map((r) => r.year)]),
    ].sort((a, b) => b - a),
    scope: {
      from: ctx.from,
      to: ctx.to,
      ...measures(ctx.rows),
      allTime: all.length,
      album: indexes.album.get(filters.album)?.[0]?.album,
      track: indexes.trackId.get(filters.trackId)?.[0]?.track,
      earliest: ctx.history[0]?.day,
      latest: ctx.history.at(-1)?.day,
    },
    result,
    proof: resolve(),
  };
}
