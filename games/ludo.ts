// Ludo -- a Unity WebGL build (public/ludo, source in the pi-ludo-unity
// project) hosted on the stage. Quick Ludo: first to bring two tokens home.
//
// The build owns the rules, dice and board; PI-BOT's moves are made there too.
// This file fixes the line-up when the game starts (up to four people; anyone
// later watches) and relays phone taps:
//   host -> build   ludo:players {names, bots}   line-up in seat order
//                   ludo:roll {seat}  ludo:pick {seat, token}
//   build -> host   ludo:state, ludo:over  (ludo:ready handled by the frame)
// Started with one person, PI-BOT takes the second seat. Someone who leaves
// mid-game is handed to PI-BOT so the others can finish.

import { bool } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const BOT_NAME = 'PI-BOT';
const SEAT_NAMES = ['RED', 'CYAN', 'AMBER', 'VIOLET'] as const;
const SEAT_COLORS = ['#ED1C24', '#35E0E8', '#F5A623', '#7C4DFF'] as const;
const TO_WIN = 2;
const RESULTS_DELAY_MS = 3000;

interface LudoState {
  phase: 'waiting' | 'roll' | 'rolling' | 'pick' | 'moving' | 'over';
  turn: number;
  dice: number;
  need: 'roll' | 'pick' | 'wait';
  movable: string;
  prog: string;
  home: string;
  seats: string;
  time: number;
  move: number;
}

interface Entry { player: GamePlayer | null; name: string; bot: boolean }

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const lineup: Entry[] = roster.slice(0, 4).map((p) => ({ player: p, name: p.name, bot: false }));
  if (lineup.length === 1) lineup.push({ player: null, name: BOT_NAME, bot: true });
  const watchers: GamePlayer[] = roster.slice(4);
  const held = new Map<string, Record<string, boolean>>();
  let st: LudoState | null = null;
  let finishTimer = 0;
  let over = false;

  const frame = mountUnityFrame(canvas, '/ludo/index.html', 'ludo:ready');

  const seats = () => (st?.seats ? st.seats.split(',').map(Number) : []);
  const seatOf = (id: string): number => {
    const i = lineup.findIndex((e) => e.player?.playerId === id);
    return i < 0 ? -1 : seats()[i] ?? -1;
  };
  const entryAt = (seat: number): Entry | undefined => lineup[seats().indexOf(seat)];
  const progOf = (seat: number): number[] => (st?.prog.split('|')[seat] ?? '-1,-1,-1,-1').split(',').map(Number);
  const homeOf = (seat: number): number => Number(st?.home.split(',')[seat] ?? 0);

  function sendLineup(): void {
    frame.post({ type: 'ludo:players', names: lineup.map((e) => e.name), bots: lineup.map((e) => e.bot) });
  }

  /* ------------------------------ publishing ------------------------------ */

  function where(p: number): string {
    if (p < 0) return 'BASE';
    if (p >= 56) return 'HOME';
    if (p > 50) return 'LANE';
    return `${p + 1}`;
  }

  function publish(): void {
    const s = st;
    const turnEntry = s ? entryAt(s.turn) : undefined;
    api.hud([
      { label: 'TURN', value: turnEntry?.name ?? '–', color: s ? SEAT_COLORS[s.turn] : undefined },
      { label: 'ROLLED', value: s && s.dice ? `${s.dice}` : '–' },
      { label: 'FIRST TO', value: `${TO_WIN} HOME` },
    ]);

    for (const e of lineup) {
      if (!e.player) continue;
      const seat = seatOf(e.player.playerId);
      const mine = s && seat >= 0 && s.turn === seat;
      const prog = seat >= 0 ? progOf(seat) : [-1, -1, -1, -1];
      const labels: Record<string, string> = {};
      prog.forEach((p, i) => { labels[`l${i}`] = `${i + 1} · ${where(p)}`; });

      let msg: string;
      if (!s || s.phase === 'waiting') msg = 'Get ready…';
      else if (s.phase === 'over') msg = 'Game over!';
      else if (mine && s.need === 'roll') msg = `Your turn — tap ROLL · ${s.time}s`;
      else if (mine && s.need === 'pick') {
        const opts = [...s.movable].flatMap((c, i) => (c === '1' ? [`${i + 1}`] : []));
        msg = `You rolled ${s.dice} — move token ${opts.join(' or ')} · ${s.time}s`;
      } else if (mine) msg = s.dice ? `You rolled ${s.dice}` : 'Rolling…';
      else msg = `${turnEntry?.name ?? '…'}'s turn${s.dice && s.phase !== 'roll' ? ` · rolled ${s.dice}` : ''}`;

      api.push(e.player.playerId, {
        ...labels,
        msg,
        dice: mine && s?.dice && s.phase !== 'roll' ? `${s.dice}` : '–',
        home: seat >= 0 ? `${homeOf(seat)}/${TO_WIN} · ${SEAT_NAMES[seat]}` : '–',
      });
    }
    for (const w of watchers) {
      api.push(w.playerId, { msg: `Watching · ${turnEntry?.name ?? ''}'s turn`, dice: '–', home: '–' });
    }
  }

  /* ------------------------------ from Unity ------------------------------ */

  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin) return;
    const d = e.data as { type?: unknown } | null;
    if (!d || typeof d.type !== 'string' || !d.type.startsWith('ludo:')) return;

    if (d.type === 'ludo:state') {
      const prev = st;
      st = d as unknown as LudoState;
      if (st.need !== 'wait' && (prev?.turn !== st.turn || prev?.need !== st.need)) {
        const p = entryAt(st.turn)?.player;
        if (p) api.rumble(p.playerId, st.need === 'roll' ? [30, 40, 30] : 20);
      }
      publish();
    } else if (d.type === 'ludo:over' && !over) {
      over = true;
      const o = d as unknown as { winner: number; order: string; home: string };
      finishTimer = window.setTimeout(() => api.finish(results(o.order, o.home)), RESULTS_DELAY_MS);
    }
  };
  window.addEventListener('message', onMessage);

  function results(order: string, home: string): GameResult[] {
    const homes = home.split(',').map(Number);
    return order.split(',').map(Number).flatMap((seat) => {
      const e = entryAt(seat);
      if (!e) return [];
      return [{
        playerId: e.player?.playerId ?? `bot-${seat}`,
        name: e.name,
        color: SEAT_COLORS[seat]!,
        score: homes[seat] ?? 0,
        detail: `${SEAT_NAMES[seat]} · ${homes[seat] ?? 0}/${TO_WIN} home${e.bot ? ' · PI-BOT' : ''}`,
      }];
    });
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
      const seat = seatOf(playerId);
      const prev = held.get(playerId) ?? {};
      const now: Record<string, boolean> = {};
      for (const key of ['roll', 't0', 't1', 't2', 't3']) now[key] = bool(state, key);
      held.set(playerId, now);
      if (seat < 0 || !st || st.turn !== seat) return;
      if (now.roll && !prev.roll) frame.post({ type: 'ludo:roll', seat });
      for (let t = 0; t < 4; t++) {
        if (now[`t${t}`] && !prev[`t${t}`]) frame.post({ type: 'ludo:pick', seat, token: t });
      }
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
        // PI-BOT finishes their game for them.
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

const token = (i: number) => ({ kind: 'button' as const, id: `t${i}`, label: `${i + 1}`, labelKey: `l${i}`, tone: 'ghost' as const });

export const ludo: GameDefinition = {
  id: 'ludo',
  title: 'Ludo',
  genre: 'BOARD',
  blurb: 'Quick Ludo for 2–4: roll, race and capture — first to bring two tokens home. Solo? Play PI-BOT.',
  minPlayers: 1,
  maxPlayers: 4,
  accent: ['#F5A623', '#7c2d12'],
  thumbnail: '/thumbnails/ludo.svg',
  startLabel: 'Roll the first dice',
  layout: {
    stats: [
      { id: 'dice', label: 'YOUR ROLL' },
      { id: 'home', label: 'HOME', mono: false },
    ],
    main: { kind: 'tap', id: 'roll', label: 'ROLL', hint: 'Tap on your turn' },
    rows: [[token(0), token(1), token(2), token(3)]],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
