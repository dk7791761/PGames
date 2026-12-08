// TEMPLATE -- copy to games/<your-id>.ts, rename, and fill in the TODOs.
// See docs/ADD_A_GAME.md. This file sits outside games/ so it isn't compiled.
//
// A Unity WebGL build in public/<your-id>/ hosted on the stage. Messages:
//   host -> build   xx:players {names}     line-up at kick-off
//                   xx:press {seat, id}    a phone button went down
//   build -> host   xx:ready (handled by the frame), xx:state, xx:over

import { bool } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const PREFIX = 'xx'; // TODO: a short prefix nobody else uses, e.g. 'mg' for Mini Golf
const BUTTONS = ['jump', 'action'] as const; // TODO: the ids of your phone buttons

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const players: GamePlayer[] = [...roster];
  const held = new Map<string, Record<string, boolean>>();
  let over = false;

  // Swap the stage canvas for the Unity page. Messages posted before the
  // build says `${PREFIX}:ready` are queued, not lost.
  const frame = mountUnityFrame(canvas, `/${'TODO-your-id'}/index.html`, `${PREFIX}:ready`);

  function publish(): void {
    api.hud([{ label: 'PLAYERS', value: String(players.length) }]);
    // Text and readouts for the phones; keys match the layout below.
    api.push(null, { msg: 'Tap JUMP to jump' });
  }

  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin) return;
    const d = e.data as { type?: unknown; winner?: number } | null;
    if (!d || typeof d.type !== 'string' || !d.type.startsWith(`${PREFIX}:`)) return;
    if (d.type === `${PREFIX}:over` && !over) {
      over = true;
      // Best first. Equal scores side by side share a place in the party scores.
      const results: GameResult[] = players.map((p, i) => ({
        playerId: p.playerId, name: p.name, color: p.color, score: i === d.winner ? 1 : 0,
      })).sort((a, b) => b.score - a.score);
      api.finish(results);
    }
  };
  window.addEventListener('message', onMessage);

  return {
    start() {
      frame.post({ type: `${PREFIX}:players`, names: players.map((p) => p.name) });
      publish();
    },
    stop() {
      window.removeEventListener('message', onMessage);
      frame.destroy();
    },
    input(playerId, state) {
      const seat = players.findIndex((p) => p.playerId === playerId);
      if (seat < 0) return;
      const prev = held.get(playerId) ?? {};
      const now: Record<string, boolean> = {};
      for (const id of BUTTONS) {
        now[id] = bool(state, id);
        // React to the press, not to every frame the button is held.
        if (now[id] && !prev[id]) frame.post({ type: `${PREFIX}:press`, seat, id });
      }
      held.set(playerId, now);
    },
    addPlayer(player) {
      if (!players.some((p) => p.playerId === player.playerId)) players.push(player);
      publish();
    },
    removePlayer(id) {
      const i = players.findIndex((p) => p.playerId === id);
      if (i >= 0) players.splice(i, 1);
      held.delete(id);
      publish();
    },
  };
}

export const myGame: GameDefinition = {
  id: 'TODO-your-id',
  title: 'TODO Title',
  genre: 'PARTY', // CLASSIC, SPORTS, BOARD, PUZZLE, ARCADE, PARTY or QUIZ
  blurb: 'TODO: one or two plain sentences for the game picker.',
  minPlayers: 1,
  maxPlayers: 4,
  accent: ['#ED1C24', '#2B323E'],
  thumbnail: '/thumbnails/TODO-your-id.svg',
  startLabel: 'Start',
  layout: {
    stats: [{ id: 'score', label: 'SCORE' }],
    main: { kind: 'tap', id: 'jump', label: 'JUMP', hint: 'Tap to jump' },
    rows: [[{ kind: 'button', id: 'action', label: 'ACTION', tone: 'primary' }]],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
