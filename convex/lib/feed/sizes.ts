import { Effect, Option } from 'effect';
import { imageSize } from 'image-size';

import type { Block } from './blocks';
import { FeedHttp } from './http';

/**
 * Images' sizes, for images whose page gave none (FEE-166): each image's header, its first 16 KB at most, says its
 * width and height without decoding it (FEE-161). A Reading view image then fills its own shape instead of a 16:9 crop.
 * What a header claims is untrusted: only a web image type, of a real size, no bigger than `MAX_PIXELS`, is kept.
 */

/** A size claimed beyond this many pixels is ignored: it's a decompression bomb, or no photo worth its shape. */
export const MAX_PIXELS = 40_000_000;
/** One fetch, or one page read, reads at most this many headers, one after another, so a site sees a few small reads. */
export const MAX_SIZE_READS = 20;
/** Reading headers stops this long after it starts, keeping the sizes read by then, so a slow host can't hold a fetch. */
const SIZING_DEADLINE = '10 seconds';
/** The image types a phone shows; anything else is no image of ours. */
const WEB_TYPES = new Set(['jpg', 'png', 'gif', 'webp', 'heif', 'svg', 'bmp']);
/** EXIF orientations that turn a JPEG a quarter: shown, its width and height swap. */
const QUARTER_TURNS = new Set([5, 6, 7, 8]);

export type ImageSize = { width: number; height: number };

/** A web image read from its header: the size it shows at, and its type; none when the bytes aren't one of a believable size. */
export function webImageOf(bytes: Uint8Array): (ImageSize & { type: string }) | undefined {
  let found: ReturnType<typeof imageSize>;
  try {
    found = imageSize(bytes);
  } catch {
    return undefined;
  }
  const { width, height, type, orientation } = found;
  if (!type || !WEB_TYPES.has(type)) return undefined;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > MAX_PIXELS) return undefined;
  return orientation && QUARTER_TURNS.has(orientation) ? { width: height, height: width, type } : { width, height, type };
}

/** The size an image shows at, read from its header; none when the bytes aren't a web image of a believable size. */
export function sizeOf(bytes: Uint8Array): ImageSize | undefined {
  const image = webImageOf(bytes);
  return image && { width: image.width, height: image.height };
}

/** What sizing reads of an Article: its blocks, and its lead image. */
type Sizable = { blocks: Block[]; imageUrl?: string; imageSize?: ImageSize };

/** The images in `articles` still without a size, in order: each Article's lead, then its blocks; each address once. */
function unsized(articles: Sizable[]): string[] {
  const urls = new Set<string>();
  for (const article of articles) {
    if (article.imageUrl && !article.imageSize) urls.add(article.imageUrl);
    for (const block of article.blocks) if (block.type === 'image' && !(block.width && block.height)) urls.add(block.src);
  }
  return [...urls];
}

/**
 * `articles`, newest first, with sizes for their unsized images and lead images: at most `limit` headers, read one
 * after another, within `SIZING_DEADLINE`. Never fails: an image whose header can't be read or believed stays unsized,
 * and the Reading view shows it at 16:9.
 */
export const withImageSizes = Effect.fnUntraced(function* <T extends Sizable>(
  articles: T[],
  limit = MAX_SIZE_READS,
): Effect.fn.Return<(T & { imageSize?: ImageSize })[], never, FeedHttp> {
  const http = yield* FeedHttp;
  const sizes = new Map<string, ImageSize>();
  const reading = Effect.forEach(
    unsized(articles).slice(0, limit),
    (url) =>
      http.head(url).pipe(
        Effect.map(sizeOf),
        Effect.option,
        Effect.map((read) => {
          const size = Option.getOrUndefined(read);
          if (size) sizes.set(url, size);
        }),
      ),
    { discard: true },
  );
  yield* reading.pipe(Effect.timeoutOption(SIZING_DEADLINE));
  if (sizes.size === 0) return articles;
  return articles.map((article) => {
    const lead = article.imageUrl && !article.imageSize ? sizes.get(article.imageUrl) : undefined;
    const blocks = article.blocks.map((block) => {
      const size = block.type === 'image' && !(block.width && block.height) ? sizes.get(block.src) : undefined;
      return size ? { ...block, ...size } : block;
    });
    return { ...article, blocks, ...(lead ? { imageSize: lead } : {}) };
  });
});
