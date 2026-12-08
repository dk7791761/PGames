// Penalty Shootout -- a Unity WebGL build (public/penalty-shootout, source in
// the pi-penalty-unity project) hosted on the stage.
//
// The build owns the rules, the physics and the scoreboard. This file splits
// the room into two teams by join order (1st, 3rd, 5th... are Red; 2nd, 4th...
// Cyan), tells each phone whether it is shooting, keeping or waiting, and
// relays swipes:
//   host -> build   ps:players {a, b}          team names in seat order
//                   ps:kick {x, y, p, c}       from the current shooter
//                   ps:dive {x, y}             from the current keeper
//   build -> host   ps:state, ps:result, ps:match  (ps:ready handled by the frame)
// The phone's swipe pad reads `role` as `shoot:<kick>` / `keep:<kick>` /
// `wait:<kick>`; the kick number re-arms it every turn.
// Started with a single player, Cyan is PI-BOT, the computer: it takes its
// own kicks and keeps goal against the person (see the bot section below).

import { bool, num } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const TEAM_NAMES = ['RED', 'CYAN'] as const;
const TEAM_COLORS = ['#ED1C24', '#35E0E8'] as const;
const BOT_NAME = 'PI-BOT';
/** Time for the build's own "wins" banner before the results card covers it. */
const RESULTS_DELAY_MS = 3200;

interface ShootoutState {
  phase: 'waiting' | 'intro' | 'aim' | 'runup' | 'flight' | 'result' | 'over' | 'paused';
  team: 0 | 1;
  shooter: number;
  keeper: number;
  kick: number;
  sa: number;
  sb: number;
  ha: string;
  hb: string;
  time: number;
  wind: number;
  sd: 0 | 1;
  dove: 0 | 1;
}

interface Tally { goals: number; saves: number; kicks: number }

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const players: GamePlayer[] = [];
  const tally = new Map<string, Tally>();
  const lastGo = new Map<string, boolean>();
  let st: ShootoutState | null = null;
  let lastOutcome = '';
  let finishTimer = 0;
  let over = false;
  /** One person started alone: everyone who joins plays Red, PI-BOT is Cyan. */
  const vsBot = roster.length === 1;
  const botTimers = new Set<number>();
  let botKick = -1;
  /** How PI-BOT keeps goal this kick: guess early, react to the shot, or stay. */
  let keeperPlan: 'guess' | 'read' | 'stay' = 'stay';

  const frame = mountUnityFrame(canvas, '/penalty-shootout/index.html', 'ps:ready');

  const team = (t: 0 | 1) => (vsBot ? (t === 0 ? players : []) : players.filter((_, i) => i % 2 === t));
  const teamOf = (id: string): 0 | 1 | -1 => {
    const i = players.findIndex((p) => p.playerId === id);
    if (i < 0) return -1;
    return vsBot ? 0 : ((i % 2) as 0 | 1);
  };
  const teamNames = (t: 0 | 1) => (vsBot && t === 1 ? [BOT_NAME] : team(t).map((p) => p.name));
  const shooter = () => (st ? team(st.team)[st.shooter] ?? null : null);
  const keeper = () => (st ? team((1 - st.team) as 0 | 1)[st.keeper] ?? null : null);

  function sendTeams(): void {
    frame.post({ type: 'ps:players', a: teamNames(0), b: teamNames(1) });
  }

  /* ------------------------------ publishing ------------------------------ */

  function windLabel(w: number): string {
    if (Math.abs(w) < 0.05) return 'calm';
    const n = Math.min(3, Math.max(1, Math.ceil(Math.abs(w) * 3)));
    return `${w < 0 ? '←'.repeat(n) : '→'.repeat(n)} ${(Math.abs(w) * 3).toFixed(1)}`;
  }

  function publish(): void {
    const s = st;
    const sa = s?.sa ?? 0, sb = s?.sb ?? 0;
    const shoot = shooter(), keep = keeper();
    api.hud([
      { label: 'RED', value: `${sa}`, color: TEAM_COLORS[0] },
      { label: 'CYAN', value: `${sb}`, color: TEAM_COLORS[1] },
      { label: 'SHOOTING', value: shoot?.name ?? (vsBot && s?.team === 1 ? BOT_NAME : '–'), color: s ? TEAM_COLORS[s.team] : undefined },
      { label: 'IN GOAL', value: keep?.name ?? (vsBot && s?.team === 0 ? BOT_NAME : '–'), color: s ? TEAM_COLORS[1 - s.team] : undefined },
    ]);

    const kick = s?.kick ?? 0;
    for (const p of players) {
      const t = teamOf(p.playerId);
      const isShooter = shoot?.playerId === p.playerId;
      const isKeeper = keep?.playerId === p.playerId;
      let role = `wait:${kick}`;
      let msg = '';

      if (!s || s.phase === 'waiting') {
        msg = teamNames(0).length && teamNames(1).length ? 'Get ready…' : 'Waiting for a player on each team…';
      } else if (s.phase === 'paused') {
        msg = 'Waiting for a player to rejoin…';
      } else if (s.phase === 'over') {
        msg = 'Full time!';
      } else if (s.phase === 'result') {
        msg = lastOutcome;
      } else if (isShooter) {
        role = s.phase === 'aim' ? `shoot:${kick}` : `wait:${kick}`;
        msg = s.phase === 'aim' ? `Your kick! ${s.time}s · wind ${windLabel(s.wind)}` : 'Here it goes…';
      } else if (isKeeper) {
        const live = s.phase === 'aim' || s.phase === 'runup' || s.phase === 'flight';
        role = live && !s.dove ? `keep:${kick}` : `wait:${kick}`;
        msg = s.dove ? 'Dive locked in' : s.phase === 'flight' ? 'REACT! Swipe now!' : 'In goal · guess early or react late';
      } else {
        msg = `${shoot?.name ?? (vsBot ? BOT_NAME : '?')} vs ${keep?.name ?? (vsBot ? BOT_NAME : '?')}`;
      }

      api.push(p.playerId, {
        role,
        msg,
        team: t === -1 ? '–' : TEAM_NAMES[t],
        score: `${sa} – ${sb}`,
      });
    }
  }

  /* ------------------------------ from Unity ------------------------------ */

  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin) return;
    const d = e.data as { type?: unknown } | null;
    if (!d || typeof d.type !== 'string' || !d.type.startsWith('ps:')) return;

    if (d.type === 'ps:state') {
      const prev = st;
      st = d as unknown as ShootoutState;
      // Buzz the shooter and keeper when their kick starts.
      if (st.phase === 'aim' && (prev?.phase !== 'aim' || prev.kick !== st.kick)) {
        const s = shooter(), k = keeper();
        if (s) api.rumble(s.playerId, [40, 60, 40]);
        if (k) api.rumble(k.playerId, 30);
      }
      publish();
      botTurn();
    } else if (d.type === 'ps:result') {
      const r = d as unknown as { team: 0 | 1; shooter: number; keeper: number; outcome: string };
      const s = team(r.team)[r.shooter];
      const k = team((1 - r.team) as 0 | 1)[r.keeper];
      if (vsBot) { if (r.team === 1 && r.outcome === 'goal') botTally.goals++; if (r.team === 1) botTally.kicks++; if (r.team === 0 && r.outcome === 'save') botTally.saves++; }
      if (s) bump(s.playerId, (t) => { t.kicks++; if (r.outcome === 'goal') t.goals++; });
      if (k && r.outcome === 'save') bump(k.playerId, (t) => { t.saves++; });
      lastOutcome = {
        goal: `GOAL! ${s?.name ?? (vsBot ? BOT_NAME : '')} scores`,
        save: `SAVED by ${k?.name ?? (vsBot ? BOT_NAME : 'the keeper')}!`,
        post: 'Off the post!',
        wide: 'Wide!',
        over: 'Over the bar!',
      }[r.outcome] ?? '';
      if (s && r.outcome === 'goal') api.rumble(s.playerId, [60, 40, 120]);
      if (k && r.outcome === 'save') api.rumble(k.playerId, [60, 40, 120]);
    } else if (d.type === 'ps:match' && !over) {
      over = true;
      const m = d as unknown as { winner: 0 | 1; sa: number; sb: number };
      finishTimer = window.setTimeout(() => api.finish(results(m.winner)), RESULTS_DELAY_MS);
    }
  };
  window.addEventListener('message', onMessage);

  /* -------------------------------- PI-BOT -------------------------------- */

  const botTally: Tally = { goals: 0, saves: 0, kicks: 0 };
  const later = (ms: number, f: () => void) => {
    const t = window.setTimeout(() => { botTimers.delete(t); f(); }, ms);
    botTimers.add(t);
  };
  const rand = (a: number, b: number) => a + Math.random() * (b - a);

  /** Called on every state: PI-BOT acts once per kick. */
  function botTurn(): void {
    const s = st;
    if (!vsBot || !s || s.phase !== 'aim' || s.kick === botKick) return;
    botKick = s.kick;

    if (s.team === 1) {
      // PI-BOT shoots like a person: mostly placed towards a corner, sometimes
      // a nervous one nearer the keeper, now and then over-ambitious.
      const side = Math.random() < 0.5 ? -1 : 1;
      const roll = Math.random();
      const shot = roll < 0.2
        ? { x: side * rand(0, 0.35), y: rand(0.1, 0.6), p: rand(0.3, 0.5), c: rand(-0.2, 0.2) }
        : roll < 0.28
          ? { x: side * rand(0.85, 1.1), y: rand(0.9, 1.2), p: rand(0.8, 0.95), c: rand(-0.4, 0.4) }
          : { x: side * rand(0.3, 0.95), y: rand(0.1, 0.9), p: rand(0.45, 0.85), c: rand(-0.4, 0.4) };
      later(rand(1400, 3200), () => frame.post({ type: 'ps:kick', ...shot }));
      return;
    }

    // PI-BOT keeps goal.
    const roll = Math.random();
    keeperPlan = roll < 0.35 ? 'guess' : roll < 0.75 ? 'read' : 'stay';
    if (keeperPlan === 'guess') {
      later(rand(800, 2400), () => frame.post({ type: 'ps:dive', x: rand(-1, 1), y: rand(0, 0.8) }));
    }
  }

  /** The person just shot at PI-BOT: a "read" reacts with some error. */
  function botReacts(x: number, y: number): void {
    if (!vsBot || keeperPlan !== 'read') return;
    keeperPlan = 'stay';
    later(rand(160, 300), () => frame.post({
      type: 'ps:dive',
      x: Math.max(-1, Math.min(1, x + rand(-0.35, 0.35))),
      y: Math.max(0, Math.min(1, y + rand(-0.25, 0.25))),
    }));
  }

  function bump(id: string, f: (t: Tally) => void): void {
    const t = tally.get(id) ?? { goals: 0, saves: 0, kicks: 0 };
    f(t);
    tally.set(id, t);
  }

  function results(winner: 0 | 1): GameResult[] {
    const rows = players.map((p) => {
      const t = tally.get(p.playerId) ?? { goals: 0, saves: 0, kicks: 0 };
      const side = teamOf(p.playerId) as 0 | 1;
      return {
        side,
        row: {
          playerId: p.playerId,
          name: p.name,
          color: TEAM_COLORS[side],
          score: t.goals,
          detail: `${TEAM_NAMES[side]} · ${t.goals}/${t.kicks} scored · ${t.saves} save${t.saves === 1 ? '' : 's'}`,
        } satisfies GameResult,
        saves: t.saves,
      };
    });
    if (vsBot) {
      rows.push({
        side: 1,
        row: {
          playerId: 'pi-bot',
          name: BOT_NAME,
          color: TEAM_COLORS[1],
          score: botTally.goals,
          detail: `CYAN · computer · ${botTally.goals}/${botTally.kicks} scored · ${botTally.saves} save${botTally.saves === 1 ? '' : 's'}`,
        },
        saves: botTally.saves,
      });
    }
    rows.sort((a, b) =>
      (a.side === winner ? 0 : 1) - (b.side === winner ? 0 : 1) ||
      b.row.score - a.row.score ||
      b.saves - a.saves);
    return rows.map((r) => r.row);
  }

  /* ------------------------------- seating -------------------------------- */

  function addPlayer(player: GamePlayer): void {
    if (players.some((p) => p.playerId === player.playerId)) return;
    players.push(player);
    sendTeams();
    publish();
  }

  function removePlayer(id: string): void {
    const i = players.findIndex((p) => p.playerId === id);
    if (i >= 0) players.splice(i, 1);
    lastGo.delete(id);
    sendTeams();
    publish();
  }

  roster.forEach(addPlayer);

  return {
    start() {
      sendTeams();
      publish();
    },
    stop() {
      clearTimeout(finishTimer);
      botTimers.forEach((t) => clearTimeout(t));
      window.removeEventListener('message', onMessage);
      frame.destroy();
    },
    input(playerId, state) {
      const go = bool(state, 'sGo');
      const was = lastGo.get(playerId) ?? false;
      lastGo.set(playerId, go);
      if (!go || was || !st) return;

      if (shooter()?.playerId === playerId && st.phase === 'aim') {
        frame.post({ type: 'ps:kick', x: num(state, 'sX'), y: num(state, 'sY'), p: num(state, 'sP'), c: num(state, 'sC') });
        botReacts(num(state, 'sX'), num(state, 'sY'));
      } else if (keeper()?.playerId === playerId) {
        frame.post({ type: 'ps:dive', x: num(state, 'sX'), y: num(state, 'sY') });
      }
    },
    addPlayer,
    removePlayer,
  };
}

export const penaltyShootout: GameDefinition = {
  id: 'penalty-shootout',
  title: 'Penalty Shootout',
  genre: 'SPORTS',
  blurb: 'Swipe to shoot, swipe to dive. Five kicks each, then sudden death — or take on PI-BOT alone.',
  minPlayers: 1,
  maxPlayers: 8,
  accent: ['#2EE59D', '#064e3b'],
  thumbnail: '/thumbnails/penalty-shootout.svg',
  startLabel: 'Kick off the shootout',
  layout: {
    stats: [
      { id: 'score', label: 'SCORE' },
      { id: 'team', label: 'TEAM', mono: false },
    ],
    main: { kind: 'swipe', id: 's', modeKey: 'role' },
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
