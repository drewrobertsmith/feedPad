/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { HASHES_PER_RUN } from './thumbhashStore';
import { runScheduledNow } from '../test/convex-scheduled';

// As in auth.test.ts: the test identity's subject is the user id.
vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('./**/*.ts');

/** A small orange picture, as a site would serve it. */
const PICTURE = await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 220, g: 120, b: 40 } } }).png().toBuffer();

/** Each `/img/…` address is that picture; the Feed is a feed of `items`; anything else is a 404. */
let items: string[] = [];
const network = vi.fn(async (url: string) => {
  if (url.includes('/img/')) return new Response(new Uint8Array(PICTURE));
  if (url === 'https://s.example.com/feed')
    return new Response(
      `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>S</title><link>https://s.example.com/</link>${items
        .map((guid, i) => `<item><title>${guid}</title><guid>${guid}</guid><pubDate>${new Date(Date.now() - (i + 1) * 60_000).toUTCString()}</pubDate><media:thumbnail url="https://s.example.com/img/${guid}.png"/></item>`)
        .join('')}</channel></rss>`,
    );
  return new Response('nope', { status: 404 });
});

beforeEach(() => {
  vi.useFakeTimers();
  network.mockClear();
  vi.stubGlobal('fetch', (url: string) => network(url));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'a@example.com' }));
  return { t, a: t.withIdentity({ subject: userId }), userId };
}
const hashes = (t: Awaited<ReturnType<typeof setup>>['t']) => t.run(async (ctx) => (await ctx.db.query('articles').collect()).map((a) => a.thumbhash));

test("a new Feed's lead images get a thumbhash once stored, and its rows carry it (FEE-167)", async () => {
  const { t, a } = await setup();
  items = ['g1', 'g2'];
  expect(await a.action(api.feeds.add, { url: 'https://s.example.com/feed' })).toMatchObject({ ok: true });
  await runScheduledNow(t);
  const rows = await a.query(api.articles.all, {});
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row.thumbhash).toMatch(/^[A-Za-z0-9+/]+=*$/);
});

test(`a run hashes at most ${HASHES_PER_RUN} Articles, then the next run carries on until every one has its hash`, async () => {
  const { t, a } = await setup();
  items = Array.from({ length: HASHES_PER_RUN + 3 }, (_, i) => `g${i}`);
  await a.action(api.feeds.add, { url: 'https://s.example.com/feed' });
  await runScheduledNow(t);
  expect((await hashes(t)).every(Boolean)).toBe(true);
});

test('a hash is stored only while the Article still has that lead image and no hash', async () => {
  const { t, userId } = await setup();
  const [same, moved, hashed] = await t.run(async (ctx) => {
    const feedId = await ctx.db.insert('feeds', { userId, url: 'https://s.example.com/feed', title: 'S' });
    const article = (guid: string, extra = {}) => ctx.db.insert('articles', { userId, feedId, guid, title: guid, publishedAt: 0, imageUrl: `https://s.example.com/img/${guid}.png`, ...extra });
    return Promise.all([article('same'), article('moved'), article('hashed', { thumbhash: 'KEPT' })]);
  });
  // A run's hashes are written together, so the screens re-run once per run, not once per image (FEED-213).
  const put = (articleId: Id<'articles'>, imageUrl: string) => ({ articleId, imageUrl, thumbhash: 'NEW' });
  await t.mutation(internal.thumbhashStore.setThumbhashes, {
    hashes: [put(same, 'https://s.example.com/img/same.png'), put(moved, 'https://s.example.com/img/older.png'), put(hashed, 'https://s.example.com/img/hashed.png')],
  });
  expect(await t.run(async (ctx) => [(await ctx.db.get(same))!.thumbhash ?? null, (await ctx.db.get(moved))!.thumbhash ?? null, (await ctx.db.get(hashed))!.thumbhash ?? null])).toEqual([
    'NEW',
    null,
    'KEPT',
  ]);
});

test('the backfill hashes stored Articles that have a lead image and no hash, and leaves the rest alone', async () => {
  const { t, userId } = await setup();
  await t.run(async (ctx) => {
    const feedId = await ctx.db.insert('feeds', { userId, url: 'https://s.example.com/feed', title: 'S' });
    for (let i = 0; i < HASHES_PER_RUN + 2; i++) await ctx.db.insert('articles', { userId, feedId, guid: `old${i}`, title: 'old', publishedAt: 0, imageUrl: `https://s.example.com/img/old${i}.png` });
    await ctx.db.insert('articles', { userId, feedId, guid: 'plain', title: 'plain', publishedAt: 0 });
    await ctx.db.insert('articles', { userId, feedId, guid: 'done', title: 'done', publishedAt: 0, imageUrl: 'https://s.example.com/img/done.png', thumbhash: 'KEPT' });
  });
  await t.action(internal.thumbhashes.backfill, {});
  await runScheduledNow(t);
  const all = await t.run((ctx) => ctx.db.query('articles').collect());
  expect(all.filter((a) => a.guid.startsWith('old')).every((a) => a.thumbhash && a.thumbhash !== 'KEPT')).toBe(true);
  expect(all.find((a) => a.guid === 'plain')!.thumbhash).toBeUndefined();
  expect(all.find((a) => a.guid === 'done')!.thumbhash).toBe('KEPT');
  expect(network.mock.calls.map(([url]) => url)).not.toContain('https://s.example.com/img/done.png');
});
