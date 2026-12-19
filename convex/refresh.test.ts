/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { runScheduledNow } from '../test/convex-scheduled';
import { captureLogs } from '../test/log-lines';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { MAX_INTERVAL, backoff } from './lib/feed/pace';
import { pngHeader } from './lib/feed/fixtures/png';
import review from './lib/feed/fixtures/page-review.html?raw';
import schema from './schema';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

/** Storing a fetch can be made to break, as a limit hit mid-store would (FEE-110). */
const storing = vi.hoisted(() => ({ broken: false }));
vi.mock('./lib/feed/record', async (original) => {
  const real = await original<typeof import('./lib/feed/record')>();
  return {
    ...real,
    storeNewArticles: async (...args: Parameters<typeof real.storeNewArticles>) => {
      if (storing.broken) throw new Error('storing https://a.example.com/feed broke');
      return real.storeNewArticles(...args);
    },
  };
});

const modules = import.meta.glob('./**/*.ts');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 10, 21, 12);
const URL_A = 'https://a.example.com/feed';

/** An RSS document with these Articles, `ago` milliseconds before now. */
const rss = (items: { guid: string; ago: number; title?: string }[], now = Date.now()) =>
  `<rss version="2.0"><channel><title>Example</title><link>https://a.example.com/</link>${items
    .map(
      ({ guid, ago, title }) =>
        `<item><title>${title ?? guid}</title><guid>${guid}</guid><pubDate>${new Date(now - ago).toUTCString()}</pubDate></item>`,
    )
    .join('')}</channel></rss>`;

const network = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  storing.broken = false;
  vi.useFakeTimers();
  vi.setSystemTime(START);
  network.mockReset();
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => network(url, init));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const [a, b] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'a@example.com' }),
    await ctx.db.insert('users', { email: 'b@example.com' }),
  ]);
  return { t, a: t.withIdentity({ subject: a }), b: t.withIdentity({ subject: b }), userA: a };
}

/** User A follows a Feed that starts with these Articles. */
async function follow(s: Awaited<ReturnType<typeof setup>>, items: { guid: string; ago: number }[], headers = {}) {
  network.mockImplementation(async () => new Response(rss(items), { headers }));
  expect(await s.a.action(api.feeds.add, { url: URL_A })).toMatchObject({ ok: true });
  const stored = await s.t.run(async (ctx) => (await ctx.db.query('feeds').first())!);
  return (await feedOf(s, stored._id))!;
}

/** A Feed with its fetch schedule (FEE-54) read alongside, as one record. */
const feedOf = (s: Awaited<ReturnType<typeof setup>>, id: Id<'feeds'>) =>
  s.t.run(async (ctx) => {
    const feed = await ctx.db.get(id);
    const schedule = await ctx.db.query('feedSchedules').withIndex('by_feed', (q) => q.eq('feedId', id)).unique();
    if (!feed) return feed;
    // Every stored Feed has a schedule; a missing one is a bug, not a Feed to read without it.
    if (!schedule) throw new Error(`Feed ${id} has no schedule`);
    const { nextFetchAt, lastFetchedAt, failures, etag, lastModified } = schedule;
    return { ...feed, nextFetchAt, lastFetchedAt, failures, etag, lastModified };
  });

/** Feeds stored straight in the table, each with a schedule due at `nextFetchAt` (now, by default). */
const insertFeeds = (s: Awaited<ReturnType<typeof setup>>, count: number, nextFetchAt = 0) =>
  s.t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      const feedId = await ctx.db.insert('feeds', { userId: s.userA, url: `https://f${i}.example.com/feed`, title: `F${i}` });
      await ctx.db.insert('feedSchedules', { feedId, userId: s.userA, nextFetchAt, failures: 0 });
    }
  });
const refresh = (s: Awaited<ReturnType<typeof setup>>, feedId: Id<'feeds'>) =>
  s.t.action(internal.refresh.refreshFeed, { feedId });

describe('each Feed on its own pace (T19)', () => {
  test('a new Feed is working, with its next check set from its pace', async () => {
    const s = await setup();
    // 4 a day for two weeks: checked every 3 hours.
    const items = Array.from({ length: 56 }, (_, i) => ({ guid: `g${i}`, ago: (i + 1) * 6 * HOUR }));
    const feed = await follow(s, items);
    expect(feed).toMatchObject({ status: 'working', failures: 0, lastFetchedAt: START, nextFetchAt: START + 3 * HOUR });
  });

  test('the cron fetches only Feeds that are due, and leases them so a slow fetch is not doubled', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g0', ago: HOUR }]);
    network.mockClear();

    await s.t.mutation(internal.refresh.scheduleDue, {});
    await runScheduledNow(s.t);
    expect(network).not.toHaveBeenCalled();

    vi.setSystemTime(feed.nextFetchAt! + MINUTE);
    network.mockImplementation(async () => new Response(rss([{ guid: 'g0', ago: HOUR }])));
    await s.t.mutation(internal.refresh.scheduleDue, {});
    await s.t.mutation(internal.refresh.scheduleDue, {});
    await runScheduledNow(s.t);
    expect(network).toHaveBeenCalledTimes(1);
  });

  test('new Articles appear in All; re-fetching never duplicates one', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: 2 * HOUR }]);
    network.mockImplementation(async () =>
      new Response(rss([{ guid: 'g2', ago: 10 * MINUTE, title: 'Fresh' }, { guid: 'g1', ago: 2 * HOUR }])),
    );
    await refresh(s, feed._id);
    await refresh(s, feed._id);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['Fresh', 'g1']);
  });

  // FEE-93: a rare writer's last posts are kept, whatever their age, so their page is never empty.
  test("Articles past the 30 days are stored only when they're among the Feed's five newest", async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    const old = [40, 50, 60, 70, 80, 90].map((days) => ({ guid: `old${days}`, ago: days * DAY }));
    network.mockImplementation(async () => new Response(rss([{ guid: 'g1', ago: HOUR }, ...old])));
    await refresh(s, feed._id);
    expect((await s.a.query(api.articles.all, { feedId: feed._id })).map((r) => r.title)).toEqual(['g1', 'old40', 'old50', 'old60', 'old70']);
  });

  test('a Feed whose posts are all months old keeps its five newest when it is added', async () => {
    const s = await setup();
    const feed = await follow(
      s,
      [45, 60, 90, 120, 150, 200, 250].map((days) => ({ guid: `p${days}`, ago: days * DAY })),
    );
    expect((await s.a.query(api.articles.all, { feedId: feed._id })).map((r) => r.title)).toEqual(['p45', 'p60', 'p90', 'p120', 'p150']);
  });
});

// FEED-173: an Article whose date can't be read is never passed off as new when its Feed is added.
describe('Articles whose dates cannot be read (FEED-173)', () => {
  const URL_B = 'https://b.example.com/feed';
  /** An RSS document whose Articles carry no date it can read. */
  const undated = (guids: string[]) =>
    `<rss version="2.0"><channel><title>Undated</title><link>https://b.example.com/</link>${guids
      .map((guid, i) => `<item><title>${guid}</title><guid>${guid}</guid>${i % 2 ? '<pubDate>sometime</pubDate>' : ''}</item>`)
      .join('')}</channel></rss>`;

  async function followBoth(s: Awaited<ReturnType<typeof setup>>, guids: string[]) {
    await follow(s, [{ guid: 'dated', ago: 2 * DAY }]);
    network.mockImplementation(async () => new Response(undated(guids)));
    const added = await s.a.action(api.feeds.add, { url: URL_B });
    expect(added).toMatchObject({ ok: true });
    return (added as { feedId: Id<'feeds'> }).feedId;
  }

  test("adding a Feed with no readable dates puts none of its Articles ahead of other Feeds' in All; its page shows its five newest, in feed order (Q1, Q36)", async () => {
    const s = await setup();
    const feedId = await followBoth(s, ['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6']);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['dated']);
    expect((await s.a.query(api.articles.all, { feedId })).map((r) => r.title)).toEqual(['u0', 'u1', 'u2', 'u3', 'u4']);
    // Their made-up times say nothing about how often it posts.
    expect((await feedOf(s, feedId))!.usualGap).toBeUndefined();
  });

  test('a later fetch that finds a new undated Article puts it at the top of All, as new', async () => {
    const s = await setup();
    const feedId = await followBoth(s, ['u0', 'u1']);
    network.mockImplementation(async () => new Response(undated(['fresh', 'u0', 'u1'])));
    vi.setSystemTime(START + HOUR);
    await refresh(s, feedId);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['fresh', 'dated']);
    expect((await s.a.query(api.articles.all, { feedId })).map((r) => r.title)).toEqual(['fresh', 'u0', 'u1']);
  });

  test('a later fetch never passes off the undated Articles skipped on add as new (FEED-214)', async () => {
    const s = await setup();
    const feedId = await followBoth(s, ['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6']);
    vi.setSystemTime(START + HOUR);
    await refresh(s, feedId);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['dated']);
    expect((await s.a.query(api.articles.all, { feedId })).map((r) => r.title)).toEqual(['u0', 'u1', 'u2', 'u3', 'u4']);
  });

  test('the undated Articles kept on add, once cleaned up, never come back as new (FEED-214)', async () => {
    const s = await setup();
    const old = ['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
    // Stored by one fetch, they share its time: compared as a set.
    const fresh = ['n4', 'n3', 'n2', 'n1', 'n0'];
    const feedId = await followBoth(s, old);
    network.mockImplementation(async () => new Response(undated([...fresh, ...old])));
    vi.setSystemTime(START + HOUR);
    await refresh(s, feedId);
    // Five newer posts are its newest now, so the cleanup takes the kept undated ones.
    await s.t.mutation(internal.refresh.cleanupFeed, { feedId, cursor: null });
    expect((await s.a.query(api.articles.all, { feedId })).map((r) => r.title).toSorted()).toEqual(fresh.toSorted());
    vi.setSystemTime(START + 2 * HOUR);
    await refresh(s, feedId);
    expect((await s.a.query(api.articles.all, { feedId })).map((r) => r.title).toSorted()).toEqual(fresh.toSorted());
  });
});

// FEED-215: a typo'd year or a feed with no time zone can date a post ahead of its fetch.
describe('a post dated in the future (FEED-215)', () => {
  test('shows in All at its fetch time, below posts published after it, and is cleaned up like any other', async () => {
    const s = await setup();
    const feed = await follow(s, [
      { guid: 'future', ago: -365 * DAY },
      { guid: 'past', ago: HOUR },
    ]);
    const titles = async () => (await s.a.query(api.articles.all, {})).map((r) => r.title);
    expect(await titles()).toEqual(['future', 'past']);

    vi.setSystemTime(START + HOUR);
    network.mockImplementation(async () => new Response(rss([{ guid: 'later', ago: 0 }, { guid: 'future', ago: -365 * DAY }])));
    await refresh(s, feed._id);
    expect(await titles()).toEqual(['later', 'future', 'past']);

    // Five newer posts are the Feed's newest, so nothing past retention is kept.
    const fresh = ['n0', 'n1', 'n2', 'n3', 'n4'];
    vi.setSystemTime(START + 31 * DAY);
    network.mockImplementation(async () =>
      new Response(rss([...fresh.map((guid, i) => ({ guid, ago: i * MINUTE })), { guid: 'future', ago: -365 * DAY }])),
    );
    await refresh(s, feed._id);
    await s.t.mutation(internal.refresh.cleanupFeed, { feedId: feed._id, cursor: null });
    expect(await titles()).toEqual(fresh);
  });
});

describe("a page's h-feed (FEED-164)", () => {
  /** A page marking up these posts as an h-feed, `ago` milliseconds before now. */
  const hFeedPage = (posts: { slug: string; ago: number }[]) =>
    `<html><head><title>Marked</title></head><body><main class="h-feed">${posts
      .map(({ slug, ago }) => `<article class="h-entry"><a class="u-url p-name" href="/${slug}">${slug}</a><time class="dt-published" datetime="${new Date(Date.now() - ago).toISOString()}"></time></article>`)
      .join('')}</main></body></html>`;

  test('a page added for its h-feed is followed at the page, and each check reads its new posts into All', async () => {
    const s = await setup();
    let posts = [{ slug: 'first', ago: 2 * HOUR }];
    network.mockImplementation(async (url) => (url === 'https://marked.example.com/' ? new Response(hFeedPage(posts)) : new Response('', { status: 404 })));
    expect(await s.a.action(api.feeds.add, { url: 'marked.example.com' })).toMatchObject({ ok: true });
    const feed = await s.t.run(async (ctx) => (await ctx.db.query('feeds').first())!);
    expect(feed).toMatchObject({ url: 'https://marked.example.com/', title: 'Marked' });

    posts = [{ slug: 'second', ago: 10 * MINUTE }, ...posts];
    await refresh(s, feed._id);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['second', 'first']);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working', failures: 0 });
  });
});

describe('a page followed by its links (FEED-229)', () => {
  const PAGE = 'https://picks.example.com/city';
  const REVIEWS = '/city/reviews/*';
  const GUIDES = '/city/guides/*';
  /** The page with these links, each called by its last part; `head` goes in its head. */
  const linksPage = (paths: string[], head = '') =>
    `<html><head><title>Picks</title>${head}</head><body>${paths.map((path) => `<a href="${path}">${path.split('/').pop()}</a>`).join('')}</body></html>`;
  const reviews = (...slugs: string[]) => slugs.map((slug) => `/city/reviews/${slug}`);
  const guides = (...slugs: string[]) => slugs.map((slug) => `/city/guides/${slug}`);

  /** User A follows the page's reviews and guides, the page starting with these links. */
  async function followPage(s: Awaited<ReturnType<typeof setup>>, paths: string[], headers = {}, linked: Record<string, string> = {}) {
    let body = linksPage(paths);
    let answer = (): Response => new Response(body, { headers });
    network.mockImplementation(async (url) =>
      url === PAGE ? answer() : url in linked ? new Response(linked[url], { headers: { 'content-type': 'text/html' } }) : new Response('', { status: 404 }),
    );
    expect(await s.a.action(api.feeds.add, { url: PAGE, links: [REVIEWS, GUIDES] })).toMatchObject({ ok: true });
    const feed = await s.t.run(async (ctx) => (await ctx.db.query('feeds').first())!);
    return {
      feed,
      /** The page now lists these links. */
      lists: (next: string[], head = '') => (body = linksPage(next, head)),
      answers: (next: () => Response) => (answer = next),
    };
  }
  const all = async (s: Awaited<ReturnType<typeof setup>>) => (await s.a.query(api.articles.all, {})).map((row) => row.title);
  const listing = (s: Awaited<ReturnType<typeof setup>>) => s.t.run(async (ctx) => (await ctx.db.query('feedSchedules').first())!.listing);

  test('a link new to the page arrives in All dated at the check, titled by its words, even after links the Feed holds', async () => {
    const s = await setup();
    const page = await followPage(s, [...reviews('a', 'b', 'c'), ...guides('best-x', 'best-y', 'best-z')]);
    expect(await all(s)).toEqual([]);

    vi.setSystemTime(START + HOUR);
    // New ones after held ones in page order still arrive (T81 never applies); the site's own dates are never read.
    const jsonLd = `<script type="application/ld+json">{"@type":"Review","datePublished":"2020-01-01"}</script>`;
    page.lists([...reviews('a', 'new-one', 'b', 'c'), ...guides('best-x', 'best-y', 'best-z', 'best-new')], jsonLd);
    await refresh(s, page.feed._id);
    expect((await all(s)).sort()).toEqual(['best-new', 'new-one']);
    const arrived = await s.t.run(async (ctx) => (await ctx.db.query('articles').collect()).filter((article) => !article.undated));
    expect(arrived.map(({ publishedAt }) => publishedAt)).toEqual([START + HOUR, START + HOUR]);
    expect(await listing(s)).toHaveLength(8);
    expect(await feedOf(s, page.feed._id)).toMatchObject({ status: 'working', failures: 0, title: page.feed.title });

    // Living guides that stay on the page never come back as new, and a link seen once arrives once.
    vi.setSystemTime(START + 2 * HOUR);
    await refresh(s, page.feed._id);
    expect(await all(s)).toHaveLength(2);
  });

  test('a link that left the page and came back, while the Feed still holds it, is not new', async () => {
    const s = await setup();
    const page = await followPage(s, reviews('a', 'b', 'c'));
    page.lists(reviews('b', 'c', 'd'));
    await refresh(s, page.feed._id);
    expect(await listing(s)).not.toContain('https://picks.example.com/city/reviews/a');
    page.lists(reviews('a', 'b', 'c', 'd'));
    await refresh(s, page.feed._id);
    expect(await all(s)).toEqual(['d']);
  });

  test('links outside the chosen groups are ignored, and a link on the page twice arrives once', async () => {
    const s = await setup();
    const page = await followPage(s, reviews('a', 'b', 'c'));
    page.lists([...reviews('a', 'b', 'c', 'twice', 'twice'), '/city/cuisines/thai', '/city/cuisines/american', '/city/cuisines/pizza', '/elsewhere/reviews/x']);
    await refresh(s, page.feed._id);
    expect(await all(s)).toEqual(['twice']);
  });

  test('a page that no longer has any of its chosen groups fails the check as not-a-feed', async () => {
    const s = await setup();
    const page = await followPage(s, reviews('a', 'b', 'c'));
    page.lists(['/city/cuisines/thai', '/city/cuisines/american', '/city/cuisines/pizza']);
    await refresh(s, page.feed._id);
    expect(await feedOf(s, page.feed._id)).toMatchObject({ status: 'failing', failure: 'not-a-feed', failures: 1 });
    expect(await listing(s)).toHaveLength(3);
  });

  describe("its Articles take their title, picture and Subtitle from their own pages (FEED-231)", () => {
    const LEOS = 'https://picks.example.com/city/reviews/leos';
    const rowOf = async (s: Awaited<ReturnType<typeof setup>>, link: string) =>
      s.t.run(async (ctx) => (await ctx.db.query('articles').collect()).find((article) => article.link === link)!);

    test("a link a check finds reads its page once: the row has the page's title, picture and Subtitle, dated when first seen", async () => {
      const s = await setup();
      const page = await followPage(s, reviews('a', 'b', 'c'), {}, { [LEOS]: review });
      await runScheduledNow(s.t);
      page.lists(reviews('a', 'leos', 'b', 'c'));
      const checkedAt = Date.now();
      await refresh(s, page.feed._id);
      await runScheduledNow(s.t);
      const row = await rowOf(s, LEOS);
      expect(row).toMatchObject({
        title: "Leo's Steaks Review",
        subtitle: 'A tiny counter in Logan Square doing one sandwich, very well.',
        imageUrl: 'https://res.cloudinary.example/leos-steaks.jpg',
      });
      // Dated when first seen, never by the page's own 2019 date.
      expect(row.publishedAt).toBeGreaterThanOrEqual(checkedAt);
      expect(row.publishedAt).toBeLessThan(checkedAt + MINUTE);
      expect(row.undated).toBeUndefined();
      expect(network.mock.calls.filter(([url]) => url === LEOS)).toHaveLength(1);
      // The page holds no Article to read: the Reading view offers it to open, as any such Article (Q6).
      expect(await s.a.query(api.articles.get, { id: (await rowOf(s, LEOS))._id })).toMatchObject({ page: 'unavailable', title: "Leo's Steaks Review" });
    });

    test("the links stored on add read their pages too; one that can't be read keeps its link text", async () => {
      const s = await setup();
      await followPage(s, reviews('leos', 'gone', 'c'), {}, { [LEOS]: review });
      await runScheduledNow(s.t);
      expect(await rowOf(s, LEOS)).toMatchObject({ title: "Leo's Steaks Review", imageUrl: 'https://res.cloudinary.example/leos-steaks.jpg' });
      const gone = await rowOf(s, 'https://picks.example.com/city/reviews/gone');
      expect(gone).toMatchObject({ title: 'gone' });
      expect(gone).not.toHaveProperty('imageUrl');
    });

    test('at most 10 pages are read a check; the rest keep their link text', async () => {
      const s = await setup();
      const page = await followPage(s, reviews('a', 'b', 'c'));
      await runScheduledNow(s.t);
      network.mockClear();
      const many = Array.from({ length: 12 }, (_, i) => `n${i}`);
      page.lists(reviews('a', 'b', 'c', ...many));
      await refresh(s, page.feed._id);
      await runScheduledNow(s.t);
      const read = network.mock.calls.map(([url]) => url).filter((url) => url.includes('/reviews/n'));
      expect(read).toHaveLength(10);
      expect((await all(s)).sort()).toEqual([...many].sort());
    });
  });

  test('checks send back the validators the page gave; an unchanged page keeps everything', async () => {
    const s = await setup();
    const page = await followPage(s, reviews('a', 'b', 'c'), { etag: '"p1"' });
    await refresh(s, page.feed._id);
    expect(await feedOf(s, page.feed._id)).toMatchObject({ etag: '"p1"' });

    page.answers(() => new Response(null, { status: 304 }));
    vi.setSystemTime(START + HOUR);
    await refresh(s, page.feed._id);
    expect(new Headers(network.mock.calls.at(-1)![1].headers).get('if-none-match')).toBe('"p1"');
    expect(await feedOf(s, page.feed._id)).toMatchObject({ status: 'working', lastFetchedAt: START + HOUR });
    expect(await listing(s)).toHaveLength(3);
  });
});

describe('conditional requests (T19)', () => {
  test("sends back the Feed's validators; a 304 keeps everything and sets the next check", async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }], { etag: '"v1"', 'last-modified': 'Sat, 21 Nov 2026 11:00:00 GMT' });
    expect(feed).toMatchObject({ etag: '"v1"', lastModified: 'Sat, 21 Nov 2026 11:00:00 GMT' });

    vi.setSystemTime(START + HOUR);
    network.mockImplementation(async () => new Response(null, { status: 304 }));
    await refresh(s, feed._id);
    const headers = new Headers(network.mock.calls.at(-1)![1].headers);
    expect(headers.get('if-none-match')).toBe('"v1"');
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working', lastFetchedAt: START + HOUR, etag: '"v1"' });
    expect(await s.a.query(api.articles.all, {})).toHaveLength(1);
  });
});

describe('Feeds and Articles stored before rows were complete (FEE-27)', () => {
  test('an Article stored without a lead image gains one when its Feed has it', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockImplementation(
      async () =>
        new Response(
          `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>T</title><item><title>g1</title><guid>g1</guid><media:thumbnail url="https://cdn.example.com/g1.jpg"/></item></channel></rss>`,
        ),
    );
    await refresh(s, feed._id);
    expect((await s.a.query(api.articles.all, {}))[0].imageUrl).toBe('https://cdn.example.com/g1.jpg');
  });
});

describe('a Feed that stops working (Q7)', () => {
  test.each([
    ['times out', () => new Promise<Response>(() => {})],
    ['returns an HTTP error', async () => new Response('down', { status: 502 })],
    ['serves invalid XML', async () => new Response('<html><body>Moved</body></html>')],
  ])('one that %s is marked not working, keeps its Articles, and backs off', async (_case, answer) => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockImplementation(answer);

    vi.setSystemTime(START + HOUR);
    const done = refresh(s, feed._id);
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
    const failed = (await feedOf(s, feed._id))!;
    expect(failed).toMatchObject({ status: 'failing', failures: 1 });
    // Backed off from when the failure was known (after the 10-second timeout, for that case).
    expect(failed.nextFetchAt).toBe(failed.lastFetchedAt! + backoff(1));
    expect(await s.a.query(api.articles.all, {})).toHaveLength(1);

    // Not retried on every tick: nothing is due until the backoff passes.
    network.mockClear();
    vi.setSystemTime(START + HOUR + 10 * MINUTE);
    await s.t.mutation(internal.refresh.scheduleDue, {});
    await runScheduledNow(s.t);
    expect(network).not.toHaveBeenCalled();
  });

  test('failures in a row back off further, and a Feed that works again is marked working', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockImplementation(async () => new Response('down', { status: 500 }));
    await refresh(s, feed._id);
    await refresh(s, feed._id);
    await refresh(s, feed._id);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'failing', failures: 3, nextFetchAt: START + backoff(3) });

    network.mockImplementation(async () => new Response(rss([{ guid: 'g1', ago: HOUR }])));
    await refresh(s, feed._id);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working', failures: 0, nextFetchAt: START + MAX_INTERVAL });
  });
});

describe('a network blip is retried, not counted against the Feed (FEE-111)', () => {
  /** Refreshes `feed` an hour on, letting the fake clock run through any retries. */
  async function refreshLater(s: Awaited<ReturnType<typeof setup>>, feedId: Id<'feeds'>) {
    vi.setSystemTime(START + HOUR);
    const done = refresh(s, feedId);
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
  }

  test('a dropped connection, then an answer, stores the new Articles and leaves the Feed working', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockClear();
    let tries = 0;
    network.mockImplementation(async () =>
      tries++ === 0 ? Promise.reject(new TypeError('connection reset')) : new Response(rss([{ guid: 'g1', ago: 2 * HOUR }, { guid: 'g2', ago: 0 }])),
    );
    await refreshLater(s, feed._id);
    expect(network).toHaveBeenCalledTimes(2);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working', failures: 0 });
    expect(await s.a.query(api.articles.all, {})).toHaveLength(2);
  });

  test('a Feed busy on every try is tried three times, then marked failing and backs off as before (Q7)', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockReset();
    // A 502: a 429 or 503 is the site asking to wait, which isn't a failure (FEED-171).
    network.mockImplementation(async () => new Response('busy', { status: 502 }));
    await refreshLater(s, feed._id);
    expect(network).toHaveBeenCalledTimes(3);
    const failed = (await feedOf(s, feed._id))!;
    expect(failed).toMatchObject({ status: 'failing', failures: 1 });
    expect(failed.nextFetchAt).toBe(failed.lastFetchedAt! + backoff(1));
  });

  test('a 404 reaches the network once', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockReset();
    network.mockImplementation(async () => new Response('gone', { status: 404 }));
    await refreshLater(s, feed._id);
    expect(network).toHaveBeenCalledTimes(1);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'failing', failures: 1 });
  });
});

describe('a bug is kept apart from an ordinary failure (FEE-110)', () => {
  test('a defect while storing a fetch is recorded as a failure, the Feed backs off, and nothing logged names its URL (Q7, Q9)', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    storing.broken = true;
    network.mockImplementation(async () => new Response(rss([{ guid: 'g2', ago: 0 }])));
    vi.setSystemTime(START + HOUR);
    await refresh(s, feed._id);
    const failed = (await feedOf(s, feed._id))!;
    expect(failed).toMatchObject({ status: 'failing', failures: 1 });
    expect(failed.nextFetchAt).toBe(failed.lastFetchedAt! + backoff(1));
    expect(await s.a.query(api.articles.all, {})).toHaveLength(1);
    expect(JSON.stringify(logged.flatMap((spy) => spy.mock.calls))).not.toContain(URL_A);
    logged.forEach((spy) => spy.mockRestore());
  });

  test('a pull whose storing breaks for one Feed still records it as failing, and still answers', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    storing.broken = true;
    vi.setSystemTime(START + HOUR);
    expect(await s.a.action(api.feeds.refreshAll, {})).toBe(START + HOUR);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'failing', failures: 1 });
  });
});

describe('what the server logs about fetching (FEE-113, Q9)', () => {
  test("a fetch logs the Feed's id, its outcome and how long it took, and never its URL", async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    const logs = captureLogs();
    network.mockImplementation(async () => new Response(rss([{ guid: 'g1', ago: HOUR }, { guid: 'g2', ago: 0 }])));
    vi.setSystemTime(START + HOUR);
    await refresh(s, feed._id);
    expect(logs.lines('fetch')).toEqual([
      expect.objectContaining({ level: 'INFO', annotations: expect.objectContaining({ feedId: feed._id, outcome: 'fetched' }), spans: { fetch: expect.any(Number) } }),
    ]);
    expect(logs.all()).not.toContain('a.example.com');
    logs.restore();
  });

  test('a Feed failing after its retries logs each retry and the failure with its reason, by id only', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    const logs = captureLogs();
    network.mockImplementation(async () => new Response('busy', { status: 502 }));
    vi.setSystemTime(START + HOUR);
    const done = refresh(s, feed._id);
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
    const retries = logs.lines('network blip, retrying');
    expect(retries).toHaveLength(2);
    for (const line of retries) expect(line).toMatchObject({ level: 'WARN', annotations: { feedId: feed._id } });
    expect(logs.lines('fetch')).toEqual([
      expect.objectContaining({ annotations: expect.objectContaining({ feedId: feed._id, outcome: 'failed', reason: 'unreachable' }) }),
    ]);
    expect(logs.all()).not.toContain('a.example.com');
    logs.restore();
  });

  test('a defect while storing is logged as an error with its cause, the URL in it removed', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    const logs = captureLogs();
    storing.broken = true;
    network.mockImplementation(async () => new Response(rss([{ guid: 'g2', ago: 0 }])));
    vi.setSystemTime(START + HOUR);
    await refresh(s, feed._id);
    const [defect] = logs.lines('defect while fetching a Feed');
    expect(defect).toMatchObject({ level: 'ERROR', annotations: { feedId: feed._id } });
    expect(defect.cause).toContain('storing [url] broke');
    expect(logs.all()).not.toContain('a.example.com');
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'failing', failures: 1 });
    logs.restore();
  });

  test('a pull logs one summary: Feeds fetched and Feeds failed', async () => {
    const s = await setup();
    await insertFeeds(s, 3, START + DAY);
    const logs = captureLogs();
    network.mockImplementation(async (url) => (url.includes('f1.') ? new Response('gone', { status: 404 }) : new Response(rss([]))));
    vi.setSystemTime(START + HOUR);
    await s.a.action(api.feeds.refreshAll, {});
    expect(logs.lines('pull')).toEqual([expect.objectContaining({ level: 'INFO', annotations: expect.objectContaining({ fetched: 3, failed: 1 }) })]);
    expect(logs.all()).not.toMatch(/f\d\.example\.com/);
    logs.restore();
  });
});

describe('fetches that overlap or misbehave', () => {
  test('an older result never overwrites a newer one', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    await s.t.mutation(internal.refresh.recordFailure, { feedId: feed._id, now: START - MINUTE, reason: 'unreachable' });
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working', failures: 0, lastFetchedAt: START });
  });

  test('a fetch that throws is recorded as a failure, so it backs off', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockImplementation(() => {
      throw new Error('not even a rejected promise');
    });
    const done = refresh(s, feed._id);
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'failing', failures: 1 });
  });

  test('a tick with more due Feeds than it starts at once comes back for the rest', async () => {
    const s = await setup();
    await insertFeeds(s, 60);
    network.mockImplementation(async () => new Response(rss([])));
    await s.t.mutation(internal.refresh.scheduleDue, {});
    await runScheduledNow(s.t);
    expect(network).toHaveBeenCalledTimes(60);
  });
});

describe('pulling down fetches every Feed now', () => {
  test("fetches the User's own Feeds, and no one else's", async () => {
    const s = await setup();
    await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockClear();
    vi.setSystemTime(START + HOUR);

    await s.b.action(api.feeds.refreshAll, {});
    expect(network).not.toHaveBeenCalled();
    await s.a.action(api.feeds.refreshAll, {});
    expect(network).toHaveBeenCalledTimes(1);
  });

  test('a pull fetches at most a few Feeds at a time', async () => {
    const s = await setup();
    // Not due: this is about pulling, so the fetch scheduler has nothing to start meanwhile.
    await insertFeeds(s, 12, START + DAY);
    // Answers are held open until released, so overlapping fetches pile up here.
    const waiting: (() => void)[] = [];
    network.mockImplementation(() => new Promise((resolve) => waiting.push(() => resolve(new Response(rss([]))))));
    let done = false;
    const pull = s.a.action(api.feeds.refreshAll, {}).finally(() => (done = true));
    let most = 0;
    for (let i = 0; i < 500 && !done; i++) {
      await vi.advanceTimersByTimeAsync(1);
      most = Math.max(most, waiting.length);
      waiting.splice(0).forEach((release) => release());
    }
    await pull;
    expect(network).toHaveBeenCalledTimes(12);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
  });

  test("one Feed that fails doesn't stop the others, and the pull still answers (FEE-108)", async () => {
    const s = await setup();
    await insertFeeds(s, 6, START + DAY);
    network.mockImplementation(async (url) =>
      url.includes('f2.') ? new Response('gone', { status: 404 }) : new Response(rss([{ guid: `g-${url}`, ago: HOUR }])),
    );
    vi.setSystemTime(START + HOUR);
    expect(await s.a.action(api.feeds.refreshAll, {})).toBe(START + HOUR);
    expect(network).toHaveBeenCalledTimes(6);
    const schedules = await s.t.run((ctx) => ctx.db.query('feedSchedules').collect());
    expect(schedules.filter((schedule) => schedule.lastFetchedAt === START + HOUR)).toHaveLength(6);
    expect(schedules.filter((schedule) => schedule.failures === 1)).toHaveLength(1);
  });

  test("repeated pulls don't refetch a Feed fetched in the last two minutes", async () => {
    const s = await setup();
    await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockClear();
    await s.a.action(api.feeds.refreshAll, {});
    vi.setSystemTime(START + MINUTE);
    await s.a.action(api.feeds.refreshAll, {});
    expect(network).not.toHaveBeenCalled();
  });

  test('signed out, it is refused', async () => {
    const s = await setup();
    await expect(s.t.action(api.feeds.refreshAll, {})).rejects.toThrow(/SIGNED_OUT/);
  });

  // FEE-103: the app holds "Updating…" until its "Updated" line has caught up with what the pull recorded.
  test('a pull answers with the newest fetch it recorded, which the "Updated" line then reads', async () => {
    const s = await setup();
    await follow(s, [{ guid: 'g1', ago: HOUR }]);
    vi.setSystemTime(START + HOUR);
    const until = await s.a.action(api.feeds.refreshAll, {});
    expect(until).toBe(START + HOUR);
    expect(await s.a.query(api.feeds.lastUpdated, {})).toBeGreaterThanOrEqual(until!);
  });

  test("a failed fetch is still a fetch the line counts, so the pull answers with it", async () => {
    const s = await setup();
    await follow(s, [{ guid: 'g1', ago: HOUR }]);
    vi.setSystemTime(START + HOUR);
    // A lasting failure: a busy one (503) is retried first (FEE-111).
    network.mockImplementation(async () => new Response('down', { status: 500 }));
    const until = await s.a.action(api.feeds.refreshAll, {});
    expect(until).toBe(START + HOUR);
    expect(await s.a.query(api.feeds.lastUpdated, {})).toBeGreaterThanOrEqual(until!);
  });

  test('a pull that fetched nothing (every Feed fetched in the last two minutes) answers null', async () => {
    const s = await setup();
    await follow(s, [{ guid: 'g1', ago: HOUR }]);
    expect(await s.a.action(api.feeds.refreshAll, {})).toBeNull();
  });

  test("a pull answers with nothing of another User's", async () => {
    const s = await setup();
    await follow(s, [{ guid: 'g1', ago: HOUR }]);
    vi.setSystemTime(START + HOUR);
    expect(await s.b.action(api.feeds.refreshAll, {})).toBeNull();
  });
});

describe('Try again fetches one failing Feed now (FEE-128)', () => {
  /** User A's Feed, failing since an hour after it was added: not-a-feed, once. */
  async function failing(s: Awaited<ReturnType<typeof setup>>) {
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockImplementation(async () => new Response('<html><body>Moved</body></html>'));
    vi.setSystemTime(START + HOUR);
    await refresh(s, feed._id);
    network.mockClear();
    return feed;
  }

  test('signed out, it is refused, and nothing is fetched (Q10)', async () => {
    const s = await setup();
    const feed = await failing(s);
    await expect(s.t.action(api.feeds.tryAgain, { id: feed._id })).rejects.toThrow(/SIGNED_OUT/);
    expect(network).not.toHaveBeenCalled();
  });

  test("User B can't try again on User A's Feed: not found, nothing fetched, nothing changed (Q10)", async () => {
    const s = await setup();
    const feed = await failing(s);
    const before = await feedOf(s, feed._id);
    expect(await s.b.action(api.feeds.tryAgain, { id: feed._id })).toBe('not-found');
    expect(network).not.toHaveBeenCalled();
    expect(await feedOf(s, feed._id)).toEqual(before);
  });

  test.each([['not an id'], ['x'.repeat(200)]])('an id that is no Feed is not found: %#', async (id) => {
    const s = await setup();
    expect(await s.a.action(api.feeds.tryAgain, { id })).toBe('not-found');
    expect(network).not.toHaveBeenCalled();
  });

  test('a fetch that works clears the failure and brings new Articles, as a scheduled one does', async () => {
    const s = await setup();
    const feed = await failing(s);
    network.mockImplementation(async () => new Response(rss([{ guid: 'g1', ago: 2 * HOUR }, { guid: 'g2', ago: MINUTE }])));
    vi.setSystemTime(START + 2 * HOUR);
    expect(await s.a.action(api.feeds.tryAgain, { id: feed._id })).toBe('working');
    expect(network).toHaveBeenCalledTimes(1);
    const after = await feedOf(s, feed._id);
    expect(after).toMatchObject({ status: 'working', failures: 0 });
    expect(after).not.toHaveProperty('failingSince');
    expect(after).not.toHaveProperty('failure');
    expect(await s.a.query(api.articles.all, {})).toHaveLength(2);
  });

  test('a fetch that fails updates why, keeps since when, and backs off further (Q7)', async () => {
    const s = await setup();
    const feed = await failing(s);
    network.mockImplementation(async () => new Response('down', { status: 500 }));
    vi.setSystemTime(START + 2 * HOUR);
    expect(await s.a.action(api.feeds.tryAgain, { id: feed._id })).toBe('failing');
    const after = await feedOf(s, feed._id);
    expect(after).toMatchObject({ status: 'failing', failure: 'unreachable', failures: 2, failingSince: START + HOUR, lastFetchedAt: START + 2 * HOUR });
    expect(after!.nextFetchAt).toBe(START + 2 * HOUR + backoff(2));
  });

  test('a working Feed can be tried again too, and stays working', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    expect(await s.a.action(api.feeds.tryAgain, { id: feed._id })).toBe('working');
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working', failures: 0 });
  });
});

describe('New address moves a Feed to a new address, keeping its Articles (FEE-129)', () => {
  const URL_B = 'https://b.example.com/feed';
  const page = (links: string[]) =>
    new Response(links.map((href) => `<link rel="alternate" type="application/rss+xml" title="${href}" href="${href}">`).join(''), {
      headers: { 'content-type': 'text/html' },
    });
  /** User A's Feed at URL_A, holding g1, now failing: not-a-feed. */
  async function failing(s: Awaited<ReturnType<typeof setup>>) {
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    await s.t.run((ctx) => ctx.db.patch(feed._id, { iconUrl: 'https://a.example.com/icon.png' }));
    network.mockImplementation(async () => new Response('<html><body>Moved</body></html>'));
    vi.setSystemTime(START + HOUR);
    await refresh(s, feed._id);
    network.mockReset();
    return (await feedOf(s, feed._id))!;
  }
  /** The network answers by address; anything else is a 404. */
  const route = (routes: Record<string, () => Response>) =>
    network.mockImplementation(async (url) => routes[url]?.() ?? new Response('gone', { status: 404 }));

  test('signed out, it is refused, and nothing is fetched (Q10)', async () => {
    const s = await setup();
    const feed = await failing(s);
    await expect(s.t.action(api.feeds.newAddress, { id: feed._id, url: URL_B })).rejects.toThrow(/SIGNED_OUT/);
    expect(network).not.toHaveBeenCalled();
  });

  test("User B can't change User A's Feed's address: not found, nothing fetched, nothing changed (Q10)", async () => {
    const s = await setup();
    const feed = await failing(s);
    expect(await s.b.action(api.feeds.newAddress, { id: feed._id, url: URL_B })).toEqual({ ok: false, reason: 'not-found' });
    expect(network).not.toHaveBeenCalled();
    expect(await feedOf(s, feed._id)).toEqual(feed);
  });

  test('a working feed at the new address replaces the old one: same Feed, name, icon and Articles, none repeated, working again', async () => {
    const s = await setup();
    const feed = await failing(s);
    route({ [URL_B]: () => new Response(rss([{ guid: 'g1', ago: 2 * HOUR }, { guid: 'g2', ago: MINUTE }])) });
    vi.setSystemTime(START + 2 * HOUR);
    // It answers with the Feed's id only: never an address (Q9).
    expect(await s.a.action(api.feeds.newAddress, { id: feed._id, url: URL_B })).toEqual({ ok: true, feedId: feed._id });
    const moved = (await feedOf(s, feed._id))!;
    expect(moved).toMatchObject({ url: URL_B, title: feed.title, iconUrl: 'https://a.example.com/icon.png', status: 'working', failures: 0, lastFetchedAt: START + 2 * HOUR });
    expect(moved).not.toHaveProperty('failingSince');
    expect(moved).not.toHaveProperty('failure');
    const articles = await s.a.query(api.articles.all, {});
    expect(articles.map((article: { title?: string }) => article.title).sort()).toEqual(['g1', 'g2']);
    expect(await s.t.run(async (ctx) => (await ctx.db.query('feeds').collect()).length)).toBe(1);
  });

  test("a website leads to its one feed, as adding does (T21); several are offered to choose, and nothing changes yet", async () => {
    const s = await setup();
    const feed = await failing(s);
    route({ 'https://b.example.com/': () => page(['/one.xml', '/two.xml']) });
    const result = await s.a.action(api.feeds.newAddress, { id: feed._id, url: 'b.example.com' });
    expect(result).toMatchObject({ ok: false, reason: 'choose' });
    expect(await feedOf(s, feed._id)).toEqual(feed);

    route({ 'https://b.example.com/': () => page(['/one.xml']), 'https://b.example.com/one.xml': () => new Response(rss([{ guid: 'g1', ago: HOUR }])) });
    expect(await s.a.action(api.feeds.newAddress, { id: feed._id, url: 'b.example.com' })).toEqual({ ok: true, feedId: feed._id });
    expect(await feedOf(s, feed._id)).toMatchObject({ url: 'https://b.example.com/one.xml', status: 'working' });
  });

  test("an address another of the User's Feeds uses is refused with that Feed, before anything is fetched (T22)", async () => {
    const s = await setup();
    const feed = await failing(s);
    const other = await s.t.run((ctx) => ctx.db.insert('feeds', { userId: s.userA, url: URL_B, title: 'Calm Notes' }));
    expect(await s.a.action(api.feeds.newAddress, { id: feed._id, url: URL_B })).toEqual({ ok: false, reason: 'already-added', title: 'Calm Notes', feedId: other });
    expect(network).not.toHaveBeenCalled();
    expect(await feedOf(s, feed._id)).toEqual(feed);
  });

  test("another User's Feed at that address doesn't count: Feeds are per User", async () => {
    const s = await setup();
    const feed = await failing(s);
    const [, userB] = await s.t.run(async (ctx) => (await ctx.db.query('users').collect()).map((user) => user._id));
    await s.t.run((ctx) => ctx.db.insert('feeds', { userId: userB, url: URL_B, title: 'Theirs' }));
    route({ [URL_B]: () => new Response(rss([{ guid: 'g1', ago: HOUR }])) });
    expect(await s.a.action(api.feeds.newAddress, { id: feed._id, url: URL_B })).toEqual({ ok: true, feedId: feed._id });
  });

  test("the Feed's own address is no other Feed's: it's fetched, and fails as before", async () => {
    const s = await setup();
    const feed = await failing(s);
    route({});
    expect(await s.a.action(api.feeds.newAddress, { id: feed._id, url: URL_A })).toMatchObject({ ok: false });
    expect(network).toHaveBeenCalled();
  });

  test.each([
    ['not an address', 'ftp://b.example.com/feed', 'invalid-url'],
    ['a page with no feed', 'https://b.example.com/', 'no-feed-found'],
    ['a dead address', URL_B, 'unreachable'],
  ])("%s returns adding's reason, and the Feed is unchanged", async (_case, url, reason) => {
    const s = await setup();
    const feed = await failing(s);
    route({ 'https://b.example.com/': () => page([]), [URL_B]: () => new Response('down', { status: 500 }) });
    expect(await s.a.action(api.feeds.newAddress, { id: feed._id, url })).toEqual({ ok: false, reason });
    expect(await feedOf(s, feed._id)).toEqual(feed);
  });

  test('nothing the server logs names either address (Q9)', async () => {
    const s = await setup();
    const feed = await failing(s);
    const logs = captureLogs();
    route({ [URL_B]: () => new Response(rss([{ guid: 'g1', ago: HOUR }])) });
    await s.a.action(api.feeds.newAddress, { id: feed._id, url: URL_B });
    expect(logs.all()).not.toMatch(/example\.com/);
    logs.restore();
  });
});

describe('cleaning up old Articles (P14)', () => {
  test('deletes Articles and their bodies 30 days after publication, and keeps newer ones', async () => {
    const s = await setup();
    // A busy Feed: its five newest are recent, so the old one isn't one it keeps (FEE-93).
    const feed = await follow(s, [
      { guid: 'old', ago: 29 * DAY },
      ...[1, 2, 3, 4, 5].map((hours) => ({ guid: `new${hours}`, ago: hours * HOUR })),
    ]);
    vi.setSystemTime(START + 2 * DAY);
    await s.t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(s.t);
    expect((await s.a.query(api.articles.all, { feedId: feed._id })).map((r) => r.title)).toEqual(['new1', 'new2', 'new3', 'new4', 'new5']);
    expect(await s.t.run((ctx) => ctx.db.query('articleBodies').take(1000))).toHaveLength(5);
  });

  // FEE-93: the cleanup keeps each Feed's five newest, so a rare writer never empties out.
  test("keeps each Feed's five newest, however old, and deletes its other old Articles", async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g0', ago: HOUR }]);
    await s.t.run(async (ctx) => {
      for (let i = 1; i <= 8; i++) {
        const articleId = await ctx.db.insert('articles', { userId: s.userA, feedId: feed._id, guid: `o${i}`, title: `o${i}`, publishedAt: START - (30 + i) * DAY });
        await ctx.db.insert('articleBodies', { userId: s.userA, articleId, blocks: [], omitted: [] });
      }
    });
    await s.t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(s.t);
    expect((await s.a.query(api.articles.all, { feedId: feed._id })).map((r) => r.title)).toEqual(['g0', 'o1', 'o2', 'o3', 'o4']);
    expect(await s.t.run((ctx) => ctx.db.query('articleBodies').take(1000))).toHaveLength(5);
  });

  test('a busy Feed loses everything past 30 days, since its five newest are recent', async () => {
    const s = await setup();
    const feed = await follow(
      s,
      [1, 2, 3, 4, 5, 6].map((hours) => ({ guid: `n${hours}`, ago: hours * HOUR })),
    );
    await s.t.run(async (ctx) => {
      await ctx.db.insert('articles', { userId: s.userA, feedId: feed._id, guid: 'stale', title: 'stale', publishedAt: START - 40 * DAY });
    });
    await s.t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(s.t);
    expect((await s.a.query(api.articles.all, { feedId: feed._id })).map((r) => r.title)).not.toContain('stale');
  });

  test('a large backlog is deleted over several runs, in batches', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g0', ago: HOUR }]);
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 600; i++) {
        const articleId = await ctx.db.insert('articles', {
          userId: s.userA,
          feedId: feed._id,
          guid: `x${i}`,
          title: `x${i}`,
          publishedAt: START - 40 * DAY,
        });
        await ctx.db.insert('articleBodies', { userId: s.userA, articleId, blocks: [], omitted: [] });
      }
    });
    await s.t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(s.t);
    // The Feed's five newest stay: its recent one and four of the old ones, even with identical publish times.
    expect(await s.t.run((ctx) => ctx.db.query('articles').take(1000))).toHaveLength(5);
    expect(await s.t.run((ctx) => ctx.db.query('articleBodies').take(1000))).toHaveLength(5);
  });

  // FEE-93: All stays about what's new; a rare writer's kept old posts show on its own page, not at All's bottom.
  test("All shows only the last 30 days, while a Feed's page shows its kept older posts", async () => {
    const s = await setup();
    const feed = await follow(s, [
      { guid: 'recent', ago: HOUR },
      { guid: 'months', ago: 90 * DAY },
    ]);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['recent']);
    expect((await s.a.query(api.articles.all, { feedId: feed._id })).map((r) => r.title)).toEqual(['recent', 'months']);
  });

  test("another User can't read a Feed's kept posts", async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'months', ago: 90 * DAY }]);
    expect(await s.b.query(api.articles.all, { feedId: feed._id })).toEqual([]);
  });
});

describe('images are sized when their Articles are first stored (FEE-166)', () => {
  /** A feed whose Articles each carry one image in their text: `img/<guid>.png`. */
  const withImages = (guids: string[]) =>
    `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Example</title><link>https://a.example.com/</link>${guids
      .map(
        (guid, i) =>
          `<item><title>${guid}</title><guid>${guid}</guid><link>https://a.example.com/${guid}</link><pubDate>${new Date(Date.now() - (i + 1) * HOUR).toUTCString()}</pubDate>` +
          `<content:encoded><![CDATA[<p>Text.</p><img src="https://a.example.com/img/${guid}.png">]]></content:encoded></item>`,
      )
      .join('')}</channel></rss>`;
  const serve = (guids: string[]) =>
    network.mockImplementation(async (url) =>
      url.startsWith('https://a.example.com/img/') ? new Response(pngHeader(800, 1200), { status: 200 }) : new Response(withImages(guids)),
    );
  const imageReads = () => network.mock.calls.filter(([url]) => url.startsWith('https://a.example.com/img/')).map(([url]) => url);

  test("a fetch reads the headers of its new Articles' images only, never again for those it already holds", async () => {
    const s = await setup();
    serve(['g1']);
    expect(await s.a.action(api.feeds.add, { url: URL_A })).toMatchObject({ ok: true });
    const feedId = (await s.t.run(async (ctx) => (await ctx.db.query('feeds').first())!))._id;
    expect(imageReads()).toEqual(['https://a.example.com/img/g1.png']);

    serve(['g2', 'g1']);
    await refresh(s, feedId);
    expect(imageReads()).toEqual(['https://a.example.com/img/g1.png', 'https://a.example.com/img/g2.png']);
    const bodies = await s.t.run((ctx) => ctx.db.query('articleBodies').collect());
    expect(bodies.flatMap((body) => body.blocks).filter((block) => block.type === 'image')).toEqual([
      expect.objectContaining({ width: 800, height: 1200 }),
      expect.objectContaining({ width: 800, height: 1200 }),
    ]);
  });

  test('New address reads the headers of the Articles the Feed gains only (FEE-129)', async () => {
    const s = await setup();
    serve(['g1']);
    expect(await s.a.action(api.feeds.add, { url: URL_A })).toMatchObject({ ok: true });
    const feedId = (await s.t.run(async (ctx) => (await ctx.db.query('feeds').first())!))._id;
    // The same Articles at a new address, and one more.
    serve(['g2', 'g1']);
    expect(await s.a.action(api.feeds.newAddress, { id: feedId, url: 'https://a.example.com/new-feed' })).toMatchObject({ ok: true });
    expect(imageReads()).toEqual(['https://a.example.com/img/g1.png', 'https://a.example.com/img/g2.png']);
  });
});

describe('a feed that changes its post ids shows each post once (FEED-174)', () => {
  /** Posts under these guids; each links to `link` (none when null) and carries `img/<post>.png`. */
  type Post = { guid: string; post: string; link?: string | null };
  const feedOf = (posts: Post[]) =>
    `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Example</title><link>https://a.example.com/</link>${posts
      .map(({ guid, post, link }, i) => {
        const href = link === null ? '' : `<link>${link ?? `https://a.example.com/${post}`}</link>`;
        return (
          `<item><title>${post}</title><guid isPermaLink="false">${guid}</guid>${href}<pubDate>${new Date(Date.now() - (i + 1) * HOUR).toUTCString()}</pubDate>` +
          `<content:encoded><![CDATA[<p>Text.</p><img src="https://a.example.com/img/${post}.png">]]></content:encoded></item>`
        );
      })
      .join('')}</channel></rss>`;
  const serve = (posts: Post[]) =>
    network.mockImplementation(async (url) =>
      url.startsWith('https://a.example.com/img/') ? new Response(pngHeader(800, 1200), { status: 200 }) : new Response(feedOf(posts)),
    );
  const imageReads = () => network.mock.calls.filter(([url]) => url.startsWith('https://a.example.com/img/')).length;
  async function added(posts: Post[]) {
    const s = await setup();
    serve(posts);
    expect(await s.a.action(api.feeds.add, { url: URL_A })).toMatchObject({ ok: true });
    const feedId = (await s.t.run(async (ctx) => (await ctx.db.query('feeds').first())!))._id;
    return { s, feedId };
  }
  const titles = async (s: Awaited<ReturnType<typeof setup>>) => (await s.a.query(api.articles.all, {})).map((r) => r.title);

  test('the same posts fetched under new guids add nothing, and All lists each once', async () => {
    const { s, feedId } = await added([{ guid: 'a1', post: 'one' }, { guid: 'a2', post: 'two' }]);
    serve([{ guid: 'b1', post: 'one' }, { guid: 'b2', post: 'two' }]);
    await refresh(s, feedId);
    serve([{ guid: 'c0', post: 'zero' }, { guid: 'c1', post: 'one' }, { guid: 'c2', post: 'two' }]);
    await refresh(s, feedId);
    expect(await titles(s)).toEqual(['zero', 'one', 'two']);
  });

  test("a post read before its guid changed stays read", async () => {
    const { s, feedId } = await added([{ guid: 'a1', post: 'one' }]);
    const [row] = await s.a.query(api.articles.all, {});
    await s.a.mutation(api.articles.markRead, { id: row.id });
    serve([{ guid: 'b1', post: 'one' }]);
    await refresh(s, feedId);
    expect((await s.a.query(api.articles.all, {})).map((r) => [r.title, r.read])).toEqual([['one', true]]);
  });

  test("a post whose guid changed doesn't have its image read again", async () => {
    const { s, feedId } = await added([{ guid: 'a1', post: 'one' }]);
    serve([{ guid: 'b1', post: 'one' }]);
    await refresh(s, feedId);
    expect(imageReads()).toBe(1);
  });

  test('two posts with different guids and no link are both kept', async () => {
    const { s, feedId } = await added([{ guid: 'a1', post: 'one', link: null }]);
    serve([{ guid: 'a2', post: 'two', link: null }, { guid: 'a1', post: 'one', link: null }]);
    await refresh(s, feedId);
    expect(await titles(s)).toEqual(['two', 'one']);
  });

  // A feed that links every post to its home page: the link says nothing about which post it is.
  test('posts that share one link are each kept', async () => {
    const home = 'https://a.example.com/';
    const { s, feedId } = await added([{ guid: 'a1', post: 'one', link: home }, { guid: 'a2', post: 'two', link: home }]);
    serve([{ guid: 'a3', post: 'three', link: home }, { guid: 'a1', post: 'one', link: home }, { guid: 'a2', post: 'two', link: home }]);
    await refresh(s, feedId);
    expect(await titles(s)).toEqual(['three', 'one', 'two']);
  });

  test("another Feed's post at the same link is its own", async () => {
    const { s, feedId } = await added([{ guid: 'a1', post: 'one' }]);
    const other = await s.t.run(async (ctx) => {
      const id = await ctx.db.insert('feeds', { userId: s.userA, url: 'https://b.example.com/feed', title: 'B', siteUrl: 'https://b.example.com/' });
      await ctx.db.insert('feedSchedules', { feedId: id, userId: s.userA, nextFetchAt: 0, failures: 0 });
      return id;
    });
    serve([{ guid: 'b1', post: 'one' }]);
    await refresh(s, other);
    expect((await s.a.query(api.articles.all, { feedId: other })).map((r) => r.title)).toEqual(['one']);
    expect((await s.a.query(api.articles.all, { feedId })).map((r) => r.title)).toEqual(['one']);
  });
});

describe("a Feed that names a part of its site takes its feed's title, on its next fetch (FEED-187)", () => {
  /** A Feed added before FEED-187, named by its site; its feed now answers with `channel` as its title. */
  async function named(siteName: string, channel: string, link = 'https://a.example.com/') {
    const s = await setup();
    const feedId = await s.t.run(async (ctx) => {
      const id = await ctx.db.insert('feeds', { userId: s.userA, url: URL_A, title: siteName, siteUrl: 'https://a.example.com/' });
      await ctx.db.insert('feedSchedules', { feedId: id, userId: s.userA, nextFetchAt: 0, failures: 0 });
      return id;
    });
    network.mockImplementation(async () =>
      new Response(rss([{ guid: 'g1', ago: HOUR }]).replace('<title>Example</title>', `<title>${channel}</title>`).replace('https://a.example.com/', link)),
    );
    const name = async () => (await feedOf(s, feedId))!.title;
    return { s, feedId, name };
  }

  test('"Quick Posts | A Site" names the Feed whole, and stays its name', async () => {
    const { s, feedId, name } = await named('A Site', 'Quick Posts | A Site');
    await refresh(s, feedId);
    expect(await name()).toBe('Quick Posts | A Site');
    vi.advanceTimersByTime(DAY);
    await refresh(s, feedId);
    expect(await name()).toBe('Quick Posts | A Site');
  });

  test.each([['A Site'], ['A Site Blog'], ['A Site – a tagline'], ['Something else']])("a feed titled %j leaves the site's name", async (channel) => {
    const { s, feedId, name } = await named('A Site', channel);
    await refresh(s, feedId);
    expect(await name()).toBe('A Site');
  });

  // FEED-181: an account's Feed named after its instance takes the person's name, and keeps it.
  test.each([
    ['Mastodon.social', 'Casey Liss', 'https://mastodon.social/@caseyliss', 'Casey Liss'],
    ['Bluesky Social', '@reckless.bsky.social - nilay patel', 'https://bsky.app/profile/reckless.bsky.social', 'nilay patel'],
  ])('a Feed named %j whose profile feed is titled %j is renamed after the person', async (instance, channel, link, person) => {
    const { s, feedId, name } = await named(instance, channel, link);
    await refresh(s, feedId);
    expect(await name()).toBe(person);
    vi.advanceTimersByTime(DAY);
    await refresh(s, feedId);
    expect(await name()).toBe(person);
  });
});

describe('a site that asks feedPad to wait is waited for, and isn\'t counted as broken (FEED-171)', () => {
  /** Refreshes `feedId` at `at`, letting the fake clock run through the retries inside the fetch. */
  async function refreshAt(s: Awaited<ReturnType<typeof setup>>, feedId: Id<'feeds'>, at: number) {
    vi.setSystemTime(at);
    const done = refresh(s, feedId);
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
    vi.setSystemTime(at);
  }
  const slowDown = (status: number, retryAfter?: string) =>
    network.mockImplementation(async () => new Response('slow down', { status, headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter } }));
  /** When the fetch at `at` was answered: after its two retries, about 1.5 seconds on. */
  const nextAfter = async (s: Awaited<ReturnType<typeof setup>>, feedId: Id<'feeds'>) => {
    const feed = (await feedOf(s, feedId))!;
    return feed.nextFetchAt - feed.lastFetchedAt!;
  };

  test('Retry-After in seconds sets the next check', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    slowDown(429, String(3 * 3600));
    await refreshAt(s, feed._id, START + HOUR);
    expect(await nextAfter(s, feed._id)).toBe(3 * HOUR);
  });

  test('Retry-After as an HTTP date sets the next check', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    slowDown(503, new Date(START + 5 * HOUR).toUTCString());
    await refreshAt(s, feed._id, START + HOUR);
    const after = (await feedOf(s, feed._id))!;
    // Four hours from the fetch, less the moment its retries took, and to the second the date names.
    expect(after.nextFetchAt).toBeGreaterThan(START + 5 * HOUR - 5_000);
    expect(after.nextFetchAt).toBeLessThanOrEqual(START + 5 * HOUR);
  });

  test('a Retry-After over a day is capped at a day', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    slowDown(429, String(7 * 24 * 3600));
    await refreshAt(s, feed._id, START + HOUR);
    expect(await nextAfter(s, feed._id)).toBe(DAY);
  });

  test('without Retry-After, the failure backoff applies', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    slowDown(429);
    await refreshAt(s, feed._id, START + HOUR);
    expect(await nextAfter(s, feed._id)).toBe(backoff(1));
  });

  test('a day of being asked to wait leaves the Feed working; more than a day turns it Not updating, since the first', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    slowDown(429, '3600');
    const first = START + HOUR;
    for (let hour = 0; hour < 24; hour++) await refreshAt(s, feed._id, first + hour * HOUR);
    const chip = async () => (await s.a.query(api.feeds.chips, {})).find((c) => c.id === feed._id)!;
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working' });
    expect(await chip()).not.toHaveProperty('failing');

    await refreshAt(s, feed._id, first + DAY + MINUTE);
    const after = (await feedOf(s, feed._id))!;
    expect(after).toMatchObject({ status: 'failing', failure: 'unreachable' });
    // Dated from the first "slow down", so the app says Not updating at once.
    expect(after.failingSince).toBeGreaterThanOrEqual(first);
    expect(after.failingSince).toBeLessThan(first + MINUTE);
  });

  test('an answer clears it: a Feed asked to wait for under a day, then answering, starts the count again', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    slowDown(429, '3600');
    await refreshAt(s, feed._id, START + HOUR);
    network.mockImplementation(async () => new Response(rss([{ guid: 'g1', ago: 2 * HOUR }])));
    await refreshAt(s, feed._id, START + 20 * HOUR);
    slowDown(429, '3600');
    await refreshAt(s, feed._id, START + 30 * HOUR);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'working', failures: 1 });
  });

  test('a Feed already failing keeps failing since then while it is asked to wait', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    network.mockImplementation(async () => new Response('down', { status: 500 }));
    await refreshAt(s, feed._id, START + HOUR);
    slowDown(429, '3600');
    await refreshAt(s, feed._id, START + 3 * HOUR);
    expect(await feedOf(s, feed._id)).toMatchObject({ status: 'failing', failure: 'unreachable', failingSince: START + HOUR, failures: 2 });
  });

  test('Try again on a Feed asked to wait still fetches now', async () => {
    const s = await setup();
    const feed = await follow(s, [{ guid: 'g1', ago: HOUR }]);
    slowDown(429, String(12 * 3600));
    await refreshAt(s, feed._id, START + HOUR);
    network.mockClear();
    network.mockImplementation(async () => new Response(rss([{ guid: 'g1', ago: 2 * HOUR }])));
    vi.setSystemTime(START + 2 * HOUR);
    expect(await s.a.action(api.feeds.tryAgain, { id: feed._id })).toBe('working');
    expect(network).toHaveBeenCalledTimes(1);
  });

  test("max-age lengthens a busy Feed's next check", async () => {
    const s = await setup();
    // 4 an hour for a day: paced at the 15-minute floor.
    const items = Array.from({ length: 96 }, (_, i) => ({ guid: `g${i}`, ago: (i + 1) * 15 * MINUTE }));
    const feed = await follow(s, items, { 'cache-control': 'max-age=3600' });
    expect(feed.nextFetchAt - feed.lastFetchedAt!).toBe(HOUR);
  });

  test('max-age beyond 12 hours is capped at 12 hours', async () => {
    const s = await setup();
    const items = Array.from({ length: 96 }, (_, i) => ({ guid: `g${i}`, ago: (i + 1) * 15 * MINUTE }));
    const feed = await follow(s, items, { 'cache-control': `max-age=${3 * 24 * 3600}` });
    expect(feed.nextFetchAt - feed.lastFetchedAt!).toBe(MAX_INTERVAL);
  });

  test('a "not modified" answer with max-age is paced by it too', async () => {
    const s = await setup();
    const items = Array.from({ length: 96 }, (_, i) => ({ guid: `g${i}`, ago: (i + 1) * 15 * MINUTE }));
    const feed = await follow(s, items, { etag: '"v1"' });
    network.mockImplementation(async () => new Response(null, { status: 304, headers: { 'cache-control': 'max-age=7200' } }));
    await refreshAt(s, feed._id, START + HOUR);
    expect(await nextAfter(s, feed._id)).toBe(2 * HOUR);
  });

  test('no-cache changes nothing', async () => {
    const s = await setup();
    const items = Array.from({ length: 96 }, (_, i) => ({ guid: `g${i}`, ago: (i + 1) * 15 * MINUTE }));
    const feed = await follow(s, items, { 'cache-control': 'no-cache' });
    expect(feed.nextFetchAt - feed.lastFetchedAt!).toBe(15 * MINUTE);
  });
});
