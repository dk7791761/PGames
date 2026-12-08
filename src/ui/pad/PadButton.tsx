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
  /** 'X' or 'O' when the game has marked this square. */
  mark?: string;
  haptics?: boolean;
  onButton?: (id: string, down: boolean) => void;
  preview?: boolean;
}

export function PadButton({ control, label, locked, mark, haptics, onButton, preview }: PadButtonProps) {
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
    mark === 'X' ? 'mark-x' : mark === 'O' ? 'mark-o' : '',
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
