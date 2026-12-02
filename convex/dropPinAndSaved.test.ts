/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test, vi } from 'vitest';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.UTC(2026, 11, 2, 12);

/**
 * FEED-100: Pinned and Saved left the app with D40 and D41; this migration drops what they left in the database, so
 * the schema can stop describing it. Removed with the migration once the schema no longer has the fields.
 */
test("drops every Pin, Saved mark and catalog entry, and Saved Articles that outlived their Feed, across batches", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'a@example.com' });
    const feed = (title: string, pinOrder?: number) =>
      ctx.db.insert('feeds', { userId, url: `https://${title}.example.com/feed`, title, ...(pinOrder ? { pinOrder } : {}) });
    const article = async (feedId: Id<'feeds'>, guid: string, extra: { savedAt?: number; feedTitle?: string } = {}) => {
      const articleId = await ctx.db.insert('articles', { userId, feedId, guid, title: guid, publishedAt: NOW, ...extra });
      await ctx.db.insert('articleBodies', { userId, articleId, blocks: [], omitted: [] });
      await ctx.db.insert('pageReads', { articleId, feedId, userId, state: 'failed' });
      return articleId;
    };
    const verge = await feed('verge', 1);
    const calm = await feed('calm');
    // A Feed removed while some of its Articles were Saved: they stayed, named by it (T23).
    const removed = await feed('removed');
    await ctx.db.delete(removed);
    const plain = await article(calm, 'plain');
    const savedLive = await article(verge, 'saved-live', { savedAt: NOW });
    for (let i = 0; i < 120; i++) await article(verge, `saved-${i}`, { savedAt: NOW - i });
    for (let i = 0; i < 120; i++) await article(removed, `orphan-${i}`, { savedAt: NOW - i, feedTitle: 'Removed' });
    // Marked Done after its Feed went: no longer Saved, but still named and waiting for the cleanup.
    await article(removed, 'done-orphan', { feedTitle: 'Removed' });
    for (let i = 0; i < 150; i++) {
      await ctx.db.insert('feedCatalog', {
        url: `https://c${i}.example.com/feed`,
        name: `C${i}`,
        host: `c${i}.example.com`,
        siteUrl: `https://c${i}.example.com`,
        searchText: `c${i}`,
        source: 'declared',
        finds: 1,
        seenAt: NOW,
      });
    }
    return { verge, calm, plain, savedLive };
  });
  const before = await t.run(async (ctx) => ({ plain: await ctx.db.get(ids.plain), calm: await ctx.db.get(ids.calm) }));

  await t.mutation(internal.migrations.dropPinAndSaved, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();

  const { feeds, articles, bodies, reads, catalog } = await t.run(async (ctx) => ({
    feeds: await ctx.db.query('feeds').take(100),
    articles: await ctx.db.query('articles').take(1000),
    bodies: await ctx.db.query('articleBodies').take(1000),
    reads: await ctx.db.query('pageReads').take(1000),
    catalog: await ctx.db.query('feedCatalog').take(1000),
  }));
  expect(feeds.filter((feed) => feed.pinOrder !== undefined)).toEqual([]);
  expect(articles.filter((article) => article.savedAt !== undefined || article.feedTitle !== undefined)).toEqual([]);
  // The removed Feed's Articles are gone, with their bodies and page reads; every other Article stays.
  expect(articles).toHaveLength(122);
  expect(articles.every((article) => article.feedId === ids.verge || article.feedId === ids.calm)).toBe(true);
  expect(bodies).toHaveLength(122);
  expect(reads).toHaveLength(122);
  expect(catalog).toEqual([]);
  // What was never Pinned or Saved is untouched.
  expect(articles.find((article) => article._id === ids.plain)).toEqual(before.plain);
  expect(feeds.find((feed) => feed._id === ids.calm)).toEqual(before.calm);
  expect(articles.find((article) => article._id === ids.savedLive)).toMatchObject({ title: 'saved-live', feedId: ids.verge });
  // And it reports nothing left, for the run on a deployment.
  expect(await t.query(internal.migrations.pinAndSavedLeft, {})).toEqual({ pins: 0, saved: 0, catalog: 0 });
});
