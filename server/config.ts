const processEnv = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
export const WEB_PORT = Number(processEnv.PORT ?? 3000);
/** In dev the Node server runs behind the Vite dev server, so it binds a
 *  separate port and Vite proxies /ws + /qr to it. In prod it serves dist/
 *  itself on WEB_PORT. */
export const IS_PROD = processEnv.NODE_ENV === 'production';
export const API_PORT = IS_PROD ? WEB_PORT : Number(processEnv.API_PORT ?? 3001);
/** Rooms with no screen attached are dropped after this long. */
export const ROOM_TTL_MS = 60_000;
export const HEARTBEAT_MS = 30_000;
/** The largest frame the socket accepts; anything bigger closes the connection
 *  before it can fill memory. Smaller frames over 16 KB are just ignored. */
export const MAX_PAYLOAD_BYTES = 64 * 1024;
export const MAX_ROOMS = 2_000;
