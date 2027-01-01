import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const STATIC_PRECACHE = [
  '/offline.html',
  '/manifest.webmanifest',
  '/logo.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
];

/** Stamps a content-based version hash and precache list into dist/sw.js after Vite bundles. */
function pwaServiceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'mmrc-pwa-sw',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = resolve(outDir, 'sw.js');
      const htmlPath = resolve(outDir, 'index.html');
      if (!existsSync(swPath) || !existsSync(htmlPath)) return;

      const html = readFileSync(htmlPath, 'utf8');
      const shellAssets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!))];
      const precache = [...STATIC_PRECACHE, ...shellAssets];

      const hash = createHash('sha256');
      hash.update(html);
      for (const file of precache) {
        const diskPath = resolve(outDir, file.slice(1));
        if (existsSync(diskPath)) hash.update(readFileSync(diskPath));
      }
      const version = hash.digest('hex').slice(0, 12);

      const source = readFileSync(swPath, 'utf8');
      const stamped = source
        .replace(/\/\* __SW_VERSION__ \*\/ 'dev'/, JSON.stringify(version))
        .replace(/\/\* __PRECACHE_URLS__ \*\/ \[[\s\S]*?\];/, `${JSON.stringify(precache, null, 2)};`);
      if (stamped === source) throw new Error('Failed to stamp version and precache list into dist/sw.js');
      writeFileSync(swPath, stamped, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pwaServiceWorker()],
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:4000' } },
  build: { target: 'es2022' },
});
