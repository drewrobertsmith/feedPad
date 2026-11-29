import { Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { afterEach, expect, test, vi } from 'vitest';

import { ServerLogs } from '../log';
import { findFeed, type Book } from './add';
import { Unreachable } from './errors';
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
