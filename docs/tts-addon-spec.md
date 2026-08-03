# SPEC — Optional "Speak the response" TTS add-on for aisolver-chat

**Status:** proposed · **Date:** 2026-08-03 · **Owner:** aisolver-chat harness + aisolver-minds host proxy
**Scope:** an enable-able, feature-flagged text-to-speech add-on that puts a **▶ play** button on assistant
messages and speaks them, using the **host's** stored OpenAI key — the browser never holds the key.

This spec is self-contained and evidence-based. OpenAI facts are quoted from the docs with citations;
aisolver-chat / aisolver-minds facts are cited as `path:line`.

---

## 0. One-paragraph summary

Add a per-message **▶ play** control that appears on **assistant** bubbles when the add-on is enabled. When
clicked, the harness asks its `ChatAdapter` to `speak(text)`; the adapter calls a **host** endpoint that runs
OpenAI `POST /v1/audio/speech` with `model: gpt-4o-mini-tts` using the host's `getServiceKey('openai')`, and
returns audio bytes; the browser plays them via `<audio>` / `AudioContext`. The add-on rides the existing
adapter/feature-flag machinery: a `features.tts` flag (default **off**) plus an **optional** `speak?` adapter
capability that mirrors the existing optional `aiAssist?` capability. When the host does not implement `speak`,
the button is hidden — a graceful no-op, exactly like every other optional affordance in the protocol. It does
**not** touch the persona/minds pipeline: minds contributes only a thin, persona-agnostic key-proxy endpoint.

---

## 1. Part A — OpenAI TTS API audit (evidence)

**Source used:** `https://developers.openai.com/api/docs/guides/text-to-speech` (guide) and
`https://developers.openai.com/api/docs/api-reference/audio/createSpeech` (API reference). The stable
`https://platform.openai.com/docs/api-reference/audio/createSpeech` returned **HTTP 403** to WebFetch
(JS-gated), so the `developers.openai.com` mirror of the same reference was used; both are OpenAI first-party.

### 1.1 Endpoint & auth
- **Endpoint / method:** `POST https://api.openai.com/v1/audio/speech`. (Guide: *"`https://api.openai.com/v1/audio/speech`"* with POST examples.)
- **Auth header:** `Authorization: Bearer $OPENAI_API_KEY`. (Guide, verbatim: *"`Authorization: Bearer $OPENAI_API_KEY`"*.)

### 1.2 Request fields
| Field | Req/Opt | Notes (quoted where possible) |
|---|---|---|
| `model` | **required** | Confirmed model string `gpt-4o-mini-tts` exists (guide confirms the exact string; alternates `tts-1`, `tts-1-hd`). **This spec uses `gpt-4o-mini-tts`.** |
| `input` | **required** | The text to speak. **"The maximum length is 4096 characters."** (API ref.) |
| `voice` | **required** | See voice list below. |
| `response_format` | optional | *"mp3, opus, aac, flac, wav, and pcm"* — **MP3 is the default** (guide: "with MP3 as default"). |
| `speed` | optional | Range **"0.25 to 4.0"**, **"1.0 is the default."** (API ref.) |
| `instructions` | optional | gpt-4o-mini-tts voice control (see 1.5). |
| `stream_format` | optional | Values **`"sse"`** and **`"audio"`**; note **"sse is not supported for tts-1 or tts-1-hd"** (API ref). Realtime streaming is delivered via chunked transfer encoding (guide: *"realtime audio streaming using chunk transfer encoding"*). |

Required set (API ref, verbatim): *"Required: `input`, `model`, and `voice`"*; *"Optional: `instructions`, `response_format`, `speed`, and `stream_format`."*

### 1.3 Confirmed model string
**`gpt-4o-mini-tts`** — the doc confirms this exact string. This is the model the add-on requests.

### 1.4 Voices & formats
- **Voices (gpt-4o-mini-tts, 13):** `alloy, ash, ballad, coral, echo, fable, nova, onyx, sage, shimmer, verse, marin, cedar`. (`tts-1`/`tts-1-hd` support a smaller subset.)
- **Output formats:** `mp3` (default), `opus`, `aac`, `flac`, `wav`, `pcm`.

### 1.5 Play-button-relevant options
- **`instructions`** (gpt-4o-mini-tts only) steers delivery — the doc lists control over *"Accent, Emotional range, Intonation, Impressions, Speed of speech, Tone, Whispering"* (example: *"Speak in a cheerful and positive tone"*). Exposed as an optional host/config field; not required for v1.
- **Streaming vs full-buffer:** both supported. Full-buffer (`stream_format` omitted / non-SSE) returns the whole audio file in the response body; streaming uses chunked transfer / `stream_format: "audio"` for progressive playback.

### 1.6 Limits / pricing
- **Max input:** **4096 characters** (API ref). Drives the chunking rule in §5.4.
- **Pricing / rate limits:** not shown on the fetched pages. Per project policy, **cost is not a constraint** (see aisolver-minds `CLAUDE.md` "Model policy") — noted in §7, not designed against.

---

## 2. Part B — how the harness is wired (repo evidence)

### 2.1 The adapter is the only path to the host
`aisolver-chat` is a Vite/TS React component library. The package **owns rendering**; the `ChatAdapter` **owns
transport + host keys**. Design rule, verbatim: *"the package never names host cache keys"* and delegates to the
host via the adapter (`upstream/src/protocol/adapter.ts:9-14`). The harness therefore **never holds an API key** —
it calls the host through the adapter. This is exactly how the composer "✨ AI Clean" works today via the optional
`aiAssist?` capability (`adapter.ts:296`).

### 2.2 Optional capabilities ARE feature flags
Verbatim (`adapter.ts:12-14`): *"Optional members (marked `?`) are feature FLAGS: absent ⇒ the package hides the
affordance (AI-assist menu, URL previews, inline artifacts, warm-cache, dev chrome)."* So the minimal, idiomatic
seam for TTS is a new **optional** adapter method — present ⇒ the button can show; absent ⇒ hidden no-op. No new
add-on framework is needed; the protocol already has this exact mechanism.

Precedent capability we mirror (`adapter.ts:222,296`):
```ts
export type AiAssistKind = 'clean-chat' | 'clean-whiteboard' | 'build-prompt';
aiAssist?(kind: AiAssistKind, text: string, opts?: AiAssistOptions): Promise<string>;
```

### 2.3 The `features` object (composer precedent)
`V2ChatThread` builds a `features` object for the composer (`upstream/src/ChatThread.tsx:498`):
```ts
features={{ attach: !hideComposerExtras, emoji: !hideComposerExtras, mic: true, handsFree: true, aiAssist: composerAIAssist, mentions: true }}
```
and `composerAIAssist` is an opt-in thread prop, **default off** (`ChatThread.tsx:151,197`). We mirror this: a new
thread-level opt-in prop `tts` (default off) — the bubble-level analogue of `composerAIAssist`. (The composer's
`features` object is composer-scoped; the play button lives on bubbles, so `tts` threads down the bubble path, §4.2.)

### 2.4 Where the ▶ button attaches (assistant bubbles)
Per-message side actions render in the action cluster in `upstream/src/components/MessageBubble.tsx:272-288`,
alongside `ReactionButton` / `ReplyButton` / `CopyButton`. Assistant/other messages are detected by
`isMe = message.sender_id === currentUserId` (`MessageBubble.tsx:66`) — **`!isMe` is the assistant/other side**.
The text to speak is `split.body || message.body`, the exact value `CopyButton` already consumes
(`MessageBubble.tsx:286`). So the play button is a fourth entry in that cluster, gated on `!isMe`.

`MessageActions.tsx` already exports hover-reveal icon buttons in this family (`ReplyButton`, `CopyButton`,
`ReactionButton`) — a new `PlayButton` follows the same shape (`MessageActions.tsx:59,91,137`).

### 2.5 Standalone + host-migratable
The reference adapter (`standalone/reference-adapter.ts`) implements the full protocol over ~4 host functions and
lets **optional affordances default to no-op** (`reference-adapter.ts:24-27,224-239`). `speak` slots in there the
same way (`backend.speak?.(...)` → present lights the UI; absent stays hidden). `mountChat` passes thread props
through untouched (`standalone/mount.tsx:30-39,49-70`), so the `tts` prop rides the existing embed-knob path
(README documents `embedded`, `hideBubbleActions`, `composerAIAssist`, … as pass-through knobs).

---

## 3. Part C — the host key-proxy precedent (aisolver-minds)

- The host **already stores an OpenAI key** and reads it via `getServiceKey('openai')`; it is tested against OpenAI
  today (`src/routes/settings.ts:8-21,152-170` — `POST /api/settings/keys/openai/test` calls
  `https://api.openai.com/v1/embeddings` with `authorization: Bearer ${k.api_key}`). This is the exact call shape
  the TTS proxy reuses, pointed at `/v1/audio/speech`.
- Consumer tool endpoints live under **`POST /api/personas/tools/*`** (`src/routes/memoryServing.ts:105-507`),
  registered by `registerMemoryServingRoutes` and wired through the shared route manifest (`routesFor('host')`,
  `src/host/host.ts:78`). Each is a plain Fastify POST with manual body validation and a structured JSON response
  (see `recall_knowledge`, `memoryServing.ts:193-266`).
- **Auth on the host** (`src/host/host.ts:41-63`): a global `onRequest` hook gates everything outside `/api/v1/*`
  and the public routes. Accepted credentials: `Bearer $MINDS_SERVICE_KEY` (machine/service), a `Bearer hak_*`
  **tenant key** (verified via `verifyTenantKey`, then held to the `hakAllowed` allowlist), or the operator session
  cookie. The **consumer-key** surface is separate: `/api/v1/*` authenticates with per-consumer keys via
  `consumerAuth` (`src/routes/serve.ts:50-56`).

**Consequence for auth choice (§6.3):** an endpoint mounted at `/api/personas/tools/tts` inherits the tenant/service
gate — to let a tenant key reach it, the route must be added to the `hakAllowed` allowlist. An endpoint mounted at
`/api/v1/tts` instead inherits `consumerAuth` (consumer-key). Both are valid; pick per how the embedding host authes
the adapter. See open questions.

---

## 4. Harness design (aisolver-chat, `upstream/src` + `standalone/`)

### 4.1 New adapter capability (`upstream/src/protocol/adapter.ts`)
Add, parallel to `aiAssist?` and near the "Media / speech" block that already houses `transcribe` /`ChatTranscribe`
(`adapter.ts:166-190,287-296`):

```ts
// ── Speech (TTS add-on) ──────────────────────────────────────────────
export interface SpeakOptions {
  chatId?: number;
  messageId?: number;        // lets the host cache/associate audio per message
  voice?: string;            // default resolved host-side; see §5.3
  format?: 'mp3' | 'opus' | 'aac' | 'flac' | 'wav' | 'pcm';  // default 'mp3'
  signal?: AbortSignal;      // Stop button aborts an in-flight speak (mirrors markRead's signal, adapter.ts:269)
}

/** Optional TTS capability. Absent ⇒ the package hides the ▶ play button (risk #8 containment,
 *  same rule as aiAssist/getUrlPreview). Resolves the spoken audio as a Blob; the caller plays it. */
speak?(text: string, opts?: SpeakOptions): Promise<Blob>;
```
Rationale: returning a `Blob` keeps the package transport-agnostic (buffered path, §5.1). A streaming variant is an
optional future addition (§5.2, open question) and does not change this signature's default contract.

### 4.2 Feature flag + button wiring
1. **Thread prop** — add `tts?: boolean` to `V2ChatThreadProps` (default **false**), documented like `composerAIAssist`
   (`ChatThread.tsx:150-151`). Destructure with `tts = false` (`ChatThread.tsx:197`).
2. **Thread it to bubbles** — pass `ttsEnabled={tts && !!adapter.speak}` into `<MessageBubble />`
   (`ChatThread.tsx:288-309`). The double gate (prop **and** capability present) exactly mirrors how composer AI
   assist gates on `composerAIAssist` **and** `adapter.aiAssist?`.
3. **Bubble** — `MessageBubble` accepts `ttsEnabled?: boolean` and, when `ttsEnabled && !isMe`, renders a new
   `PlayButton` as a fourth entry in the action cluster (`MessageBubble.tsx:272-288`), fed
   `text={split.body || message.body}` and `messageId={message.id}`.
4. **PlayButton** (new export in `MessageActions.tsx`, same hover-reveal shape as `CopyButton`,
   `MessageActions.tsx:91-133`): manages `idle | loading | playing` state, calls `adapter.speak(text, {messageId, chatId, signal})`,
   plays the returned Blob, and toggles ▶/⏹.

### 4.3 Playback + per-message audio cache (client)
- Play: `const url = URL.createObjectURL(blob); const audio = new Audio(url); await audio.play();` — revoke on `ended`/stop.
- **Stop/toggle:** a second click (or clicking another message's ▶) calls `audio.pause()` and aborts any in-flight
  `speak` via the `AbortSignal`. Only one message plays at a time (module-level "current player" ref).
- **Cache:** memoize the resolved Blob per `messageId` (a `Map<number, Blob>` in the button's shared hook or a
  react-query entry keyed `['tts', messageId]`) so replaying a message re-uses bytes and makes no second host call.
  Assistant message bodies are immutable once persisted, so the cache never goes stale within a session.

### 4.4 Reference adapter (`standalone/reference-adapter.ts`)
- Extend `ReferenceChatBackend` with an optional `speak?(text, opts): Promise<Blob>`.
- In `createReferenceChatAdapter`, expose `speak: backend.speak ? (t, o) => backend.speak!(t, o) : undefined`
  (present ⇒ capability lit; absent ⇒ omitted ⇒ button hidden — the §2.2 rule). Mirrors the optional-affordance
  pattern already at `reference-adapter.ts:224-239`.
- README no-build example gains one optional line: `speak: function (text, opts) { /* POST your host /tts → audio Blob */ }`.

---

## 5. Request/response contract (harness ↔ host ↔ OpenAI)

### 5.1 Buffered path (v1, recommended)
```
Browser (PlayButton)  ──speak(text,{messageId,voice?,format?})──►  ChatAdapter.speak
ChatAdapter.speak     ──POST {host}/api/personas/tools/tts────────►  Host (aisolver-minds)
   body: { text, persona_key?, voice?, format?, message_id? }
   auth: Bearer <tenant|consumer|service key>   (host-wired; never OpenAI's key)
Host                  ──POST https://api.openai.com/v1/audio/speech► OpenAI
   headers: { Authorization: Bearer <getServiceKey('openai')>, Content-Type: application/json }
   body: { model: 'gpt-4o-mini-tts', input: <text>, voice: <voice|default>, response_format: 'mp3' }
OpenAI  ──audio/mpeg bytes──►  Host  ──(pass-through bytes, Content-Type: audio/mpeg)──►  Adapter → Blob → <audio>
```
- Host returns the raw audio bytes with the matching `Content-Type` (`audio/mpeg` for mp3). Adapter does
  `await res.blob()`.
- **Never** expose the OpenAI key client-side; the browser only ever sees audio bytes.

### 5.2 Streaming path (optional, later)
OpenAI supports chunked/`stream_format: "audio"` streaming (§1.2). The host can proxy the chunked body straight
through; the browser feeds it to a `MediaSource` / `AudioContext` for progressive playback. Deferred to v2 — the
`speak(): Promise<Blob>` signature stays; a `speakStream?()` variant would be added then. See open questions.

### 5.3 Voice / format config
- **Voice:** resolved host-side from an operator setting (e.g. `service_keys`/`app_settings` `tts_voice`, defaulting
  to one of the 13). Harness may pass `opts.voice` to override; host clamps to the known set. Keeping the default
  host-side matches the "host owns key + policy" posture (§3).
- **Format:** `response_format: 'mp3'` (widely `<audio>`-playable, small). `opts.format` may override.
- **instructions/speed:** optional host passthrough (§1.5); off by default in v1.

### 5.4 Input-length limit + chunking
OpenAI caps `input` at **4096 characters** (§1.6). Long assistant replies must be chunked:
- Host splits `text` on sentence/paragraph boundaries into ≤~3500-char segments (headroom under 4096), calls
  `/v1/audio/speech` per segment, and concatenates. For **mp3**, naive byte concatenation of sequential segments
  plays acceptably; for gapless output prefer `pcm`/`wav` concatenation then encode, or return an ordered array of
  segment Blobs the client plays back-to-back (queue in the PlayButton). v1: sentence-boundary split + sequential
  mp3 segments played in order client-side is the simplest correct option.
- Alternatively cap v1 at the first ≤4096 chars and mark truncation — simpler, but degrades long replies. Prefer
  chunking. (Open question: chunk-join strategy.)

### 5.5 Error / no-op fallback
- **Capability absent** (`adapter.speak` undefined): button never renders. No error surface — the §2.2 hide rule.
- **Host key missing** (`getServiceKey('openai')` → null): host returns `400 { ok:false, error:'no OpenAI key stored' }`
  (mirrors `settings.ts:154`). Adapter surfaces a soft failure; PlayButton returns to `idle` with a title tooltip
  ("Speech unavailable"), no thrown UI error — consistent with how other adapter calls swallow network noise
  (e.g. reactions `catch { /* network noise */ }`, `ChatThread.tsx:243`).
- **OpenAI/transport error:** host returns the upstream status + sliced body (the `settings.ts:162-163` idiom);
  PlayButton resets to `idle`. Aborts (Stop) resolve silently.

---

## 6. Host design (aisolver-minds)

### 6.1 New route (thin, persona-agnostic)
Add `registerTtsRoute(app)` in a new `src/routes/ttsServing.ts` (or fold into `memoryServing.ts`), registered via the
shared manifest for the `host` deployable (`routesFor('host')`, `host.ts:78`):

```
POST /api/personas/tools/tts
body: { text: string, voice?: string, format?: string, message_id?: number, persona_key?: string }
```
Handler (mirrors `settings.ts:152-170` exactly, endpoint swapped):
1. `const k = await getServiceKey('openai'); if (!k) return reply.code(400).send({ ok:false, error:'no OpenAI key stored' });`
2. Validate/clamp `voice` to the known 13 (default host setting); `format` to the 6 (default `mp3`); reject empty `text`.
3. Chunk `text` if > ~3500 chars (§5.4).
4. `fetch('https://api.openai.com/v1/audio/speech', { method:'POST', headers:{ authorization:\`Bearer ${k.api_key}\`, 'content-type':'application/json' }, body: JSON.stringify({ model:'gpt-4o-mini-tts', input: <chunk>, voice, response_format: format }), signal: AbortSignal.timeout(30_000) })`.
5. On non-OK: `reply.code(res.status).send({ ok:false, error: (await res.text()).slice(0,200) })`.
6. On OK: stream/`Buffer` the bytes back with `reply.type('audio/mpeg').send(buf)` (single chunk) or return an
   ordered multipart/array for chunked replies (§5.4).

### 6.2 Persona-agnostic
The handler reads **no** persona schema, ledger, knowledge, or character tables. `persona_key` is accepted only as
an **opaque** pass-through label (for logging/analytics parity with the tools family) and is never resolved into the
persona pipeline. `voice`/`format`/`instructions` are TTS config, not persona attributes. This is why the add-on is
"not part of the persona system" (§8).

### 6.3 Auth
Mounting under `/api/personas/tools/tts` inherits the host global gate (`host.ts:42-63`) — service key or session
cookie work immediately; **to admit a `Bearer hak_*` tenant key, add this route to the `hakAllowed` allowlist**
(`host.ts:57`, `tenantKeys.ts`). If consumer-key auth is preferred, mount at `/api/v1/tts` under `consumerAuth`
(`serve.ts:50-56`) instead. Chosen path is an open question (§9); either way the browser presents only the
**host** key, never OpenAI's.

---

## 7. Cost note
`gpt-4o-mini-tts` is billed per audio generated; the fetched docs did not show a price table. **Cost is explicitly
not a constraint for this project** (aisolver-minds `CLAUDE.md` "Model policy": *"Cost is NOT a consideration — ever
… use the best model for the job"*). Client-side per-message caching (§4.3) still avoids redundant regeneration of
the same message — a UX win (instant replay), not a cost lever.

---

## 8. Why it's decoupled (does not touch the persona pipeline)

- **Harness side:** the add-on is a rendering affordance + one optional adapter method. It reuses the exact
  optional-capability = feature-flag mechanism the protocol already defines (`adapter.ts:12-14`), the exact button
  cluster assistant messages already have (`MessageBubble.tsx:272-288`), and the exact "host owns transport/keys"
  rule (`adapter.ts:9`). Zero changes to send/turn/streaming logic, roster, jobs, or the persona-facing wire shapes.
- **Host side:** a single thin proxy that calls `getServiceKey('openai')` + OpenAI `/v1/audio/speech`. It touches
  **no** persona schema, ledger, knowledge, character, life-events, or research code. It neither reads nor mutates
  personas (consistent with the host being read-only over compiled personas, `host.ts:4-6`). `persona_key` is opaque.
- **Migratable:** because the seam is the adapter, any host (the standalone reference adapter, aisolver, or the minds
  host admin) lights the button up simply by implementing `speak`; hosts that don't stay unaffected. The two pieces
  (harness capability, host endpoint) can land in either order (§9 build plan).

---

## 9. Build plan (two independently-landable tracks)

**Track H — harness (aisolver-chat).** Ships behind `features`/prop default-off; inert until a host implements `speak`.
1. `upstream/src/protocol/adapter.ts` — add `SpeakOptions` + optional `speak?()` (§4.1).
2. `upstream/src/components/MessageActions.tsx` — add `PlayButton` (hover-reveal, `idle|loading|playing`, cache hook).
3. `upstream/src/components/MessageBubble.tsx` — accept `ttsEnabled?`; render `PlayButton` in the cluster when `ttsEnabled && !isMe` (§4.2).
4. `upstream/src/ChatThread.tsx` — add `tts?: boolean` prop (default off); pass `ttsEnabled={tts && !!adapter.speak}` to bubbles.
5. `standalone/reference-adapter.ts` — optional `backend.speak?`, expose `speak` when present (§4.4).
6. README — document the `tts` knob + the `speak` backend hook.
7. Verify: `npm run typecheck` and `npm run test:build`; demo mock adapter can stub `speak` returning a canned Blob.

**Track M — host (aisolver-minds).** Independent of Track H.
1. `src/routes/ttsServing.ts` — `registerTtsRoute` + `POST /api/personas/tools/tts` (§6.1); reuse the `settings.ts:152-170` fetch shape.
2. Manifest — register for `host` (`routesFor('host')`).
3. Auth — add to `hakAllowed` if tenant keys must reach it (§6.3), else document service-key/session use.
4. Optional operator setting `tts_voice` (default voice) + `tts_enabled` flag, following the `knowledge_map_enabled` gate idiom (`memoryServing.ts:197-199`).
5. Verify: `npx tsc --noEmit`; a curl against the endpoint with a stored OpenAI key returns `audio/mpeg` bytes.

Because Track H is default-off and Track M is a standalone route, **either can merge first**; the button only appears
once both exist and the host wires `speak` into its adapter.

---

## 10. Open questions

1. **Exact model string** — spec pins `gpt-4o-mini-tts` (doc-confirmed). Confirm no dated/suffixed variant is
   preferred at build time; if the doc string differs, update §1.3/§6.1.
2. **Default voice** — pick one of the 13 (`alloy`? `coral`? `sage`?) as the host default. Operator-overridable.
3. **Stream vs buffer for v1** — spec ships **buffered** (`speak(): Promise<Blob>`); confirm we defer the streaming
   (`stream_format:"audio"` / chunked) path to v2, or want it in v1.
4. **Endpoint path + auth** — `/api/personas/tools/tts` (service/tenant-key, needs `hakAllowed` entry) vs `/api/v1/tts`
   (consumer-key). Decide per how the embedding host authenticates its adapter.
5. **Long-reply chunking join** — sequential mp3 segments played client-side (simplest) vs pcm/wav concat re-encode
   (gapless) vs truncate-at-4096 (degraded). Spec recommends sequential-segment playback.
6. **`instructions`/`speed` exposure** — off in v1; decide whether to surface tone/speed controls (per-persona or
   global) in a later pass. Must stay persona-agnostic if added (config, not persona attribute).
7. **Where the per-message cache lives** — a local `Map` in the PlayButton hook vs a react-query entry
   (`['tts', messageId]`) shared across the thread. Prefer react-query for cross-bubble reuse.
