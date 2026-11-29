import { Context, type Effect, Schema } from 'effect';

/** The picture couldn't be decoded: broken, too big for the decoder's own limits, or too slow (FEE-167). */
export class Undecodable extends Schema.TaggedError<Undecodable>()('Undecodable', {}) {}

/**
 * Decodes a picture into a small copy of it, at most 100 px on its longer side, as RGBA (FEE-167). Its live layer is
 * `sharp`, in `decoder-live.ts`, which only a Node action may load; this file holds the service alone.
 */
export class ImageDecoder extends Context.Service<
  ImageDecoder,
  {
    small(bytes: Uint8Array): Effect.Effect<{ width: number; height: number; rgba: Uint8Array }, Undecodable>;
  }
>()('feedsmith/feed/ImageDecoder') {}
