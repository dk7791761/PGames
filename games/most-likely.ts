// Most Likely To -- a voting game for a room of people who know each other.
//
// Each round the screen asks "Who's most likely to ...?". Everyone votes on
// their phone for someone else; then the screen reveals the votes. You score a
// point when your vote matches the room's top pick -- reading the room is the
// skill. Eight prompts, kept light and office-friendly.

import { createLoop, createSurface, roundRect, withAlpha } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';
import type { ButtonControl } from '../shared/layout.js';

const ROUNDS = 8;
const VOTE_SECONDS = 20;
const REVEAL_SECONDS = 7;
const MAX_SEATS = 8;
const RED = '#ED1C24';
const DISPLAY = '"Chakra Petch", "Segoe UI", system-ui, sans-serif';
const BODY = 'Barlow, "Segoe UI", system-ui, sans-serif';

const PROMPTS = [
  'reply-all to the whole company by accident',
  'bring snacks for everyone without being asked',
  'still be on mute when they start talking',
  'know the Wi-Fi password by heart',
  'finish the project a day early',
  'remember everyone’s birthday',
  'get lost on the way to a meeting room',
  'volunteer to plan the next team outing',
  'have forty browser tabs open right now',
  'win a dance-off',
  'become a famous chef',
  'laugh at their own joke before the punchline',
  'survive a week without coffee',
  'keep a desk plant alive for a year',
  'send a meme in the middle of a meeting',
  'be the last one to leave the party',
  'know the answer to every quiz question',
  'start their own company',
  'take the most photos on a team trip',
  'fall asleep during a movie',
  'ask the question everyone was thinking',
  'arrive early to every meeting',
  'have the most unread emails',
  'make everyone laugh on a Monday morning',
  'go viral on social media',
  'learn a new language just for fun',
  'plan a holiday a year in advance',
  'win a game of Ludo against their whole family',
  'fix the printer when nobody else can',
  'turn a five-minute call into an hour',
  'organise their files into perfect folders',
  'become a quiz-show champion',
];

type Phase = 'vote' | 'reveal' | 'over';

interface Seat {
  player: GamePlayer;
  score: number;
  /** playerId of who they voted for this round. */
  vote: string | null;
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const surface = createSurface(canvas);
  const { ctx } = surface;
  const seats: Seat[] = [];
  const held = new Map<string, Record<string, boolean>>();
  const deck = shuffle(PROMPTS).slice(0, ROUNDS);

  let round = 0;
  let phase: Phase = 'vote';
  let clock = 0;
  /** Revealed tallies for the current round: playerId -> votes. */
  let tally: { id: string; name: string; color: string; votes: number }[] = [];
  let winners = new Set<string>();

  const seatOf = (id: string) => seats.find((s) => s.player.playerId === id);

  function addPlayer(player: GamePlayer): void {
    if (seatOf(player.playerId) || seats.length >= MAX_SEATS) return;
    seats.push({ player, score: 0, vote: null });
    publish();
  }

  function removePlayer(id: string): void {
    const i = seats.findIndex((s) => s.player.playerId === id);
    if (i < 0) return;
    seats.splice(i, 1);
    held.delete(id);
    for (const s of seats) if (s.vote === id) s.vote = null;
    publish();
  }

  roster.forEach((p) => seats.length < MAX_SEATS && seats.push({ player: p, score: 0, vote: null }));

  /* ------------------------------ phones -------------------------------- */

  /** Every phone gets a button per other player; its own is hidden. */
  function publish(): void {
    const voted = seats.filter((s) => s.vote).length;
    api.hud([
      { label: 'ROUND', value: `${Math.min(round + 1, deck.length)} / ${deck.length}` },
      { label: 'VOTED', value: phase === 'vote' ? `${voted} / ${seats.length}` : '–' },
    ]);
    for (const me of seats) {
      const patch: Record<string, unknown> = {
        round: `${Math.min(round + 1, deck.length)} of ${deck.length}`,
        score: String(me.score),
      };
      for (let j = 0; j < MAX_SEATS; j++) {
        const s = seats[j];
        const show = phase === 'vote' && !!s && s.player.playerId !== me.player.playerId;
        patch[`s${j}`] = show;
        patch[`n${j}`] = s ? s.player.name : '';
      }
      const pickIndex = seats.findIndex((s) => s.player.playerId === me.vote);
      patch.locked = pickIndex >= 0 ? `v${pickIndex}` : '';
      if (phase === 'vote') {
        patch.msg = me.vote
          ? `Voted for ${seatOf(me.vote)?.player.name ?? '…'} · you can change it until time's up`
          : `Who's most likely to ${deck[round]}?`;
      } else if (phase === 'reveal') {
        const top = [...winners].map((id) => seatOf(id)?.player.name ?? '').filter(Boolean);
        const said = top.length ? top.join(' and ') : 'nobody';
        patch.msg = !me.vote
          ? `The room said ${said}. You didn't vote.`
          : winners.has(me.vote) ? `The room said ${said}. You read the room! +1` : `You picked ${seatOf(me.vote)?.player.name ?? '…'}. The room said ${said}.`;
      } else {
        patch.msg = 'That’s the last one. Results are on the screen.';
      }
      api.push(me.player.playerId, patch);
    }
  }

  /* ------------------------------ flow ---------------------------------- */

  function reveal(): void {
    phase = 'reveal';
    clock = 0;
    const counts = new Map<string, number>();
    for (const s of seats) if (s.vote && seatOf(s.vote)) counts.set(s.vote, (counts.get(s.vote) ?? 0) + 1);
    tally = seats.map((s) => ({ id: s.player.playerId, name: s.player.name, color: s.player.color, votes: counts.get(s.player.playerId) ?? 0 }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    const top = tally[0]?.votes ?? 0;
    winners = new Set(top > 0 ? tally.filter((t) => t.votes === top).map((t) => t.id) : []);
    for (const s of seats) if (s.vote && winners.has(s.vote)) s.score += 1;
    for (const s of seats) api.rumble(s.player.playerId, s.vote && winners.has(s.vote) ? [30, 50, 30] : 20);
    publish();
  }

  function next(): void {
    round++;
    if (round >= deck.length) return finish();
    phase = 'vote';
    clock = 0;
    tally = [];
    winners = new Set();
    for (const s of seats) s.vote = null;
    publish();
  }

  function finish(): void {
    if (phase === 'over') return;
    phase = 'over';
    publish();
    const results: GameResult[] = [...seats].sort((a, b) => b.score - a.score).map((s) => ({
      playerId: s.player.playerId,
      name: s.player.name,
      color: s.player.color,
      score: s.score,
      detail: `Read the room ${s.score} of ${deck.length} times`,
    }));
    api.finish(results);
  }

  function update(dt: number): void {
    if (phase === 'over') return;
    clock += dt;
    if (phase === 'vote') {
      const everyone = seats.length > 1 && seats.every((s) => s.vote);
      if (everyone || clock >= VOTE_SECONDS) reveal();
    } else if (clock >= REVEAL_SECONDS) {
      next();
    }
  }

  /* ------------------------------ drawing ------------------------------- */

  function wrap(str: string, maxW: number): string[] {
    const words = str.split(' ');
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }

  function draw(): void {
    const { w, h } = surface;
    ctx.fillStyle = '#08090C';
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w / 2, h * 0.32, 0, w / 2, h * 0.32, Math.max(w, h) * 0.7);
    g.addColorStop(0, 'rgba(237, 28, 36, 0.18)');
    g.addColorStop(1, 'rgba(8, 9, 12, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    const pad = Math.max(32, w * 0.06);
    const q = deck[Math.min(round, deck.length - 1)]!;

    // Round and the clock.
    ctx.textAlign = 'left';
    ctx.font = `600 ${Math.max(12, w * 0.011)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#8A94A3';
    ctx.fillText(`ROUND ${Math.min(round + 1, deck.length)} OF ${deck.length}`, pad, pad + 6);
    if (phase === 'vote') {
      const left = Math.max(0, Math.ceil(VOTE_SECONDS - clock));
      ctx.textAlign = 'right';
      ctx.font = `700 ${Math.max(22, w * 0.03)}px ${DISPLAY}`;
      ctx.fillStyle = left <= 5 ? RED : '#F4F6F8';
      ctx.fillText(`${left}s`, w - pad, pad + 14);
    }

    // The prompt.
    ctx.textAlign = 'center';
    ctx.font = `500 ${Math.max(16, w * 0.018)}px ${BODY}`;
    ctx.fillStyle = '#a3abb7';
    const top = phase === 'reveal' ? h * 0.14 : h * 0.27;
    ctx.fillText('Who’s most likely to…', w / 2, top);
    const size = Math.max(26, Math.min(w * 0.045, 64));
    ctx.font = `700 ${size}px ${DISPLAY}`;
    ctx.fillStyle = '#ffffff';
    const lines = wrap(`${q}?`, w - pad * 2.4);
    lines.forEach((l, i) => ctx.fillText(l, w / 2, top + size * 1.25 * (i + 1)));

    if (phase === 'vote') drawVoters(w, h, pad);
    else drawTally(w, h, pad, top + size * 1.25 * lines.length + size * 0.8);
  }

  /** Who has voted so far: a chip each, lit once their vote is in. */
  function drawVoters(w: number, h: number, pad: number): void {
    const chipH = Math.max(40, h * 0.065);
    ctx.font = `600 ${Math.max(15, chipH * 0.38)}px ${BODY}`;
    const widths = seats.map((s) => ctx.measureText(s.player.name).width + chipH * 1.4);
    const total = widths.reduce((a, b) => a + b, 0) + (seats.length - 1) * 12;
    let x = Math.max(pad, (w - total) / 2);
    const y = h * 0.78;
    seats.forEach((s, i) => {
      const cw = widths[i]!;
      const done = !!s.vote;
      roundRect(ctx, x, y, cw, chipH, chipH / 2);
      ctx.fillStyle = done ? withAlpha(s.player.color, 0.22) : 'rgba(255,255,255,0.04)';
      ctx.fill();
      ctx.strokeStyle = done ? s.player.color : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = s.player.color;
      ctx.beginPath();
      ctx.arc(x + chipH * 0.5, y + chipH / 2, chipH * 0.16, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = done ? '#ffffff' : '#6f7784';
      ctx.fillText(s.player.name, x + chipH * 0.85, y + chipH * 0.64);
      x += cw + 12;
    });
    ctx.textAlign = 'center';
    ctx.font = `500 ${Math.max(14, w * 0.012)}px ${BODY}`;
    ctx.fillStyle = '#6f7784';
    ctx.fillText('Vote on your phone. You can’t vote for yourself.', w / 2, y + chipH + 34);
  }

  /** The reveal: a bar per person, the room's pick in red. */
  function drawTally(w: number, h: number, pad: number, y0: number): void {
    const rows = tally.slice(0, MAX_SEATS);
    const maxVotes = Math.max(1, ...rows.map((r) => r.votes));
    const avail = h - y0 - pad;
    const rowH = Math.min(52, avail / Math.max(rows.length, 1));
    const barX = w * 0.32;
    const barMax = w - pad - barX - 70;
    const grow = Math.min(1, clock / 0.6);
    rows.forEach((r, i) => {
      const y = y0 + i * rowH;
      const win = winners.has(r.id);
      ctx.textAlign = 'right';
      ctx.font = `600 ${Math.max(15, rowH * 0.42)}px ${BODY}`;
      ctx.fillStyle = win ? '#ffffff' : '#a3abb7';
      ctx.fillText(r.name, barX - 18, y + rowH * 0.62);
      const bw = Math.max(4, (r.votes / maxVotes) * barMax * grow);
      roundRect(ctx, barX, y + rowH * 0.18, bw, rowH * 0.62, 6);
      ctx.fillStyle = win ? RED : '#2a2e36';
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = win ? '#ffffff' : '#8A94A3';
      ctx.font = `700 ${Math.max(15, rowH * 0.42)}px ${DISPLAY}`;
      ctx.fillText(`${r.votes}`, barX + bw + 14, y + rowH * 0.62);
    });
    if (!winners.size) {
      ctx.textAlign = 'center';
      ctx.font = `500 ${Math.max(16, w * 0.016)}px ${BODY}`;
      ctx.fillStyle = '#a3abb7';
      ctx.fillText('No votes this time.', w / 2, y0 + 30);
    }
  }

  const loop = createLoop((dt) => { update(dt); draw(); });

  return {
    start: () => { publish(); loop.start(); },
    stop: () => { loop.stop(); surface.dispose(); },
    input(playerId, state) {
      const me = seatOf(playerId);
      if (!me) return;
      const prev = held.get(playerId) ?? {};
      const now: Record<string, boolean> = {};
      for (let j = 0; j < MAX_SEATS; j++) {
        const id = `v${j}`;
        now[id] = state[id] === true;
        if (!now[id] || prev[id] || phase !== 'vote') continue;
        const target = seats[j];
        if (!target || target.player.playerId === playerId) continue;
        me.vote = target.player.playerId;
        publish();
      }
      held.set(playerId, now);
    },
    addPlayer,
    removePlayer,
  };
}

const vote = (j: number): ButtonControl => ({ kind: 'button', id: `v${j}`, label: '', labelKey: `n${j}`, showKey: `s${j}`, tone: 'ghost' });

export const mostLikely: GameDefinition = {
  id: 'most-likely',
  title: 'Most Likely To',
  genre: 'PARTY',
  blurb: 'Who’s most likely to reply-all by accident? Everyone votes on their phone; score by reading the room.',
  minPlayers: 3,
  maxPlayers: 8,
  accent: ['#ED1C24', '#2B323E'],
  thumbnail: '/thumbnails/most-likely.svg',
  startLabel: 'Start voting',
  layout: {
    stats: [
      { id: 'score', label: 'READ THE ROOM' },
      { id: 'round', label: 'ROUND', mono: false },
    ],
    main: { kind: 'none' },
    rows: [[vote(0), vote(1)], [vote(2), vote(3)], [vote(4), vote(5)], [vote(6), vote(7)]],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
