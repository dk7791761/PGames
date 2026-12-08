// Vibration is best-effort: desktop browsers and iOS Safari have no motor, and
// some browsers throw when it is called outside a user gesture.
export function buzz(pattern: number | number[]): void {
  try { navigator.vibrate?.(pattern); } catch { /* no motor, no problem */ }
}
