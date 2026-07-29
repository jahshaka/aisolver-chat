// @aisolver/chat-ui — public surface (W4: the component tree lives here).
//
// Hosts import ONLY from this entry (or './protocol') — the grep gate forbids
// reaching into src/ internals. Three tiers:
//  1. The thread: V2ChatThread (canonical alias ChatThread) + the adapter
//     context (SD-5) + the imperative send handle (§3.4).
//  2. Protocol re-exports (types + CHAT_PROTOCOL_VERSION).
//  3. Shim + test-suite support: the SD-1 shared primitives (their old
//     apps/web paths survive as PERMANENT one-line re-export shims — 40–100+
//     host importers incl. main-box territory stay byte-stable), the composer
//     kept importable for the INTERIM Whiteboard shim (W5 Karsten ruling:
//     Whiteboard is excluded from the consolidation; a platform-local shared
//     composer widget replaces it in a post-harness spec), and the hooks the
//     host-side unit suites (apps/web/src/test/chat-ui/) exercise.
export * from './protocol/index.js';

// — The thread —
export { V2ChatThread, V2ChatThread as ChatThread } from './ChatThread.js';
export type { V2ChatThreadProps, V2ChatThreadProps as ChatThreadProps } from './ChatThread.js';
export type { ChatMessage } from './components/bubbleHelpers.js';
export { ChatAdapterProvider, useChatAdapter } from './context.js';
export { programmaticChatSend, registerProgrammaticChatSend } from './programmaticSend.js';

// — Shim support: shared primitives (SD-1) —
export { Avatar, TeamAvatar, getInitials } from './primitives/Avatar.js';
export { Icon, type IconName } from './primitives/Icon.js';
export { ExternalLink, splitWithUrls } from './primitives/ExternalLink.js';
export { SimpleMarkdown } from './primitives/SimpleMarkdown.js';
export { useWebSpeech, isWebSpeechSupported, type WebSpeechError } from './hooks/useWebSpeech.js';

// — Composer (INTERIM Whiteboard shim) + hooks the host-side unit suites
//   (apps/web/src/test/chat-ui/) import from this public entry —
export { MessageComposer, type ComposerBridge } from './components/MessageComposer.js';
export { useChatStream } from './hooks/useChatStream.js';
export { useChatMessages, type MessagesResponse } from './hooks/useChatMessages.js';
export { useChatJobs } from './hooks/useChatJobs.js';
export { useChatDrafts } from './hooks/useChatDrafts.js';
export { useChatUploads } from './hooks/useChatUploads.js';
