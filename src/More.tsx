import { revealSelection } from "./revealSelection";
import { useEffect, useRef, type ReactNode } from "react";
import type { Filters } from "./model";
import "./more.css";

export type MoreProps<T> = {
  data: T;
  options: Filters;
  params: Filters;
  inspect: (key: string, part?: number) => void;
  setOptions: (updates: Filters) => void;
  change: (updates: Filters) => void;
};

export function Proof({
  inspect,
  id,
  children,
}: {
  inspect: MoreProps<unknown>["inspect"];
  id?: string | null;
  children?: ReactNode;
}) {
  if (!id) return children ? <span>{children}</span> : null;
  return (
    <button className="more-proof" onClick={() => inspect(id)}>
      {children ?? "View plays"} <span aria-hidden="true">↗</span>
    </button>
  );
}

const topics = {
  wrappedMore: [
    ["Chart surprises", 82],
    ["Family connections", 87],
    ["Quiz night", 92],
  ],
  recordMore: [["Album habits", 97]],
  atlasMore: [
    ["Daily rituals", 112],
    ["Inside a session", 117],
    ["Genres and eras", 122],
  ],
  consoleMore: [
    ["Chart experiments", 127],
    ["Personal benchmarks", 132],
    ["Behind the numbers", 137],
  ],
} as const;

// A compact navigation label, the full title and the question each view answers.
const questions: Record<number, [string, string, string]> = {
  82: [
    "Household hits",
    "Nobody’s number one",
    "Can a song win the household chart without topping anyone’s personal list?",
  ],
  83: [
    "Close races",
    "The photo finish",
    "How close was the race for the most played song in the final week?",
  ],
  84: [
    "Greatest hits",
    "The accidental greatest hits",
    "Which songs would make your own greatest hits album?",
  ],
  85: [
    "One day",
    "The soundtrack in one day",
    "Which day had the closest mix of artists to your whole listening period?",
  ],
  86: [
    "Staying power",
    "The song that outlasted the hits",
    "Which songs kept turning up without making the weekly top five?",
  ],
  87: [
    "Team effort",
    "We finished it together",
    "Which albums did you cover together without anyone playing every track alone?",
  ],
  88: [
    "Different favorites",
    "Same record, different favorites",
    "When you agree on the album, do you agree on its best song?",
  ],
  89: [
    "Coincidences",
    "Great minds think alike",
    "Who played the same song separately on the same day?",
  ],
  90: [
    "Changing hands",
    "Who took over the turntable?",
    "When did a record become another listener’s favorite?",
  ],
  91: [
    "Votes vs. plays",
    "Votes versus plays",
    "How did the family vote compare with the songs you actually played?",
  ],
  92: [
    "Missing track",
    "The missing track",
    "Can you name the song between its two neighbors?",
  ],
  93: [
    "Guess the split",
    "Who played how much?",
    "Can you spot the real split of plays between listeners?",
  ],
  94: [
    "Guess the year",
    "Which year are we in?",
    "When did these albums first appear in your listening history?",
  ],
  95: [
    "Closest guess",
    "Closest to the count",
    "Who can get closest to the real number?",
  ],
  96: [
    "Odd one out",
    "The odd one out",
    "Which record didn’t belong to this session?",
  ],
  97: [
    "Starting tracks",
    "Where do you drop the needle?",
    "Which track brings you into a record most often?",
  ],
  98: [
    "Last discovery",
    "The last missing song",
    "How many listening days did it take to reach every track, in any order?",
  ],
  99: [
    "Song pairs",
    "My unofficial running order",
    "Which songs keep turning up together despite being far apart on the record?",
  ],
  100: [
    "In installments",
    "Back to the same spot",
    "Which albums did you pick up where you left off on a different day?",
  ],
  101: [
    "Solo plays",
    "Which songs escape the album?",
    "Which tracks do you play on their own and which come with their neighbors?",
  ],
  112: [
    "Like clockwork",
    "You could set a watch by it",
    "Which songs keep returning within the same quarter hour each week?",
  ],
  113: [
    "Peak hours",
    "Is that peak just one Saturday?",
    "Is your busiest hour a regular habit or a handful of long listens?",
  ],
  114: [
    "By half hour",
    "Who owns the morning?",
    "Which artists get a much bigger share of a particular half hour?",
  ],
  115: [
    "Friday afternoons",
    "The weekend starts here",
    "When does Friday start sounding more like your weekend?",
  ],
  116: [
    "Quiet hours",
    "The quiet hour",
    "When is music rarest, and what played on the exceptional days?",
  ],
  117: [
    "Encores",
    "The encore effect",
    "Which tracks went straight back on for another spin?",
  ],
  118: [
    "Album runs",
    "Album night or jukebox?",
    "Did you settle into one record or move between sleeves?",
  ],
  119: [
    "Returns",
    "Back after the break",
    "How often do you pick up with the same artist after a pause?",
  ],
  120: [
    "Time jumps",
    "The biggest leap in time",
    "How far did you travel between two songs in release years?",
  ],
  121: [
    "Artist runs",
    "The longest run without a repeat",
    "How many different artists played before the first one came back?",
  ],
  122: [
    "Leading artists",
    "One artist in disguise",
    "Which genres would fall away if you took out their biggest artist?",
  ],
  123: [
    "New favorites",
    "The genre that grew roots",
    "How long did it take a new style to become part of your rotation?",
  ],
  124: [
    "Music age",
    "What’s behind your music age?",
    "Do you stick to one decade or span several?",
  ],
  125: [
    "Shared tags",
    "The albums between genres",
    "Which records connect two of your favorite styles?",
  ],
  126: [
    "New releases",
    "The new release habit",
    "How much time went to music released the same year you played it?",
  ],
  127: [
    "Compare rankings",
    "Three ways to win",
    "Who wins by plays, listening time and days played?",
  ],
  128: [
    "Remove a day",
    "Would your top five survive a day off?",
    "Which single date made the biggest difference to the chart?",
  ],
  129: [
    "Equal weight",
    "One listener, one vote",
    "What if every listener had an equal say in the household chart?",
  ],
  130: [
    "Minimum time",
    "What counts as a play?",
    "Which favorites survive when you leave out short plays?",
  ],
  131: [
    "Original editions",
    "The chart before grouping",
    "Where would each edition rank if you counted the copies separately?",
  ],
  132: [
    "Different songs",
    "How fresh are 100 plays?",
    "How many different songs fit into each block of 100 plays?",
  ],
  133: [
    "Rank a day",
    "How big was that listening day?",
    "How did one day compare with other matching weekdays?",
  ],
  134: [
    "Halfway dates",
    "The halfway point",
    "When did you reach half of the year’s listening?",
  ],
  135: [
    "50 artists",
    "How long to hear 50 artists?",
    "How quickly did your artist list grow each month?",
  ],
  136: [
    "Typical week",
    "My most typical week",
    "Which real week best represents your usual listening?",
  ],
  137: [
    "Unknown genres",
    "Could unknown genres change the winner?",
    "Could the missing minutes close the gap between your top two genres?",
  ],
  138: [
    "Missing time",
    "How much time is unmeasured?",
    "Which plays count toward your total but have no measured length?",
  ],
  139: [
    "Saved history",
    "What did the archive save?",
    "How different would the charts look without your preserved history?",
  ],
  140: [
    "Missing tracklists",
    "Which tracklist would help most?",
    "Which missing lists keep the most sessions from being checked?",
  ],
  141: [
    "Snapshots",
    "Why did my total change?",
    "Compare two snapshots of the same selection to see exactly which plays changed.",
  ],
};

export function More({
  view,
  panel,
  change,
  options,
  children,
}: {
  view: keyof typeof topics;
  panel: number;
  children: ReactNode;
} & Pick<MoreProps<unknown>, "change" | "options">) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return revealSelection(strip.current);
  }, [panel]);
  const groups = topics[view];
  const [category, start] =
    groups.find(([, id]) => panel >= id && panel < id + 5) ?? groups[0];
  const [, title, question] = questions[panel];
  function open(id: number) {
    if (id === panel) return;
    const keep: Filters = {};
    if (view === "recordMore")
      for (const key of ["albumId", "query", "page"])
        if (options[key]) keep["opt." + key] = options[key];
    change({ view, ...keep, "opt.panel": String(id) });
  }
  return (
    <div className="more" data-topic={panel}>
      {groups.length > 1 && (
        <div
          className="more-groups"
          role="group"
          aria-label="Explore categories"
        >
          {groups.map(([label, id]) => (
            <button
              key={id}
              aria-pressed={category === label}
              onClick={() => start !== id && open(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div
        ref={strip}
        className="more-topics"
        role="group"
        aria-label={category}
      >
        {Array.from({ length: 5 }, (_, i) => start + i).map((id) => (
          <button
            key={id}
            title={questions[id][1]}
            aria-pressed={id === panel}
            onClick={() => open(id)}
          >
            {questions[id][0]}
          </button>
        ))}
      </div>
      <div className="more-title" aria-live="polite">
        <h2>{title}</h2>
        <p>{question}</p>
      </div>
      {children}
    </div>
  );
}
