// Water Sort -- a Unity WebGL build (public/water-sort) hosted on the stage.
// Pour colours between tubes until every tube holds one colour.
//
// The build's page bridge only really implements `ws:play`; the puzzle itself
// is played by clicking tubes. So each phone gets a cursor on the stage: the
// stick steers it, TAP clicks into the Unity canvas. Everyone shares one board.

import { bool, createLoop, num } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer } from './types.js';
import { mountUnityFrame, type FrameCursor } from './unity-frame.js';

/** Stage-widths per second at full stick deflection. */
const CURSOR_SPEED = 0.85;
/** Ignore a resting thumb. */
const DEAD_ZONE = 0.08;

interface Seat {
  player: GamePlayer;
  cursor: FrameCursor;
  x: number;
  y: number;
  tapHeld: boolean;
  playHeld: boolean;
}

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const seats = new Map<string, Seat>();
  const frame = mountUnityFrame(canvas, '/water-sort/index.html', 'ws:ready');
  const aspect = () => canvas.parentElement!.clientWidth / Math.max(1, canvas.parentElement!.clientHeight);

  function publish(): void {
    api.hud([{ label: 'POURERS', value: String(seats.size) }]);
  }

  function addPlayer(player: GamePlayer): void {
    if (seats.has(player.playerId)) return;
    seats.set(player.playerId, {
      player,
      cursor: frame.cursor(player.color, player.name),
      x: 0, y: 0, tapHeld: false, playHeld: false,
    });
    publish();
  }

  function removePlayer(id: string): void {
    seats.get(id)?.cursor.remove();
    seats.delete(id);
    publish();
  }

  roster.forEach(addPlayer);

  const loop = createLoop((dt) => {
    for (const s of seats.values()) {
      const mag = Math.hypot(s.x, s.y);
      if (mag < DEAD_ZONE) continue;
      // Squared response: fine aim near the centre, fast travel at the edge.
      // Y is scaled by the aspect so the cursor moves at one speed in pixels.
      const k = CURSOR_SPEED * mag * dt;
      s.cursor.nudge(s.x * k, s.y * k * aspect());
    }
  });

  return {
    start() {
      publish();
      loop.start();
    },
    stop() {
      loop.stop();
      frame.destroy();
    },
    input(playerId, state) {
      const s = seats.get(playerId);
      if (!s) return;
      s.x = num(state, 'aimX');
      s.y = num(state, 'aimY');

      const tap = bool(state, 'tap');
      if (tap && !s.tapHeld) {
        s.cursor.click();
        api.rumble(playerId, 12);
      }
      s.tapHeld = tap;

      const play = bool(state, 'play');
      if (play && !s.playHeld) frame.post({ type: 'ws:play' });
      s.playHeld = play;
    },
    addPlayer,
    removePlayer,
  };
}

export const waterSort: GameDefinition = {
  id: 'water-sort',
  title: 'Water Sort',
  genre: 'PUZZLE',
  blurb: 'Pour until every tube is one colour. Everyone steers a cursor on the same board.',
  minPlayers: 1,
  maxPlayers: 4,
  accent: ['#22d3ee', '#1e3a8a'],
  thumbnail: '/thumbnails/water-sort.svg',
  startLabel: 'Start pouring',
  layout: {
    main: { kind: 'stick', id: 'aim', label: 'DRAG TO POINT' },
    rows: [[
      { kind: 'button', id: 'tap', label: 'TAP', tone: 'primary' },
      { kind: 'button', id: 'play', label: 'PLAY', tone: 'ghost' },
    ]],
    haptics: true,
  },
  create,
};
