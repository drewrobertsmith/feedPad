import { Effect, Exit, Fiber, Layer } from 'effect';
import { expect, test, vi } from 'vitest';

import { fetchFeedEffect } from './fetch';
import { FeedHttp } from './http';
import { MAX_THUMBNAILS } from './thumbnails';

const rss = '<rss version="2.0"><channel><title>Example</title><link>https://a.example.com/</link></channel></rss>';

/** `fetchFeedEffect` on a fake network: `fake` stands in for `fetch`. */
const on = (fake: (url: string, init: RequestInit) => Promise<Response>) => {
  const fetch = vi.fn(fake);
  return { fetch, layer: Layer.succeed(FeedHttp, FeedHttp.make(fetch as unknown as typeof globalThis.fetch)) };
};

test('fetching a Feed as an Effect gives the same outcome as the Promise form (FEE-108)', async () => {
  const { layer } = on(async () => new Response(rss));
  const outcome = await Effect.runPromise(fetchFeedEffect('https://a.example.com/feed').pipe(Effect.provide(layer)));
  expect(outcome).toMatchObject({ _tag: 'Fetched', title: 'Example', siteUrl: 'https://a.example.com' });
});

test('its failures are outcomes, never errors', async () => {
  const { layer } = on(async () => new Response('gone', { status: 404 }));
  const exit = await Effect.runPromiseExit(fetchFeedEffect('https://a.example.com/feed').pipe(Effect.provide(layer)));
  expect(exit).toEqual(Exit.succeed({ _tag: 'Failed', reason: 'unreachable' }));
});

test('cancelling it aborts the request still in flight', async () => {
  let signal: AbortSignal | undefined;
  const { layer } = on((_, init) => {
    signal = init.signal ?? undefined;
    return new Promise(() => {});
  });
  const fiber = Effect.runFork(fetchFeedEffect('https://a.example.com/feed').pipe(Effect.provide(layer)));
  await vi.waitFor(() => expect(signal).toBeDefined());
  expect(signal!.aborted).toBe(false);
  await Effect.runPromise(Fiber.interrupt(fiber));
  expect(signal!.aborted).toBe(true);
});

test("one fetch asks Vimeo for at most MAX_THUMBNAILS thumbnails, across all its Articles (FEE-150)", async () => {
  const items = Array.from(
    { length: MAX_THUMBNAILS + 2 },
    (_, i) =>
      `<item><title>v${i}</title><guid>v${i}</guid><link>https://a.example.com/v${i}</link><pubDate>${new Date(Date.UTC(2026, 10, 20, i)).toUTCString()}</pubDate>` +
      `<content:encoded><![CDATA[<p>Watch.</p><iframe src="https://player.vimeo.com/video/${1000 + i}"></iframe>]]></content:encoded></item>`,
  ).join('');
  const feed = `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Example</title><link>https://a.example.com</link>${items}</channel></rss>`;
  const { fetch, layer } = on(async (url) =>
    url.startsWith('https://vimeo.com/api/oembed.json') ? new Response(JSON.stringify({ thumbnail_url: 'https://i.vimeocdn.com/video/1-d_640' })) : new Response(feed),
  );
  const outcome = await Effect.runPromise(fetchFeedEffect('https://a.example.com/feed').pipe(Effect.provide(layer)));
  expect(fetch.mock.calls.filter(([url]) => url.startsWith('https://vimeo.com/api/oembed.json'))).toHaveLength(MAX_THUMBNAILS);
  if (outcome._tag !== 'Fetched') throw new Error('expected a Feed');
  const thumbnails = outcome.articles.flatMap((article) => article.blocks).filter((block) => block.type === 'video' && block.kind === 'vimeo' && block.thumbnail);
  expect(thumbnails).toHaveLength(MAX_THUMBNAILS);
});

const hFeedPage =
  '<html><body><div class="h-feed"><div class="h-entry"><a class="u-url p-name" href="/posts/one">One</a><time class="dt-published" datetime="2026-12-01T00:00:00Z"></time></div></div></body></html>';

test('a page marked up as an h-feed is a page, unless the Feed reads h-feeds (FEED-164)', async () => {
  const { layer } = on(async () => new Response(hFeedPage, { headers: { etag: '"v1"' } }));
  const plain = await Effect.runPromise(fetchFeedEffect('https://a.example.com/').pipe(Effect.provide(layer)));
  expect(plain._tag).toBe('Page');
  const read = await Effect.runPromise(fetchFeedEffect('https://a.example.com/', undefined, { hFeed: true }).pipe(Effect.provide(layer)));
  expect(read).toMatchObject({
    _tag: 'Fetched',
    siteUrl: 'https://a.example.com',
    articles: [{ guid: 'https://a.example.com/posts/one', title: 'One', link: 'https://a.example.com/posts/one' }],
    validators: { etag: '"v1"' },
  });
});
