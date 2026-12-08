// The hall of fame for this screen: wins and party points by player name,
// across every game night played on it. Kept in this browser only.

export interface HallRow {
  name: string;
  color: string;
  wins: number;
  points: number;
  played: number;
}

const KEY = 'pg:hall';
const MAX_NAMES = 500;

/** Names are matched loosely, so "Riya" and "riya " are the same player. */
const keyOf = (name: string) => name.trim().toLowerCase();

function read(): Record<string, HallRow> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, HallRow>;
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function loadHall(): HallRow[] {
  return Object.values(read()).sort((a, b) => b.wins - a.wins || b.points - a.points || a.name.localeCompare(b.name));
}

export function addToHall(rows: { name: string; color: string; rank: number; points: number }[]): HallRow[] {
  const hall = read();
  for (const r of rows) {
    const k = keyOf(r.name);
    if (!k) continue;
    const row = hall[k] ?? (Object.keys(hall).length < MAX_NAMES ? { name: r.name.trim(), color: r.color, wins: 0, points: 0, played: 0 } : null);
    if (!row) continue;
    row.name = r.name.trim();
    row.color = r.color;
    row.played++;
    row.points += r.points;
    if (r.rank === 1) row.wins++;
    hall[k] = row;
  }
  try { localStorage.setItem(KEY, JSON.stringify(hall)); } catch { /* full or blocked: tonight still counts */ }
  return loadHall();
}

export function clearHall(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}
