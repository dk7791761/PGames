// This tab's room, so a reload can go back to it. Kept per tab: a second TV in
// the same browser should open its own room, not fight over this one.

export interface ScreenSeat {
  code: string;
  token: string;
}

const KEY = 'pg:screen-seat';

export function loadScreenSeat(): ScreenSeat | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as ScreenSeat | null;
    return raw?.code && raw.token ? raw : null;
  } catch {
    return null;
  }
}

export function saveScreenSeat(seat: ScreenSeat | null): void {
  try {
    if (seat) sessionStorage.setItem(KEY, JSON.stringify(seat));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Private mode: a reload just opens a new room.
  }
}
