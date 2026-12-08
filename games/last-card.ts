// Last Card -- the classic shedding card game: match the colour or the
// symbol on the table, and be the first to play your last card.
//
// Each phone holds a private hand (the 'hand' pad); the screen shows the table:
// the draw pile, the discard pile with the colour in play, and everyone's card
// count around the edge. Skip, Reverse and Draw Two change the turn; Wild picks
// the colour, Wild Draw Four does that and makes the next player draw four.
// Go down to one card without calling "Last card!" and anyone can catch you
// before the next card is played: you draw two.
//
// One player plays PI-BOT. A turn lasts 30 seconds; run out and you draw a
// card and the turn moves on, so nobody holds up the table.

import { createLoop, createSurface, roundRect, withAlpha } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';
import {
  CARD_COLORS, COLOR_HEX, COLOR_NAME, cardMark, cardName, colorOf, isWild, valueOf, type CardColor,
} from '../shared/cards.js';

const HAND = 7;
const TURN_SECONDS = 30;
/** After drawing a playable card: this long to play it or pass. */
const DRAWN_SECONDS = 12;
const CATCH_PENALTY = 2;
const MAX_SEATS = 8;
const BOT_ID = 'pi-bot';
const BOT_NAME = 'PI-BOT';
const BOT_COLOR = '#9AA4B2';

const RED = '#ED1C24';
const DISPLAY = '"Chakra Petch", "Segoe UI", system-ui, sans-serif';
const BODY = 'Barlow, "Segoe UI", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

const VALUE_ORDER = '0123456789SRDWF';
const COLOR_ORDER = 'rygbw';

/* --------------------------------- cards ---------------------------------- */

function newDeck(): string[] {
  const deck: string[] = [];
  for (const c of CARD_COLORS) {
    deck.push(`${c}0`);
    for (const v of '123456789SRD') deck.push(`${c}${v}`, `${c}${v}`);
  }
  for (let i = 0; i < 4; i++) deck.push('wW', 'wF');
  return shuffle(deck);
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const sortHand = (hand: string[]) =>
  hand.sort((a, b) => COLOR_ORDER.indexOf(a[0]!) - COLOR_ORDER.indexOf(b[0]!) || VALUE_ORDER.indexOf(a[1]!) - VALUE_ORDER.indexOf(b[1]!));

/** Points left in a hand at the end: face value, 20 for actions, 50 for wilds. */
function points(hand: string[]): number {
  return hand.reduce((n, c) => {
    const v = valueOf(c);
    return n + (isWild(c) ? 50 : v === 'S' || v === 'R' || v === 'D' ? 20 : Number(v));
  }, 0);
}

/* --------------------------------- seats ---------------------------------- */

interface Seat {
  id: string;
  name: string;
  color: string;
  bot: boolean;
  hand: string[];
  /** Said "Last card!" in time. */
  called: boolean;
  /** Down to one card without calling: anyone can catch them. */
  exposed: boolean;
  token: number;
  held: Record<string, boolean>;
}

type Phase = 'play' | 'over';
type Mode = 'play' | 'drawn';

interface Flight { code: string | null; fx: number; fy: number; tx: number; ty: number; t: number; delay: number }

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const surface = createSurface(canvas);
  const { ctx } = surface;

  const seats: Seat[] = [];
  let pile: string[] = newDeck();
  const discard: { code: string; rot: number; dx: number; dy: number }[] = [];
  let color: CardColor = 'r';
  let turn = 0;
  let dir: 1 | -1 = 1;
  let phase: Phase = 'play';
  let mode: Mode = 'play';
  /** The card just drawn, when it can be played straight away. */
  let drawn: string | null = null;
  let clock = 0;
  let log = '';
  let logAge = 0;
  let botTimer = 0;
  /** Seats PI-BOT has decided to catch (or let off), by id, with when. */
  const botCatch = new Map<string, number>();
  const flights: Flight[] = [];
  let winner: Seat | null = null;
  let stopped = false;

  const top = () => discard[discard.length - 1]?.code ?? '';
  const current = () => seats[turn];
  const seatOf = (id: string) => seats.find((s) => s.id === id);
  const humans = () => seats.filter((s) => !s.bot);

  const canPlay = (code: string) => {
    if (isWild(code)) return true;
    const t = top();
    return colorOf(code) === color || valueOf(code) === valueOf(t);
  };

  function newSeat(p: { playerId: string; name: string; color: string }, bot = false): Seat {
    return { id: p.playerId, name: p.name, color: p.color, bot, hand: [], called: false, exposed: false, token: 0, held: {} };
  }

  /* ------------------------------ dealing ------------------------------- */

  /** Take n cards off the draw pile, shuffling the discards back in if needed. */
  function take(n: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      if (!pile.length && discard.length > 1) {
        const keep = discard.pop()!;
        pile = shuffle(discard.map((d) => d.code));
        discard.length = 0;
        discard.push(keep);
      }
      const c = pile.pop();
      if (c) out.push(c);
    }
    return out;
  }

  function give(s: Seat, n: number): string[] {
    const cards = take(n);
    s.hand.push(...cards);
    sortHand(s.hand);
    if (s.hand.length > 1) { s.called = false; s.exposed = false; }
    const from = pilePos('draw');
    const to = seatPos(seats.indexOf(s));
    cards.forEach((_, i) => flights.push({ code: null, fx: from.x, fy: from.y, tx: to.x, ty: to.y, t: 0, delay: i * 0.08 }));
    return cards;
  }

  function deal(): void {
    for (const s of seats) give(s, HAND);
    // Turn up a number card to start on.
    let first = take(1)[0]!;
    while (!/^[rygb][0-9]$/.test(first)) { pile.unshift(first); first = take(1)[0]!; }
    discard.push({ code: first, rot: 0, dx: 0, dy: 0 });
    color = colorOf(first) as CardColor;
    turn = Math.floor(Math.random() * seats.length);
    say(`${seats[turn]!.name} goes first`);
    beginTurn();
  }

  /* ------------------------------- turns -------------------------------- */

  const step = (from: number, by = 1) => ((from + dir * by) % seats.length + seats.length) % seats.length;

  function beginTurn(): void {
    mode = 'play';
    drawn = null;
    clock = 0;
    const s = current();
    if (s) { s.token++; botTimer = s.bot ? 0.9 + Math.random() * 0.8 : 0; }
    publish();
  }

  function advance(skip = false): void {
    turn = step(turn, skip ? 2 : 1);
    beginTurn();
  }

  function say(text: string): void {
    log = text;
    logAge = 0;
  }

  function play(s: Seat, index: number, chosen: CardColor): void {
    if (phase !== 'play' || current() !== s) return;
    const code = s.hand[index];
    if (!code || !canPlay(code)) return;
    if (mode === 'drawn' && code !== drawn) return;

    s.hand.splice(index, 1);
    const from = seatPos(seats.indexOf(s));
    const to = pilePos('discard');
    flights.push({ code, fx: from.x, fy: from.y, tx: to.x, ty: to.y, t: 0, delay: 0 });
    discard.push({ code, rot: (Math.random() - 0.5) * 0.5, dx: (Math.random() - 0.5) * 10, dy: (Math.random() - 0.5) * 8 });
    if (discard.length > 40) discard.splice(0, discard.length - 40);
    color = isWild(code) ? chosen : (colorOf(code) as CardColor);

    // A new card on the table closes everyone else's catch window.
    for (const o of seats) if (o !== s) o.exposed = false;
    if (s.hand.length === 1) s.exposed = !s.called;
    else s.called = false;

    let text = `${s.name} played ${cardName(code)}${isWild(code) ? ` and chose ${COLOR_NAME[color]}` : ''}`;
    if (!s.hand.length) { say(text); return finish(s); }

    const v = valueOf(code);
    const next = seats[step(turn)]!;
    if (v === 'S') { text += `. ${next.name} is skipped`; say(text); return advance(true); }
    if (v === 'R') {
      if (seats.length === 2) { text += `. ${next.name} is skipped`; say(text); return advance(true); }
      dir = dir === 1 ? -1 : 1;
      say(`${text}. Play goes the other way`);
      return advance();
    }
    if (v === 'D' || v === 'F') {
      const n = v === 'D' ? 2 : 4;
      give(next, n);
      api.rumble(next.id, [40, 50, 40]);
      say(`${text}. ${next.name} draws ${n} and misses a turn`);
      return advance(true);
    }
    say(text);
    advance();
  }

  function drawOne(s: Seat): void {
    if (phase !== 'play' || current() !== s || mode !== 'play') return;
    const [card] = give(s, 1);
    if (card && canPlay(card)) {
      mode = 'drawn';
      drawn = card;
      clock = 0;
      s.token++;
      botTimer = s.bot ? 0.8 : 0;
      say(`${s.name} drew a card`);
      publish();
    } else {
      say(`${s.name} drew a card and passed`);
      advance();
    }
  }

  function pass(s: Seat): void {
    if (phase !== 'play' || current() !== s || mode !== 'drawn') return;
    say(`${s.name} passed`);
    advance();
  }

  function callLast(s: Seat): void {
    if (phase !== 'play') return;
    if (s.exposed) { s.exposed = false; s.called = true; }
    else if (current() === s && s.hand.length === 2) s.called = true;
    else return;
    say(`${s.name} calls “Last card!”`);
    publish();
  }

  function catchOut(by: Seat, target: Seat): void {
    if (phase !== 'play' || !target.exposed || by === target) return;
    target.exposed = false;
    give(target, CATCH_PENALTY);
    api.rumble(target.id, [60, 40, 60]);
    say(`${by.name} caught ${target.name}! ${target.name} draws ${CATCH_PENALTY}`);
    publish();
  }

  function finish(s: Seat): void {
    phase = 'over';
    winner = s;
    publish();
    // Everyone else by cards left, then by what those cards are worth.
    const ranked = [s, ...seats.filter((o) => o !== s).sort((a, b) => a.hand.length - b.hand.length || points(a.hand) - points(b.hand))];
    const results: GameResult[] = ranked.map((o) => ({
      playerId: o.id,
      name: o.name,
      color: o.color,
      score: o.hand.length,
      detail: o === s ? 'Out first' : `${o.hand.length} card${o.hand.length === 1 ? '' : 's'} left · ${points(o.hand)} points`,
    }));
    // A moment to see the last card land before the results card.
    window.setTimeout(() => { if (!stopped) api.finish(results); }, 1600);
  }

  /* ------------------------------ PI-BOT -------------------------------- */

  function botMove(s: Seat): void {
    if (mode === 'drawn') {
      const i = s.hand.indexOf(drawn!);
      if (i >= 0) { botCall(s); play(s, i, botColor(s)); } else pass(s);
      return;
    }
    const options = s.hand.map((c, i) => ({ c, i })).filter(({ c }) => canPlay(c));
    if (!options.length) return drawOne(s);
    // Keep wilds for later; among the rest, play the colour it holds most of.
    const count = (col: string) => s.hand.filter((c) => c[0] === col).length;
    const plain = options.filter(({ c }) => !isWild(c)).sort((a, b) => count(b.c[0]!) - count(a.c[0]!));
    const pick = plain[0] ?? options.find(({ c }) => c === 'wW') ?? options[0]!;
    botCall(s);
    play(s, pick.i, botColor(s));
  }

  /** PI-BOT remembers to call most of the time -- not always. */
  function botCall(s: Seat): void {
    if (s.hand.length === 2 && Math.random() < 0.75) s.called = true;
  }

  function botColor(s: Seat): CardColor {
    const counts = CARD_COLORS.map((c) => s.hand.filter((x) => x[0] === c).length);
    const best = Math.max(...counts);
    return best ? CARD_COLORS[counts.indexOf(best)]! : CARD_COLORS[Math.floor(Math.random() * 4)]!;
  }

  /* ------------------------------ phones -------------------------------- */

  function publish(): void {
    const cur = current();
    api.hud([
      { label: 'TURN', value: phase === 'over' ? '—' : cur?.name ?? '—', color: cur?.color },
      { label: 'DRAW PILE', value: String(pile.length) },
      { label: 'PLAY GOES', value: dir === 1 ? 'Clockwise' : 'Anticlockwise' },
    ]);
    const exposed = seats.filter((s) => s.exposed);
    for (const s of humans()) {
      const mine = phase === 'play' && cur === s;
      const mask = s.hand.map((c) => (mine && canPlay(c) && (mode === 'play' || c === drawn) ? '1' : '0')).join('');
      const target = exposed.find((x) => x !== s);
      let msg: string;
      if (phase === 'over') msg = winner === s ? 'You played your last card. You win!' : `${winner?.name ?? 'Someone'} played their last card.`;
      else if (s.exposed) msg = 'One card left! Call “Last card!” before someone catches you.';
      else if (mine && mode === 'drawn') msg = `You drew ${cardName(drawn!)}. Play it or pass.`;
      else if (mine && !mask.includes('1')) msg = 'Your turn. Nothing matches, so draw a card.';
      else if (mine && s.hand.length === 2 && !s.called) msg = `Your turn. Match ${COLOR_NAME[color]} or ${cardMark(top())}. You'll be down to one card: call Last card!`;
      else if (mine) msg = `Your turn. Match ${COLOR_NAME[color]} or ${cardMark(top())}.`;
      else msg = log || `${cur?.name ?? '…'}'s turn.`;
      api.push(s.id, {
        mode: mine ? `${mode}:${s.token}` : `wait:${s.token}`,
        hand: s.hand.join(','),
        playable: mask,
        top: top(),
        color,
        cards: String(s.hand.length),
        turn: phase === 'over' ? '—' : mine ? 'You' : cur?.name ?? '—',
        msg,
        canDraw: mine && mode === 'play',
        canPass: mine && mode === 'drawn',
        canCall: phase === 'play' && (s.exposed || (mine && s.hand.length === 2 && !s.called)),
        canCatch: phase === 'play' && !!target,
        catchLabel: target ? `Catch ${target.name}!` : 'Catch',
      });
    }
  }

  /* ------------------------------- input -------------------------------- */

  function edge(s: Seat, state: Record<string, unknown>, key: string): boolean {
    const now = state[key] === true;
    const was = s.held[key] === true;
    s.held[key] = now;
    return now && !was;
  }

  function input(playerId: string, state: Record<string, unknown>): void {
    const s = seatOf(playerId);
    if (!s || s.bot) return;
    if (edge(s, state, 'hGo')) {
      const i = typeof state.hI === 'number' ? state.hI : -1;
      const c = typeof state.hC === 'number' ? state.hC : 0;
      play(s, i, CARD_COLORS[Math.max(0, Math.min(3, c))]!);
    }
    if (edge(s, state, 'draw')) drawOne(s);
    if (edge(s, state, 'pass')) pass(s);
    if (edge(s, state, 'call')) callLast(s);
    if (edge(s, state, 'catch')) {
      const target = seats.find((x) => x.exposed && x !== s);
      if (target) catchOut(s, target);
    }
  }

  /* ---------------------------- joining, leaving ------------------------- */

  function addPlayer(p: GamePlayer): void {
    if (seatOf(p.playerId) || phase === 'over') return;
    const humansIn = humans().length;
    if (humansIn >= MAX_SEATS) return;
    // A second person arriving takes PI-BOT's place at the table.
    const bot = seats.findIndex((s) => s.bot);
    if (bot >= 0) {
      const b = seats[bot]!;
      pile.unshift(...b.hand);
      const s = newSeat(p);
      seats[bot] = s;
      give(s, HAND);
      if (turn === bot) beginTurn();
    } else {
      const s = newSeat(p);
      seats.push(s);
      give(s, HAND);
    }
    say(`${p.name} joins the table`);
    publish();
  }

  function removePlayer(id: string): void {
    const i = seats.findIndex((s) => s.id === id);
    if (i < 0 || phase === 'over') return;
    const [gone] = seats.splice(i, 1);
    pile.unshift(...gone!.hand);
    if (seats.length < 2) {
      if (seats[0]) { say(`${gone!.name} left`); finish(seats[0]); }
      return;
    }
    if (i < turn) turn--;
    if (i === turn) { turn %= seats.length; beginTurn(); }
    say(`${gone!.name} left the table`);
    publish();
  }

  /* ------------------------------- update -------------------------------- */

  function update(dt: number): void {
    logAge += dt;
    for (const f of flights) f.t += dt;
    while (flights.length && flights[0]!.t - flights[0]!.delay > 0.4) flights.shift();
    if (phase !== 'play') return;

    const s = current();
    if (!s) return;
    clock += dt;

    if (s.bot) {
      botTimer -= dt;
      if (botTimer <= 0) { botTimer = 99; botMove(s); }
    } else if (mode === 'drawn' && clock >= DRAWN_SECONDS) {
      pass(s);
    } else if (mode === 'play' && clock >= TURN_SECONDS) {
      say(`${s.name} ran out of time`);
      drawOne(s);
      // drawOne may have left it waiting on a playable card: pass it on.
      if ((mode as Mode) === 'drawn') pass(s);
    }

    // PI-BOT catches people who forget to call -- usually.
    const bot = seats.find((x) => x.bot);
    if (bot) {
      for (const x of seats) {
        if (!x.exposed || x === bot) { botCatch.delete(x.id); continue; }
        if (!botCatch.has(x.id)) botCatch.set(x.id, Math.random() < 0.6 ? 1.6 + Math.random() * 1.6 : Infinity);
        const left = botCatch.get(x.id)! - dt;
        botCatch.set(x.id, left);
        if (left <= 0) { botCatch.delete(x.id); catchOut(bot, x); }
      }
    }
  }

  /* ------------------------------- layout -------------------------------- */

  function table() {
    const { w, h } = surface;
    const cx = w / 2;
    const cy = h * 0.5;
    const rx = Math.min(w * 0.36, h * 0.7);
    const ry = h * 0.3;
    const cardW = Math.max(56, Math.min(w, h) * 0.105);
    return { w, h, cx, cy, rx, ry, cardW, cardH: cardW * 1.48 };
  }

  /** Seats round the table, the first at the bottom, then clockwise. */
  function seatPos(i: number): { x: number; y: number; a: number } {
    const t = table();
    const n = Math.max(seats.length, 1);
    const a = Math.PI / 2 + (i / n) * Math.PI * 2;
    return { x: t.cx + Math.cos(a) * (t.rx + 70), y: t.cy + Math.sin(a) * (t.ry + 62), a };
  }

  function pilePos(which: 'draw' | 'discard'): { x: number; y: number } {
    const t = table();
    return { x: t.cx + (which === 'draw' ? -t.cardW * 0.85 : t.cardW * 0.85), y: t.cy - 6 };
  }

  /* ------------------------------ drawing -------------------------------- */

  function drawCard(code: string | null, x: number, y: number, w: number, rot = 0): void {
    const h = w * 1.48;
    const r = w * 0.12;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = w * 0.18;
    ctx.shadowOffsetY = w * 0.05;
    roundRect(ctx, -w / 2, -h / 2, w, h, r);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    const b = Math.max(2, w * 0.05);
    roundRect(ctx, -w / 2 + b, -h / 2 + b, w - b * 2, h - b * 2, r * 0.7);
    if (!code) {
      ctx.fillStyle = '#1b1e24';
      ctx.fill();
      ctx.strokeStyle = RED;
      ctx.lineWidth = Math.max(1.5, w * 0.025);
      roundRect(ctx, -w / 2 + b * 2.4, -h / 2 + b * 2.4, w - b * 4.8, h - b * 4.8, r * 0.5);
      ctx.stroke();
      ctx.fillStyle = RED;
      ctx.font = `italic 700 ${w * 0.5}px Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('π', 0, w * 0.02);
      ctx.restore();
      return;
    }
    const c = colorOf(code);
    ctx.fillStyle = COLOR_HEX[c];
    ctx.fill();
    // Fine stripes, clipped to the card.
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = w * 0.06;
    for (let k = -h; k < h; k += w * 0.17) {
      ctx.beginPath();
      ctx.moveTo(-w, k);
      ctx.lineTo(w, k + w * 2);
      ctx.stroke();
    }
    ctx.restore();

    const v = valueOf(code);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (v === 'W' || v === 'F') wheel(0, 0, w * 0.32, 1);
    if (v === 'F') {
      // "+4" on a dark disc in the middle of the wheel.
      ctx.beginPath();
      ctx.arc(0, 0, w * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = '#15171C';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${w * 0.2}px ${DISPLAY}`;
      ctx.fillText('+4', 0, w * 0.015);
    }
    if (v === 'S') {
      ctx.lineWidth = w * 0.075;
      ctx.beginPath();
      ctx.arc(0, 0, w * 0.24, 0, Math.PI * 2);
      ctx.moveTo(-w * 0.17, w * 0.17);
      ctx.lineTo(w * 0.17, -w * 0.17);
      ctx.stroke();
    } else if (v === 'R') {
      ctx.lineWidth = w * 0.065;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const s = w * 0.27;
      ctx.beginPath();
      ctx.moveTo(-s, -s * 0.35); ctx.lineTo(s, -s * 0.35); ctx.lineTo(s * 0.6, -s * 0.75);
      ctx.moveTo(s, s * 0.35); ctx.lineTo(-s, s * 0.35); ctx.lineTo(-s * 0.6, s * 0.75);
      ctx.stroke();
    } else if (v !== 'W' && v !== 'F') {
      ctx.font = `italic 700 ${w * (v === 'D' ? 0.4 : 0.5)}px ${DISPLAY}`;
      ctx.lineWidth = w * 0.06;
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.strokeText(cardMark(code), 0, w * 0.03);
      ctx.fillText(cardMark(code), 0, w * 0.03);
    }
    // Corners.
    if (/[0-9DF]/.test(v)) {
      ctx.font = `700 ${w * 0.15}px ${DISPLAY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#fff';
      ctx.fillText(cardMark(code), -w / 2 + b * 2, -h / 2 + b * 1.6);
      ctx.rotate(Math.PI);
      ctx.fillText(cardMark(code), -w / 2 + b * 2, -h / 2 + b * 1.6);
    }
    ctx.restore();
  }

  function wheel(x: number, y: number, r: number, alpha: number): void {
    ctx.save();
    ctx.globalAlpha = alpha;
    CARD_COLORS.forEach((c, i) => {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, r, -Math.PI / 2 + (i * Math.PI) / 2, (i * Math.PI) / 2);
      ctx.closePath();
      ctx.fillStyle = COLOR_HEX[c];
      ctx.fill();
    });
    ctx.restore();
  }

  function drawTable(t: ReturnType<typeof table>, time: number): void {
    // Felt.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 40;
    ctx.beginPath();
    ctx.ellipse(t.cx, t.cy, t.rx, t.ry, 0, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(t.cx, t.cy, 10, t.cx, t.cy, t.rx);
    g.addColorStop(0, '#17573a');
    g.addColorStop(1, '#0d3322');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#3a2a1c';
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.ellipse(t.cx, t.cy, t.rx - 14, t.ry - 14, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Which way play goes: two arcs with arrowheads, drifting round.
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 4;
    const spin = time * 0.25 * dir;
    for (const base of [0, Math.PI]) {
      const a0 = base + spin + 0.35, a1 = a0 + 1.9;
      const rx = t.rx * 0.62, ry = t.ry * 0.7;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, rx, ry, 0, a0, a1);
      ctx.stroke();
      const end = dir === 1 ? a1 : a0;
      const px = t.cx + Math.cos(end) * rx, py = t.cy + Math.sin(end) * ry;
      const tx = -Math.sin(end) * rx * dir, ty = Math.cos(end) * ry * dir;
      const tl = Math.hypot(tx, ty) || 1;
      const ux = tx / tl, uy = ty / tl;
      ctx.beginPath();
      ctx.moveTo(px + ux * 12, py + uy * 12);
      ctx.lineTo(px - uy * 8, py + ux * 8);
      ctx.lineTo(px + uy * 8, py - ux * 8);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPiles(t: ReturnType<typeof table>): void {
    const d = pilePos('draw');
    for (let k = Math.min(4, Math.ceil(pile.length / 12)); k >= 0; k--) drawCard(null, d.x - k * 1.5, d.y - k * 1.5, t.cardW);
    ctx.font = `600 13px ${MONO}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`${pile.length} LEFT`, d.x, d.y + t.cardH / 2 + 22);

    const p = pilePos('discard');
    // The colour in play, as a glow round the pile.
    ctx.save();
    ctx.shadowColor = COLOR_HEX[color];
    ctx.shadowBlur = 30;
    roundRect(ctx, p.x - t.cardW / 2 - 9, p.y - t.cardH / 2 - 9, t.cardW + 18, t.cardH + 18, 16);
    ctx.strokeStyle = COLOR_HEX[color];
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();
    const landing = flights.filter((f) => f.code).length;
    const shown = discard.slice(-(3 + landing), discard.length - landing);
    for (const c of shown) drawCard(c.code, p.x + c.dx, p.y + c.dy, t.cardW, c.rot);
    ctx.font = `700 15px ${BODY}`;
    ctx.fillStyle = COLOR_HEX[color];
    ctx.fillText(COLOR_NAME[color].toUpperCase(), p.x, p.y + t.cardH / 2 + 26);
  }

  function drawSeats(t: ReturnType<typeof table>): void {
    seats.forEach((s, i) => {
      const pos = seatPos(i);
      const active = phase === 'play' && i === turn;
      const won = winner === s;

      // A small fan of card backs on the table side of the name.
      const n = Math.min(s.hand.length, 12);
      const inward = { x: (t.cx - pos.x), y: (t.cy - pos.y) };
      const il = Math.hypot(inward.x, inward.y) || 1;
      const cw = Math.max(20, t.cardW * 0.34);
      // Far enough in that the fan clears the name pill.
      const reach = 18 + cw * 0.74 + 20;
      const fx = pos.x + (inward.x / il) * reach * 1.3, fy = pos.y + (inward.y / il) * reach;
      for (let k = 0; k < n; k++) {
        const spread = (k - (n - 1) / 2);
        drawCard(null, fx + spread * cw * 0.32, fy + Math.abs(spread) * 0.8, cw, spread * 0.06);
      }

      // Name pill.
      ctx.font = `600 16px ${BODY}`;
      const label = s.name;
      const pw = ctx.measureText(label).width + 74;
      const ph = 36;
      const x = pos.x - pw / 2, y = pos.y - ph / 2;
      ctx.save();
      if (active) { ctx.shadowColor = s.color; ctx.shadowBlur = 22; }
      roundRect(ctx, x, y, pw, ph, ph / 2);
      ctx.fillStyle = active ? withAlpha(s.color, 0.28) : won ? withAlpha('#F5A623', 0.3) : 'rgba(14,16,20,0.9)';
      ctx.fill();
      ctx.restore();
      roundRect(ctx, x, y, pw, ph, ph / 2);
      ctx.strokeStyle = active ? s.color : won ? '#F5A623' : 'rgba(255,255,255,0.14)';
      ctx.lineWidth = active ? 2.5 : 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + 18, pos.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + 32, pos.y + 1);
      // Card count.
      ctx.font = `700 14px ${MONO}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = s.hand.length === 1 ? '#ff5a60' : '#a3abb7';
      ctx.fillText(String(s.hand.length), x + pw - 14, pos.y + 1);

      // Time left on this turn.
      if (active) {
        const limit = mode === 'drawn' ? DRAWN_SECONDS : TURN_SECONDS;
        const left = Math.max(0, 1 - clock / limit);
        roundRect(ctx, x + 12, y + ph + 6, (pw - 24) * left, 4, 2);
        ctx.fillStyle = left < 0.25 ? RED : s.color;
        ctx.fill();
      }
      // Last card tags.
      if (s.hand.length === 1 && phase === 'play') {
        const tag = s.exposed ? 'NOT CALLED!' : 'LAST CARD';
        ctx.font = `700 12px ${MONO}`;
        const tw = ctx.measureText(tag).width + 16;
        roundRect(ctx, pos.x - tw / 2, y - 26, tw, 20, 10);
        ctx.fillStyle = s.exposed ? '#F5A623' : RED;
        ctx.fill();
        ctx.fillStyle = s.exposed ? '#111' : '#fff';
        ctx.textAlign = 'center';
        ctx.fillText(tag, pos.x, y - 16);
      }
    });
  }

  function drawFlights(t: ReturnType<typeof table>): void {
    for (const f of flights) {
      const k = Math.min(1, Math.max(0, (f.t - f.delay) / 0.4));
      if (f.t < f.delay) continue;
      const e = 1 - Math.pow(1 - k, 3);
      const scale = f.code ? 1 : 0.6;
      drawCard(f.code, f.fx + (f.tx - f.fx) * e, f.fy + (f.ty - f.fy) * e, t.cardW * scale, (1 - e) * 0.6);
    }
  }

  function drawLog(t: ReturnType<typeof table>): void {
    if (!log) return;
    const a = Math.min(1, logAge / 0.2);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `600 ${Math.max(16, t.w * 0.012)}px ${BODY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(log).width + 36;
    const y = t.cy + t.cardH / 2 + 62;
    roundRect(ctx, t.cx - tw / 2, y - 18, tw, 36, 18);
    ctx.fillStyle = 'rgba(8,9,12,0.7)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(log, t.cx, y);
    ctx.restore();
  }

  function draw(time: number): void {
    const t = table();
    ctx.fillStyle = '#08090C';
    ctx.fillRect(0, 0, t.w, t.h);
    const g = ctx.createRadialGradient(t.cx, t.cy, 0, t.cx, t.cy, Math.max(t.w, t.h) * 0.7);
    g.addColorStop(0, 'rgba(237, 28, 36, 0.10)');
    g.addColorStop(1, 'rgba(8, 9, 12, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, t.w, t.h);

    drawTable(t, time);
    drawPiles(t);
    drawSeats(t);
    drawFlights(t);
    drawLog(t);

    if (phase === 'over' && winner) {
      ctx.save();
      ctx.font = `700 ${Math.max(28, t.w * 0.03)}px ${DISPLAY}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.fillText(`${winner.name} is out!`, t.cx, t.h * 0.1);
      ctx.restore();
    }
  }

  /* ------------------------------- set up -------------------------------- */

  roster.slice(0, MAX_SEATS).forEach((p) => seats.push(newSeat(p)));
  if (seats.length === 1) seats.push(newSeat({ playerId: BOT_ID, name: BOT_NAME, color: BOT_COLOR }, true));

  const loop = createLoop((dt, elapsed) => { update(dt); draw(elapsed); });

  return {
    start: () => { if (seats.length >= 2) deal(); loop.start(); },
    stop: () => { stopped = true; loop.stop(); surface.dispose(); },
    input,
    addPlayer,
    removePlayer,
  };
}

const button = (id: string, label: string, showKey: string, tone: 'primary' | 'ghost' = 'ghost', labelKey?: string) =>
  ({ kind: 'button' as const, id, label, showKey, tone, labelKey });

export const lastCard: GameDefinition = {
  id: 'last-card',
  title: 'Last Card',
  genre: 'PARTY',
  blurb: 'Match the colour or the symbol and be first to empty your hand. Your cards stay on your phone.',
  minPlayers: 1,
  maxPlayers: 8,
  accent: ['#E5383B', '#2F6FED'],
  thumbnail: '/thumbnails/last-card.svg',
  startLabel: 'Deal the cards',
  layout: {
    stats: [
      { id: 'cards', label: 'YOUR CARDS' },
      { id: 'turn', label: 'TURN', mono: false },
    ],
    main: { kind: 'hand', id: 'h', modeKey: 'mode', handKey: 'hand', playableKey: 'playable', topKey: 'top', colorKey: 'color' },
    rows: [
      [button('draw', 'Draw a card', 'canDraw', 'primary'), button('pass', 'Pass', 'canPass')],
      [button('call', 'Last card!', 'canCall', 'primary'), button('catch', 'Catch', 'canCatch', 'ghost', 'catchLabel')],
    ],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
