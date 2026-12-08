// Tic Tac Toe -- a Unity WebGL build (public/tic-tac-toe, source in the
// pi-tictactoe-unity project) hosted on the stage.
//
// The Unity side owns the rules and the match: best of three, alternating
// starts, a 15 s turn timer. This file only seats players and relays:
//   host -> build   ttt:players {x, o}   seat names ("" = empty seat)
//                   ttt:move {mark, cell} mark 1 = X, 2 = O
//   build -> host   ttt:state, ttt:match  (plus ttt:ready, handled by the frame)
// Seats are fixed: the first two players are X and O, anyone else watches and
// takes over an empty seat. The phone is a 3x3 grid matching the board.
// Started with a single player, O is PI-BOT, the computer (see botMove).

import { bool } from './engine.js';
import type { GameContext, GameDefinition, GameInstance, GamePlayer, GameResult } from './types.js';
import { mountUnityFrame } from './unity-frame.js';

const MARKS = ['X', 'O'] as const;
const MARK_COLORS = ['#ED1C24', '#35E0E8'] as const;
/** The computer opponent's name when one person plays alone. */
const BOT_NAME = 'PI-BOT';
/** Time for the build's own "wins" banner before the results card covers it. */
const RESULTS_DELAY_MS = 2800;

interface BoardState {
  phase: 'waiting' | 'playing' | 'paused' | 'roundover' | 'matchover';
  turn: 1 | 2;
  cells: string; // nine of 'X' | 'O' | '.'
  round: number;
  sx: number;
  so: number;
  time: number;
}

function create(canvas: HTMLCanvasElement, api: GameContext, roster: GamePlayer[]): GameInstance {
  /** [X, O]; null while a seat is empty. */
  const seats: (GamePlayer | null)[] = [null, null];
  const watchers: GamePlayer[] = [];
  const held = new Map<string, boolean[]>();
  let board: BoardState | null = null;
  let finishTimer = 0;
  let over = false;
  /** One person started the game alone: the O seat is the computer. */
  const vsBot = roster.length === 1;
  let botTimer = 0;
  let botKey = '';

  const frame = mountUnityFrame(canvas, '/tic-tac-toe/index.html', 'ttt:ready');

  const markOf = (playerId: string): 1 | 2 | 0 => {
    const i = seats.findIndex((p) => p?.playerId === playerId);
    return i === 0 ? 1 : i === 1 ? 2 : 0;
  };

  function sendSeats(): void {
    frame.post({ type: 'ttt:players', x: seats[0]?.name ?? '', o: oName() });
  }

  function oName(): string {
    return vsBot ? BOT_NAME : seats[1]?.name ?? '';
  }

  /** PI-BOT plays O once per position, after a short "thinking" pause. */
  function maybeBotMove(): void {
    const b = board;
    if (!vsBot || !b || b.phase !== 'playing' || b.turn !== 2) return;
    const key = `${b.round}:${b.cells}`;
    if (key === botKey) return;
    botKey = key;
    clearTimeout(botTimer);
    botTimer = window.setTimeout(() => {
      const cell = botMove(b.cells);
      if (cell >= 0) frame.post({ type: 'ttt:move', mark: 2, cell });
    }, 650 + Math.random() * 650);
  }

  /* ------------------------------ publishing ------------------------------ */

  function publish(): void {
    const b = board;
    api.hud([
      { label: 'X', value: seats[0]?.name ?? 'waiting', color: MARK_COLORS[0] },
      { label: 'O', value: oName() || 'waiting', color: MARK_COLORS[1] },
      { label: 'SCORE', value: b ? `${b.sx} – ${b.so}` : '0 – 0' },
      { label: 'ROUND', value: b && b.round > 0 ? `${b.round}` : '–' },
    ]);

    const cells = b?.cells ?? '.........';
    const labels: Record<string, string> = {};
    for (let i = 0; i < 9; i++) labels[`l${i}`] = cells[i] === '.' ? '' : cells[i]!;

    for (const p of [...seats, ...watchers]) {
      if (!p) continue;
      const mark = markOf(p.playerId);
      api.push(p.playerId, { ...labels, mark: mark ? MARKS[mark - 1] : 'WATCHING', turn: turnLabel(), msg: prompt(mark) });
    }
  }

  function turnLabel(): string {
    const b = board;
    if (!b || b.phase !== 'playing') return '--';
    return `${MARKS[b.turn - 1]} · ${b.time}s`;
  }

  function prompt(mark: 0 | 1 | 2): string {
    const b = board;
    if (!b || b.phase === 'waiting') return seats[0] && oName() ? 'Get ready…' : 'Waiting for an opponent…';
    if (b.phase === 'paused') return 'Waiting for a player to rejoin…';
    if (b.phase === 'roundover') return `Round ${b.round} · ${b.sx} – ${b.so}`;
    if (b.phase === 'matchover') return 'Match over';
    if (!mark) return `${MARKS[b.turn - 1]} to play`;
    if (b.turn === mark) return 'Your turn — tap a square';
    return vsBot ? `${BOT_NAME} is thinking…` : 'Their turn…';
  }

  /* ------------------------------ from Unity ------------------------------ */

  const onMessage = (e: MessageEvent) => {
    if (e.origin !== location.origin) return;
    const d = e.data as { type?: unknown } | null;
    if (!d || typeof d.type !== 'string' || !d.type.startsWith('ttt:')) return;

    if (d.type === 'ttt:state') {
      const prev = board;
      board = d as unknown as BoardState;
      // Buzz the player whose turn just started.
      if (board.phase === 'playing' && (prev?.turn !== board.turn || prev?.phase !== 'playing')) {
        const p = seats[board.turn - 1];
        if (p) api.rumble(p.playerId, [30, 40, 30]);
      }
      publish();
      maybeBotMove();
    } else if (d.type === 'ttt:match' && !over) {
      over = true;
      const m = d as unknown as { winner: 0 | 1 | 2; sx: number; so: number };
      finishTimer = window.setTimeout(() => api.finish(results(m.winner, m.sx, m.so)), RESULTS_DELAY_MS);
    }
  };
  window.addEventListener('message', onMessage);

  function results(winner: 0 | 1 | 2, sx: number, so: number): GameResult[] {
    const wins = [sx, so];
    const rows: GameResult[] = [];
    seats.forEach((p, i) => {
      if (!p) return;
      rows.push({
        playerId: p.playerId,
        name: p.name,
        color: p.color,
        score: wins[i]!,
        detail: `${MARKS[i]} · ${wins[i]} round${wins[i] === 1 ? '' : 's'} won${winner === 0 ? ' · draw' : ''}`,
      });
    });
    if (vsBot) {
      rows.push({
        playerId: 'pi-bot',
        name: BOT_NAME,
        color: '#8A94A3',
        score: so,
        detail: `O · computer · ${so} round${so === 1 ? '' : 's'} won`,
      });
    }
    // Winner first; on a draw keep X then O.
    if (winner === 2) rows.reverse();
    return rows;
  }

  /* ------------------------------- seating -------------------------------- */

  function addPlayer(player: GamePlayer): void {
    if (markOf(player.playerId) || watchers.some((w) => w.playerId === player.playerId)) return;
    // Against PI-BOT only the X seat is for people.
    const empty = vsBot ? (seats[0] ? -1 : 0) : seats.indexOf(null);
    if (empty >= 0) {
      seats[empty] = player;
      sendSeats();
    } else {
      watchers.push(player);
    }
    publish();
  }

  function removePlayer(id: string): void {
    held.delete(id);
    const seat = seats.findIndex((p) => p?.playerId === id);
    if (seat >= 0) {
      // A watcher takes the empty seat, so a match can carry on.
      seats[seat] = watchers.shift() ?? null;
      sendSeats();
    } else {
      const w = watchers.findIndex((p) => p.playerId === id);
      if (w >= 0) watchers.splice(w, 1);
    }
    publish();
  }

  roster.forEach(addPlayer);

  return {
    start() {
      sendSeats();
      publish();
    },
    stop() {
      clearTimeout(finishTimer);
      clearTimeout(botTimer);
      window.removeEventListener('message', onMessage);
      frame.destroy();
    },
    input(playerId, state) {
      const mark = markOf(playerId);
      const prev = held.get(playerId) ?? new Array<boolean>(9).fill(false);
      const next = prev.slice();
      for (let i = 0; i < 9; i++) {
        next[i] = bool(state, `c${i}`);
        // Rising edge only; the build ignores moves out of turn or onto taken cells.
        if (mark && next[i] && !prev[i]) frame.post({ type: 'ttt:move', mark, cell: i });
      }
      held.set(playerId, next);
    },
    addPlayer,
    removePlayer,
  };
}

/* ---------------------------------------------------------------- PI-BOT -- */

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

function winner(b: string[]): string | null {
  for (const [a, c, d] of LINES) if (b[a] !== '.' && b[a] === b[c!] && b[a] === b[d!]) return b[a]!;
  return null;
}

/** Score of the position for O with `turn` to move: +1 O wins, -1 X wins, 0 draw. */
function minimax(b: string[], turn: 'O' | 'X'): number {
  const w = winner(b);
  if (w) return w === 'O' ? 1 : -1;
  if (!b.includes('.')) return 0;
  let best = turn === 'O' ? -2 : 2;
  for (let i = 0; i < 9; i++) {
    if (b[i] !== '.') continue;
    b[i] = turn;
    const v = minimax(b, turn === 'O' ? 'X' : 'O');
    b[i] = '.';
    best = turn === 'O' ? Math.max(best, v) : Math.min(best, v);
  }
  return best;
}

/** PI-BOT's move as O: always takes a win and always blocks one, otherwise
 *  plays the best move most of the time -- but slips now and then (about one
 *  move in five) so a person can beat it. */
function botMove(cells: string): number {
  const b = cells.split('');
  const free = b.flatMap((c, i) => (c === '.' ? [i] : []));
  if (!free.length) return -1;
  for (const mark of ['O', 'X'] as const) {
    for (const i of free) {
      b[i] = mark;
      const w = winner(b);
      b[i] = '.';
      if (w) return i;
    }
  }
  if (Math.random() < 0.22) return free[Math.floor(Math.random() * free.length)]!;
  let best = -2;
  let picks: number[] = [];
  for (const i of free) {
    b[i] = 'O';
    const v = minimax(b, 'X');
    b[i] = '.';
    if (v > best) { best = v; picks = [i]; } else if (v === best) picks.push(i);
  }
  return picks[Math.floor(Math.random() * picks.length)]!;
}

/** Empty squares show their number, matching the small numbers on the board;
 *  taken squares show the mark pushed in `l0`..`l8`. */
const cell = (i: number) => ({ kind: 'button' as const, id: `c${i}`, label: String(i + 1), labelKey: `l${i}`, markKey: `l${i}`, tone: 'ghost' as const });

export const ticTacToe: GameDefinition = {
  id: 'tic-tac-toe',
  title: 'Tic Tac Toe',
  genre: 'CLASSIC',
  blurb: 'Best of three on the big screen. Tap your square before the clock runs out — play solo against PI-BOT.',
  minPlayers: 1,
  maxPlayers: 8,
  accent: ['#ED1C24', '#35E0E8'],
  thumbnail: '/thumbnails/tic-tac-toe.svg',
  startLabel: 'Start the match',
  layout: {
    stats: [
      { id: 'mark', label: 'YOU ARE', mono: false },
      { id: 'turn', label: 'TURN' },
    ],
    main: { kind: 'none' },
    rows: [
      [cell(0), cell(1), cell(2)],
      [cell(3), cell(4), cell(5)],
      [cell(6), cell(7), cell(8)],
    ],
    promptKey: 'msg',
    haptics: true,
  },
  create,
};
