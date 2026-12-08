// Carrom -- a Unity WebGL build (public/carrom, source in the pi-carrom-unity
// project) hosted on the stage. First to five points.
//
// The build owns the physics, rules and PI-BOT's shots. This file fixes the
// line-up at kick-off -- one person plays PI-BOT, two or three play one-on-one
// (a third watches), four play partners -- and streams the shooter's striker:
//   host -> build   cr:players {names, bots}
//                   cr:place {seat, u}          while sliding along the line
//                   cr:aim {seat, a, p}         while pulling back
//                   cr:shoot {seat, u, a, p}    on release
//   build -> host   cr:state, cr:over  (cr:ready handled by the frame)
// Someone who leaves mid-game is handed to PI-BOT.

import { bool, num } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const BOT_NAME = 'PI-BOT';
const TEAM_NAMES = ['WHITE', 'BLACK'] as const;
const TEAM_COLORS = ['#ED1C24', '#35E0E8'] as const;
const MAX_ANGLE = 85;
const TARGET = 5;
const RESULTS_DELAY_MS = 3000;

interface CarromState {
  phase: 'waiting' | 'place' | 'moving' | 'over';
  turn: number;
  shot: number;
  sw: number;
  sb: number;
  queen: 'board' | 'pending' | 'covered';
  /** Striker position along the shooter's baseline, in screen terms. */
  u: number;
  time: number;
  left: string;
}

interface Entry { player: GamePlayer | null; name: string; bot: boolean }
interface Held { x: number; y: number; p: number; go: boolean }

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const seats = roster.length >= 4 ? 4 : 2;
  const lineup: Entry[] = roster.slice(0, seats).map((p) => ({ player: p, name: p.name, bot: false }));
  if (lineup.length === 1) lineup.push({ player: null, name: BOT_NAME, bot: true });
  const watchers: GamePlayer[] = roster.slice(seats);
  const held = new Map<string, Held>();
  let st: CarromState | null = null;
  let finishTimer = 0;
  let over = false;

  const frame = mountUnityFrame(canvas, '/carrom/index.html', 'cr:ready');

  const indexOf = (id: string) => lineup.findIndex((e) => e.player?.playerId === id);
  const teamOf = (i: number) => (lineup.length === 4 ? i % 2 : i);

  function sendLineup(): void {
    frame.post({ type: 'cr:players', names: lineup.map((e) => e.name), bots: lineup.map((e) => e.bot) });
  }

  /* ------------------------------ publishing ------------------------------ */

  function publish(): void {
    const s = st;
    const shooter = s ? lineup[s.turn] : undefined;
    api.hud([
      { label: 'WHITE', value: `${s?.sw ?? 0}`, color: TEAM_COLORS[0] },
      { label: 'BLACK', value: `${s?.sb ?? 0}`, color: TEAM_COLORS[1] },
      { label: 'SHOOTING', value: shooter?.name ?? '–', color: s ? TEAM_COLORS[teamOf(s.turn)] : undefined },
      { label: 'FIRST TO', value: `${TARGET}` },
    ]);

    lineup.forEach((e, i) => {
      if (!e.player) return;
      const team = teamOf(i);
      const mine = !!s && s.turn === i;
      let msg: string;
      if (!s || s.phase === 'waiting') msg = 'Get ready…';
      else if (s.phase === 'over') msg = 'Game over!';
      else if (mine && s.phase === 'place') {
        msg = s.queen === 'pending' ? `Cover the queen! · ${s.time}s` : `Your shot · ${s.time}s — slide, pull back, release`;
      } else if (mine) msg = 'Watch it go…';
      else msg = `${shooter?.name ?? '…'} is shooting`;
      api.push(e.player.playerId, {
        role: mine && s?.phase === 'place' ? `strike:${s.shot}` : `wait:${s?.shot ?? 0}`,
        su: s?.u ?? 0,
        msg,
        team: `${TEAM_NAMES[team]} coins`,
        score: s ? `${team === 0 ? s.sw : s.sb} – ${team === 0 ? s.sb : s.sw}` : '0 – 0',
      });
    });
    for (const w of watchers) api.push(w.playerId, { msg: `Watching · ${shooter?.name ?? ''} to shoot`, team: '–', score: s ? `${s.sw} – ${s.sb}` : '–', role: 'wait:0' });
  }

  /* ------------------------------ from Unity ------------------------------ */

  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin) return;
    const d = e.data as { type?: unknown } | null;
    if (!d || typeof d.type !== 'string' || !d.type.startsWith('cr:')) return;

    if (d.type === 'cr:state') {
      const prev = st;
      st = d as unknown as CarromState;
      if (st.phase === 'place' && (prev?.shot !== st.shot)) {
        const p = lineup[st.turn]?.player;
        if (p) api.rumble(p.playerId, [30, 40, 30]);
      }
      publish();
    } else if (d.type === 'cr:over' && !over) {
      over = true;
      const o = d as unknown as { winner: 0 | 1; sw: number; sb: number };
      finishTimer = window.setTimeout(() => api.finish(results(o.winner, o.sw, o.sb)), RESULTS_DELAY_MS);
    }
  };
  window.addEventListener('message', onMessage);

  function results(winner: 0 | 1, sw: number, sb: number): GameResult[] {
    const rows = lineup.map((e, i) => {
      const team = teamOf(i);
      const pts = team === 0 ? sw : sb;
      return {
        team,
        row: {
          playerId: e.player?.playerId ?? `bot-${i}`,
          name: e.name,
          color: TEAM_COLORS[team],
          score: pts,
          detail: `${TEAM_NAMES[team]} · ${pts} point${pts === 1 ? '' : 's'}${e.bot ? ' · PI-BOT' : ''}`,
        } satisfies GameResult,
      };
    });
    rows.sort((a, b) => (a.team === winner ? 0 : 1) - (b.team === winner ? 0 : 1));
    return rows.map((r) => r.row);
  }

  /* ------------------------------- seating -------------------------------- */

  return {
    start() {
      sendLineup();
      publish();
    },
    stop() {
      clearTimeout(finishTimer);
      window.removeEventListener('message', onMessage);
      frame.destroy();
    },
    input(playerId, state) {
      const seat = indexOf(playerId);
      const prev = held.get(playerId) ?? { x: 0, y: 0, p: 0, go: false };
      const now: Held = { x: num(state, 'sX'), y: num(state, 'sY'), p: num(state, 'sP'), go: bool(state, 'sGo') };
      held.set(playerId, now);
      if (seat < 0 || !st || st.turn !== seat || st.phase !== 'place') return;

      if (now.go && !prev.go) {
        frame.post({ type: 'cr:shoot', seat, u: now.x, a: now.y * MAX_ANGLE, p: now.p });
        return;
      }
      if (now.x !== prev.x) frame.post({ type: 'cr:place', seat, u: now.x });
      if (now.y !== prev.y || now.p !== prev.p) frame.post({ type: 'cr:aim', seat, a: now.y * MAX_ANGLE, p: now.p });
    },
    addPlayer(player) {
      if (lineup.some((e) => e.player?.playerId === player.playerId)) return;
      if (!watchers.some((w) => w.playerId === player.playerId)) watchers.push(player);
      publish();
    },
    removePlayer(id) {
      held.delete(id);
      const e = lineup.find((x) => x.player?.playerId === id);
      if (e) {
        e.player = null;
        e.name = BOT_NAME;
        e.bot = true;
        sendLineup();
      } else {
        const w = watchers.findIndex((p) => p.playerId === id);
        if (w >= 0) watchers.splice(w, 1);
      }
      publish();
    },
  };
}

export const carrom: GameDefinition = {
  id: 'carrom',
  title: 'Carrom',
  genre: 'BOARD',
  blurb: 'Slide, pull back, flick. Pocket your coins, cover the queen — first to five. Solo? Take on PI-BOT.',
  minPlayers: 1,
  maxPlayers: 4,
  accent: ['#C8964F', '#3A2415'],
  thumbnail: '/thumbnails/carrom.svg',
  startLabel: 'Break!',
  layout: {
    stats: [
      { id: 'score', label: 'SCORE' },
      { id: 'team', label: 'YOU PLAY', mono: false },
    ],
    main: { kind: 'strike', id: 's', modeKey: 'role', posKey: 'su' },
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
