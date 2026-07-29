import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useChatAdapter } from '../context.js';

export function useChatUploads(
  chatId: number,
  opts: {
    isStreaming: boolean;
    draft: string;
    setDraft: React.Dispatch<React.SetStateAction<string>>;
  },
) {
  const { isStreaming, draft, setDraft } = opts;
  const qc = useQueryClient();
  const adapter = useChatAdapter();

  // ── File upload (Karsten 2026-05-31) ──────────────────────────────
  // Image (JPEG/PNG/GIF/WebP up to 100 MB) or MP4 video (up to 50 MB).
  // Paperclip button → hidden file input. Paste handler grabs images
  // from the clipboard. Client-side validation (type/size) + the error
  // copy stay HERE; the payload build + POST live in adapter.uploadMedia
  // (W2 #14). Server writes via writeImage(), inserts the row via
  // emitChatMessage which fans out via the WS bus — so the bubble
  // appears in the user's thread (and every other member's) on the
  // next chat_message event, no manual refetch needed.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadFile = async (file: File): Promise<void> => {
    if (uploading || isStreaming) return;
    setUploadError(null);
    const isImage = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type);
    const isVideo = file.type === 'video/mp4';
    if (!isImage && !isVideo) {
      setUploadError('Unsupported file type — use an image (JPEG/PNG/GIF/WebP) or MP4 video');
      return;
    }
    if (isImage && file.size > 100 * 1024 * 1024) {
      setUploadError('Image too large (max 100 MB)'); return;
    }
    if (isVideo && file.size > 50 * 1024 * 1024) {
      setUploadError('Video too large (max 50 MB)'); return;
    }
    setUploading(true);
    try {
      const caption = draft.trim();
      await adapter.uploadMedia(chatId, file, isImage ? 'image' : 'video', { caption });
      // Caption was sent — clear the draft.
      if (caption) setDraft('');
      // The ambient chat_message event will refresh the thread; force a
      // refetch as belt-and-suspenders in case the WS is briefly
      // disconnected (queryClient.invalidateQueries is cheap).
      void qc.invalidateQueries({ queryKey: ['chat', chatId, 'messages'] });
    } catch (e) {
      // Adapter marks server refusals with `.status`; those keep the
      // detail-string mapping. Local failures (file read, etc.) get the
      // generic prefix — same split the inline fetch had.
      const err = e as Error & { status?: number };
      if (err.status !== undefined) {
        const detail = err.message;
        if (detail.includes('too_large')) setUploadError(isImage ? 'Image too large (max 100 MB)' : 'Video too large (max 50 MB)');
        else if (detail.includes('invalid_input') || detail.includes('invalid_base64')) setUploadError('Unsupported file type — use JPEG/PNG/GIF/WebP or MP4');
        else setUploadError(`Upload failed: ${detail}`);
      } else {
        setUploadError(`Upload failed: ${err.message}`);
      }
    } finally {
      setUploading(false);
    }
  };

  return { fileInputRef, uploading, uploadError, setUploadError, uploadFile };
}
