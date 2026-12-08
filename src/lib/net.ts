// Typed WebSocket client shared by the screen and the phone.
//
// Reconnects with backoff, queues sends made before the socket opens, and
// narrows incoming frames to ServerMessage so handlers get real types.

import { WS_PATH, type ClientMessage, type ServerMessage } from '@shared/protocol';

export type ConnectionStatus = 'connecting' | 'open' | 'closed';

type Handler<T extends ServerMessage['type']> =
  (msg: Extract<ServerMessage, { type: T }>) => void;

export interface Connection {
  send(msg: ClientMessage): void;
  on<T extends ServerMessage['type']>(type: T, fn: Handler<T>): () => void;
  onStatus(fn: (status: ConnectionStatus) => void): () => void;
  get status(): ConnectionStatus;
  close(): void;
}

const MAX_BACKOFF_MS = 8000;
/** Sends kept while the socket is down; older ones give way. */
const MAX_QUEUE = 256;

export function connect(): Connection {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}${WS_PATH}`;

  const handlers = new Map<string, Set<(msg: ServerMessage) => void>>();
  const statusWatchers = new Set<(s: ConnectionStatus) => void>();
  let socket: WebSocket | null = null;
  let queue: string[] = [];
  let attempt = 0;
  let manualClose = false;
  let status: ConnectionStatus = 'connecting';

  function setStatus(next: ConnectionStatus): void {
    if (status === next) return;
    status = next;
    statusWatchers.forEach((fn) => fn(next));
  }

  function open(): void {
    socket = new WebSocket(url);
    setStatus('connecting');

    socket.addEventListener('open', () => {
      attempt = 0;
      setStatus('open');
      queue.forEach((raw) => socket?.send(raw));
      queue = [];
    });

    socket.addEventListener('message', (event) => {
      let msg: ServerMessage;
      try { msg = JSON.parse(event.data as string) as ServerMessage; } catch { return; }
      handlers.get(msg.type)?.forEach((fn) => fn(msg));
    });

    socket.addEventListener('close', () => {
      setStatus('closed');
      if (manualClose) return;
      // Exponential backoff so a server restart does not get hammered.
      const delay = Math.min(MAX_BACKOFF_MS, 400 * 2 ** attempt++);
      setTimeout(open, delay);
    });

    socket.addEventListener('error', () => socket?.close());
  }

  open();

  return {
    send(msg) {
      const raw = JSON.stringify(msg);
      if (socket?.readyState === WebSocket.OPEN) socket.send(raw);
      // Controller input is only true of the moment: replaying it after a drop
      // would fire presses nobody is making now.
      else if (msg.type !== 'input') {
        queue.push(raw);
        if (queue.length > MAX_QUEUE) queue.shift();
      }
    },
    on(type, fn) {
      let set = handlers.get(type);
      if (!set) { set = new Set(); handlers.set(type, set); }
      set.add(fn as (msg: ServerMessage) => void);
      return () => { set?.delete(fn as (msg: ServerMessage) => void); };
    },
    onStatus(fn) {
      statusWatchers.add(fn);
      fn(status);
      return () => { statusWatchers.delete(fn); };
    },
    get status() { return status; },
    close() { manualClose = true; socket?.close(); },
  };
}

/** True when the page was opened on this machine or a LAN address, i.e. the
 *  phone cannot reach the host the browser is using. */
function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

/** Origin a phone should use to reach this server. Deployed on a public domain
 *  (e.g. Railway) that is simply the page's own origin. Locally the phone cannot
 *  reach `localhost`, so swap in the server's LAN address while keeping the port
 *  the browser is already on -- the Vite port in dev, the Node port in prod. */
export function phoneOrigin(lanIp: string): string {
  if (!isLocalHost(location.hostname)) return location.origin;
  const port = location.port ? `:${location.port}` : '';
  return `${location.protocol}//${lanIp}${port}`;
}

/** The pairing link the QR encodes. The short /j/ form makes a smaller,
 *  easier-to-scan code; the server redirects it to the phone page. */
export function buildJoinUrl(lanIp: string, code: string): string {
  return `${phoneOrigin(lanIp)}/j/${code}`;
}
