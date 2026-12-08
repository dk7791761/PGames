// Swipe surface for flick games. Drawn on a canvas: a mini goal, and either a
// ball to flick (shoot) or a keeper to dive with (keep).
//
// Shoot: swipe from the ball towards the goal. Where the swipe ends (or where
// its line crosses the goal) is the aim; how fast the finger was moving at
// release is the power; how much the path bows sideways is the curl.
// Keep: swipe from anywhere in the direction to dive; a tap stays upright.
//
// One gesture per turn. `mode` is `shoot:<token>` / `keep:<token>` / `wait:…`;
// a new token re-arms the pad. On release it emits `${id}X`, `${id}Y`,
// `${id}P`, `${id}C` and then presses `${id}Go`, so the flushed input frame
// carries all four axes with the press.

import { useCallback, useEffect, useRef, useState } from 'react';
import { buzz } from './haptics';

interface SwipePadProps {
  id: string;
  mode: string;
  accent: string;
  haptics: boolean;
  onAxis?: (id: string, value: number) => void;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
}

interface Pt { x: number; y: number; t: number }

type Kind = 'shoot' | 'keep' | 'wait';

interface Geometry {
  w: number;
  h: number;
  cx: number;
  goalW: number;
  goalH: number;
  goalTop: number;
  goalBottom: number;
  ballY: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function SwipePad({ id, mode, accent, haptics, onAxis, onButton, preview }: SwipePadProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const points = useRef<Pt[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [note, setNote] = useState('');
  const [used, setUsed] = useState(false);

  const [kindRaw, token = ''] = mode.split(':');
  const kind: Kind = preview ? 'shoot' : kindRaw === 'shoot' || kindRaw === 'keep' ? kindRaw : 'wait';

  // A new turn (token) re-arms the pad. Switching to `wait` within the same
  // turn keeps the shot's trail and read-out on screen.
  useEffect(() => {
    setUsed(false);
    setNote('');
    points.current = [];
  }, [token]);

  const emitAxis = useRef(onAxis);
  const emitButton = useRef(onButton);
  emitAxis.current = onAxis;
  emitButton.current = onButton;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geometry = useCallback((): Geometry => {
    const { w, h } = size;
    const goalW = w * (kind === 'keep' ? 0.9 : 0.78);
    const goalH = goalW / 3; // 7.32 m x 2.44 m
    const goalTop = h * (kind === 'keep' ? 0.2 : 0.1);
    return { w, h, cx: w / 2, goalW, goalH, goalTop, goalBottom: goalTop + goalH, ballY: h * 0.8 };
  }, [size, kind]);

  /* ------------------------------ drawing -------------------------------- */

  const draw = useCallback(() => {
    const c = canvas.current;
    if (!c || !size.w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Resize the backing store when either side changes, or a taller pad keeps
    // a stretched, stale bottom from the previous size.
    if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) {
      c.width = Math.round(size.w * dpr);
      c.height = Math.round(size.h * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = geometry();
    const { w, h, cx } = g;

    // Pitch.
    ctx.clearRect(0, 0, w, h);
    const bands = 7;
    for (let i = 0; i < bands; i++) {
      ctx.fillStyle = i % 2 ? '#0f2618' : '#12301d';
      ctx.fillRect(0, (h / bands) * i, w, h / bands + 1);
    }
    const vignette = ctx.createRadialGradient(cx, h * 0.45, 10, cx, h * 0.45, h * 0.8);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    // Box lines.
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, g.goalBottom);
    ctx.lineTo(w, g.goalBottom);
    const boxW = g.goalW * 1.45;
    ctx.rect(cx - boxW / 2, g.goalBottom, boxW, h * 0.2);
    ctx.stroke();

    drawGoal(ctx, g);

    if (kind === 'shoot') drawShoot(ctx, g, points.current, accent, used);
    else if (kind === 'keep') drawKeep(ctx, g, points.current, accent, used);
    else {
      if (used) drawTrail(ctx, points.current, accent);
      ctx.fillStyle = 'rgba(8,9,12,0.55)';
      ctx.fillRect(0, 0, w, h);
    }

    // Caption.
    ctx.textAlign = 'center';
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(244,246,248,0.7)';
    const caption = note || (kind === 'shoot' ? (used ? 'SHOT TAKEN' : 'FLICK THE BALL AT THE GOAL · FASTER = HARDER')
      : kind === 'keep' ? (used ? 'DIVE LOCKED IN' : 'SWIPE TO DIVE  ·  TAP TO STAY')
      : used ? 'LOCKED IN' : 'WAIT FOR YOUR TURN');
    ctx.fillText(caption, cx, h - 14, w - 16); // squeezed, never cut, on a narrow pad
  }, [size, geometry, kind, accent, used, note]);

  useEffect(() => { draw(); }, [draw]);

  /* ------------------------------ gestures ------------------------------- */

  useEffect(() => {
    const el = canvas.current;
    if (!el || preview) return;
    let active: number | null = null;

    const local = (e: PointerEvent): Pt => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() };
    };

    const down = (e: PointerEvent) => {
      if (kind === 'wait' || used || active !== null) return;
      active = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
      points.current = [local(e)];
      setNote('');
      e.preventDefault();
      draw();
    };
    const move = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      points.current.push(local(e));
      if (points.current.length > 200) points.current.splice(1, 1);
      e.preventDefault();
      draw();
    };
    const up = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      points.current.push(local(e));
      release();
    };
    const cancel = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      points.current = [];
      draw();
    };

    const send = (x: number, y: number, p: number, c: number) => {
      const a = emitAxis.current;
      a?.(`${id}X`, x);
      a?.(`${id}Y`, y);
      a?.(`${id}P`, p);
      a?.(`${id}C`, c);
      emitButton.current?.(`${id}Go`, true);
      setTimeout(() => emitButton.current?.(`${id}Go`, false), 120);
      if (haptics) buzz([18, 30, 40]);
      setUsed(true);
    };

    const release = () => {
      const g = geometry();
      const pts = points.current;
      const s = pts[0]!, e = pts[pts.length - 1]!;
      const dx = e.x - s.x, dy = e.y - s.y;
      const len = Math.hypot(dx, dy);

      if (kind === 'keep') {
        if (len < 16) { send(0, 0.3, 0, 0); setNote('STAYING BIG IN THE MIDDLE'); return; }
        const x = clamp(dx / (g.goalW * 0.35), -1, 1);
        const y = clamp(-dy / (g.goalH * 1.1), 0, 1);
        send(x, y, 0, 0);
        setNote(`DIVE ${x < -0.25 ? 'LEFT' : x > 0.25 ? 'RIGHT' : 'CENTRE'}${y > 0.55 ? ' · HIGH' : ''}`);
        return;
      }

      // Shoot: must travel up towards the goal.
      if (-dy < 40) { points.current = []; setNote('SWIPE UP TOWARDS THE GOAL'); draw(); return; }
      const shot = readShot(pts, g);
      send(shot.x, shot.y, shot.p, shot.c);
      const curl = shot.c > 0.2 ? ' · CURL R' : shot.c < -0.2 ? ' · CURL L' : '';
      setNote(`POWER ${Math.round(shot.p * 100)}%${curl}`);
    };

    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
    };
  }, [id, kind, used, preview, haptics, geometry, draw]);

  return (
    <div className={`swipe-pad is-${kind}`} ref={wrap} style={{ '--seat': accent } as React.CSSProperties}>
      <canvas ref={canvas} className="swipe-canvas" style={{ touchAction: 'none' }} />
    </div>
  );
}

/* ------------------------------------------------------------------------ */

/** Aim, power and curl from a shooting swipe. */
function readShot(pts: Pt[], g: Geometry): { x: number; y: number; p: number; c: number } {
  const s = pts[0]!, e = pts[pts.length - 1]!;
  const dx = e.x - s.x, dy = e.y - s.y;
  const len = Math.hypot(dx, dy) || 1;

  // Aim: the end point if it reached the goal, else where the swipe's line
  // would cross the goal line.
  let gx = e.x;
  if (e.y > g.goalBottom) gx = s.x + ((g.goalBottom - s.y) / dy) * dx;
  const x = clamp((gx - g.cx) / (g.goalW / 2), -1.6, 1.6);
  const y = clamp((g.goalBottom - e.y) / g.goalH, 0, 1.5);

  // Power: finger speed over the last ~100 ms, in pad heights per second.
  let i = pts.length - 1;
  while (i > 0 && e.t - pts[i]!.t < 100) i--;
  const ref = pts[i]!;
  const dt = Math.max(16, e.t - ref.t);
  const speed = Math.hypot(e.x - ref.x, e.y - ref.y) / dt / (g.h / 1000);
  const p = clamp((speed - 0.9) / 4.2, 0.05, 1);

  // Curl: how far the path bows off its chord, signed (right of travel = +).
  let dev = 0;
  for (const q of pts) {
    const d = ((q.x - s.x) * dy - (q.y - s.y) * dx) / len;
    if (Math.abs(d) > Math.abs(dev)) dev = d;
  }
  const c = clamp((-dev / len) * 4, -1, 1);
  return { x, y, p, c };
}

function drawGoal(ctx: CanvasRenderingContext2D, g: Geometry): void {
  const left = g.cx - g.goalW / 2;
  // Net.
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = g.goalW / 18;
  for (let x = left; x <= left + g.goalW + 0.5; x += step) { ctx.moveTo(x, g.goalTop); ctx.lineTo(x, g.goalBottom); }
  for (let y = g.goalTop; y <= g.goalBottom + 0.5; y += step) { ctx.moveTo(left, y); ctx.lineTo(left + g.goalW, y); }
  ctx.stroke();
  // Frame.
  ctx.strokeStyle = '#F4F6F8';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(left, g.goalBottom);
  ctx.lineTo(left, g.goalTop);
  ctx.lineTo(left + g.goalW, g.goalTop);
  ctx.lineTo(left + g.goalW, g.goalBottom);
  ctx.stroke();
}

function drawBall(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#F4F6F8';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#101319';
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, r * 0.26, 0, Math.PI * 2);
  ctx.fill();
}

function drawTrail(ctx: CanvasRenderingContext2D, pts: Pt[], accent: string): void {
  if (pts.length < 2) return;
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 14;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (let i = 1; i < pts.length; i++) {
    ctx.lineWidth = 2 + (i / pts.length) * 7;
    ctx.globalAlpha = 0.25 + (i / pts.length) * 0.75;
    ctx.beginPath();
    ctx.moveTo(pts[i - 1]!.x, pts[i - 1]!.y);
    ctx.lineTo(pts[i]!.x, pts[i]!.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawShoot(ctx: CanvasRenderingContext2D, g: Geometry, pts: Pt[], accent: string, used: boolean): void {
  drawTrail(ctx, pts, accent);

  // Live aim marker on the goal while dragging.
  if (pts.length > 2 && !used) {
    const s = pts[0]!, e = pts[pts.length - 1]!;
    if (s.y - e.y > 20) {
      const shot = readShot(pts, g);
      const mx = g.cx + shot.x * (g.goalW / 2);
      const my = g.goalBottom - Math.min(shot.y, 1.25) * g.goalH;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mx, my, 9, 0, Math.PI * 2);
      ctx.moveTo(mx - 14, my); ctx.lineTo(mx - 5, my);
      ctx.moveTo(mx + 5, my); ctx.lineTo(mx + 14, my);
      ctx.stroke();
    }
  }

  const r = Math.max(14, g.w * 0.05);
  const bx = used && pts.length ? pts[pts.length - 1]!.x : g.cx;
  const by = used && pts.length ? pts[pts.length - 1]!.y : g.ballY;
  if (!used) {
    // Spot and a soft pulse around the ball.
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.ellipse(g.cx, g.ballY + r + 4, r * 0.9, r * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = used ? 0.45 : 1;
  drawBall(ctx, bx, by, used ? r * 0.7 : r);
  ctx.globalAlpha = 1;
}

function drawKeep(ctx: CanvasRenderingContext2D, g: Geometry, pts: Pt[], accent: string, used: boolean): void {
  // Keeper silhouette on the goal line, leaning towards the drag.
  let lean = 0;
  let lift = 0;
  if (pts.length > 1) {
    const s = pts[0]!, e = pts[pts.length - 1]!;
    lean = clamp((e.x - s.x) / (g.goalW * 0.35), -0.85, 0.85);
    lift = clamp((s.y - e.y) / (g.goalH * 1.1), 0, 1);
  }
  const baseX = g.cx + lean * g.goalW * 0.36;
  const baseY = g.goalBottom - lift * g.goalH * 0.35;
  const bodyH = g.goalH * 0.62;

  ctx.save();
  ctx.translate(baseX, baseY);
  ctx.rotate(lean * 1.1);
  ctx.globalAlpha = used ? 0.6 : 1;
  // Body.
  ctx.fillStyle = accent;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 16;
  roundRect(ctx, -bodyH * 0.2, -bodyH, bodyH * 0.4, bodyH * 0.72, 8);
  ctx.fill();
  ctx.shadowBlur = 0;
  // Head.
  ctx.fillStyle = '#F4F6F8';
  ctx.beginPath();
  ctx.arc(0, -bodyH * 1.12, bodyH * 0.14, 0, Math.PI * 2);
  ctx.fill();
  // Arms up with gloves.
  ctx.strokeStyle = accent;
  ctx.lineWidth = bodyH * 0.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-bodyH * 0.18, -bodyH * 0.9); ctx.lineTo(-bodyH * 0.55, -bodyH * 1.25);
  ctx.moveTo(bodyH * 0.18, -bodyH * 0.9); ctx.lineTo(bodyH * 0.55, -bodyH * 1.25);
  ctx.stroke();
  ctx.fillStyle = '#F5A623';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(sx * bodyH * 0.58, -bodyH * 1.29, bodyH * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  // Legs.
  ctx.strokeStyle = '#2B323E';
  ctx.lineWidth = bodyH * 0.12;
  ctx.beginPath();
  ctx.moveTo(-bodyH * 0.1, -bodyH * 0.3); ctx.lineTo(-bodyH * 0.2, 0);
  ctx.moveTo(bodyH * 0.1, -bodyH * 0.3); ctx.lineTo(bodyH * 0.2, 0);
  ctx.stroke();
  ctx.restore();

  if (pts.length > 1 && !used) {
    const s = pts[0]!, e = pts[pts.length - 1]!;
    ctx.save();
    ctx.strokeStyle = 'rgba(244,246,248,0.8)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
    ctx.stroke();
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
