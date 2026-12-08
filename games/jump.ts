// Jump -- a Unity WebGL build (public/jump, from pi_console) hosted on the
// stage. Hop from platform to platform and don't fall.
//
// The build's page bridges postMessage to RemoteControlHost:
//   jp:jump  jp:double
//   jp:confirm   start from home, restart after game over, or resume
//   jp:restart   jp:pause
// The run is not started for the player: pressed too early, confirm fires
// while the home screen is still animating in, so the phone's START does it.
// One player jumps; anyone else who joins watches until they leave.

import { bool } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const BUTTONS: Record<string, Record<string, unknown>> = {
  jump: { type: 'jp:jump' },
  double: { type: 'jp:double' },
  start: { type: 'jp:confirm' },
  restart: { type: 'jp:restart' },
  pause: { type: 'jp:pause' },
};

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const seats: GamePlayer[] = [];
  let held: Record<string, boolean> = {};
  let loaded = false;

  const frame = mountUnityFrame(canvas, '/jump/index.html', 'jp:ready', () => {
    loaded = true;
    publish();
  });

  const driver = () => seats[0] ?? null;

  function publish(): void {
    const d = driver();
    api.hud([{ label: 'JUMPER', value: d ? d.name : 'waiting', color: d?.color }]);
    for (const p of seats) {
      api.push(p.playerId, p === d
        ? { role: 'JUMPING', msg: loaded ? 'Tap START, then JUMP — DOUBLE for a double jump' : 'Loading the game…' }
        : { role: 'WATCHING', msg: `${d?.name ?? 'Someone'} is jumping` });
    }
  }

  function addPlayer(player: GamePlayer): void {
    if (seats.some((p) => p.playerId === player.playerId)) return;
    seats.push(player);
    publish();
  }

  roster.forEach(addPlayer);

  return {
    start() { publish(); },
    stop() { frame.destroy(); },
    input(playerId, state) {
      if (driver()?.playerId !== playerId) return;
      const now: Record<string, boolean> = {};
      for (const id of Object.keys(BUTTONS)) {
        now[id] = bool(state, id);
        if (now[id] && !held[id]) frame.post(BUTTONS[id]!);
      }
      held = now;
    },
    addPlayer,
    removePlayer(id) {
      const i = seats.findIndex((p) => p.playerId === id);
      if (i >= 0) seats.splice(i, 1);
      held = {};
      publish();
    },
  };
}

const btn = (id: string, label: string, tone: 'ghost' | 'primary' = 'ghost') => ({ kind: 'button' as const, id, label, tone });

export const jump: GameDefinition = {
  id: 'jump',
  title: 'Jump',
  genre: 'ARCADE',
  blurb: 'Tap to hop, tap twice to fly. Platform to platform — one slip and it is over.',
  minPlayers: 1,
  maxPlayers: 1,
  accent: ['#F5A623', '#3a2208'],
  thumbnail: '/thumbnails/jump.svg',
  startLabel: 'Start jumping',
  layout: {
    stats: [{ id: 'role', label: 'YOU ARE', mono: false }],
    main: { kind: 'tap', id: 'jump', label: 'JUMP', hint: 'Tap to hop' },
    rows: [
      [btn('double', 'DOUBLE JUMP', 'primary')],
      [btn('start', 'START'), btn('restart', 'RESTART'), btn('pause', 'PAUSE')],
    ],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
