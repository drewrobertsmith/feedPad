/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.UTC(2026, 10, 21, 12);
const HOUR = 3_600_000;
const MINUTE = 60_000;

/** User A follows these Feeds, each with one Article published `ago` before NOW. */
async function setup(feeds: { title: string; ago: number }[]) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const a = await ctx.db.insert('users', { email: 'a@example.com' });
    const b = await ctx.db.insert('users', { email: 'b@example.com' });
    const feedIds: Id<'feeds'>[] = [];
    for (const [i, { title, ago }] of feeds.entries()) {
      const feedId = await ctx.db.insert('feeds', {
        userId: a,
        url: `https://f${i}.example.com/feed`,
        title,
        siteUrl: `https://f${i}.example.com`,
      });
      await ctx.db.insert('articles', { userId: a, feedId, guid: `g${i}`, title: `${title} news`, publishedAt: NOW - ago });
      feedIds.push(feedId);
    }
    return { a, b, feedIds };
  });
  return { t, a: t.withIdentity({ subject: ids.a }), b: t.withIdentity({ subject: ids.b }), feedIds: ids.feedIds };
}

const titles = async (s: Awaited<ReturnType<typeof setup>>) => (await s.a.query(api.feeds.chips, {})).map((c) => c.title);
/** User A's Pinned Feeds in Pin order, from the Pin index: chips no longer show it (FEE-153). */
const pinTitles = async (s: Awaited<ReturnType<typeof setup>>) =>
  s.t.run(async (ctx) => {
    const user = (await ctx.db.query('users').first())!._id;
    const pins = await ctx.db
      .query('feeds')
      .withIndex('by_user_pin', (q) => q.eq('userId', user).gte('pinOrder', 0))
      .take(10);
    return pins.map((feed) => feed.title);
  });

const DAY = 24 * HOUR;

/** A fetch of the `i`th Feed stores `count` more posts, `gap` apart, before its first (an hour old). */
const fetched = (s: Awaited<ReturnType<typeof setup>>, i: number, gap: number, count: number, now = NOW) =>
  s.t.mutation(internal.refresh.recordFetch, {
    feedId: s.feedIds[i],
    now,
    articles: Array.from({ length: count }, (_, k) => ({
      guid: `f${i}-${k}`,
      title: `Post ${k}`,
      publishedAt: NOW - HOUR - (k + 1) * gap,
      blocks: [],
      omitted: [],
    })),
  });
const feedDoc = (s: Awaited<ReturnType<typeof setup>>, i: number) => s.t.run((ctx) => ctx.db.get(s.feedIds[i]));
/** Every stored post is Read, so no Feed has a live Return and chips sit in their quiet order (FEE-156). */
const readAll = (s: Awaited<ReturnType<typeof setup>>) =>
  s.t.run(async (ctx) => {
    for (const article of await ctx.db.query('articles').take(500)) await ctx.db.patch(article._id, { readAt: NOW });
  });

describe('quiet chips sit rarest first (FEE-155)', () => {
  test('Feeds come back by their usual gap between posts, longest first', async () => {
    const s = await setup(['Busy', 'Rare', 'Regular'].map((title) => ({ title, ago: HOUR })));
    await fetched(s, 0, HOUR, 6);
    await fetched(s, 1, 40 * DAY, 4);
    await fetched(s, 2, 3 * DAY, 4);
    await readAll(s);
    expect(await titles(s)).toEqual(['Rare', 'Regular', 'Busy']);
  });

  test('a Feed with fewer than two Articles has no usual gap and sorts as rarest', async () => {
    const s = await setup(['Rare', 'Just added'].map((title) => ({ title, ago: HOUR })));
    await fetched(s, 0, 40 * DAY, 4);
    await readAll(s);
    expect(await titles(s)).toEqual(['Just added', 'Rare']);
    expect((await feedDoc(s, 1))!.usualGap).toBeUndefined();
  });

  test('ties are stable: Feeds with the same gap keep one order, whatever their newest post', async () => {
    const s = await setup([
      { title: 'A', ago: 30 * HOUR },
      { title: 'B', ago: HOUR },
      { title: 'C', ago: 5 * HOUR },
    ]);
    await readAll(s);
    expect(await titles(s)).toEqual(['A', 'B', 'C']);
    await readAll(s);
    expect(await titles(s)).toEqual(['A', 'B', 'C']);
  });

  test('the usual gap is the median gap, so one long silence doesn’t make a busy Feed rare', async () => {
    const s = await setup([{ title: 'Busy', ago: HOUR }]);
    await fetched(s, 0, HOUR, 4);
    // One more post, from a month before the rest.
    await s.t.mutation(internal.refresh.recordFetch, {
      feedId: s.feedIds[0],
      now: NOW + 1,
      articles: [{ guid: 'old', title: 'Old', publishedAt: NOW - 30 * DAY, blocks: [], omitted: [] }],
    });
    expect((await feedDoc(s, 0))!.usualGap).toBe(HOUR);
  });

  test('a fetch that stores nothing new, or leaves the median as it was, writes nothing to the Feed', async () => {
    const s = await setup([{ title: 'Busy', ago: HOUR }]);
    await fetched(s, 0, HOUR, 4);
    const before = await feedDoc(s, 0);
    expect(before!.usualGap).toBe(HOUR);
    await fetched(s, 0, HOUR, 4, NOW + 1);
    expect(await feedDoc(s, 0)).toEqual(before);
    // A new post an hour before the oldest: the median is still an hour.
    await fetched(s, 0, HOUR, 5, NOW + 2);
    expect(await feedDoc(s, 0)).toEqual(before);
  });

  test('a rare Feed whose posts are all older than 30 days still gets its usual gap (D39)', async () => {
    const s = await setup([{ title: 'Busy', ago: HOUR }]);
    const rare = await s.t.run(async (ctx) => {
      const user = (await ctx.db.query('users').first())!._id;
      return ctx.db.insert('feeds', { userId: user, url: 'https://z.example.com/feed', title: 'Rare' });
    });
    await fetched(s, 0, HOUR, 4);
    await s.t.mutation(internal.refresh.recordFetch, {
      feedId: rare,
      now: NOW,
      articles: [60, 100, 140].map((days) => ({ guid: `r${days}`, title: `R${days}`, publishedAt: NOW - days * DAY, blocks: [], omitted: [] })),
    });
    expect((await s.t.run((ctx) => ctx.db.get(rare)))!.usualGap).toBe(40 * DAY);
    await readAll(s);
    expect(await titles(s)).toEqual(['Rare', 'Busy']);
  });

  test('a Feed with a leftover Pin value doesn’t sort first (D40, FEE-153)', async () => {
    const s = await setup(['Rare', 'Busy'].map((title) => ({ title, ago: HOUR })));
    await fetched(s, 0, 40 * DAY, 4);
    await fetched(s, 1, HOUR, 4);
    await s.t.run((ctx) => ctx.db.patch(s.feedIds[1], { pinOrder: 1 }));
    await readAll(s);
    expect(await titles(s)).toEqual(['Rare', 'Busy']);
  });

  test("the backfill gives every existing Feed its usual gap, every User's, across batches", async () => {
    vi.useFakeTimers();
    const s = await setup([]);
    await s.t.run(async (ctx) => {
      const [a, b] = (await ctx.db.query('users').take(2)).map((user) => user._id);
      for (let i = 0; i < 30; i++) {
        const userId = i % 2 ? a : b;
        const feedId = await ctx.db.insert('feeds', { userId, url: `https://m${i}.example.com/feed`, title: `M${i}` });
        // Feed i posts every i+1 hours; M0 has only one post.
        for (let k = 0; k < (i === 0 ? 1 : 3); k++)
          await ctx.db.insert('articles', { userId, feedId, guid: `m${i}-${k}`, title: 'x', publishedAt: NOW - k * (i + 1) * HOUR });
      }
    });
    await s.t.mutation(internal.migrations.fillUsualGaps, {});
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();
    const feeds = await s.t.run((ctx) => ctx.db.query('feeds').take(100));
    expect(feeds).toHaveLength(30);
    for (const feed of feeds) {
      const i = Number(feed.title.slice(1));
      expect(feed.usualGap).toBe(i === 0 ? undefined : (i + 1) * HOUR);
    }
  });
});

describe('a Return brings its chip to the front (FEE-156)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  /** The `i`th Feed gets a post published at `publishedAt`, stored now (the clock's time). */
  const post = (s: Awaited<ReturnType<typeof setup>>, i: number, publishedAt: number, guid = `p${i}-${publishedAt}`) =>
    s.t.run(async (ctx) => {
      const feed = (await ctx.db.get(s.feedIds[i]))!;
      return ctx.db.insert('articles', { userId: feed.userId, feedId: feed._id, guid, title: guid, publishedAt });
    });
  const chips = async (s: Awaited<ReturnType<typeof setup>>) =>
    (await s.a.query(api.feeds.chips, {})).map((chip) => `${chip.title}${chip.returned ? ' (returned)' : ''}`);
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  test('a post after a day or more of silence is a Return, and one after less isn’t', async () => {
    const s = await setup([
      { title: 'Quiet a day', ago: 25 * HOUR },
      { title: 'Quiet a while', ago: 23 * HOUR },
    ]);
    await readAll(s);
    await post(s, 0, NOW);
    await post(s, 1, NOW);
    expect(await chips(s)).toEqual(['Quiet a day (returned)', 'Quiet a while']);
  });

  test('its window is the usual gap, counted from when it was stored, even for a backdated post', async () => {
    const s = await setup([{ title: 'Regular', ago: 20 * DAY }]);
    await readAll(s);
    await s.t.run((ctx) => ctx.db.patch(s.feedIds[0], { usualGap: 3 * DAY }));
    // Published ten days ago, but only stored now: its window starts now.
    await post(s, 0, NOW - 10 * DAY);
    later(3 * DAY - MINUTE);
    expect(await chips(s)).toEqual(['Regular (returned)']);
    later(2 * MINUTE);
    expect(await chips(s)).toEqual(['Regular']);
  });

  test('a window is at most 14 days, and a Feed with no usual gap gets all 14', async () => {
    const s = await setup([
      { title: 'Very rare', ago: 100 * DAY },
      { title: 'No gap yet', ago: 100 * DAY },
    ]);
    await readAll(s);
    await s.t.run(async (ctx) => {
      await ctx.db.patch(s.feedIds[0], { usualGap: 60 * DAY });
      await ctx.db.patch(s.feedIds[1], { usualGap: undefined });
    });
    await post(s, 0, NOW);
    await post(s, 1, NOW);
    later(14 * DAY - MINUTE);
    expect((await chips(s)).sort()).toEqual(['No gap yet (returned)', 'Very rare (returned)']);
    later(2 * MINUTE);
    expect((await chips(s)).sort()).toEqual(['No gap yet', 'Very rare']);
  });

  test('reading any post from the Return ends it; reading an older post doesn’t', async () => {
    const s = await setup([{ title: 'Rare', ago: 10 * DAY }]);
    const first = await post(s, 0, NOW - HOUR);
    await post(s, 0, NOW);
    const older = await s.t.run(async (ctx) =>
      (await ctx.db.query('articles').withIndex('by_feed_guid', (q) => q.eq('feedId', s.feedIds[0]).eq('guid', 'g0')).unique())!._id,
    );
    await s.a.mutation(api.articles.markRead, { id: older });
    expect(await chips(s)).toEqual(['Rare (returned)']);
    await s.a.mutation(api.articles.markRead, { id: first });
    expect(await chips(s)).toEqual(['Rare']);
  });

  test('a Feed with only one post has it as its Return; one with none has no Return', async () => {
    const s = await setup([{ title: 'Just added', ago: 3 * DAY }]);
    const empty = await s.t.run(async (ctx) => {
      const user = (await ctx.db.query('users').first())!._id;
      return ctx.db.insert('feeds', { userId: user, url: 'https://e.example.com/feed', title: 'Empty' });
    });
    expect(empty).toBeDefined();
    expect(await chips(s)).toEqual(['Just added (returned)', 'Empty']);
  });

  test('Returns come first, newest arrival first; then quiet Feeds, rarest first', async () => {
    const s = await setup(['Busy', 'Rare', 'Back first', 'Back last'].map((title) => ({ title, ago: 3 * DAY })));
    await readAll(s);
    await s.t.run(async (ctx) => {
      await ctx.db.patch(s.feedIds[0], { usualGap: HOUR });
      await ctx.db.patch(s.feedIds[1], { usualGap: 40 * DAY });
      await ctx.db.patch(s.feedIds[2], { usualGap: 5 * DAY });
      await ctx.db.patch(s.feedIds[3], { usualGap: 5 * DAY });
    });
    await post(s, 3, NOW - 2 * HOUR);
    later(HOUR);
    await post(s, 2, NOW);
    later(HOUR);
    // Stored last, though published earlier: the newest arrival leads.
    await post(s, 3, NOW - 3 * HOUR, 'late');
    expect(await chips(s)).toEqual(['Back last (returned)', 'Back first (returned)', 'Rare', 'Busy']);
  });

  test('a rare Feed whose posts are all older than 30 days still has its Return (D39)', async () => {
    const s = await setup([{ title: 'Busy', ago: HOUR }]);
    await readAll(s);
    const rare = await s.t.run(async (ctx) => {
      const user = (await ctx.db.query('users').first())!._id;
      return ctx.db.insert('feeds', { userId: user, url: 'https://z.example.com/feed', title: 'Rare' });
    });
    await s.t.mutation(internal.refresh.recordFetch, {
      feedId: rare,
      now: NOW,
      articles: [40, 80].map((days) => ({ guid: `r${days}`, title: `R${days}`, publishedAt: NOW - days * DAY, blocks: [], omitted: [] })),
    });
    expect(await chips(s)).toEqual(['Rare (returned)', 'Busy']);
  });

  test("another User sees none of it, and can't end it", async () => {
    const s = await setup([{ title: 'Rare', ago: 10 * DAY }]);
    await readAll(s);
    const back = await post(s, 0, NOW);
    expect(await s.b.query(api.feeds.chips, {})).toEqual([]);
    await s.b.mutation(api.articles.markRead, { id: back });
    expect(await chips(s)).toEqual(['Rare (returned)']);
  });
});

describe('Pin (until FEE-98)', () => {
  test('unpinning takes a Feed out of the Pins', async () => {
    const s = await setup([
      { title: 'Old', ago: 30 * HOUR },
      { title: 'New', ago: HOUR },
    ]);
    await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[0], pinned: true });
    await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[0], pinned: false });
    expect(await pinTitles(s)).toEqual([]);
  });

  test('a fourth Pin is refused, and nothing changes', async () => {
    const s = await setup(['A', 'B', 'C', 'D'].map((title, i) => ({ title, ago: (i + 1) * HOUR })));
    for (const id of s.feedIds.slice(0, 3)) await s.a.mutation(api.feeds.setPinned, { id, pinned: true });
    expect(await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[3], pinned: true })).toEqual({ ok: false, reason: 'pins-full' });
    expect((await s.a.query(api.feeds.chips, {})).filter((c) => c.pinned)).toHaveLength(3);
  });

  test('pinning a Pinned Feed again keeps its place', async () => {
    const s = await setup([
      { title: 'A', ago: HOUR },
      { title: 'B', ago: 2 * HOUR },
    ]);
    await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[1], pinned: true });
    await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[0], pinned: true });
    await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[1], pinned: true });
    expect(await pinTitles(s)).toEqual(['B', 'A']);
  });
});

describe('Undo for Pin and Unpin (FEE-46, Q35)', () => {
  const four = [
    { title: 'A', ago: HOUR },
    { title: 'B', ago: 2 * HOUR },
    { title: 'C', ago: 3 * HOUR },
    { title: 'D', ago: 4 * HOUR },
  ];
  const pinAll = async (s: Awaited<ReturnType<typeof setup>>, ids: Id<'feeds'>[]) => {
    for (const id of ids) await s.a.mutation(api.feeds.setPinned, { id, pinned: true });
  };

  test('unpinning says where the Feed was among the Pins, and Undo puts it back there', async () => {
    const s = await setup(four);
    const [a, b, c] = s.feedIds;
    await pinAll(s, [c, a, b]);
    const result = await s.a.mutation(api.feeds.setPinned, { id: a, pinned: false });
    expect(result).toEqual({ ok: true, place: 1 });
    expect(await pinTitles(s)).toEqual(['C', 'B']);

    expect(await s.a.mutation(api.feeds.restorePin, { id: a, place: 1 })).toEqual({ ok: true });
    expect(await pinTitles(s)).toEqual(['C', 'A', 'B']);
  });

  test('Undo still works after the Pins were reordered meanwhile, as near its place as it can', async () => {
    const s = await setup(four);
    const [a, b, c] = s.feedIds;
    await pinAll(s, [a, b, c]);
    await s.a.mutation(api.feeds.setPinned, { id: a, pinned: false });
    await s.a.mutation(api.feeds.orderPins, { ids: [c, b] });
    await s.a.mutation(api.feeds.restorePin, { id: a, place: 0 });
    expect(await pinTitles(s)).toEqual(['A', 'C', 'B']);
  });

  test('Undo is refused when three other Feeds were Pinned meanwhile', async () => {
    const s = await setup(four);
    const [a, b, c, d] = s.feedIds;
    await pinAll(s, [a, b, c]);
    await s.a.mutation(api.feeds.setPinned, { id: a, pinned: false });
    await s.a.mutation(api.feeds.setPinned, { id: d, pinned: true });
    expect(await s.a.mutation(api.feeds.restorePin, { id: a, place: 0 })).toEqual({ ok: false, reason: 'pins-full' });
    expect(await pinTitles(s)).toEqual(['B', 'C', 'D']);
  });

  test('no place, or a place that is no place, puts it last; a Feed already Pinned stays where it is', async () => {
    const s = await setup(four);
    const [a, b, c] = s.feedIds;
    await pinAll(s, [b, c]);
    for (const place of [Number.NaN, Number.POSITIVE_INFINITY, -3, 1.5, 99, undefined]) {
      await s.a.mutation(api.feeds.restorePin, { id: a, place });
      expect(await pinTitles(s)).toEqual(['B', 'C', 'A']);
      await s.a.mutation(api.feeds.setPinned, { id: a, pinned: false });
    }
    await s.a.mutation(api.feeds.restorePin, { id: b, place: 1 });
    expect(await pinTitles(s)).toEqual(['B', 'C']);
  });

  test("only the User's own Feed, and never signed out (Q10)", async () => {
    const s = await setup(four);
    expect(await s.b.mutation(api.feeds.restorePin, { id: s.feedIds[0], place: 0 })).toEqual({ ok: false, reason: 'not-found' });
    expect(await s.a.mutation(api.feeds.restorePin, { id: 'nope', place: 0 })).toEqual({ ok: false, reason: 'not-found' });
    await expect(s.t.mutation(api.feeds.restorePin, { id: s.feedIds[0], place: 0 })).rejects.toThrow(/SIGNED_OUT/);
    expect((await s.a.query(api.feeds.chips, {})).every((chip) => !chip.pinned)).toBe(true);
  });
});

describe("each User's own Feeds (Q10)", () => {
  test("another User sees no chips, can't Pin A's Feed, and can't read its Articles", async () => {
    const s = await setup([{ title: 'A', ago: HOUR }]);
    expect(await s.b.query(api.feeds.chips, {})).toEqual([]);
    expect(await s.b.mutation(api.feeds.setPinned, { id: s.feedIds[0], pinned: true })).toEqual({ ok: false, reason: 'not-found' });
    expect(await s.b.query(api.articles.all, { feedId: s.feedIds[0] })).toEqual([]);
    expect((await s.a.query(api.feeds.chips, {}))[0].pinned).toBe(false);
  });

  test('a malformed Feed id is nothing', async () => {
    const s = await setup([{ title: 'A', ago: HOUR }]);
    expect(await s.a.mutation(api.feeds.setPinned, { id: 'nope', pinned: true })).toEqual({ ok: false, reason: 'not-found' });
    expect(await s.a.query(api.articles.all, { feedId: 'x'.repeat(5000) })).toEqual([]);
  });

  test('signed out, chips and Pinning are refused', async () => {
    const s = await setup([{ title: 'A', ago: HOUR }]);
    await expect(s.t.query(api.feeds.chips, {})).rejects.toThrow(/SIGNED_OUT/);
    await expect(s.t.mutation(api.feeds.setPinned, { id: s.feedIds[0], pinned: true })).rejects.toThrow(/SIGNED_OUT/);
  });

  test('no chip carries a feed URL (Q9)', async () => {
    const s = await setup([{ title: 'A', ago: HOUR }]);
    expect(JSON.stringify(await s.a.query(api.feeds.chips, {}))).not.toContain('/feed');
  });
});

describe("one Feed's Articles (P5)", () => {
  test('All with a Feed shows only that Feed, newest first; without one, everything', async () => {
    const s = await setup([
      { title: 'A', ago: HOUR },
      { title: 'B', ago: 2 * HOUR },
    ]);
    expect((await s.a.query(api.articles.all, { feedId: s.feedIds[1] })).map((r) => r.title)).toEqual(['B news']);
    expect((await s.a.query(api.articles.all, {})).map((r) => r.title)).toEqual(['A news', 'B news']);
  });
});

describe('the Pinned view: the Pinned Feeds\' Articles together (FEE-59)', () => {
  const four = [
    { title: 'A', ago: HOUR },
    { title: 'B', ago: 2 * HOUR },
    { title: 'C', ago: 3 * HOUR },
    { title: 'D', ago: 4 * HOUR },
  ];
  /** Gives each Feed a second, older Article, so Pinned has two per Feed to interleave. */
  const withSecondArticles = async (s: Awaited<ReturnType<typeof setup>>) =>
    s.t.run(async (ctx) => {
      for (const [i, feedId] of s.feedIds.entries()) {
        const feed = (await ctx.db.get(feedId))!;
        await ctx.db.insert('articles', { userId: feed.userId, feedId, guid: `old${i}`, title: `${feed.title} older`, publishedAt: NOW - (10 + i) * HOUR });
      }
    });
  const pinned = async (s: Awaited<ReturnType<typeof setup>>) =>
    (await s.a.query(api.articles.all, { feedId: 'pinned' })).map((row) => row.title);

  test("lists every Pinned Feed's Articles, interleaved newest first, and nothing else", async () => {
    const s = await setup(four);
    await withSecondArticles(s);
    for (const id of [s.feedIds[2], s.feedIds[0]]) await s.a.mutation(api.feeds.setPinned, { id, pinned: true });
    expect(await pinned(s)).toEqual(['A news', 'C news', 'A older', 'C older']);
  });

  test('with no Pins, it has nothing', async () => {
    const s = await setup(four);
    expect(await pinned(s)).toEqual([]);
  });

  test("unpinning takes a Feed's Articles out of it at once", async () => {
    const s = await setup(four);
    for (const id of s.feedIds.slice(0, 2)) await s.a.mutation(api.feeds.setPinned, { id, pinned: true });
    await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[0], pinned: false });
    expect(await pinned(s)).toEqual(['B news']);
  });

  test("another User's Pinned Feeds never appear, and it's refused signed out (Q10)", async () => {
    const s = await setup(four);
    await s.a.mutation(api.feeds.setPinned, { id: s.feedIds[0], pinned: true });
    // User B follows and Pins a Feed of their own.
    await s.t.run(async (ctx) => {
      const b = (await ctx.db.query('users').collect()).find((u) => u.email === 'b@example.com')!._id;
      const feedId = await ctx.db.insert('feeds', { userId: b, url: 'https://b.example.com/feed', title: 'Theirs', pinOrder: 1 });
      await ctx.db.insert('articles', { userId: b, feedId, guid: 'b1', title: 'Their news', publishedAt: NOW });
    });
    expect(await pinned(s)).toEqual(['A news']);
    expect((await s.b.query(api.articles.all, { feedId: 'pinned' })).map((row) => row.title)).toEqual(['Their news']);
    await expect(s.t.query(api.articles.all, { feedId: 'pinned' })).rejects.toThrow(/SIGNED_OUT/);
  });
});

describe('more Feeds than the row shows (P9)', () => {
  test('Pinned Feeds and the Pin limit hold past the first 200', async () => {
    const s = await setup([]);
    const ids = await s.t.run(async (ctx) => {
      const user = (await ctx.db.query('users').first())!._id;
      const out: Id<'feeds'>[] = [];
      for (let i = 0; i < 210; i++)
        out.push(await ctx.db.insert('feeds', { userId: user, url: `https://z${String(i).padStart(3, '0')}.example.com/feed`, title: `F${i}` }));
      return out;
    });
    // The last three by URL order are Pinned: they sort after the first 200.
    for (const id of ids.slice(-3)) expect(await s.a.mutation(api.feeds.setPinned, { id, pinned: true })).toEqual({ ok: true });
    expect(await s.a.mutation(api.feeds.setPinned, { id: ids[0], pinned: true })).toEqual({ ok: false, reason: 'pins-full' });
    expect(await pinTitles(s)).toEqual(['F207', 'F208', 'F209']);
  });
});

describe('icons', () => {
  test("a site address ending in / still makes one favicon address", async () => {
    const s = await setup([{ title: 'A', ago: HOUR }]);
    await s.t.run((ctx) => ctx.db.patch(s.feedIds[0], { siteUrl: 'https://f0.example.com/' }));
    expect((await s.a.query(api.feeds.chips, {}))[0].faviconUrl).toBe('https://f0.example.com/favicon.ico');
  });
});

describe('a Feed that stops updating (FEE-126, Q7)', () => {
  const chipOf = async (s: Awaited<ReturnType<typeof setup>>, id: Id<'feeds'>) =>
    (await s.a.query(api.feeds.chips, {})).find((chip) => chip.id === id)!;

  test('a working Feed reports nothing', async () => {
    const s = await setup([{ title: 'The Verge', ago: HOUR }]);
    expect((await chipOf(s, s.feedIds[0])).failing).toBeUndefined();
  });

  test('a failing Feed reports since when and why, never its address (Q9)', async () => {
    const s = await setup([{ title: 'The Verge', ago: HOUR }]);
    await s.t.mutation(internal.refresh.recordFailure, { feedId: s.feedIds[0], now: NOW, reason: 'timeout' });
    const chip = await chipOf(s, s.feedIds[0]);
    expect(chip.failing).toMatchObject({ since: NOW, reason: 'timeout' });
    // The favicon is the site's; the Feed's own address never leaves the server.
    expect(JSON.stringify(chip)).not.toContain('/feed');
  });

  test('a failing Feed with a site gives its site address, for Open site; never the feed address (FEE-127)', async () => {
    const s = await setup([{ title: 'The Verge', ago: HOUR }]);
    await s.t.mutation(internal.refresh.recordFailure, { feedId: s.feedIds[0], now: NOW, reason: 'timeout' });
    expect((await chipOf(s, s.feedIds[0])).failing).toEqual({ since: NOW, reason: 'timeout', siteUrl: 'https://f0.example.com' });
  });

  test('a failing Feed with no site gives no site address', async () => {
    const s = await setup([{ title: 'The Verge', ago: HOUR }]);
    await s.t.run(async (ctx) => ctx.db.patch(s.feedIds[0], { siteUrl: undefined }));
    await s.t.mutation(internal.refresh.recordFailure, { feedId: s.feedIds[0], now: NOW, reason: 'timeout' });
    expect((await chipOf(s, s.feedIds[0])).failing).toEqual({ since: NOW, reason: 'timeout' });
  });

  test('repeated failures keep the first failing time and update the reason', async () => {
    const s = await setup([{ title: 'The Verge', ago: HOUR }]);
    await s.t.mutation(internal.refresh.recordFailure, { feedId: s.feedIds[0], now: NOW, reason: 'timeout' });
    await s.t.mutation(internal.refresh.recordFailure, { feedId: s.feedIds[0], now: NOW + HOUR, reason: 'not-a-feed' });
    expect((await chipOf(s, s.feedIds[0])).failing).toMatchObject({ since: NOW, reason: 'not-a-feed' });
  });

  test('a working fetch clears it', async () => {
    const s = await setup([{ title: 'The Verge', ago: HOUR }]);
    await s.t.mutation(internal.refresh.recordFailure, { feedId: s.feedIds[0], now: NOW, reason: 'unreachable' });
    await s.t.mutation(internal.refresh.recordNotModified, { feedId: s.feedIds[0], now: NOW + HOUR });
    expect((await chipOf(s, s.feedIds[0])).failing).toBeUndefined();
  });

  test('another User never sees it (Q10)', async () => {
    const s = await setup([{ title: 'The Verge', ago: HOUR }]);
    await s.t.mutation(internal.refresh.recordFailure, { feedId: s.feedIds[0], now: NOW, reason: 'timeout' });
    expect(await s.b.query(api.feeds.chips, {})).toEqual([]);
  });
});

describe('stale Pin values are cleared (FEE-153 migration)', () => {
  test("every Feed's leftover Pin value goes, every User's, across batches; nothing else changes", async () => {
    vi.useFakeTimers();
    const s = await setup([
      { title: 'A', ago: HOUR },
      { title: 'B', ago: 2 * HOUR },
    ]);
    await s.t.run(async (ctx) => {
      const b = (await ctx.db.query('users').order('desc').first())!._id;
      await ctx.db.insert('feeds', { userId: b, url: 'https://b.example.com/feed', title: 'Theirs', pinOrder: 1 });
      for (let i = 0; i < 150; i++)
        await ctx.db.insert('feeds', { userId: b, url: `https://m${i}.example.com/feed`, title: `M${i}`, pinOrder: i + 2 });
      await ctx.db.patch(s.feedIds[1], { pinOrder: 1 });
    });
    const unpinned = await s.t.run((ctx) => ctx.db.get(s.feedIds[0]));

    await s.t.mutation(internal.migrations.clearPins, {});
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();

    const feeds = await s.t.run((ctx) => ctx.db.query('feeds').take(500));
    expect(feeds).toHaveLength(153);
    expect(feeds.filter((feed) => feed.pinOrder !== undefined)).toEqual([]);
    expect(await s.t.run((ctx) => ctx.db.get(s.feedIds[0]))).toEqual(unpinned);
    expect(await s.t.run((ctx) => ctx.db.get(s.feedIds[1]))).toMatchObject({ title: 'B', url: 'https://f1.example.com/feed' });
  });
});
