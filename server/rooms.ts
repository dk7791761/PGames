// RoomManager -- owns room lifecycle and routing. Deliberately knows nothing
// about any game: it moves `input` up to the screen and `state` down to phones.
//
// A room has one host: the first phone in, then whoever has been there longest.
// The host's game commands go to the screen to carry out; room commands
// (kick, lock, teams, pass host) are handled here. A phone that drops keeps its
// seat for SEAT_HOLD_MS and can take it back with the token it was given.

interface RoomSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
import {
  CODE_ALPHABET, CODE_LENGTH, MAX_PLAYERS, PARTY_POINTS, PLAYER_COLORS, SEAT_HOLD_MS, SCREEN_HOST_ACTIONS,
  type ErrorCode, type HostAction, type InputState, type PartyRow, type PlayerInfo, type ResultRow,
  type Role, type RoomBrand, type RoomState, type RosterPlayer, type ScreenHostAction, type ScreenView, type SetState,
  type ServerMessage, type StatePatch,
} from '../shared/protocol.js';
import { MAX_ROOMS, ROOM_TTL_MS } from './config.js';

/** Per-socket bookkeeping, kept beside the socket rather than on it. */
interface Session {
  role: Role;
  code: string;
  playerId?: string;
}

interface Player extends RosterPlayer {
  /** Null while the phone is away and its seat is being held. */
  socket: RoomSocket | null;
  token: string;
  joinedAt: number;
  hold?: ReturnType<typeof setTimeout>;
}

interface Room {
  code: string;
  gameId: string;
  screen: RoomSocket;
  /** Proves a returning screen is the one that opened this room. */
  screenToken: string;
  players: Map<string, Player>;
  started: boolean;
  hostId: string | null;
  locked: boolean;
  teams: boolean;
  brand: RoomBrand | null;
  screenView: ScreenView;
  /** Set while the screen is away; the room closes if it doesn't come back. */
  reaper?: ReturnType<typeof setTimeout>;
}

let playerSeq = 0;

function randomToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function send(socket: RoomSocket | null, msg: ServerMessage): void {
  if (socket && socket.readyState === 1) socket.send(JSON.stringify(msg));
}

const isScreenAction = (a: HostAction): a is ScreenHostAction =>
  (SCREEN_HOST_ACTIONS as readonly string[]).includes(a.action);

export class RoomManager {
  private rooms = new Map<string, Room>();
  private sessions = new WeakMap<RoomSocket, Session>();

  session(socket: RoomSocket): Session | undefined {
    return this.sessions.get(socket);
  }

  private newCode(): string {
    let code: string;
    do {
      code = Array.from(
        { length: CODE_LENGTH },
        () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)],
      ).join('');
    } while (this.rooms.has(code));
    return code;
  }

  createRoom(screen: RoomSocket, gameId: string, brand: RoomBrand | null = null): Room | null {
    // One room per socket: a second create replaces the first rather than leaking it.
    const prior = this.sessions.get(screen);
    if (prior?.role === 'screen') {
      const old = this.rooms.get(prior.code);
      if (old) this.closeRoom(old);
    } else if (prior) {
      this.disconnect(screen, 'left');
    }
    if (this.rooms.size >= MAX_ROOMS) {
      this.fail(screen, 'server-busy', 'The server is full right now. Try again shortly.');
      return null;
    }
    const code = this.newCode();
    const room: Room = {
      code, gameId, screen, screenToken: randomToken(), players: new Map(), started: false,
      hostId: null, locked: false, teams: false, brand, screenView: 'home',
    };
    this.rooms.set(code, room);
    this.sessions.set(screen, { role: 'screen', code });
    this.publish(room);
    return room;
  }

  /** A screen back after a drop or a reload, with the token it was given. */
  reclaimRoom(socket: RoomSocket, code: string, token: string, resume: boolean, lanIp: string): void {
    if (this.sessions.has(socket)) return this.fail(socket, 'bad-request', 'This connection is already in a room.');
    const room = this.rooms.get(code.toUpperCase());
    if (!room || room.screenToken !== token) return this.fail(socket, 'reclaim-failed', 'That room has closed.');

    if (room.reaper) { clearTimeout(room.reaper); delete room.reaper; }
    if (room.screen !== socket) {
      // A duplicated tab carries the token too: the newest screen wins.
      this.sessions.delete(room.screen);
      send(room.screen, { type: 'error', code: 'screen-replaced', message: 'This room opened on another screen.' });
    }
    room.screen = socket;
    this.sessions.set(socket, { role: 'screen', code: room.code });

    if (!resume) {
      // A reloaded page has lost the game it was running, so everyone starts over.
      room.gameId = '';
      room.started = false;
      room.screenView = 'home';
      this.broadcast(room, { type: 'game-ended' });
      this.broadcast(room, { type: 'room-game-changed', gameId: '' });
      this.broadcast(room, { type: 'set-state', set: null });
      this.broadcast(room, { type: 'party', rows: [] });
    }
    send(socket, { type: 'room-reclaimed', code: room.code, lanIp, gameId: room.gameId, resume });
    this.broadcast(room, { type: 'screen-back' });
    this.publish(room);
  }

  /** The game changed while phones were already in the lobby. */
  switchGame(socket: RoomSocket, gameId: string): void {
    const room = this.roomOf(socket, 'screen');
    if (!room) return;
    room.gameId = gameId;
    room.started = false;
    this.broadcast(room, { type: 'room-game-changed', gameId });
    this.publish(room);
  }

  join(socket: RoomSocket, code: string, name: string, color?: string): void {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return this.fail(socket, 'room-not-found', 'That room code is not open.');

    // One seat per phone: a double-tap on Join must not take two.
    const prior = this.sessions.get(socket);
    if (prior?.role === 'screen') return this.fail(socket, 'bad-request', 'A screen cannot join a room.');
    if (prior?.code === room.code) {
      const seated = prior.playerId ? room.players.get(prior.playerId) : undefined;
      if (seated) {
        send(socket, { type: 'joined', player: publicInfo(seated), gameId: room.gameId, started: room.started, token: seated.token, rejoined: true });
        return;
      }
    } else if (prior) {
      this.disconnect(socket, 'left');
    }

    if (room.reaper) return this.fail(socket, 'screen-gone', 'The screen is reconnecting. Try again in a moment.');
    if (room.locked) return this.fail(socket, 'room-locked', 'The host has locked this room.');
    if (room.players.size >= MAX_PLAYERS) return this.fail(socket, 'room-full', 'This room is full.');

    const slot = this.firstFreeSlot(room);
    const taken = new Set([...room.players.values()].map((p) => p.color));
    const wanted = color && (PLAYER_COLORS as readonly string[]).includes(color) && !taken.has(color) ? color : null;
    const player: Player = {
      playerId: `p${++playerSeq}`,
      name: name.trim().slice(0, 12) || `Player ${slot}`,
      slot,
      color: wanted ?? this.freeColor(room, slot),
      connected: true,
      team: room.teams ? this.smallerTeam(room) : null,
      socket,
      token: randomToken(),
      joinedAt: Date.now(),
    };
    room.players.set(player.playerId, player);
    room.hostId ??= player.playerId;
    this.sessions.set(socket, { role: 'controller', code: room.code, playerId: player.playerId });

    const info = publicInfo(player);
    send(socket, { type: 'joined', player: info, gameId: room.gameId, started: room.started, token: player.token, rejoined: false });
    send(room.screen, { type: 'player-joined', player: info });
    this.publish(room);
  }

  /** A phone taking its held seat back -- after a drop, or a reload of the page. */
  rejoin(socket: RoomSocket, code: string, token: string): void {
    const room = this.rooms.get(code.toUpperCase());
    const player = room && [...room.players.values()].find((p) => p.token === token);
    if (!room || !player) return this.fail(socket, 'rejoin-failed', 'Your seat has gone. Join the room again.');

    const prior = this.sessions.get(socket);
    if (prior?.role === 'screen') return this.fail(socket, 'bad-request', 'A screen cannot join a room.');
    if (prior && prior.playerId !== player.playerId) this.disconnect(socket, 'left');

    // The old socket may still look alive (a reload beats the heartbeat).
    if (player.socket && player.socket !== socket) this.sessions.delete(player.socket);
    if (player.hold) { clearTimeout(player.hold); delete player.hold; }
    const wasAway = !player.connected;
    player.socket = socket;
    player.connected = true;
    this.sessions.set(socket, { role: 'controller', code: room.code, playerId: player.playerId });

    send(socket, { type: 'joined', player: publicInfo(player), gameId: room.gameId, started: room.started, token: player.token, rejoined: true });
    if (wasAway) send(room.screen, { type: 'player-back', playerId: player.playerId });
    this.publish(room);
  }

  /** Reuse the lowest free slot so a player who leaves mid-lobby frees their number. */
  private firstFreeSlot(room: Room): number {
    const taken = new Set([...room.players.values()].map((p) => p.slot));
    for (let s = 1; s <= MAX_PLAYERS; s++) if (!taken.has(s)) return s;
    return room.players.size + 1;
  }

  /** The slot's own colour if it is free, else the first one nobody has. */
  private freeColor(room: Room, slot: number): string {
    const taken = new Set([...room.players.values()].map((p) => p.color));
    const own = PLAYER_COLORS[(slot - 1) % PLAYER_COLORS.length]!;
    if (!taken.has(own)) return own;
    return PLAYER_COLORS.find((c) => !taken.has(c)) ?? own;
  }

  private smallerTeam(room: Room): 0 | 1 {
    let red = 0, black = 0;
    for (const p of room.players.values()) { if (p.team === 0) red++; else if (p.team === 1) black++; }
    return red <= black ? 0 : 1;
  }

  startGame(socket: RoomSocket): void {
    const room = this.roomOf(socket, 'screen');
    if (!room) return;
    room.started = true;
    this.broadcast(room, { type: 'game-started', gameId: room.gameId });
    this.publish(room);
  }

  endGame(socket: RoomSocket): void {
    const room = this.roomOf(socket, 'screen');
    if (!room) return;
    room.started = false;
    this.broadcast(room, { type: 'game-ended' });
    this.publish(room);
  }

  /** phone -> screen */
  relayInput(socket: RoomSocket, state: InputState): void {
    const s = this.sessions.get(socket);
    if (!s || s.role !== 'controller' || !s.playerId) return;
    const room = this.rooms.get(s.code);
    if (!room) return;
    send(room.screen, { type: 'input', playerId: s.playerId, state });
  }

  /** screen -> one phone, or every phone in the room */
  relayState(socket: RoomSocket, to: string | null, patch: StatePatch): void {
    const room = this.roomOf(socket, 'screen');
    if (!room) return;
    if (to === null) return this.broadcast(room, { type: 'state', patch });
    const player = room.players.get(to);
    if (player) send(player.socket, { type: 'state', patch });
  }

  /** screen -> every phone: the party scoreboard, or "round over". */
  relayParty(socket: RoomSocket, rows: PartyRow[]): void {
    const room = this.roomOf(socket, 'screen');
    if (room) this.broadcast(room, { type: 'party', rows });
  }

  relaySet(socket: RoomSocket, set: SetState | null): void {
    const room = this.roomOf(socket, 'screen');
    if (room) this.broadcast(room, { type: 'set-state', set });
  }

  relayRoundOver(socket: RoomSocket, headline: string): void {
    const room = this.roomOf(socket, 'screen');
    if (room) this.broadcast(room, { type: 'round-over', headline: headline.slice(0, 80) });
  }

  /** The screen changed view (home page, lobby, game). Phones follow along. */
  setScreenView(socket: RoomSocket, view: ScreenView): void {
    const room = this.roomOf(socket, 'screen');
    if (!room || room.screenView === view) return;
    room.screenView = view;
    this.publish(room);
  }

  setBrand(socket: RoomSocket, brand: RoomBrand | null): void {
    const room = this.roomOf(socket, 'screen');
    if (!room) return;
    room.brand = brand;
    this.publish(room);
  }

  /** screen -> phones: a finished round. Each phone hears its own placing and
   *  keeps its own stats -- nothing about a player is stored here. */
  recordResult(socket: RoomSocket, gameId: string, rows: ResultRow[]): void {
    const room = this.roomOf(socket, 'screen');
    if (!room) return;
    for (const r of rows) {
      const p = room.players.get(r.playerId);
      if (!p || !Number.isFinite(r.rank) || !Number.isFinite(r.score)) continue;
      send(p.socket, {
        type: 'your-result', gameId, rank: r.rank, score: r.score,
        points: PARTY_POINTS[r.rank - 1] ?? 0, players: rows.length,
      });
    }
  }

  /** A host command from a phone. Anyone else's is ignored. */
  hostAction(socket: RoomSocket, a: HostAction): void {
    const s = this.sessions.get(socket);
    if (!s || s.role !== 'controller' || !s.playerId) return;
    const room = this.rooms.get(s.code);
    if (!room || room.hostId !== s.playerId) return;

    if (isScreenAction(a)) {
      send(room.screen, { type: 'host-command', command: a, from: s.playerId });
      return;
    }
    switch (a.action) {
      case 'kick': {
        const target = room.players.get(a.playerId);
        if (!target || target.playerId === room.hostId) return;
        send(target.socket, { type: 'error', code: 'kicked', message: 'The host removed you from the room.' });
        if (target.socket) this.sessions.delete(target.socket);
        this.removePlayer(room, target, 'kicked');
        return;
      }
      case 'lock':
        room.locked = a.on;
        break;
      case 'teams':
        room.teams = a.on;
        // Deal everyone out in seat order so the sides come out even.
        [...room.players.values()].sort((x, y) => x.slot - y.slot)
          .forEach((p, i) => { p.team = a.on ? ((i % 2) as 0 | 1) : null; });
        break;
      case 'team': {
        const p = room.players.get(a.playerId);
        if (!p || !room.teams || (a.team !== 0 && a.team !== 1)) return;
        p.team = a.team;
        break;
      }
      case 'transfer':
        if (!room.players.has(a.playerId)) return;
        room.hostId = a.playerId;
        break;
    }
    this.publish(room);
  }

  disconnect(socket: RoomSocket, reason: 'left' | 'dropped' = 'dropped'): void {
    const s = this.sessions.get(socket);
    if (!s) return;
    this.sessions.delete(socket);
    const room = this.rooms.get(s.code);
    if (!room) return;

    if (s.role === 'screen') {
      // Hold the room briefly: a refreshed screen is common, and tearing down
      // immediately would kick every phone off a working game.
      this.broadcast(room, { type: 'error', code: 'screen-gone', message: 'The screen disconnected.' });
      room.reaper = setTimeout(() => this.closeRoom(room), ROOM_TTL_MS);
      return;
    }
    const player = s.playerId ? room.players.get(s.playerId) : undefined;
    if (!player || player.socket !== socket) return;

    if (reason === 'left') { this.removePlayer(room, player, 'left'); return; }

    // Dropped: hold the seat so the phone can come back to it.
    player.socket = null;
    player.connected = false;
    send(room.screen, { type: 'player-away', playerId: player.playerId });
    player.hold = setTimeout(() => this.removePlayer(room, player, 'dropped'), SEAT_HOLD_MS);
    this.publish(room);
  }

  private removePlayer(room: Room, player: Player, reason: 'left' | 'dropped' | 'kicked'): void {
    if (player.hold) clearTimeout(player.hold);
    if (!room.players.delete(player.playerId)) return;
    if (room.hostId === player.playerId) {
      // The host passes to whoever has been here longest, preferring a connected phone.
      const next = [...room.players.values()].sort((a, b) =>
        Number(b.connected) - Number(a.connected) || a.joinedAt - b.joinedAt)[0];
      room.hostId = next?.playerId ?? null;
    }
    send(room.screen, { type: 'player-left', playerId: player.playerId, reason });
    this.publish(room);
  }

  /** Phones hear about it, so none is left waiting on a room that has gone. */
  private closeRoom(room: Room): void {
    if (room.reaper) clearTimeout(room.reaper);
    for (const p of room.players.values()) {
      if (p.hold) clearTimeout(p.hold);
      send(p.socket, { type: 'error', code: 'room-closed', message: 'The screen closed this room. Scan the new code to play.' });
      if (p.socket) this.sessions.delete(p.socket);
    }
    this.rooms.delete(room.code);
  }

  /** Send the whole room to the screen and every phone. Rooms are small, so a
   *  full snapshot on each change is simpler than a stream of deltas. */
  private publish(room: Room): void {
    const state: RoomState = {
      code: room.code,
      screenView: room.screenView,
      gameId: room.gameId,
      started: room.started,
      hostId: room.hostId,
      locked: room.locked,
      teams: room.teams,
      brand: room.brand,
      players: [...room.players.values()].sort((a, b) => a.slot - b.slot).map(rosterInfo),
    };
    const msg: ServerMessage = { type: 'room-state', room: state };
    send(room.screen, msg);
    this.broadcast(room, msg);
  }

  private roomOf(socket: RoomSocket, role: Role): Room | undefined {
    const s = this.sessions.get(socket);
    if (!s || s.role !== role) return undefined;
    return this.rooms.get(s.code);
  }

  private broadcast(room: Room, msg: ServerMessage): void {
    for (const p of room.players.values()) send(p.socket, msg);
  }

  private fail(socket: RoomSocket, code: ErrorCode, message: string): void {
    send(socket, { type: 'error', code, message });
  }
}

function publicInfo(p: Player): PlayerInfo {
  return { playerId: p.playerId, name: p.name, slot: p.slot, color: p.color };
}

function rosterInfo(p: Player): RosterPlayer {
  return { ...publicInfo(p), connected: p.connected, team: p.team };
}
