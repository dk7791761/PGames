// The contract every game implements. A game owns its canvas, its rules and the
// shape of the gamepad it wants -- the screen shell and the phone app are generic.

import type { ControllerLayout } from '../shared/layout.js';
import type { InputState, PlayerInfo, StatePatch } from '../shared/protocol.js';

export type GamePlayer = PlayerInfo;

/** One readout in the strip along the top of the screen. */
export interface HudItem {
  label: string;
  value: string;
  color?: string;
}

/** Everything a game is allowed to do to the world outside its canvas. */
export interface GameContext {
  /** Replace the on-screen HUD strip. Call it whenever the numbers change. */
  hud(items: HudItem[]): void;
  /** Push state down to one phone, or to every phone when `to` is null. */
  push(to: string | null, patch: StatePatch): void;
  /** Ask a phone to buzz. No-op on handsets without a vibration motor. */
  rumble(playerId: string, pattern?: number | number[]): void;
  /** Declare the round over; the shell shows the results card. */
  finish(results: GameResult[]): void;
}

export interface GameResult {
  playerId: string;
  name: string;
  color: string;
  score: number;
  /** Shown under the score, e.g. "best lap 0:41.8". */
  detail?: string;
}

export interface GameInstance {
  start(): void;
  stop(): void;
  input(playerId: string, state: InputState): void;
  addPlayer(player: GamePlayer): void;
  removePlayer(playerId: string): void;
}

/** A custom quiz written on the quiz page (quiz.html). */
export interface QuizPack {
  id: string;
  title: string;
  questions: { q: string; answers: [string, string, string, string]; correct: 0 | 1 | 2 | 3 }[];
}

/** Per-room settings the screen hands a game when it starts. */
export interface GameOptions {
  /** Trivia Rush plays these questions instead of its own. */
  quiz?: QuizPack | null;
}

export interface GameDefinition {
  id: string;
  title: string;
  /** Category chip on the library tile: RACING, PARTY, QUIZ, SPORTS. */
  genre: string;
  blurb: string;
  minPlayers: number;
  maxPlayers: number;
  /** Two-stop gradient for the tile artwork, behind the thumbnail. */
  accent: [string, string];
  /** Path under /public to the tile's illustration, e.g. "/thumbnails/pong.svg". */
  thumbnail: string;
  /** Verb on the lobby's start button, e.g. "Start the race". */
  startLabel: string;
  layout: ControllerLayout;
  create(canvas: HTMLCanvasElement, ctx: GameContext, players: GamePlayer[], options?: GameOptions): GameInstance;
}
