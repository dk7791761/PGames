// Full-bleed tap target. Games that are just "hit it fast" get the whole pad
// rather than a button floating in space.

import { useRef, useState } from 'react';
import { buzz } from './haptics';

interface TapZoneProps {
  id: string;
  label: string;
  hint?: string;
  accent: string;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
}

export function TapZone({ id, label, hint, accent, onButton, preview }: TapZoneProps) {
  const [down, setDown] = useState(false);
  const active = useRef<number | null>(null);

  const press = (e: React.PointerEvent) => {
    if (preview || active.current !== null) return;
    active.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDown(true);
    onButton?.(id, true);
    buzz(10);
  };

  const release = (e: React.PointerEvent) => {
    if (preview || active.current !== e.pointerId) return;
    active.current = null;
    setDown(false);
    onButton?.(id, false);
  };

  return (
    <button
      type="button"
      className={down ? 'tap-zone is-down' : 'tap-zone'}
      style={{ '--seat': accent } as React.CSSProperties}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      disabled={preview}
      aria-label={label}
    >
      <span className="tap-ring" />
      <span className="tap-label">{label}</span>
      {hint && <span className="tap-hint">{hint}</span>}
    </button>
  );
}
