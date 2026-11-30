/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { runScheduledNow } from '../test/convex-scheduled';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

/** User A follows The Verge with three Articles; User B follows one Feed with one. */
async function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const ids = await t.run(async (ctx) => {
    const a = await ctx.db.insert('users', { email: 'a@example.com' });
    const b = await ctx.db.insert('users', { email: 'b@example.com' });
    const verge = await ctx.db.insert('feeds', {
      userId: a,
      url: 'https://www.theverge.com/rss/full.xml',
      title: 'The Verge',
      siteUrl: 'https://www.theverge.com',
    });
    const other = await ctx.db.insert('feeds', { userId: b, url: 'https://b.example.com/feed', title: 'B' });
    const article = async (userId: Id<'users'>, feedId: Id<'feeds'>, guid: string, publishedAt: number) => {
      const articleId = await ctx.db.insert('articles', { userId, feedId, guid, title: guid, publishedAt });
      await ctx.db.insert('articleBodies', { userId, articleId, blocks: [], omitted: [] });
      return articleId;
    };
    return {
      a,
      b,
      verge,
      one: await article(a, verge, 'one', START - 3 * DAY),
      two: await article(a, verge, 'two', START - 2 * DAY),
      three: await article(a, verge, 'three', START - DAY),
      theirs: await article(b, other, 'theirs', START),
    };
  });
  return { t, ...ids, asA: t.withIdentity({ subject: ids.a }), asB: t.withIdentity({ subject: ids.b }) };
}

/**
 * Five Articles newer than any other in The Verge: the cleanup keeps each Feed's five newest, whatever
 * their age (FEE-93), so these make the older ones fair game for it.
 */
const fiveNewer = (t: Awaited<ReturnType<typeof setup>>['t'], userId: Id<'users'>, feedId: Id<'feeds'>) =>
  t.run(async (ctx) => {
    for (let i = 0; i < 5; i += 1) await ctx.db.insert('articles', { userId, feedId, guid: `newer${i}`, title: 'newer', publishedAt: START + i });
  });

/** Saves or un-Saves an Article directly: the Save and Done functions are gone (FEE-98); the data stays until FEE-100. */
const setSaved = (t: Awaited<ReturnType<typeof setup>>['t'], id: Id<'articles'>, savedAt: number | undefined) =>
  t.run((ctx) => ctx.db.patch(id, { savedAt }));

/** The User's Saved Articles as stored, most recently Saved first. */
const savedOf = (t: Awaited<ReturnType<typeof setup>>['t'], userId: Id<'users'>) =>
  t.run((ctx) =>
    ctx.db
      .query('articles')
      .withIndex('by_user_saved', (q) => q.eq('userId', userId).gt('savedAt', 0))
      .order('desc')
      .collect(),
  );

describe('what you Saved is never lost (P14, T23)', () => {
  test('the 30-day cleanup keeps a Saved Article until it is Done', async () => {
    const { t, a, verge, one, two } = await setup();
    await fiveNewer(t, a, verge);
    await setSaved(t, one, START);
    vi.setSystemTime(START + 40 * DAY);

    await t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(t);
    expect(await t.run((ctx) => ctx.db.get(one))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(two))).toBeNull();

    await setSaved(t, one, undefined);
    await t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(t);
    expect(await t.run((ctx) => ctx.db.get(one))).toBeNull();
  });

  test('the cleanup gets past a full batch of old Saved Articles', async () => {
    const { t, a, verge } = await setup();
    await fiveNewer(t, a, verge);
    const unsaved = await t.run(async (ctx) => {
      for (let i = 0; i < 120; i += 1) {
        await ctx.db.insert('articles', { userId: a, feedId: verge, guid: `s${i}`, title: 's', publishedAt: START - 60 * DAY, savedAt: START });
      }
      return ctx.db.insert('articles', { userId: a, feedId: verge, guid: 'old', title: 'old', publishedAt: START - 50 * DAY });
    });
    await t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(t);
    expect(await t.run((ctx) => ctx.db.get(unsaved))).toBeNull();
  });

  test('removing a Feed keeps its Saved Articles in Saved, still named by it', async () => {
    const { t, a, asA, verge, one, two } = await setup();
    await setSaved(t, one, START);
    await asA.mutation(api.feeds.remove, { id: verge });
    await runScheduledNow(t);

    expect(await t.run((ctx) => ctx.db.get(two))).toBeNull();
    const saved = await savedOf(t, a);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ _id: one, feedTitle: 'The Verge' });
    // Still readable, with nowhere to link its Feed to.
    const reading = await asA.query(api.articles.get, { id: one });
    expect(reading).toMatchObject({ title: 'one', feedTitle: 'The Verge', saved: true });
    expect(reading!.feedId).toBeUndefined();
    // Not in All: its Feed is gone.
    expect(await asA.query(api.articles.all, {})).toEqual([]);
  });

  test("removing a Feed names every one of its Saved Articles, however many, a batch at a time", async () => {
    const { t, a, asA, verge } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i += 1) {
        await ctx.db.insert('articles', { userId: a, feedId: verge, guid: `k${i}`, title: 'k', publishedAt: START, savedAt: START - i });
      }
    });
    await asA.mutation(api.feeds.remove, { id: verge });
    await runScheduledNow(t);
    const saved = await savedOf(t, a);
    expect(saved).toHaveLength(250);
    expect(saved.every((row) => row.feedTitle === 'The Verge')).toBe(true);
  });

  test("once Done, a removed Feed's Saved Article is gone from view, and the cleanup deletes it", async () => {
    const { t, a, asA, verge, one } = await setup();
    await setSaved(t, one, START);
    await asA.mutation(api.feeds.remove, { id: verge });
    await runScheduledNow(t);

    await setSaved(t, one, undefined);
    expect(await savedOf(t, a)).toEqual([]);
    expect(await asA.query(api.articles.get, { id: one })).toBeNull();

    vi.setSystemTime(START + 40 * DAY);
    await t.mutation(internal.refresh.cleanup, {});
    await runScheduledNow(t);
    expect(await t.run((ctx) => ctx.db.get(one))).toBeNull();
  });
});
