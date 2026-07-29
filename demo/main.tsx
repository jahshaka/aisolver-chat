// Demo entry — mounts the standalone surface against the upstream MOCK adapter
// (zero network; the same fixture harness aisolver's /dev/chat-harness uses).
import '../standalone/styles.css';
import { mountChat } from '../standalone/mount.js';
import { createMockChatAdapter, MOCK_CHAT_ID, MOCK_USER } from '@aisolver/chat-ui/mock';

const adapter = createMockChatAdapter();
mountChat(document.getElementById('root')!, {
  adapter,
  chatId: MOCK_CHAT_ID,
  currentUser: MOCK_USER,
  embedded: true,
});

document.getElementById('dark')!.addEventListener('click', () => {
  document.documentElement.classList.toggle('dark');
});
