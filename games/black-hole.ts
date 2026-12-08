// Black Hole -- a Unity WebGL build (public/black-hole) hosted on the stage.
// Roll a hole around the city and swallow everything smaller than you.
//
// The build takes remote input through its page bridge: `bh:input {x, y}` feeds
// RemoteControlHost.ApplyRemoteInput, `bh:play` presses "Go!". That host object
// only exists once the boot screen's "Play Game" has been picked, and there is
// no message for that, so the stage clicks it. One hole, so the first seat
// drives; anyone else who joins watches until the driver leaves.

import { bool, num } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

/** Centre of the boot screen's "Play Game" button, as a fraction of the stage. */
const BOOT_PLAY_BUTTON = { x: 0.5, y: 0.58 };
/** The boot UI ignores clicks for a moment after the build reports ready, and
 *  the menu scene takes a moment to load after one lands, so keep checking. */
const BOOT_POLL_MS = 1500;
const BOOT_MAX_TRIES = 12;

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const seats: GamePlayer[] = [];
  let playHeld = false;
  let bootTimer = 0;

  /** Click "Play Game" until RemoteControlHost shows up, then press "Go!". */
  function boot(tries: number): void {
    const host = frame.hasObject('RemoteControlHost');
    if (host) { frame.post({ type: 'bh:play' }); return; }
    if (tries >= BOOT_MAX_TRIES) return; // leave it to a mouse on the screen
    frame.clickAt(BOOT_PLAY_BUTTON.x, BOOT_PLAY_BUTTON.y);
    bootTimer = window.setTimeout(() => boot(tries + 1), BOOT_POLL_MS);
  }

  const frame = mountUnityFrame(canvas, '/black-hole/index.html', 'bh:ready', () => {
    bootTimer = window.setTimeout(() => boot(0), BOOT_POLL_MS);
  });

  const driver = () => seats[0] ?? null;

  function publish(): void {
    const d = driver();
    api.hud([{ label: 'DRIVER', value: d ? d.name : 'waiting', color: d?.color }]);
    for (const p of seats) api.push(p.playerId, { role: p === d ? 'DRIVING' : 'WATCHING' });
  }

  function addPlayer(player: GamePlayer): void {
    if (seats.some((p) => p.playerId === player.playerId)) return;
    seats.push(player);
    publish();
  }

  function removePlayer(id: string): void {
    const wasDriver = driver()?.playerId === id;
    const i = seats.findIndex((p) => p.playerId === id);
    if (i >= 0) seats.splice(i, 1);
    // Let go of the stick, or the hole keeps rolling in the last direction.
    if (wasDriver) frame.post({ type: 'bh:input', x: 0, y: 0 });
    publish();
  }

  roster.forEach(addPlayer);

  return {
    start() {
      publish();
    },
    stop() {
      clearTimeout(bootTimer);
      frame.destroy();
    },
    input(playerId, state) {
      if (driver()?.playerId !== playerId) return;
      // The pad's Y is screen-down; the game's is forward-up.
      frame.post({ type: 'bh:input', x: num(state, 'moveX'), y: -num(state, 'moveY') });
      const play = bool(state, 'play');
      if (play && !playHeld) frame.post({ type: 'bh:play' });
      playHeld = play;
    },
    addPlayer,
    removePlayer,
  };
}

export const blackHole: GameDefinition = {
  id: 'black-hole',
  title: 'Black Hole',
  genre: 'ARCADE',
  blurb: 'Steer a hungry hole around the city. Swallow everything smaller than you.',
  minPlayers: 1,
  maxPlayers: 1,
  accent: ['#8b5cf6', '#1e1b4b'],
  thumbnail: '/thumbnails/black-hole.svg',
  startLabel: 'Open the void',
  layout: {
    stats: [{ id: 'role', label: 'YOU ARE', mono: false }],
    main: { kind: 'stick', id: 'move', label: 'DRAG TO ROLL' },
    rows: [[{ kind: 'button', id: 'play', label: 'PLAY', tone: 'primary' }]],
    haptics: true,
  },
  create,
};
