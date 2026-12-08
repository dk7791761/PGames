// The room lifecycle, driven through fake sockets. Run with `npm test`.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { WebSocket } from 'ws';
import { ROOM_TTL_MS } from '../server/config.js';
import { RoomManager } from '../server/rooms.js';
import type { ServerMessage } from '../shared/protocol.js';

interface Fake { sock: WebSocket; got: ServerMessage[] }

function fake(): Fake {
  const got: ServerMessage[] = [];
  const sock = { OPEN: 1, readyState: 1, send: (raw: string) => { got.push(JSON.parse(raw) as ServerMessage); } };
  return { sock: sock as unknown as WebSocket, got };
}

const last = <T extends ServerMessage['type']>(f: Fake, type: T) =>
  [...f.got].reverse().find((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
const errors = (f: Fake) => f.got.flatMap((m) => (m.type === 'error' ? [m.code] : []));
const roster = (f: Fake) => last(f, 'room-state')!.room.players;

function open(rooms: RoomManager) {
  const screen = fake();
  const room = rooms.createRoom(screen.sock, 'bowling')!;
  return { screen, room };
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());

test('a screen that drops takes its room back and the game carries on', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  const phone = fake();
  rooms.join(phone.sock, room.code, 'Riya');
  rooms.startGame(screen.sock);
  rooms.disconnect(screen.sock);
  assert.ok(errors(phone).includes('screen-gone'));

  const back = fake();
  rooms.reclaimRoom(back.sock, room.code, room.screenToken, true, '10.0.0.1');
  assert.equal(last(back, 'room-reclaimed')?.resume, true);
  assert.ok(last(phone, 'screen-back'));
  assert.equal(last(back, 'room-state')?.room.started, true);

  // Past when the room would have closed: still open, and input reaches the new screen.
  mock.timers.tick(ROOM_TTL_MS + 1);
  rooms.relayInput(phone.sock, { a: true });
  assert.ok(last(back, 'input'));
  assert.ok(!errors(phone).includes('room-closed'));
});

test('a reloaded screen keeps its phones but ends the game', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  const phone = fake();
  rooms.join(phone.sock, room.code, 'Riya');
  rooms.startGame(screen.sock);
  rooms.disconnect(screen.sock);

  const back = fake();
  rooms.reclaimRoom(back.sock, room.code, room.screenToken, false, '10.0.0.1');
  assert.ok(last(phone, 'game-ended'));
  const state = last(back, 'room-state')!.room;
  assert.equal(state.started, false);
  assert.equal(state.gameId, '');
  assert.equal(state.players.length, 1);
});

test('the wrong token cannot take a room', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  const thief = fake();
  rooms.reclaimRoom(thief.sock, room.code, 'nope', true, '10.0.0.1');
  assert.deepEqual(errors(thief), ['reclaim-failed']);
  const phone = fake();
  rooms.join(phone.sock, room.code, 'Riya');
  assert.ok(last(screen, 'player-joined'));
});

test('the newest screen wins when the token is used twice', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  const second = fake();
  rooms.reclaimRoom(second.sock, room.code, room.screenToken, true, '10.0.0.1');
  assert.deepEqual(errors(screen), ['screen-replaced']);
  // The old tab's goodbye must not start closing the room.
  rooms.disconnect(screen.sock);
  mock.timers.tick(ROOM_TTL_MS + 1);
  const phone = fake();
  rooms.join(phone.sock, room.code, 'Riya');
  assert.ok(last(phone, 'joined'));
});

test('phones are told when a room closes, and can join another', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  const phone = fake();
  rooms.join(phone.sock, room.code, 'Riya');
  rooms.disconnect(screen.sock);
  mock.timers.tick(ROOM_TTL_MS + 1);
  assert.ok(errors(phone).includes('room-closed'));

  const next = open(rooms);
  rooms.join(phone.sock, next.room.code, 'Riya');
  assert.equal(roster(next.screen).length, 1);
});

test('nobody can join while the screen is away', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  rooms.disconnect(screen.sock);
  const late = fake();
  rooms.join(late.sock, room.code, 'Late');
  assert.deepEqual(errors(late), ['screen-gone']);
  assert.ok(!last(late, 'joined'));
});

test('a second create from one socket replaces the room instead of leaking it', () => {
  const rooms = new RoomManager();
  const screen = fake();
  const first = rooms.createRoom(screen.sock, 'a')!;
  const phone = fake();
  rooms.join(phone.sock, first.code, 'Riya');
  const second = rooms.createRoom(screen.sock, 'b')!;

  assert.ok(errors(phone).includes('room-closed'));
  const probe = fake();
  rooms.join(probe.sock, first.code, 'x');
  assert.deepEqual(errors(probe), ['room-not-found']);
  rooms.disconnect(screen.sock);
  mock.timers.tick(ROOM_TTL_MS + 1);
  const probe2 = fake();
  rooms.join(probe2.sock, second.code, 'x');
  assert.deepEqual(errors(probe2), ['room-not-found']);
});

test('one phone joining twice holds one seat', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  const phone = fake();
  rooms.join(phone.sock, room.code, 'Riya');
  const token = last(phone, 'joined')!.token;
  rooms.join(phone.sock, room.code, 'Riya');
  assert.equal(roster(screen).length, 1);
  assert.equal(last(phone, 'joined')!.token, token);

  rooms.disconnect(phone.sock, 'left');
  assert.equal(roster(screen).length, 0);
});

test('a phone moving rooms gives up its old seat', () => {
  const rooms = new RoomManager();
  const a = open(rooms);
  const b = open(rooms);
  const phone = fake();
  rooms.join(phone.sock, a.room.code, 'Riya');
  rooms.join(phone.sock, b.room.code, 'Riya');
  assert.equal(roster(a.screen).length, 0);
  assert.equal(roster(b.screen).length, 1);
});

test('a screen cannot also take a seat', () => {
  const rooms = new RoomManager();
  const { screen, room } = open(rooms);
  rooms.join(screen.sock, room.code, 'Riya');
  assert.ok(errors(screen).includes('bad-request'));
  assert.equal(roster(screen).length, 0);
});
