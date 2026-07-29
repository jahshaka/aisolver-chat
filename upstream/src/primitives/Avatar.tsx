import type { ChatUser } from '../protocol/roster.js';

interface Props {
  user: Pick<ChatUser, 'name' | 'email' | 'avatar'> & {
    first_name?: string | null;
    last_name?: string | null;
  };
  size?: number;
  className?: string;
  /** v1.533 (UI refresh) — shape of the avatar.
   *  - 'square' (default): rounded square, radius ≈ 20% of size (matches the
   *    design archive's Avatar in shell.jsx). 24→5px, 32→6px, 64→13px.
   *  - 'round': full circle. Used by the header-pill user button where a
   *    circular mask is the deliberate styling on top of the square avatar
   *    look used everywhere else. */
  shape?: 'square' | 'round';
}

/**
 * Avatar — square-with-rounded-corners by default (matches the design
 * archive's `Avatar` primitive). Either uses the user's uploaded image
 * OR renders a colored tile with their initials. Color is derived from
 * the email so it's stable per-user.
 */
export function Avatar({ user, size = 28, className = '', shape = 'square' }: Props) {
  const initials = getInitials(user);
  const bgColor = colorFor(user.email);
  const fontSize = Math.max(10, Math.round(size * 0.4));
  // Match shell.jsx exactly: radius = max(3, round(size * 0.20)).
  const radius = shape === 'round' ? size / 2 : Math.max(3, Math.round(size * 0.20));

  if (user.avatar) {
    return (
      <img
        src={user.avatar}
        alt={user.name ?? user.email}
        className={"shrink-0 object-cover " + className}
        style={{ width: size, height: size, borderRadius: radius }}
      />
    );
  }
  return (
    <div
      className={"flex shrink-0 items-center justify-center font-medium text-white " + className}
      style={{ width: size, height: size, background: bgColor, fontSize, borderRadius: radius }}
    >
      {initials}
    </div>
  );
}

export function getInitials(user: Pick<ChatUser, 'name' | 'email'> & { first_name?: string | null; last_name?: string | null }): string {
  // Prefer first_name + last_name when both present — gives "KB" for
  // "Karsten Becker" instead of "KA" (which is what the name-split
  // path produces when the display `name` is just "Karsten").
  const f = (user.first_name ?? '').trim();
  const l = (user.last_name ?? '').trim();
  if (f && l) return (f[0] + l[0]).toUpperCase();
  // Display name path — agents typically have a single-word `name`
  // (no last_name); falls through to first-2-of-name. Multi-word
  // human names without separate first/last get first-of-first +
  // first-of-last via the split.
  if (user.name && user.name.trim() !== '') {
    const parts = user.name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  if (f) return f.slice(0, 2).toUpperCase();
  if (l) return l.slice(0, 2).toUpperCase();
  return user.email.slice(0, 2).toUpperCase();
}

// Stable hash → HSL color so each user gets the same color every time.
function colorFor(email: string): string {
  let h = 0;
  for (let i = 0; i < email.length; i++) h = (h * 31 + email.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue}, 55%, 50%)`;
}

// ────────────────────────────────────────────────────────────────────────
// TeamAvatar — v2.34 (Karsten 2026-06-06). Mirrors <Avatar> for teams
// and squads: renders the uploaded image when present, otherwise a
// colored tile with the entity's initials. Color is hash-seeded on the
// name so each team gets a stable, distinct color.
//
// Use this anywhere a team's identity needs a visual: invitation rows,
// the RequestDetailDialog asset row, sidebar headers, etc. Keeps the
// look consistent with user avatars (same shape, same initials shape).
// ────────────────────────────────────────────────────────────────────────
interface TeamAvatarProps {
  team: { name: string; avatar?: string | null };
  size?: number;
  className?: string;
  shape?: 'square' | 'round';
}

export function TeamAvatar({ team, size = 28, className = '', shape = 'square' }: TeamAvatarProps) {
  const initials = teamInitials(team.name);
  const bgColor = colorFor(team.name);
  const fontSize = Math.max(10, Math.round(size * 0.4));
  const radius = shape === 'round' ? size / 2 : Math.max(3, Math.round(size * 0.20));
  if (team.avatar) {
    return (
      <img
        src={team.avatar}
        alt={team.name}
        className={"shrink-0 object-cover " + className}
        style={{ width: size, height: size, borderRadius: radius }}
      />
    );
  }
  return (
    <div
      className={"flex shrink-0 items-center justify-center font-medium text-white " + className}
      style={{ width: size, height: size, background: bgColor, fontSize, borderRadius: radius }}
      title={team.name}
    >
      {initials}
    </div>
  );
}

function teamInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
