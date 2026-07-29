/**
 * CHAT PROTOCOL v1 — the neutral roster shape (ruling D3). The roster is
 * ADAPTER-SUPPLIED: the package never fetches members/agents itself; the
 * host decides who is in the chat and who is @-mentionable.
 *
 * aisolver mapping (adapter-side, W2): chat members from
 * `/api/chats/:id/members` + (butler chats) the full agent roster from
 * `/api/agents`; `agent_role` → `role`, the derived roleCode → `badge`
 * (render sites `components/MessageComposer.tsx:437-445`). `name` is the
 * resolved DISPLAY name — the adapter owns any email/id fallback; the
 * package renders it verbatim.
 */
export interface ChatParticipant {
  /** Host-scoped participant id (aisolver: the numeric users.id). */
  id: number;
  /** Resolved display name (host owns fallbacks — never empty). */
  name: string;
  isAgent: boolean;
  /** Human-readable agent role line (aisolver `agent_role`), agents only. */
  role?: string | null;
  /** Short uppercase role badge (aisolver roleCode, e.g. 'CTO'), agents only. */
  badge?: string | null;
}

/**
 * W4 — the minimal viewer/sender shape the RENDER tree needs (spec W4 item 3:
 * replaces the tree's `import type { User } from api/client`). The aisolver
 * `User` is structurally assignable; the package never sees the full host
 * user record.
 */
export interface ChatUser {
  id: number;
  email: string;
  name: string | null;
  first_name?: string | null;
  last_name?: string | null;
  avatar?: string | null;
  settings?: ChatUserSettings;
}

/** The only settings fields the tree consults (useChatTranscribe). */
export interface ChatUserSettings {
  /** Default true when absent. */
  voice_input_enabled?: boolean;
  /** 'cloud' | 'web_speech' | 'on_device' (open set) (host-defined open set; default 'cloud'). */
  voice_input_engine?: string;
}

/** `ChatAdapter.getRoster` result (D3 — warm-cache hint folded into the adapter separately). */
export interface ChatRoster {
  /** Members of the chat (drives headers, presence, mention defaults). */
  participants: ChatParticipant[];
  /** Who `@` can target from this chat (may be broader than participants — butler routing). */
  mentionables: ChatParticipant[];
}
