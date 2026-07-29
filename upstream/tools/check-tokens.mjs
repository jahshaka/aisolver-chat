#!/usr/bin/env node
/**
 * Token-lint gate — ruling D2, program spec §5.2
 * (docs/specs/2026-07-21-chat-ui-package-program-spec.md).
 *
 * Verifies, with zero dependencies:
 *   1. The set of design tokens the chat tree actually consumes (derived
 *      mechanically from source) exactly matches the documented contract
 *      table in tokens.md — the doc cannot drift from the code.
 *   2. Every consumed token is defined in the HOST theme
 *      (apps/web/src/index.css) in every scope the contract requires
 *      (base @theme / .dark / .theme-light) — the `accent-success`
 *      phantom-utility class of bug fails this gate.
 *   3. The package's reference tokens.css defines every consumed token
 *      (:root always; .dark when the contract requires a dark value) —
 *      the reference for non-aisolver hosts stays complete.
 *
 * Known phantoms (tokens used by the tree but NOT defined by the host —
 * pre-existing on main, pending a ruling) are marked `PHANTOM` in the
 * tokens.md Notes column: they WARN instead of failing, and the gate
 * FAILS if a marked phantom becomes defined (stale marker — remove the
 * mark). `--strict` promotes phantom warnings to failures.
 *
 * Usage: node tools/check-tokens.mjs [--strict] [sourceRoot ...]
 * Roots default to the package source (W4 flipped DEFAULT_ROOTS after the
 * §3.2 move-set relocated into packages/chat-ui/src — the whole tree incl.
 * the SD-1 primitives now lives under the one root).
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PKG_DIR, '..', '..');

// The complete relocated tree (thread + components + SD-1 primitives +
// hooks + context; protocol/ is types-only and contributes nothing). The
// host-side adapter (apps/web/src/v2/chat-adapter/) is deliberately NOT
// scanned — it stays host code and renders nothing.
const DEFAULT_ROOTS = ['packages/chat-ui/src'];

const HOST_CSS = join(REPO_ROOT, 'apps', 'web', 'src', 'index.css');
const TOKENS_MD = join(PKG_DIR, 'tokens.md');
const TOKENS_CSS = join(PKG_DIR, 'tokens.css');

// ---------------------------------------------------------------- extraction

// The §5.1 family regex. Utility prefixes are an allowlist so prose like
// "eslint-disable-next-line" / "two-line" never matches; stems are the
// index.css token families (family membership, NOT the used set — the
// used set is whatever this scan finds).
const COLOR_PREFIX =
  '(?:bg|text|border|ring-offset|ring|outline|divide|decoration|placeholder|caret|fill|stroke|from|via|to)';
const COLOR_STEM =
  '(?:accent(?:-hover|-soft|-ink|-done|-success|-warn|-danger)?' +
  '|ink(?:-soft|-mute|-faint)?' +
  '|line(?:-soft|-strong)?' +
  '|surface(?:-2)?' +
  '|bg(?:-2|-3)?' +
  '|page-tint' +
  '|ok(?:-soft)?' +
  '|warn(?:-soft|-ink)?' +
  '|danger(?:-soft)?' +
  '|info(?:-soft)?' +
  '|check(?:-soft)?' +
  '|av-(?:red|blue|orange|purple|teal|magenta|green|amber)' +
  '|brand-\\d+)';
const RE_COLOR_UTIL = new RegExp(`(?<![\\w-])${COLOR_PREFIX}-(${COLOR_STEM})(?![\\w-])`, 'g');
const RE_SHADOW_UTIL = /(?<![\w-])shadow-(pop|card|modal)(?![\w-])/g;
const RE_FONT_UTIL = /(?<![\w-])font-(sans|mono)(?![\w-])/g;
// Arbitrary-value / var() references, e.g. text-[color:var(--color-av-purple)].
const RE_VAR_REF = /--(?:color|shadow|font)-[a-z0-9]+(?:-[a-z0-9]+)*/g;

function listSourceFiles(root) {
  const st = statSync(root);
  if (st.isFile()) return [root];
  const out = [];
  for (const name of readdirSync(root)) {
    if (name === '__tests__' || name === 'node_modules') continue;
    const p = join(root, name);
    if (statSync(p).isDirectory()) out.push(...listSourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

function extractUsed(files) {
  const used = new Map(); // token -> Set<file>
  const add = (token, file) => {
    if (!used.has(token)) used.set(token, new Set());
    used.get(token).add(file);
  };
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(RE_COLOR_UTIL)) add(`--color-${m[1]}`, file);
    for (const m of src.matchAll(RE_SHADOW_UTIL)) add(`--shadow-${m[1]}`, file);
    for (const m of src.matchAll(RE_FONT_UTIL)) add(`--font-${m[1]}`, file);
    for (const m of src.matchAll(RE_VAR_REF)) add(m[0], file);
  }
  return used;
}

// ------------------------------------------------------------- CSS parsing

/**
 * Union of custom-property names declared in every block whose selector is
 * exactly `selector { … }`. The three token blocks (and tokens.css) hold no
 * nested braces, so scanning to the next `}` is sound. `@custom-variant
 * dark (&:where(.dark, .dark *))` is not followed by `{` and never matches.
 */
function declaredIn(css, selector) {
  // Strip comments first (W3-audit finding 1): a commented-out declaration
  // must not count as defined (false-PASS), nor a token-shaped comment as a
  // stale-phantom (false-FAIL).
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = new Set();
  const sel = selector.replace(/[.\\]/g, (c) => `\\${c}`);
  const re = new RegExp(`(?:^|\\n)\\s*${sel}\\s*\\{`, 'g');
  for (const m of css.matchAll(re)) {
    const start = m.index + m[0].length;
    const end = css.indexOf('}', start);
    const body = css.slice(start, end === -1 ? css.length : end);
    for (const d of body.matchAll(/(--[a-z0-9-]+)\s*:/g)) found.add(d[1]);
  }
  return found;
}

// ---------------------------------------------------------- tokens.md parse

/** Parse the contract table: | `--token` | scopes | notes |. */
function parseContract(md) {
  const contract = new Map(); // token -> { scopes: string[], phantom: boolean }
  for (const line of md.split('\n')) {
    const m = line.match(/^\|\s*`(--[a-z0-9-]+)`\s*\|([^|]*)\|(.*)$/);
    if (!m) continue;
    contract.set(m[1], {
      scopes: m[2].split(/[,\s]+/).map((s) => s.trim()).filter(Boolean),
      phantom: /PHANTOM/.test(m[3]),
    });
  }
  return contract;
}

// ------------------------------------------------------------------- checks

const args = process.argv.slice(2);
const strict = args.includes('--strict');
const rootArgs = args.filter((a) => a !== '--strict');
const roots = (rootArgs.length ? rootArgs : DEFAULT_ROOTS).map((r) => resolve(REPO_ROOT, r));

const files = roots.flatMap(listSourceFiles);
const used = extractUsed(files);

const hostCss = readFileSync(HOST_CSS, 'utf8');
const scopes = {
  base: declaredIn(hostCss, '@theme'),
  dark: declaredIn(hostCss, '.dark'),
  light: declaredIn(hostCss, '.theme-light'),
};
const refCss = readFileSync(TOKENS_CSS, 'utf8');
const ref = { root: declaredIn(refCss, ':root'), dark: declaredIn(refCss, '.dark') };
const contract = parseContract(readFileSync(TOKENS_MD, 'utf8'));

const failures = [];
const warnings = [];

// 1. used set === documented set (both directions).
for (const token of used.keys()) {
  if (!contract.has(token)) {
    const where = [...used.get(token)][0].replace(`${REPO_ROOT}/`, '');
    failures.push(`used but missing from tokens.md contract table: ${token} (e.g. ${where})`);
  }
}
for (const token of contract.keys()) {
  if (!used.has(token)) failures.push(`in tokens.md contract table but no longer used by the tree: ${token}`);
}

// 2. host theme defines every used token in every contracted scope.
for (const [token, { scopes: req, phantom }] of contract) {
  if (!used.has(token)) continue;
  if (phantom) {
    const definedIn = Object.entries(scopes).filter(([, s]) => s.has(token)).map(([n]) => n);
    if (definedIn.length) {
      failures.push(`stale PHANTOM marker: ${token} is now defined in index.css (${definedIn.join(', ')}) — un-mark it in tokens.md`);
    } else {
      const msg = `PHANTOM (documented): ${token} used by the tree but undefined in every index.css scope — utilities are dropped from the built CSS`;
      (strict ? failures : warnings).push(msg);
    }
    continue;
  }
  for (const scope of req) {
    if (!scopes[scope]) { failures.push(`tokens.md lists unknown scope '${scope}' for ${token}`); continue; }
    if (!scopes[scope].has(token)) {
      failures.push(`HOST MISSING: ${token} not defined in index.css scope '${scope}' (${scope === 'base' ? '@theme' : scope === 'dark' ? '.dark' : '.theme-light'})`);
    }
  }
}

// 3. the reference tokens.css stays complete.
for (const [token, { scopes: req, phantom }] of contract) {
  if (!ref.root.has(token)) failures.push(`REFERENCE MISSING: ${token} not in tokens.css :root`);
  if ((phantom || req.includes('dark')) && !ref.dark.has(token)) {
    failures.push(`REFERENCE MISSING: ${token} not in tokens.css .dark`);
  }
}

// ------------------------------------------------------------------- report

const colorCount = [...used.keys()].filter((t) => t.startsWith('--color-')).length;
console.log(`check-tokens: scanned ${files.length} files under ${roots.length} roots`);
console.log(`  used tokens: ${used.size} (${colorCount} color, ${used.size - colorCount} shadow/font) · contract rows: ${contract.size}`);
console.log(`  host index.css definitions: @theme=${scopes.base.size} .dark=${scopes.dark.size} .theme-light=${scopes.light.size} · tokens.css: :root=${ref.root.size} .dark=${ref.dark.size}`);
for (const w of warnings) console.log(`  WARN ${w}`);
for (const f of failures) console.log(`  FAIL ${f}`);
if (failures.length) {
  console.log(`check-tokens: FAIL (${failures.length} problem${failures.length === 1 ? '' : 's'})`);
  process.exit(1);
}
console.log(`check-tokens: PASS${warnings.length ? ` (${warnings.length} documented phantom warning${warnings.length === 1 ? '' : 's'})` : ''}`);
