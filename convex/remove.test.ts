/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { runScheduledNow } from '../test/convex-scheduled';

import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import schema from './schema';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('./**/*.ts');

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());
const NOW = Date.UTC(2026, 10, 21, 12);

async function setup(titles: string[], articlesEach = 2) {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const ids = await t.run(async (ctx) => {
    const a = await ctx.db.insert('users', { email: 'a@example.com' });
    const b = await ctx.db.insert('users', { email: 'b@example.com' });
    const feedIds: Id<'feeds'>[] = [];
    for (const [i, title] of titles.entries()) {
      const feedId = await ctx.db.insert('feeds', {
        userId: a,
        url: `https://feeds${i}.example.com/private/rss.xml?key=SECRET${i}`,
        title,
        siteUrl: `https://site${i}.example.com`,
      });
      for (let j = 0; j < articlesEach; j++) {
        const articleId = await ctx.db.insert('articles', { userId: a, feedId, guid: `g${i}-${j}`, title: `${title} ${j}`, publishedAt: NOW - j });
        await ctx.db.insert('articleBodies', { userId: a, articleId, blocks: [], omitted: [] });
      }
      feedIds.push(feedId);
    }
    return { a, b, feedIds };
  });
  return { t, a: t.withIdentity({ subject: ids.a }), b: t.withIdentity({ subject: ids.b }), feedIds: ids.feedIds };
}

describe('removing a Feed (T23)', () => {
  test('removes the Feed, its Articles and their bodies; other Feeds are untouched', async () => {
    const s = await setup(['Gone', 'Stays'], 3);
    expect(await s.a.mutation(api.feeds.remove, { id: s.feedIds[0] })).toEqual({ ok: true });
    await runScheduledNow(s.t);
    expect((await s.a.query(api.feeds.chips, {})).map((f) => f.title)).toEqual(['Stays']);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['Stays 0', 'Stays 1', 'Stays 2']);
    expect(await s.t.run((ctx) => ctx.db.query('articleBodies').take(100))).toHaveLength(3);
  });

  test("All never shows a removed Feed's Articles, even before they're all deleted", async () => {
    const s = await setup(['Gone'], 3);
    await s.a.mutation(api.feeds.remove, { id: s.feedIds[0] });
    expect(await s.a.query(api.articles.all, {})).toEqual([]);
  });

  test("a Feed with no name still shows its Articles; only a removed Feed's are hidden", async () => {
    const s = await setup(['', 'Gone'], 1);
    await s.a.mutation(api.feeds.remove, { id: s.feedIds[1] });
    expect((await s.a.query(api.articles.all, {})).map((row) => row.title)).toEqual([' 0']);
  });

  test("a link to a removed Feed's Article opens nothing, even before it's deleted", async () => {
    const s = await setup(['Gone'], 1);
    const [articleId] = await s.t.run(async (ctx) => (await ctx.db.query('articles').take(1)).map((a) => a._id));
    await s.a.mutation(api.feeds.remove, { id: s.feedIds[0] });
    expect(await s.a.query(api.articles.get, { id: articleId })).toBeNull();
  });

  // D41, FEED-100: Saved is gone, so nothing outlives its Feed, even an Article Saved before Saved went.
  test('an Article Saved before Saved went goes with its Feed too', async () => {
    const s = await setup(['Gone'], 2);
    await s.t.run(async (ctx) => {
      const [article] = await ctx.db.query('articles').take(1);
      await ctx.db.patch(article._id, { savedAt: NOW });
    });
    await s.a.mutation(api.feeds.remove, { id: s.feedIds[0] });
    await runScheduledNow(s.t);
    expect(await s.t.run((ctx) => ctx.db.query('articles').take(10))).toEqual([]);
    expect(await s.t.run((ctx) => ctx.db.query('articleBodies').take(10))).toEqual([]);
  });

  test('a large Feed is removed in batches', async () => {
    const s = await setup(['Big'], 230);
    await s.a.mutation(api.feeds.remove, { id: s.feedIds[0] });
    await runScheduledNow(s.t);
    expect(await s.t.run((ctx) => ctx.db.query('articles').take(10))).toEqual([]);
    expect(await s.t.run((ctx) => ctx.db.query('articleBodies').take(10))).toEqual([]);
  });
});

describe("each User's own Feeds (Q10)", () => {
  test("another User can't see or remove A's Feeds", async () => {
    const s = await setup(['A', 'B']);
    expect(await s.b.query(api.feeds.chips, {})).toEqual([]);
    expect(await s.b.mutation(api.feeds.remove, { id: s.feedIds[0] })).toEqual({ ok: false, reason: 'not-found' });
    expect((await s.a.query(api.feeds.chips, {})).map((f) => f.title).toSorted()).toEqual(['A', 'B']);
  });

  test('signed out, everything is refused', async () => {
    const s = await setup(['A']);
    await expect(s.t.query(api.feeds.chips, {})).rejects.toThrow(/SIGNED_OUT/);
    await expect(s.t.mutation(api.feeds.remove, { id: s.feedIds[0] })).rejects.toThrow(/SIGNED_OUT/);
  });
});
