import QRCode from 'qrcode';
import { RoomManager } from '../server/rooms.js';
import {
  CODE_ALPHABET, CODE_LENGTH, MAX_SET_GAMES, NAV_KEYS, WS_PATH,
  type ClientMessage, type HostAction, type NavKey,
} from '../shared/protocol.js';

interface Namespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
interface Env {
  ROOMS: Namespace;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
interface DurableState { id?: unknown }
declare const WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > 16_384) return null;
  let m: unknown;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!isObject(m) || typeof m.type !== 'string') return null;
  const str = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
  switch (m.type) {
    case 'create-room':
      if (!str(m.gameId, 64)) return null;
      if (m.brand !== undefined && m.brand !== null && !(isObject(m.brand) && str(m.brand.name, 60))) return null;
      return m as ClientMessage;
    case 'reclaim-room':
      return str(m.code, 12) && str(m.token, 64) && typeof m.resume === 'boolean' ? m as ClientMessage : null;
    case 'switch-game': return str(m.gameId, 64) ? m as ClientMessage : null;
    case 'join':
      return str(m.code, 12) && typeof m.name === 'string'
        && (m.color === undefined || str(m.color, 16)) ? m as ClientMessage : null;
    case 'rejoin': return str(m.code, 12) && str(m.token, 64) ? m as ClientMessage : null;
    case 'input': return isObject(m.state) ? m as ClientMessage : null;
    case 'state': return isObject(m.patch) && (m.to === null || typeof m.to === 'string') ? m as ClientMessage : null;
    case 'host': return parseHostAction(m) ? m as ClientMessage : null;
    case 'party': return Array.isArray(m.rows) && m.rows.length <= 16 && m.rows.every(isObject) ? m as ClientMessage : null;
    case 'round-over': return str(m.headline, 200) ? m as ClientMessage : null;
    case 'result':
      return str(m.gameId, 64) && Array.isArray(m.rows) && m.rows.length <= 16
        && m.rows.every((r) => isObject(r) && typeof r.playerId === 'string' && typeof r.rank === 'number' && typeof r.score === 'number')
        ? m as ClientMessage : null;
    case 'set-state':
      if (m.set === null) return m as ClientMessage;
      return isObject(m.set) && Array.isArray(m.set.games) && m.set.games.length <= MAX_SET_GAMES
        && JSON.stringify(m.set).length <= 8_000 ? m as ClientMessage : null;
    case 'brand': return m.brand === null || (isObject(m.brand) && str(m.brand.name, 60)) ? m as ClientMessage : null;
    case 'screen-view': return m.view === 'home' || m.view === 'lobby' || m.view === 'game' ? m as ClientMessage : null;
    case 'leave': case 'start-game': case 'end-game': return m as ClientMessage;
    default: return null;
  }
}

function parseHostAction(m: Record<string, unknown>): HostAction | null {
  const id = (v: unknown) => typeof v === 'string' && v.length <= 32;
  switch (m.action) {
    case 'pick': return typeof m.gameId === 'string' && m.gameId.length <= 64 ? m as unknown as HostAction : null;
    case 'start': case 'end': case 'again': case 'lobby': case 'home': case 'next': case 'stop-set':
      return m as unknown as HostAction;
    case 'set':
      return Array.isArray(m.gameIds) && m.gameIds.length >= 2 && m.gameIds.length <= MAX_SET_GAMES
        && m.gameIds.every((g) => typeof g === 'string' && g.length <= 64) ? m as unknown as HostAction : null;
    case 'nav': return NAV_KEYS.includes(m.key as NavKey) ? m as unknown as HostAction : null;
    case 'kick': case 'transfer': return id(m.playerId) ? m as unknown as HostAction : null;
    case 'lock': case 'teams': return typeof m.on === 'boolean' ? m as unknown as HostAction : null;
    case 'team': return id(m.playerId) && (m.team === 0 || m.team === 1) ? m as unknown as HostAction : null;
    default: return null;
  }
}

class RoomRelay {
  private rooms = new RoomManager();
  constructor(_state: DurableState, private env: Env) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== WS_PATH || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket endpoint', { status: 426, headers: { 'Upgrade': 'websocket' } });
    }
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    server.accept();
    server.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string'
        ? event.data
        : new TextDecoder().decode(event.data as ArrayBuffer);
      const msg = parseClientMessage(raw);
      if (!msg) return;
      try {
        switch (msg.type) {
          case 'create-room': {
            const brand = msg.brand?.name.trim() ? { name: msg.brand.name.trim() } : null;
            const room = this.rooms.createRoom(server, msg.gameId, brand);
            if (room) server.send(JSON.stringify({
              type: 'room-created', code: room.code, lanIp: url.hostname, gameId: room.gameId, screenToken: room.screenToken,
            }));
            break;
          }
          case 'reclaim-room': this.rooms.reclaimRoom(server, msg.code, msg.token, msg.resume, url.hostname); break;
          case 'switch-game': this.rooms.switchGame(server, msg.gameId); break;
          case 'join': this.rooms.join(server, msg.code, msg.name, msg.color); break;
          case 'rejoin': this.rooms.rejoin(server, msg.code, msg.token); break;
          case 'host': this.rooms.hostAction(server, msg); break;
          case 'party': this.rooms.relayParty(server, msg.rows); break;
          case 'round-over': this.rooms.relayRoundOver(server, msg.headline); break;
          case 'result': this.rooms.recordResult(server, msg.gameId, msg.rows); break;
          case 'screen-view': this.rooms.setScreenView(server, msg.view); break;
          case 'set-state': this.rooms.relaySet(server, msg.set); break;
          case 'brand': this.rooms.setBrand(server, msg.brand?.name.trim() ? { name: msg.brand.name.trim() } : null); break;
          case 'leave': this.rooms.disconnect(server, 'left'); break;
          case 'start-game': this.rooms.startGame(server); break;
          case 'end-game': this.rooms.endGame(server); break;
          case 'input': this.rooms.relayInput(server, msg.state); break;
          case 'state': this.rooms.relayState(server, msg.to, msg.patch); break;
        }
      } catch (error) {
        console.error('relay: message failed', msg.type, error);
      }
    });
    server.addEventListener('close', () => this.rooms.disconnect(server));
    server.addEventListener('error', () => this.rooms.disconnect(server));
    return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
  }
}

function redirect(path: string): Response { return Response.redirect(path, 302); }

function mimeForUnity(path: string): string {
  const inner = path.replace(/\.(gz|unityweb)$/i, '');
  if (inner.endsWith('.wasm')) return 'application/wasm';
  if (inner.endsWith('.js')) return 'application/javascript';
  return 'application/octet-stream';
}

async function assetResponse(request: Request, env: Env): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  const path = new URL(request.url).pathname;
  if (!/\.(gz|unityweb)$/i.test(path) || !response.body) return response;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let done = false;
  while (size < 2) {
    const next = await reader.read();
    if (next.done) { done = true; break; }
    chunks.push(next.value);
    size += next.value.length;
  }
  const first = new Uint8Array(Math.min(size, 2));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.length, first.length - offset);
    if (take > 0) first.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset >= first.length) break;
  }
  const headers = new Headers(response.headers);
  headers.set('Content-Type', mimeForUnity(path));
  headers.set('Cache-Control', 'public, max-age=3600');
  if (first[0] === 0x1f && first[1] === 0x8b) headers.set('Content-Encoding', 'gzip');
  const body = new ReadableStream<Uint8Array>({
    start(controller) { for (const chunk of chunks) controller.enqueue(chunk); if (done) controller.close(); },
    async pull(controller) {
      if (done) return;
      const next = await reader.read();
      if (next.done) { done = true; controller.close(); }
      else controller.enqueue(next.value);
    },
    cancel(reason) { return reader.cancel(reason); },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === WS_PATH) {
      const id = env.ROOMS.idFromName('pi-gaming-live-rooms');
      return env.ROOMS.get(id).fetch(request);
    }
    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, lanIp: url.hostname });
    }
    if (url.pathname === '/join') return redirect(new URL('/controller.html', url));
    if (url.pathname.startsWith('/j/')) {
      const code = url.pathname.slice(3).toUpperCase();
      const re = new RegExp('^[' + CODE_ALPHABET + ']{' + CODE_LENGTH + '}$');
      return redirect(new URL(re.test(code) ? '/controller.html?room=' + code : '/controller.html', url));
    }
    if (url.pathname === '/qr') {
      const data = url.searchParams.get('data') ?? '';
      if (!data) return new Response('missing ?data', { status: 400 });
      if (data.length > 4096) return new Response('QR payload too long', { status: 413 });
      try {
        const svg = await QRCode.toString(data, {
          type: 'svg', margin: 1, width: 512, errorCorrectionLevel: 'M',
          color: { dark: '#050912', light: '#f4f8ff' },
        });
        return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
      } catch {
        return new Response('qr error', { status: 500 });
      }
    }
    return assetResponse(request, env);
  },
};

export { RoomRelay as GameRooms };
