/**
 * UrlPreviewCard — WhatsApp-style inline link preview rendered under a
 * chat bubble's text body. Karsten 2026-06-02.
 *
 * Hits GET /api/url-preview?url=<encoded> (server caches + does the OG
 * fetch). Renders nothing when:
 *   - the URL has no usable preview (status='no_preview')
 *   - the fetch errored (status='error')
 *   - the URL is invalid (400 from the endpoint)
 *
 * Successful previews render a compact card with image (left), title
 * (truncated), description (2 lines), and site_name (small). The whole
 * card is a link — opens the original URL in a new tab via the existing
 * ExternalLink confirmation flow (target="_blank" rel="noopener").
 *
 * Render is conditional on hasContent → returns null on no-preview /
 * error so the bubble layout doesn't reserve empty space.
 */

import { useQuery } from '@tanstack/react-query';
import type { UrlPreview } from '../protocol/index.js';
import { ExternalLink } from '../primitives/ExternalLink.js';
import { useChatAdapter } from '../context.js';

export function UrlPreviewCard({ url, mine }: { url: string; mine: boolean }) {
  // W2 #21 — the fetch rides the adapter's OPTIONAL getUrlPreview slot
  // (aisolver: api() + its billing dialogs stay host-side, risk #5). An
  // adapter without the slot hides the affordance entirely (risk #8).
  const adapter = useChatAdapter();
  const q = useQuery<UrlPreview>({
    queryKey: ['url-preview', url],
    queryFn: () => adapter.getUrlPreview!(url),
    enabled: !!adapter.getUrlPreview,
    // Server caches 24h; client cache match: keep around long enough that
    // scrolling away + back doesn't refetch.
    staleTime: 60 * 60 * 1000,
    retry: false,
  });

  if (!adapter.getUrlPreview) return null;
  if (q.isLoading || !q.data) return null;
  if (q.data.status !== 'ok') return null;
  const { title, description, image_url, site_name, provider } = q.data;
  if (!title && !description && !image_url) return null;

  // Karsten 2026-06-02 — media-style layout for YouTube / Instagram /
  // Vimeo / similar video-and-image surfaces: large image on top
  // (full card width, preserving aspect ratio), title underneath.
  // Description is suppressed entirely for these (the title carries
  // enough context; description tends to be noisy creator self-promo).
  // All other URLs use the compact OG card (image left, title +
  // description right).
  const isMediaProvider =
    (provider ?? '').startsWith('oembed:') ||
    site_name === 'Instagram' ||
    site_name === 'Facebook' ||
    site_name === 'TikTok' ||
    site_name === 'Vimeo' ||
    site_name === 'YouTube';

  // Cards inherit the bubble's colour scheme so they read as part of
  // the bubble rather than a sibling element.
  const cardBaseCls = mine
    ? 'mt-1.5 -mx-1 rounded-md bg-white/10 text-white/95 hover:bg-white/15 transition-colors overflow-hidden'
    : 'mt-1.5 -mx-1 rounded-md border border-line bg-bg-2 text-ink hover:bg-bg-3 transition-colors overflow-hidden';
  const siteCls = mine
    ? 'text-[10.5px] uppercase tracking-wider text-white/70'
    : 'text-[10.5px] uppercase tracking-wider text-ink-mute';
  const titleCls = mine
    ? 'text-[12.5px] font-semibold leading-snug line-clamp-2'
    : 'text-[12.5px] font-semibold leading-snug text-ink line-clamp-2';
  const descCls = mine
    ? 'text-[11.5px] leading-snug text-white/85 line-clamp-2'
    : 'text-[11.5px] leading-snug text-ink-soft line-clamp-2';

  if (isMediaProvider) {
    // Karsten 2026-06-02 — square media card sized to feel proportional
    // to the bubble, not gobble it. Same fixed width for YouTube and
    // Instagram so they read consistently. Aspect-square fits both
    // YouTube's 16:9 thumbnails (cover-cropped) and Instagram's square
    // posts naturally.
    return (
      <ExternalLink href={url}>
        <div className={`${cardBaseCls} w-[260px]`}>
          {image_url ? (
            <img
              src={image_url}
              alt=""
              className="block w-full aspect-square object-cover"
              loading="lazy"
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
            />
          ) : null}
          <div className="px-2.5 py-2">
            {site_name ? <div className={siteCls}>{site_name}</div> : null}
            {title ? <div className={titleCls}>{title}</div> : null}
          </div>
        </div>
      </ExternalLink>
    );
  }

  // Default compact card — image left, title + description right.
  return (
    <ExternalLink href={url}>
      <div className={`${cardBaseCls} flex gap-2 p-2`}>
        {image_url ? (
          <img
            src={image_url}
            alt=""
            className="h-12 w-12 shrink-0 rounded object-cover"
            loading="lazy"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          {site_name ? <div className={siteCls}>{site_name}</div> : null}
          {title ? <div className={titleCls}>{title}</div> : null}
          {description ? <div className={descCls}>{description}</div> : null}
        </div>
      </div>
    </ExternalLink>
  );
}

/**
 * Extracts up to 3 distinct URLs from a chat-bubble body. Returns the
 * resolved absolute hrefs (not the visible text). Used by the parent
 * bubble to decide which previews to render — we cap at 3 to keep the
 * UI clean for messages that paste a wall of links.
 */
export function extractPreviewableUrls(text: string, max = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /(?:\bhttps?:\/\/|\bwww\.)[^\s<>"']+/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null && out.length < max) {
    let raw = m[0];
    raw = raw.replace(/[.,;:!?)\]'"]+$/, '');
    let href = raw;
    if (/^www\./i.test(href)) href = 'https://' + href;
    if (!seen.has(href)) {
      seen.add(href);
      out.push(href);
    }
  }
  return out;
}
