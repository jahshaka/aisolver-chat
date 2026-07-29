// InlineImage — chat image renderer for user-uploaded images.
//
// Renders an uploaded image inline via adapter.messageImageUrl (W2 #23 —
// aisolver: the cookie-authed /api/chats/messages/:id/image path) with
// click-to-lightbox behaviour. (Agent-generated images are now
// first-class artifacts rendered via InlineArtifact, not this component.)

import { useState } from 'react';
import { useChatAdapter } from '../context.js';

interface Props {
  messageId: number;
  /** Display alt + lightbox label. */
  altText: string;
  /** Optional click handler — opens lightbox in the parent. */
  onClick?: () => void;
}

export function InlineImage({ messageId, altText, onClick }: Props) {
  const adapter = useChatAdapter();
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="flex flex-col gap-1">
      {imgFailed ? (
        <div className="rounded-md border border-dashed border-accent-danger/30 bg-accent-danger/5 px-3 py-2 text-xs italic text-accent-danger">
          Image failed to load.
        </div>
      ) : (
        <button
          type="button"
          onClick={onClick}
          title={onClick ? 'View full size' : undefined}
          className={"block " + (onClick ? "cursor-zoom-in" : "cursor-default")}
        >
          <img
            src={adapter.messageImageUrl(messageId)}
            alt={altText}
            className="block max-h-[320px] max-w-[400px] w-auto h-auto object-contain"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
              setImgFailed(true);
            }}
          />
        </button>
      )}
    </div>
  );
}
