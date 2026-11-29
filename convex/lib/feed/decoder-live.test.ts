// @vitest-environment node
// The live decoder runs only in Convex's Node runtime, so it's tested there: sharp checks its input's realm.
import { Effect, Layer } from 'effect';
import sharp from 'sharp';
import { thumbHashToApproximateAspectRatio } from 'thumbhash';
import { expect, test } from 'vitest';

import { ImageDecoderLive } from './decoder-live';
import { FeedHttp } from './http';
import { thumbhashOf } from './thumbhash';

const URL = 'https://img.example.com/a.png';

test('a picture becomes a thumbhash of its shape and colours, decoded by sharp', async () => {
  const png = new Uint8Array(await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 200, g: 80, b: 40 } } }).png().toBuffer());
  const hash = await Effect.runPromise(thumbhashOf(URL).pipe(Effect.provide(Layer.mergeAll(Layer.succeed(FeedHttp, FeedHttp.of({ get: () => Effect.die('no feeds'), head: () => Effect.die('no headers'), image: () => Effect.succeed(png) })), ImageDecoderLive))));
  expect(hash).toBeDefined();
  const bytes = Uint8Array.from(atob(hash!), (char) => char.charCodeAt(0));
  expect(bytes.length).toBeLessThanOrEqual(30);
  expect(thumbHashToApproximateAspectRatio(bytes)).toBeCloseTo(2, 0);
});
