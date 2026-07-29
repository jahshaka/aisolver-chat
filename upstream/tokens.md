# @aisolver/chat-ui — the token contract (ruling D2)

**The package ships NO theme.** The host application defines every design
token below (Tailwind v4 `@theme`, or plain CSS custom properties plus
matching utilities), owns dark mode (class cascade on `<html>`), and — for
Tailwind hosts — must `@source`-scan this package's `src/` (Tailwind v4
ignores `node_modules`; W4 adds the line to the aisolver host).

This table is machine-checked: `pnpm --filter @aisolver/chat-ui lint:tokens`
(`tools/check-tokens.mjs`, program spec §5.2) re-derives the used set from
source on every run and fails when this table, the host theme
(`apps/web/src/index.css`), or the reference `tokens.css` drifts from it.
Do not hand-extend the table — add real usage first, then update the row
the checker demands.

## Scopes

The aisolver host defines tokens in three scopes, and `.theme-light` must
be kept in sync with `@theme` by hand (index.css's own rule):

| Scope | index.css block | Meaning |
|---|---|---|
| `base` | `@theme` | Light values; the source of truth. Generates the Tailwind utilities. |
| `dark` | `.dark` | Dark overrides, activated by the `.dark` class on `<html>`. |
| `light` | `.theme-light` | Escape hatch that forces a subtree light under `.dark` (admin shell). |

Non-aisolver hosts: implement `base` + `dark` (see `tokens.css` for
reference values); the `light` escape hatch is aisolver-specific.

## The contract (28 tokens; extracted 2026-07-22, W4 re-point removed the two brand-200/400 phantoms — see below)

| Token | Required scopes | Notes |
|---|---|---|
| `--color-accent` | base, dark, light | Primary accent; own-message bubbles, CTAs, focus rings |
| `--color-accent-soft` | base, dark, light | Tinted accent fills (chips, hover states) |
| `--color-accent-ink` | base, dark, light | Accent-colored text on soft fills |
| `--color-accent-danger` | base, dark, light | Destructive text/borders (legacy alias of danger) |
| `--color-accent-done` | base, dark, light | Job-done states (legacy alias of ok family) |
| `--color-accent-success` | base, dark, light | Success pills (BackgroundJobPill) — the ex-phantom this gate guards |
| `--color-ink` | base, dark, light | Primary text |
| `--color-ink-soft` | base, dark, light | Secondary text |
| `--color-ink-mute` | base, dark, light | Muted text (timestamps, placeholders) |
| `--color-ink-faint` | base, dark, light | Faintest text tier |
| `--color-line` | base, dark, light | Default borders |
| `--color-line-soft` | base, dark, light | Softer borders / dividers |
| `--color-line-strong` | base, dark, light | Emphasized borders |
| `--color-surface` | base, dark, light | Card/bubble surface |
| `--color-bg` | base, dark, light | Page background |
| `--color-bg-2` | base, dark, light | Inset background (code, composer wells) |
| `--color-bg-3` | base, dark, light | Selected-row background |
| `--color-ok` | base, dark, light | Success solid (via `var(--color-ok)` in MessageBubble) |
| `--color-ok-soft` | base, dark, light | Success tint fills |
| `--color-danger` | base, dark, light | Danger solid (borders, record button) |
| `--color-danger-soft` | base, dark, light | Danger tint fills |
| `--color-av-purple` | base, dark | Agent swatch; `var()`-only use (schedule markers, MessageBubble). NOT re-declared in `.theme-light` today — under the admin light escape hatch it keeps its dark value (pre-existing; documented, not contracted) |
| `--color-brand-50` | base, dark, light | Legacy brand ramp (InlineArtifact chip fill) |
| `--color-brand-100` | base, dark, light | Legacy brand ramp (InlineArtifact hover fill + chip border) |
| `--color-brand-500` | base, dark, light | Legacy brand ramp = accent (send button, rings, InlineArtifact hover border) |
| `--color-brand-600` | base, dark, light | Legacy brand ramp = accent hover (link text) |
| `--shadow-pop` | base, dark | Popover/menu shadow (context menus, mention list) |
| `--font-mono` | base | Code/log surfaces (SimpleMarkdown code, transcripts). Not theme-overridden |

Divergence from program spec §5.1 (recorded per the self-correcting-gate
rule): the tree consumes `--font-mono`, not `--font-sans` — §5.1's list has
a transcription slip (`--font-sans` is the adjacent line in index.css).
`--font-sans` reaches the tree only by inheritance from the host `<body>`;
it is a host concern, not a contract token.

Brand-200/400 phantoms (W3 → W4): the W3 gate found `border-brand-200` /
`hover:border-brand-400` used by InlineArtifact but defined in NO index.css
scope (utilities silently dropped — the border rendered currentColor).
Karsten's ruling (W3 addendum, 2026-07-22): re-point InlineArtifact only, at
its W4 relocation, onto the nearest DEFINED ramp steps (`brand-100` border,
`brand-500` hover border); ListsPane/AdminPage's own brand-200/400 usages are
main-box cleanup territory. The two phantom rows and the interpolated
`tokens.css` entries were removed in the same wave (self-cleaning gate).

## Host rules

1. Define every `base`-scoped token before mounting any component from this
   package; a missing token does not error — Tailwind v4 silently drops the
   utility (the phantom failure mode above).
2. Dark mode is the host's: provide the `dark` values and toggle the `.dark`
   class on `<html>` (aisolver: `lib/useTheme` + the no-FOUC script).
3. Keep every scope in sync when changing a value — same token, all scopes.
4. Tailwind v4 hosts: add `@source "<relative path>/packages/chat-ui/src";`
   to the CSS entry so the package's utilities survive content scanning.
5. Never import `tokens.css` in the aisolver app — `apps/web/src/index.css`
   is the single source of truth there; `tokens.css` is a reference for
   external hosts only.

> Radius note (W3 audit): the tree uses standard Tailwind `rounded-*` utilities, which the
> aisolver host RE-TUNES via `--radius-xs…2xl` overrides (index.css). These are deliberately
> OUTSIDE the contract (Tailwind ships working defaults — nothing renders broken without them),
> but a host wanting pixel-parity with aisolver should copy that radius block too.
