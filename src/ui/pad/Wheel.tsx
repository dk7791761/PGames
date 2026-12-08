// Rotary steering wheel. Drag anywhere in the ring to set an angle, or flip on
// tilt and steer with the handset's gyro. Emits one axis in -1..1.

import { useEffect, useRef, useState } from 'react';

const LOCK_DEGREES = 38;   // gyro tilt that corresponds to full lock
const SWEEP = 120;         // degrees of visual rotation at full lock

/** DeviceOrientationEvent only exists in a secure context, so it is absent when
 *  the pad is served over plain http on the LAN -- which is the normal case.
 *  Read it off `window`: touching the bare global throws a ReferenceError and
 *  would take the whole render down with it. */
type OrientationApi = { requestPermission?: () => Promise<string> };
function orientationApi(): OrientationApi | undefined {
  return (window as { DeviceOrientationEvent?: OrientationApi }).DeviceOrientationEvent;
}

interface WheelProps {
  id: string;
  label?: string;
  tilt: boolean;
  accent: string;
  onAxis?: (id: string, value: number) => void;
  preview?: boolean;
}

export function Wheel({ id, label, tilt, accent, onAxis, preview }: WheelProps) {
  const ring = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(0);
  const [tiltOn, setTiltOn] = useState(false);
  const [tiltAvailable, setTiltAvailable] = useState(false);
  const [needsPermission, setNeedsPermission] = useState(false);

  // Keep the emit callback out of the effect deps so the gyro listener is not
  // torn down and rebuilt on every render.
  const emit = useRef<((id: string, v: number) => void) | undefined>(onAxis);
  emit.current = onAxis;

  const push = (v: number) => {
    const clamped = Math.max(-1, Math.min(1, v));
    setValue(clamped);
    emit.current?.(id, clamped);
  };

  /* ------------------------------- drag ---------------------------------- */

  useEffect(() => {
    const el = ring.current;
    if (!el || preview) return;
    let active: number | null = null;

    const angleFrom = (clientX: number, clientY: number) => {
      const r = el.getBoundingClientRect();
      const dx = clientX - (r.left + r.width / 2);
      const dy = clientY - (r.top + r.height / 2);
      // Angle off vertical, so straight up is centre.
      const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
      push(deg / SWEEP);
    };

    const down = (e: PointerEvent) => {
      if (tiltOn) return;
      active = e.pointerId;
      el.setPointerCapture(e.pointerId);
      angleFrom(e.clientX, e.clientY);
      e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      angleFrom(e.clientX, e.clientY);
      e.preventDefault();
    };
    const up = (e: PointerEvent) => {
      if (active !== e.pointerId) return;
      active = null;
      push(0);   // self-centering, like a real wheel
    };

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
  }, [id, tiltOn, preview]);

  /* ------------------------------- gyro ---------------------------------- */

  useEffect(() => {
    if (!tiltOn || preview) return;
    const onOrient = (e: DeviceOrientationEvent) => push((e.gamma ?? 0) / LOCK_DEGREES);
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
      push(0);
    };
  }, [tiltOn, id, preview]);

  useEffect(() => {
    const api = orientationApi();
    setTiltAvailable(api !== undefined);
    // iOS only hands out orientation events after an explicit user gesture.
    setNeedsPermission(typeof api?.requestPermission === 'function');
  }, []);

  const toggleTilt = async () => {
    const api = orientationApi();
    if (!api) return;
    if (!tiltOn && needsPermission && api.requestPermission) {
      try {
        if ((await api.requestPermission()) !== 'granted') return;
      } catch { return; }
    }
    setTiltOn((on) => !on);
  };

  return (
    <div className="wheel-wrap">
      {label && <span className="pad-main-label">{tiltOn ? label : 'DRAG TO STEER'}</span>}

      <div className="wheel" ref={ring} style={{ touchAction: 'none' }}>
        <div className="wheel-track" />
        <div
          className="wheel-marker"
          style={{ transform: `rotate(${value * SWEEP}deg)` }}
        />
        <div className="wheel-hub" style={{ transform: `rotate(${value * SWEEP * 0.6}deg)` }}>
          <WheelGlyph color={accent} />
        </div>
      </div>

      {tilt && !preview && tiltAvailable && (
        <button
          type="button"
          className={tiltOn ? 'wheel-tilt is-on' : 'wheel-tilt'}
          onClick={toggleTilt}
          aria-pressed={tiltOn}
        >
          <span className="dot" /> Tilt steering {tiltOn ? 'on' : 'off'}
        </button>
      )}
    </div>
  );
}

function WheelGlyph({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 48 48" width="52" height="52" aria-hidden="true">
      <circle cx="24" cy="24" r="20" fill="none" stroke={color} strokeWidth="2.5" />
      <circle cx="24" cy="24" r="5.5" fill="none" stroke={color} strokeWidth="2.5" />
      <path d="M24 4v14M8.5 33.5l11-6.5M39.5 33.5l-11-6.5" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
