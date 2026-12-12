import React, { useEffect, useRef, useState } from "react";
import { formatDate as date } from "./timezone";
import type { Filters } from "./model";
import {
  FamilyChart,
  Scrapbook,
  type ChartData,
  type ScrapData,
} from "./FamilyJournal";
import "./family.css";

type GameId = "truths" | "sleeve" | "mystery" | "higher";
type Panel = GameId | "chart" | "trophies" | "scrapbook";
type Inspect = (id: string) => void;
type Option = { label: string; feedback?: string; evidence?: string };
type Album = {
  label: string;
  detail: string;
  count: number;
  image: string | null;
  evidence: string;
};
type Round = {
  choices: Option[];
  answer: number;
  evidence?: string;
  image?: string;
  tiles?: number[];
  pair?: [Album, Album];
  tracks?: { label: string; detail: string }[];
};
type Trophy = {
  title: string;
  description: string;
  unit: string;
  records: {
    profile: string;
    at: string;
    score: number;
    evidence: string;
  }[];
};
type Report = { profile: string | null } & (
  | { panel: GameId; rounds: Round[]; deck: string }
  | { panel: "chart"; chart: ChartData }
  | { panel: "trophies"; trophies: Trophy[] }
  | { panel: "scrapbook"; scrapbook: ScrapData }
);

const panels: Record<Panel, string> = {
  truths: "Two truths and a lie",
  sleeve: "Name that sleeve",
  mystery: "The mystery day",
  higher: "Higher or lower?",
  chart: "Family Top 40",
  trophies: "Record book",
  scrapbook: "Scrapbook",
};

const games: Record<GameId, { title: string; hint: string; empty: string }> = {
  truths: {
    title: "Spot the lie",
    hint: "Two claims check out. Vote for the invented one. Genre comparisons use each play’s primary tag.",
    empty: "Try another period with at least three different songs.",
  },
  sleeve: {
    title: "Name that sleeve",
    hint: "Turn over a tile or risk a guess. Each extra tile costs one point.",
    empty:
      "This game needs two different album covers in the artwork cache. Try a wider selection or wait for artwork to arrive.",
  },
  mystery: {
    title: "Which day was this?",
    hint: "Five songs from the same day, in order. Pick the date to reveal the full soundtrack.",
    empty:
      "Pick a period with at least two days that each have five different songs and distinct soundtracks.",
  },
  higher: {
    title: "Higher or lower?",
    hint: "Did the second album get more plays than the first? Keep the streak alive as the gap narrows.",
    empty:
      "Try a longer period with two or more albums with different play counts.",
  },
};
const points = (n: number) => n + (n === 1 ? " point" : " points");

function TileBoard({
  round,
  shown,
  reveal,
  turn,
  choose,
  onFailure,
}: {
  round: Round;
  shown: number;
  reveal: boolean;
  turn: (count: number) => void;
  choose: (tile: number) => void;
  onFailure: () => void;
}) {
  return (
    <div className="fn-tiles">
      <img
        alt={reveal ? round.choices[round.answer].label : "Mystery album cover"}
        src={"/api/art/" + encodeURIComponent(round.image!)}
        onError={onFailure}
      />
      {!reveal &&
        Array.from({ length: 16 }, (_, i) =>
          round.tiles!.indexOf(i) < shown ? (
            <span key={i} />
          ) : (
            <button
              key={i}
              aria-label={"Reveal tile " + (i + 1)}
              onClick={() => {
                choose(i);
                turn(shown + 1);
              }}
            >
              {String(i + 1).padStart(2, "0")}
            </button>
          ),
        )}
    </div>
  );
}

function RecordPair({
  pair,
  reveal,
  inspect,
}: {
  pair: [Album, Album];
  reveal: boolean;
  inspect: Inspect;
}) {
  return (
    <div className="fn-pair">
      {pair.map((a, i) => (
        <div key={i}>
          <div className="fn-vinyl" aria-hidden="true">
            {a.image && (
              <img
                alt=""
                src={"/api/art/" + encodeURIComponent(a.image)}
                onError={(e) => (e.currentTarget.hidden = true)}
              />
            )}
          </div>
          <div>
            <b>{a.label}</b>
            <small>{a.detail}</small>
          </div>
          <strong>
            {i && !reveal ? "?" : a.count.toLocaleString("en-GB")}
          </strong>{" "}
          {a.count === 1 && (!i || reveal) ? "play" : "plays"}
          {reveal && (
            <button className="fn-link" onClick={() => inspect(a.evidence)}>
              Show plays ↗
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

type Vote = { choice: number; points: number };
type Score = { points: number; streak: number; best: number };
function scoreRounds(history: Vote[][], players: number) {
  return Array.from({ length: players }, (_, index) => {
    const total: Score = { points: 0, streak: 0, best: 0 };
    for (const votes of history) {
      const n = votes[index]?.points ?? 0;
      total.points += n;
      total.streak = n ? total.streak + 1 : 0;
      total.best = Math.max(total.best, total.streak);
    }
    return total;
  });
}

function Game({
  panel,
  rounds,
  players,
  changePlayers,
  inspect,
  deal,
}: {
  panel: GameId;
  rounds: Round[];
  players: number;
  changePlayers: (n: number) => void;
  inspect: Inspect;
  deal: () => void;
}) {
  const [history, setHistory] = useState<Vote[][]>([]);
  const [votes, setVotes] = useState<Vote[]>([]);
  const [handoff, setHandoff] = useState(false);
  const [shown, setShown] = useState(1);
  const [tiles, setTiles] = useState<number[]>([]);
  const [failed, setFailed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const update = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const game = games[panel];
  const round = rounds[history.length];
  const reveal = votes.length === players;
  const scores = scoreRounds(reveal ? [...history, votes] : history, players);
  const reward = panel === "sleeve" ? 17 - shown : 1;
  const order = tiles.length ? tiles : round?.tiles;
  function vote(choice: number) {
    if (reveal || handoff || failed) return;
    const updated = [
      ...votes,
      { choice, points: choice === round.answer ? reward : 0 },
    ];
    setVotes(updated);
    setHandoff(updated.length < players);
  }
  function next() {
    setHistory([...history, failed ? [] : votes]);
    setShown(1);
    setTiles([]);
    setVotes([]);
    setFailed(false);
    setHandoff(false);
    stage.current?.scrollTo(0, 0);
  }
  if (!rounds.length)
    return (
      <div className="fn-empty">
        <h2>{game.title}</h2>
        <p>{game.empty}</p>
      </div>
    );
  const top = Math.max(...scores.map((s) => s.points));
  const finished = !round;
  const left = history.length === 0 && votes.length === 0 && shown === 1;
  return (
    <div className={"fn-stage fn-" + panel} ref={stage}>
      <div className="fn-topline">
        <span className="eyebrow">
          {finished
            ? "Final score"
            : "Round " + (history.length + 1) + " of " + rounds.length}
        </span>
        <div className="fn-controls">
          {left && (
            <label>
              Players{" "}
              <select
                value={players}
                onChange={(e) => changePlayers(Number(e.target.value))}
              >
                {Array.from({ length: 8 }, (_, i) => (
                  <option key={i}>{i + 1}</option>
                ))}
              </select>
            </label>
          )}
          {document.fullscreenEnabled && (
            <button
              className="fn-subtle"
              onClick={() =>
                void (
                  document.fullscreenElement
                    ? document.exitFullscreen()
                    : stage.current?.requestFullscreen()
                )?.catch(() => {})
              }
            >
              {fullscreen ? "Exit full screen" : "Full screen"}
            </button>
          )}
          {!finished && (
            <button className="fn-subtle" onClick={deal}>
              New deal
            </button>
          )}
        </div>
      </div>
      {finished ? (
        <div className="fn-finish">
          <span className="eyebrow">{game.title}</span>
          <h2>
            {players === 1
              ? points(top)
              : scores.filter((s) => s.points === top).length > 1
                ? "It’s a tie!"
                : "Player " +
                  (scores.findIndex((s) => s.points === top) + 1) +
                  " wins!"}
          </h2>
          <button className="fn-primary" onClick={deal}>
            Play again
          </button>
        </div>
      ) : handoff ? (
        <div className="fn-finish">
          <span className="eyebrow">Vote saved for this round</span>
          <h2>Pass to player {votes.length + 1}</h2>
          <button className="fn-primary" onClick={() => setHandoff(false)}>
            I’m ready
          </button>
        </div>
      ) : (
        <div className="fn-game-body">
          <div className="fn-question">
            <h2>{game.title}</h2>
            <p>{game.hint}</p>
            {round.tracks && (
              <ol className="fn-clues">
                {round.tracks.map((t, i) => (
                  <li key={i}>
                    <b>{t.label}</b> · {t.detail}
                  </li>
                ))}
              </ol>
            )}
            {round.image && !failed && (
              <div className="fn-sleeve-wrap">
                <TileBoard
                  key={round.image}
                  round={{ ...round, tiles: order }}
                  shown={shown}
                  reveal={reveal}
                  turn={setShown}
                  choose={(tile) =>
                    setTiles([
                      ...order!.slice(0, shown),
                      tile,
                      ...order!.slice(shown).filter((i) => i !== tile),
                    ])
                  }
                  onFailure={() => setFailed(true)}
                />
                {!reveal && (
                  <div className="fn-controls">
                    <button
                      disabled={shown === 16}
                      className="fn-subtle"
                      onClick={() => setShown(shown + 1)}
                    >
                      Reveal a tile
                    </button>
                    <b aria-live="polite">{points(reward)} left</b>
                  </div>
                )}
              </div>
            )}
            {round.pair && (
              <RecordPair pair={round.pair} reveal={reveal} inspect={inspect} />
            )}
          </div>
          <div className="fn-answers">
            {failed ? (
              <>
                <p>We couldn’t load this cover. Skip to the next round.</p>
                <button className="fn-primary" onClick={next}>
                  Skip cover
                </button>
              </>
            ) : (
              <>
                <div className="eyebrow" aria-live="polite">
                  {reveal
                    ? players === 1
                      ? votes[0].points
                        ? "Correct! +" + points(votes[0].points)
                        : "Better luck next time"
                      : votes.filter((v) => v.points).length +
                        " of " +
                        players +
                        " correct"
                    : players === 1
                      ? "Your call"
                      : "Player " + (votes.length + 1) + " · Your turn"}
                </div>
                {round.choices.map((choice, index) => {
                  const right = index === round.answer;
                  const voters = votes.flatMap((v, i) =>
                    v.choice === index ? [i + 1] : [],
                  );
                  const label =
                    panel === "mystery" ? date(choice.label) : choice.label;
                  return reveal ? (
                    <div
                      className={"fn-result" + (right ? " fn-right" : "")}
                      key={index}
                    >
                      <small>
                        {right
                          ? panel === "truths"
                            ? "✓ The lie"
                            : "✓ Correct answer"
                          : panel === "truths"
                            ? "True"
                            : ""}
                        {voters.length > 0
                          ? players === 1
                            ? " · Your pick"
                            : " · Chosen by " +
                              voters.map((v) => "P" + v).join(", ")
                          : ""}
                      </small>
                      <b>{label}</b>
                      {choice.feedback && (
                        <button
                          className="fn-link"
                          onClick={() => inspect(choice.evidence!)}
                        >
                          {choice.feedback} ↗
                        </button>
                      )}
                    </div>
                  ) : (
                    <button
                      key={index}
                      className="fn-option"
                      onClick={() => vote(index)}
                    >
                      <span>{String.fromCharCode(65 + index)}</span>
                      {label}
                    </button>
                  );
                })}
                {reveal && (
                  <div className="fn-controls">
                    {round.evidence && (
                      <button
                        className="fn-subtle"
                        onClick={() => inspect(round.evidence!)}
                      >
                        {panel === "mystery"
                          ? "Full soundtrack ↗"
                          : "See plays ↗"}
                      </button>
                    )}
                    <button className="fn-primary" onClick={next}>
                      {history.length + 1 === rounds.length
                        ? "Final score"
                        : "Next round"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
      <div className="fn-scores" aria-label="Scoreboard">
        {scores.map((s, i) => (
          <span key={i}>
            <b>{players > 1 ? "Player " + (i + 1) : "Score"}</b>{" "}
            {points(s.points)}
            {panel === "higher" &&
              (finished ? " · Best streak " + s.best : " · Streak " + s.streak)}
          </span>
        ))}
      </div>
    </div>
  );
}

function Trophies({
  trophies,
  profile,
  inspect,
}: {
  trophies: Trophy[];
  profile: string | null;
  inspect: Inspect;
}) {
  return (
    <>
      <div className="fn-intro">
        <h2>
          {profile ? profile + "’s record book" : "The family record book"}
        </h2>
        <p>
          {profile
            ? "Personal bests for this selection. Choose all profiles to compete for the family trophies."
            : "Follow each trophy through the family. Every new high score below shows the exact play that set it."}{" "}
          Scores start fresh for the filtered dates. Ties stay with the first
          recorded holder.
        </p>
      </div>
      <div className="fn-trophies">
        {trophies.map((t, i) => {
          const winner = t.records[0];
          return (
            <article key={i}>
              <span className="eyebrow">Trophy 0{i + 1}</span>
              <h2>{t.title}</h2>
              <p>{t.description}</p>
              {winner ? (
                <>
                  <div className="fn-holder">
                    <strong>{winner.score}</strong>
                    <b>
                      {winner.score === 1 ? t.unit.slice(0, -1) : t.unit}
                      <br />
                      {winner.profile}
                    </b>
                    <button
                      className="fn-link"
                      onClick={() => inspect(winner.evidence)}
                    >
                      {date(winner.at, true)} ↗
                    </button>
                  </div>
                  <details>
                    <summary>Record history · {t.records.length}</summary>
                    <ol>
                      {t.records.map((r, j) => {
                        const previous = t.records[j + 1];
                        return (
                          <li key={j}>
                            <button onClick={() => inspect(r.evidence)}>
                              <span>
                                {r.profile}{" "}
                                {!previous
                                  ? "set the mark"
                                  : previous.profile === r.profile
                                    ? "beat their own score"
                                    : "took the crown from " + previous.profile}
                              </span>
                              <b>{r.score} ↗</b>
                              <small>{date(r.at, true)}</small>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </details>
                </>
              ) : (
                <p>No qualifying plays in this selection.</p>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}

export default function Family({
  data,
  options,
  setOptions,
  inspect,
}: {
  data: Report;
  options: Filters;
  setOptions: (updates: Filters) => void;
  inspect: Inspect;
}) {
  const [players, setPlayers] = useState(1);
  return (
    <div className="fn" data-panel={data.panel}>
      <div className="fn-menu" role="group" aria-label="Family night">
        {(Object.keys(panels) as Panel[]).map((id) => (
          <button
            key={id}
            aria-pressed={id === data.panel}
            onClick={() =>
              setOptions({ panel: id, deal: "", scrapDay: "", chartYear: "" })
            }
          >
            {panels[id]}
          </button>
        ))}
      </div>
      {data.panel === "chart" ? (
        <FamilyChart
          key={data.chart.year}
          data={data.chart}
          setOptions={setOptions}
          inspect={inspect}
        />
      ) : data.panel === "scrapbook" ? (
        <Scrapbook
          key={data.profile}
          data={data.scrapbook}
          profile={data.profile}
          inspect={inspect}
          setOptions={setOptions}
        />
      ) : data.panel === "trophies" ? (
        <Trophies
          trophies={data.trophies}
          profile={data.profile}
          inspect={inspect}
        />
      ) : (
        <Game
          key={data.deck}
          panel={data.panel}
          rounds={data.rounds}
          players={players}
          changePlayers={setPlayers}
          inspect={inspect}
          deal={() =>
            setOptions({
              deal: String((Number.parseInt(options.deal, 10) || 0) + 1),
            })
          }
        />
      )}
    </div>
  );
}
