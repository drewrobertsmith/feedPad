import { Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { ServerLogs } from '../log';
import { findFeed, type Book } from './add';
import { NotFound, Unreachable } from './errors';
import { FeedHttp } from './http';

const PAGE = '<!doctype html><html><head></head><body><p>Home, with no feed advertised.</p></body></html>';

/** A User who follows nothing and has allowance left. */
const book: Book = { followed: async () => null, spendAllowance: async () => true };

afterEach(() => vi.restoreAllMocks());

test('guessing ends at its 20 second deadline: the guess in flight is cancelled and no other starts (FEE-168)', async () => {
  const started: string[] = [];
  const cancelled: string[] = [];
  // The page answers at once; each guess answers a 404 eight seconds later.
  const http = Layer.succeed(
    FeedHttp,
    FeedHttp.of({
      get: (url) =>
        url === 'https://slowish.example.com/'
          ? Effect.succeed({ _tag: 'Fetched' as const, body: PAGE, url })
          : Effect.sync(() => started.push(url)).pipe(
              Effect.andThen(Effect.sleep('8 seconds')),
              Effect.andThen(Effect.fail(new Unreachable())),
              Effect.onInterrupt(() => Effect.sync(() => cancelled.push(url))),
            ),
      head: () => Effect.fail(new Unreachable()),
      image: () => Effect.fail(new Unreachable()),
    }),
  );
  const found = await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* findFeed('slowish.example.com', book).pipe(Effect.forkChild);
      yield* TestClock.adjust('20 seconds');
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(Layer.mergeAll(http, TestClock.layer()))),
  );
  expect(found).toEqual({ ok: false, answer: { ok: false, reason: 'no-feed-found' }, failure: { host: 'slowish.example.com', reason: 'no-feed-found' } });
  // Two guesses answered by 16 seconds; the third was cut off at 20.
  expect(started).toEqual(['https://slowish.example.com/feed', 'https://slowish.example.com/rss', 'https://slowish.example.com/feed.xml']);
  expect(cancelled).toEqual(['https://slowish.example.com/feed.xml']);
});

test('a bug while finding a Feed is logged by host, never by URL, and answered as unreachable (FEE-168, Q9)', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken: Book = {
    followed: async (url) => {
      throw new Error(`broken lookup for ${url}`);
    },
    spendAllowance: async () => true,
  };
  const http = Layer.succeed(FeedHttp, FeedHttp.of({ get: () => Effect.die('never fetched'), head: () => Effect.die('never fetched'), image: () => Effect.die('never fetched') }));
  const found = await Effect.runPromise(
    findFeed('https://site.example.com/private?key=SECRET', broken).pipe(Effect.provide(Layer.mergeAll(http, ServerLogs))),
  );
  expect(found).toEqual({ ok: false, answer: { ok: false, reason: 'unreachable' } });
  expect(error).toHaveBeenCalledTimes(1);
  const line = String(error.mock.calls[0][0]);
  expect(JSON.parse(line)).toMatchObject({ level: 'ERROR', message: 'defect while finding a Feed', annotations: { host: 'site.example.com' } });
  expect(line).not.toContain('SECRET');
  expect(line).not.toContain('/private');
});

/** A site on a fake network: `pages` by address, anything else a 404. */
const site = (pages: Record<string, string>) =>
  Layer.succeed(
    FeedHttp,
    FeedHttp.of({
      get: (url) => (url in pages ? Effect.succeed({ _tag: 'Fetched' as const, body: pages[url], url }) : Effect.fail(new NotFound())),
      head: () => Effect.fail(new Unreachable()),
      image: () => Effect.fail(new Unreachable()),
    }),
  );
const H_FEED = '<div class="h-feed"><div class="h-entry"><a class="u-url p-name" href="/posts/one">One</a><time class="dt-published" datetime="2026-12-01T00:00:00Z"></time></div></div>';
const RSS = '<rss version="2.0"><channel><title>Feed</title><link>https://marked.example.com/</link><item><title>From RSS</title><link>https://marked.example.com/rss-post</link></item></channel></rss>';
const findOn = (pages: Record<string, string>, url = 'marked.example.com') => Effect.runPromise(findFeed(url, book).pipe(Effect.provide(site(pages))));

describe("a page's h-feed (FEED-164)", () => {
  test('a page with no feed to find follows its h-feed, at the page itself', async () => {
    const found = await findOn({ 'https://marked.example.com/': `<html><head><title>Marked</title></head><body>${H_FEED}</body></html>` });
    expect(found).toMatchObject({ ok: true, feedUrl: 'https://marked.example.com/', outcome: { _tag: 'Fetched', articles: [{ title: 'One' }] }, meta: { name: 'Marked' } });
  });

  test("an advertised feed comes first: the page's h-feed is never read", async () => {
    const page = `<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head><body>${H_FEED}</body></html>`;
    const found = await findOn({ 'https://marked.example.com/': page, 'https://marked.example.com/rss.xml': RSS });
    expect(found).toMatchObject({ ok: true, feedUrl: 'https://marked.example.com/rss.xml', outcome: { articles: [{ title: 'From RSS' }] } });
  });

  test('a guessed feed comes first too', async () => {
    const found = await findOn({ 'https://marked.example.com/': `<html><body>${H_FEED}</body></html>`, 'https://marked.example.com/feed': RSS });
    expect(found).toMatchObject({ ok: true, feedUrl: 'https://marked.example.com/feed' });
  });

  test('a page with no h-feed either records the reason it always has', async () => {
    const found = await findOn({ 'https://marked.example.com/': PAGE });
    expect(found).toEqual({ ok: false, answer: { ok: false, reason: 'no-feed-found' }, failure: { host: 'marked.example.com', reason: 'no-feed-found' } });
  });
});
