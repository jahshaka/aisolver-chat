# HANDOFF — enabling the TTS "speak the response" add-on in a host app

_For the Claude Code (or engineer) on a host platform that embeds this chat harness (e.g. the main
aisolver server). Everything you need to light up the per-message ▶ play button that speaks assistant
replies. Full design + API evidence: `docs/tts-addon-spec.md`. Worked reference implementation:
aisolver-minds (`src/routes/ttsServing.ts` + `src/routes/chatEmbed.ts` on `main`)._

## What it is
Assistant bubbles get a hover-reveal **▶ play** action (fourth in the reaction/reply/copy cluster). Click →
the harness asks the adapter to `speak(text)` → your host calls OpenAI `POST /v1/audio/speech`
(`model: gpt-4o-mini-tts`) with **your server-side OpenAI key** → audio bytes come back → the browser plays
them. Per-message audio is cached client-side (instant replay); one message plays at a time; a second click
stops. **The browser never sees the key.**

## The three gates (all must be true for the button to appear)
1. **`tts: true`** thread prop (default off) — pass through `mountChat` / `V2ChatThread`.
2. **`adapter.speak` implemented** — the optional capability; absent ⇒ button hidden (no error).
3. **`adapter.speakConfig` (if implemented) reports `{ enabled: true }`** — the host policy probe. Report
   `enabled: false` when your OpenAI key is missing or an operator switch is off, and the button hides
   instead of failing. If you don't implement `speakConfig`, gates 1+2 alone decide (back-compat).

## Host requirements
- **An OpenAI API key stored server-side** (however your platform stores service keys). TTS does not work
  without it — that is exactly what `speakConfig.enabled` must reflect.
- A thin proxy endpoint (~40 lines; copy `aisolver-minds/src/routes/ttsServing.ts`):

```
POST <your-host>/api/…/tts          body: { text, voice?, format?, message_id? }
  → fetch https://api.openai.com/v1/audio/speech
      headers: { authorization: `Bearer <server-side key>`, content-type: application/json }
      body: { model: 'gpt-4o-mini-tts', input: <text≤4096 chars per call>, voice, response_format: 'mp3' }
  → reply with the audio bytes, Content-Type audio/mpeg
GET  <your-host>/api/…/tts/config   → { enabled: <key present && switch on>, voices: [...], default_voice }
```
Notes: OpenAI caps `input` at **4096 chars** — split longer texts on sentence boundaries (≤~3500/segment)
and byte-concatenate the sequential mp3 segments into one body (plays fine in `<audio>`). Clamp `voice` to
the accepted set. Auth on your endpoint = whatever your embed already uses (cookie/bearer) — never OpenAI's.

## Voices (13, gpt-4o-mini-tts)
`alloy, ash, ballad, coral, echo, fable, nova, onyx, sage, shimmer, verse, marin, cedar`
- Host default: your config/setting (minds uses `tts_voice`, falling back to `onyx`).
- Per-mount override: the **`ttsVoice`** thread prop rides into `speak(opts.voice)`; the host clamps
  unknown values. Surface a picker however you like (minds: a dropdown beside the chat that remounts the
  embed with `?voice=`).
- **Per-instance = per-persona:** both `tts` and `ttsVoice` are per-mount props — every mounted instance
  can enable/disable audio and pick its own voice independently, so an "Einstein" chat and a "Hawking"
  chat speak with different voices (minds persists a per-figure voice server-side and remounts the embed
  with it).

## Wiring (mountChat example)
```js
AisolverChat.mountChat(root, {
  adapter: AisolverChat.createReferenceChatAdapter({
    /* …your existing backend… */
    speak: function (text, opts) {
      return fetch('/api/tools/tts', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text, voice: opts && opts.voice, message_id: opts && opts.messageId }),
        signal: opts && opts.signal
      }).then(function (r) { if (!r.ok) throw new Error('tts failed'); return r.blob(); });
    },
    speakConfig: function () {
      return fetch('/api/tools/tts/config', { credentials: 'same-origin' }).then(function (r) { return r.json(); });
    }
  }, { agent: { id: -1, name: 'Assistant' } }),
  chatId: …, currentUser: …,
  tts: true,
  ttsVoice: 'onyx',          // optional; omit for the host default
  hideBubbleActions: false,  // the ▶ lives in the bubble action cluster — don't hide it
});
```

## Gotchas learned the hard way (aisolver-minds rollout)
1. **`hideBubbleActions: true` hides the play button too** — it lives in the same cluster.
2. **Cache-bust your vendored bundle.** If you serve the built `aisolver-chat.iife.js` with any max-age,
   browsers keep the pre-TTS harness and the button "doesn't exist". Append `?v=<content-sha>` to the
   asset URLs (see `chatEmbed.ts` in minds).
3. The button is **hover-reveal** — it appears on mouse-over of an assistant bubble, assistant side only.
4. Failures are soft by design: a failed `speak` resets to idle with a "Speech unavailable" tooltip; a
   failed/absent `speakConfig` probe hides the affordance. Nothing throws into the thread.

## Upgrading a vendored copy of this harness
Rebuild from this repo (`npm run test:build` must be ALL GREEN), copy `dist/aisolver-chat.iife.js` +
`dist/aisolver-chat.css` over your vendored copies, and bump your cache-bust version. The add-on is fully
backward-compatible: hosts that pass no `tts` prop and wire no `speak` see zero change.
