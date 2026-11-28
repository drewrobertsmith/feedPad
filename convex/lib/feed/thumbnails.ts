import { Effect, Option, Schema } from 'effect';

import type { Block } from './blocks';
import { FeedHttp } from './http';
import { MAX_IMAGE_URL } from './parse';

/**
 * Vimeo's thumbnails (FEE-150). A Vimeo player in an Article carries no thumbnail, so when the Article is stored its
 * video's is asked of Vimeo's public oEmbed address, under the fetch policy (T18). Only a thumbnail on Vimeo's own
 * image host is kept; anything else, or any failure, leaves the video without one, and the Reading view draws a plain
 * card instead. YouTube's needs no asking: the cleaner builds it from the video's id.
 */

/** Thumbnails asked for at once: one Article, or one fetch, never asks Vimeo for more. */
export const MAX_THUMBNAILS = 5;
/** Vimeo's image host: the only place a thumbnail may come from. */
const VIMEO_IMAGES = 'i.vimeocdn.com';

/** Vimeo's oEmbed reply, untrusted: only its thumbnail's address is read (FEE-112). */
const decodeOembed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ thumbnail_url: Schema.String })));

/** A thumbnail address that's https, on Vimeo's image host, and short enough to store; else none. */
function vimeoImage(value: string): string | undefined {
  if (value.length > MAX_IMAGE_URL) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === VIMEO_IMAGES ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Asks Vimeo for one video's thumbnail; none when it can't be had. */
const vimeoThumbnail = Effect.fnUntraced(function* (id: string): Effect.fn.Return<string | undefined, never, FeedHttp> {
  const http = yield* FeedHttp;
  const page = `https://vimeo.com/${id}`;
  const reply = yield* http.get(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(page)}`).pipe(Effect.option);
  if (Option.isNone(reply) || reply.value._tag !== 'Fetched') return undefined;
  return Option.getOrUndefined(Option.flatMapNullishOr(decodeOembed(reply.value.body), (oembed) => vimeoImage(oembed.thumbnail_url)));
});

/** A Vimeo video still without a thumbnail. */
export const wantsThumbnail = (block: Block) => block.type === 'video' && block.kind === 'vimeo' && !block.thumbnail;

/**
 * `blocks` with each Vimeo video's thumbnail, the first `limit` of them, asked one after another. Never fails: a video
 * whose thumbnail can't be had is stored without one.
 */
export const withVideoThumbnails = Effect.fnUntraced(function* (blocks: Block[], limit = MAX_THUMBNAILS): Effect.fn.Return<Block[], never, FeedHttp> {
  let asked = 0;
  const out: Block[] = [];
  for (const block of blocks) {
    if (!wantsThumbnail(block) || block.type !== 'video' || block.kind !== 'vimeo' || asked >= limit) {
      out.push(block);
      continue;
    }
    asked++;
    const thumbnail = yield* vimeoThumbnail(block.id);
    out.push(thumbnail ? { ...block, thumbnail } : block);
  }
  return out;
});
