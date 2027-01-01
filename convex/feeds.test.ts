/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import bluesky from './lib/feed/fixtures/bluesky.xml?raw';
import mastodon from './lib/feed/fixtures/mastodon.xml?raw';
import verge from './lib/feed/fixtures/verge.xml?raw';
import rateLimiterTest from '@convex-dev/rate-limiter/test';
import twins from './lib/feed/fixtures/page-format-twins.html?raw';
import pageLinks from './lib/feed/fixtures/page-links.html?raw';
import { pngHeader } from './lib/feed/fixtures/png';
import schema from './schema';
import { GUESSES_PER_HOUR, PREVIEW_PASS_TTL, rateLimiter } from './rateLimits';

// As in auth.test.ts: the test identity's subject is the user id.
vi.mock('@convex-dev/auth/server', async (original) => ({
  ...(await original<typeof import('@convex-dev/auth/server')>()),
  getAuthUserId: async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
    (await ctx.auth.getUserIdentity())?.subject ?? null,
}));

const modules = import.meta.glob('./**/*.ts');

/** A subscriber feed URL with a personal key in it, as some feeds have (T9). */
const FEED_URL = 'https://www.theverge.com/rss/partner/subscriber-only-full-feed/rss.xml?key=SECRET-KEY-123';

/** The fake network: every test answers fetches itself; nothing reaches the real one. */
const network = vi.fn<(url: string) => Promise<Response>>();
beforeEach(() => {
  // All shows only the last 30 days, so the clock stays near the fixtures' fixed dates.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 6, 12));
  network.mockReset();
  network.mockImplementation(async () => new Response(verge, { status: 200 }));
  vi.stubGlobal('fetch', (url: string) => network(url));
});
/** Each test's deployments, so the background work its adds scheduled (thumbhashes, FEE-167) ends with it. */
const deployments: ReturnType<typeof convexTest>[] = [];
afterEach(async () => {
  for (const t of deployments.splice(0)) {
    // A run due now may not have started yet, and a run can schedule the next: drain until none is waiting.
    for (let round = 0; round < 50; round++) {
      await new Promise((resolve) => setTimeout(resolve, 1));
      await t.finishInProgressScheduledFunctions();
      const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
      if (!jobs.some((job) => job.name.startsWith('thumbhashes') && (job.state.kind === 'pending' || job.state.kind === 'inProgress'))) break;
    }
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, modules);
  deployments.push(t);
  // Adding spends the User's allowance (T60), kept by the rate-limiter component.
  rateLimiterTest.register(t);
  const [a, b] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'a@example.com' }),
    await ctx.db.insert('users', { email: 'b@example.com' }),
  ]);
  return { t, a: t.withIdentity({ subject: a }), b: t.withIdentity({ subject: b }), aId: a, bId: b };
}

/** Runs an add whose fetch of `url` never answers, skipping the clock past the fetch's 10-second timeout. */
async function pastTimeout<T>(url: string, add: () => Promise<T>): Promise<T> {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now });
  try {
    const done = add();
    await vi.waitFor(() => expect(network).toHaveBeenCalledWith(url));
    await vi.advanceTimersByTimeAsync(11_000);
    return await done;
  } finally {
    // Back to the file's clock: afterEach waits on real timers.
    vi.useFakeTimers({ toFake: ['Date'], now });
  }
}

describe('signed out (Q10)', () => {
  test('adding a Feed, reading All and opening an Article are refused', async () => {
    const { t } = await setup();
    await expect(t.action(api.feeds.add, { url: FEED_URL })).rejects.toThrow(/SIGNED_OUT/);
    await expect(t.query(api.articles.all, {})).rejects.toThrow(/SIGNED_OUT/);
    await expect(t.query(api.articles.get, { id: 'x' })).rejects.toThrow(/SIGNED_OUT/);
    expect(network).not.toHaveBeenCalled();
  });
});

describe('adding a Feed', () => {
  test("fetches it at once, and its Articles appear in All, newest first, with the Feed's name", async () => {
    const { a } = await setup();
    expect(await a.action(api.feeds.add, { url: FEED_URL })).toMatchObject({ ok: true });
    expect(network.mock.calls[0][0]).toBe(FEED_URL.replace('www.theverge.com', 'www.theverge.com'));

    const all = await a.query(api.articles.all, {});
    expect(all.map((row) => row.title)).toEqual([
      'The UN fails to agree on rules regulating ‘killer robots’',
      'The FBI and USDA were reportedly hacked',
      expect.stringMatching(/^Amazon’s first digital photo frame/),
    ]);
    expect(all.every((row) => row.feedTitle === 'The Verge - Full RSS for subscribers | The Verge')).toBe(true);
    const dates = all.map((row) => row.publishedAt);
    expect(dates).toEqual([...dates].sort((x, y) => y - x));
  });

  test('the same Feed twice is refused, without a second fetch or duplicate Articles', async () => {
    const { a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    network.mockClear();
    expect(await a.action(api.feeds.add, { url: FEED_URL })).toEqual({
      ok: false,
      reason: 'already-added',
      title: 'The Verge - Full RSS for subscribers | The Verge',
      feedId: expect.any(String),
    });
    // Known before fetching: re-adding costs nothing.
    expect(network).not.toHaveBeenCalled();
    expect(await a.query(api.articles.all, {})).toHaveLength(3);
  });

  test.each([
    ['not https', 'http://example.com/feed', 'invalid-url', false],
    ['too long', `https://example.com/${'a'.repeat(3000)}`, 'invalid-url', false],
    // Not an address at all (FEE-96): never fetched as https://theverge.
    ['a name, one word', 'theverge', 'invalid-url', false],
    ['a name, two words', 'the verge', 'invalid-url', false],
  ])('a URL that is %s is refused without fetching', async (_case, url, reason, fetched) => {
    const { a } = await setup();
    expect(await a.action(api.feeds.add, { url })).toEqual({ ok: false, reason });
    expect(network.mock.calls.length > 0).toBe(fetched);
  });

  test.each([
    ['unreachable', async () => Promise.reject(new TypeError('down')), 'unreachable'],
    ['an error status', async () => new Response('nope', { status: 500 }), 'unreachable'],
    // A web page with no feed links (T21): the plainer answer.
    ['a page with no feed', async () => new Response('<!doctype html><html><body>Hi</body></html>'), 'no-feed-found'],
    ['too large', async () => new Response('x', { headers: { 'content-length': String(10 * 1024 * 1024) } }), 'too-large'],
  ])('a Feed that is %s is reported, and no Feed is created', async (_case, answer, reason) => {
    const { t, a } = await setup();
    network.mockImplementation(answer);
    expect(await a.action(api.feeds.add, { url: FEED_URL })).toEqual({ ok: false, reason });
    expect(await t.run((ctx) => ctx.db.query('feeds').take(1))).toEqual([]);
  });
});

describe('what a fetch stores', () => {
  test('repeated guids in one fetch are stored once', async () => {
    const { a } = await setup();
    const item = '<item><title>Same</title><guid>g1</guid><pubDate>Sat, 21 Nov 2026 12:00:00 GMT</pubDate></item>';
    network.mockImplementation(async () => new Response(`<rss version="2.0"><channel><title>T</title>${item}${item}</channel></rss>`));
    await a.action(api.feeds.add, { url: FEED_URL });
    expect(await a.query(api.articles.all, {})).toHaveLength(1);
  });

  test('the same Feed written differently is still the same Feed', async () => {
    const { a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const shouted = FEED_URL.replace('www.theverge.com', 'WWW.TheVerge.com');
    expect(await a.action(api.feeds.add, { url: `  ${shouted} ` })).toMatchObject({ ok: false, reason: 'already-added' });
  });
});

describe('the feed URL is a secret (Q9)', () => {
  test('no query returns it', async () => {
    const { a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const all = await a.query(api.articles.all, {});
    const article = await a.query(api.articles.get, { id: all[0].id });
    for (const result of [all, article]) {
      expect(JSON.stringify(result)).not.toContain('SECRET-KEY-123');
      expect(JSON.stringify(result)).not.toContain('subscriber-only-full-feed');
    }
  });
});

describe('each User reads only their own Articles (Q10)', () => {
  test("User B's All is empty, and B can't open A's Article", async () => {
    const { a, b } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const [first] = await a.query(api.articles.all, {});
    expect(await b.query(api.articles.all, {})).toEqual([]);
    expect(await b.query(api.articles.get, { id: first.id })).toBeNull();
  });

  test('two Users can follow the same Feed, each with their own copy', async () => {
    const { a, b } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    expect(await b.action(api.feeds.add, { url: FEED_URL })).toMatchObject({ ok: true });
    expect(await b.query(api.articles.all, {})).toHaveLength(3);
  });

  test("a new Feed is answered with its id, always the caller's own, so the app can open its chip (FEE-45)", async () => {
    const { t, a, b } = await setup();
    const owner = (feedId: Id<'feeds'>) => t.run(async (ctx) => (await ctx.db.get(feedId))?.userId);
    const users = await t.run((ctx) => ctx.db.query('users').take(2));
    const [userA, userB] = users.map((user) => user._id);

    const added = await a.action(api.feeds.add, { url: FEED_URL });
    // Exactly the id: never the Feed's URL (Q9).
    expect(added).toEqual({ ok: true, feedId: expect.any(String) });
    if (!added.ok) throw new Error('not added');
    expect(await owner(added.feedId)).toBe(userA);

    // The other User adding the same URL gets their own Feed's id, never the first User's.
    const theirs = await b.action(api.feeds.add, { url: FEED_URL });
    if (!theirs.ok) throw new Error('not added');
    expect(theirs.feedId).not.toBe(added.feedId);
    expect(await owner(theirs.feedId)).toBe(userB);

    // Adding it again answers with the same Feed, already followed.
    expect(await a.action(api.feeds.add, { url: FEED_URL })).toMatchObject({ reason: 'already-added', feedId: added.feedId });
  });
});

describe('opening an Article', () => {
  test('returns its title, Feed, date, link and cleaned blocks (T17)', async () => {
    const { a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const [first] = await a.query(api.articles.all, {});
    const article = await a.query(api.articles.get, { id: first.id });
    expect(article).toMatchObject({
      title: first.title,
      feedTitle: first.feedTitle,
      publishedAt: first.publishedAt,
      link: 'https://www.theverge.com/tech/1039554/un-regulations-killer-robots',
    });
    expect(article!.blocks.some((block) => block.type === 'paragraph')).toBe(true);
    expect(article!.blocks.some((block) => block.type === 'image')).toBe(true);
  });

  test.each([
    ['a malformed id', 'not-an-id'],
    ['an empty id', ''],
    ['a huge id', 'x'.repeat(10_000)],
  ])('%s opens nothing', async (_case, id) => {
    const { a } = await setup();
    expect(await a.query(api.articles.get, { id })).toBeNull();
  });

  test("another table's id opens nothing", async () => {
    const { t, a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const feedId = await t.run(async (ctx) => (await ctx.db.query('feeds').first())!._id);
    expect(await a.query(api.articles.get, { id: feedId as unknown as Id<'articles'> })).toBeNull();
  });
});

describe('Article rows (FEE-27)', () => {
  test('All carries each row: Subtitle, lead image, the Feed favicon from its site, and Read', async () => {
    const { a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const [first] = await a.query(api.articles.all, {});
    expect(first).toMatchObject({
      subtitle: 'Countries agree to ‘start discussing options’ for rules around autonomous weapons.',
      imageUrl: expect.stringMatching(/^https:\/\/platform\.theverge\.com\//),
      faviconUrl: 'https://www.theverge.com/favicon.ico',
      read: false,
    });
  });

  test("the favicon comes from the Feed's site, never its secret URL (Q9)", async () => {
    const { a } = await setup();
    network.mockImplementation(
      async () =>
        new Response(
          '<rss version="2.0"><channel><title>T</title><link>https://site.example.com/blog</link><item><title>A</title><guid>1</guid><pubDate>' + new Date().toUTCString() + '</pubDate></item></channel></rss>',
        ),
    );
    await a.action(api.feeds.add, { url: 'https://feeds.private.example.net/x.xml?key=SECRET-KEY-123' });
    const [row] = await a.query(api.articles.all, {});
    expect(row.faviconUrl).toBe('https://site.example.com/favicon.ico');
    expect(JSON.stringify(row)).not.toMatch(/SECRET|feeds\.private/);
  });
});

describe('Read (P7)', () => {
  test('opening an Article marks it Read; Read Articles stay in All', async () => {
    const { a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const [first, second] = await a.query(api.articles.all, {});
    await a.mutation(api.articles.markRead, { id: first.id });
    await a.mutation(api.articles.markRead, { id: first.id });
    const all = await a.query(api.articles.all, {});
    expect(all).toHaveLength(3);
    expect(all.find((r) => r.id === first.id)!.read).toBe(true);
    expect(all.find((r) => r.id === second.id)!.read).toBe(false);
  });

  test("another User can't mark an Article Read, and a malformed id marks nothing", async () => {
    const { a, b } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    const [first] = await a.query(api.articles.all, {});
    await b.mutation(api.articles.markRead, { id: first.id });
    await a.mutation(api.articles.markRead, { id: 'not-an-id' });
    await a.mutation(api.articles.markRead, { id: 'x'.repeat(10_000) });
    expect((await a.query(api.articles.all, {})).every((r) => !r.read)).toBe(true);
  });

  test('signed out, it is refused', async () => {
    const { t } = await setup();
    await expect(t.mutation(api.articles.markRead, { id: 'x' })).rejects.toThrow(/SIGNED_OUT/);
  });
});

describe('finding a Feed from a website (T21)', () => {
  const html = (head: string) => new Response(`<!doctype html><html><head>${head}</head><body><p>Home</p></body></html>`);
  const rssOf = (title: string) =>
    new Response(`<rss version="2.0"><channel><title>${title}</title><link>https://www.site.example.com/</link><item><title>Post</title><guid>p1</guid><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`);
  const SITE_HEAD =
    '<meta property="og:site_name" content="Site Example"><link rel="apple-touch-icon" href="/touch.png"><link rel="alternate" type="application/rss+xml" title="All posts" href="/rss.xml">';

  /** The fake network as a map of addresses; anything else is a 404. */
  const route = (pages: Record<string, () => Response>) =>
    network.mockImplementation(async (url) => (pages[url] ?? (() => new Response('nope', { status: 404 })))());

  test("typing a site's address finds its one feed and adds it, named and iconed by the site", async () => {
    const { a } = await setup();
    route({
      'https://site.example.com/': () => new Response(null, { status: 301, headers: { location: 'https://www.site.example.com/' } }),
      'https://www.site.example.com/': () => html(SITE_HEAD),
      'https://www.site.example.com/rss.xml': () => rssOf('Site Example – Everything, all the time'),
    });
    expect(await a.action(api.feeds.add, { url: 'site.example.com' })).toMatchObject({ ok: true });
    const [row] = await a.query(api.articles.all, {});
    expect(row).toMatchObject({ title: 'Post', feedTitle: 'Site Example', faviconUrl: 'https://www.site.example.com/touch.png' });
  });

  test("a site whose only feed is a JSON Feed adds it and shows its newest Articles (FEED-175)", async () => {
    const { a } = await setup();
    route({
      'https://site.example.com/': () =>
        html('<meta property="og:site_name" content="Site Example"><link rel="alternate" type="application/feed+json" title="Posts" href="/feed.json">'),
      'https://site.example.com/feed.json': () =>
        new Response(
          JSON.stringify({
            version: 'https://jsonfeed.org/version/1.1',
            title: 'Site JSON',
            home_page_url: 'https://site.example.com/',
            items: [
              { id: 'old', url: 'https://site.example.com/old', title: 'Old post', content_html: '<p>Old</p>', date_published: new Date(Date.now() - 86_400_000).toISOString() },
              { id: 'new', url: 'https://site.example.com/new', title: 'New post', content_html: '<p>New</p>', date_published: new Date().toISOString(), authors: [{ name: 'Jane Doe' }] },
            ],
          }),
          { headers: { 'content-type': 'application/feed+json' } },
        ),
    });
    expect(await a.action(api.feeds.add, { url: 'site.example.com' })).toMatchObject({ ok: true });
    const rows = await a.query(api.articles.all, {});
    expect(rows.map((row) => row.title)).toEqual(['New post', 'Old post']);
    expect(rows[0]).toMatchObject({ feedTitle: 'Site Example', authors: ['Jane Doe'] });
  });

  test('a site with several feeds offers them to choose from, and adds nothing yet', async () => {
    const { t, a } = await setup();
    route({
      'https://site.example.com/': () =>
        html(
          '<link rel="alternate" type="application/rss+xml" title="All posts" href="/rss.xml"><link rel="alternate" type="application/atom+xml" title="Reviews" href="/reviews.atom">',
        ),
      'https://site.example.com/reviews.atom': () => rssOf('Reviews'),
    });
    expect(await a.action(api.feeds.add, { url: 'https://site.example.com/' })).toEqual({
      ok: false,
      reason: 'choose',
      choices: [
        { url: 'https://site.example.com/rss.xml', title: 'All posts' },
        { url: 'https://site.example.com/reviews.atom', title: 'Reviews' },
      ],
    });
    expect(await t.run((ctx) => ctx.db.query('feeds').take(1))).toEqual([]);
    expect(await a.action(api.feeds.add, { url: 'https://site.example.com/reviews.atom' })).toMatchObject({ ok: true });
  });

  test("a site whose one feed you already follow says so, by the Feed's name, without fetching the feed again", async () => {
    const { a } = await setup();
    route({
      'https://site.example.com/': () => html(SITE_HEAD),
      'https://site.example.com/rss.xml': () => rssOf('Site feed'),
    });
    await a.action(api.feeds.add, { url: 'https://site.example.com/rss.xml' });
    network.mockClear();
    expect(await a.action(api.feeds.add, { url: 'site.example.com' })).toEqual({
      ok: false,
      reason: 'already-added',
      title: 'Site feed',
      feedId: expect.any(String),
    });
    expect(network.mock.calls.map(([url]) => url)).toEqual(['https://site.example.com/']);
  });

  test('a page with no feed says so', async () => {
    const { a } = await setup();
    route({ 'https://shop.example.com/': () => html('<title>Shop</title>') });
    expect(await a.action(api.feeds.add, { url: 'shop.example.com' })).toEqual({ ok: false, reason: 'no-feed-found' });
  });

  test("an address that can't be reached says so", async () => {
    const { a } = await setup();
    network.mockImplementation(async () => Promise.reject(new TypeError('down')));
    expect(await a.action(api.feeds.add, { url: 'gone.example.com' })).toEqual({ ok: false, reason: 'unreachable' });
  });

  test('a feed link that leads to another page is followed one level only', async () => {
    const { a } = await setup();
    route({
      'https://site.example.com/': () => html('<link rel="alternate" type="application/rss+xml" href="/more">'),
      'https://site.example.com/more': () => html('<link rel="alternate" type="application/rss+xml" href="/rss.xml">'),
      'https://site.example.com/rss.xml': () => rssOf('Never reached'),
    });
    expect(await a.action(api.feeds.add, { url: 'site.example.com' })).toEqual({ ok: false, reason: 'not-a-feed' });
    expect(network.mock.calls.map(([url]) => url)).not.toContain('https://site.example.com/rss.xml');
  });

  test("typing a feed URL still works, and the Feed is named by its site's homepage", async () => {
    const { a } = await setup();
    route({
      'https://www.site.example.com/rss.xml': () => rssOf('Site Example – Everything, all the time'),
      'https://www.site.example.com/': () => html(SITE_HEAD),
    });
    expect(await a.action(api.feeds.add, { url: 'https://www.site.example.com/rss.xml' })).toMatchObject({ ok: true });
    expect((await a.query(api.articles.all, {}))[0].feedTitle).toBe('Site Example');
  });

  test("one of a site's feeds, titled \"<section> | <site>\", is named by that title (FEED-187)", async () => {
    const { a } = await setup();
    route({
      'https://www.site.example.com/quick.xml': () => rssOf('Quick Posts | Site Example'),
      'https://www.site.example.com/': () => html(SITE_HEAD),
    });
    expect(await a.action(api.feeds.add, { url: 'https://www.site.example.com/quick.xml' })).toMatchObject({ ok: true });
    expect((await a.query(api.articles.all, {}))[0].feedTitle).toBe('Quick Posts | Site Example');
  });

  // FEE-89: a site named only by its page title gets the part before the tagline.
  const LONG_TITLE = 'Pluralistic: Daily links from Cory Doctorow – No trackers, no ads. Black type, white background.';

  test('a site named only by a long page title is added by the part before its tagline', async () => {
    const { a } = await setup();
    route({
      'https://www.site.example.com/': () => html(`<title>${LONG_TITLE}</title><link rel="alternate" type="application/rss+xml" href="/rss.xml">`),
      'https://www.site.example.com/rss.xml': () => rssOf('Pluralistic'),
    });
    expect(await a.action(api.feeds.add, { url: 'https://www.site.example.com/' })).toMatchObject({ ok: true });
    expect((await a.query(api.articles.all, {}))[0].feedTitle).toBe('Pluralistic');
  });

  test("when the homepage can't be read, the Feed keeps its own title", async () => {
    const { a } = await setup();
    route({ 'https://www.site.example.com/rss.xml': () => rssOf('Own Title') });
    expect(await a.action(api.feeds.add, { url: 'https://www.site.example.com/rss.xml' })).toMatchObject({ ok: true });
    expect((await a.query(api.articles.all, {}))[0].feedTitle).toBe('Own Title');
  });

  test.each([['http://site.example.com/'], ['javascript:alert(1)'], ['ftp://site.example.com/']])(
    '%s is still refused without fetching',
    async (url) => {
      const { a } = await setup();
      expect(await a.action(api.feeds.add, { url })).toEqual({ ok: false, reason: 'invalid-url' });
      expect(network).not.toHaveBeenCalled();
    },
  );
});

describe("a site's feed in two formats is one feed, not a choice (FEE-133)", () => {
  const PAGE = 'https://reactnative.dev/blog';
  const ATOM = 'https://reactnative.dev/blog/atom.xml';
  const RSS = 'https://reactnative.dev/blog/rss.xml';
  const atom = () =>
    new Response(
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>React Native Blog</title><link href="https://reactnative.dev/blog"/><entry><id>${PAGE}/2026/10/19/react-native-0.88</id><title>React Native 0.88</title><updated>2026-10-19T00:00:00Z</updated><author><name>Fabrizio Cucci</name></author><content type="html">&lt;p&gt;Today we are excited.&lt;/p&gt;</content></entry></feed>`,
      { headers: { 'content-type': 'application/xml' } },
    );
  const serve = () =>
    network.mockImplementation(async (url) => {
      if (url === PAGE) return new Response(twins, { headers: { 'content-type': 'text/html' } });
      if (url === ATOM) return atom();
      return new Response('nope', { status: 404 });
    });
  const feeds = (t: Awaited<ReturnType<typeof setup>>['t']) => t.run((ctx) => ctx.db.query('feeds').collect());

  test('adding the page adds its Atom feed at once, with no choice, bylines and all', async () => {
    const { t, a } = await setup();
    serve();
    const added = await a.action(api.feeds.add, { url: 'reactnative.dev/blog' });
    expect(added).toMatchObject({ ok: true });
    expect((await feeds(t)).map((feed) => feed.url)).toEqual([ATOM]);
    expect(network.mock.calls.map(([url]) => url)).not.toContain(RSS);
    const [row] = await a.query(api.articles.all, { feedId: (added as { feedId: string }).feedId } as never);
    expect(row).toMatchObject({ title: 'React Native 0.88', authors: ['Fabrizio Cucci'] });
  });

  test('already following its RSS twin, adding the page opens that Feed and adds nothing (T22)', async () => {
    const { t, a } = await setup();
    const user = await t.run(async (ctx) => (await ctx.db.query('users').first())!._id);
    const followed = await t.run((ctx) => ctx.db.insert('feeds', { userId: user, url: RSS, title: 'React Native Blog' }));
    serve();
    expect(await a.action(api.feeds.add, { url: 'reactnative.dev/blog' })).toEqual({
      ok: false,
      reason: 'already-added',
      title: 'React Native Blog',
      feedId: followed,
    });
    expect(await feeds(t)).toHaveLength(1);
    expect(network.mock.calls.map(([url]) => url)).not.toContain(ATOM);
  });

  test('New address on the page moves the Feed straight to its Atom feed (FEE-129)', async () => {
    const { t, a } = await setup();
    const user = await t.run(async (ctx) => (await ctx.db.query('users').first())!._id);
    const feedId = await t.run((ctx) => ctx.db.insert('feeds', { userId: user, url: 'https://old.example.com/feed', title: 'React Native' }));
    serve();
    expect(await a.action(api.feeds.newAddress, { id: feedId, url: 'reactnative.dev/blog' })).toEqual({ ok: true, feedId });
    expect((await feeds(t))[0].url).toBe(ATOM);
  });
});

describe("finding the feed a site doesn't advertise (FEE-162)", () => {
  const page = (head = '') => new Response(`<!doctype html><html><head>${head}</head><body><p>Home</p></body></html>`);
  const rss = (title: string) =>
    new Response(`<rss version="2.0"><channel><title>${title}</title><item><title>Post</title><guid>p1</guid><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`);
  /** The fake network as a map of addresses; anything else is a 404. */
  const route = (pages: Record<string, () => Response | Promise<Response>>) =>
    network.mockImplementation(async (url) => (pages[url] ?? (() => new Response('nope', { status: 404 })))());
  const fetched = () => network.mock.calls.map(([url]) => url);
  const failures = (t: Awaited<ReturnType<typeof setup>>['t']) => t.run((ctx) => ctx.db.query('addFailures').collect());

  describe('abuse cases', () => {
    test('a guessed address that redirects to a private host is never followed', async () => {
      const { a } = await setup();
      route({
        'https://site.example.com/': () => page(),
        'https://site.example.com/feed': () => new Response(null, { status: 301, headers: { location: 'https://127.0.0.1/feed' } }),
      });
      expect(await a.action(api.feeds.add, { url: 'site.example.com' })).toEqual({ ok: false, reason: 'no-feed-found' });
      expect(fetched().some((url) => url.includes('127.0.0.1'))).toBe(false);
    });

    test('an add guesses at most ten addresses', async () => {
      const { a } = await setup();
      route({ 'https://site.example.com/blog': () => page() });
      expect(await a.action(api.feeds.add, { url: 'https://site.example.com/blog' })).toEqual({ ok: false, reason: 'no-feed-found' });
      // The page itself, then ten guesses.
      expect(fetched()).toHaveLength(11);
    });

    test('a guess that times out ends the guessing', async () => {
      const { a } = await setup();
      route({ 'https://slow.example.com/': () => page(), 'https://slow.example.com/feed': () => new Promise<Response>(() => {}) });
      expect(await pastTimeout('https://slow.example.com/feed', () => a.action(api.feeds.add, { url: 'slow.example.com' }))).toEqual({ ok: false, reason: 'no-feed-found' });
      expect(fetched()).toEqual(['https://slow.example.com/', 'https://slow.example.com/feed']);
    });

    // Guessing's 20 second deadline, and the guess it cancels, are tested by the clock in lib/feed/add.test.ts (FEE-168).

    test('a failure is recorded by host alone: no path, no query, no User', async () => {
      const { t, a } = await setup();
      route({ 'https://shop.example.com/private/page?key=SECRET': () => page() });
      await a.action(api.feeds.add, { url: 'https://Shop.Example.com/private/page?key=SECRET' });
      const rows = await failures(t);
      expect(rows.map(({ _id, _creationTime, ...row }) => row)).toEqual([{ host: 'shop.example.com', reason: 'no-feed-found', at: expect.any(Number) }]);
    });

    test('New address records its failure by host alone, as adding does (FEED-217)', async () => {
      const { t, a } = await setup();
      const user = await t.run(async (ctx) => (await ctx.db.query('users').first())!._id);
      const feedId = await t.run((ctx) => ctx.db.insert('feeds', { userId: user, url: 'https://old.example.com/feed', title: 'Old' }));
      route({ 'https://shop.example.com/private/page?key=SECRET': () => page() });
      expect(await a.action(api.feeds.newAddress, { id: feedId, url: 'https://Shop.Example.com/private/page?key=SECRET' })).toEqual({
        ok: false,
        reason: 'no-feed-found',
      });
      const rows = await failures(t);
      expect(rows.map(({ _id, _creationTime, ...row }) => row)).toEqual([{ host: 'shop.example.com', reason: 'no-feed-found', at: expect.any(Number) }]);
    });
  });

  test.each([
    ['arstechnica.com', 'https://arstechnica.com/', 'https://arstechnica.com/feed'],
    ['xda-developers.com', 'https://xda-developers.com/', 'https://xda-developers.com/feed'],
    ['stratechery.com', 'https://stratechery.com/', 'https://stratechery.com/feed'],
  ])('%s, whose homepage advertises no feed, is added from /feed', async (typed, home, feed) => {
    const { t, a } = await setup();
    route({
      [home]: () => page('<meta property="og:site_name" content="The Site">'),
      [feed]: () => new Response(null, { status: 301, headers: { location: `${feed}/` } }),
      [`${feed}/`]: () => rss('Feed title'),
    });
    expect(await a.action(api.feeds.add, { url: typed })).toMatchObject({ ok: true });
    expect((await a.query(api.articles.all, {}))[0].feedTitle).toBe('The Site');
    expect(await failures(t)).toEqual([]);
  });

  test('shift.infinite.red, whose homepage refuses feedPad, is added from /feed', async () => {
    const { a } = await setup();
    route({
      'https://shift.infinite.red/': () => new Response('Forbidden', { status: 403 }),
      'https://shift.infinite.red/feed': () => rss('Red Shift'),
    });
    expect(await a.action(api.feeds.add, { url: 'shift.infinite.red' })).toMatchObject({ ok: true });
  });

  test("a page's own folder is guessed before the site's root", async () => {
    const { a } = await setup();
    route({
      'https://site.example.com/blog': () => page(),
      'https://site.example.com/blog/feed.xml': () => rss('Blog'),
      'https://site.example.com/feed': () => rss('Whole site'),
    });
    expect(await a.action(api.feeds.add, { url: 'https://site.example.com/blog' })).toMatchObject({ ok: true });
    expect(fetched()).not.toContain('https://site.example.com/feed');
  });

  test('a site that advertises its feed is never guessed at', async () => {
    const { a } = await setup();
    route({
      'https://site.example.com/': () => page('<link rel="alternate" type="application/rss+xml" href="/posts.rss">'),
      'https://site.example.com/posts.rss': () => rss('Posts'),
    });
    expect(await a.action(api.feeds.add, { url: 'site.example.com' })).toMatchObject({ ok: true });
    expect(fetched()).toEqual(['https://site.example.com/', 'https://site.example.com/posts.rss']);
  });

  test('a refused page with no feed to guess is reported as unreachable, and recorded as blocked', async () => {
    const { t, a } = await setup();
    route({ 'https://walled.example.com/': () => new Response('Forbidden', { status: 403 }) });
    expect(await a.action(api.feeds.add, { url: 'walled.example.com' })).toEqual({ ok: false, reason: 'unreachable' });
    expect((await failures(t)).map(({ host, reason }) => ({ host, reason }))).toEqual([{ host: 'walled.example.com', reason: 'blocked' }]);
  });

  test('a choice, an invalid address and a Feed already followed are not failures', async () => {
    const { t, a } = await setup();
    route({
      'https://site.example.com/': () =>
        page('<link rel="alternate" type="application/rss+xml" href="/a.rss"><link rel="alternate" type="application/atom+xml" href="/b.atom">'),
      'https://site.example.com/a.rss': () => rss('A'),
    });
    await a.action(api.feeds.add, { url: 'site.example.com' });
    await a.action(api.feeds.add, { url: 'not a url' });
    await a.action(api.feeds.add, { url: 'https://site.example.com/a.rss' });
    await a.action(api.feeds.add, { url: 'https://site.example.com/a.rss' });
    expect(await failures(t)).toEqual([]);
  });

  describe("each User's allowance of adds (T60)", () => {
    test('past the allowance, an add is answered limited, fetches nothing and records nothing', async () => {
      const { t, a } = await setup();
      route({});
      for (let i = 0; i < GUESSES_PER_HOUR; i++) await a.action(api.feeds.add, { url: `site${i}.example.com` });
      const before = await failures(t);
      network.mockClear();
      expect(await a.action(api.feeds.add, { url: 'one-more.example.com' })).toEqual({ ok: false, reason: 'limited' });
      expect(network).not.toHaveBeenCalled();
      expect(await failures(t)).toEqual(before);
    });

    test("an address that isn't one, and a Feed already followed, never spend it", async () => {
      const { a } = await setup();
      route({ 'https://site.example.com/feed.xml': () => rss('Site') });
      await a.action(api.feeds.add, { url: 'https://site.example.com/feed.xml' });
      for (let i = 0; i < GUESSES_PER_HOUR * 2; i++) {
        await a.action(api.feeds.add, { url: 'not a url' });
        await a.action(api.feeds.add, { url: 'https://site.example.com/feed.xml' });
      }
      route({ 'https://other.example.com/feed.xml': () => rss('Other') });
      expect(await a.action(api.feeds.add, { url: 'https://other.example.com/feed.xml' })).toMatchObject({ ok: true });
    });

    test("one User's adds don't spend another's", async () => {
      const { a, b } = await setup();
      route({});
      for (let i = 0; i < GUESSES_PER_HOUR; i++) await a.action(api.feeds.add, { url: `site${i}.example.com` });
      route({ 'https://site.example.com/feed.xml': () => rss('Site') });
      expect(await b.action(api.feeds.add, { url: 'https://site.example.com/feed.xml' })).toMatchObject({ ok: true });
    });
  });

  test('the daily cleanup forgets failures older than 90 days', async () => {
    const { t } = await setup();
    const day = 24 * 60 * 60 * 1000;
    await t.run(async (ctx) => {
      await ctx.db.insert('addFailures', { host: 'old.example.com', reason: 'no-feed-found', at: Date.now() - 91 * day });
      await ctx.db.insert('addFailures', { host: 'new.example.com', reason: 'blocked', at: Date.now() - 89 * day });
    });
    await t.mutation(internal.feeds.forgetAddFailures, {});
    expect((await failures(t)).map((row) => row.host)).toEqual(['new.example.com']);
  });
});

describe("a new Feed's images keep their own shape (FEE-166)", () => {
  test("its images without a size get one from their header, and the Reading view gets the lead's", async () => {
    const { a } = await setup();
    const feed =
      '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Shapes</title><link>https://shapes.example.com/</link>' +
      '<item><title>Tall</title><guid>t1</guid><pubDate>' + new Date().toUTCString() + '</pubDate><link>https://shapes.example.com/t1</link>' +
      '<content:encoded><![CDATA[<p>A tall picture.</p><img src="https://shapes.example.com/tall.png"><img src="https://shapes.example.com/huge.png">]]></content:encoded></item></channel></rss>';
    network.mockImplementation(async (url) => {
      if (url === 'https://shapes.example.com/tall.png') return new Response(pngHeader(600, 1800));
      // A header claiming 100 megapixels is no size at all.
      if (url === 'https://shapes.example.com/huge.png') return new Response(pngHeader(20_000, 5_000));
      if (url === 'https://shapes.example.com/feed') return new Response(feed);
      return new Response('nope', { status: 404 });
    });
    const added = await a.action(api.feeds.add, { url: 'https://shapes.example.com/feed' });
    if (!added.ok) throw new Error('expected the Feed to be added');
    const [row] = await a.query(api.articles.all, {});
    const article = await a.query(api.articles.get, { id: row.id });
    // The text's first image is the lead: read once, sized for both.
    expect(article?.imageSize).toEqual({ width: 600, height: 1800 });
    expect(article?.blocks.filter((block) => block.type === 'image')).toEqual([
      { type: 'image', src: 'https://shapes.example.com/tall.png', width: 600, height: 1800 },
      { type: 'image', src: 'https://shapes.example.com/huge.png' },
    ]);
    expect(network.mock.calls.filter(([url]) => url === 'https://shapes.example.com/tall.png')).toHaveLength(1);
  });
});

describe('a Mastodon or Bluesky profile is followed like any site (FEED-179)', () => {
  /** A profile page advertising its account's RSS, as both networks' pages do. */
  const profile = (rss: string) => `<html><head><title>Jane</title><link rel="alternate" type="application/rss+xml" href="${rss}"></head><body></body></html>`;

  test.each([
    ['Mastodon', 'https://social.example/@jane', 'https://social.example/@jane.rss', mastodon, 2],
    ['Bluesky', 'https://bsky.app/profile/jane.example.com', 'https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/rss', bluesky, 1],
  ])('pasting a %s profile adds its Feed, with its posts on its page as untitled Articles', async (_, page, rss, xml, posts) => {
    const { t, a } = await setup();
    network.mockImplementation(async (url) =>
      url === page
        ? new Response(profile(rss), { status: 200, headers: { 'content-type': 'text/html' } })
        : url === rss
          ? new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
          : new Response('', { status: 404 }),
    );
    expect(await a.action(api.feeds.add, { url: page })).toMatchObject({ ok: true });
    const feedId = await t.run(async (ctx) => (await ctx.db.query('feeds').first())!._id);
    const rows = await a.query(api.articles.all, { feedId });
    expect(rows).toHaveLength(posts);
    for (const row of rows) {
      expect(row).not.toHaveProperty('title');
      expect(row).not.toHaveProperty('subtitle');
      expect(row.text).toBeTruthy();
    }
    // Their text is whole: no page of theirs is waiting to be read (T8).
    expect(await t.run((ctx) => ctx.db.query('pageReads').collect())).toEqual([]);
    const opened = await a.query(api.articles.get, { id: rows[0].id });
    expect(opened).not.toHaveProperty('title');
    expect(opened!.blocks.length).toBeGreaterThan(0);
  });

  test("a Mastodon post's row text and body, and its lead image from its media", async () => {
    const { t, a } = await setup();
    network.mockImplementation(async (url) =>
      url.endsWith('.rss') || url === 'https://social.example/@jane'
        ? new Response(url.endsWith('.rss') ? mastodon : profile('https://social.example/@jane.rss'), { status: 200 })
        : new Response('', { status: 404 }),
    );
    await a.action(api.feeds.add, { url: 'https://social.example/@jane' });
    const feedId = await t.run(async (ctx) => (await ctx.db.query('feeds').first())!._id);
    const [post] = await a.query(api.articles.all, { feedId });
    expect(post).toMatchObject({ text: 'The garden is finally #autumn coloured. More at https://garden.example/notes', imageUrl: 'https://files.social.example/media/garden.jpg' });
  });
});

describe('an account is named after its person, and a fediverse handle adds it (FEED-181)', () => {
  /** A profile page, as the instance serves it: its own name as the site's, its icon, and its account's RSS. */
  const profile = (site: string, rss: string) =>
    `<html><head><meta property="og:site_name" content="${site}"><link rel="icon" href="/favicon.png"><link rel="alternate" type="application/rss+xml" href="${rss}"></head><body></body></html>`;
  /** WebFinger's answer for an account, naming its profile page. */
  const jrd = (page: string) =>
    JSON.stringify({
      subject: 'acct:jane@social.example',
      links: [
        { rel: 'self', type: 'application/activity+json', href: 'https://social.example/users/jane' },
        { rel: 'http://webfinger.net/rel/profile-page', type: 'text/html', href: page },
      ],
    });
  const WEBFINGER = 'https://social.example/.well-known/webfinger?resource=acct%3Ajane%40social.example';
  /** The fake network as a map of addresses; anything else is a 404. */
  const route = (pages: Record<string, () => Response | Promise<Response>>) =>
    network.mockImplementation(async (url) => (pages[url] ?? (() => new Response('nope', { status: 404 })))());
  /** Jane's account on social.example: WebFinger, her profile page and her feed. */
  const JANE = {
    [WEBFINGER]: () => new Response(jrd('https://social.example/@jane'), { headers: { 'content-type': 'application/jrd+json' } }),
    'https://social.example/@jane': () => new Response(profile('Social.example', 'https://social.example/@jane.rss')),
    'https://social.example/@jane.rss': () => new Response(mastodon),
  };
  const fetched = () => network.mock.calls.map(([url]) => url);
  const failures = (t: Awaited<ReturnType<typeof setup>>['t']) =>
    t.run(async (ctx) => (await ctx.db.query('addFailures').collect()).map(({ host, reason }) => ({ host, reason })));
  const feeds = (t: Awaited<ReturnType<typeof setup>>['t']) => t.run((ctx) => ctx.db.query('feeds').collect());

  describe('pasting a profile address', () => {
    test('a Mastodon profile is named after the person, pictured by their avatar, not the instance', async () => {
      const { a } = await setup();
      route(JANE);
      expect(await a.action(api.feeds.add, { url: 'https://social.example/@jane' })).toMatchObject({ ok: true });
      expect(await a.query(api.feeds.chips, {})).toMatchObject([{ title: 'Jane Example', faviconUrl: 'https://files.social.example/accounts/avatars/jane.jpg' }]);
    });

    test('a Bluesky profile is named after the person, not "Bluesky Social"', async () => {
      const { a } = await setup();
      route({
        'https://bsky.app/profile/jane.example.com': () => new Response(profile('Bluesky Social', 'https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/rss')),
        'https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/rss': () => new Response(bluesky),
      });
      expect(await a.action(api.feeds.add, { url: 'https://bsky.app/profile/jane.example.com' })).toMatchObject({ ok: true });
      expect((await a.query(api.feeds.chips, {})).map((chip) => chip.title)).toEqual(['Jane Example']);
    });

    test('two accounts on one instance get two names', async () => {
      const { a } = await setup();
      route({
        ...JANE,
        'https://social.example/@sam': () => new Response(profile('Social.example', 'https://social.example/@sam.rss')),
        'https://social.example/@sam.rss': () => new Response(mastodon.replaceAll('Jane Example', 'Sam Sample').replaceAll('/@jane', '/@sam')),
      });
      await a.action(api.feeds.add, { url: 'https://social.example/@jane' });
      await a.action(api.feeds.add, { url: 'https://social.example/@sam' });
      expect((await a.query(api.feeds.chips, {})).map((chip) => chip.title).sort()).toEqual(['Jane Example', 'Sam Sample']);
    });
  });

  describe('typing a handle', () => {
    test.each([['@jane@social.example'], ['jane@social.example'], ['  @Jane@Social.Example  ']])(
      '%j adds the same Feed as pasting the profile address, with its untitled Articles',
      async (handle) => {
        const { t, a } = await setup();
        route(JANE);
        expect(await a.action(api.feeds.add, { url: handle })).toMatchObject({ ok: true });
        // One spelling per account: the handle is asked for lower-cased.
        expect(fetched()[0]).toBe(WEBFINGER);
        const [feed] = await feeds(t);
        expect(feed).toMatchObject({ url: 'https://social.example/@jane.rss', title: 'Jane Example' });
        const rows = await a.query(api.articles.all, { feedId: feed._id });
        expect(rows).toHaveLength(2);
        expect(rows.every((row) => !('title' in row) && row.text)).toBe(true);
      },
    );

    test.each([
      ['by its profile address', 'https://social.example/@jane'],
      ['by its handle', '@jane@social.example'],
    ])('an account already followed %s is recognised by its handle, and nothing is added', async (_, first) => {
      const { t, a } = await setup();
      route(JANE);
      await a.action(api.feeds.add, { url: first });
      const [feed] = await feeds(t);
      expect(await a.action(api.feeds.add, { url: 'jane@social.example' })).toEqual({ ok: false, reason: 'already-added', title: 'Jane Example', feedId: feed._id });
      expect(await feeds(t)).toHaveLength(1);
    });

    test('no account by that handle: handle-not-found, recorded by the instance host alone', async () => {
      const { t, a } = await setup();
      route({});
      expect(await a.action(api.feeds.add, { url: '@nobody@social.example' })).toEqual({ ok: false, reason: 'handle-not-found' });
      expect(await failures(t)).toEqual([{ host: 'social.example', reason: 'handle-not-found' }]);
      expect(await feeds(t)).toEqual([]);
    });

    test('a refused lookup is unreachable to the app, and recorded as blocked', async () => {
      const { t, a } = await setup();
      route({ [WEBFINGER]: () => new Response('Forbidden', { status: 403 }) });
      expect(await a.action(api.feeds.add, { url: '@jane@social.example' })).toEqual({ ok: false, reason: 'unreachable' });
      expect(await failures(t)).toEqual([{ host: 'social.example', reason: 'blocked' }]);
    });

    test('a lookup that times out is unreachable', async () => {
      const { t, a } = await setup();
      route({ [WEBFINGER]: () => new Promise<Response>(() => {}) });
      expect(await pastTimeout(WEBFINGER, () => a.action(api.feeds.add, { url: '@jane@social.example' }))).toEqual({ ok: false, reason: 'unreachable' });
      expect(await failures(t)).toEqual([{ host: 'social.example', reason: 'unreachable' }]);
    });

    test.each([
      ['not JSON', () => new Response('<html>hi</html>')],
      ['no profile page', () => new Response(JSON.stringify({ subject: 'acct:jane@social.example', links: [] }))],
      ['a profile page the fetch policy refuses', () => new Response(jrd('http://127.0.0.1/@jane'))],
    ])('a lookup answering %s finds no feed, and fetches nothing more', async (_, answer) => {
      const { a } = await setup();
      route({ [WEBFINGER]: answer });
      expect(await a.action(api.feeds.add, { url: '@jane@social.example' })).toEqual({ ok: false, reason: 'no-feed-found' });
      expect(fetched()).toEqual([WEBFINGER]);
    });

    test('each add by handle spends the allowance once (T60)', async () => {
      const { a } = await setup();
      route({});
      for (let i = 0; i < GUESSES_PER_HOUR; i++) {
        expect(await a.action(api.feeds.add, { url: `@nobody${i}@social.example` })).toEqual({ ok: false, reason: 'handle-not-found' });
      }
      network.mockClear();
      expect(await a.action(api.feeds.add, { url: '@jane@social.example' })).toEqual({ ok: false, reason: 'limited' });
      expect(network).not.toHaveBeenCalled();
    });

    test.each([
      ['an address with a user in it', 'https://jane@social.example/'],
      ['a handle with a path', 'jane@social.example/feed'],
      ['a handle with no host', '@jane'],
      ['a handle on a local host', '@jane@localhost'],
      ['a handle on an IP address', 'jane@127.0.0.1'],
    ])("%s isn't a handle, and goes the address's way: refused, with nothing fetched", async (_, typed) => {
      const { a } = await setup();
      expect(await a.action(api.feeds.add, { url: typed })).toEqual({ ok: false, reason: 'invalid-url' });
      expect(network).not.toHaveBeenCalled();
    });

    test('no log line ever holds the handle (Q9)', async () => {
      const lines: string[] = [];
      for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) {
        vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
      }
      const { a } = await setup();
      // A lookup that blips before it answers logs its retries; then an add, an unknown handle and a refusal.
      let blips = 0;
      route({ ...JANE, [WEBFINGER]: () => (blips++ < 2 ? new Response('busy', { status: 502 }) : JANE[WEBFINGER]()) });
      await a.action(api.feeds.add, { url: '@jane@social.example' });
      await a.action(api.feeds.add, { url: '@nobody@social.example' });
      expect(lines.some((line) => line.includes('retrying'))).toBe(true);
      expect(lines.filter((line) => /jane|nobody/i.test(line))).toEqual([]);
      vi.restoreAllMocks();
    });
  });

  describe('typing a Bluesky handle (FEED-182)', () => {
    const DID_FEED = 'https://bsky.app/profile/did:plc:abcdefghijklmnopqrstuvwx/rss';
    /** Jane's Bluesky profile, as bsky.app serves it for a handle: her feed, addressed by her DID. */
    const BSKY_JANE = (handle: string) => ({
      [`https://bsky.app/profile/${handle}`]: () => new Response(profile('Bluesky Social', DID_FEED)),
      [DID_FEED]: () => new Response(bluesky),
    });

    test.each([
      ['a handle with a path', '@jane.bsky.social/feed'],
      ['a handle with a query', '@jane.bsky.social?x=1'],
      ['a handle with a port', '@jane.bsky.social:8080'],
      ['a handle on a local name', '@localhost'],
    ])("%s isn't a Bluesky handle: bsky.app is never asked", async (_, typed) => {
      const { a } = await setup();
      route({});
      await a.action(api.feeds.add, { url: typed });
      expect(fetched().filter((url) => url.startsWith('https://bsky.app/'))).toEqual([]);
    });

    test.each([['@jane.bsky.social'], ['  @Jane.Bsky.Social  '], ['@jane.example.com']])(
      '%j adds the same Feed as pasting the profile address, stored by its DID',
      async (typed) => {
        const handle = typed.trim().slice(1).toLowerCase();
        const { t, a } = await setup();
        route(BSKY_JANE(handle));
        expect(await a.action(api.feeds.add, { url: typed })).toMatchObject({ ok: true });
        // One spelling per account: the profile is asked for lower-cased.
        expect(fetched()[0]).toBe(`https://bsky.app/profile/${handle}`);
        const [feed] = await feeds(t);
        expect(feed).toMatchObject({ url: DID_FEED, title: 'Jane Example' });
      },
    );

    test.each([
      ['by its profile address', 'https://bsky.app/profile/jane.bsky.social'],
      ['by its handle', '@jane.bsky.social'],
    ])('an account already followed %s is recognised by its handle, and nothing is added', async (_, first) => {
      const { t, a } = await setup();
      route(BSKY_JANE('jane.bsky.social'));
      await a.action(api.feeds.add, { url: first });
      const [feed] = await feeds(t);
      expect(await a.action(api.feeds.add, { url: '@jane.bsky.social' })).toEqual({ ok: false, reason: 'already-added', title: 'Jane Example', feedId: feed._id });
      expect(await feeds(t)).toHaveLength(1);
    });

    test('a profile with no feed: handle-not-found, recorded by bsky.app alone, with no guessing', async () => {
      const { t, a } = await setup();
      route({ 'https://bsky.app/profile/nobody.bsky.social': () => new Response('<html><head></head><body></body></html>') });
      expect(await a.action(api.feeds.add, { url: '@nobody.bsky.social' })).toEqual({ ok: false, reason: 'handle-not-found' });
      expect(await failures(t)).toEqual([{ host: 'bsky.app', reason: 'handle-not-found' }]);
      expect(fetched()).toEqual(['https://bsky.app/profile/nobody.bsky.social']);
    });

    test.each([401, 403])('a %i is unreachable to the app, and recorded as blocked', async (status) => {
      const { t, a } = await setup();
      route({ 'https://bsky.app/profile/jane.bsky.social': () => new Response('No', { status }) });
      expect(await a.action(api.feeds.add, { url: '@jane.bsky.social' })).toEqual({ ok: false, reason: 'unreachable' });
      expect(await failures(t)).toEqual([{ host: 'bsky.app', reason: 'blocked' }]);
    });

    test('a profile that times out is unreachable', async () => {
      const { t, a } = await setup();
      route({ 'https://bsky.app/profile/jane.bsky.social': () => new Promise<Response>(() => {}) });
      expect(await pastTimeout('https://bsky.app/profile/jane.bsky.social', () => a.action(api.feeds.add, { url: '@jane.bsky.social' }))).toEqual({ ok: false, reason: 'unreachable' });
      expect(await failures(t)).toEqual([{ host: 'bsky.app', reason: 'unreachable' }]);
    });

    test('each add by handle spends the allowance once (T60)', async () => {
      const { a } = await setup();
      route({});
      for (let i = 0; i < GUESSES_PER_HOUR; i++) await a.action(api.feeds.add, { url: `@nobody${i}.bsky.social` });
      network.mockClear();
      expect(await a.action(api.feeds.add, { url: '@jane.bsky.social' })).toEqual({ ok: false, reason: 'limited' });
      expect(network).not.toHaveBeenCalled();
    });

    test('no log line ever holds the handle (Q9)', async () => {
      const lines: string[] = [];
      for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) {
        vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
      }
      const { a } = await setup();
      let blips = 0;
      const jane = BSKY_JANE('jane.bsky.social');
      route({ ...jane, 'https://bsky.app/profile/jane.bsky.social': () => (blips++ < 2 ? new Response('busy', { status: 502 }) : jane['https://bsky.app/profile/jane.bsky.social']()) });
      await a.action(api.feeds.add, { url: '@jane.bsky.social' });
      await a.action(api.feeds.add, { url: '@nobody.bsky.social' });
      expect(lines.some((line) => line.includes('retrying'))).toBe(true);
      expect(lines.filter((line) => /jane|nobody/i.test(line))).toEqual([]);
      vi.restoreAllMocks();
    });
  });
});

describe('previewing a Feed before adding it (FEED-208)', () => {
  /** The fake network as a map of addresses; anything else is a 404. */
  const route = (pages: Record<string, () => Response | Promise<Response>>) =>
    network.mockImplementation(async (url) => (pages[url] ?? (() => new Response('nope', { status: 404 })))());
  const stored = (t: Awaited<ReturnType<typeof setup>>['t']) =>
    t.run(async (ctx) => ({ feeds: await ctx.db.query('feeds').collect(), articles: await ctx.db.query('articles').collect() }));
  const failures = (t: Awaited<ReturnType<typeof setup>>['t']) =>
    t.run(async (ctx) => (await ctx.db.query('addFailures').collect()).map(({ host, reason }) => ({ host, reason })));
  /** An RSS feed of `count` posts, an hour apart, the newest first in time but not in order. */
  const rssOf = (count: number) => {
    const now = Date.UTC(2026, 11, 6, 12);
    const items = Array.from({ length: count }, (_, i) => ({ i, at: now - i * 3_600_000 }))
      // Shuffled: the preview orders by date, not by the feed's order.
      .sort((x, y) => (x.i % 2) - (y.i % 2))
      .map(({ i, at }) => `<item><title>Post ${i}</title><guid>p${i}</guid><pubDate>${new Date(at).toUTCString()}</pubDate></item>`);
    return `<rss version="2.0"><channel><title>Site Example</title><link>https://site.example.com/</link>${items.join('')}</channel></rss>`;
  };
  const SITE = 'https://site.example.com/';
  const SITE_PAGE = () =>
    new Response(
      '<!doctype html><html><head><meta property="og:site_name" content="Site Example"><link rel="apple-touch-icon" href="/touch.png"><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head><body></body></html>',
    );

  test("a site's address previews its Feed: named and iconed as adding would, its newest five Articles, and nothing stored", async () => {
    const { t, a } = await setup();
    route({ [SITE]: SITE_PAGE, 'https://site.example.com/rss.xml': () => new Response(rssOf(7)) });
    expect(await a.action(api.feeds.preview, { url: 'site.example.com' })).toEqual({
      ok: true,
      preview: {
        feedUrl: 'https://site.example.com/rss.xml',
        title: 'Site Example',
        siteUrl: 'https://site.example.com',
        iconUrl: 'https://site.example.com/touch.png',
        articles: [0, 1, 2, 3, 4].map((i) => ({ title: `Post ${i}`, publishedAt: Date.UTC(2026, 11, 6, 12) - i * 3_600_000 })),
      },
    });
    expect(await stored(t)).toEqual({ feeds: [], articles: [] });
  });

  test('a Handle previews its account, named after the person, its posts by their first words', async () => {
    const { t, a } = await setup();
    const profile =
      '<html><head><meta property="og:site_name" content="Social.example"><link rel="alternate" type="application/rss+xml" href="https://social.example/@jane.rss"></head><body></body></html>';
    route({
      'https://social.example/.well-known/webfinger?resource=acct%3Ajane%40social.example': () =>
        new Response(JSON.stringify({ links: [{ rel: 'http://webfinger.net/rel/profile-page', href: 'https://social.example/@jane' }] })),
      'https://social.example/@jane': () => new Response(profile),
      'https://social.example/@jane.rss': () => new Response(mastodon),
    });
    const answer = await a.action(api.feeds.preview, { url: '@jane@social.example' });
    expect(answer).toMatchObject({
      ok: true,
      preview: { title: 'Jane Example', iconUrl: 'https://files.social.example/accounts/avatars/jane.jpg', feedUrl: 'https://social.example/@jane.rss' },
    });
    const { articles } = (answer as Extract<typeof answer, { ok: true }>).preview;
    expect(articles).toHaveLength(2);
    for (const article of articles) {
      expect(article).not.toHaveProperty('title');
      expect(article.text).toBeTruthy();
    }
    expect(await stored(t)).toEqual({ feeds: [], articles: [] });
  });

  test('a feed with no Articles yet previews with none', async () => {
    const { a } = await setup();
    route({ [FEED_URL]: () => new Response('<rss version="2.0"><channel><title>Money Stuff</title></channel></rss>') });
    expect(await a.action(api.feeds.preview, { url: FEED_URL })).toMatchObject({ ok: true, preview: { title: 'Money Stuff', articles: [] } });
  });

  test("a Feed already followed answers as adding does, before anything is fetched", async () => {
    const { a } = await setup();
    await a.action(api.feeds.add, { url: FEED_URL });
    network.mockClear();
    expect(await a.action(api.feeds.preview, { url: FEED_URL })).toEqual({
      ok: false,
      reason: 'already-added',
      title: 'The Verge - Full RSS for subscribers | The Verge',
      feedId: expect.any(String),
    });
    expect(network).not.toHaveBeenCalled();
  });

  describe("a site with several feeds previews its first that works (FEED-210)", () => {
    const TWO_FEEDS = () =>
      new Response(
        '<html><head><link rel="alternate" type="application/rss+xml" title="All posts" href="/rss.xml"><link rel="alternate" type="application/atom+xml" title="Reviews" href="/reviews.atom"></head></html>',
      );
    const SITE_FEEDS = [
      { url: 'https://site.example.com/rss.xml', title: 'All posts' },
      { url: 'https://site.example.com/reviews.atom', title: 'Reviews' },
    ];
    const ok = (title: string) => () => new Response(`<rss version="2.0"><channel><title>${title}</title><link>https://site.example.com/</link></channel></rss>`);
    const allowanceLeft = (t: Awaited<ReturnType<typeof setup>>['t'], userId: Id<'users'>) =>
      t.run(async (ctx) => {
        let left = 0;
        while (left < GUESSES_PER_HOUR && (await rateLimiter.check(ctx, 'guessingSearch', { key: userId, count: left + 1 })).ok) left++;
        return left;
      });

    test("its first feed's preview, with the site's feeds and which it is, for one add; adding it then is free", async () => {
      const { t, a, aId } = await setup();
      route({ [SITE]: TWO_FEEDS, 'https://site.example.com/rss.xml': ok('All posts'), 'https://site.example.com/reviews.atom': ok('Reviews') });
      const answer = await a.action(api.feeds.preview, { url: SITE });
      expect(answer).toMatchObject({
        ok: true,
        preview: { feedUrl: 'https://site.example.com/rss.xml', title: 'All posts' },
        site: { choices: SITE_FEEDS, chosen: 'https://site.example.com/rss.xml' },
      });
      expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
      expect(await a.action(api.feeds.add, { url: 'https://site.example.com/rss.xml' })).toMatchObject({ ok: true });
      expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
      expect(await stored(t)).toMatchObject({ feeds: [{ url: 'https://site.example.com/rss.xml' }] });
    });

    test('a first feed that fails is passed over for the next', async () => {
      const { t, a } = await setup();
      route({ [SITE]: TWO_FEEDS, 'https://site.example.com/reviews.atom': ok('Reviews') });
      expect(await a.action(api.feeds.preview, { url: SITE })).toMatchObject({
        ok: true,
        preview: { feedUrl: 'https://site.example.com/reviews.atom', title: 'Reviews' },
        site: { choices: SITE_FEEDS, chosen: 'https://site.example.com/reviews.atom' },
      });
      expect(await failures(t)).toEqual([]);
    });

    test('a feed already followed is passed over for the next', async () => {
      const { a } = await setup();
      route({ [SITE]: TWO_FEEDS, 'https://site.example.com/rss.xml': ok('All posts'), 'https://site.example.com/reviews.atom': ok('Reviews') });
      await a.action(api.feeds.add, { url: 'https://site.example.com/rss.xml' });
      expect(await a.action(api.feeds.preview, { url: SITE })).toMatchObject({
        ok: true,
        site: { chosen: 'https://site.example.com/reviews.atom' },
      });
    });

    test("when every feed is followed, it answers the first as already added", async () => {
      const { a } = await setup();
      route({ [SITE]: TWO_FEEDS, 'https://site.example.com/rss.xml': ok('All posts'), 'https://site.example.com/reviews.atom': ok('Reviews') });
      await a.action(api.feeds.add, { url: 'https://site.example.com/rss.xml' });
      await a.action(api.feeds.add, { url: 'https://site.example.com/reviews.atom' });
      expect(await a.action(api.feeds.preview, { url: SITE })).toMatchObject({ ok: false, reason: 'already-added', title: 'All posts' });
    });

    test("when none works, it answers the first's failure, recorded once by its host", async () => {
      const { t, a } = await setup();
      route({ [SITE]: TWO_FEEDS });
      expect(await a.action(api.feeds.preview, { url: SITE })).toEqual({ ok: false, reason: 'unreachable' });
      expect(await failures(t)).toEqual([{ host: 'site.example.com', reason: 'unreachable' }]);
    });

    test('previewing one of the feeds by its address answers it alone', async () => {
      const { a } = await setup();
      route({ 'https://site.example.com/reviews.atom': ok('Reviews') });
      const answer = await a.action(api.feeds.preview, { url: 'https://site.example.com/reviews.atom' });
      expect(answer).toMatchObject({ ok: true, preview: { title: 'Reviews' } });
      expect(answer).not.toHaveProperty('site');
    });
  });

  test('text that is not an address is refused without fetching', async () => {
    const { a } = await setup();
    expect(await a.action(api.feeds.preview, { url: 'the verge' })).toEqual({ ok: false, reason: 'invalid-url' });
    expect(network).not.toHaveBeenCalled();
  });

  test.each([
    ['unreachable', async () => Promise.reject(new TypeError('down')), 'unreachable'],
    ['a page with no feed', async () => new Response('<!doctype html><html><body>Hi</body></html>'), 'no-feed-found'],
  ])('a feed that is %s answers as adding does, and is recorded by its host alone (T59)', async (_, answer, reason) => {
    const { t, a } = await setup();
    network.mockImplementation(answer);
    expect(await a.action(api.feeds.preview, { url: FEED_URL })).toEqual({ ok: false, reason });
    expect(await failures(t)).toEqual([{ host: 'www.theverge.com', reason }]);
    expect(await stored(t)).toEqual({ feeds: [], articles: [] });
  });

  test('signed out, it is refused without fetching (Q10)', async () => {
    const { t } = await setup();
    await expect(t.action(api.feeds.preview, { url: FEED_URL })).rejects.toThrow(/SIGNED_OUT/);
    expect(network).not.toHaveBeenCalled();
  });

  test('no log line holds the address or the Handle (Q9)', async () => {
    const lines: string[] = [];
    for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
    }
    const { a } = await setup();
    let blips = 0;
    network.mockImplementation(async () => (blips++ < 2 ? new Response('busy', { status: 502 }) : new Response(verge)));
    await a.action(api.feeds.preview, { url: FEED_URL });
    await a.action(api.feeds.preview, { url: '@nobody@social.example' });
    expect(lines.some((line) => line.includes('retrying'))).toBe(true);
    expect(lines.filter((line) => /SECRET-KEY|subscriber-only|nobody/i.test(line))).toEqual([]);
    vi.restoreAllMocks();
  });
});

describe('a preview pass: previewing then adding a Feed costs one add (FEED-209)', () => {
  const FEED = 'https://site.example.com/rss.xml';
  const OTHER = 'https://other.example.com/rss.xml';
  const rss = (title: string) => new Response(`<rss version="2.0"><channel><title>${title}</title><item><title>Post</title><guid>p</guid></item></channel></rss>`);
  beforeEach(() => {
    network.mockImplementation(async (url) => (url === FEED ? rss('Site') : url === OTHER ? rss('Other') : new Response('nope', { status: 404 })));
  });
  type T = Awaited<ReturnType<typeof setup>>['t'];
  /** How much of a User's allowance is left (T60). */
  const allowanceLeft = (t: T, userId: Id<'users'>) =>
    t.run(async (ctx) => {
      let left = 0;
      while (left < GUESSES_PER_HOUR && (await rateLimiter.check(ctx, 'guessingSearch', { key: userId, count: left + 1 })).ok) left++;
      return left;
    });
  const passes = (t: T) => t.run((ctx) => ctx.db.query('previewPasses').collect());

  test('preview then add of the same feed spends one allowance in total, and uses the pass up', async () => {
    const { t, a, aId } = await setup();
    await a.action(api.feeds.preview, { url: FEED });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
    expect(await a.action(api.feeds.add, { url: FEED })).toMatchObject({ ok: true });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
    expect(await passes(t)).toEqual([]);
  });

  test("a site's address previews its feed, and adding the feed the preview found is free", async () => {
    const { t, a, aId } = await setup();
    network.mockImplementation(async (url) =>
      url === 'https://site.example.com/'
        ? new Response('<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml"></head></html>')
        : url === FEED
          ? rss('Site')
          : new Response('nope', { status: 404 }),
    );
    const answer = await a.action(api.feeds.preview, { url: 'site.example.com' });
    const { feedUrl } = (answer as Extract<typeof answer, { ok: true }>).preview;
    expect(await a.action(api.feeds.add, { url: feedUrl })).toMatchObject({ ok: true });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
  });

  test('a used pass is gone: adding the same feed again spends as today', async () => {
    const { t, a, aId } = await setup();
    await a.action(api.feeds.preview, { url: FEED });
    await a.action(api.feeds.add, { url: FEED });
    await t.run(async (ctx) => {
      const feed = (await ctx.db.query('feeds').first())!;
      await ctx.db.delete(feed._id);
    });
    await a.action(api.feeds.add, { url: FEED });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 2);
  });

  test('adding another feed than the one previewed spends as today, and leaves the pass', async () => {
    const { t, a, aId } = await setup();
    await a.action(api.feeds.preview, { url: FEED });
    await a.action(api.feeds.add, { url: OTHER });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 2);
    expect(await passes(t)).toHaveLength(1);
  });

  test("another User's pass is no use: their add spends as today", async () => {
    const { t, a, b, bId } = await setup();
    await a.action(api.feeds.preview, { url: FEED });
    await b.action(api.feeds.add, { url: FEED });
    expect(await allowanceLeft(t, bId)).toBe(GUESSES_PER_HOUR - 1);
    expect(await passes(t)).toHaveLength(1);
  });

  test('an expired pass is no use: the add spends as today', async () => {
    const { t, a, aId } = await setup();
    await t.run((ctx) => ctx.db.insert('previewPasses', { userId: aId, url: FEED, expiresAt: Date.now() - 1 }));
    await a.action(api.feeds.add, { url: FEED });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
  });

  test('past the allowance, a live pass still adds its feed', async () => {
    const { t, a, aId } = await setup();
    await a.action(api.feeds.preview, { url: FEED });
    for (let i = 1; i < GUESSES_PER_HOUR; i++) await a.action(api.feeds.preview, { url: OTHER });
    expect(await allowanceLeft(t, aId)).toBe(0);
    expect(await a.action(api.feeds.add, { url: FEED })).toMatchObject({ ok: true });
  });

  test('previewing never uses a pass: a second preview of the same feed spends again, and leaves one pass', async () => {
    const { t, a, aId } = await setup();
    await a.action(api.feeds.preview, { url: FEED });
    await a.action(api.feeds.preview, { url: FEED });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 2);
    expect(await passes(t)).toHaveLength(1);
  });

  test('a preview that finds no feed leaves no pass', async () => {
    const { t, a } = await setup();
    await a.action(api.feeds.preview, { url: 'https://nothing.example.com/rss.xml' });
    expect(await passes(t)).toEqual([]);
  });

  test('a pass holds only its User, the feed and when it expires: no Articles (Q9)', async () => {
    const { t, a, aId } = await setup();
    const before = Date.now();
    await a.action(api.feeds.preview, { url: FEED });
    const [pass] = await passes(t);
    expect(Object.keys(pass).sort()).toEqual(['_creationTime', '_id', 'expiresAt', 'url', 'userId']);
    expect(pass).toMatchObject({ userId: aId, url: FEED });
    expect(pass.expiresAt).toBeGreaterThanOrEqual(before + PREVIEW_PASS_TTL);
    // A mutation's clock may run up to 1 ms ahead: it rounds the last commit time up to the next millisecond.
    expect(pass.expiresAt).toBeLessThanOrEqual(Date.now() + 1 + PREVIEW_PASS_TTL);
  });

  test('an expired pass is forgotten', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { t, a } = await setup();
      await a.action(api.feeds.preview, { url: FEED });
      expect(await passes(t)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(PREVIEW_PASS_TTL + 1);
      await t.finishInProgressScheduledFunctions();
      expect(await passes(t)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('no log line holds the address (Q9)', async () => {
    const lines: string[] = [];
    for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
    }
    const { a } = await setup();
    await a.action(api.feeds.preview, { url: FEED });
    await a.action(api.feeds.add, { url: FEED });
    expect(lines.filter((line) => /site\.example\.com/i.test(line))).toEqual([]);
    vi.restoreAllMocks();
  });

  describe('New address previews before it moves a Feed (FEED-211)', () => {
    /** A's Feed at OTHER, to be given a new address, and the allowance left once it's added. */
    const moving = async () => {
      const s = await setup();
      const added = await s.a.action(api.feeds.add, { url: OTHER });
      const feedId = (added as Extract<typeof added, { ok: true }>).feedId;
      return { ...s, feedId, left: await allowanceLeft(s.t, s.aId) };
    };

    test("another User's Feed previews nothing: not-found, nothing fetched or spent (Q10)", async () => {
      const { t, b, bId, feedId } = await moving();
      network.mockClear();
      expect(await b.action(api.feeds.preview, { url: FEED, id: feedId })).toEqual({ ok: false, reason: 'not-found' });
      expect(network).not.toHaveBeenCalled();
      expect(await allowanceLeft(t, bId)).toBe(GUESSES_PER_HOUR);
      expect(await passes(t)).toEqual([]);
    });

    test('preview then Use this address spends one allowance in total, uses the pass up, and moves the Feed', async () => {
      const { t, a, aId, feedId, left } = await moving();
      const answer = await a.action(api.feeds.preview, { url: 'site.example.com/rss.xml', id: feedId });
      const { feedUrl } = (answer as Extract<typeof answer, { ok: true }>).preview;
      expect(await a.action(api.feeds.newAddress, { id: feedId, url: feedUrl })).toEqual({ ok: true, feedId });
      expect(await allowanceLeft(t, aId)).toBe(left - 1);
      expect(await passes(t)).toEqual([]);
      const feed = await t.run((ctx) => ctx.db.get(feedId as Id<'feeds'>));
      expect(feed).toMatchObject({ url: FEED, title: 'Other' });
    });

    test("the Feed's own address previews it, rather than saying it's already followed", async () => {
      const { a, feedId } = await moving();
      expect(await a.action(api.feeds.preview, { url: OTHER, id: feedId })).toMatchObject({ ok: true, preview: { feedUrl: OTHER } });
    });

    test("another of the User's Feeds' address answers with that Feed (T22)", async () => {
      const { a, feedId } = await moving();
      const other = await a.action(api.feeds.add, { url: FEED });
      expect(await a.action(api.feeds.preview, { url: FEED, id: feedId })).toEqual({
        ok: false,
        reason: 'already-added',
        title: 'Site',
        feedId: (other as Extract<typeof other, { ok: true }>).feedId,
      });
    });
  });
});

describe("following a page by its links (FEED-228)", () => {
  const PAGE = 'https://www.theinfatuation.com/chicago';
  const GUIDES = '/chicago/guides/*';
  const REVIEWS = '/chicago/reviews/*';
  beforeEach(() => {
    network.mockImplementation(async (url) => (url === PAGE ? new Response(pageLinks) : new Response('nope', { status: 404 })));
  });
  type T = Awaited<ReturnType<typeof setup>>['t'];
  const allowanceLeft = (t: T, userId: Id<'users'>) =>
    t.run(async (ctx) => {
      let left = 0;
      while (left < GUESSES_PER_HOUR && (await rateLimiter.check(ctx, 'guessingSearch', { key: userId, count: left + 1 })).ok) left++;
      return left;
    });
  const stored = (t: T) =>
    t.run(async (ctx) => ({
      feeds: await ctx.db.query('feeds').collect(),
      schedules: await ctx.db.query('feedSchedules').collect(),
      articles: await ctx.db.query('articles').collect(),
      failures: await ctx.db.query('addFailures').collect(),
      passes: await ctx.db.query('previewPasses').collect(),
    }));

  test('previewing a page with no feed offers its groups of links, records no failure, and spends one add', async () => {
    const { t, a, aId } = await setup();
    const answer = await a.action(api.feeds.preview, { url: 'www.theinfatuation.com/chicago' });
    expect(answer).toMatchObject({
      ok: false,
      reason: 'choose-links',
      groups: [
        { shape: GUIDES, name: 'Guides', count: 5 },
        { shape: REVIEWS, name: 'Reviews', count: 5, samples: ['Black Briar', 'Taan', 'Gibsons Tavern'] },
        { shape: '/chicago/cuisines/*', name: 'Cuisines', count: 3 },
      ],
    });
    // Groups name folders and show words: never a link's address (Q9).
    expect(JSON.stringify(answer)).not.toContain('https://');
    expect((await stored(t)).failures).toEqual([]);
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
  });

  test('choosing groups previews the Feed, then adding it stores it with its groups: one add in all, every pass used', async () => {
    const { t, a, aId } = await setup();
    await a.action(api.feeds.preview, { url: 'www.theinfatuation.com/chicago' });
    const answer = await a.action(api.feeds.preview, { url: 'www.theinfatuation.com/chicago', links: [GUIDES, REVIEWS] });
    expect(answer).toEqual({
      ok: true,
      preview: {
        feedUrl: PAGE,
        title: 'The Infatuation',
        siteUrl: 'https://www.theinfatuation.com',
        iconUrl: 'https://www.theinfatuation.com/assets/favicon.ico',
        // Undated, in the page's order (T67): a preview of a page shows no dates.
        articles: [
          { title: 'The Hit List, from the menu' },
          { title: 'The Best Steakhouses In Chicago' },
          { title: 'Chicago’s Best New Restaurants Of 2026' },
          { title: 'Black Briar' },
          { title: 'Taan' },
        ],
      },
    });
    const preview = (answer as Extract<typeof answer, { ok: true }>).preview;
    expect(await a.action(api.feeds.add, { url: preview.feedUrl, links: [GUIDES, REVIEWS] })).toMatchObject({ ok: true });
    expect(await allowanceLeft(t, aId)).toBe(GUESSES_PER_HOUR - 1);
    const { feeds, schedules, articles, passes } = await stored(t);
    expect(passes).toEqual([]);
    expect(feeds).toMatchObject([{ url: PAGE, title: 'The Infatuation', linkGroups: [GUIDES, REVIEWS] }]);
    expect(schedules[0].listing).toHaveLength(10);
    expect(schedules[0].listing).toContain('https://www.theinfatuation.com/chicago/reviews/leos-steaks');
    // The page's links are a back catalogue, not news: undated, out of All, and only the first five kept (T67, Q1, Q36).
    expect(articles.map(({ title }) => title).sort()).toEqual(['Black Briar', 'Chicago’s Best New Restaurants Of 2026', 'Taan', 'The Best Steakhouses In Chicago', 'The Hit List, from the menu']);
    expect(articles.every((article) => article.undated === true)).toBe(true);
  });

  test('more groups than a page offers, and ones it never offered, are ignored', async () => {
    const { a } = await setup();
    const hostile = ['x'.repeat(5000), '/', '/chicago/neighborhoods/*', '/chicago/*', GUIDES];
    expect(await a.action(api.feeds.preview, { url: PAGE, links: hostile })).toMatchObject({ ok: false, reason: 'choose-links' });
  });

  test("New address never offers a page's links: it needs a feed", async () => {
    const { a } = await setup();
    network.mockImplementation(async (url) =>
      url === PAGE ? new Response(pageLinks) : url === 'https://site.example.com/rss.xml' ? new Response(verge) : new Response('nope', { status: 404 }),
    );
    const added = await a.action(api.feeds.add, { url: 'https://site.example.com/rss.xml' });
    const feedId = (added as Extract<typeof added, { ok: true }>).feedId;
    expect(await a.action(api.feeds.preview, { url: PAGE, id: feedId })).toEqual({ ok: false, reason: 'no-feed-found' });
    expect(await a.action(api.feeds.newAddress, { id: feedId, url: PAGE })).toEqual({ ok: false, reason: 'no-feed-found' });
  });
});
