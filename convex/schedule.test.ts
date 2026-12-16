/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { runScheduledNow } from '../test/convex-scheduled';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import { nextCheckIn } from './lib/feed/pace';
import schema from './schema';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('./**/*.ts');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 10, 21, 12);

const rss = (guids: string[], now = Date.now()) =>
  `<rss version="2.0"><channel><title>Example</title><link>https://example.com/</link>${guids
    .map((guid, i) => `<item><title>${guid}</title><guid>${guid}</guid><pubDate>${new Date(now - (i + 1) * 60 * MINUTE).toUTCString()}</pubDate></item>`)
    .join('')}</channel></rss>`;

const network = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  network.mockReset();
  network.mockImplementation(async () => new Response(rss(['one', 'two']), { headers: { etag: '"v1"' } }));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => network(url, init));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Users A and B, each following one Feed. */
async function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const [a, b] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'a@example.com' }),
    await ctx.db.insert('users', { email: 'b@example.com' }),
  ]);
  const asA = t.withIdentity({ subject: a });
  const asB = t.withIdentity({ subject: b });
  await asA.action(api.feeds.add, { url: 'https://a.example.com/feed' });
  await asB.action(api.feeds.add, { url: 'https://b.example.com/feed' });
  const feedOf = (userId: Id<'users'>) =>
    t.run(async (ctx) => (await ctx.db.query('feeds').collect()).find((feed) => feed.userId === userId)!);
  const scheduleOf = (feedId: Id<'feeds'>) =>
    t.run(async (ctx) => await ctx.db.query('feedSchedules').withIndex('by_feed', (q) => q.eq('feedId', feedId)).unique());
  return { t, a, b, asA, feedOf, scheduleOf };
}

/** Lets every Feed fall due, then runs the cron and the fetches it starts. */
async function checkDueFeeds(t: ReturnType<typeof convexTest>) {
  vi.setSystemTime(Date.now() + 2 * DAY);
  await t.mutation(internal.refresh.scheduleDue, {});
  await runScheduledNow(t);
}

describe("a Feed's fetch schedule lives apart from the Feed (FEE-54)", () => {
  test('adding a Feed gives it a schedule, due again by its pace', async () => {
    const { a, feedOf, scheduleOf } = await setup();
    const feed = await feedOf(a);
    const schedule = await scheduleOf(feed._id);
    expect(schedule).toMatchObject({ userId: a, failures: 0, lastFetchedAt: START, etag: '"v1"' });
    expect(schedule!.nextFetchAt).toBeGreaterThan(START);
    expect(feed).not.toHaveProperty('nextFetchAt');
  });

  test('a check that finds nothing new changes nothing All, the chips or Manage Feeds read', async () => {
    const { t, a, feedOf, scheduleOf } = await setup();
    const before = await feedOf(a);
    const scheduleBefore = await scheduleOf(before._id);
    // The Feed answers "not modified": nothing to store.
    network.mockImplementation(async () => new Response(null, { status: 304 }));

    await checkDueFeeds(t);

    expect(await feedOf(a)).toEqual(before);
    expect((await scheduleOf(before._id))!.lastFetchedAt).toBeGreaterThan(scheduleBefore!.lastFetchedAt!);
  });

  test('a full fetch with no new Articles leaves the Feed row alone too', async () => {
    const { t, a, feedOf } = await setup();
    const before = await feedOf(a);

    await checkDueFeeds(t);

    expect(await feedOf(a)).toEqual(before);
  });

  test("the Feed's status is written only when it changes", async () => {
    const { t, a, feedOf, scheduleOf } = await setup();
    network.mockImplementation(async () => new Response('gone', { status: 404 }));

    await checkDueFeeds(t);
    const failing = await feedOf(a);
    expect(failing.status).toBe('failing');
    await checkDueFeeds(t);

    // A second failure in a row backs off further, but the Feed row is untouched.
    expect(await feedOf(a)).toEqual(failing);
    expect((await scheduleOf(failing._id))!.failures).toBe(2);
  });

  test("checking A's Feeds never touches B's schedule", async () => {
    const { t, a, b, feedOf, scheduleOf } = await setup();
    const feedB = await feedOf(b);
    const scheduleB = await scheduleOf(feedB._id);
    // Only A's Feed falls due.
    const scheduleA = await scheduleOf((await feedOf(a))._id);
    await t.run((ctx) => ctx.db.patch(scheduleA!._id, { nextFetchAt: 0 }));

    await t.mutation(internal.refresh.scheduleDue, {});
    await runScheduledNow(t);

    expect(await scheduleOf(feedB._id)).toEqual(scheduleB);
  });

  test('removing a Feed removes its schedule', async () => {
    const { t, a, asA, feedOf, scheduleOf } = await setup();
    const feed = await feedOf(a);

    await asA.mutation(api.feeds.remove, { id: feed._id });
    await runScheduledNow(t);

    expect(await scheduleOf(feed._id)).toBeNull();
  });
});

test("an add that finishes after its Account was deleted stores nothing (P18)", async () => {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'a@example.com' }));
  await t.run((ctx) => ctx.db.delete(userId));

  expect(await t.mutation(internal.feeds.store, { userId, url: 'https://late.example.com/feed', title: 'Late', articles: [], now: START })).toBeNull();

  expect(await t.run((ctx) => ctx.db.query('feeds').collect())).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query('feedSchedules').collect())).toEqual([]);
});

describe("a Feed is paced from its stored publish dates, never its Articles (FEED-212)", () => {
  const HOUR = 60 * MINUTE;
  type T = Awaited<ReturnType<typeof setup>>['t'];
  const paceRow = (t: T, feedId: Id<'feeds'>) =>
    t.run((ctx) => ctx.db.query('feedPaces').withIndex('by_feed', (q) => q.eq('feedId', feedId)).unique());
  const datesOf = (t: T, feedId: Id<'feeds'>) =>
    t.run(async (ctx) =>
      (await ctx.db.query('articles').withIndex('by_feed_published', (q) => q.eq('feedId', feedId)).take(1000)).map((article) => article.publishedAt),
    );

  test("adding a Feed keeps its posts' publish dates, and its first check is paced from them as before", async () => {
    const { t, a, feedOf, scheduleOf } = await setup();
    const feed = await feedOf(a);
    const dates = await datesOf(t, feed._id);
    expect((await paceRow(t, feed._id))!.publishedAts.toSorted()).toEqual(dates.toSorted());
    expect((await scheduleOf(feed._id))!.nextFetchAt).toBe(START + nextCheckIn(dates, START));
  });

  test("a check that finds nothing new paces from the stored dates, even with the Articles gone", async () => {
    const { t, a, feedOf, scheduleOf } = await setup();
    const feed = await feedOf(a);
    const dates = await datesOf(t, feed._id);
    await t.run(async (ctx) => {
      for (const article of await ctx.db.query('articles').take(100)) await ctx.db.delete(article._id);
    });
    const now = START + HOUR;
    await t.mutation(internal.refresh.recordNotModified, { feedId: feed._id, now });
    expect((await scheduleOf(feed._id))!.nextFetchAt).toBe(now + nextCheckIn(dates, now));
  });

  test('storing new posts adds their dates and drops dates older than the pace window', async () => {
    const { t, a, feedOf } = await setup();
    const feed = await feedOf(a);
    await t.run(async (ctx) => {
      const row = await ctx.db.query('feedPaces').withIndex('by_feed', (q) => q.eq('feedId', feed._id)).unique();
      await ctx.db.patch(row!._id, { publishedAts: [...row!.publishedAts, START - 20 * DAY] });
    });
    const now = START + HOUR;
    await t.mutation(internal.refresh.recordFetch, {
      feedId: feed._id,
      now,
      articles: [{ guid: 'three', title: 'Three', publishedAt: now - MINUTE, blocks: [], omitted: [] }],
    });
    const dates = (await paceRow(t, feed._id))!.publishedAts;
    expect(dates).toContain(now - MINUTE);
    expect(dates).not.toContain(START - 20 * DAY);
    expect(dates.toSorted()).toEqual((await datesOf(t, feed._id)).toSorted());
  });

  test('a Feed stored before paces were kept gets its row from its Articles, once', async () => {
    const { t, a, feedOf, scheduleOf } = await setup();
    const feed = await feedOf(a);
    await t.run(async (ctx) => ctx.db.delete((await ctx.db.query('feedPaces').withIndex('by_feed', (q) => q.eq('feedId', feed._id)).unique())!._id));
    const dates = await datesOf(t, feed._id);
    const now = START + HOUR;
    await t.mutation(internal.refresh.recordNotModified, { feedId: feed._id, now });
    expect((await paceRow(t, feed._id))!.publishedAts.toSorted()).toEqual(dates.toSorted());
    expect((await scheduleOf(feed._id))!.nextFetchAt).toBe(now + nextCheckIn(dates, now));
  });
});
