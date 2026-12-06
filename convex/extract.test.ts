/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { runScheduledNow } from '../test/convex-scheduled';
import { captureLogs } from '../test/log-lines';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import article from './lib/feed/fixtures/page-article.html?raw';
import index from './lib/feed/fixtures/page-index.html?raw';
import paywall from './lib/feed/fixtures/page-paywall.html?raw';
import streamed from './lib/feed/fixtures/page-streamed.html?raw';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import { PAGE_BURST, rateLimiter } from './rateLimits';
import schema from './schema';

vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

/** Reading the page at `/broken` can be made to die, or to give what can't be stored (FEE-110). */
const reading = vi.hoisted(() => ({ broken: undefined as undefined | 'reading' | 'storing' }));
vi.mock('./lib/feed/extract', async (original) => {
  const real = await original<typeof import('./lib/feed/extract')>();
  const { Effect } = await import('effect');
  return {
    ...real,
    fetchAndExtractEffect: (link: string) => {
      if (!link.endsWith('/broken') || !reading.broken) return real.fetchAndExtractEffect(link);
      if (reading.broken === 'reading') return Effect.die(new Error(`reading ${link} blew up`));
      return Effect.succeed({ _tag: 'Extracted', blocks: [{ type: 'nonsense' }], omitted: [] });
    },
  };
});

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.UTC(2026, 10, 21, 12);
const FEED = 'https://calmnotes.example/feed';
const SUBTITLE = 'Why reading slowly is worth it.';

type Item = { guid: string; link?: string; full?: boolean };

/** A summary-only RSS Feed (each item has just a description), unless `full` gives it content:encoded. */
const rss = (items: Item[]) =>
  `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Calm Notes</title><link>https://calmnotes.example/</link>${items
    .map(
      ({ guid, link, full }, i) =>
        `<item><title>${guid}</title><guid>${guid}</guid>${link ? `<link>${link}</link>` : ''}<description>${SUBTITLE}</description>` +
        `<pubDate>${new Date(NOW - (i + 1) * 60_000).toUTCString()}</pubDate>` +
        (full ? `<content:encoded><![CDATA[<p>The Feed's own full text.</p>]]></content:encoded>` : '') +
        `</item>`,
    )
    .join('')}</channel></rss>`;

/** What each address answers: a body, or a status. Anything else is a 404. */
let pages: Record<string, string | number> = {};
const network = vi.fn(async (url: string) => {
  const page = pages[url];
  if (typeof page === 'string') return new Response(page, { headers: { 'content-type': 'text/html' } });
  return new Response('', { status: typeof page === 'number' ? page : 404 });
});

beforeEach(() => {
  reading.broken = undefined;
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  pages = {};
  network.mockClear();
  vi.stubGlobal('fetch', (url: string) => network(url));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function follow(items: Item[]) {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const [a, b] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'a@example.com' }),
    await ctx.db.insert('users', { email: 'b@example.com' }),
  ]);
  const owner = t.withIdentity({ subject: a });
  pages[FEED] = rss(items);
  expect(await owner.action(api.feeds.add, { url: FEED })).toMatchObject({ ok: true });
  const feedId = await t.run(async (ctx) => (await ctx.db.query('feeds').first())!._id);
  const idOf = (guid: string) =>
    t.run(async (ctx) => (await ctx.db.query('articles').withIndex('by_feed_guid', (q) => q.eq('feedId', feedId).eq('guid', guid)).first())?._id as Id<'articles'>);
  const open = async (guid: string) => owner.query(api.articles.get, { id: await idOf(guid) });
  const finish = () => runScheduledNow(t);
  return { t, owner, other: t.withIdentity({ subject: b }), feedId, idOf, open, finish };
}

const textOf = (view: unknown) => JSON.stringify(view);
/**
 * The Article pages fetched: not the Feed, nor the site's home page that adding a Feed reads for its name (T21), nor the
 * headers of a page's images, read for their sizes (FEE-166).
 */
const pageFetches = () =>
  network.mock.calls.map(([url]) => url).filter((url) => url !== FEED && url !== 'https://calmnotes.example/' && !url.startsWith('https://calmnotes.example/img/'));

describe('a summary-only Feed reads in full, from its pages (FEE-25, T8)', () => {
  test('until its page is read, the Article says it is on its way, over its Subtitle', async () => {
    const s = await follow([{ guid: 'slow', link: 'https://calmnotes.example/slow' }]);
    pages['https://calmnotes.example/slow'] = article;
    expect(await s.open('slow')).toMatchObject({
      page: 'extracting',
      subtitle: SUBTITLE,
      blocks: [{ type: 'paragraph', spans: [{ text: SUBTITLE }] }],
    });
  });

  test('then the Reading view has the Article text from its page, with its image', async () => {
    const s = await follow([{ guid: 'slow', link: 'https://calmnotes.example/slow' }]);
    pages['https://calmnotes.example/slow'] = article;
    await s.finish();
    const view = await s.open('slow');
    expect(view).not.toHaveProperty('page');
    expect(textOf(view)).toContain('Slow reading is a practice, not a speed.');
    expect(view).toMatchObject({ imageUrl: 'https://calmnotes.example/img/slow-reading.jpg' });
  });

  test("a Feed's own full text is always used: its pages are never fetched (T8)", async () => {
    const s = await follow([{ guid: 'full', link: 'https://calmnotes.example/full', full: true }]);
    await s.finish();
    expect(pageFetches()).toEqual([]);
    expect(await s.open('full')).not.toHaveProperty('page');
  });

  test('an Article with no link to read is left as its Subtitle, with nothing to fetch', async () => {
    const s = await follow([{ guid: 'nolink' }]);
    await s.finish();
    expect(pageFetches()).toEqual([]);
    expect(await s.open('nolink')).not.toHaveProperty('page');
  });

  test.each([
    ['a page with no Article on it', index, undefined],
    ['a page behind a paywall', paywall, 'https://daily.example/img/long-game.jpg'],
    ["a page that won't load", 500, undefined],
  ])('%s: the Article is marked, and keeps its Subtitle and image for the fallback (Q6)', async (_case, page, image) => {
    const s = await follow([{ guid: 'x', link: 'https://calmnotes.example/x' }]);
    pages['https://calmnotes.example/x'] = page;
    await s.finish();
    const view = await s.open('x');
    expect(view).toMatchObject({ page: 'unavailable', subtitle: SUBTITLE, blocks: [{ type: 'paragraph', spans: [{ text: SUBTITLE }] }] });
    if (image) expect(view).toMatchObject({ imageUrl: image });
    else expect(view).not.toHaveProperty('imageUrl');
  });

  test("pages are read under the fetch policy: a link to a private host isn't fetched at all (T18)", async () => {
    const s = await follow([{ guid: 'local', link: 'https://localhost/admin' }]);
    await s.finish();
    expect(pageFetches()).toEqual([]);
    expect(await s.open('local')).toMatchObject({ page: 'unavailable' });
  });

  test("a page's scripts, frames and handlers never reach the stored Article (Q8)", async () => {
    const s = await follow([{ guid: 'slow', link: 'https://calmnotes.example/slow' }]);
    pages['https://calmnotes.example/slow'] = article;
    await s.finish();
    expect(textOf(await s.open('slow'))).not.toMatch(/track\(|tracker\.example|javascript:|alert|evil\.example/);
  });

  test('a big first fetch reads every page, one after another', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ guid: `g${i}`, link: `https://calmnotes.example/${i}` }));
    for (const { link } of items) pages[link] = article;
    const s = await follow(items);
    await s.finish();
    const views = await Promise.all(items.map(({ guid }) => s.open(guid)));
    expect(views.filter((view) => view && 'page' in view)).toEqual([]);
    expect(pageFetches()).toHaveLength(items.length);
  });

  test('a Feed removed before its pages are read never has them fetched', async () => {
    const s = await follow([{ guid: 'slow', link: 'https://calmnotes.example/slow' }]);
    pages['https://calmnotes.example/slow'] = article;
    await s.owner.mutation(api.feeds.remove, { id: s.feedId });
    await expect(s.finish()).resolves.not.toThrow();
    expect(pageFetches()).toEqual([]);
    expect(await s.t.run((ctx) => ctx.db.query('articles').take(5))).toEqual([]);
  });

  test("new Articles stored while a Feed's pages are being read join that run: every page is fetched once", async () => {
    const first = { guid: 'one', link: 'https://calmnotes.example/one' };
    const second = { guid: 'two', link: 'https://calmnotes.example/two' };
    pages[first.link] = article;
    pages[second.link] = article;
    const s = await follow([first]);
    // The Feed is checked again before its first page is read, and has a new Article.
    pages[FEED] = rss([second, first]);
    await s.t.action(internal.refresh.refreshFeed, { feedId: s.feedId });
    await s.finish();
    expect(pageFetches().sort()).toEqual([first.link, second.link]);
    expect(await s.open('two')).not.toHaveProperty('page');
  });

  test('an Article whose reading never finishes (the server stopped mid-page) falls back, never spins forever', async () => {
    const s = await follow([{ guid: 'stuck', link: 'https://calmnotes.example/stuck' }]);
    // Claimed for reading, then nothing: as if the action died before storing what it read.
    expect(await s.t.mutation(internal.extract.claim, { articleId: await s.idOf('stuck') })).toBe('claimed');
    expect(await s.open('stuck')).toMatchObject({ page: 'extracting' });
    vi.advanceTimersByTime(16 * 60_000);
    await s.t.finishInProgressScheduledFunctions();
    expect(await s.open('stuck')).toMatchObject({ page: 'unavailable' });
  });

  test('a page is claimed once: a second run never reads it again', async () => {
    const s = await follow([{ guid: 'once', link: 'https://calmnotes.example/once' }]);
    const articleId = await s.idOf('once');
    expect(await s.t.mutation(internal.extract.claim, { articleId })).toBe('claimed');
    expect(await s.t.mutation(internal.extract.claim, { articleId })).toBe('gone');
  });

  test("another User still can't open the Article (Q10)", async () => {
    const s = await follow([{ guid: 'slow', link: 'https://calmnotes.example/slow' }]);
    pages['https://calmnotes.example/slow'] = article;
    await s.finish();
    expect(await s.other.query(api.articles.get, { id: await s.idOf('slow') })).toBeNull();
  });
});

describe("a Feed's pages are read within a daily budget, so a hostile Feed can't aim the server at a site (T24)", () => {
  const DAY = 24 * 60 * 60_000;
  /** `count` summary-only Articles named `prefix`0, 1, …, each with a page that reads. */
  const many = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const link = `https://calmnotes.example/${prefix}${i}`;
      pages[link] = article;
      return { guid: `${prefix}${i}`, link };
    });
  /** The Feed's next fetch brings these Articles, and every page waiting is read. */
  const fetchAgain = async (s: Awaited<ReturnType<typeof follow>>, items: Item[]) => {
    pages[FEED] = rss(items);
    await s.t.action(internal.refresh.refreshFeed, { feedId: s.feedId });
    await s.finish();
  };

  test(`a new Feed's first ${PAGE_BURST} pages are all read; the next falls back without a request`, async () => {
    const s = await follow(many('g', PAGE_BURST));
    await s.finish();
    expect(pageFetches()).toHaveLength(PAGE_BURST);
    network.mockClear();

    await fetchAgain(s, many('late', 1));
    expect(pageFetches()).toEqual([]);
    expect(await s.open('late0')).toMatchObject({ page: 'unavailable', subtitle: SUBTITLE });
  });

  test('the budget refills: a day later its pages are read again', async () => {
    const s = await follow(many('g', PAGE_BURST));
    await s.finish();
    // Each read's 15-minute claim lease runs out (nothing left to expire), then a day passes.
    await vi.advanceTimersByTimeAsync(16 * 60_000);
    vi.setSystemTime(NOW + DAY);
    network.mockClear();

    await fetchAgain(s, many('next', 3));
    expect(pageFetches()).toHaveLength(3);
    expect(await s.open('next0')).not.toHaveProperty('page');
  });

  test("one Feed's budget never touches another's", async () => {
    const s = await follow(many('g', PAGE_BURST));
    await s.finish();
    const other = 'https://quiet.example/feed';
    pages[other] = rss(many('q', 1)).replace('https://calmnotes.example/', 'https://quiet.example/');
    network.mockClear();

    expect(await s.owner.action(api.feeds.add, { url: other })).toMatchObject({ ok: true });
    await s.finish();
    expect(pageFetches().filter((url) => url !== 'https://quiet.example/' && url !== other)).toEqual(['https://calmnotes.example/q0']);
  });

  test('removing a Feed clears its budget: nothing of it is kept (Q28)', async () => {
    const s = await follow(many('g', 3));
    await s.finish();
    const used = () => s.t.run(async (ctx) => !(await rateLimiter.check(ctx, 'pageRead', { key: s.feedId, count: PAGE_BURST })).ok);
    expect(await used()).toBe(true);
    await s.owner.mutation(api.feeds.remove, { id: s.feedId });
    expect(await used()).toBe(false);
  });

  test('a page over budget is logged by its Article, never its link (Q9)', async () => {
    const s = await follow(many('g', PAGE_BURST));
    await s.finish();
    const logs = captureLogs();
    await fetchAgain(s, many('late', 1));
    const over = logs.lines('page read').filter((line) => line.annotations.outcome === 'over-budget');
    expect(over).toHaveLength(1);
    expect(over[0].annotations.articleId).toBe(await s.idOf('late0'));
    expect(logs.all()).not.toMatch(/calmnotes\.example/);
    logs.restore();
  });
});

describe('a bug while reading a page costs only that Article (FEE-110)', () => {
  test.each([
    ['reading it dies', 'reading'],
    ["what it gives can't be stored", 'storing'],
  ] as const)('%s: that Article falls back (Q6), the next is still read, and the log names only its id', async (_case, broken) => {
    const logs = captureLogs();
    reading.broken = broken;
    pages['https://calmnotes.example/broken'] = article;
    pages['https://calmnotes.example/fine'] = article;
    const s = await follow([
      { guid: 'broken', link: 'https://calmnotes.example/broken' },
      { guid: 'fine', link: 'https://calmnotes.example/fine' },
    ]);
    await s.finish();
    expect(await s.open('broken')).toMatchObject({ page: 'unavailable', subtitle: SUBTITLE });
    expect(textOf(await s.open('fine'))).toContain('Slow reading is a practice, not a speed.');
    expect(logs.all()).not.toContain('calmnotes.example');
    // The bug is logged as an error, by the Article's id (FEE-113).
    expect(logs.lines('defect while reading a page')).toEqual([
      expect.objectContaining({ level: 'ERROR', annotations: expect.objectContaining({ articleId: await s.idOf('broken') }) }),
    ]);
    logs.restore();
  });
});

describe('what the server logs about reading pages (FEE-113, Q9)', () => {
  test("each page read logs the Article's id and its outcome, and never its link", async () => {
    const logs = captureLogs();
    pages['https://calmnotes.example/read'] = article;
    pages['https://calmnotes.example/gone'] = 500;
    const s = await follow([
      { guid: 'read', link: 'https://calmnotes.example/read' },
      { guid: 'gone', link: 'https://calmnotes.example/gone' },
    ]);
    await s.finish();
    const outcomes = Object.fromEntries(logs.lines('page read').map((line) => [line.annotations.articleId, line.annotations.outcome]));
    expect(outcomes).toEqual({ [await s.idOf('read')]: 'extracted', [await s.idOf('gone')]: 'unreachable' });
    expect(logs.all()).not.toContain('calmnotes.example');
    logs.restore();
  });
});

describe("reading pages never touches what All reads, unless it brings an image (FEE-62)", () => {
  /** The article page without its preview image: reading it adds text, and nothing All shows. */
  const imageless = article.replace(/<meta[^>]+(og:image|twitter:image)[^>]*>/g, '');
  const rows = (t: ReturnType<typeof convexTest>) => t.run((ctx) => ctx.db.query('articles').collect());

  test('the Article rows are exactly as they were after their pages are read', async () => {
    pages['https://calmnotes.example/one'] = imageless;
    pages['https://calmnotes.example/two'] = imageless;
    const s = await follow([
      { guid: 'one', link: 'https://calmnotes.example/one' },
      { guid: 'two', link: 'https://calmnotes.example/two' },
    ]);
    const before = await rows(s.t);

    await s.finish();

    expect(pageFetches()).toHaveLength(2);
    expect(await rows(s.t)).toEqual(before);
    // The text did arrive: the Reading view has it.
    expect(textOf(await s.open('one'))).not.toContain('"page"');
  });

  test("a page that couldn't be read leaves the rows alone too, and the Reading view still knows", async () => {
    pages['https://calmnotes.example/gone'] = 500;
    const s = await follow([{ guid: 'gone', link: 'https://calmnotes.example/gone' }]);
    const before = await rows(s.t);

    await s.finish();

    expect(await rows(s.t)).toEqual(before);
    expect(await s.open('gone')).toMatchObject({ page: 'unavailable' });
  });
});

test('pages that failed before streamed pages could be read are read once more, and a streamed one is read in full (FEE-145 migration)', async () => {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const link = 'https://calmnotes.example/streamed';
  pages[link] = streamed;
  const articleId = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'a@example.com' });
    const feedId = await ctx.db.insert('feeds', { userId, url: FEED, title: 'Calm Notes' });
    const add = async (guid: string, state: 'failed') => {
      const id = await ctx.db.insert('articles', { userId, feedId, guid, title: guid, link: `https://calmnotes.example/${guid}`, publishedAt: NOW });
      await ctx.db.insert('articleBodies', { userId, articleId: id, blocks: [], omitted: [] });
      await ctx.db.insert('pageReads', { articleId: id, feedId, userId, state });
      return id;
    };
    return add('streamed', 'failed');
  });

  await t.mutation(internal.migrations.rereadFailedPages, {});
  await runScheduledNow(t);

  expect(network.mock.calls.filter(([url]) => url === link)).toHaveLength(1);
  const reads = await t.run((ctx) => ctx.db.query('pageReads').collect());
  expect(reads.map((read) => read.articleId)).not.toContain(articleId);
  const body = await t.run((ctx) => ctx.db.query('articleBodies').withIndex('by_article', (q) => q.eq('articleId', articleId)).unique());
  expect(JSON.stringify(body!.blocks)).toContain('Mobile development teams on the cutting edge');
});

describe('code left out before it was kept is brought back once, from its page (FEE-149 migration)', () => {
  const CODE_PAGE = `<html><body><article><h1>Post</h1><p>${'Prose that reads like an Article for the scorer. '.repeat(12)}</p><pre><span class="token keyword">const</span> x = 1;</pre><p>${'More prose that reads like an Article for the scorer. '.repeat(12)}</p></article></body></html>`;
  const STORED = [{ type: 'paragraph' as const, spans: [{ text: 'What was kept.' }] }, { type: 'omitted' as const, kind: 'code' as const }];

  /** One Article per guid, its body as given, and what its page answers. */
  async function seed(articles: { guid: string; omitted: ('code' | 'table')[]; page: string | number }[]) {
    const t = convexTest(schema, modules);
    rateLimiterTest.register(t);
    const ids = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'a@example.com' });
      const feedId = await ctx.db.insert('feeds', { userId, url: FEED, title: 'Calm Notes' });
      const out: Record<string, Id<'articles'>> = {};
      for (const { guid, omitted, page } of articles) {
        const link = `https://calmnotes.example/${guid}`;
        pages[link] = page;
        out[guid] = await ctx.db.insert('articles', { userId, feedId, guid, title: guid, link, publishedAt: NOW });
        await ctx.db.insert('articleBodies', { userId, articleId: out[guid], blocks: omitted.includes('code') ? STORED : STORED.slice(0, 1), omitted });
      }
      return out;
    });
    const bodyOf = (guid: string) =>
      t.run((ctx) => ctx.db.query('articleBodies').withIndex('by_article', (q) => q.eq('articleId', ids[guid]!)).unique());
    return { t, bodyOf };
  }

  test('a body that left code out gets its code back from the page', async () => {
    const { t, bodyOf } = await seed([{ guid: 'coded', omitted: ['code'], page: CODE_PAGE }]);
    await t.mutation(internal.migrations.rereadCode, {});
    await runScheduledNow(t);
    const body = await bodyOf('coded');
    expect(body!.blocks).toContainEqual({ type: 'code', lines: [[{ text: 'const', role: 'keyword' }, { text: ' x = 1;' }]] });
    expect(body!.omitted).not.toContain('code');
  });

  test("a page that can't be read, or has no code, changes nothing, and never makes the Article fall back", async () => {
    const { t, bodyOf } = await seed([
      { guid: 'gone', omitted: ['code'], page: 500 },
      { guid: 'nocode', omitted: ['code'], page: article },
    ]);
    await t.mutation(internal.migrations.rereadCode, {});
    await runScheduledNow(t);
    for (const guid of ['gone', 'nocode']) expect((await bodyOf(guid))!.blocks).toEqual(STORED);
    expect(await t.run((ctx) => ctx.db.query('pageReads').collect())).toEqual([]);
  });

  test('an Article whose code was never left out is not read again', async () => {
    const { t } = await seed([{ guid: 'whole', omitted: ['table'], page: CODE_PAGE }]);
    await t.mutation(internal.migrations.rereadCode, {});
    await runScheduledNow(t);
    expect(network.mock.calls.map(([url]) => url)).not.toContain('https://calmnotes.example/whole');
  });

  test("a Feed's daily page budget still applies: past it, a page isn't fetched", async () => {
    const { t, bodyOf } = await seed([{ guid: 'late', omitted: ['code'], page: CODE_PAGE }]);
    await t.run(async (ctx) => {
      const feed = (await ctx.db.query('feeds').first())!;
      await rateLimiter.limit(ctx, 'pageRead', { key: feed._id, count: PAGE_BURST });
    });
    await t.mutation(internal.migrations.rereadCode, {});
    await runScheduledNow(t);
    expect(network.mock.calls.map(([url]) => url)).not.toContain('https://calmnotes.example/late');
    expect((await bodyOf('late'))!.blocks).toEqual(STORED);
  });
});

describe('Articles stored with a table left out are converted again (FEED-205 migration)', () => {
  const PROSE = 'Prose that reads like an Article for the scorer. '.repeat(12);
  /** An email laid out with tables, as Kill the Newsletter serves it, its preview line hidden. */
  const EMAIL = `<table role="presentation" width="100%"><tr><td><div style="display:none">Preview line</div><table><tr><td><h2>Rates</h2><p>The newsletter's text.</p></td></tr></table></td></tr></table>`;
  const DATA_TABLE = `<p>Before.</p><table><tr><th>Year</th><th>Rate</th></tr><tr><td>2025</td><td>3%</td></tr></table>`;
  const STORED = [{ type: 'omitted' as const, kind: 'table' as const }];

  type Entry = { guid: string; html?: string; page?: string | number };

  /** An Atom feed of `entries` (content when `html` is given, else a summary only), its Articles stored with a table left out. */
  async function seed(entries: Entry[], { stored = entries.map(({ guid }) => guid), omitted = ['table' as const] }: { stored?: string[]; omitted?: 'table'[] } = {}) {
    const t = convexTest(schema, modules);
    rateLimiterTest.register(t);
    const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    pages[FEED] =
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>Calm Notes</title>` +
      entries
        .map(({ guid, html }) =>
          `<entry><id>${guid}</id><title>${guid}</title><link href="https://calmnotes.example/${guid}"/><updated>${new Date(NOW).toISOString()}</updated>` +
          (html ? `<content type="html">${xml(html)}</content>` : `<summary>${SUBTITLE}</summary>`) +
          `</entry>`,
        )
        .join('') +
      `</feed>`;
    for (const { guid, page } of entries) if (page !== undefined) pages[`https://calmnotes.example/${guid}`] = page;
    const ids = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'a@example.com' });
      const feedId = await ctx.db.insert('feeds', { userId, url: FEED, title: 'Calm Notes' });
      const out: Record<string, Id<'articles'>> = {};
      for (const guid of stored) {
        out[guid] = await ctx.db.insert('articles', { userId, feedId, guid, title: guid, link: `https://calmnotes.example/${guid}`, publishedAt: NOW });
        await ctx.db.insert('articleBodies', { userId, articleId: out[guid], blocks: omitted.length ? STORED : [{ type: 'paragraph', spans: [{ text: 'Whole.' }] }], omitted });
      }
      return out;
    });
    const bodyOf = (guid: string) =>
      t.run((ctx) => ctx.db.query('articleBodies').withIndex('by_article', (q) => q.eq('articleId', ids[guid]!)).unique());
    const migrate = async () => {
      await t.mutation(internal.migrations.reconvertTables, {});
      await runScheduledNow(t);
    };
    return { t, bodyOf, migrate };
  }

  const fetched = () => network.mock.calls.map(([url]) => url);

  test("a newsletter's text comes back from the Feed's own content, its preview line left out", async () => {
    const { bodyOf, migrate } = await seed([{ guid: 'issue', html: EMAIL }]);
    await migrate();
    expect(await bodyOf('issue')).toMatchObject({
      blocks: [
        { type: 'heading', spans: [{ text: 'Rates' }] },
        { type: 'paragraph', spans: [{ text: "The newsletter's text." }] },
      ],
      omitted: [],
    });
    expect(fetched()).not.toContain('https://calmnotes.example/issue');
  });

  test('a summary-only Article gets its text back from its page, within the page budget', async () => {
    const page = `<html><body><article><h1>Post</h1><table role="presentation"><tr><td><p>${PROSE}</p><p>${PROSE}</p></td></tr></table></article></body></html>`;
    const { bodyOf, migrate } = await seed([{ guid: 'summary', page }]);
    await migrate();
    const body = await bodyOf('summary');
    expect(JSON.stringify(body!.blocks)).toContain('Prose that reads like an Article');
    expect(body!.omitted).toEqual([]);
  });

  test("a Feed's daily page budget still applies: past it, a page isn't fetched", async () => {
    const { t, bodyOf, migrate } = await seed([{ guid: 'late', page: `<html><body><article><p>${PROSE}</p></article></body></html>` }]);
    await t.run(async (ctx) => {
      const feed = (await ctx.db.query('feeds').first())!;
      await rateLimiter.limit(ctx, 'pageRead', { key: feed._id, count: PAGE_BURST });
    });
    await migrate();
    expect(fetched()).not.toContain('https://calmnotes.example/late');
    expect((await bodyOf('late'))!.blocks).toEqual(STORED);
  });

  test("a real data table stays left out, and the body isn't rewritten", async () => {
    const { bodyOf, migrate } = await seed([{ guid: 'data', html: DATA_TABLE }]);
    await migrate();
    expect(await bodyOf('data')).toMatchObject({ blocks: STORED, omitted: ['table'] });
  });

  test("an Article the Feed no longer lists, or whose Feed can't be fetched, is left as it was", async () => {
    const gone = await seed([{ guid: 'kept', html: EMAIL }], { stored: ['kept', 'old'] });
    await gone.migrate();
    expect((await gone.bodyOf('old'))!.blocks).toEqual(STORED);
    expect(fetched()).not.toContain('https://calmnotes.example/old');

    const broken = await seed([{ guid: 'issue', html: EMAIL }]);
    pages[FEED] = 500;
    await broken.migrate();
    expect((await broken.bodyOf('issue'))!.blocks).toEqual(STORED);
    // Only the bodies change: the Feed isn't marked as failing, nor its schedule moved.
    expect(await broken.t.run(async (ctx) => [(await ctx.db.query('feeds').first())!.status ?? null, await ctx.db.query('feedSchedules').collect()])).toEqual([null, []]);
  });

  test("a Feed with nothing left out isn't fetched, and running it twice changes nothing more", async () => {
    const whole = await seed([{ guid: 'whole', html: EMAIL }], { omitted: [] });
    await whole.migrate();
    expect(fetched()).toEqual([]);

    const { bodyOf, migrate } = await seed([{ guid: 'issue', html: EMAIL }]);
    await migrate();
    const once = await bodyOf('issue');
    await migrate();
    expect(await bodyOf('issue')).toEqual(once);
  });
});
