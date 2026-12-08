// Express (static + QR) and the WebSocket relay. In dev this runs on API_PORT
// behind the Vite dev server; in prod it serves the built dist/ on WEB_PORT.

import express from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { WebSocketServer, type WebSocket } from 'ws';
import { API_PORT, HEARTBEAT_MS, IS_PROD, MAX_PAYLOAD_BYTES, WEB_PORT } from './config.js';
import { RoomManager } from './rooms.js';
import { unityCompressed } from './unityStatic.js';
import { CODE_ALPHABET, CODE_LENGTH, MAX_SET_GAMES, NAV_KEYS, WS_PATH, type ClientMessage, type HostAction, type NavKey } from '../shared/protocol.js';

const root = path.dirname(fileURLToPath(new URL('.', import.meta.url)));

/** The phone has to reach this machine directly, so pairing links carry the LAN
 *  address rather than localhost. Prefers a private-range IPv4. */
export function getLanIp(): string {
  const candidates: string[] = [];
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const net of iface ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      candidates.push(net.address);
    }
  }
  const priv = candidates.find((a) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a));
  return priv ?? candidates[0] ?? 'localhost';
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parse and shape-check one client frame; anything malformed is dropped. */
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
      return str(m.code, 12) && str(m.token, 64) && typeof m.resume === 'boolean' ? (m as ClientMessage) : null;
    case 'switch-game':
      return str(m.gameId, 64) ? (m as ClientMessage) : null;
    case 'join':
      return str(m.code, 12) && typeof m.name === 'string'
        && (m.color === undefined || str(m.color, 16)) ? (m as ClientMessage) : null;
    case 'rejoin':
      return str(m.code, 12) && str(m.token, 64) ? (m as ClientMessage) : null;
    case 'input':
      return isObject(m.state) ? (m as ClientMessage) : null;
    case 'state':
      return isObject(m.patch) && (m.to === null || typeof m.to === 'string') ? (m as ClientMessage) : null;
    case 'host':
      return parseHostAction(m) ? (m as ClientMessage) : null;
    case 'party':
      return Array.isArray(m.rows) && m.rows.length <= 16 && m.rows.every(isObject) ? (m as ClientMessage) : null;
    case 'round-over':
      return str(m.headline, 200) ? (m as ClientMessage) : null;
    case 'result':
      return str(m.gameId, 64) && Array.isArray(m.rows) && m.rows.length <= 16
        && m.rows.every((r) => isObject(r) && typeof r.playerId === 'string' && typeof r.rank === 'number' && typeof r.score === 'number')
        ? (m as ClientMessage) : null;
    case 'set-state':
      if (m.set === null) return m as ClientMessage;
      return isObject(m.set) && Array.isArray(m.set.games) && m.set.games.length <= MAX_SET_GAMES
        && JSON.stringify(m.set).length <= 8_000 ? (m as ClientMessage) : null;
    case 'brand':
      return m.brand === null || (isObject(m.brand) && str(m.brand.name, 60)) ? (m as ClientMessage) : null;
    case 'screen-view':
      return m.view === 'home' || m.view === 'lobby' || m.view === 'game' ? (m as ClientMessage) : null;
    case 'leave':
    case 'start-game':
    case 'end-game':
      return m as ClientMessage;
    default:
      return null;
  }
}

function parseHostAction(m: Record<string, unknown>): HostAction | null {
  const id = (v: unknown) => typeof v === 'string' && v.length <= 32;
  switch (m.action) {
    case 'pick': return typeof m.gameId === 'string' && m.gameId.length <= 64 ? (m as unknown as HostAction) : null;
    case 'start': case 'end': case 'again': case 'lobby': case 'home': case 'next': case 'stop-set':
      return m as unknown as HostAction;
    case 'set':
      return Array.isArray(m.gameIds) && m.gameIds.length >= 2 && m.gameIds.length <= MAX_SET_GAMES
        && m.gameIds.every((g) => typeof g === 'string' && g.length <= 64) ? (m as unknown as HostAction) : null;
    case 'nav': return NAV_KEYS.includes(m.key as NavKey) ? (m as unknown as HostAction) : null;
    case 'kick': case 'transfer': return id(m.playerId) ? (m as unknown as HostAction) : null;
    case 'lock': case 'teams': return typeof m.on === 'boolean' ? (m as unknown as HostAction) : null;
    case 'team': return id(m.playerId) && (m.team === 0 || m.team === 1) ? (m as unknown as HostAction) : null;
    default: return null;
  }
}

const app = express();

app.get('/api/health', (_req, res) => { res.json({ ok: true, lanIp: getLanIp() }); });

/* ---- short join links: /j/ABC123 opens the phone page with the code filled in */
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
app.get('/j/:code', (req, res) => {
  const code = req.params.code.toUpperCase();
  res.redirect(302, CODE_RE.test(code) ? `/controller.html?room=${code}` : '/controller.html');
});
app.get('/join', (_req, res) => { res.redirect(302, '/controller.html'); });

// QR for the pairing link. Rendered server-side so the screen stays dependency-free.
app.get('/qr', async (req, res) => {
  const data = typeof req.query.data === 'string' ? req.query.data : '';
  if (!data) { res.status(400).send('missing ?data'); return; }
  try {
    const png = await QRCode.toBuffer(data, {
      margin: 1,
      width: 512,
      errorCorrectionLevel: 'M',
      color: { dark: '#050912', light: '#f4f8ff' },
    });
    res.type('png').set('Cache-Control', 'public, max-age=300').send(png);
  } catch {
    res.status(500).send('qr error');
  }
});


if (IS_PROD) {
  const dist = path.join(root, 'dist');
  app.use(unityCompressed(dist));
  app.use(express.static(dist, { index: false }));
  app.get('/controller.html', (_req, res) => { res.sendFile(path.join(dist, 'controller.html')); });
  app.get('/quiz.html', (_req, res) => { res.sendFile(path.join(dist, 'quiz.html')); });
  app.get('*', (_req, res) => { res.sendFile(path.join(dist, 'index.html')); });
}

const server = http.createServer(app);

// The relay runs `noServer: true` behind one `upgrade` listener that only
// accepts WS_PATH -- if another socket server is ever added, route it there
// too: two WebSocketServers attached to the same http.Server via
// `{ server, path }` were observed corrupting each other's frames. perMessageDeflate is also off: these are tiny
// JSON frames, compression buys nothing, and it's one less thing for Vite's
// dev WS proxy to get wrong relaying the extension negotiation.
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MAX_PAYLOAD_BYTES });
const rooms = new RoomManager();

server.on('upgrade', (req, socket, head) => {
  const pathname = req.url ? new URL(req.url, 'http://localhost').pathname : '';
  if (pathname !== WS_PATH) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

/** Sockets that missed a ping round are assumed dead -- phones that sleep or
 *  walk out of Wi-Fi range never send a close frame. */
const alive = new WeakSet<WebSocket>();

wss.on('connection', (socket) => {
  alive.add(socket);
  socket.on('pong', () => alive.add(socket));

  socket.on('message', (raw) => {
    const msg = parseClientMessage(raw.toString());
    if (!msg) return;
    // A bad message must never take the relay down with every room on it.
    try {
      switch (msg.type) {
        case 'create-room': {
          const brand = msg.brand?.name.trim() ? { name: msg.brand.name.trim() } : null;
          const room = rooms.createRoom(socket, msg.gameId, brand);
          if (!room) break;
          socket.send(JSON.stringify({
            type: 'room-created', code: room.code, lanIp: getLanIp(), gameId: room.gameId, screenToken: room.screenToken,
          }));
          break;
        }
        case 'reclaim-room': rooms.reclaimRoom(socket, msg.code, msg.token, msg.resume, getLanIp()); break;
        case 'switch-game': rooms.switchGame(socket, msg.gameId); break;
        case 'join':        rooms.join(socket, msg.code, msg.name, msg.color); break;
        case 'rejoin':      rooms.rejoin(socket, msg.code, msg.token); break;
        case 'host':        rooms.hostAction(socket, msg); break;
        case 'party':       rooms.relayParty(socket, msg.rows); break;
        case 'round-over':  rooms.relayRoundOver(socket, msg.headline); break;
        case 'result':      rooms.recordResult(socket, msg.gameId, msg.rows); break;
        case 'screen-view': rooms.setScreenView(socket, msg.view); break;
        case 'set-state':   rooms.relaySet(socket, msg.set); break;
        case 'brand':       rooms.setBrand(socket, msg.brand?.name.trim() ? { name: msg.brand.name.trim() } : null); break;
        case 'leave':       rooms.disconnect(socket, 'left'); break;
        case 'start-game':  rooms.startGame(socket); break;
        case 'end-game':    rooms.endGame(socket); break;
        case 'input':       rooms.relayInput(socket, msg.state); break;
        case 'state':       rooms.relayState(socket, msg.to, msg.patch); break;
      }
    } catch (err) {
      console.error('relay: message failed', msg.type, err);
    }
  });

  socket.on('close', () => rooms.disconnect(socket));
  socket.on('error', () => rooms.disconnect(socket));
});

const heartbeat = setInterval(() => {
  for (const socket of wss.clients) {
    if (!alive.has(socket)) { socket.terminate(); continue; }
    alive.delete(socket);
    socket.ping();
  }
}, HEARTBEAT_MS);
wss.on('close', () => clearInterval(heartbeat));

server.listen(API_PORT, () => {
  const url = `http://${getLanIp()}:${WEB_PORT}`;
  if (IS_PROD) {
    console.log(`\n  Sidekick  >  open on the big screen:  ${url}`);
  } else {
    console.log(`\n  Sidekick relay  >  :${API_PORT}   (web dev server on :${WEB_PORT})`);
  }
  console.log('  Phones must be on the same Wi-Fi to scan and join.\n');
});
