// aisolver-chat — LIBRARY build. One entry (standalone/index.ts) → dist/:
//   aisolver-chat.js   (ESM — bundler hosts: `import { mountChat } from 'aisolver-chat'`)
//   aisolver-chat.iife.js (IIFE global `AisolverChat` — no-build hosts load a <script> tag;
//                          this is the minds-admin / template-literal-page path)
//   aisolver-chat.css  (Tailwind v4 utilities generated from the upstream markup + the
//                       28-token contract from upstream/tokens.css — see standalone/styles.css)
// React, react-dom, and @tanstack/react-query are BUNDLED (no externals): the whole point
// of this build is hosts with no npm graph. Bundler hosts that already ship React should
// import './source' and treat those as peers instead.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The verbatim upstream copy imports nothing by package name, but the standalone shell
  // and demo import the SAME specifier aisolver's app uses, so upstream diffs stay mergeable.
  resolve: {
    alias: {
      '@aisolver/chat-ui/protocol': r('./upstream/src/protocol/index.ts'),
      '@aisolver/chat-ui/mock': r('./upstream/src/mock/index.ts'),
      '@aisolver/chat-ui': r('./upstream/src/index.ts'),
    },
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    lib: {
      entry: r('./standalone/index.ts'),
      name: 'AisolverChat',
      formats: ['es', 'iife'],
      fileName: (format) => (format === 'iife' ? 'aisolver-chat.iife.js' : 'aisolver-chat.js'),
      cssFileName: 'aisolver-chat',
    },
    sourcemap: true,
    outDir: 'dist',
  },
});
