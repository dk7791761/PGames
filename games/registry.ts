// The one place a game is registered. Both the screen (library tiles, canvas
// host) and the phone (pad layout) resolve games through here, so adding a game
// is: write the module, add it to GAMES.
//
// Games taken off the shelf are kept on the archive/all-games-2026-09-26 branch
// (tag games-archive-2026-09-26) -- see ARCHIVED_GAMES.md.

import { arrowPuzzle } from './arrow-puzzle.js';
import { blackHole } from './black-hole.js';
import { bowling } from './bowling.js';
import { carrom } from './carrom.js';
import { gravitySwitch } from './gravity-switch.js';
import { jump } from './jump.js';
import { lastCard } from './last-card.js';
import { ludo } from './ludo.js';
import { miniGolf } from './mini-golf.js';
import { mostLikely } from './most-likely.js';
import { penaltyShootout } from './penalty-shootout.js';
import { ticTacToe } from './tic-tac-toe.js';
import { triviaRush } from './trivia-rush.js';
import { waterSort } from './water-sort.js';
import type { GameDefinition } from './types.js';

export const GAMES: readonly GameDefinition[] = [
  ticTacToe,
  penaltyShootout,
  ludo,
  carrom,
  blackHole,
  waterSort,
  arrowPuzzle,
  gravitySwitch,
  jump,
  triviaRush,
  mostLikely,
  miniGolf,
  lastCard,
  bowling,
] as const;

const BY_ID = new Map(GAMES.map((g) => [g.id, g]));

/** Games where one person plays PI-BOT when nobody else has joined. */
export const SOLO_BOT: ReadonlySet<string> = new Set(['tic-tac-toe', 'penalty-shootout', 'ludo', 'carrom', 'last-card']);

export function getGame(id: string | null | undefined): GameDefinition | undefined {
  return id ? BY_ID.get(id) : undefined;
}

export const DEFAULT_GAME_ID = ticTacToe.id;

export type { GameDefinition };
