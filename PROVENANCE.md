# Provenance

`upstream/` is a **verbatim copy** of `aisolver-server/packages/chat-ui` taken
2026-07-30 at aisolver-server commit `2ae23260` (COPY, not move — the source
package remains live in aisolver-server with its 12 in-repo mounts).

Rules:

- **Never edit `upstream/` here.** Fixes belong in aisolver-server's package;
  re-sync by rsyncing the package over `upstream/` and updating
  `.upstream-sha` + this date. `git diff upstream/` after a re-sync is the
  upstream changelog.
- Everything standalone lives OUTSIDE `upstream/`: `standalone/` (mount,
  reference adapter, styles, entry), `demo/`, the Vite configs, and
  `tools/smoke-dist.mjs`.
- `standalone/styles.css`'s `@theme` block mirrors `upstream/tokens.css` and
  must be re-checked on every re-sync (the upstream lint gate
  `npm run lint:tokens` guards the token contract).

## Public-release delta (2026-07-30)

One exception to the never-edit rule, applied for the open-source release and
re-applied on every re-sync: provider-specific mentions in upstream comments,
one mock fixture error code, and one settings hint string were generalized
(`ChatThread.tsx`, `mock/mockAdapter.ts`, `protocol/events.ts`,
`hooks/useChatStream.ts`). Grep gate: the repo must contain zero provider-name
mentions before a public push.
