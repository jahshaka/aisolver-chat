# aisolver-chat

The aisolver chat surface (`@aisolver/chat-ui`) as a **standalone, embeddable
library** — React, react-dom, and react-query bundled in, tokens CSS included —
so hosts with no build step (server-rendered admin pages, other apps) can mount
the full chat thread with a script tag and one call.

- `upstream/` — verbatim copy of the source package (see `PROVENANCE.md`;
  never edited here). Its README documents the ChatAdapter protocol (v1).
- `standalone/` — the shell this repo adds: `mountChat`, the **general
  reference adapter**, the tokens stylesheet, the library entry.
- `demo/` — the mock-adapter harness (zero network) in two forms: source dev
  page and `dist.html`, which loads the **built** IIFE bundle exactly the way
  a no-build host would.

## Build & test

```bash
npm install
npm run test:build     # typecheck → vite build → dist smoke (exports, IIFE global, CSS tokens)
npm run demo           # dev harness at :5199 against the mock adapter (source)
npm run build && npm run demo:preview   # then open /dist.html — the built-bundle test
```

`dist/` after a build:

| File | Use |
|---|---|
| `aisolver-chat.iife.js` | `<script>` tag → global `AisolverChat` (no-build hosts) |
| `aisolver-chat.js` | ESM import for bundler-less modern hosts (`type="module"`) |
| `aisolver-chat.css` | tokens + generated utilities (+ `.dark` theme via a class on `<html>`) |

## Embedding (no-build host)

```html
<link rel="stylesheet" href="/static/aisolver-chat.css" />
<div id="chat"></div>
<script src="/static/aisolver-chat.iife.js"></script>
<script>
  var adapter = AisolverChat.createReferenceChatAdapter({
    fetchMessages: function (chatId) { /* GET your transcript → {messages, has_more} */ },
    sendMessage:   function (chatId, body, opts) { /* POST your send → {kind:'reply', text} | {kind:'ask', questions} | {kind:'none'} */ },
    roster:        function (chatId) { /* → {participants, mentionables} */ },
  }, { agent: { id: -1, name: 'Persona' } });
  AisolverChat.mountChat(document.getElementById('chat'), {
    adapter: adapter, chatId: 1,
    currentUser: { id: 1, email: 'operator@host', name: 'Operator' },
    embedded: true,
  });
</script>
```

The **reference adapter** (`standalone/reference-adapter.ts`) is the general
integration template: it implements the full protocol-v1 contract (terminal
clause, late-subscriber replay, `agent_started`-first, the whole-message
non-streaming turn shape) over ~3 host functions. Hosts with richer backends
(reactions, uploads, jobs, streaming) implement `ChatAdapter` directly — see
`upstream/README.md` and aisolver's own adapter for the full-featured example.

Embed knobs are `V2ChatThread` props (the same ones aisolver's BI right column
uses): `embedded`, `hideBubbleActions`, `hideComposerExtras`, `composerRows`,
`composerAIAssist`, `tts` (with a backend `speak` hook — the host resolves text to an audio Blob; the ▶ play button appears on assistant bubbles only when both are present, and, if a `speakConfig` policy hook is also provided, only when the host reports `{enabled:true}` — i.e. its speech key is actually configured), … — pass them through `mountChat`.

## Streaming hosts — the SSE turn transport

Hosts whose turn route streams server-sent events don't implement the
lifecycle plumbing themselves: `createSseTurnTransport` is the protocol's
streaming transport as a factory. Supply the request shape, override the
reference adapter's buffered `sendTurn`, done — terminal-clause enforcement,
verbatim frame forwarding (`stream_reset`, `skills_active`, `tool_*` all pass
through), silent-close synthesis, 409→`turn_in_progress` rejection mapping,
stop-as-view-detach, and late-subscriber replay all come with it.

```js
var adapter = AisolverChat.createReferenceChatAdapter(backend, { agent: agent });
adapter.sendTurn = AisolverChat.createSseTurnTransport({
  request: function (chatId, body) {
    return {
      url: '/api/chat/sessions/' + chatId + '/turn',
      init: { method: 'POST', credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: body }) },
    };
  },
});
```

Wire contract: `event:` = the lifecycle kind, `data:` = its JSON payload,
frames separated by a blank line, one terminal event per turn (a stream that
closes silently is synthesized into one).

## Embedding notes (learned from live integrations)

- **CSS isolation.** The stylesheet carries Tailwind preflight — `<link>`ing
  it into an existing page restyles the whole page. Embed hosts with their own
  chrome should mount in a same-origin IFRAME (session cookies still ride) and
  put the `<link>` there. A preflight-scoped build is possible future work;
  until then the iframe is the supported pattern.
- **Cache-bust the bundle.** If you serve the IIFE with a max-age, append a
  content hash to the URL (`aisolver-chat.iife.js?v=<sha8>`) — a redeploy
  otherwise leaves browsers on the old harness for the cache lifetime
  (observed live: a new feature's button silently missing for an hour).
- **Read-only mounts are legal.** `sendMessage`/`sendTurn` may reject with an
  explanatory error (e.g. a transcript viewer for a multi-agent deliberation);
  the thread renders history and the roster normally.
- **Theming.** Prefer `mountChat({ theme })` / `handle.setTheme()` over
  toggling the `.dark` class yourself — the class convention works but is the
  implementation, not the interface.

## Consuming this library — wrap it, don't fork it

This package is a **generic agentic chat harness**: it owns the conversation
surface and the adapter protocol, and NOTHING about your domain. The intended
shape for every consumer:

1. **Vendor built artifacts from `dist/`** (or import the package) — never
   copy sources into your app, never patch the bundle.
2. **All your plumbing lives in YOUR adapter/backend** — transport, auth,
   domain message mapping, custom capabilities like TTS voice selection.
   If you can't express something through `ChatAdapter` + mount props, that
   is a library gap, not an invitation to hack around it.
3. **Record provenance when you vendor** — the commit you built from, next to
   the artifacts — so drift is auditable (`vendor/chat-ui/PROVENANCE` in the
   minds repo is the pattern).
4. **Upstream your needs.** Generic capability gaps become features HERE
   (authored, versioned, released to every consumer); app-specific needs stay
   in your app. When in doubt, open the question before building — the
   library grows as a technology only if integrations feed it.
