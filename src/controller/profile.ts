// What a phone remembers about its player, in localStorage:
//  - the profile: a random id (the only key to their stats), name and colour;
//  - the seat: the room code and token, so a reload or a dropped connection
//    can take the same seat back without joining again.

import { PLAYER_COLORS } from '@shared/protocol';

export interface Profile {
  id: string;
  name: string;
  color: string;
}

interface Seat {
  code: string;
  token: string;
  at: number;
}

const PROFILE_KEY = 'pg:profile';
const SEAT_KEY = 'pg:seat';
/** V3 kept only the name, under this key. */
const OLD_NAME_KEY = 'sidekick:name';
/** A seat older than this belongs to a room that's long gone. */
const SEAT_MAX_AGE_MS = 3 * 60 * 60 * 1000;

function read<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing: nothing is remembered, everything still works.
  }
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

export function loadProfile(): Profile {
  const saved = read<Profile>(PROFILE_KEY);
  if (saved?.id) return saved;
  let oldName = '';
  try { oldName = localStorage.getItem(OLD_NAME_KEY) ?? ''; } catch { /* ignore */ }
  const fresh: Profile = { id: newId(), name: oldName, color: PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)]! };
  write(PROFILE_KEY, fresh);
  return fresh;
}

export function saveProfile(p: Profile): void {
  write(PROFILE_KEY, p);
}

/** Start over: a new id, so past stats are no longer linked to this phone. */
export function resetProfile(keep: Pick<Profile, 'name' | 'color'>): Profile {
  const fresh: Profile = { id: newId(), ...keep };
  write(PROFILE_KEY, fresh);
  return fresh;
}

export function loadSeat(): Seat | null {
  const seat = read<Seat>(SEAT_KEY);
  if (!seat?.code || !seat.token || Date.now() - seat.at > SEAT_MAX_AGE_MS) return null;
  return seat;
}

export function saveSeat(code: string, token: string): void {
  write(SEAT_KEY, { code, token, at: Date.now() });
}

export function clearSeat(): void {
  write(SEAT_KEY, null);
}

/* ------------------------------------------------------------- stats ---- */
/* Each phone keeps its own record. Nothing about a player is stored online. */

export interface GameStats { played: number; wins: number; best: number }
export interface Stats {
  played: number;
  wins: number;
  /** Party points: 3 for first, 2 for second, 1 for third. */
  points: number;
  games: Record<string, GameStats>;
}

const STATS_KEY = 'pg:stats';
const empty = (): Stats => ({ played: 0, wins: 0, points: 0, games: {} });

export function loadStats(): Stats {
  const s = read<Stats>(STATS_KEY);
  return s && typeof s.played === 'number' ? s : empty();
}

export function recordRound(gameId: string, rank: number, score: number, points: number): Stats {
  const s = loadStats();
  s.played++;
  if (rank === 1) s.wins++;
  s.points += points;
  const g = (s.games[gameId] ??= { played: 0, wins: 0, best: 0 });
  g.played++;
  if (rank === 1) g.wins++;
  g.best = Math.max(g.best, score);
  write(STATS_KEY, s);
  return s;
}

export function clearStats(): void {
  write(STATS_KEY, null);
}
