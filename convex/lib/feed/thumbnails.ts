import { Effect, Option, Schema } from 'effect';

import { MAX_URL, type Block, type Content, type ParsedBlock, type ParsedContent } from './blocks';
import { FeedHttp } from './http';
import { MAX_IMAGE_URL } from './parse';
import type { Video } from './video';

/**
 * What a video in an Article needs asked of its provider when the Article is stored, under the fetch policy (T18).
 * Vimeo's thumbnails (FEE-150): a Vimeo player carries none, so its video's is asked of Vimeo's public oEmbed address,
 * and only one on Vimeo's own image host is kept; anything else, or any failure, leaves the video without one, and the
 * Reading view draws a plain card instead. YouTube's needs no asking: the cleaner builds it from the video's id.
 * VideoPress's files (FEED-222): its player is looked up by id at WordPress's public video address, and becomes a
 * video file with its poster, both only from WordPress's file host; a video that can't be had is left out.
 */

/** Asks at once, of Vimeo and WordPress together: one Article, or one fetch, never asks for more. */
export const MAX_THUMBNAILS = 5;
/** Vimeo's image host: the only place a thumbnail may come from. */
const VIMEO_IMAGES = 'i.vimeocdn.com';
/** WordPress's file host: the only place a VideoPress file or poster may come from. */
const VIDEOPRESS_FILES = 'videos.files.wordpress.com';
/** A VideoPress file's name in its video's folder: no slashes, so it can't climb out. */
const FILE_NAME = /^[\w.-]{1,200}\.mp4$/;

/** Vimeo's oEmbed reply, untrusted: only its thumbnail's address is read (FEE-112). */
const decodeOembed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ thumbnail_url: Schema.String })));

const Rendition = Schema.optionalKey(Schema.Struct({ mp4: Schema.optionalKey(Schema.String) }));
/** WordPress's reply about a VideoPress video, untrusted: only its files, shape, poster and privacy are read. */
const decodeVideoPress = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      is_private: Schema.optionalKey(Schema.Boolean),
      width: Schema.optionalKey(Schema.Number),
      height: Schema.optionalKey(Schema.Number),
      poster: Schema.optionalKey(Schema.String),
      files: Schema.optionalKey(Schema.Struct({ hd: Rendition, dvd: Rendition, std: Rendition })),
    }),
  ),
);

/** An address that's https, on `host`, and no longer than `max`; else none. */
function onHost(value: string, host: string, max: number): string | undefined {
  if (value.length > max) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === host ? url.href : undefined;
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
  return Option.getOrUndefined(Option.flatMapNullishOr(decodeOembed(reply.value.body), (oembed) => onHost(oembed.thumbnail_url, VIMEO_IMAGES, MAX_IMAGE_URL)));
});

const dimension = (n: number | undefined) => (n !== undefined && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined);

/** Asks WordPress for one VideoPress video's file: its HD one, else the next smaller; none when it can't be had. */
const videoPressFile = Effect.fnUntraced(function* (id: string): Effect.fn.Return<Video | undefined, never, FeedHttp> {
  const http = yield* FeedHttp;
  const reply = yield* http.get(`https://public-api.wordpress.com/rest/v1.1/videos/${id}`).pipe(Effect.option);
  if (Option.isNone(reply) || reply.value._tag !== 'Fetched') return undefined;
  const found = Option.getOrUndefined(decodeVideoPress(reply.value.body));
  if (!found || found.is_private) return undefined;
  const name = [found.files?.hd, found.files?.dvd, found.files?.std].map((rendition) => rendition?.mp4).find((mp4) => mp4 && FILE_NAME.test(mp4));
  const src = name ? onHost(`https://${VIDEOPRESS_FILES}/${id}/${name}`, VIDEOPRESS_FILES, MAX_URL) : undefined;
  if (!src) return undefined;
  const video: Video = { type: 'video', kind: 'file', src };
  const width = dimension(found.width);
  const height = dimension(found.height);
  const poster = found.poster ? onHost(found.poster, VIDEOPRESS_FILES, MAX_IMAGE_URL) : undefined;
  if (width) video.width = width;
  if (height) video.height = height;
  if (poster) video.poster = poster;
  return video;
});

/** Whether a block asks its provider for something when it's stored. */
export const asks = (block: ParsedBlock) => block.type === 'video' && ((block.kind === 'vimeo' && !block.thumbnail) || block.kind === 'videopress');

const LEFT_OUT: Block = { type: 'omitted', kind: 'embed' };

/**
 * `content` made storable: each Vimeo video with its thumbnail and each VideoPress video as its file, the first
 * `limit` asks of them, one after another. Never fails: a Vimeo video whose thumbnail can't be had is stored without
 * one, and a VideoPress video that can't be had, or past the limit, is left out, and counted as left out.
 */
export const withVideos = Effect.fnUntraced(function* (content: ParsedContent, limit = MAX_THUMBNAILS): Effect.fn.Return<Content, never, FeedHttp> {
  let asked = 0;
  /** Takes one of the `limit` asks, if any is left. */
  const ask = () => {
    if (asked >= limit) return false;
    asked++;
    return true;
  };
  const blocks: Block[] = [];
  for (const block of content.blocks) {
    if (block.type === 'video' && block.kind === 'videopress') {
      blocks.push((ask() ? yield* videoPressFile(block.id) : undefined) ?? LEFT_OUT);
    } else if (block.type === 'video' && block.kind === 'vimeo' && !block.thumbnail && ask()) {
      const thumbnail = yield* vimeoThumbnail(block.id);
      blocks.push(thumbnail ? { ...block, thumbnail } : block);
    } else {
      blocks.push(block);
    }
  }
  // Worked out again from the blocks, so a VideoPress video left out is counted in its place.
  return { blocks, omitted: blocks.flatMap((block) => (block.type === 'omitted' ? [block.kind] : [])) };
});
