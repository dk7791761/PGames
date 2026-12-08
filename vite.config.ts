import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { unityCompressed } from './server/unityStatic';

// The web app is served by Vite in dev and by the Node server (from dist/) in
// prod. Both listen on WEB_PORT so the pairing URL the phone scans is identical
// either way -- see buildJoinUrl() in src/lib/joinUrl.ts.
const WEB_PORT = Number(process.env.PORT ?? 3000);
const API_PORT = Number(process.env.API_PORT ?? 3001);
const api = `http://localhost:${API_PORT}`;

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    {
      // Unity builds in public/ are pre-gzipped; serve them with the header the
      // loader expects. Runs before Vite's own static handler.
      name: 'unity-compressed',
      configureServer(server) {
        server.middlewares.use(unityCompressed(r('./public')));
      },
    },
  ],
  resolve: {
    alias: {
      '@shared': r('./shared'),
      '@games': r('./games'),
      '@ui': r('./src/ui'),
    },
  },
  server: {
    port: WEB_PORT,
    // Never silently move to another port: the pairing URL is built from
    // location.port, and the next port up is the relay's.
    strictPort: true,
    host: true, // phones on the LAN need to reach the dev server
    proxy: {
      '/ws': { target: api, ws: true },
      '/qr': { target: api },
      '/api': { target: api },
      '/j/': { target: api },
      '^/join$': { target: api },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: { screen: r('./index.html'), controller: r('./controller.html'), quiz: r('./quiz.html') },
    },
  },
});
