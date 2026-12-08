// Analog stick. Emits two axes, `${id}X` and `${id}Y`, both -1..1 with screen
// orientation (positive Y is down, matching canvas coordinates).

import { useEffect, useRef, useState } from 'react';

interface StickProps {
  id: string;
  label?: string;
  accent: string;
  onAxis?: (id: string, value: number) => void;
  preview?: boolean;
}

export function Stick({ id, label, accent, onAxis, preview }: StickProps) {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const emit = useRef<((id: string, v: number) => void) | undefined>(onAxis);
  emit.current = onAxis;

  useEffect(() => {
    const el = base.current;
    if (!el || preview) return;
    let active: number | null = null;

    const apply = (clientX: number, clientY: number) => {
      const r = el.getBoundingClientRect();
      const max = r.width / 2 - 26;
      let dx = clientX - (r.left + r.width / 2);
      let dy = clientY - (r.top + r.height / 2);
      const dist = Math.hypot(dx, dy);
      if (dist > max) { dx = (dx / dist) * max; dy = (dy / dist) * max; }
      setKnob({ x: dx, y: dy });
      emit.current?.(`${id}X`, dx / max);
      emit.current?.(`${id}Y`, dy / max);
    };

    const release = () => {
      active = null;
      setKnob({ x: 0, y: 0 });
      emit.current?.(`${id}X`, 0);
      emit.current?.(`${id}Y`, 0);
    };

    const down = (e: PointerEvent) => {
      active = e.pointerId;
      el.setPointerCapture(e.pointerId);
      apply(e.clientX, e.clientY);
      e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      apply(e.clientX, e.clientY);
      e.preventDefault();
    };
    const up = (e: PointerEvent) => { if (active === e.pointerId) release(); };

    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }, [id, preview]);

  return (
    <div className="wheel-wrap">
      {label && <span className="pad-main-label">{label}</span>}
      <div className="stick" ref={base} style={{ touchAction: 'none' }}>
        <div className="stick-crosshair" />
        <div
          className="stick-knob"
          style={{
            transform: `translate(${knob.x}px, ${knob.y}px)`,
            background: accent,
            boxShadow: `0 0 28px -4px ${accent}`,
          }}
        />
      </div>
    </div>
  );
}
