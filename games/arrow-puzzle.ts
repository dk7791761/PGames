// Arrow Puzzle -- a Unity WebGL build (public/arrow-puzzle, from pi_console)
// hosted on the stage. Fire each arrow off the board without hitting another.
//
// The build's page bridges postMessage to RemoteControlHost:
//   ap:focus {dir}   move the highlight to the next arrow that way
//   ap:select        fire the highlighted arrow
//   ap:zoom {dir}    in / out / reset
//   ap:play          reload the current level
// The build opens straight into its current level, so nothing is sent to
// start it. Reloads are spaced out: each load blocks input while its camera
// intro plays and then restores the blocked state it found, so a second
// reload landing inside the first one's intro leaves input blocked for good.
// It is a puzzle, so everyone in the room steers the same highlight.

import { bool } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const BUTTONS: Record<string, Record<string, unknown>> = {
  up: { type: 'ap:focus', dir: 'up' },
  down: { type: 'ap:focus', dir: 'down' },
  left: { type: 'ap:focus', dir: 'left' },
  right: { type: 'ap:focus', dir: 'right' },
  fire: { type: 'ap:select' },
  zin: { type: 'ap:zoom', dir: 'in' },
  zout: { type: 'ap:zoom', dir: 'out' },
  zreset: { type: 'ap:zoom', dir: 'reset' },
  replay: { type: 'ap:play' },
};
/** Longer than the level intro, during which a second reload would lock input. */
const REPLAY_GAP_MS = 3000;

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const players: GamePlayer[] = [];
  const held = new Map<string, Record<string, boolean>>();
  let lastReplay = 0;

  const frame = mountUnityFrame(canvas, '/arrow-puzzle/index.html', 'ap:ready');

  function publish(): void {
    api.hud([{ label: 'PUZZLERS', value: String(players.length) }]);
    api.push(null, { role: 'PUZZLER', msg: 'Arrows pick an arrow · FIRE sends it flying' });
  }

  function addPlayer(player: GamePlayer): void {
    if (players.some((p) => p.playerId === player.playerId)) return;
    players.push(player);
    publish();
  }

  roster.forEach(addPlayer);

  return {
    start() { publish(); },
    stop() { frame.destroy(); },
    input(playerId, state) {
      const prev = held.get(playerId) ?? {};
      const now: Record<string, boolean> = {};
      for (const id of Object.keys(BUTTONS)) {
        now[id] = bool(state, id);
        if (!now[id] || prev[id]) continue;
        if (id === 'replay') {
          if (Date.now() - lastReplay < REPLAY_GAP_MS) continue;
          lastReplay = Date.now();
        }
        frame.post(BUTTONS[id]!);
      }
      held.set(playerId, now);
    },
    addPlayer,
    removePlayer(id) {
      held.delete(id);
      const i = players.findIndex((p) => p.playerId === id);
      if (i >= 0) players.splice(i, 1);
      publish();
    },
  };
}

const btn = (id: string, label: string, tone: 'ghost' | 'primary' = 'ghost') => ({ kind: 'button' as const, id, label, tone });

export const arrowPuzzle: GameDefinition = {
  id: 'arrow-puzzle',
  title: 'Arrow Puzzle',
  genre: 'PUZZLE',
  blurb: 'Clear the board one arrow at a time — fire the wrong one and it crashes. Solve it together.',
  minPlayers: 1,
  maxPlayers: 4,
  accent: ['#ED1C24', '#2B323E'],
  thumbnail: '/thumbnails/arrow-puzzle.svg',
  startLabel: 'Start the puzzle',
  layout: {
    stats: [{ id: 'role', label: 'YOU ARE', mono: false }],
    main: { kind: 'none' },
    rows: [
      [btn('zout', 'ZOOM −'), btn('up', '▲'), btn('zin', 'ZOOM +')],
      [btn('left', '◀'), btn('fire', 'FIRE', 'primary'), btn('right', '▶')],
      [btn('zreset', 'RESET VIEW'), btn('down', '▼'), btn('replay', 'REPLAY')],
    ],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
