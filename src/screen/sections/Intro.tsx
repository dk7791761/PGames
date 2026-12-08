// The opener: brand, one line, one button. Explore splits it open and the
// landing page pops up underneath. Shown on every visit; a reload of the same
// tab (a TV coming back to its room) skips it.

import { useEffect, useRef, useState } from 'react';
import './intro.css';
import { lockScroll } from '../../lib/scrollLock';

const LEAVE_MS = 900;
/** The opener moves on by itself after this, unless someone gets there first. */
const AUTO_MS = 3200;
const SEEN_KEY = 'pg:intro-seen';

/** This tab has been through the opener already. */
export function seenIntro(): boolean {
  try { return sessionStorage.getItem(SEEN_KEY) === '1'; } catch { return false; }
}

export function markIntroSeen(): void {
  try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode: show it again on reload */ }
}

export function forgetIntro(): void {
  try { sessionStorage.removeItem(SEEN_KEY); } catch { /* nothing stored */ }
}

export function Intro({ onExplore }: { onExplore: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(onExplore);
  done.current = onExplore;

  // A ref, not the state: the auto-open timer holds the first render's closure.
  const left = useRef(false);
  const explore = () => {
    if (left.current) return;
    left.current = true;
    setLeaving(true);
    window.setTimeout(() => done.current(), LEAVE_MS);
  };

  // Opens by itself, so nobody has to find the button. Reduced motion skips the wait.
  useEffect(() => {
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => explore(), calm ? 1200 : AUTO_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Enter or Space from anywhere, so a TV remote or keyboard can get in.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); explore(); }
    };
    window.addEventListener('keydown', onKey);
    const unlock = lockScroll();
    return () => {
      window.removeEventListener('keydown', onKey);
      unlock();
    };
  });

  // The glow drifts after the pointer, one write per frame at most.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.style.setProperty('--mx', `${(e.clientX / window.innerWidth) * 100}%`);
        el.style.setProperty('--my', `${(e.clientY / window.innerHeight) * 100}%`);
      });
    };
    window.addEventListener('pointermove', onMove);
    return () => { window.removeEventListener('pointermove', onMove); cancelAnimationFrame(frame); };
  }, []);

  return (
    <div ref={root} className={leaving ? 'pi-intro is-leaving' : 'pi-intro'} role="dialog" aria-label="PI-GAMING">
      <div className="pi-intro-half pi-intro-half--top" aria-hidden="true" />
      <div className="pi-intro-half pi-intro-half--bottom" aria-hidden="true" />

      <div className="pi-intro-glow" aria-hidden="true" />
      <div className="pi-intro-grid" aria-hidden="true" />
      <div className="pi-intro-motes" aria-hidden="true">
        {Array.from({ length: 14 }, (_, i) => <i key={i} style={{ '--k': i } as React.CSSProperties} />)}
      </div>

      <span className="pi-intro-corner is-tl" aria-hidden="true" />
      <span className="pi-intro-corner is-tr" aria-hidden="true" />
      <span className="pi-intro-corner is-bl" aria-hidden="true" />
      <span className="pi-intro-corner is-br" aria-hidden="true" />

      <main className="pi-intro-stage">
        <img className="pi-intro-logo" src="/brand/pi-square-knockout.png" alt="Pi Square Technologies" />
        <span className="pi-intro-eyebrow">Pi Square Technologies presents</span>
        <h1 className="pi-intro-word">
          <span className="pi-intro-pi">PI-</span><span className="pi-intro-gaming">GAMING</span>
        </h1>
        <p className="pi-intro-line">Every phone in the room is a controller.</p>

        <button className="pi-intro-explore" onClick={explore} autoFocus>
          <span>Explore</span>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3 8h9M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <span className="pi-intro-hint">No app · No console · Just scan</span>
        <span className="pi-intro-progress" aria-hidden="true" />
      </main>
    </div>
  );
}
