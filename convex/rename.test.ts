/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, test, vi } from 'vitest';

import { api, internal } from './_generated/api';
import schema from './schema';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('./**/*.ts');
const URL_ = 'https://feeds.example.com/private/rss.xml?key=SECRET';

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const a = await ctx.db.insert('users', { email: 'a@example.com' });
    const b = await ctx.db.insert('users', { email: 'b@example.com' });
    const feed = await ctx.db.insert('feeds', { userId: a, url: URL_, title: 'PUNCH', siteUrl: 'https://punch.example.com' });
    const article = await ctx.db.insert('articles', { userId: a, feedId: feed, guid: 'g', title: 'Negroni', publishedAt: Date.now() });
    return { a, b, feed, article };
  });
  return { t, ...ids, asA: t.withIdentity({ subject: ids.a }), asB: t.withIdentity({ subject: ids.b }) };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const chipName = async (s: Setup) => (await s.asA.query(api.feeds.chips, {}))[0].title;

describe('renaming a Feed (D79)', () => {
  test("another User, or no one, can't rename it (Q10)", async () => {
    const s = await setup();
    expect(await s.asB.mutation(api.feeds.rename, { id: s.feed, name: 'Mine' })).toEqual({ ok: false, reason: 'not-found' });
    await expect(s.t.mutation(api.feeds.rename, { id: s.feed, name: 'Mine' })).rejects.toThrow();
    expect(await chipName(s)).toBe('PUNCH');
  });

  test.each(['', 'nope', 'x'.repeat(500)])('an id that is no Feed of theirs (%#) is not found (Q25)', async (id) => {
    const s = await setup();
    expect(await s.asA.mutation(api.feeds.rename, { id, name: 'Drinks' })).toEqual({ ok: false, reason: 'not-found' });
  });

  test('a name past 100 characters is refused, and the name stays', async () => {
    const s = await setup();
    expect(await s.asA.mutation(api.feeds.rename, { id: s.feed, name: 'x'.repeat(101) })).toEqual({ ok: false, reason: 'invalid-name' });
    expect(await chipName(s)).toBe('PUNCH');
    expect(await s.asA.mutation(api.feeds.rename, { id: s.feed, name: 'x'.repeat(100) })).toEqual({ ok: true });
  });

  test('the name, tidied, shows on its chip, its Articles and the Reading view, and when its address is added again', async () => {
    const s = await setup();
    expect(await s.asA.mutation(api.feeds.rename, { id: s.feed, name: '  Punch \n Drinks ' })).toEqual({ ok: true });
    expect(await chipName(s)).toBe('Punch Drinks');
    expect((await s.asA.query(api.articles.all, {}))[0].feedTitle).toBe('Punch Drinks');
    expect((await s.asA.query(api.articles.get, { id: s.article }))?.feedTitle).toBe('Punch Drinks');
    expect(await s.t.query(internal.feeds.followed, { userId: s.a, url: URL_ })).toEqual({ title: 'Punch Drinks', feedId: s.feed });
    const again = { userId: s.a, url: URL_, title: 'PUNCH', articles: [], now: Date.now() };
    expect(await s.t.mutation(internal.feeds.store, again)).toEqual({ title: 'Punch Drinks', feedId: s.feed, added: false });
  });

  test.each([
    ['cleared', '  '],
    ["the site's own again", 'PUNCH'],
  ])("%s, the Feed goes by its site's name, and follows it when it changes", async (_, name) => {
    const s = await setup();
    await s.asA.mutation(api.feeds.rename, { id: s.feed, name: 'Drinks' });
    // The site changes its own name meanwhile (T68): the given one stays.
    await s.t.run((ctx) => ctx.db.patch(s.feed, { title: 'PUNCH' }));
    expect(await chipName(s)).toBe('Drinks');
    expect(await s.asA.mutation(api.feeds.rename, { id: s.feed, name })).toEqual({ ok: true });
    await s.t.run((ctx) => ctx.db.patch(s.feed, { title: 'PUNCH Drinks' }));
    expect(await chipName(s)).toBe('PUNCH Drinks');
  });
});
