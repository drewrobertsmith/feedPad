'use node';

import { Effect, Layer } from 'effect';
import sharp from 'sharp';

import { ImageDecoder, Undecodable } from './decoder';
import { MAX_PIXELS } from './sizes';

/** The longer side of the copy a thumbhash is made from. */
const SMALL = 100;
/** sharp gives up on a picture after this long, besides the caller's own deadline. */
const SHARP_TIMEOUT_SECONDS = 5;

/**
 * `ImageDecoder` on `sharp`, for Node actions only (FEE-167): pixels past `MAX_PIXELS` are refused before decoding,
 * one picture is decoded at a time and nothing is cached, so a run stays well inside its memory.
 */
export const ImageDecoderLive = Layer.sync(ImageDecoder, () => {
  sharp.cache(false);
  sharp.concurrency(1);
  return ImageDecoder.of({
    small: (bytes) =>
      Effect.tryPromise({
        try: async () => {
          const { data, info } = await sharp(Buffer.from(bytes), { limitInputPixels: MAX_PIXELS })
            .timeout({ seconds: SHARP_TIMEOUT_SECONDS })
            .resize(SMALL, SMALL, { fit: 'inside' })
            .ensureAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
          return { width: info.width, height: info.height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
        },
        catch: () => new Undecodable(),
      }),
  });
});
