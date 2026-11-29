import { Effect, Option } from 'effect';
import { rgbaToThumbHash } from 'thumbhash';

import { ImageDecoder } from './decoder';
import { FeedHttp } from './http';
import { webImageOf } from './sizes';

/**
 * A lead image's thumbhash (FEE-167): about 25 bytes that the app draws as a blur of the picture's colours while the
 * picture loads. The picture is read whole under the fetch policy (T18, at most 2 MB), its header is believed only
 * when it names a web image of at most 40 megapixels (FEE-166), and only then is it decoded, within a deadline.
 */

/** A decode still running after this long is abandoned, and the image gets no hash. */
const DECODE_DEADLINE = '5 seconds';

/** Base64, as expo-image's `placeholder={{ thumbhash }}` reads it. */
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The thumbhash of the image at `url`, or none when it can't be read, believed or decoded in time. Never fails. */
export const thumbhashOf = Effect.fnUntraced(function* (url: string): Effect.fn.Return<string | undefined, never, FeedHttp | ImageDecoder> {
  const http = yield* FeedHttp;
  const decoder = yield* ImageDecoder;
  const bytes = Option.getOrUndefined(yield* http.image(url).pipe(Effect.option));
  // The header first: a claimed size past the cap, or no web image at all, is never decoded; nor is an SVG, whose
  // size says nothing of what drawing it costs.
  const image = bytes && webImageOf(bytes);
  if (!bytes || !image || image.type === 'svg') return undefined;
  const small = yield* decoder.small(bytes).pipe(Effect.option, Effect.timeoutOption(DECODE_DEADLINE));
  if (Option.isNone(small) || Option.isNone(small.value)) return undefined;
  const { width, height, rgba } = small.value.value;
  return base64(rgbaToThumbHash(width, height, rgba));
});
