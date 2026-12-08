// Bowling -- ten frames, everyone on their own lane at the same time.
//
// Each player gets a lane on the screen, side by side, so nobody waits for a
// turn. Swipe up on the phone to bowl (the 'bowl' pad): where the swipe starts
// is where the ball is released, its angle is the aim, its speed the power, and
// curving it puts hook on the ball. Pins are circles that knock each other
// over, so splits and messengers happen on their own. Standard scoring:
// strikes and spares carry bonuses, and the tenth frame has its bonus balls.
//
// Distances are real ones, in metres: an 18.29 m lane, 1.05 m wide, pins
// 30.48 cm apart. The view squeezes the long lane and gives the pin deck more
// room so the pins are easy to see.

import { createLoop, createSurface, roundRect, withAlpha } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';

const FRAMES = 10;
const MAX_LANES = 8;

const LANE_HALF = 0.525;
const GUTTER = 0.235;
const HEAD_PIN = 18.29;
const PIN_GAP = 0.3048;
const ROW_GAP = PIN_GAP * Math.sin(Math.PI / 3);
const DECK_END = HEAD_PIN + 3 * ROW_GAP + 0.86;
const VIEW_END = DECK_END + 0.35;
/** Where the screen starts giving the lane more room for the pins. */
const DECK_START = 17.4;
const BALL_R = 0.108;
const PIN_R = 0.061;
const BALL_M = 6.8;
const PIN_M = 1.5;
/** A knocked pin topples: its 38 cm length sweeps a wider circle than its
 *  base, which is what carries a pocket hit through the rack. */
const FALLING_R = 0.09;
const SPEED_MIN = 5.5;
const SPEED_MAX = 9.5;
/** Most the aim can turn, either way, in radians (about 1.4 degrees: real
 *  bowling is a game of small angles). */
const MAX_AIM = 0.025;
/** Hook (sideways pull) at full curve, once the ball is past the oil. */
const MAX_HOOK = 0.8;
const OIL_ENDS = 11;
const STEP = 1 / 480;
/** Bowl for a player who hasn't in this long, so nobody stalls the game. */
const IDLE_SECONDS = 30;

const RED = '#ED1C24';
const DISPLAY = '"Chakra Petch", "Segoe UI", system-ui, sans-serif';
const BODY = 'Barlow, "Segoe UI", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

/** Pin 1 first: [across in pin gaps, rows back]. */
const RACK: [number, number][] = [
  [0, 0], [-0.5, 1], [0.5, 1], [-1, 2], [0, 2], [1, 2], [-1.5, 3], [-0.5, 3], [0.5, 3], [1.5, 3],
];

/* -------------------------------- scoring --------------------------------- */

const mark = (n: number) => (n === 0 ? '-' : String(n));

/** Running totals per frame (null until it can be scored) and the marks. */
export function tally(frames: number[][]): { totals: (number | null)[]; marks: string[]; total: number } {
  const rolls = frames.flat();
  const totals: (number | null)[] = [];
  const marks: string[] = [];
  let run = 0;
  let ri = 0;
  for (let f = 0; f < FRAMES; f++) {
    const fr = frames[f] ?? [];
    if (!fr.length) { totals.push(null); marks.push(''); continue; }
    if (f < FRAMES - 1) {
      if (fr[0] === 10) {
        marks.push('X');
        const b1 = rolls[ri + 1], b2 = rolls[ri + 2];
        totals.push(b1 !== undefined && b2 !== undefined ? (run += 10 + b1 + b2) : null);
        ri += 1;
      } else if (fr.length === 2) {
        const spare = fr[0]! + fr[1]! === 10;
        marks.push(`${mark(fr[0]!)}${spare ? '/' : mark(fr[1]!)}`);
        const b = rolls[ri + 2];
        totals.push(spare ? (b !== undefined ? (run += 10 + b) : null) : (run += fr[0]! + fr[1]!));
        ri += 2;
      } else {
        marks.push(mark(fr[0]!));
        totals.push(null);
        ri += 1;
      }
    } else {
      const [a, b, c] = fr;
      let m = a === 10 ? 'X' : mark(a!);
      if (b !== undefined) m += a === 10 ? (b === 10 ? 'X' : mark(b)) : a! + b === 10 ? '/' : mark(b);
      if (c !== undefined) m += (a === 10 && b === 10) || (a !== 10 && a! + b! === 10) ? (c === 10 ? 'X' : mark(c)) : b! + c === 10 ? '/' : mark(c);
      marks.push(m);
      totals.push(tenthDone(fr) ? (run += fr.reduce((x, y) => x + y, 0)) : null);
    }
  }
  return { totals, marks, total: run };
}

/** The tenth frame is over: three balls, or two without a strike or spare. */
const tenthDone = (fr: number[]) => fr.length === 3 || (fr.length === 2 && fr[0]! + fr[1]! < 10);

/* --------------------------------- lanes ---------------------------------- */

interface Pin { x: number; y: number; vx: number; vy: number; hit: boolean; gone: boolean; spin: number }

interface Ball { x: number; y: number; vx: number; vy: number; hook: number; gutter: boolean }

type LanePhase = 'ready' | 'rolling' | 'settle' | 'result' | 'done';

interface Lane {
  id: string;
  name: string;
  color: string;
  frames: number[][];
  frame: number;
  pins: Pin[];
  ball: Ball | null;
  phase: LanePhase;
  timer: number;
  /** Pins standing when this ball was bowled. */
  before: boolean[];
  token: number;
  go: boolean;
  text: string;
  textT: number;
  strikes: number;
  spares: number;
  /** This ball went in the gutter. */
  gutter: boolean;
  /** What happens once the result has shown: next ball, next frame or done. */
  after: (() => void) | null;
}

const rack = (): Pin[] => RACK.map(([a, r]) => ({ x: a * PIN_GAP, y: HEAD_PIN + r * ROW_GAP, vx: 0, vy: 0, hit: false, gone: false, spin: 0 }));
const standing = (l: Lane) => l.pins.map((p) => !p.hit && !p.gone);

/* -------------------------------- physics --------------------------------- */

/** What a roll needs: the ball, the pins, and whether it found the gutter. */
interface Roll { ball: Ball | null; pins: Pin[]; gutter: boolean }

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/** A ball leaving the foul line: release point, aim, power and hook, each -1..1 (power 0..1). */
function launch(x: number, a: number, p: number, c: number): Ball {
  const speed = SPEED_MIN + (SPEED_MAX - SPEED_MIN) * Math.max(0, Math.min(1, p));
  const angle = clamp1(a) * MAX_AIM + (Math.random() - 0.5) * 0.004;
  return {
    x: clamp1(x) * (LANE_HALF - BALL_R),
    y: 0,
    vx: Math.sin(angle) * speed,
    vy: Math.cos(angle) * speed,
    hook: clamp1(c) * MAX_HOOK,
    gutter: false,
  };
}

/** One physics step for a lane: the ball, its hook, and pins knocking pins. */
function physics(l: Roll, dt: number): void {
  const b = l.ball;
  if (b) {
    if (!b.gutter) {
      if (b.y > OIL_ENDS && b.y < HEAD_PIN) b.vx += b.hook * dt;
      if (Math.abs(b.x) > LANE_HALF && b.y < HEAD_PIN - BALL_R) {
        // Into the gutter before the pins: straight down it to the pit.
        b.gutter = true;
        l.gutter = true;
        b.x = Math.sign(b.x) * (LANE_HALF + GUTTER / 2);
        b.vx = 0;
      }
    }
    b.vy = Math.max(1, b.vy - 0.25 * dt);
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    if (!b.gutter) for (const p of l.pins) if (!p.gone) collide(b, BALL_R, BALL_M, p, 0.75);
    if (b.y > VIEW_END) l.ball = null;
  }
  // Moving pins slide, spin and knock others.
  for (const p of l.pins) {
    if (p.gone || (!p.vx && !p.vy)) continue;
    const sp = Math.hypot(p.vx, p.vy);
    const next = Math.max(0, sp - 2.6 * dt);
    p.vx = sp ? (p.vx / sp) * next : 0;
    p.vy = sp ? (p.vy / sp) * next : 0;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.spin += sp * dt * 8;
    for (const q of l.pins) if (q !== p && !q.gone) collide(p, FALLING_R, PIN_M, q, 0.6);
    if (Math.abs(p.x) > LANE_HALF + GUTTER || p.y > DECK_END || p.y < HEAD_PIN - 1) p.gone = true;
  }
}

/** Circle `a` (moving) against pin `p`: push apart and trade momentum. */
function collide(a: { x: number; y: number; vx: number; vy: number }, ar: number, am: number, p: Pin, e: number): void {
  const dx = p.x - a.x, dy = p.y - a.y;
  const d = Math.hypot(dx, dy);
  const min = ar + PIN_R;
  if (d >= min || d === 0) return;
  const nx = dx / d, ny = dy / d;
  const overlap = min - d;
  const total = am + PIN_M;
  a.x -= nx * overlap * (PIN_M / total);
  a.y -= ny * overlap * (PIN_M / total);
  p.x += nx * overlap * (am / total);
  p.y += ny * overlap * (am / total);
  const rel = (a.vx - p.vx) * nx + (a.vy - p.vy) * ny;
  if (rel <= 0) return;
  const j = ((1 + e) * rel) / (1 / am + 1 / PIN_M);
  a.vx -= (j / am) * nx;
  a.vy -= (j / am) * ny;
  p.vx += (j / PIN_M) * nx;
  p.vy += (j / PIN_M) * ny;
  if (Math.hypot(p.vx, p.vy) > 0.15) p.hit = true;
}


/** Bowl one ball at `standing` pins and let everything settle. Returns which
 *  pins went down. The same physics the game runs, without the waiting --
 *  for tuning and tests. */
export function simulateRoll(standing: boolean[], x: number, a: number, p: number, c: number): { down: boolean[]; gutter: boolean } {
  const r: Roll = { ball: launch(x, a, p, c), pins: rack(), gutter: false };
  r.pins.forEach((pin, i) => { if (!standing[i]) pin.gone = true; });
  for (let t = 0; t < 8; t += STEP) {
    physics(r, STEP);
    const still = r.pins.every((pin) => pin.gone || Math.hypot(pin.vx, pin.vy) < 0.05);
    if (!r.ball && still) break;
  }
  return { down: r.pins.map((pin, i) => standing[i]! && (pin.hit || pin.gone)), gutter: r.gutter };
}

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const surface = createSurface(canvas);
  const { ctx } = surface;
  const lanes: Lane[] = [];
  let over = false;
  let overT = 0;
  let acc = 0;
  let stopped = false;

  const laneOf = (id: string) => lanes.find((l) => l.id === id);

  function newLane(p: GamePlayer): Lane {
    return {
      id: p.playerId, name: p.name, color: p.color, frames: [], frame: 0, pins: rack(), ball: null,
      phase: 'ready', timer: 0, before: [], token: 1, go: false, text: '', textT: 9, strikes: 0, spares: 0, gutter: false, after: null,
    };
  }

  roster.slice(0, MAX_LANES).forEach((p) => lanes.push(newLane(p)));

  /* ------------------------------ phones -------------------------------- */

  function publish(l?: Lane): void {
    const list = l ? [l] : lanes;
    const leader = [...lanes].sort((a, b) => tally(b.frames).total - tally(a.frames).total)[0];
    api.hud([
      { label: 'BOWLERS', value: String(lanes.length) },
      { label: 'LEADING', value: leader ? `${leader.name} ${tally(leader.frames).total}` : '—', color: leader?.color },
    ]);
    for (const x of list) {
      const t = tally(x.frames);
      const card = t.marks.filter(Boolean).join('  ');
      let msg: string;
      if (x.phase === 'done') msg = `Finished with ${t.total}. ${card}`;
      else if (x.phase === 'ready') msg = `${x.text ? `${x.text}. ` : ''}Frame ${x.frame + 1}${ballNo(x) > 1 ? `, ball ${ballNo(x)}` : ''}. Swipe up to bowl.`;
      else msg = x.phase === 'rolling' ? 'Rolling…' : x.text || '…';
      api.push(x.id, {
        role: x.phase === 'ready' ? `bowl:${x.token}` : `wait:${x.token}`,
        pins: standing(x).map((s) => (s ? '1' : '0')).join(''),
        frame: x.phase === 'done' ? 'Done' : `${x.frame + 1} of ${FRAMES}`,
        score: String(t.total),
        msg,
      });
    }
  }

  const ballNo = (l: Lane) => (l.frames[l.frame]?.length ?? 0) + 1;

  /* ------------------------------ bowling ------------------------------- */

  function bowl(l: Lane, x: number, a: number, p: number, c: number): void {
    if (l.phase !== 'ready' || over) return;
    l.ball = launch(x, a, p, c);
    l.before = standing(l);
    l.phase = 'rolling';
    l.timer = 0;
    l.text = '';
    l.gutter = false;
    l.token++;
    publish(l);
  }

  /** The ball's done and the pins have stopped: count them and move on. */
  function score(l: Lane): void {
    const down = l.before.filter((up, i) => up && (l.pins[i]!.hit || l.pins[i]!.gone)).length;
    const fr = (l.frames[l.frame] ??= []);
    fr.push(down);
    const first = fr.length === 1;
    const tenth = l.frame === FRAMES - 1;
    const wasFull = l.before.every(Boolean);

    if (down === 10 && wasFull) { l.text = 'STRIKE!'; l.strikes++; }
    else if (!first && !wasFull && l.pins.every((p) => p.hit || p.gone)) { l.text = 'SPARE!'; l.spares++; }
    else if (down === 0) l.text = l.gutter ? 'Gutter ball' : 'Missed';
    else l.text = `${down} pin${down === 1 ? '' : 's'}`;
    l.textT = 0;
    api.rumble(l.id, l.text === 'STRIKE!' ? [50, 40, 50, 40, 120] : l.text === 'SPARE!' ? [40, 40, 80] : 25);

    // What comes next: a fresh rack, the same pins, another frame or done.
    let rerack = false;
    let nextFrame = false;
    if (!tenth) {
      if (first && down === 10) { nextFrame = true; rerack = true; }
      else if (!first) { nextFrame = true; rerack = true; }
    } else if (tenthDone(fr)) {
      l.phase = 'result';
      l.timer = 0;
      return finishLane(l);
    } else {
      // Tenth frame bonus balls get a fresh rack after a strike or a spare.
      rerack = l.pins.every((p) => p.hit || p.gone);
    }
    l.phase = 'result';
    l.timer = 0;
    l.after = () => {
      if (nextFrame) l.frame++;
      if (rerack) l.pins = rack();
      else for (const p of l.pins) if (p.hit) p.gone = true;
      l.phase = 'ready';
      l.timer = 0;
      l.token++;
      publish(l);
    };
    publish(l);
  }

  function finishLane(l: Lane): void {
    l.after = () => {
      l.phase = 'done';
      publish(l);
      if (lanes.every((x) => x.phase === 'done')) endGame();
    };
    publish(l);
  }

  function endGame(): void {
    if (over) return;
    over = true;
    overT = 0;
    const results: GameResult[] = [...lanes]
      .sort((a, b) => tally(b.frames).total - tally(a.frames).total || b.strikes - a.strikes)
      .map((l) => ({
        playerId: l.id,
        name: l.name,
        color: l.color,
        score: tally(l.frames).total,
        detail: `${l.strikes} strike${l.strikes === 1 ? '' : 's'} · ${l.spares} spare${l.spares === 1 ? '' : 's'}`,
      }));
    window.setTimeout(() => { if (!stopped) api.finish(results); }, 1800);
  }

  function update(dt: number): void {
    if (over) { overT += dt; return; }
    acc += dt;
    while (acc >= STEP) {
      acc -= STEP;
      for (const l of lanes) if (l.phase === 'rolling' || l.phase === 'settle') physics(l, STEP);
    }
    for (const l of lanes) {
      l.timer += dt;
      l.textT += dt;
      if (l.phase === 'ready' && l.timer > IDLE_SECONDS) {
        l.text = 'Bowled for you';
        bowl(l, 0, (Math.random() - 0.5) * 0.4, 0.55, 0);
      } else if (l.phase === 'rolling') {
        const b = l.ball;
        if (!b || b.y > DECK_END || l.timer > 6) { l.phase = 'settle'; l.timer = 0; }
      } else if (l.phase === 'settle') {
        const still = l.pins.every((p) => p.gone || Math.hypot(p.vx, p.vy) < 0.05);
        if ((still && l.timer > 0.5) || l.timer > 2.2) score(l);
      } else if (l.phase === 'result' && l.timer > 1.4) {
        const after = l.after;
        l.after = null;
        after?.();
      }
    }
  }

  /* ------------------------------- input -------------------------------- */

  function input(playerId: string, state: Record<string, unknown>): void {
    const l = laneOf(playerId);
    if (!l) return;
    const go = state.bGo === true;
    if (go && !l.go) {
      const n = (k: string) => (typeof state[k] === 'number' ? (state[k] as number) : 0);
      bowl(l, n('bX'), n('bA'), n('bP'), n('bC'));
    }
    l.go = go;
  }

  /* ------------------------------ drawing ------------------------------- */

  interface View { cx: number; top: number; bottom: number; deckTop: number; sb: number; st: number; slotW: number }

  function views(): View[] {
    const { w, h } = surface;
    const n = Math.max(1, lanes.length);
    const margin = Math.max(16, w * 0.02);
    const slotW = Math.min((w - margin * 2) / n, 420);
    const start = (w - slotW * n) / 2;
    const top = Math.max(118, h * 0.15);
    const bottom = h - Math.max(70, h * 0.09);
    const width = slotW * 0.86;
    const sb = width / (2 * (LANE_HALF + GUTTER));
    const st = sb * 0.62;
    // The pin deck gets a proper share of the height so the pins read clearly.
    const deckH = Math.min((VIEW_END - DECK_START) * st * 0.62, (bottom - top) * 0.32);
    return lanes.map((_, i) => ({ cx: start + slotW * (i + 0.5), top, bottom, deckTop: top + deckH, sb, st, slotW }));
  }

  /** Lane metres to the screen: x across, y up the lane from the foul line. */
  function proj(v: View, x: number, y: number): { x: number; y: number; s: number } {
    let sy: number, s: number;
    if (y <= DECK_START) {
      const t = Math.max(0, y) / DECK_START;
      sy = v.bottom - (v.bottom - v.deckTop) * t;
      s = v.sb + (v.st - v.sb) * t;
    } else {
      const t = Math.min(1, (y - DECK_START) / (VIEW_END - DECK_START));
      sy = v.deckTop - (v.deckTop - v.top) * t;
      s = v.st;
    }
    return { x: v.cx + x * s, y: sy, s };
  }

  function quad(v: View, x0: number, x1: number, y0: number, y1: number): void {
    const a = proj(v, x0, y0), b = proj(v, x1, y0), c = proj(v, x1, y1), d = proj(v, x0, y1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
    ctx.closePath();
  }

  function drawLane(l: Lane, v: View): void {
    const outer = LANE_HALF + GUTTER;
    // Gutters and the pit.
    quad(v, -outer, outer, -0.6, VIEW_END);
    ctx.fillStyle = '#1d2026';
    ctx.fill();
    quad(v, -outer, outer, DECK_END, VIEW_END);
    ctx.fillStyle = '#050608';
    ctx.fill();
    // Wood.
    quad(v, -LANE_HALF, LANE_HALF, -0.6, DECK_END);
    const g = ctx.createLinearGradient(v.cx - LANE_HALF * v.sb, 0, v.cx + LANE_HALF * v.sb, 0);
    g.addColorStop(0, '#b8874c');
    g.addColorStop(0.5, '#d9ab70');
    g.addColorStop(1, '#b8874c');
    ctx.fillStyle = g;
    ctx.fill();
    // The pin deck is a touch lighter.
    quad(v, -LANE_HALF, LANE_HALF, HEAD_PIN - 0.45, DECK_END);
    ctx.fillStyle = 'rgba(255,240,215,0.18)';
    ctx.fill();
    // Boards.
    ctx.strokeStyle = 'rgba(90,55,20,0.16)';
    ctx.lineWidth = 1;
    for (let k = -9; k <= 9; k += 2) {
      const x = (k / 10) * LANE_HALF;
      const a = proj(v, x, -0.6), b = proj(v, x, DECK_END);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    // Foul line and the aiming arrows.
    quad(v, -LANE_HALF, LANE_HALF, -0.02, 0.02);
    ctx.fillStyle = 'rgba(190,30,30,0.85)';
    ctx.fill();
    ctx.fillStyle = 'rgba(110,35,15,0.6)';
    for (let k = -3; k <= 3; k++) {
      const p = proj(v, k * 0.127, 4.6 - Math.abs(k) * 0.3);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - p.s * 0.12);
      ctx.lineTo(p.x - p.s * 0.03, p.y);
      ctx.lineTo(p.x + p.s * 0.03, p.y);
      ctx.closePath();
      ctx.fill();
    }

    // Pins: back rows first so the front ones sit on top.
    const order = [...l.pins].sort((a, b) => b.y - a.y);
    for (const p of order) {
      if (p.gone) continue;
      const q = proj(v, p.x, p.y);
      const r = Math.max(2.5, PIN_R * q.s * 1.15);
      ctx.save();
      ctx.translate(q.x, q.y);
      if (p.hit) {
        // Knocked over: lying on its side.
        ctx.rotate(p.spin);
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 1.9, r * 0.75, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245,245,245,0.9)';
        ctx.fill();
        ctx.fillStyle = '#d32f2f';
        ctx.fillRect(-r * 0.6, -r * 0.75, r * 0.3, r * 1.5);
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = r;
        ctx.shadowOffsetY = r * 0.4;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = '#f7f8fa';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
        ctx.strokeStyle = '#d32f2f';
        ctx.lineWidth = Math.max(1, r * 0.28);
        ctx.stroke();
      }
      ctx.restore();
    }

    // The ball.
    const b = l.ball;
    if (b) {
      const q = proj(v, b.x, b.y);
      const r = Math.max(4, BALL_R * q.s * 1.05);
      const grad = ctx.createRadialGradient(q.x - r * 0.35, q.y - r * 0.35, r * 0.1, q.x, q.y, r);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.3, l.color);
      grad.addColorStop(1, '#0a0a0a');
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = r;
      ctx.beginPath();
      ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    } else if (l.phase === 'ready') {
      // Waiting at the foul line, with a gentle pulse.
      const q = proj(v, 0, -0.3);
      const r = BALL_R * q.s * 1.05;
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 300);
      ctx.beginPath();
      ctx.arc(q.x, q.y, r + 4 + pulse * 4, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(l.color, 0.5);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
      ctx.fillStyle = l.color;
      ctx.fill();
    }
  }

  function drawHeader(l: Lane, v: View): void {
    const t = tally(l.frames);
    const narrow = v.slotW < 200;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `600 ${narrow ? 14 : 17}px ${BODY}`;
    const name = l.name;
    const nw = ctx.measureText(name).width + 34;
    const y = v.top - (narrow ? 74 : 84);
    roundRect(ctx, v.cx - nw / 2, y, nw, 28, 14);
    ctx.fillStyle = l.phase === 'ready' ? withAlpha(l.color, 0.25) : 'rgba(14,16,20,0.9)';
    ctx.fill();
    ctx.strokeStyle = l.phase === 'ready' ? l.color : 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(v.cx - nw / 2 + 14, y + 14, 5, 0, Math.PI * 2);
    ctx.fillStyle = l.color;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(name, v.cx + 6, y + 19);
    ctx.font = `700 ${narrow ? 26 : 34}px ${DISPLAY}`;
    ctx.fillText(String(t.total), v.cx, y + (narrow ? 58 : 66));
    ctx.font = `600 ${narrow ? 10 : 12}px ${MONO}`;
    ctx.fillStyle = '#8A94A3';
    ctx.fillText(l.phase === 'done' ? 'FINISHED' : `FRAME ${l.frame + 1}`, v.cx, y + (narrow ? 72 : 82));
  }

  /** The marks along the bottom: the whole card, or the latest frames if narrow. */
  function drawCard(l: Lane, v: View): void {
    const { marks } = tally(l.frames);
    const fit = Math.max(3, Math.floor(v.slotW / 34));
    const upTo = Math.min(FRAMES, Math.max(l.frame + 1, marks.filter(Boolean).length));
    const from = Math.max(0, upTo - fit);
    const boxes = marks.slice(from, Math.max(upTo, from + Math.min(fit, FRAMES)));
    const bw = Math.min(34, (v.slotW - 12) / Math.max(boxes.length, 1));
    const x0 = v.cx - (bw * boxes.length) / 2;
    const y = v.bottom + 18;
    ctx.font = `600 ${Math.min(13, bw * 0.4)}px ${MONO}`;
    ctx.textAlign = 'center';
    boxes.forEach((m, i) => {
      const f = from + i;
      roundRect(ctx, x0 + i * bw + 1, y, bw - 2, 26, 4);
      ctx.fillStyle = f === l.frame && l.phase !== 'done' ? withAlpha(l.color, 0.22) : 'rgba(255,255,255,0.05)';
      ctx.fill();
      ctx.fillStyle = m.includes('X') ? RED : '#e9ecf0';
      ctx.fillText(m || '', x0 + i * bw + bw / 2, y + 17);
    });
  }

  function drawResult(l: Lane, v: View): void {
    if (!l.text || l.textT > 1.8 || l.phase === 'rolling') return;
    const a = Math.min(1, l.textT / 0.15) * Math.min(1, (1.8 - l.textT) / 0.3);
    const big = l.text === 'STRIKE!' || l.text === 'SPARE!';
    const p = proj(v, 0, HEAD_PIN - 1.2);
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);
    ctx.font = `italic 700 ${Math.min(v.slotW * (big ? 0.2 : 0.13), big ? 54 : 30)}px ${DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(8,9,12,0.85)';
    ctx.strokeText(l.text, p.x, p.y);
    ctx.fillStyle = l.text === 'STRIKE!' ? RED : l.text === 'SPARE!' ? '#F5A623' : '#fff';
    ctx.fillText(l.text, p.x, p.y);
    ctx.restore();
  }

  function draw(): void {
    const { w, h } = surface;
    ctx.fillStyle = '#08090C';
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w / 2, h * 0.2, 0, w / 2, h * 0.2, Math.max(w, h) * 0.8);
    g.addColorStop(0, 'rgba(237, 28, 36, 0.10)');
    g.addColorStop(1, 'rgba(8, 9, 12, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const vs = views();
    lanes.forEach((l, i) => {
      const v = vs[i]!;
      drawLane(l, v);
      drawHeader(l, v);
      drawCard(l, v);
      drawResult(l, v);
    });
    if (over) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, overT / 0.4);
      ctx.font = `700 ${Math.max(24, w * 0.022)}px ${DISPLAY}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.fillText('Final frame done!', w / 2, h * 0.5);
      ctx.restore();
    }
  }

  const loop = createLoop((dt) => { update(dt); draw(); });

  return {
    start: () => { publish(); loop.start(); },
    stop: () => { stopped = true; loop.stop(); surface.dispose(); },
    input,
    addPlayer(p) {
      if (laneOf(p.playerId) || lanes.length >= MAX_LANES || over) return;
      lanes.push(newLane(p));
      publish();
    },
    removePlayer(id) {
      const i = lanes.findIndex((l) => l.id === id);
      if (i < 0) return;
      lanes.splice(i, 1);
      publish();
      if (lanes.length && lanes.every((l) => l.phase === 'done')) endGame();
    },
  };
}

export const bowling: GameDefinition = {
  id: 'bowling',
  title: 'Bowling',
  genre: 'SPORTS',
  blurb: 'Ten frames, everyone on their own lane at once. Swipe up to bowl and curve it to hook.',
  minPlayers: 1,
  maxPlayers: MAX_LANES,
  accent: ['#C99A5F', '#3A2A1C'],
  thumbnail: '/thumbnails/bowling.svg',
  startLabel: 'Start bowling',
  layout: {
    stats: [
      { id: 'frame', label: 'FRAME', mono: false },
      { id: 'score', label: 'SCORE' },
    ],
    main: { kind: 'bowl', id: 'b', modeKey: 'role', pinsKey: 'pins' },
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
