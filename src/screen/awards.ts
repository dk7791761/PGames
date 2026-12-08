// Standings and awards for a set (several games played back to back). Worked
// out on the screen from the set's own rounds; nothing is stored.

import { PARTY_POINTS, TEAM_NAMES, TEAM_COLORS, type Award, type PartyRow } from '@shared/protocol';

export interface RoundRecord {
  gameId: string;
  /** Every ranked row, PI-BOT included, best first. */
  rows: { playerId: string; name: string; color: string; rank: number; score: number; real: boolean; team: 0 | 1 | null }[];
}

/** Points per player across the set's rounds (3, 2, 1 for the top three). */
export function standings(rounds: RoundRecord[]): PartyRow[] {
  const by = new Map<string, PartyRow>();
  for (const round of rounds) {
    for (const r of round.rows) {
      if (!r.real) continue;
      const row = by.get(r.playerId) ?? { playerId: r.playerId, name: r.name, color: r.color, points: 0, wins: 0, team: r.team };
      row.name = r.name;
      row.color = r.color;
      row.team = r.team;
      row.points += PARTY_POINTS[r.rank - 1] ?? 0;
      if (r.rank === 1) row.wins += 1;
      by.set(r.playerId, row);
    }
  }
  return [...by.values()].sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
}

/** 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th, 21st. */
function ordinal(n: number): string {
  const teen = n % 100;
  if (teen >= 11 && teen <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** A handful of awards that say something true about the set. Where several
 *  people tie for one, it goes to someone who hasn't had an award yet. */
export function awards(rounds: RoundRecord[], table: PartyRow[], teams: boolean, title: (gameId: string) => string): Award[] {
  const out: Award[] = [];
  if (!rounds.length || !table.length) return out;
  const given = new Map<string, number>();
  const give = (p: { playerId: string; name: string; color: string }, t: string, detail: string) => {
    out.push({ title: t, playerId: p.playerId, name: p.name, color: p.color, detail });
    given.set(p.playerId, (given.get(p.playerId) ?? 0) + 1);
  };
  /** The best by `value`; among equals, the one with the fewest awards so far. */
  const best = <T extends { playerId: string }>(items: T[], value: (x: T) => number): T | null => {
    const top = Math.max(...items.map(value));
    if (!Number.isFinite(top) || top <= 0) return null;
    return items.filter((x) => value(x) === top).sort((a, b) => (given.get(a.playerId) ?? 0) - (given.get(b.playerId) ?? 0))[0] ?? null;
  };

  // Champion: most points.
  const champ = table[0]!;
  give(champ, 'Champion', `${champ.points} point${champ.points === 1 ? '' : 's'} across ${rounds.length} games`);

  // Most wins.
  const winner = best(table, (r) => r.wins);
  if (winner && (winner.playerId !== champ.playerId || table.filter((r) => r.wins === winner.wins).length === 1)) {
    give(winner, 'Most wins', `Won ${winner.wins} of ${rounds.length} games`);
  }

  // Always on the podium: most top-three finishes.
  if (rounds.length >= 2) {
    const podiums = table.map((p) => ({ ...p, n: rounds.filter((rd) => rd.rows.some((r) => r.playerId === p.playerId && r.rank <= 3)).length }));
    const steady = best(podiums, (p) => p.n);
    if (steady && steady.n >= 2 && (given.get(steady.playerId) ?? 0) === 0) {
      give(steady, 'Always on the podium', `Top three in ${steady.n} of ${rounds.length} games`);
    }
  }

  // So close: the runner-up in the tightest finish.
  let close: { round: RoundRecord; second: RoundRecord['rows'][number]; gap: number } | null = null;
  for (const round of rounds) {
    const first = round.rows.find((r) => r.rank === 1);
    const second = round.rows.find((r) => r.rank === 2 && r.real);
    if (!first || !second) continue;
    const gap = Math.abs(first.score - second.score) / Math.max(1, Math.abs(first.score));
    if (!close || gap < close.gap) close = { round, second, gap };
  }
  if (close && close.gap < 0.34) {
    const first = close.round.rows.find((r) => r.rank === 1)!;
    give(close.second, 'So close', `${title(close.round.gameId)}: ${close.second.score} to ${first.name}'s ${first.score}`);
  }

  // Comeback: the biggest climb from halfway to the end.
  if (rounds.length >= 3) {
    const half = standings(rounds.slice(0, Math.floor(rounds.length / 2)));
    const climbs = table.map((p, end) => {
      const mid = half.findIndex((h) => h.playerId === p.playerId);
      return { ...p, from: mid < 0 ? half.length : mid, to: end };
    }).map((p) => ({ ...p, climb: p.from - p.to }));
    const riser = best(climbs, (p) => p.climb);
    if (riser && riser.climb >= 2) give(riser, 'Comeback', `From ${ordinal(riser.from + 1)} at halfway to ${ordinal(riser.to + 1)}`);
  }

  // Winning team.
  if (teams) {
    const totals = ([0, 1] as const).map((t) => table.filter((r) => r.team === t).reduce((n, r) => n + r.points, 0));
    if (totals[0] !== totals[1]) {
      const t = totals[0] > totals[1] ? 0 : 1;
      out.push({ title: 'Winning team', playerId: null, name: `Team ${TEAM_NAMES[t]}`, color: TEAM_COLORS[t], detail: `${totals[t]} points to ${totals[t === 0 ? 1 : 0]}` });
    }
  }
  return out;
}
