import { type Duration, Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { describe, expect, test } from 'vitest';

import type { Block } from './blocks';
import { Unreachable } from './errors';
import { pngHeader } from './fixtures/png';
import { FeedHttp } from './http';
import { MAX_PIXELS, MAX_SIZE_READS, sizeOf, withImageSizes } from './sizes';

const png = pngHeader;

/** A 40 × 20 JPEG whose EXIF says to show it turned a quarter (orientation 6), drawn with Pillow 11.3.0. */
const ROTATED = Uint8Array.from(
  atob(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAUACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBtFFFeWeyFFFFABRRRQAUUUUAFFFFABRRRQB//2Q==',
  ),
  (char) => char.charCodeAt(0),
);

describe('abuse cases: what a header may claim (FEE-166)', () => {
  test(`a claimed size over ${MAX_PIXELS / 1e6} megapixels is ignored`, () => {
    expect(sizeOf(png(10_000, 5_000))).toBeUndefined();
    expect(sizeOf(png(8_000, 5_000))).toEqual({ width: 8_000, height: 5_000 });
  });

  test.each([
    ['a web page', new TextEncoder().encode('<!doctype html><html><body>Not an image</body></html>')],
    ['nothing', new Uint8Array(0)],
    ['a PNG cut off before its size', png(100, 100).slice(0, 12)],
    ['an image of no size', png(0, 0)],
  ])('%s gives no size', (_case, bytes) => {
    expect(sizeOf(bytes)).toBeUndefined();
  });
});

test('a PNG gives its size', () => {
  expect(sizeOf(png(1200, 800))).toEqual({ width: 1200, height: 800 });
});

test('a JPEG turned by its EXIF orientation gives the size it shows at', () => {
  expect(sizeOf(ROTATED)).toEqual({ width: 20, height: 40 });
});

/** A fake image host: each address's header, or none (a failed read), recording what was asked. */
function host(headers: Record<string, Uint8Array>, delay?: Duration.Input) {
  const asked: string[] = [];
  const layer = Layer.succeed(
    FeedHttp,
    FeedHttp.of({
      get: () => Effect.die('feeds are not fetched here'),
      image: () => Effect.die('images are not read whole here'),
      head: (url) => {
        const read = Effect.sync(() => asked.push(url)).pipe(
          Effect.andThen(url in headers ? Effect.succeed(headers[url]) : Effect.fail(new Unreachable())),
        );
        return delay ? Effect.sleep(delay).pipe(Effect.andThen(read)) : read;
      },
    }),
  );
  return { asked, layer };
}

const image = (src: string, size?: { width: number; height: number }): Block => ({ type: 'image', src, ...size });
const article = (blocks: Block[], imageUrl?: string) => ({ blocks, ...(imageUrl ? { imageUrl } : {}) });
const widthOf = (block: Block) => (block.type === 'image' ? block.width : undefined);

test('unsized images and lead images get their sizes; sized ones are never asked about', async () => {
  const { asked, layer } = host({ 'https://i.example.com/a.png': png(300, 600), 'https://i.example.com/lead.png': png(1600, 900) });
  const [sized] = await Effect.runPromise(
    withImageSizes([
      article([image('https://i.example.com/a.png'), image('https://i.example.com/b.png', { width: 10, height: 10 })], 'https://i.example.com/lead.png'),
    ]).pipe(Effect.provide(layer)),
  );
  expect(sized.imageSize).toEqual({ width: 1600, height: 900 });
  expect(sized.blocks).toEqual([image('https://i.example.com/a.png', { width: 300, height: 600 }), image('https://i.example.com/b.png', { width: 10, height: 10 })]);
  expect(asked).toEqual(['https://i.example.com/lead.png', 'https://i.example.com/a.png']);
});

test('an image that is also the lead is read once', async () => {
  const { asked, layer } = host({ 'https://i.example.com/a.png': png(300, 200) });
  const [sized] = await Effect.runPromise(withImageSizes([article([image('https://i.example.com/a.png')], 'https://i.example.com/a.png')]).pipe(Effect.provide(layer)));
  expect(asked).toHaveLength(1);
  expect(sized.imageSize).toEqual({ width: 300, height: 200 });
  expect(sized.blocks[0]).toEqual(image('https://i.example.com/a.png', { width: 300, height: 200 }));
});

test('an image whose header gives nothing, or fails, stays unsized', async () => {
  const { layer } = host({ 'https://i.example.com/page.png': new TextEncoder().encode('<html></html>') });
  const [sized] = await Effect.runPromise(
    withImageSizes([article([image('https://i.example.com/page.png'), image('https://i.example.com/gone.png')], 'https://i.example.com/gone.png')]).pipe(
      Effect.provide(layer),
    ),
  );
  expect(sized.imageSize).toBeUndefined();
  expect(sized.blocks).toEqual([image('https://i.example.com/page.png'), image('https://i.example.com/gone.png')]);
});

test(`one run reads at most ${MAX_SIZE_READS} headers, newest Articles first`, async () => {
  const urls = Array.from({ length: MAX_SIZE_READS + 5 }, (_, i) => `https://i.example.com/${i}.png`);
  const { asked, layer } = host(Object.fromEntries(urls.map((url) => [url, png(4, 3)])));
  const sized = await Effect.runPromise(withImageSizes(urls.map((url) => article([image(url)]))).pipe(Effect.provide(layer)));
  expect(asked).toEqual(urls.slice(0, MAX_SIZE_READS));
  expect(sized.filter((a) => widthOf(a.blocks[0]) === 4)).toHaveLength(MAX_SIZE_READS);
});

test('a slow image host holds a run for 10 seconds at most, and the sizes read by then are kept', async () => {
  const urls = Array.from({ length: 6 }, (_, i) => `https://slow.example.com/${i}.png`);
  const { asked, layer } = host(Object.fromEntries(urls.map((url) => [url, png(4, 3)])), '3 seconds');
  const sized = await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* withImageSizes(urls.map((url) => article([image(url)]))).pipe(Effect.forkChild);
      yield* TestClock.adjust('10 seconds');
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(Layer.mergeAll(layer, TestClock.layer()))),
  );
  // Three reads finished by 9 seconds; the fourth was cut off at 10.
  expect(asked).toEqual(urls.slice(0, 3));
  expect(sized.map((a) => widthOf(a.blocks[0]))).toEqual([4, 4, 4, undefined, undefined, undefined]);
});
