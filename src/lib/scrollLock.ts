// Stop the page scrolling behind an overlay. Counted, so overlays that open
// and close in any order never leave the page stuck or scrolling behind a dialog.

let locks = 0;

/** Lock page scrolling; call the returned function to release this lock. */
export function lockScroll(): () => void {
  locks++;
  document.body.style.overflow = 'hidden';
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks = Math.max(0, locks - 1);
    if (locks === 0) document.body.style.overflow = '';
  };
}
