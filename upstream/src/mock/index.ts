// @aisolver/chat-ui/mock — dev-harness surface (W6). Import ONLY from a
// lazy-loaded dev route: the mock ships fixture prose and scripted streams
// that must never ride a production main chunk (the aisolver harness page is
// React.lazy so this whole subtree lands in its own chunk).
export {
  createMockChatAdapter,
  MOCK_TURN_SCENARIOS,
  type MockChatAdapter,
  type MockTurnScenario,
  type CreateMockAdapterOptions,
} from './mockAdapter.js';
export {
  MOCK_CHAT_ID,
  MOCK_SIDE_CHAT_ID,
  MOCK_USER,
  MOCK_AGENT,
  MOCK_ANALYST,
} from './fixtures.js';
