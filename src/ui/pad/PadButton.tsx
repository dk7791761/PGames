// One button in the pad grid. Pointer capture means a thumb that slides off the
// edge still releases the button, instead of leaving it stuck down.

import { useRef, useState } from 'react';
import type { ButtonControl } from '@shared/layout';
import { buzz } from './haptics';

interface PadButtonProps {
  control: ButtonControl;
  label: string;
  /** The game says this button is the locked-in / correct choice. */
  locked?: boolean;
  haptics?: boolean;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
}

export function PadButton({ control, label, locked, haptics, onButton, preview }: PadButtonProps) {
  const [down, setDown] = useState(false);
  const active = useRef<number | null>(null);

  const press = (e: React.PointerEvent) => {
    if (preview || active.current !== null) return;
    active.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDown(true);
    onButton?.(control.id, true);
    if (haptics) buzz(12);
  };

  const release = (e: React.PointerEvent) => {
    if (preview || active.current !== e.pointerId) return;
    active.current = null;
    setDown(false);
    onButton?.(control.id, false);
  };

  const classes = [
    'pad-btn',
    `tone-${control.tone ?? 'ghost'}`,
    control.round ? 'is-round' : '',
    down ? 'is-down' : '',
    locked ? 'is-locked' : '',
  ].filter(Boolean).join(' ');

  return (
    <button
      type="button"
      className={classes}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      disabled={preview}
    >
      {label}
    </button>
  );
}
