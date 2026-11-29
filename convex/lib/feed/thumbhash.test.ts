import { Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { describe, expect, test, vi } from 'vitest';

import { ImageDecoder, Undecodable } from './decoder';
import { TooLarge, Unreachable } from './errors';
import { pngHeader } from './fixtures/png';
import { FeedHttp } from './http';
import { thumbhashOf } from './thumbhash';

const URL = 'https://img.example.com/a.png';

/** A network that answers the image read with `read`. */
const network = (read: Effect.Effect<Uint8Array, TooLarge | Unreachable>) =>
  Layer.succeed(FeedHttp, FeedHttp.of({ get: () => Effect.die('no feeds'), head: () => Effect.die('no headers'), image: () => read }));

/** A decoder that records each call and answers with `decode`. */
function decoder(decode: Effect.Effect<{ width: number; height: number; rgba: Uint8Array }, Undecodable>) {
  const small = vi.fn(() => decode);
  return { small, layer: Layer.succeed(ImageDecoder, ImageDecoder.of({ small })) };
}
const decodes = decoder(Effect.succeed({ width: 1, height: 1, rgba: new Uint8Array([10, 20, 30, 255]) }));

describe('abuse cases: an image that makes no hash, and never throws (FEE-167)', () => {
  test('an image over 2 MB makes no hash, and is never decoded', async () => {
    const { small, layer } = decoder(decodes.small());
    expect(await Effect.runPromise(thumbhashOf(URL).pipe(Effect.provide(Layer.mergeAll(network(Effect.fail(new TooLarge())), layer))))).toBeUndefined();
    expect(small).not.toHaveBeenCalled();
  });

  test('an image whose header claims over 40 megapixels makes no hash, and is never decoded', async () => {
    const { small, layer } = decoder(decodes.small());
    expect(await Effect.runPromise(thumbhashOf(URL).pipe(Effect.provide(Layer.mergeAll(network(Effect.succeed(pngHeader(10_000, 5_000))), layer))))).toBeUndefined();
    expect(small).not.toHaveBeenCalled();
  });

  test('a body that is not an image makes no hash, and is never decoded', async () => {
    const { small, layer } = decoder(decodes.small());
    const page = new TextEncoder().encode('<!doctype html><p>Not an image</p>');
    expect(await Effect.runPromise(thumbhashOf(URL).pipe(Effect.provide(Layer.mergeAll(network(Effect.succeed(page)), layer))))).toBeUndefined();
    expect(small).not.toHaveBeenCalled();
  });

  test('an SVG makes no hash, and is never decoded: its size says nothing of what drawing it costs', async () => {
    const { small, layer } = decoder(decodes.small());
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>');
    expect(await Effect.runPromise(thumbhashOf(URL).pipe(Effect.provide(Layer.mergeAll(network(Effect.succeed(svg)), layer))))).toBeUndefined();
    expect(small).not.toHaveBeenCalled();
  });

  test('a decode that fails makes no hash', async () => {
    const { layer } = decoder(Effect.fail(new Undecodable()));
    expect(await Effect.runPromise(thumbhashOf(URL).pipe(Effect.provide(Layer.mergeAll(network(Effect.succeed(pngHeader(40, 20))), layer))))).toBeUndefined();
  });

  test('a decode that hangs ends at its 5 second deadline, with no hash', async () => {
    const { layer } = decoder(Effect.never);
    const hash = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* thumbhashOf(URL).pipe(Effect.forkChild);
        yield* TestClock.adjust('5 seconds');
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(Layer.mergeAll(network(Effect.succeed(pngHeader(40, 20))), layer, TestClock.layer()))),
    );
    expect(hash).toBeUndefined();
  });
});
