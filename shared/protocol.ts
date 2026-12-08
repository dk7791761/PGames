// The wire format between phone, server and screen. Imported by both the Node
// server and the browser bundles, so it must stay dependency-free.
//
//   phone  --input-->  server  --input-->  screen
//   screen --state-->  server  --state-->  phone(s)
//
// The server never inspects `input` or `state` payloads; it only routes them.

export const WS_PATH = '/ws';

/** Axis values are -1..1, button values are booleans. Keys are control ids
 *  declared by the game's ControllerLayout, so a game and its pad stay in sync. */
export type InputState = Record<string, number | boolean>;

/** Free-form per-player data the screen pushes down to a phone (lap times,
 *  the current trivia question, whether you are still alive...). */
export type StatePatch = Record<string, unknown>;

export interface PlayerInfo {
  playerId: string;
  name: string;
  slot: number;
  color: string;
}

/** A player as the room roster shows them: whether their phone is connected
 *  right now (a dropped phone keeps its seat for a while) and their team. */
export interface RosterPlayer extends PlayerInfo {
  connected: boolean;
  /** 0 or 1 when the room plays in teams, otherwise null. */
  team: 0 | 1 | null;
}

/** What a room is called when a company hosts it. Shown on the screen and phones. */
export interface RoomBrand {
  name: string;
}

/** Everything a phone or screen needs to draw the room, sent on every change. */
/** What the screen is showing, so phones know whether to be a remote, a lobby or a pad. */
export type ScreenView = 'home' | 'lobby' | 'game';

/** A press on the phone's remote: move the screen's highlight, choose, or go back. */
export type NavKey = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';

export interface RoomState {
  code: string;
  /** 'home' while the screen shows the intro or home page (the phone is a remote). */
  screenView: ScreenView;
  /** '' while a party room waits for the host to pick a game. */
  gameId: string;
  started: boolean;
  hostId: string | null;
  locked: boolean;
  teams: boolean;
  brand: RoomBrand | null;
  players: RosterPlayer[];
}

/** One line of the party scoreboard: points carried across tonight's games. */
export interface PartyRow {
  playerId: string;
  name: string;
  color: string;
  points: number;
  wins: number;
  team: 0 | 1 | null;
}

/** How a finished round ranked each real player (PI-BOT rows are left out). */
export interface ResultRow {
  playerId: string;
  /** 1 = first. Ties share a rank. */
  rank: number;
  score: number;
}

/** An award at the end of a set ("Most wins", "So close"...). */
export interface Award {
  title: string;
  playerId: string | null;
  name: string;
  color: string;
  detail: string;
}

/** A set: several games played back to back, ending with a finale. */
export interface SetState {
  games: string[];
  /** The game being played (or just played). */
  index: number;
  /** When the next game starts on its own (epoch ms), while the results show. */
  nextAt: number | null;
  /** The last game is over: the finale is on screen. */
  done: boolean;
  /** Final standings and awards, once done. Points count this set only. */
  standings?: PartyRow[];
  awards?: Award[];
}

/** What the host's phone can ask for. The screen carries out the game ones
 *  (`pick`, `start`, `end`, `again`, `lobby`) exactly as if its own buttons
 *  were pressed; the server handles the room ones itself. */
export type HostAction =
  | { action: 'pick'; gameId: string }
  | { action: 'start' }
  | { action: 'end' }
  | { action: 'again' }
  | { action: 'lobby' }
  | { action: 'kick'; playerId: string }
  | { action: 'lock'; on: boolean }
  | { action: 'teams'; on: boolean }
  | { action: 'team'; playerId: string; team: 0 | 1 }
  | { action: 'transfer'; playerId: string }
  /** The phone as a remote for the screen. */
  | { action: 'nav'; key: NavKey }
  /** Leave the game or lobby and go back to the screen's home page. */
  | { action: 'home' }
  /** Play these games back to back. */
  | { action: 'set'; gameIds: string[] }
  /** Skip the countdown to the set's next game. */
  | { action: 'next' }
  | { action: 'stop-set' };

export const SCREEN_HOST_ACTIONS = ['pick', 'start', 'end', 'again', 'lobby', 'nav', 'home', 'set', 'next', 'stop-set'] as const;
export const MAX_SET_GAMES = 8;
export const NAV_KEYS: readonly NavKey[] = ['up', 'down', 'left', 'right', 'ok', 'back'];
export type ScreenHostAction = Extract<HostAction, { action: (typeof SCREEN_HOST_ACTIONS)[number] }>;

/* ---------------------------------- client -> server ---------------------- */

export type ClientMessage =
  /** `gameId` is '' for a party room where the host's phone picks the game. */
  | { type: 'create-room'; gameId: string; brand?: RoomBrand | null }
  /** A screen coming back to its room after a drop or a reload. `resume`: the
   *  page still has the game running; a reloaded page sends false. */
  | { type: 'reclaim-room'; code: string; token: string; resume: boolean }
  /** phone -> server: the player pressed Leave (as opposed to dropping). */
  | { type: 'leave' }
  | { type: 'switch-game'; gameId: string }
  /** `color` is the colour the player picked, used when no one else in the
   *  room has it. */
  | { type: 'join'; code: string; name: string; color?: string }
  /** A phone coming back after a drop or a reload, with the token it was given. */
  | { type: 'rejoin'; code: string; token: string }
  | { type: 'start-game' }
  | { type: 'end-game' }
  | { type: 'input'; state: InputState }
  /** screen -> one player (`to`) or every player (`to: null`) */
  | { type: 'state'; to: string | null; patch: StatePatch }
  /** phone -> server: only the host's are acted on. */
  | ({ type: 'host' } & HostAction)
  /** screen -> phones: the party scoreboard changed. */
  | { type: 'party'; rows: PartyRow[] }
  /** screen -> phones: a round just finished; `headline` is "Riya takes it". */
  | { type: 'round-over'; headline: string }
  /** screen -> server: a finished round; each phone is told how it did. */
  | { type: 'result'; gameId: string; rows: ResultRow[] }
  /** screen -> server: which view the screen is on. */
  | { type: 'screen-view'; view: ScreenView }
  /** screen -> server: the event name was saved or cleared after the room opened. */
  | { type: 'brand'; brand: RoomBrand | null }
  /** screen -> phones: where the set is up to. */
  | { type: 'set-state'; set: SetState | null };

/* ---------------------------------- server -> client ---------------------- */

export type ServerMessage =
  /** `screenToken` lets this screen take the room back after a drop or reload. */
  | { type: 'room-created'; code: string; lanIp: string; gameId: string; screenToken: string }
  | { type: 'room-reclaimed'; code: string; lanIp: string; gameId: string; resume: boolean }
  /** The screen took its room back (phones only). */
  | { type: 'screen-back' }
  | { type: 'room-game-changed'; gameId: string }
  | { type: 'player-joined'; player: PlayerInfo }
  /** `left`: pressed Leave on the phone; `dropped`: the connection went away. */
  /** `left`: pressed Leave; `dropped`: gone longer than the seat is held;
   *  `kicked`: the host removed them. */
  | { type: 'player-left'; playerId: string; reason: 'left' | 'dropped' | 'kicked' }
  /** A phone dropped; its seat is held for a while (screen only). */
  | { type: 'player-away'; playerId: string }
  /** A held seat was reclaimed (screen only). */
  | { type: 'player-back'; playerId: string }
  /** `token` lets this phone take its seat back after a drop. */
  | { type: 'joined'; player: PlayerInfo; gameId: string; started: boolean; token: string; rejoined: boolean }
  | { type: 'room-state'; room: RoomState }
  /** The host's phone asked the screen to do something (screen only). */
  | { type: 'host-command'; command: ScreenHostAction; from: string }
  | { type: 'party'; rows: PartyRow[] }
  | { type: 'round-over'; headline: string }
  | { type: 'set-state'; set: SetState | null }
  /** How this phone did in the round that just finished. The phone keeps its
   *  own stats; nothing is stored on the server. */
  | { type: 'your-result'; gameId: string; rank: number; score: number; points: number; players: number }
  | { type: 'game-started'; gameId: string }
  | { type: 'game-ended' }
  | { type: 'input'; playerId: string; state: InputState }
  | { type: 'state'; patch: StatePatch }
  | { type: 'error'; code: ErrorCode; message: string };

export type ErrorCode =
  | 'room-not-found' | 'room-full' | 'screen-gone' | 'bad-request'
  | 'room-locked' | 'rejoin-failed' | 'kicked'
  | 'reclaim-failed' | 'screen-replaced' | 'room-closed' | 'server-busy';

export type Role = 'screen' | 'controller';

/** Player accent colors, handed out in join order. Shared so the phone, the
 *  lobby avatars and the in-game sprites all agree. */
export const PLAYER_COLORS = [
  '#38bdf8', '#f97316', '#a855f7', '#22c55e',
  '#eab308', '#ec4899', '#2dd4bf', '#ef4444',
] as const;

export const MAX_PLAYERS = 8;
/** How long a dropped phone keeps its seat before it is given up. */
export const SEAT_HOLD_MS = 120_000;
/** Party points for first, second and third in a round. Everyone else gets 0. */
export const PARTY_POINTS = [3, 2, 1] as const;
export const TEAM_NAMES = ['Red', 'Black'] as const;
export const TEAM_COLORS = ['#ED1C24', '#F4F6F8'] as const;
export const CODE_LENGTH = 6;
/** No 0/O/1/I -- room codes get read aloud and typed in by hand. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
