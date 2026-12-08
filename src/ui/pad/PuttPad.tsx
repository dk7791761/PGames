// Putter pad for mini golf. Drawn on a canvas: a patch of green with your ball
// in the middle.
//
// Press anywhere and pull back, like a slingshot: the ball goes the opposite
// way to the pull, and the pull's length is the power. Any direction works,
// so the hole can be anywhere on the TV. While pulling, the direction
// (`${id}X`, `${id}Y`, screen axes) and power (`${id}P`) stream to the screen
// so it can draw the aim; letting go presses `${id}Go`. A pull too short to
// count cancels, and sends power 0 so the aim line disappears.
//
// `mode` is `putt:<token>` when the ball can be hit, anything else to wait; a
// new token re-arms the pad for the next shot.

import { useCallback, useEffect, useRef, useState } from 'react';
import { buzz } from './haptics';

interface PuttPadProps {
  id: string;
  mode: string;
  accent: string;
  haptics: boolean;
  onAxis?: (id: string, value: number) => void;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
}

/** Below this the pull doesn't count as a putt. */
const MIN_POWER = 0.06;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Pull { sx: number; sy: number; x: number; y: number }

export function PuttPad({ id, mode, accent, haptics, onAxis, onButton, preview }: PuttPadProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [used, setUsed] = useState(false);
  const [note, setNote] = useState('');
  const pull = useRef<Pull | null>(null);

  const [kindRaw, token = ''] = mode.split(':');
  const live = !preview && kindRaw === 'putt';

  useEffect(() => {
    setUsed(false);
    setNote('');
    pull.current = null;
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

  /** The shot a pull makes: unit direction (opposite the pull) and power. */
  const shotOf = useCallback((p: Pull) => {
    const dx = p.sx - p.x;
    const dy = p.sy - p.y;
    const len = Math.hypot(dx, dy);
    const reach = Math.min(size.w, size.h) * 0.42 || 1;
    return { x: len ? dx / len : 0, y: len ? dy / len : -1, power: clamp(len / reach, 0, 1) };
  }, [size]);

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
    const { w, h } = size;
    const cx = w / 2;
    const cy = h * 0.5;
    const r = Math.max(14, Math.min(w, h) * 0.06);

    // Mown stripes.
    const bands = 8;
    for (let i = 0; i < bands; i++) {
      ctx.fillStyle = i % 2 ? '#1d6b35' : '#22773c';
      ctx.fillRect((w / bands) * i, 0, w / bands + 1, h);
    }
    const vignette = ctx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(w, h) * 0.75);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.5)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    const p = pull.current;
    const shot = p ? shotOf(p) : preview ? { x: 0.55, y: -0.83, power: 0.62 } : null;

    if (shot && (live || preview) && !used) {
      // The rubber band back to the finger.
      if (p) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.setLineDash([5, 6]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + (p.x - p.sx), cy + (p.y - p.sy));
        ctx.stroke();
        ctx.restore();
      }
      // The aim: an arrow out of the ball, longer with more power.
      const ok = shot.power >= MIN_POWER;
      const len = r * 1.6 + shot.power * Math.min(w, h) * 0.36;
      const ex = cx + shot.x * len;
      const ey = cy + shot.y * len;
      ctx.save();
      ctx.strokeStyle = ok ? accent : 'rgba(255,255,255,0.35)';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(cx + shot.x * r * 1.4, cy + shot.y * r * 1.4);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      const a = Math.atan2(shot.y, shot.x);
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(a) * 12, ey + Math.sin(a) * 12);
      ctx.lineTo(ex + Math.cos(a + 2.4) * 12, ey + Math.sin(a + 2.4) * 12);
      ctx.lineTo(ex + Math.cos(a - 2.4) * 12, ey + Math.sin(a - 2.4) * 12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Power bar along the bottom.
      const bw = w * 0.6;
      const bx = cx - bw / 2;
      const by = h - 46;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      roundRect(ctx, bx, by, bw, 8, 4);
      ctx.fill();
      ctx.fillStyle = shot.power > 0.85 ? '#ED1C24' : accent;
      roundRect(ctx, bx, by, Math.max(8, bw * shot.power), 8, 4);
      ctx.fill();
    }

    // The ball.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#F4F6F8';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(3, r * 0.22);
    ctx.beginPath();
    ctx.arc(cx, cy, r - ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.stroke();

    if (!live && !preview) {
      ctx.fillStyle = 'rgba(8,9,12,0.5)';
      ctx.fillRect(0, 0, w, h);
    }

    ctx.textAlign = 'center';
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(244,246,248,0.78)';
    const caption = note
      || (used ? 'PUTT!'
        : live || preview ? (p ? `POWER ${Math.round((shot?.power ?? 0) * 100)}% · LET GO TO PUTT` : 'PULL BACK FROM THE BALL · LET GO TO PUTT')
          : 'WAIT FOR YOUR BALL');
    ctx.fillText(caption, cx, h - 16, w - 16);
  }, [size, live, preview, used, note, accent, shotOf]);

  useEffect(() => { draw(); }, [draw]);

  /* ------------------------------ gestures ------------------------------- */

  useEffect(() => {
    const el = canvas.current;
    if (!el || preview) return;
    let active: number | null = null;

    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const stream = (p: Pull) => {
      const s = shotOf(p);
      const a = emitAxis.current;
      a?.(`${id}X`, s.x);
      a?.(`${id}Y`, s.y);
      a?.(`${id}P`, s.power >= MIN_POWER ? s.power : 0);
    };

    const down = (e: PointerEvent) => {
      if (!live || used || active !== null) return;
      active = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
      const at = local(e);
      pull.current = { sx: at.x, sy: at.y, x: at.x, y: at.y };
      setNote('');
      e.preventDefault();
      draw();
    };
    const move = (e: PointerEvent) => {
      if (active !== e.pointerId || !pull.current) return;
      const at = local(e);
      pull.current = { ...pull.current, x: at.x, y: at.y };
      stream(pull.current);
      e.preventDefault();
      draw();
    };
    const up = (e: PointerEvent) => {
      if (active !== e.pointerId || !pull.current) return;
      active = null;
      const at = local(e);
      const p = { ...pull.current, x: at.x, y: at.y };
      const s = shotOf(p);
      if (s.power < MIN_POWER) {
        emitAxis.current?.(`${id}P`, 0);
        pull.current = null;
        setNote('PULL FURTHER BACK TO PUTT');
        draw();
        return;
      }
      stream(p);
      emitButton.current?.(`${id}Go`, true);
      setTimeout(() => emitButton.current?.(`${id}Go`, false), 120);
      if (haptics) buzz([14, 30, 30]);
      pull.current = null;
      setUsed(true);
    };
    const cancel = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      pull.current = null;
      emitAxis.current?.(`${id}P`, 0);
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
  }, [id, live, used, preview, haptics, shotOf, draw]);

  return (
    <div className={`swipe-pad putt-pad${live ? ' is-shoot' : ''}`} ref={wrap} style={{ '--seat': accent } as React.CSSProperties}>
      <canvas ref={canvas} className="swipe-canvas" style={{ touchAction: 'none' }} />
    </div>
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
