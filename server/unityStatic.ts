// Serves Unity WebGL build files that are pre-compressed on disk
// (`*.gz`, `*.unityweb`) with `Content-Encoding: gzip` and the Content-Type of
// the file underneath. Unity's loader needs that header: without it the
// water-sort build refuses to start, and builds that ship a JS decompression
// fallback start slower and warn in the console.
//
// Plain connect-style middleware so the same function sits in front of Vite's
// public/ in dev (vite.config.ts) and express.static(dist) in prod.

import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const COMPRESSED = /\.(gz|unityweb)$/;

function innerType(file: string): string {
  const base = file.replace(COMPRESSED, '');
  if (base.endsWith('.wasm')) return 'application/wasm';
  if (base.endsWith('.js')) return 'application/javascript';
  return 'application/octet-stream';
}

/** Is the file gzip? `.unityweb` can also be brotli or uncompressed, so sniff it. */
function isGzip(file: string): boolean {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    return head[0] === 0x1f && head[1] === 0x8b;
  } finally {
    fs.closeSync(fd);
  }
}

export function unityCompressed(root: string) {
  const base = path.resolve(root);
  return (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const pathname = decodeURIComponent((req.url ?? '').split('?', 1)[0]!);
    if (!COMPRESSED.test(pathname) || (req.method !== 'GET' && req.method !== 'HEAD')) return next();

    const file = path.join(base, pathname);
    if (!file.startsWith(base + path.sep)) return next();

    let stat: fs.Stats;
    try { stat = fs.statSync(file); } catch { return next(); }
    if (!stat.isFile()) return next();

    res.setHeader('Content-Type', innerType(file));
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (isGzip(file)) res.setHeader('Content-Encoding', 'gzip');
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  };
}
