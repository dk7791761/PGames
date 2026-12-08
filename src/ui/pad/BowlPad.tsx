// Bowling pad. Drawn on a canvas: the end of a lane with your ball, and the
// pins still standing at the far end.
//
// Swipe up the lane to bowl. Where the swipe starts is where you let go of
// the ball (across the lane), the swipe's angle is the aim, its speed at the
// end is the power, and bending it at the end puts hook on the ball. On
// release it sends `${id}X`, `${id}A`, `${id}P`, `${id}C` and presses
// `${id}Go`. `mode` is `bowl:<token>` when the ball is ready; a new token
// re-arms the pad.

import { useCallback, useEffect, useRef, useState } from 'react';
import { buzz } from './haptics';

interface BowlPadProps {
  id: string;
  mode: string;
  pins: string;
  accent: string;
  haptics: boolean;
  onAxis?: (id: string, value: number) => void;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
}

interface Pt { x: number; y: number; t: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Pin positions in the rack, pin 1 first: [across in pin spacings, rows back]. */
const RACK: [number, number][] = [
  [0, 0], [-0.5, 1], [0.5, 1], [-1, 2], [0, 2], [1, 2], [-1.5, 3], [-0.5, 3], [0.5, 3], [1.5, 3],
];

export function BowlPad({ id, mode, pins, accent, haptics, onAxis, onButton, preview }: BowlPadProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const points = useRef<Pt[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [used, setUsed] = useState(false);
  const [note, setNote] = useState('');

  const [kind, token = ''] = mode.split(':');
  const live = preview || kind === 'bowl';
  const standing = (preview ? '1111111111' : pins || '1111111111').padEnd(10, '0');

  useEffect(() => { setUsed(false); setNote(''); points.current = []; }, [token]);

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

  const geo = useCallback(() => {
    const { w, h } = size;
    const laneW = Math.min(w * 0.7, 300);
    const ballR = Math.max(13, laneW * 0.075);
    return { w, h, cx: w / 2, laneW, ballR, ballY: h * 0.82 };
  }, [size]);

  /** Release, aim, power and hook from a swipe. */
  const readThrow = useCallback((pts: Pt[]) => {
    const g = geo();
    const s = pts[0]!, e = pts[pts.length - 1]!;
    const dx = e.x - s.x, dy = e.y - s.y;
    const x = clamp((s.x - g.cx) / (g.laneW / 2 - g.ballR), -1, 1);
    const a = clamp((dx / Math.max(1, -dy)) / 0.45, -1, 1);
    // Power: finger speed over the last ~100 ms, in pad heights per second.
    let i = pts.length - 1;
    while (i > 0 && e.t - pts[i]!.t < 100) i--;
    const ref = pts[i]!;
    const speed = Math.hypot(e.x - ref.x, e.y - ref.y) / Math.max(16, e.t - ref.t) / (g.h / 1000);
    const p = clamp((speed - 0.8) / 3.6, 0.08, 1);
    // Hook: how far the heading turns between the start and the end of the swipe.
    const heading = (from: Pt, to: Pt) => Math.atan2(to.x - from.x, Math.max(1, from.y - to.y));
    const third = Math.max(1, Math.floor(pts.length / 3));
    const c = pts.length < 6 ? 0 : clamp((heading(pts[pts.length - 1 - third]!, e) - heading(s, pts[third]!)) / 0.6, -1, 1);
    return { x, a, p, c };
  }, [geo]);

  /* ------------------------------ drawing -------------------------------- */

  const draw = useCallback(() => {
    const c = canvas.current;
    if (!c || !size.w) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) {
      c.width = Math.round(size.w * dpr);
      c.height = Math.round(size.h * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = geo();
    const { w, h, cx, laneW, ballR } = g;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0d0f13';
    ctx.fillRect(0, 0, w, h);

    // The lane: wood, boards, arrows, gutters.
    const left = cx - laneW / 2;
    ctx.fillStyle = '#23262c';
    ctx.fillRect(left - 16, 0, laneW + 32, h);
    const wood = ctx.createLinearGradient(left, 0, left + laneW, 0);
    wood.addColorStop(0, '#c99a5f');
    wood.addColorStop(0.5, '#ddb27a');
    wood.addColorStop(1, '#c99a5f');
    ctx.fillStyle = wood;
    ctx.fillRect(left, 0, laneW, h);
    ctx.strokeStyle = 'rgba(90,55,20,0.18)';
    ctx.lineWidth = 1;
    for (let k = 1; k < 20; k++) {
      const x = left + (laneW / 20) * k;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(120,40,20,0.55)';
    for (let k = -3; k <= 3; k++) {
      const x = cx + k * (laneW / 8);
      const y = h * 0.5 - Math.abs(k) * 10;
      ctx.beginPath(); ctx.moveTo(x, y - 12); ctx.lineTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.closePath(); ctx.fill();
    }
    // Foul line.
    ctx.fillStyle = 'rgba(200,30,30,0.8)';
    ctx.fillRect(left, g.ballY - ballR - 22, laneW, 3);

    // Pins still standing, at the far end.
    const spacing = laneW * 0.13;
    const top = h * 0.07;
    RACK.forEach(([px, row], i) => {
      const up = standing[i] === '1';
      const x = cx + px * spacing;
      const y = top + (3 - row) * spacing * 0.88;
      ctx.beginPath();
      ctx.arc(x, y, spacing * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = up ? '#f7f8fa' : 'rgba(0,0,0,0.18)';
      ctx.fill();
      if (up) {
        ctx.beginPath();
        ctx.arc(x, y, spacing * 0.2, 0, Math.PI * 2);
        ctx.strokeStyle = '#d32f2f';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    });

    const pts = points.current;
    // The swipe so far.
    if (pts.length > 1) {
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = accent;
      ctx.shadowBlur = 12;
      for (let i = 1; i < pts.length; i++) {
        ctx.lineWidth = 2 + (i / pts.length) * 6;
        ctx.globalAlpha = 0.3 + (i / pts.length) * 0.7;
        ctx.beginPath();
        ctx.moveTo(pts[i - 1]!.x, pts[i - 1]!.y);
        ctx.lineTo(pts[i]!.x, pts[i]!.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // The ball, where the swipe started (or the middle).
    if (!used) {
      const bx = pts.length ? clamp(pts[0]!.x, left + ballR, left + laneW - ballR) : cx;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      const grad = ctx.createRadialGradient(bx - ballR * 0.35, g.ballY - ballR * 0.35, ballR * 0.1, bx, g.ballY, ballR);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.25, accent);
      grad.addColorStop(1, '#111');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(bx, g.ballY, ballR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      for (const [ox, oy] of [[-0.25, -0.3], [0.1, -0.38], [-0.05, -0.05]] as const) {
        ctx.beginPath();
        ctx.arc(bx + ox * ballR, g.ballY + oy * ballR, ballR * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (!live) {
      ctx.fillStyle = 'rgba(8,9,12,0.55)';
      ctx.fillRect(0, 0, w, h);
    }

    ctx.textAlign = 'center';
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(244,246,248,0.85)';
    let caption = note;
    if (!caption) {
      if (used) caption = 'BOWLED!';
      else if (!live) caption = 'WAIT FOR YOUR BALL';
      else if (pts.length > 2) caption = `POWER ${Math.round(readThrow(pts).p * 100)}%`;
      else caption = 'SWIPE UP TO BOWL · CURVE IT TO HOOK';
    }
    ctx.fillText(caption, cx, h - 12, w - 16);
  }, [size, geo, standing, accent, used, live, note, readThrow]);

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
      if (!live || used || active !== null) return;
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
      if (points.current.length > 240) points.current.splice(1, 1);
      e.preventDefault();
      draw();
    };
    const up = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      points.current.push(local(e));
      const pts = points.current;
      if (pts[0]!.y - pts[pts.length - 1]!.y < size.h * 0.15) {
        points.current = [];
        setNote('SWIPE UP THE LANE TO BOWL');
        draw();
        return;
      }
      const t = readThrow(pts);
      const a = emitAxis.current;
      a?.(`${id}X`, t.x);
      a?.(`${id}A`, t.a);
      a?.(`${id}P`, t.p);
      a?.(`${id}C`, t.c);
      emitButton.current?.(`${id}Go`, true);
      setTimeout(() => emitButton.current?.(`${id}Go`, false), 120);
      if (haptics) buzz([20, 40, 60]);
      setUsed(true);
      setNote(`POWER ${Math.round(t.p * 100)}%${t.c > 0.25 ? ' · HOOK RIGHT' : t.c < -0.25 ? ' · HOOK LEFT' : ''}`);
    };
    const cancel = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      points.current = [];
      draw();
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
  }, [id, live, used, preview, haptics, size, readThrow, draw]);

  return (
    <div className={`swipe-pad bowl-pad${live ? ' is-shoot' : ''}`} ref={wrap} style={{ '--seat': accent } as React.CSSProperties}>
      <canvas ref={canvas} className="swipe-canvas" style={{ touchAction: 'none' }} />
    </div>
  );
}
