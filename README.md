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
