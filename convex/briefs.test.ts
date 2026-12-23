/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { api, internal } from './_generated/api';
import schema from './schema';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.UTC(2026, 10, 21, 12);
const FEED = 'https://notes.example.com/feed';

const SITE = 'https://notes.example.com';

type Item = { title?: string; description?: string; content?: string };
/** A feed of one post, linked to its own page. */
const rss = ({ title, description, content }: Item) =>
  `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Notes</title><link>${SITE}/</link>` +
  `<item>${title ? `<title>${title}</title>` : ''}<guid>g1</guid><link>${SITE}/p1</link><pubDate>${new Date(NOW - 60_000).toUTCString()}</pubDate>` +
  (description ? `<description><![CDATA[${description}]]></description>` : '') +
  (content ? `<content:encoded><![CDATA[${content}]]></content:encoded>` : '') +
  `</item></channel></rss>`;

let body = '';
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', async (url: string) =>
    url === FEED ? new Response(body) : new Response('', { status: 404 }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function follow(item: Item) {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'a@example.com' }));
  const owner = t.withIdentity({ subject: userId });
  body = rss(item);
  expect(await owner.action(api.feeds.add, { url: FEED })).toMatchObject({ ok: true });
  const feedId = await t.run(async (ctx) => (await ctx.db.query('feeds').first())!._id);
  const isBrief = async () => (await owner.query(api.articles.all, {}))[0].brief === true;
  return { t, feedId, isBrief };
}

const words = (length: number) => 'word '.repeat(length / 5).trim();
const ELSEWHERE = '<a href="https://paper.example/story">the story</a>';

describe('a Brief: a post that points elsewhere', () => {
  test.each<[string, Item]>([
    // Techmeme: a link post whose feed gives only a description, around a link to the story.
    ['a summary around a link to another site', { title: 'Sources: a story', description: `<p>${ELSEWHERE} says so.</p>` }],
    // The Verge's Quick Posts: short full text, its link written as plain text (T69).
    ['short full text with an address written out', { title: 'A quick one.', content: '<p>Short.</p> [Link: A story | https://paper.example/story | Paper]' }],
    ['a post with no title, with or without a link', { description: 'Reading slowly today.' }],
    ['text of 600 characters', { title: 'T', content: `<p>${words(590)} ${ELSEWHERE}</p>` }],
  ])('%s', async (_name, item) => {
    expect(await (await follow(item)).isBrief()).toBe(true);
  });

  test.each<[string, Item]>([
    ['short text with no link', { title: 'T', content: '<p>Just a few words.</p>' }],
    ['a summary linking only to its own site', { title: 'T', description: `<p>A summary. <a href="https://www.notes.example.com/p1">Read more</a></p>` }],
    ['a link to a part of its own site', { title: 'T', content: '<p>See <a href="https://blog.notes.example.com/x">this</a>.</p>' }],
    // A site's cut-off excerpt runs a little longer than this (The Verge 678, Ars Technica 624).
    ['longer text with links elsewhere', { title: 'T', content: `<p>${words(620)} ${ELSEWHERE}</p>` }],
    ['no text at all', { title: 'T' }],
  ])('not %s', async (_name, item) => {
    expect(await (await follow(item)).isBrief()).toBe(false);
  });

  test('an Article stored before Briefs becomes one on its next fetch, while its feed still lists it', async () => {
    const s = await follow({ title: 'T', content: '<p>Short.</p>' });
    expect(await s.isBrief()).toBe(false);
    body = rss({ title: 'T', content: `<p>Short. ${ELSEWHERE}</p>` });
    await s.t.action(internal.refresh.refreshFeed, { feedId: s.feedId });
    expect(await s.isBrief()).toBe(true);
  });
});
