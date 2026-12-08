// Mini Golf Party -- six holes of mini golf, everyone putting at once.
//
// Every phone is a putter (the 'putt' pad): pull back from the ball and let
// go. Direction and power stream in while the player pulls, so the screen
// draws their aim live. Balls pass through each other, so nobody waits for a
// turn. A hole ends when every ball is in, out of shots or out of time; the
// fewest strokes over the round wins.
//
// The courses are drawn in fixed course units (1000 x 560) and scaled to the
// screen. Walls are line segments, the ball is a circle, and the physics runs
// in small substeps so a hard putt can't tunnel through a rail.

import { clamp, createLoop, createSurface, roundRect, withAlpha } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';

const CW = 1000;
const CH = 560;
const BALL_R = 9;
const CUP_R = 13;
/** Shots allowed per hole before the ball is picked up. */
const MAX_SHOTS = 6;
/** The score for a picked-up ball (or a hole missed by a late joiner). */
const PICKUP = 7;
const HOLE_SECONDS = 90;
/** Strokes added to every ball still out when the time runs out. */
const TIME_PENALTY = 2;
const INTRO_SECONDS = 2.4;
const SCORES_SECONDS = 5;
const MIN_POWER = 0.05;
const SPEED_MIN = 80;
const SPEED_MAX = 950;
/** Faster than this and the ball rolls over the cup instead of dropping. */
const CUP_SPEED = 420;
const MAX_SEATS = 8;

const RED = '#ED1C24';
const DISPLAY = '"Chakra Petch", "Segoe UI", system-ui, sans-serif';
const BODY = 'Barlow, "Segoe UI", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

/* -------------------------------- courses --------------------------------- */

interface Pt { x: number; y: number }
interface Rect { x: number; y: number; w: number; h: number }
interface Bumper { x: number; y: number; r: number }

interface Hole {
  name: string;
  par: number;
  tee: Pt;
  cup: Pt;
  /** The course's outline, clockwise. */
  bounds: Pt[];
  walls?: Rect[];
  sand?: Rect[];
  water?: Rect[];
  bumpers?: Bumper[];
  /** A bar spinning about its middle: half-length and radians per second. */
  spinner?: { x: number; y: number; len: number; speed: number };
  /** A block sliding up and down between y0 and y1 (its top edge). Moving
   *  obstacles always leave a ball's width to the walls, so nothing is crushed. */
  slider?: { x: number; w: number; h: number; y0: number; y1: number; period: number };
}

const box = (x0: number, y0: number, x1: number, y1: number): Pt[] =>
  [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

const HOLES: Hole[] = [
  {
    name: 'The Warm-Up',
    par: 2,
    tee: { x: 110, y: 280 },
    cup: { x: 880, y: 280 },
    bounds: box(40, 190, 960, 370),
  },
  {
    name: 'Dogleg',
    par: 3,
    tee: { x: 140, y: 415 },
    cup: { x: 820, y: 140 },
    bounds: [
      { x: 60, y: 330 }, { x: 700, y: 330 }, { x: 700, y: 60 }, { x: 940, y: 60 },
      { x: 940, y: 500 }, { x: 60, y: 500 },
    ],
    bumpers: [{ x: 835, y: 420, r: 22 }],
  },
  {
    name: 'Sand Trap',
    par: 3,
    tee: { x: 120, y: 280 },
    cup: { x: 880, y: 280 },
    bounds: box(40, 90, 960, 470),
    sand: [{ x: 400, y: 190, w: 200, h: 180 }],
    bumpers: [{ x: 790, y: 195, r: 20 }, { x: 790, y: 365, r: 20 }],
  },
  {
    name: 'Windmill',
    par: 3,
    tee: { x: 110, y: 280 },
    cup: { x: 880, y: 280 },
    bounds: box(40, 150, 960, 410),
    walls: [{ x: 480, y: 150, w: 40, h: 40 }, { x: 480, y: 370, w: 40, h: 40 }],
    spinner: { x: 500, y: 280, len: 70, speed: 1.7 },
  },
  {
    name: 'Water Hazard',
    par: 3,
    tee: { x: 120, y: 170 },
    cup: { x: 880, y: 170 },
    bounds: box(40, 80, 960, 480),
    water: [{ x: 330, y: 80, w: 340, h: 290 }],
  },
  {
    name: 'Zig Zag',
    par: 4,
    tee: { x: 150, y: 200 },
    cup: { x: 885, y: 425 },
    bounds: box(40, 60, 960, 500),
    walls: [{ x: 300, y: 60, w: 40, h: 320 }, { x: 620, y: 180, w: 40, h: 320 }],
    slider: { x: 765, w: 30, h: 90, y0: 86, y1: 384, period: 4.2 },
  },
];

const PAR = HOLES.reduce((n, h) => n + h.par, 0);

/* ------------------------------- geometry --------------------------------- */

interface Segment {
  ax: number; ay: number; bx: number; by: number;
  /** Half-thickness: the ball stops this far plus its radius from the line. */
  thick: number;
  /** Velocity of the surface at a point on it (moving obstacles). */
  vel?: (x: number, y: number) => Pt;
}

function edges(points: Pt[], thick: number, vel?: Segment['vel']): Segment[] {
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length]!;
    return { ax: a.x, ay: a.y, bx: b.x, by: b.y, thick, vel };
  });
}

const rectPoints = (r: Rect): Pt[] => box(r.x, r.y, r.x + r.w, r.y + r.h);
const inRect = (p: Pt, r: Rect) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

function inPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** At least a ball and a rail's width from every edge of the outline. */
function clearOfRails(p: Pt, poly: Pt[]): boolean {
  return poly.every((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const u = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy)) >= BALL_R + 6;
  });
}

/** Where the slider's top edge is, and how fast it's moving, at time t. */
function sliderAt(s: NonNullable<Hole['slider']>, t: number): { y: number; vy: number } {
  const k = (2 * Math.PI) / s.period;
  return {
    y: s.y0 + (s.y1 - s.y0) * (0.5 - 0.5 * Math.cos(k * t)),
    vy: (s.y1 - s.y0) * 0.5 * k * Math.sin(k * t),
  };
}

/* --------------------------------- seats ---------------------------------- */

type Phase = 'intro' | 'play' | 'scores' | 'over';

interface Ball {
  x: number; y: number; vx: number; vy: number;
  moving: boolean;
  holed: boolean;
  /** 0..1 as it drops into the cup. */
  sink: number;
}

interface Seat {
  player: GamePlayer;
  ball: Ball;
  /** Shots taken on this hole, penalties included. */
  strokes: number;
  /** Score per hole played. */
  scores: (number | undefined)[];
  /** In the cup, picked up, or out of time. */
  done: boolean;
  /** Where the last shot was played from, for water and out of bounds. */
  from: Pt;
  token: number;
  aim: { x: number; y: number; p: number };
  go: boolean;
  /** A one-off line for the phone ("Splash!"), until the next shot. */
  note: string;
}

interface Pop { x: number; y: number; text: string; color: string; t: number }

function term(strokes: number, par: number): string {
  if (strokes === 1) return 'Hole in one';
  const d = strokes - par;
  return d <= -3 ? 'Albatross' : d === -2 ? 'Eagle' : d === -1 ? 'Birdie' : d === 0 ? 'Par'
    : d === 1 ? 'Bogey' : d === 2 ? 'Double bogey' : `+${d}`;
}

const vsPar = (d: number) => (d === 0 ? 'E' : d > 0 ? `+${d}` : `${d}`);
const vsParWords = (d: number) => (d === 0 ? 'level par' : d > 0 ? `${d} over par` : `${-d} under par`);

/* --------------------------------- game ----------------------------------- */

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  const surface = createSurface(canvas);
  const { ctx } = surface;
  const seats: Seat[] = [];
  const pops: Pop[] = [];
  const bumperHit = new Map<Bumper, number>();

  let index = 0;
  let phase: Phase = 'intro';
  let clock = 0;
  /** Time on this hole, which drives the moving obstacles. */
  let holeTime = 0;

  const hole = () => HOLES[Math.min(index, HOLES.length - 1)]!;
  const seatOf = (id: string) => seats.find((s) => s.player.playerId === id);

  /** Tee spots side by side, across the line to the cup, so every ball
   *  shows -- drawn in towards the tee if a big group would reach a rail. */
  function teeSpot(i: number, n: number): Pt {
    const h = hole();
    const dx = h.cup.x - h.tee.x, dy = h.cup.y - h.tee.y;
    const len = Math.hypot(dx, dy) || 1;
    let off = (i - (n - 1) / 2) * 22;
    for (let k = 0; k < 20; k++) {
      const p = { x: h.tee.x + (-dy / len) * off, y: h.tee.y + (dx / len) * off };
      if (inPolygon(p, h.bounds) && clearOfRails(p, h.bounds)) return p;
      off *= 0.85;
    }
    return { ...h.tee };
  }

  function placeOnTee(s: Seat, i: number, n: number): void {
    const at = teeSpot(i, n);
    s.ball = { x: at.x, y: at.y, vx: 0, vy: 0, moving: false, holed: false, sink: 0 };
    s.from = at;
    s.strokes = 0;
    s.done = false;
    s.aim = { x: 0, y: 0, p: 0 };
    s.note = '';
    s.token++;
  }

  function newSeat(player: GamePlayer): Seat {
    return {
      player,
      ball: { x: 0, y: 0, vx: 0, vy: 0, moving: false, holed: false, sink: 0 },
      strokes: 0,
      scores: [],
      done: false,
      from: { x: 0, y: 0 },
      token: 0,
      aim: { x: 0, y: 0, p: 0 },
      go: false,
      note: '',
    };
  }

  const total = (s: Seat, upTo = index) => {
    let n = 0;
    for (let i = 0; i < upTo; i++) n += s.scores[i] ?? PICKUP;
    return n;
  };
  const parTo = (upTo: number) => HOLES.slice(0, upTo).reduce((n, h) => n + h.par, 0);
  /** Holes whose scores are in: the current one counts once it's been scored. */
  const holesDone = () => (phase === 'scores' || phase === 'over' ? index + 1 : index);

  function addPlayer(player: GamePlayer): void {
    if (seatOf(player.playerId) || seats.length >= MAX_SEATS) return;
    const s = newSeat(player);
    seats.push(s);
    placeOnTee(s, seats.length - 1, seats.length);
    publish();
  }

  function removePlayer(id: string): void {
    const i = seats.findIndex((s) => s.player.playerId === id);
    if (i < 0) return;
    seats.splice(i, 1);
    publish();
  }

  roster.forEach((p) => { if (seats.length < MAX_SEATS) seats.push(newSeat(p)); });
  seats.forEach((s, i) => placeOnTee(s, i, seats.length));

  /* ------------------------------ phones -------------------------------- */

  const canPutt = (s: Seat) => phase === 'play' && !s.done && !s.ball.moving && !s.ball.holed;

  function publish(): void {
    const h = hole();
    const n = index + 1;
    const inCount = seats.filter((s) => s.done).length;
    api.hud([
      { label: 'HOLE', value: `${Math.min(n, HOLES.length)} / ${HOLES.length}` },
      { label: 'PAR', value: String(h.par) },
      { label: 'FINISHED', value: `${inCount} / ${seats.length}` },
    ]);
    for (const s of seats) {
      let msg: string;
      if (phase === 'intro') msg = `Hole ${n}: ${h.name}, par ${h.par}. Get ready…`;
      else if (phase === 'play') {
        if (s.ball.holed) msg = `In the hole in ${s.strokes}! ${term(s.strokes, h.par)}.${inCount < seats.length ? ' Waiting for the others.' : ''}`;
        else if (s.done) msg = `You score ${s.scores[index] ?? PICKUP} on this hole. Waiting for the others.`;
        else if (s.ball.moving) msg = 'Rolling…';
        else if (s.strokes === 0) msg = `Hole ${n}, par ${h.par}. Pull back from the ball and let go.`;
        else msg = `${s.note ? `${s.note} ` : ''}Shot ${s.strokes + 1} of ${MAX_SHOTS}. Pull back and let go.`;
      } else if (phase === 'scores') {
        const sc = s.scores[index] ?? PICKUP;
        const d = total(s, index + 1) - parTo(index + 1);
        msg = `${sc} on hole ${n} (${term(sc, h.par)}). You're ${vsParWords(d)} after ${n} hole${n === 1 ? '' : 's'}.`;
      } else {
        msg = 'That’s the round. Results are on the screen.';
      }
      api.push(s.player.playerId, {
        role: canPutt(s) ? `putt:${s.token}` : `wait:${s.token}`,
        hole: `${Math.min(n, HOLES.length)} of ${HOLES.length}`,
        strokes: String(s.strokes),
        msg,
      });
    }
  }

  /* ------------------------------- flow --------------------------------- */

  function startHole(): void {
    phase = 'intro';
    clock = 0;
    holeTime = 0;
    pops.length = 0;
    seats.forEach((s, i) => placeOnTee(s, i, seats.length));
    publish();
  }

  function score(s: Seat, value: number): void {
    s.done = true;
    s.scores[index] = Math.min(PICKUP, value);
  }

  function endHole(): void {
    phase = 'scores';
    clock = 0;
    for (const s of seats) {
      if (s.done) continue;
      score(s, s.strokes + TIME_PENALTY);
      pops.push({ x: s.ball.x, y: s.ball.y - 20, text: 'Time’s up', color: '#a3abb7', t: 0 });
    }
    publish();
  }

  function finish(): void {
    if (phase === 'over') return;
    phase = 'over';
    publish();
    const results: GameResult[] = [...seats]
      .sort((a, b) => total(a, HOLES.length) - total(b, HOLES.length) || a.player.name.localeCompare(b.player.name))
      .map((s) => {
        const t = total(s, HOLES.length);
        const aces = s.scores.filter((v) => v === 1).length;
        return {
          playerId: s.player.playerId,
          name: s.player.name,
          color: s.player.color,
          score: t,
          detail: `${vsParWords(t - PAR).replace(/^./, (c) => c.toUpperCase())}${aces ? ` · ${aces} hole${aces === 1 ? '' : 's'} in one` : ''}`,
        };
      });
    api.finish(results);
  }

  /* ------------------------------ physics ------------------------------- */

  function segments(): Segment[] {
    const h = hole();
    // Moving parts first: the fixed walls are resolved last, so a ball caught
    // between the two ends up against the moving part, never through a wall.
    const out: Segment[] = [];
    if (h.spinner) {
      const sp = h.spinner;
      const a = holeTime * sp.speed;
      const c = Math.cos(a) * sp.len, s = Math.sin(a) * sp.len;
      out.push({
        ax: sp.x - c, ay: sp.y - s, bx: sp.x + c, by: sp.y + s, thick: 5,
        vel: (x, y) => ({ x: -(y - sp.y) * sp.speed, y: (x - sp.x) * sp.speed }),
      });
    }
    if (h.slider) {
      const sl = h.slider;
      const { y, vy } = sliderAt(sl, holeTime);
      out.push(...edges(rectPoints({ x: sl.x, y, w: sl.w, h: sl.h }), 0, () => ({ x: 0, y: vy })));
    }
    out.push(...edges(h.bounds, 4));
    for (const w of h.walls ?? []) out.push(...edges(rectPoints(w), 0));
    return out;
  }

  /** Push the ball out of a segment and bounce it. True if they touched. */
  function hitSegment(b: Ball, sg: Segment, bounce: number): boolean {
    const dx = sg.bx - sg.ax, dy = sg.by - sg.ay;
    const l2 = dx * dx + dy * dy || 1;
    const u = clamp(((b.x - sg.ax) * dx + (b.y - sg.ay) * dy) / l2, 0, 1);
    const px = sg.ax + u * dx, py = sg.ay + u * dy;
    let nx = b.x - px, ny = b.y - py;
    const d = Math.hypot(nx, ny);
    const min = BALL_R + sg.thick;
    if (d >= min || d === 0) return false;
    nx /= d; ny /= d;
    b.x = px + nx * min;
    b.y = py + ny * min;
    const vp = sg.vel ? sg.vel(px, py) : { x: 0, y: 0 };
    const vn = (b.vx - vp.x) * nx + (b.vy - vp.y) * ny;
    if (vn < 0) {
      b.vx -= (1 + bounce) * vn * nx;
      b.vy -= (1 + bounce) * vn * ny;
    }
    return true;
  }

  function hitBumper(b: Ball, bp: Bumper): void {
    const dx = b.x - bp.x, dy = b.y - bp.y;
    const d = Math.hypot(dx, dy);
    const min = BALL_R + bp.r;
    if (d >= min || d === 0) return;
    const nx = dx / d, ny = dy / d;
    b.x = bp.x + nx * min;
    b.y = bp.y + ny * min;
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      b.vx -= 2.15 * vn * nx;
      b.vy -= 2.15 * vn * ny;
    }
    // A bumper always sends the ball off with some life in it.
    const sp = Math.hypot(b.vx, b.vy);
    if (sp < 260) { b.vx = (b.vx / (sp || 1)) * 260 || nx * 260; b.vy = (b.vy / (sp || 1)) * 260 || ny * 260; }
    b.moving = true;
    bumperHit.set(bp, 0.25);
  }

  /** Back to where the shot was played from, with a penalty stroke. */
  function penalty(s: Seat, why: string): void {
    pops.push({ x: s.ball.x, y: s.ball.y, text: why, color: '#7cc4ff', t: 0 });
    s.ball.x = s.from.x;
    s.ball.y = s.from.y;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.moving = false;
    s.strokes += 1;
    s.note = `${why} One penalty stroke.`;
    api.rumble(s.player.playerId, [40, 60, 40]);
    settle(s);
  }

  /** The ball has come to rest: out of shots means picked up. */
  function settle(s: Seat): void {
    if (!s.ball.holed && s.strokes >= MAX_SHOTS) {
      score(s, PICKUP);
      pops.push({ x: s.ball.x, y: s.ball.y - 18, text: 'Picked up', color: '#a3abb7', t: 0 });
    }
    s.token++;
    publish();
  }

  function stepBall(s: Seat, dt: number, segs: Segment[], moving: Segment[]): void {
    const b = s.ball;
    const h = hole();

    if (b.holed) { b.sink = Math.min(1, b.sink + dt / 0.35); return; }

    // Resting balls can still be shoved by a spinner or slider.
    if (!b.moving) {
      if (s.done) return;
      let shoved = false;
      for (const sg of moving) shoved = hitSegment(b, sg, 0.4) || shoved;
      if (shoved && Math.hypot(b.vx, b.vy) > 10) { b.moving = true; s.token++; publish(); }
      else { b.vx = 0; b.vy = 0; return; }
    }

    const speed = Math.hypot(b.vx, b.vy);
    const steps = Math.max(1, Math.ceil((speed * dt) / 4));
    const step = dt / steps;
    for (let k = 0; k < steps; k++) {
      b.x += b.vx * step;
      b.y += b.vy * step;
      for (const sg of segs) hitSegment(b, sg, 0.72);
      for (const bp of h.bumpers ?? []) hitBumper(b, bp);

      if ((h.water ?? []).some((w) => inRect(b, w))) return penalty(s, 'Splash!');
      if (!inPolygon(b, h.bounds)) return penalty(s, 'Out of bounds!');

      const cd = Math.hypot(b.x - h.cup.x, b.y - h.cup.y);
      const sp = Math.hypot(b.vx, b.vy);
      if (cd < CUP_R && sp < CUP_SPEED) {
        b.holed = true;
        b.moving = false;
        b.x = h.cup.x;
        b.y = h.cup.y;
        b.vx = 0;
        b.vy = 0;
        score(s, s.strokes);
        pops.push({ x: h.cup.x, y: h.cup.y - 24, text: `${term(s.strokes, h.par)}!`, color: s.player.color, t: 0 });
        api.rumble(s.player.playerId, [30, 40, 30, 40, 80]);
        s.token++;
        publish();
        return;
      }
      // Close and slow: the cup's lip draws it in.
      if (cd < CUP_R * 2 && sp < 240) {
        const pull = 700 * (1 - cd / (CUP_R * 2)) * step;
        b.vx += ((h.cup.x - b.x) / (cd || 1)) * pull;
        b.vy += ((h.cup.y - b.y) / (cd || 1)) * pull;
      }
    }

    // Rolling resistance: a little drag on grass, a lot in sand.
    const sand = (h.sand ?? []).some((r) => inRect(b, r));
    const drag = sand ? 420 : 55;
    const k = sand ? 2.2 : 0.55;
    const sp = Math.hypot(b.vx, b.vy);
    const next = sp - (drag + k * sp) * dt;
    if (next < 6) {
      b.vx = 0;
      b.vy = 0;
      b.moving = false;
      settle(s);
    } else {
      b.vx *= next / sp;
      b.vy *= next / sp;
    }
  }

  function update(dt: number): void {
    for (const p of pops) p.t += dt;
    while (pops.length && pops[0]!.t > 1.6) pops.shift();
    for (const [bp, t] of bumperHit) { if (t - dt <= 0) bumperHit.delete(bp); else bumperHit.set(bp, t - dt); }
    if (phase === 'over') return;
    clock += dt;

    if (phase === 'intro') {
      if (clock >= INTRO_SECONDS) { phase = 'play'; clock = 0; publish(); }
      return;
    }
    if (phase === 'scores') {
      if (clock >= SCORES_SECONDS) {
        if (index >= HOLES.length - 1) finish();
        else { index++; startHole(); }
      }
      return;
    }

    holeTime += dt;
    const segs = segments();
    const moving = segs.filter((sg) => sg.vel);
    for (const s of seats) stepBall(s, dt, segs, moving);

    const everyone = seats.length > 0 && seats.every((s) => s.done && !s.ball.moving && (!s.ball.holed || s.ball.sink >= 1));
    if (everyone || clock >= HOLE_SECONDS) endHole();
  }

  /* ------------------------------ drawing ------------------------------- */

  /** Course units to screen: fit between the header and the player strip. */
  function view() {
    const { w, h } = surface;
    const top = Math.max(64, h * 0.1);
    const bottom = Math.max(56, h * 0.085);
    const side = Math.max(20, w * 0.025);
    const s = Math.min((w - side * 2) / CW, (h - top - bottom) / CH);
    return { s, ox: (w - CW * s) / 2, oy: top + (h - top - bottom - CH * s) / 2, top, bottom };
  }

  function path(points: Pt[]): void {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  }

  function drawCourse(t: number): void {
    const h = hole();

    // Shadow under the course, then the green with mown stripes.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    path(h.bounds);
    ctx.fillStyle = '#1f7a3a';
    ctx.fill();
    ctx.restore();
    ctx.save();
    path(h.bounds);
    ctx.clip();
    for (let x = 0; x < CW; x += 50) {
      ctx.fillStyle = (x / 50) % 2 ? '#1f7a3a' : '#228442';
      ctx.fillRect(x, 0, 50, CH);
    }

    // Sand, speckled.
    for (const r of h.sand ?? []) {
      roundRect(ctx, r.x, r.y, r.w, r.h, 36);
      ctx.fillStyle = '#d9c584';
      ctx.fill();
      ctx.fillStyle = 'rgba(120,96,40,0.25)';
      for (let i = 0; i < 70; i++) {
        const px = r.x + 14 + ((i * 53) % (r.w - 28));
        const py = r.y + 14 + ((i * 97) % (r.h - 28));
        ctx.fillRect(px, py, 2, 2);
      }
    }

    // Water, with slow ripples.
    for (const r of h.water ?? []) {
      ctx.fillStyle = '#1b5fa8';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 9; i++) {
        const y = r.y + 20 + i * ((r.h - 30) / 8);
        const shift = ((t * 18 + i * 37) % 60) - 30;
        ctx.beginPath();
        for (let x = r.x + 20 + shift; x < r.x + r.w - 30; x += 70) {
          ctx.moveTo(x, y);
          ctx.quadraticCurveTo(x + 10, y - 5, x + 20, y);
        }
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 3;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }

    // Tee mat, square to the line to the cup, long enough for every ball.
    const span = Math.max(70, seats.length * 22 + 26);
    ctx.save();
    ctx.translate(h.tee.x, h.tee.y);
    ctx.rotate(Math.atan2(h.cup.y - h.tee.y, h.cup.x - h.tee.x));
    roundRect(ctx, -24, -span / 2, 48, span, 10);
    ctx.fillStyle = 'rgba(10,40,20,0.35)';
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // Rails round the outside.
    path(h.bounds);
    ctx.strokeStyle = '#e4e7eb';
    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Walls.
    for (const r of h.walls ?? []) {
      ctx.fillStyle = '#c9ced5';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = '#e4e7eb';
      ctx.fillRect(r.x + 4, r.y + 4, r.w - 8, r.h - 8);
    }

    // Bumpers.
    for (const bp of h.bumpers ?? []) {
      const lit = (bumperHit.get(bp) ?? 0) > 0;
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, bp.r + (lit ? 3 : 0), 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#ff5a60' : RED;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, bp.r * 0.55, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // The cup.
    ctx.beginPath();
    ctx.arc(h.cup.x, h.cup.y, CUP_R + 3, 0, Math.PI * 2);
    ctx.fillStyle = '#f4f6f8';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(h.cup.x, h.cup.y, CUP_R, 0, Math.PI * 2);
    ctx.fillStyle = '#07090b';
    ctx.fill();
  }

  /** The flag goes on top of the balls, and fades when one is close. */
  function drawFlag(): void {
    const h = hole();
    const near = seats.some((s) => !s.ball.holed && Math.hypot(s.ball.x - h.cup.x, s.ball.y - h.cup.y) < 70);
    ctx.save();
    ctx.globalAlpha = near ? 0.3 : 1;
    ctx.strokeStyle = '#f4f6f8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(h.cup.x, h.cup.y);
    ctx.lineTo(h.cup.x, h.cup.y - 54);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(h.cup.x, h.cup.y - 54);
    ctx.lineTo(h.cup.x + 34, h.cup.y - 44);
    ctx.lineTo(h.cup.x, h.cup.y - 34);
    ctx.closePath();
    ctx.fillStyle = RED;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `700 12px ${DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(index + 1), h.cup.x + 12, h.cup.y - 40);
    ctx.restore();
  }

  function drawMovers(): void {
    const h = hole();
    if (h.spinner) {
      const sp = h.spinner;
      const a = holeTime * sp.speed;
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.rotate(a);
      ctx.fillStyle = '#e4e7eb';
      roundRect(ctx, -sp.len - 2, -7, sp.len * 2 + 4, 14, 7);
      ctx.fill();
      ctx.fillStyle = '#2b323e';
      roundRect(ctx, -sp.len + 2, -4, sp.len * 2 - 4, 8, 4);
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = RED;
      ctx.fill();
    }
    if (h.slider) {
      const sl = h.slider;
      const { y } = sliderAt(sl, holeTime);
      roundRect(ctx, sl.x, y, sl.w, sl.h, 6);
      ctx.fillStyle = RED;
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (let i = 1; i < 4; i++) ctx.fillRect(sl.x + 6, y + (sl.h / 4) * i - 1.5, sl.w - 12, 3);
    }
  }

  function drawBalls(): void {
    // Aim lines first, so balls sit on top of them.
    for (const s of seats) {
      if (!canPutt(s) || s.aim.p < MIN_POWER) continue;
      const len = Math.hypot(s.aim.x, s.aim.y) || 1;
      const dx = s.aim.x / len, dy = s.aim.y / len;
      const reach = 30 + s.aim.p * 230;
      ctx.save();
      ctx.strokeStyle = s.player.color;
      ctx.lineWidth = 3;
      ctx.setLineDash([2, 9]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(s.ball.x + dx * 14, s.ball.y + dy * 14);
      ctx.lineTo(s.ball.x + dx * reach, s.ball.y + dy * reach);
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(s.ball.x, s.ball.y, BALL_R + 7 + s.aim.p * 6, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(s.player.color, 0.5);
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    for (const s of seats) {
      const b = s.ball;
      if (b.holed && b.sink >= 1) continue;
      const r = BALL_R * (1 - b.sink * 0.8);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 3;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#f7f8fa';
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(1, r - 1.6), 0, Math.PI * 2);
      ctx.strokeStyle = s.player.color;
      ctx.lineWidth = 3.2;
      ctx.stroke();

      // Names over balls that are waiting to be hit.
      if (canPutt(s)) {
        ctx.font = `600 13px ${BODY}`;
        const tw = ctx.measureText(s.player.name).width + 14;
        roundRect(ctx, b.x - tw / 2, b.y - 36, tw, 20, 10);
        ctx.fillStyle = 'rgba(8,9,12,0.72)';
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.fillText(s.player.name, b.x, b.y - 22);
      }
    }
  }

  function drawPops(): void {
    for (const p of pops) {
      const a = Math.max(0, 1 - p.t / 1.6);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `700 22px ${DISPLAY}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(8,9,12,0.8)';
      ctx.strokeText(p.text, p.x, p.y - p.t * 30);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y - p.t * 30);
      ctx.restore();
    }
  }

  function drawHeader(w: number, top: number): void {
    const h = hole();
    const pad = Math.max(20, w * 0.025);
    ctx.textAlign = 'left';
    ctx.font = `600 ${Math.max(12, w * 0.0095)}px ${MONO}`;
    ctx.fillStyle = '#8A94A3';
    ctx.fillText(`HOLE ${Math.min(index + 1, HOLES.length)} OF ${HOLES.length} · PAR ${h.par}`, pad, top * 0.38);
    ctx.font = `700 ${Math.max(20, w * 0.02)}px ${DISPLAY}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(h.name, pad, top * 0.78);

    if (phase === 'play') {
      const left = Math.max(0, Math.ceil(HOLE_SECONDS - clock));
      ctx.textAlign = 'right';
      ctx.font = `700 ${Math.max(20, w * 0.022)}px ${DISPLAY}`;
      ctx.fillStyle = left <= 15 ? RED : '#F4F6F8';
      ctx.fillText(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, w - pad, top * 0.72);
    }
  }

  /** Everyone along the bottom: shots on this hole, and the round so far. */
  function drawStrip(w: number, h: number, bottom: number): void {
    if (!seats.length) return;
    const chipH = Math.min(40, bottom * 0.68);
    const y = h - bottom + (bottom - chipH) / 2;
    ctx.font = `600 ${Math.max(13, chipH * 0.36)}px ${BODY}`;
    const labels = seats.map((s) => {
      const d = total(s, holesDone()) - parTo(holesDone());
      const now = s.ball.holed ? `in ${s.strokes}` : s.done ? `scored ${s.scores[index] ?? PICKUP}`
        : `${s.strokes} shot${s.strokes === 1 ? '' : 's'}`;
      return `${s.player.name}  ·  ${now}  ·  ${vsPar(d)}`;
    });
    const widths = labels.map((l) => ctx.measureText(l).width + chipH * 1.3);
    const gap = 10;
    const all = widths.reduce((a, b) => a + b, 0) + gap * (seats.length - 1);
    let x = Math.max(12, (w - all) / 2);
    seats.forEach((s, i) => {
      const cw = widths[i]!;
      roundRect(ctx, x, y, cw, chipH, chipH / 2);
      ctx.fillStyle = s.done ? withAlpha(s.player.color, 0.2) : 'rgba(255,255,255,0.05)';
      ctx.fill();
      ctx.strokeStyle = s.done ? s.player.color : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + chipH * 0.48, y + chipH / 2, chipH * 0.15, 0, Math.PI * 2);
      ctx.fillStyle = s.player.color;
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#e9ecf0';
      ctx.fillText(labels[i]!, x + chipH * 0.8, y + chipH * 0.64);
      x += cw + gap;
    });
  }

  function card(w: number, h: number, cw: number, ch: number): { x: number; y: number } {
    const x = (w - cw) / 2, y = (h - ch) / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 40;
    roundRect(ctx, x, y, cw, ch, 14);
    ctx.fillStyle = 'rgba(14,16,20,0.94)';
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = RED;
    ctx.fillRect(x + 14, y, cw - 28, 3);
    return { x, y };
  }

  function drawIntro(w: number, h: number): void {
    const hl = hole();
    const a = Math.min(1, clock / 0.25, (INTRO_SECONDS - clock) / 0.3);
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);
    const cw = Math.min(520, w * 0.5), ch = Math.min(220, h * 0.36);
    const { x, y } = card(w, h, cw, ch);
    ctx.textAlign = 'center';
    ctx.font = `600 ${Math.max(13, ch * 0.075)}px ${MONO}`;
    ctx.fillStyle = '#8A94A3';
    ctx.fillText(`HOLE ${index + 1} OF ${HOLES.length}`, x + cw / 2, y + ch * 0.27);
    ctx.font = `700 ${Math.max(28, ch * 0.24)}px ${DISPLAY}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(hl.name, x + cw / 2, y + ch * 0.57);
    ctx.font = `500 ${Math.max(16, ch * 0.1)}px ${BODY}`;
    ctx.fillStyle = '#a3abb7';
    ctx.fillText(`Par ${hl.par}  ·  ${MAX_SHOTS} shots max  ·  everyone putts at once`, x + cw / 2, y + ch * 0.8);
    ctx.restore();
  }

  function drawScores(w: number, h: number): void {
    const hl = hole();
    const done = index + 1;
    const rows = [...seats].sort((a, b) => total(a, done) - total(b, done) || a.player.name.localeCompare(b.player.name));
    const rowH = Math.min(46, (h * 0.6) / Math.max(rows.length, 1));
    const cw = Math.min(640, w * 0.62), ch = 110 + rowH * rows.length;
    const { x, y } = card(w, h, cw, ch);
    ctx.textAlign = 'left';
    ctx.font = `600 13px ${MONO}`;
    ctx.fillStyle = '#8A94A3';
    ctx.fillText(`AFTER ${done} HOLE${done === 1 ? '' : 'S'} · PAR ${parTo(done)}`, x + 28, y + 40);
    ctx.font = `700 26px ${DISPLAY}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(index >= HOLES.length - 1 ? 'Final card' : `${hl.name} is done`, x + 28, y + 76);
    rows.forEach((s, i) => {
      const ry = y + 100 + i * rowH;
      const sc = s.scores[index] ?? PICKUP;
      const t = total(s, done);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(x + 28, ry, cw - 56, 1);
      ctx.font = `600 ${Math.min(18, rowH * 0.42)}px ${BODY}`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6f7784';
      ctx.fillText(String(i + 1), x + 28, ry + rowH * 0.64);
      ctx.beginPath();
      ctx.arc(x + 60, ry + rowH * 0.52, 6, 0, Math.PI * 2);
      ctx.fillStyle = s.player.color;
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(s.player.name, x + 76, ry + rowH * 0.64);
      ctx.fillStyle = sc < hl.par ? '#7ee2a8' : sc > hl.par ? '#a3abb7' : '#e9ecf0';
      ctx.fillText(`${sc} · ${term(sc, hl.par)}`, x + cw * 0.46, ry + rowH * 0.64);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.min(20, rowH * 0.46)}px ${DISPLAY}`;
      ctx.fillText(`${t}  (${vsPar(t - parTo(done))})`, x + cw - 28, ry + rowH * 0.64);
    });
  }

  function draw(t: number): void {
    const { w, h } = surface;
    ctx.fillStyle = '#08090C';
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, Math.max(w, h) * 0.7);
    g.addColorStop(0, 'rgba(46, 160, 90, 0.10)');
    g.addColorStop(1, 'rgba(8, 9, 12, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    const v = view();
    drawHeader(w, v.top);
    ctx.save();
    ctx.translate(v.ox, v.oy);
    ctx.scale(v.s, v.s);
    drawCourse(t);
    drawMovers();
    drawBalls();
    drawFlag();
    drawPops();
    ctx.restore();
    drawStrip(w, h, v.bottom);

    if (phase === 'intro') drawIntro(w, h);
    else if (phase === 'scores' || phase === 'over') drawScores(w, h);
  }

  const loop = createLoop((dt, elapsed) => { update(dt); draw(elapsed); });

  return {
    start: () => { startHole(); loop.start(); },
    stop: () => { loop.stop(); surface.dispose(); },
    input(playerId, state) {
      const s = seatOf(playerId);
      if (!s) return;
      const x = typeof state.pX === 'number' ? state.pX : 0;
      const y = typeof state.pY === 'number' ? state.pY : 0;
      const p = typeof state.pP === 'number' ? state.pP : 0;
      s.aim = { x, y, p };
      const go = state.pGo === true;
      if (go && !s.go && canPutt(s) && p >= MIN_POWER && (x || y)) {
        const len = Math.hypot(x, y);
        const speed = SPEED_MIN + (SPEED_MAX - SPEED_MIN) * clamp(p, 0, 1);
        s.from = { x: s.ball.x, y: s.ball.y };
        s.ball.vx = (x / len) * speed;
        s.ball.vy = (y / len) * speed;
        s.ball.moving = true;
        s.strokes += 1;
        s.note = '';
        s.aim = { x: 0, y: 0, p: 0 };
        s.token++;
        publish();
      }
      s.go = go;
    },
    addPlayer,
    removePlayer,
  };
}

export const miniGolf: GameDefinition = {
  id: 'mini-golf',
  title: 'Mini Golf Party',
  genre: 'SPORTS',
  blurb: 'Six holes of mini golf, everyone putting at once. Pull back on your phone and let go; the fewest strokes wins.',
  minPlayers: 1,
  maxPlayers: 8,
  accent: ['#2EA05A', '#0E3B22'],
  thumbnail: '/thumbnails/mini-golf.svg',
  startLabel: 'Tee off',
  layout: {
    stats: [
      { id: 'hole', label: 'HOLE', mono: false },
      { id: 'strokes', label: 'STROKES' },
    ],
    main: { kind: 'putt', id: 'p', modeKey: 'role' },
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
