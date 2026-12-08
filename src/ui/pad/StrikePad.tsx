// Carrom striker pad. Drawn on a canvas: the near half of a carrom board with
// your baseline and striker.
//
// Slide: drag along the baseline -- grab the striker and move it sideways, or
//        drag anywhere in the lower band; `${id}X` (-1..1) streams while you drag.
// Aim:   press on the striker and pull back (downwards) like a slingshot. A
//        press on the striker is only decided by its first movement: mostly
//        sideways slides, downwards aims. The shot goes the
//        opposite way to the pull; pull length is power. `${id}Y` (angle, -1..1
//        = -85..85 degrees off straight) and `${id}P` (0..1) stream while you
//        pull, so the big screen can draw the aim live.
// Shoot: release. `${id}Go` is pressed once; a tiny pull cancels instead.
//
// `mode` is `strike:<token>` on your turn, anything else to wait; a new token
// re-arms the pad for the next shot.

import { useCallback, useEffect, useRef, useState } from 'react';
import { buzz } from './haptics';

interface StrikePadProps {
  id: string;
  mode: string;
  accent: string;
  haptics: boolean;
  onAxis?: (id: string, value: number) => void;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
  /** Where the screen has the striker (-1..1); followed while not dragging. */
  pos?: number;
}

const MAX_ANGLE = 85;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Aim { angle: number; power: number; fx: number; fy: number }

export function StrikePad({ id, mode, accent, haptics, onAxis, onButton, preview, pos }: StrikePadProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [used, setUsed] = useState(false);
  const [note, setNote] = useState('');
  const u = useRef(0);
  const aim = useRef<Aim | null>(null);
  const dragging = useRef(false);

  const [kindRaw, token = ''] = mode.split(':');
  const live = preview || kindRaw === 'strike';

  useEffect(() => {
    setUsed(false);
    setNote('');
    aim.current = null;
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

  const geo = useCallback(() => {
    const { w, h } = size;
    const r = Math.max(13, w * 0.055);
    return { w, h, cx: w / 2, baseY: h * 0.78, span: w * 0.34, r };
  }, [size]);

  const strikerX = useCallback(() => { const g = geo(); return g.cx + u.current * g.span; }, [geo]);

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
    const g = geo();
    const { w, h, cx } = g;

    // Wood with a frame.
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#2A1A10';
    ctx.fillRect(0, 0, w, h);
    const inset = 10;
    const wood = ctx.createLinearGradient(0, 0, w, h);
    wood.addColorStop(0, '#D8AE72');
    wood.addColorStop(1, '#C1914F');
    ctx.fillStyle = wood;
    ctx.fillRect(inset, inset, w - inset * 2, h - inset * 2);
    ctx.strokeStyle = 'rgba(90,55,25,0.12)';
    ctx.lineWidth = 1;
    for (let y = inset + 6; y < h - inset; y += 9) {
      ctx.beginPath();
      ctx.moveTo(inset, y);
      ctx.bezierCurveTo(w * 0.3, y + 3, w * 0.7, y - 3, w - inset, y + 1);
      ctx.stroke();
    }

    // Pockets.
    const pr = w * 0.07;
    ctx.fillStyle = '#0B0806';
    for (const [px, py] of [[inset + pr, inset + pr], [w - inset - pr, inset + pr], [inset + pr, h - inset - pr], [w - inset - pr, h - inset - pr]]) {
      ctx.beginPath();
      ctx.arc(px!, py!, pr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Centre circle and diagonals.
    ctx.strokeStyle = 'rgba(60,30,12,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, h * 0.2, w * 0.15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#B3202A';
    ctx.beginPath();
    ctx.arc(cx, h * 0.2, w * 0.03, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(inset + pr * 2.2, h - inset - pr * 2.2);
    ctx.lineTo(inset + pr * 4.2, h - inset - pr * 4.2);
    ctx.moveTo(w - inset - pr * 2.2, h - inset - pr * 2.2);
    ctx.lineTo(w - inset - pr * 4.2, h - inset - pr * 4.2);
    ctx.stroke();

    // Baseline: double line with red end circles.
    const x0 = cx - g.span - g.r, x1 = cx + g.span + g.r;
    ctx.strokeStyle = 'rgba(40,20,8,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, g.baseY - g.r);
    ctx.lineTo(x1, g.baseY - g.r);
    ctx.moveTo(x0, g.baseY + g.r);
    ctx.lineTo(x1, g.baseY + g.r);
    ctx.stroke();
    ctx.fillStyle = '#B3202A';
    for (const x of [x0, x1]) {
      ctx.beginPath();
      ctx.arc(x, g.baseY, g.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const sx = strikerX();
    const a = aim.current;
    if (a && live && !used) {
      // Rubber band to the finger, and the shot line the other way.
      ctx.strokeStyle = 'rgba(20,10,4,0.55)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx, g.baseY);
      ctx.lineTo(a.fx, a.fy);
      ctx.stroke();
      const rad = (a.angle * Math.PI) / 180;
      const len = g.r * 2 + a.power * h * 0.55;
      const ex = sx + Math.sin(rad) * len, ey = g.baseY - Math.cos(rad) * len;
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 4;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(sx, g.baseY);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
      // Power meter.
      const mh = h * 0.45;
      ctx.fillStyle = 'rgba(20,10,4,0.45)';
      ctx.fillRect(inset + 6, h * 0.3, 8, mh);
      ctx.fillStyle = a.power > 0.8 ? '#ED1C24' : accent;
      ctx.fillRect(inset + 6, h * 0.3 + mh * (1 - a.power), 8, mh * a.power);
    }

    // Striker.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#F2E6CC';
    ctx.beginPath();
    ctx.arc(sx, g.baseY, g.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(sx, g.baseY, g.r * 0.72, 0, Math.PI * 2);
    ctx.stroke();

    if (!live) {
      ctx.fillStyle = 'rgba(8,9,12,0.5)';
      ctx.fillRect(0, 0, w, h);
    }

    ctx.textAlign = 'center';
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(20,10,4,0.85)';
    if (!live) ctx.fillStyle = 'rgba(244,246,248,0.75)';
    const caption = note || (!live ? 'WAIT FOR YOUR TURN'
      : used ? 'SHOT TAKEN' : 'SLIDE · THEN PULL BACK TO SHOOT');
    ctx.fillText(caption, cx, h * 0.9, w * 0.66); // squeezed between the pockets on a narrow pad
  }, [size, geo, strikerX, live, used, note, accent]);

  useEffect(() => { draw(); }, [draw]);

  // The screen owns the striker: follow each position it reports (a new turn
  // re-centres it, it nudges the striker off coins, and it re-reports once a
  // second) unless the player is dragging. Only reported changes move it, so a
  // report older than the last drag never yanks the striker back.
  useEffect(() => {
    if (pos === undefined || dragging.current) return;
    u.current = clamp(pos, -1, 1);
    draw();
  }, [pos, token, draw]);

  /* ------------------------------ gestures ------------------------------- */

  useEffect(() => {
    const el = canvas.current;
    if (!el || preview) return;
    let active: number | null = null;
    let kind: 'slide' | 'aim' | 'pending' | null = null;
    let start = { x: 0, y: 0 };
    let grab = { x: 0, y: 0 };

    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const slideTo = (x: number) => {
      const g = geo();
      u.current = clamp((x - g.cx) / g.span, -1, 1);
      emitAxis.current?.(`${id}X`, u.current);
    };

    const aimFrom = (p: { x: number; y: number }) => {
      const g = geo();
      const dx = start.x - p.x, dy = start.y - p.y; // pull-back vector, reversed
      const len = Math.hypot(dx, dy);
      const angle = clamp((Math.atan2(dx, -dy) * 180) / Math.PI, -MAX_ANGLE, MAX_ANGLE);
      const power = clamp(len / (g.h * 0.32), 0, 1);
      aim.current = { angle, power, fx: p.x, fy: p.y };
      emitAxis.current?.(`${id}Y`, angle / MAX_ANGLE);
      emitAxis.current?.(`${id}P`, power);
    };

    const down = (e: PointerEvent) => {
      if (!live || used || active !== null) return;
      const p = local(e);
      const g = geo();
      const onStriker = Math.hypot(p.x - strikerX(), p.y - g.baseY) < g.r * 2.4;
      if (onStriker) { kind = 'pending'; start = { x: strikerX(), y: g.baseY }; grab = p; }
      else if (p.y > g.h * 0.58) { kind = 'slide'; slideTo(p.x); }
      else return;
      active = e.pointerId;
      dragging.current = true;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
      setNote('');
      e.preventDefault();
      draw();
    };
    const move = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      const p = local(e);
      if (kind === 'pending') {
        // Decide from the first real movement: sideways slides, down aims.
        const dx = p.x - grab.x, dy = p.y - grab.y;
        if (Math.hypot(dx, dy) < 10) return;
        kind = Math.abs(dx) > Math.abs(dy) * 1.3 ? 'slide' : dy > 0 ? 'aim' : 'slide';
      }
      if (kind === 'slide') slideTo(p.x);
      else if (kind === 'aim') aimFrom(p);
      e.preventDefault();
      draw();
    };
    const up = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      dragging.current = false;
      if (kind === 'aim') {
        const a = aim.current;
        if (!a || a.power < 0.06) {
          aim.current = null;
          emitAxis.current?.(`${id}P`, 0);
          setNote('PULL BACK FURTHER TO SHOOT');
        } else {
          emitAxis.current?.(`${id}X`, u.current);
          emitAxis.current?.(`${id}Y`, a.angle / MAX_ANGLE);
          emitAxis.current?.(`${id}P`, a.power);
          emitButton.current?.(`${id}Go`, true);
          setTimeout(() => emitButton.current?.(`${id}Go`, false), 120);
          if (haptics) buzz([20, 30, 50]);
          setUsed(true);
          setNote(`POWER ${Math.round(a.power * 100)}%`);
        }
      }
      kind = null;
      draw();
    };
    const cancel = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      dragging.current = false;
      kind = null;
      aim.current = null;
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
  }, [id, live, used, preview, haptics, geo, strikerX, draw]);

  return (
    <div className={live ? 'swipe-pad is-shoot' : 'swipe-pad is-wait'} ref={wrap} style={{ '--seat': accent } as React.CSSProperties}>
      <canvas ref={canvas} className="swipe-canvas" style={{ touchAction: 'none' }} />
    </div>
  );
}
