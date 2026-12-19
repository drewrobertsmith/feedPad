/// <reference types="vite/client" />
import { Effect, Fiber, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { ServerLogs } from '../log';
import { findFeed, type Book } from './add';
import { NotFound, Unreachable } from './errors';
import links from './fixtures/page-links.html?raw';
import { FeedHttp } from './http';
import { robotsAllows } from './robots';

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

describe("a page's links (FEED-228)", () => {
  const PAGE_URL = 'https://www.theinfatuation.com/chicago';
  const ROBOTS_URL = 'https://www.theinfatuation.com/robots.txt';
  /** The trimmed Chicago page, with nothing else on its site but its robots.txt, when given: every guess is a 404. */
  const chicago = (body = links, robots?: string) => {
    const fetched: string[] = [];
    const http = Layer.succeed(
      FeedHttp,
      FeedHttp.of({
        get: (url) => {
          fetched.push(url);
          if (url === ROBOTS_URL && robots !== undefined) return Effect.succeed({ _tag: 'Fetched' as const, body: robots, url });
          return url === PAGE_URL ? Effect.succeed({ _tag: 'Fetched' as const, body, url }) : Effect.fail(new NotFound());
        },
        head: () => Effect.fail(new Unreachable()),
        image: () => Effect.fail(new Unreachable()),
      }),
    );
    return { http, fetched };
  };
  const find = (options: Parameters<typeof findFeed>[2], body?: string, robots?: string) => {
    const { http, fetched } = chicago(body, robots);
    return Effect.runPromise(findFeed(PAGE_URL, book, options).pipe(Effect.provide(http))).then((found) => ({ found, fetched }));
  };
  const GUIDES = '/chicago/guides/*';
  const REVIEWS = '/chicago/reviews/*';

  test('a page with no feed and no h-feed offers its three biggest groups of links, by folder, with their first links', async () => {
    const { found } = await find({ offerLinks: true });
    expect(found).toEqual({
      ok: false,
      answer: {
        ok: false,
        reason: 'choose-links',
        groups: [
          // A link's query and hash are dropped, so the menu's Hit List is the same link; a link with no words takes its next one's.
          { shape: GUIDES, name: 'Guides', count: 5, samples: ['The Hit List, from the menu', 'The Best Steakhouses In Chicago', 'Chicago’s Best New Restaurants Of 2026'] },
          { shape: REVIEWS, name: 'Reviews', count: 5, samples: ['Black Briar', 'Taan', 'Gibsons Tavern'] },
          // Two neighbourhoods aren't a group, nor are links off the host, outside the page's path, or in a script.
          { shape: '/chicago/cuisines/*', name: 'Cuisines', count: 3, samples: ['American', 'Thai', 'Sandwiches'] },
        ],
      },
      pass: PAGE_URL,
    });
  });

  test('without offering links (New address, a handle), such a page is still no feed found', async () => {
    const { found } = await find({});
    expect(found).toMatchObject({ ok: false, answer: { reason: 'no-feed-found' }, failure: { reason: 'no-feed-found' } });
  });

  test("a folder's name is in words, even one with a broken escape", async () => {
    const body = ['%ZZ', '%E2%9C%93'].flatMap((folder) => [1, 2, 3].map((i) => `<a href="/chicago/best_${folder}-picks/${i}">P${i}</a>`)).join('');
    const { found } = await find({ offerLinks: true }, `<html><body>${body}</body></html>`);
    expect(found).toMatchObject({ answer: { groups: [{ name: 'Best %ZZ picks' }, { name: 'Best ✓ picks' }] } });
  });

  test('a page with no group of three links has no feed found, as before', async () => {
    const { found } = await find({ offerLinks: true }, '<html><body><a href="/chicago/a/1">1</a><a href="/chicago/a/2">2</a><a href="/chicago/b/1">B</a></body></html>');
    expect(found).toMatchObject({ ok: false, answer: { reason: 'no-feed-found' }, failure: { host: 'www.theinfatuation.com', reason: 'no-feed-found' } });
  });

  test("chosen groups find the Feed at the page, named by its site, its links undated Articles in the page's order", async () => {
    const { found, fetched } = await find({ links: [REVIEWS, GUIDES] });
    expect(found).toMatchObject({ ok: true, feedUrl: PAGE_URL, links: [REVIEWS, GUIDES], meta: { name: 'The Infatuation' } });
    if (!found.ok) throw new Error('not found');
    const articles = found.outcome._tag === 'Fetched' ? found.outcome.articles : [];
    expect(articles.map(({ title }) => title)).toEqual([
      'The Hit List, from the menu',
      'The Best Steakhouses In Chicago',
      'Chicago’s Best New Restaurants Of 2026',
      'Black Briar',
      'Taan',
      'Gibsons Tavern',
      'Carlyle Club',
      "Leo's Steaks",
      'Chicago’s New Restaurant Openings',
      'The Best Ramen In Chicago',
    ]);
    expect(articles[6]).toEqual({
      guid: 'https://www.theinfatuation.com/chicago/reviews/carlyle-club',
      link: 'https://www.theinfatuation.com/chicago/reviews/carlyle-club',
      title: 'Carlyle Club',
      blocks: [],
      omitted: [],
      extraction: 'pending',
    });
    expect(articles.every((article) => article.publishedAt === undefined)).toBe(true);
    expect(found.listing).toEqual(articles.map(({ link }) => link));
    // Chosen groups go straight to the page's links: no common paths are guessed again, and the site's robots.txt is asked.
    expect(fetched).toEqual([PAGE_URL, ROBOTS_URL]);
  });

  test('at most 30 links arrive, and the listing keeps every one of the chosen groups, up to 100', async () => {
    const many = Array.from({ length: 120 }, (_, i) => `<a href="/chicago/reviews/r${i}">Review ${i}</a>`).join('');
    const { found } = await find({ links: [REVIEWS] }, `<html><body>${many}</body></html>`);
    if (!found.ok || found.outcome._tag !== 'Fetched') throw new Error('not found');
    expect(found.outcome.articles).toHaveLength(30);
    expect(found.listing).toHaveLength(100);
  });

  test("a chosen group that isn't on the page is no group: with none left, its groups are offered again", async () => {
    const { found } = await find({ links: ['/chicago/gone/*', '/', '../../*'] });
    expect(found).toMatchObject({ ok: false, answer: { reason: 'choose-links', groups: [{ shape: GUIDES }, { shape: REVIEWS }, { shape: '/chicago/cuisines/*' }] } });
  });

  describe("the site's robots.txt (FEED-230)", () => {
    const refused = { ok: false, answer: { ok: false, reason: 'unreachable' }, failure: { host: 'www.theinfatuation.com', reason: 'blocked' } };

    test.each([
      ['disallows every agent', 'User-agent: *\nDisallow: /'],
      ['disallows feedPad by name, in any case', 'User-agent: Googlebot\nAllow: /\n\nUser-agent: FeedPad\nDisallow: /chicago'],
      ['disallows the page by a wildcard', 'User-agent: *\nDisallow: /*/chicago$\nDisallow: /chi*go'],
      ['disallows it by a longer rule than its Allow', 'User-agent: *\nAllow: /\nDisallow: /chicago'],
    ])('a page whose robots.txt %s is refused as blocked, offered nothing and added by nothing', async (_case, robots) => {
      expect((await find({ offerLinks: true }, undefined, robots)).found).toEqual(refused);
      expect((await find({ links: [REVIEWS] }, undefined, robots)).found).toEqual(refused);
    });

    test.each([
      ['is missing', undefined],
      ['disallows only other agents', 'User-agent: ClaudeBot\nUser-agent: anthropic-ai\nDisallow: /\n\nUser-agent: *\nAllow: /'],
      ['disallows other paths', 'User-agent: *\nDisallow: /chicago/search\nDisallow: /chicagoland\nDisallow:'],
      ['allows the page by a longer rule than its Disallow', 'User-agent: *\nDisallow: /chi\nAllow: /chicago'],
      ['gives feedPad its own rules, which replace those for every agent', 'User-agent: *\nDisallow: /\n\nuser-agent: feedpad # us\nAllow: /chicago'],
      ['is not a robots.txt at all', '<html><body>Not found</body></html>'],
    ])('a page whose robots.txt %s is offered its groups', async (_case, robots) => {
      expect((await find({ offerLinks: true }, undefined, robots)).found).toMatchObject({ answer: { reason: 'choose-links' } });
    });

    test('a page with an h-feed never asks robots.txt: only link groups do', async () => {
      const { found, fetched } = await find({ offerLinks: true }, `<html><body>${H_FEED}</body></html>`, 'User-agent: *\nDisallow: /');
      expect(found).toMatchObject({ ok: true });
      expect(fetched).not.toContain(ROBOTS_URL);
    });

    test('patterns made to be slow to match are matched quickly, on a long path', () => {
      // As a regex, `/.*a.*a…b` against a long run of `a`s backtracks for ages.
      const robots = `User-agent: *\n${Array.from({ length: 200 }, () => `Disallow: /${'*a'.repeat(50)}b`).join('\n')}`;
      const start = performance.now();
      expect(robotsAllows(robots, new URL(`https://site.example.com/${'a'.repeat(2000)}`))).toBe(true);
      expect(performance.now() - start).toBeLessThan(1000);
    });
  });

  test('a page with a feed is followed by its feed: chosen groups change nothing', async () => {
    const page = '<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head><body></body></html>';
    const found = await Effect.runPromise(
      findFeed('marked.example.com', book, { links: ['/a/*'] }).pipe(Effect.provide(site({ 'https://marked.example.com/': page, 'https://marked.example.com/rss.xml': RSS }))),
    );
    expect(found).toMatchObject({ ok: true, feedUrl: 'https://marked.example.com/rss.xml' });
    expect(found).not.toHaveProperty('links');
  });
});
