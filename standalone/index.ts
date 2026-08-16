/**
 * aisolver-chat — the standalone library entry (what dist/ bundles).
 *
 * Three tiers:
 *  1. mountChat — the no-build host surface (React root + providers included).
 *  2. The full upstream public surface re-exported (components, protocol,
 *     hooks) for bundler hosts importing this package as source.
 *  3. The general reference adapter + the upstream mock adapter, so a host
 *     can integrate (reference) and demo/test (mock) without touching
 *     aisolver's own adapter code.
 */
// The stylesheet rides the build: Vite emits it as dist/aisolver-chat.css
// (Tailwind utilities generated from the upstream markup + the token contract).
// Script-tag hosts still add the <link> themselves — JS never injects styles.
import './styles.css';

export { mountChat, type MountChatOptions, type MountedChat, type ChatTheme } from './mount.js';
export {
  createReferenceChatAdapter,
  type ReferenceChatBackend,
  type ReferenceSendResult,
  type ReferenceAdapterOptions,
} from './reference-adapter.js';
export {
  createSseTurnTransport,
  type SseTurnRequest,
  type SseTurnTransportOptions,
} from './sse-transport.js';

// The upstream surface, verbatim (components + protocol + shim exports).
export * from '@aisolver/chat-ui';

// The mock adapter — the zero-network dev/test harness.
export { createMockChatAdapter, MOCK_CHAT_ID, MOCK_USER } from '@aisolver/chat-ui/mock';
