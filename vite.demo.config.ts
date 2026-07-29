// aisolver-chat — DEMO/dev-harness config. `npm run demo` serves demo/ against the
// package SOURCE (fast iteration); `npm run demo:preview` after `npm run build`
// serves the same page plus dist.html, which loads the BUILT IIFE bundle — the
// no-build-host integration test.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: r('./demo'),
  // dist/ served at the web root so dist.html (the no-build-host test) fetches the
  // real built assets by plain URL in both dev and preview.
  publicDir: r('./dist'),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@aisolver/chat-ui/protocol': r('./upstream/src/protocol/index.ts'),
      '@aisolver/chat-ui/mock': r('./upstream/src/mock/index.ts'),
      '@aisolver/chat-ui': r('./upstream/src/index.ts'),
    },
  },
  server: { port: 5199 },
  preview: { port: 5199 },
  build: { outDir: r('./demo-dist') },
});
