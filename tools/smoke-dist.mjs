// test:build smoke — proves the built artifacts are loadable and export the
// public surface, without a browser:
//   1. dist files exist and are non-trivial;
//   2. the ESM bundle imports cleanly in Node and exports the mount + adapter
//      + protocol surface;
//   3. the IIFE bundle evaluates in a bare function scope (module-system-free)
//      and installs the AisolverChat global with the same surface;
//   4. the CSS contains the token contract and generated utilities.
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const must = (cond, label) => {
  if (!cond) { console.error(`SMOKE FAIL: ${label}`); process.exit(1); }
  console.log(`ok: ${label}`);
};

const esmPath = new URL('../dist/aisolver-chat.js', import.meta.url);
const iifePath = new URL('../dist/aisolver-chat.iife.js', import.meta.url);
const cssPath = new URL('../dist/aisolver-chat.css', import.meta.url);

must((await stat(esmPath)).size > 100_000, 'ESM bundle exists and is substantial');
must((await stat(iifePath)).size > 100_000, 'IIFE bundle exists and is substantial');

const esm = await import(pathToFileURL(esmPath.pathname));
for (const name of ['mountChat', 'createReferenceChatAdapter', 'createMockChatAdapter', 'V2ChatThread', 'ChatAdapterProvider', 'CHAT_PROTOCOL_VERSION', 'MOCK_CHAT_ID', 'MOCK_USER']) {
  must(name in esm, `ESM exports ${name}`);
}
must(esm.CHAT_PROTOCOL_VERSION === 1, 'protocol version pins v1');

// IIFE: evaluate with a minimal window/document stand-in (no rendering).
const iifeSrc = await readFile(iifePath, 'utf8');
const sandbox = { window: {}, document: { createElement: () => ({ style: {} }), documentElement: { classList: { add() {}, remove() {} } } }, navigator: { userAgent: 'smoke' } };
const fn = new Function('window', 'document', 'navigator', 'self', 'globalThis', `${iifeSrc}; return typeof AisolverChat !== 'undefined' ? AisolverChat : window.AisolverChat;`);
let iifeGlobal;
try {
  iifeGlobal = fn(sandbox.window, sandbox.document, sandbox.navigator, sandbox.window, sandbox.window);
} catch (e) {
  console.error('SMOKE FAIL: IIFE evaluation threw:', e.message);
  process.exit(1);
}
must(iifeGlobal && typeof iifeGlobal.mountChat === 'function', 'IIFE installs AisolverChat.mountChat');
must(typeof iifeGlobal.createMockChatAdapter === 'function', 'IIFE exposes the mock adapter');

const css = await readFile(cssPath, 'utf8');
must(css.includes('--color-ink-mute'), 'CSS carries the token contract');
must(css.includes('.dark'), 'CSS carries the dark overrides');
must(/text-ink-mute|\.text-ink-mute/.test(css), 'CSS carries generated utilities');

console.log('\nsmoke: ALL GREEN');
