// The game stage: a canvas the game owns, a HUD strip the game fills, and the
// results card when the round ends.
//
// React mounts the canvas and then stays out of the way -- the game runs its own
// rAF loop and never triggers a re-render.

import { useEffect, useRef, useState } from 'react';
import { TEAM_COLORS, TEAM_NAMES, type InputState, type PartyRow, type PlayerInfo, type StatePatch } from '@shared/protocol';
import type { GameDefinition, GameInstance, GameOptions, GameResult, HudItem } from '@games/types';

export interface StageHandle {
  /** Feed one relayed controller frame into the running game. */
  input(playerId: string, state: InputState): void;
  addPlayer(player: PlayerInfo): void;
  removePlayer(playerId: string): void;
}

interface StageProps {
  game: GameDefinition;
  players: PlayerInfo[];
  /** Called with the handle once the game is live, and with null when it stops. */
  onReady: (handle: StageHandle | null) => void;
  /** The game wants to push state down to a phone (null = everyone). */
  onPush: (to: string | null, patch: StatePatch) => void;
  onLeave: () => void;
  /** End the game and go straight back to the games menu. */
  onExit: () => void;
  onPlayAgain: () => void;
  /** Settings for this round, e.g. a custom quiz. */
  options?: GameOptions;
  /** The round finished; the app scores it for the party. */
  onFinish?: (results: GameResult[]) => void;
  /** Tonight's party scoreboard, shown under the round's results. */
  party?: PartyRow[];
  teams?: boolean;
  /** In a set: the next game and when it starts on its own. */
  upNext?: { title: string; at: number } | null;
  onNextNow?: () => void;
  onStopSet?: () => void;
}

export function Stage({ game, players, onReady, onPush, onLeave, onExit, onPlayAgain, options, onFinish, party = [], teams = false, upNext = null, onNextNow, onStopSet }: StageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState<HudItem[]>([]);
  const [results, setResults] = useState<GameResult[] | null>(null);
  const idle = useIdle(3000);

  // Callbacks go through refs so the game is created exactly once per round --
  // re-running this effect would restart the match mid-play.
  const push = useRef(onPush);
  push.current = onPush;
  const ready = useRef(onReady);
  ready.current = onReady;
  const finished = useRef(onFinish);
  finished.current = onFinish;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setResults(null);

    let instance: GameInstance | null = null;
    instance = game.create(canvas, {
      hud: setHud,
      push: (to, patch) => push.current(to, patch),
      rumble: (playerId, pattern = 20) => push.current(playerId, { rumble: pattern }),
      finish: (final) => { setResults(final); finished.current?.(final); },
    }, players, options);

    instance.start();
    ready.current({
      input: (id, state) => instance?.input(id, state),
      addPlayer: (p) => instance?.addPlayer(p),
      removePlayer: (id) => instance?.removePlayer(id),
    });

    return () => {
      instance?.stop();
      ready.current(null);
    };
    // `players` is the starting roster; later arrivals come through addPlayer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game]);

  return (
    <section className={idle && !results ? 'stage is-idle' : 'stage'}>
      <div className="stage-bar">
        <button className="btn btn-ghost" onClick={onExit}>
          <span aria-hidden="true">←</span> Back to games
        </button>
        <span className="stage-game">
          <span className="dot is-live" />
          <b>{game.title}</b>
          <span className="mono stage-genre">{game.genre}</span>
        </span>
        <div className="hud">
          {hud.map((item) => (
            <div className="hud-item" key={item.label}>
              <span className="hud-label mono">{item.label}</span>
              <span className="hud-value" style={item.color ? { color: item.color } : undefined}>
                {item.value}
              </span>
            </div>
          ))}
        </div>
        <button className="btn btn-ghost" onClick={onLeave}>Leave room</button>
      </div>

      <div className="stage-canvas">
        <canvas ref={canvasRef} />
        {results && (
          <div className="results-overlay">
            <div className="results card">
              <span className="eyebrow">Round over</span>
              <h2>{results[0] ? `${results[0].name} takes it` : 'Nobody finished'}</h2>
              <ol className="results-list">
                {results.map((r, i) => (
                  <li key={r.playerId}>
                    <span className="results-rank mono">{i + 1}</span>
                    <span className="results-seat" style={{ background: r.color }} />
                    <span className="results-name">{r.name}</span>
                    {r.detail && <span className="results-detail">{r.detail}</span>}
                    <span className="results-score mono">{r.score.toLocaleString()}</span>
                  </li>
                ))}
              </ol>
              {party.some((r) => r.points > 0) && <Tonight party={party} teams={teams} />}
              {upNext ? (
                <>
                  <UpNext title={upNext.title} at={upNext.at} />
                  <div className="results-actions">
                    <button className="btn btn-primary btn-lg" onClick={onNextNow} data-nav-default>Start now</button>
                    <button className="btn btn-ghost btn-lg" onClick={onStopSet}>Stop the set</button>
                  </div>
                </>
              ) : (
                <div className="results-actions">
                  <button className="btn btn-primary btn-lg" onClick={onPlayAgain}>Play again</button>
                  <button className="btn btn-ghost btn-lg" onClick={onLeave}>Back to games</button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** The party so far: points carried across every game played in this room. */
function Tonight({ party, teams }: { party: PartyRow[]; teams: boolean }) {
  const totals = teams
    ? ([0, 1] as const).map((t) => ({ t, points: party.filter((r) => r.team === t).reduce((n, r) => n + r.points, 0) }))
    : [];
  return (
    <div className="tonight">
      <span className="tonight-title">Tonight</span>
      {teams && (
        <div className="tonight-teams">
          {totals.map(({ t, points }) => (
            <span key={t} className="tonight-team">
              <i style={{ background: TEAM_COLORS[t] }} />Team {TEAM_NAMES[t]} <b className="mono">{points}</b>
            </span>
          ))}
        </div>
      )}
      <ol className="tonight-list">
        {party.slice(0, 6).map((r) => (
          <li key={r.playerId}>
            <span className="results-seat" style={{ background: r.color }} />
            <span className="tonight-name">{r.name}</span>
            <span className="tonight-points mono">{r.points} pt{r.points === 1 ? '' : 's'}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** "Up next: Ludo · starting in 9s", counting down. */
function UpNext({ title, at }: { title: string; at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);
  const secs = Math.max(0, Math.ceil((at - now) / 1000));
  return (
    <div className="upnext">
      <span>Up next: <b>{title}</b></span>
      <span className="mono">{secs > 0 ? `starting in ${secs}s` : 'starting…'}</span>
    </div>
  );
}

/** True once the mouse and keyboard have been still for `ms`. While a game
 *  runs the screen's own buttons fade away, so the TV shows the game. */
function useIdle(ms: number): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = window.setTimeout(() => setIdle(true), ms);
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), ms);
    };
    const events = ['pointermove', 'pointerdown', 'keydown'] as const;
    events.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, wake));
    };
  }, [ms]);
  return idle;
}
