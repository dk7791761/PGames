// Kiosk mode (`/?kiosk=1`): for a screen left running at an event or in an
// office corner with nobody minding it. It skips the opener, shows an attract
// loop while nobody's playing, goes back to the start when everyone has left,
// and keeps the mouse cursor out of the way.

/** How long the home page sits untouched before the attract loop comes back. */
export const ATTRACT_IDLE_MS = 45_000;
/** How long a room or game can sit with no phones in it before it resets. */
export const EMPTY_RESET_MS = 30_000;
/** How long the mouse must be still before the cursor hides. */
const CURSOR_IDLE_MS = 3_000;

export function isKiosk(): boolean {
  return new URLSearchParams(location.search).get('kiosk') === '1';
}

/** The same page without kiosk mode. */
export function exitKioskHref(): string {
  const q = new URLSearchParams(location.search);
  q.delete('kiosk');
  const rest = q.toString();
  return `${location.pathname}${rest ? `?${rest}` : ''}`;
}

/** Go fullscreen on the first tap or key press (browsers only allow it after
 *  one), and hide the cursor while the mouse is still. Returns a cleanup. */
export function startKioskChrome(): () => void {
  const root = document.documentElement;
  root.classList.add('is-kiosk');

  const goFullscreen = () => {
    if (!document.fullscreenElement) root.requestFullscreen?.().catch(() => { /* not allowed here */ });
  };
  window.addEventListener('pointerdown', goFullscreen, { once: true });
  window.addEventListener('keydown', goFullscreen, { once: true });

  let timer = 0;
  const wake = () => {
    root.classList.remove('cursor-idle');
    clearTimeout(timer);
    timer = window.setTimeout(() => root.classList.add('cursor-idle'), CURSOR_IDLE_MS);
  };
  window.addEventListener('pointermove', wake, { passive: true });
  wake();

  return () => {
    root.classList.remove('is-kiosk', 'cursor-idle');
    clearTimeout(timer);
    window.removeEventListener('pointerdown', goFullscreen);
    window.removeEventListener('keydown', goFullscreen);
    window.removeEventListener('pointermove', wake);
  };
}
