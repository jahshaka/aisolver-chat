/**
 * Mock-adapter fixture data (W6). Everything the harness thread renders comes
 * from here — zero network, zero host imports. Ids sit in a 9xx/9xxx range so
 * a fixture id can never collide with a real row if a mock frame ever leaks
 * into shared cache tooling during debugging.
 */

import type { ChatMessage } from '../components/bubbleHelpers.js';
import type { ChatUser } from '../protocol/roster.js';
import type { ActiveJob, ArtifactMeta, ChatSummary, OrchJob, SttConfig } from '../protocol/adapter.js';

/** The harness chat. */
export const MOCK_CHAT_ID = 9001;
/** Secondary chat — forward target (proves forward() lands somewhere real). */
export const MOCK_SIDE_CHAT_ID = 9002;

/** The viewer the harness passes as `currentUser`. */
export const MOCK_USER: ChatUser = {
  id: 9101,
  email: 'you@mock.local',
  name: 'You (mock)',
  first_name: 'You',
  last_name: 'Mock',
  avatar: null,
  // 'cloud' routes the composer mic through adapter.transcribe.transcribe()
  // so the mock STT path is exercised (web_speech would bypass the adapter).
  settings: { voice_input_enabled: true, voice_input_engine: 'cloud' },
};

/** The scripted responder (streaming-bubble header identity). */
export const MOCK_AGENT = {
  id: 9202,
  name: 'Mock Agent',
  email: 'mock-agent@mock.local',
  avatar: null as string | null,
  role: 'Chief Technology Officer (CTO)',
  badge: 'CTO',
};

/** Mentionable-only second agent (butler-style broadened roster). */
export const MOCK_ANALYST = {
  id: 9203,
  name: 'Mock Analyst',
  email: 'mock-analyst@mock.local',
  avatar: null as string | null,
  role: 'Business Intelligence Analyst (BIA)',
  badge: 'BIA',
};

/** Fixture artifact rendered by the seed message with artifact_id. */
export const MOCK_ARTIFACT_ID = 9301;

export const MOCK_ARTIFACT_META: ArtifactMeta = {
  artifact: {
    id: MOCK_ARTIFACT_ID,
    chat_id: MOCK_CHAT_ID,
    title: 'Mock quarterly report',
    identifier: 'mock-quarterly-report',
    artifact_type: 'html',
    saved_to_drive_item_id: null,
    created_at: '2026-07-22T09:00:00.000Z',
    updated_at: '2026-07-22T09:05:00.000Z',
  },
  versions: [
    { id: 93011, version: 1, size_bytes: 14210, created_at: '2026-07-22T09:00:00.000Z' },
    { id: 93012, version: 2, size_bytes: 15980, created_at: '2026-07-22T09:05:00.000Z' },
  ],
  latest_version: 2,
};

/** Inline `<img src>` for fixture image messages — a self-contained SVG so the
 *  harness never touches the network (contract slot messageImageUrl). */
export const MOCK_IMAGE_DATA_URL =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">' +
    '<rect width="320" height="180" fill="#e8eaf2"/>' +
    '<text x="160" y="95" font-family="sans-serif" font-size="16" fill="#6b7280" text-anchor="middle">mock image</text>' +
    '</svg>',
  );

const agentMsg = (id: number, minutesAgo: number, body: string, extra?: Partial<ChatMessage>): ChatMessage => ({
  id,
  sender_id: MOCK_AGENT.id,
  sender_name: MOCK_AGENT.name,
  sender_email: MOCK_AGENT.email,
  sender_avatar: null,
  body,
  kind: 'text',
  created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  ...extra,
});

const userMsg = (id: number, minutesAgo: number, body: string, extra?: Partial<ChatMessage>): ChatMessage => ({
  id,
  sender_id: MOCK_USER.id,
  sender_name: MOCK_USER.name,
  sender_email: MOCK_USER.email,
  sender_avatar: null,
  body,
  kind: 'text',
  created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  ...extra,
});

/** Seed history for MOCK_CHAT_ID — covers markdown, reply-quote, reactions,
 *  an inline artifact, an uploaded image, and a URL (preview card). */
export function seedMessages(): ChatMessage[] {
  return [
    agentMsg(9401, 55, 'Welcome to the **@aisolver/chat-ui** dev harness. Everything in this thread is served by the mock adapter — no network, no server.\n\n- pick a *turn scenario* on the left, or just type\n- ambient triggers fire WS-style frames\n- `code spans` and blocks render through SimpleMarkdown'),
    userMsg(9402, 52, 'Nice — does markdown work?'),
    agentMsg(9403, 51, 'It does:\n\n1. lists\n2. **bold** / *italic*\n3. `inline code`\n\n```ts\nconst adapter: ChatAdapter = createMockChatAdapter();\n```', {
      reply_to_message_id: 9402,
      reply_to: {
        id: 9402,
        sender_id: MOCK_USER.id,
        sender_name: MOCK_USER.name ?? null,
        body_preview: 'Nice — does markdown work?',
        has_image: false,
        has_video: false,
      },
      reactions: [{ emoji: '👍', user_id: MOCK_USER.id, user_name: MOCK_USER.name ?? null }],
    }),
    agentMsg(9404, 40, 'Here is the quarterly report artifact I built earlier.', { artifact_id: MOCK_ARTIFACT_ID }),
    userMsg(9405, 30, 'And an uploaded image:', { image_filename: 'mock.png' }),
    agentMsg(9406, 20, 'Link previews come from the adapter too: https://example.com/mock-preview'),
  ];
}

/** One older page for the "Load older" affordance (getMessages({before})). */
export function seedOlderPage(): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < 8; i++) {
    const id = 9350 + i;
    out.push(
      i % 2 === 0
        ? agentMsg(id, 120 - i, `Older history line ${i + 1} — paged in via getMessages({ before }).`)
        : userMsg(id, 120 - i, `Older question ${i + 1}.`),
    );
  }
  return out;
}

export function seedForwardTargets(): ChatSummary[] {
  return [
    {
      id: MOCK_SIDE_CHAT_ID,
      type: 'direct',
      display_name: MOCK_ANALYST.name,
      subtitle: 'Agent',
      avatar: null,
      email: MOCK_ANALYST.email,
      first_name: null,
      last_name: null,
      is_squad: false,
      is_agent: true,
      is_butler: false,
    },
    {
      id: 9003,
      type: 'group',
      display_name: 'Mock Working Group',
      subtitle: 'Group · 4 members',
      avatar: null,
      email: '',
      first_name: null,
      last_name: null,
      is_squad: false,
      is_agent: false,
      is_butler: false,
    },
  ];
}

export const MOCK_STT_CONFIG: SttConfig = { enabled: true, allowed_engines: ['cloud', 'web_speech'] };

/** Background job the "busy pill" scenario activates. */
export function mockBackgroundJob(id: number): ActiveJob {
  return {
    id,
    kind: 'generate_document',
    status: 'running',
    label: 'Building mock document…',
    started_at: new Date().toISOString(),
  };
}

/** Orchestration job the orch-pill scenario activates. */
export function mockOrchJob(id: number, chatId: number, done: number, total: number): OrchJob {
  return { id, title: 'Mock orchestration job', origin_chat_id: chatId, total, done };
}
