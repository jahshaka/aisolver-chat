# @aisolver/chat-ui

The aisolver agent-chat thread as an importable workspace package behind a
versioned **ChatAdapter / ChatEvent** contract.

Program spec (LAW): `docs/specs/2026-07-21-chat-ui-package-program-spec.md`
(waves W0–W6, all built). **Status: program complete** — the component tree
lives here, all 12 in-repo mounts consume `@aisolver/chat-ui`, the aisolver
adapter implements the contract host-side, and `/dev/chat-harness` runs the
whole thread against the mock adapter with zero network.

```
src/
  index.ts        public surface (import ONLY from here or ./protocol, ./mock)
  protocol/       THE CONTRACT — types + CHAT_PROTOCOL_VERSION (v1)
  ChatThread.tsx  V2ChatThread (alias ChatThread) — the thread component
  components/     bubbles, composer, chips, dialogs, inline artifact/image
  primitives/     SimpleMarkdown, Avatar, Icon, ExternalLink (SD-1 shared)
  hooks/          messages/stream/jobs/mentions/transcribe/uploads/drafts/audio
  context.tsx     ChatAdapterProvider / useChatAdapter (SD-5)
  mock/           createMockChatAdapter — the W6 dev-harness adapter
```

## Contract (protocol v1)

```ts
import { CHAT_PROTOCOL_VERSION, type ChatAdapter, type ChatTurnEvent } from '@aisolver/chat-ui/protocol';
```

- `CHAT_PROTOCOL_VERSION = 1` — the only runtime export. Bumps only on a
  breaking change to the grammar/rejections/roster/adapter members.
- **Binding clauses (ruling D5):**
  1. Clients MUST ignore unknown event kinds (turn and ambient) — new kinds
     are additive within a protocol version.
  2. Servers MUST emit `agent_started` for every agent turn, before any
     `text_delta`.
- Turn grammar: 9 kinds — `agent_started`, `text_delta`, `stream_reset`,
  `skills_active`, `tool_use_start`, `tool_use_complete`, `tool_result`,
  `agent_done`, `error` (`src/protocol/events.ts`). Some wire frames carry
  MORE fields than the typed minimum (`tool_use_start.index`,
  `tool_use_complete.{name,input}`) — consumers must tolerate extras (D5
  spirit; the mock emits the full shapes to prove it).
- Typed send rejections: 409 `compressing` (retryAfter), 429 `rate_limited`
  (capCents/spentCents; module gates ride the same kind), generic `http`
  (`src/protocol/errors.ts`).
- Handle-level terminals beyond the wire (`src/protocol/adapter.ts`):
  `rejected`, `no_responder` (a terminal NON-error — send accepted, nothing
  answers this turn), `transport_error {aborted}`. **TERMINAL CLAUSE:**
  exactly ONE terminal event per handle, nothing after it; adapters
  synthesize one when the wire closes without its own.
- Ambient events (adapter-delivered; the package never owns a socket):
  `chat_message`, `background_job_state`, `jobs_changed`, `chat_cleared`,
  `compression_started|completed|failed`, `resume`, `resume_unavailable`.
- Roster (ruling D3, adapter-supplied): `{ id, name, isAgent, role?, badge? }`
  (`src/protocol/roster.ts`).
- Personas carve-out: `persona_group | board | research` chats deliver
  whole messages via the dispatcher — no turn stream (program spec §1.1).

## Implementing a ChatAdapter

`ChatAdapter` (`src/protocol/adapter.ts`) is the ONLY seam between the thread
and a host. Two reference implementations exist — copy one:

- **aisolver** (`apps/web/src/v2/chat-adapter/`) — real transport: fetch/SSE
  send path, WS + window-event ambient bus, host QueryClient cache coupling.
- **mock** (`src/mock/mockAdapter.ts`) — in-memory fixtures + scripted
  streams; the executable specification of the handle semantics.

Rules an implementation must honor:

1. **`sendTurn` returns a live handle immediately.** Buffer events; late
   subscribers replay the buffer in order. One terminal, then silence.
   `abort()` is the Stop button — two cases per the TERMINAL CLAUSE
   (`protocol/adapter.ts`): mid-stream (turn frames already emitted) the
   server persists the partial and the adapter synthesizes
   `agent_done {message_id, stop_reason: 'stream_closed'}`; PRE-stream
   (nothing emitted yet) it surfaces `transport_error {aborted: true}`.
   Consumers stay silent on both.
2. **Turn-less 200 outcomes map to `no_responder`**, never to an error:
   `no_agents_in_chat`, `routed_to_nobody`, persona dispatcher-owned early
   return, human↔human direct sends.
3. **Roster is adapter-supplied** — the package never fetches members. The
   host owns display-name fallbacks (`name` is never empty).
4. **Optional members are feature flags**: omit `aiAssist`/`getUrlPreview`/
   `getArtifact`/`warmCache`/`devChrome` and the affordance disappears.
   `devChrome` gates tool chips / skill bars / debug traces (defaults false).
5. **Host cache names stay host-side (SD-2).** The package writes only the
   LOCKED keys (`['chat', id, 'messages'|'active-jobs'|'orch-jobs'|'members']`,
   `['my-agents']`, `['stt-config']`, `['url-preview',url]`,
   `['chat-artifact',id]`, `['forward-dialog-chats']`, and
   `['chat-ui','dev-chrome',scopeId]`). Host invalidations (sidebar, unread
   pills) hang off `onMarkedRead` / `onIncomingMessage`.
6. **Adapter-scoped caching:** package query keys whose answer depends on the
   adapter instance (dev-chrome) append a per-instance scope id
   (`context.tsx adapterScopeId`, WeakMap-keyed) — two adapters on one page
   (app + mock harness) can never read each other's cached answers.

## Mounting the thread

The host mounts `<ChatAdapterProvider adapter={…}>` ONCE around its authed
app (aisolver: `App.tsx`) and renders `V2ChatThread` (alias `ChatThread`)
anywhere below it. Per-instance override: the `adapter` PROP nests a fresh
provider around that thread's whole subtree (SD-5) — this is how the dev
harness runs the mock inside the app-provided context.

**STABLE-ADAPTER CONSTRAINT (binding; W5-audit F2):** whether through the
provider or the prop, the adapter must be ONE stable reference for the life
of the mount — `useMemo(() => createAdapter(…), [])`, a module singleton, or
equivalent. A new adapter object per render remounts the nested provider
subtree (the prop path) and re-scopes adapter-keyed caches (`adapterScopeId`
allocates per instance): queries refetch, stream state resets, the composer
draft drops. Never construct an adapter inline in JSX.

Programmatic send: `programmaticChatSend(chatId, body)` drives a mounted
thread exactly like a typed message (per-chatId registry; threads register
on mount). The aisolver adapter keeps the `tw:chat-send` window event as a
permanent compat shim forwarding into it.

## The mock adapter + dev harness (W6)

```ts
import { createMockChatAdapter, MOCK_CHAT_ID, MOCK_USER } from '@aisolver/chat-ui/mock';
```

`createMockChatAdapter()` implements the FULL contract over fixtures: 9
scripted turn scenarios (`primeTurn`: happy / tools / stream_reset / error /
409 / 429 / http / no_responder / transport_error), ambient triggers
(compression cycle, background + orch job pills, incoming message, clear,
resume pair), fixture roster/history/jobs, and a call-log sink (`onEvent`).
Tool frames carry the full wire shapes (`index`/`name`/`input`).

The aisolver harness page is `apps/web/src/pages/DevChatHarnessPage.tsx`,
routed at `/dev/chat-harness` behind two gates: the authed app shell, and
the house env-gate (`/api/version` → `environment === 'dev'`; SD-6 — NOT
`import.meta.env.DEV`, because prod builds are smoke-tested locally). The
route is `React.lazy` so `./mock` never rides the main chunk. Import
`@aisolver/chat-ui/mock` ONLY from lazy dev-gated code.

## Packaging (SD-3)

Ships **TypeScript source** — no build step. `exports` points at `./src/*.ts`
(`.`, `./protocol`, `./mock`); the consuming app (Vite +
`moduleResolution: "bundler"`) transpiles it directly. Not publishable to
npm as-is (irrelevant in-repo). `react`, `react-dom`,
`@tanstack/react-query` are peerDependencies (SD-4): one React, one
QueryClient — the host's.

## Host contract

- **Tokens (ruling D2):** the package ships NO theme. The host defines the
  28-token contract in `tokens.md` and owns dark mode (`.dark` class on
  `<html>`). `tokens.css` is a REFERENCE copy of the aisolver values for
  non-aisolver hosts — the aisolver app never imports it
  (`apps/web/src/index.css` stays the single source of truth).
- **Lint gate (standing):** `pnpm --filter @aisolver/chat-ui lint:tokens` —
  re-derives the used token set from source and fails on any drift between
  source, `tokens.md`, the host theme scopes, and `tokens.css` (the
  phantom-utility failure mode: Tailwind v4 silently drops utilities for
  undefined tokens).
- **Tailwind hosts must scan the package:** aisolver carries
  `@source "../../../packages/chat-ui/src";` in `index.css` (Tailwind v4
  ignores `node_modules`).

## Shim inventory (host-side, SD-1)

- **PERMANENT (4):** `apps/web/src/components/{SimpleMarkdown,Avatar,Icon,
  ExternalLink}.tsx` — one-line re-exports of `src/primitives/*` keeping
  40–100+ host importers (including main-box territory) byte-stable.
  Retirement is a later coordinated cleanup, outside this program.
- **INTERIM (1):** `apps/web/src/v2/components/chat-thread/MessageComposer.tsx`
  — sole importer `components/Whiteboard.tsx` (Karsten ruling 2026-07-22:
  Whiteboard is excluded from the program; a platform-local shared composer
  widget replaces this shim in a post-harness spec, then it is deleted).
- All other W4 transition shims were deleted in W5. Old-path imports in
  `apps/web/src` = exactly the one Whiteboard line (grep-gated).
