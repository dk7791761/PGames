// Gravity Switch -- a Unity 2019 WebGL build (public/gravity-switch, from
// pi_console) hosted on the stage. Flip gravity to roll through each level.
//
// The build's page bridges postMessage to RemoteControlHost:
//   gs:gravity {dir}   pull everything up / down / left / right
//   gs:move {value}    "x|y" in -1..1 for the sliding blocks, "stop" to let go
//   gs:confirm         start, next level, or resume -- whatever is showing
//   gs:restart  gs:pause
// One player drives; anyone else who joins watches until the driver leaves.

import { bool, num } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const BUTTONS: Record<string, Record<string, unknown>> = {
  gup: { type: 'gs:gravity', dir: 'up' },
  gdown: { type: 'gs:gravity', dir: 'down' },
  gleft: { type: 'gs:gravity', dir: 'left' },
  gright: { type: 'gs:gravity', dir: 'right' },
  ok: { type: 'gs:confirm' },
  restart: { type: 'gs:restart' },
  pause: { type: 'gs:pause' },
};
/** Press Start on the build's title panel once it is up. */
const START_BURST_MS = [400, 1200, 2500];

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const seats: GamePlayer[] = [];
  let held: Record<string, boolean> = {};
  let slide = '0|0';
  const timers: number[] = [];

  const frame = mountUnityFrame(canvas, '/gravity-switch/index.html', 'gs:ready', () => {
    for (const ms of START_BURST_MS) timers.push(window.setTimeout(() => frame.post({ type: 'gs:confirm' }), ms));
  });

  const driver = () => seats[0] ?? null;

  function publish(): void {
    const d = driver();
    api.hud([{ label: 'PLAYER', value: d ? d.name : 'waiting', color: d?.color }]);
    for (const p of seats) {
      api.push(p.playerId, p === d
        ? { role: 'PLAYING', msg: 'Arrows flip gravity · stick slides the blocks · OK for next level' }
        : { role: 'WATCHING', msg: `${d?.name ?? 'Someone'} is playing` });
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
    stop() {
      timers.forEach(clearTimeout);
      frame.destroy();
    },
    input(playerId, state) {
      if (driver()?.playerId !== playerId) return;
      const now: Record<string, boolean> = {};
      for (const id of Object.keys(BUTTONS)) {
        now[id] = bool(state, id);
        if (now[id] && !held[id]) frame.post(BUTTONS[id]!);
      }
      held = now;
      // The pad's Y is screen-down; the game's is up.
      const next = `${num(state, 'slideX').toFixed(2)}|${(-num(state, 'slideY')).toFixed(2)}`;
      if (next !== slide) {
        slide = next;
        frame.post({ type: 'gs:move', value: next === '0.00|0.00' ? 'stop' : next });
      }
    },
    addPlayer,
    removePlayer(id) {
      const wasDriver = driver()?.playerId === id;
      const i = seats.findIndex((p) => p.playerId === id);
      if (i >= 0) seats.splice(i, 1);
      // Let go of the slide, or the blocks keep moving for the next driver.
      if (wasDriver) { frame.post({ type: 'gs:move', value: 'stop' }); slide = '0|0'; held = {}; }
      publish();
    },
  };
}

const btn = (id: string, label: string, tone: 'ghost' | 'primary' = 'ghost') => ({ kind: 'button' as const, id, label, tone });

export const gravitySwitch: GameDefinition = {
  id: 'gravity-switch',
  title: 'Gravity Switch',
  genre: 'PUZZLE',
  blurb: 'Flip gravity up, down, left or right to roll the ball home. Every level bends the rules.',
  minPlayers: 1,
  maxPlayers: 1,
  accent: ['#35E0E8', '#0b2530'],
  thumbnail: '/thumbnails/gravity-switch.svg',
  startLabel: 'Flip the switch',
  layout: {
    stats: [{ id: 'role', label: 'YOU ARE', mono: false }],
    main: { kind: 'stick', id: 'slide', label: 'SLIDE BLOCKS' },
    rows: [
      [btn('gleft', '◀'), btn('gup', '▲'), btn('gdown', '▼'), btn('gright', '▶')],
      [btn('ok', 'OK', 'primary'), btn('restart', 'RESTART'), btn('pause', 'PAUSE')],
    ],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
