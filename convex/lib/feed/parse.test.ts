/// <reference types="vite/client" />
import { Effect, Exit } from 'effect';
import { describe, expect, test } from 'vitest';

import atom from './fixtures/atom.xml?raw';
import bluesky from './fixtures/bluesky.xml?raw';
import hentries from './fixtures/hentries.html?raw';
import hfeed from './fixtures/hfeed.html?raw';
import hfeedMalformed from './fixtures/hfeed-malformed.html?raw';
import jsonFeed10 from './fixtures/jsonfeed-1.0.json?raw';
import jsonFeed11 from './fixtures/jsonfeed-1.1.json?raw';
import mastodon from './fixtures/mastodon.xml?raw';
import verge from './fixtures/verge.xml?raw';
import { readDate } from './dates';
import { MAX_ARTICLES, parseFeed, parseHFeed } from './parse';
import { articlesToStore } from './store';
import { cpuMs } from '../../../test/cpu-time';

const NOW = Date.parse('2026-11-21T12:00:00Z');
const parse = (xml: string) => Effect.runSync(parseFeed(xml));
const failure = (xml: string) => {
  const exit = Effect.runSyncExit(parseFeed(xml));
  return Exit.isFailure(exit) ? exit.cause.toString() : 'succeeded';
};

describe('RSS 2.0: The Verge subscriber feed', () => {
  const feed = parse(verge);

  test('reads the Feed title', () => {
    expect(feed.title).toBe('The Verge - Full RSS for subscribers | The Verge');
  });

  test('reads every Article, newest first, with title, link, guid, date and Subtitle', () => {
    expect(feed.articles).toHaveLength(3);
    const [first] = feed.articles;
    expect(first.title).toBe('The UN fails to agree on rules regulating ‘killer robots’');
    expect(first.link).toBe('https://www.theverge.com/tech/1039554/un-regulations-killer-robots');
    expect(first.guid).toBe('https://www.theverge.com/?p=1039554');
    expect(first.publishedAt).toBe(Date.parse('Sat, 21 Nov 2026 15:03:37 -0500'));
    expect(first.subtitle).toBe('Countries agree to ‘start discussing options’ for rules around autonomous weapons.');
    const dates = feed.articles.map((a) => a.publishedAt!);
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
  });

  test("keeps each Article's full text from content:encoded (T8)", () => {
    expect(feed.articles[0].html).toMatch(/<p[\s>]/);
  });
});

describe('Atom', () => {
  const feed = parse(atom);

  test('reads the Feed and its entries, newest first', () => {
    expect(feed.title).toBe('Example Atom Feed');
    expect(feed.articles.map((a) => a.title)).toEqual(['Newer & better', 'Older entry']);
  });

  test('takes the alternate link, the id as guid, and published or updated as the date', () => {
    const [newer, older] = feed.articles;
    expect(newer.link).toBe('https://atom.example.com/newer');
    expect(newer.guid).toBe('urn:uuid:2');
    expect(newer.publishedAt).toBe(Date.parse('2026-11-20T18:30:02Z'));
    expect(older.publishedAt).toBe(Date.parse('2026-11-18T09:00:00Z'));
  });

  test('reads html and xhtml content, and keeps the Subtitle as plain text', () => {
    const [newer, older] = feed.articles;
    expect(older.html).toBe('<p>Older <em>body</em>.</p>');
    expect(newer.html).toContain('<strong>xhtml</strong>');
    expect(newer.subtitle).toBe('Newer summary.');
  });
});

describe('untrusted feeds', () => {
  test('a feed nested 50,000 deep is read in a blink, never at the parser\'s quadratic cost (FEE-57)', () => {
    const items = '<item><title>One</title><guid>1</guid></item>';
    const xml = `<rss><channel><title>T</title>${items}${'<x>'.repeat(50_000)}deep${'</x>'.repeat(50_000)}</channel></rss>`;
    let feed = parse('<rss><channel><title>T</title></channel></rss>');
    expect(cpuMs(() => (feed = parse(xml)))).toBeLessThan(250);
    expect(feed.articles.map((article) => article.title)).toEqual(['One']);
  });

  test.each([
    ['an HTML page', '<!doctype html><html><head><title>Site</title></head><body><p>Hi</p></body></html>'],
    ['plain text', 'just some words'],
    ['empty', ''],
  ])('%s is not a feed', (_case, body) => {
    expect(failure(body)).toContain('NotAFeed');
  });

  test('DOCTYPE entities are never expanded', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY lol "lollollollollollollollol">]>
      <rss version="2.0"><channel><title>&lol;&lol;</title><item><title>&lol;</title><guid>1</guid></item></channel></rss>`;
    const feed = parse(xml);
    expect(feed.title).not.toContain('lollol');
    expect(JSON.stringify(feed)).not.toContain('lollollol');
  });

  test(`keeps only the newest ${MAX_ARTICLES} of a huge feed`, () => {
    const items = Array.from(
      { length: 10_000 },
      (_, i) => `<item><title>A${i}</title><guid>g${i}</guid><pubDate>${new Date(NOW - i * 60_000).toUTCString()}</pubDate></item>`,
    ).join('');
    const feed = parse(`<rss version="2.0"><channel><title>Big</title>${items}</channel></rss>`);
    expect(feed.articles).toHaveLength(MAX_ARTICLES);
    expect(feed.articles[0].title).toBe('A0');
  });

  test('a non-https Article link is dropped; a missing date leaves it undated; a missing guid falls back to the link', () => {
    const xml = `<rss version="2.0"><channel><title>T</title>
      <item><title>One</title><link>http://insecure.example/1</link><guid>1</guid></item>
      <item><title>Two</title><link>https://ok.example/2</link></item>
    </channel></rss>`;
    const [one, two] = parse(xml).articles;
    expect(one.link).toBeUndefined();
    expect(one.publishedAt).toBeUndefined();
    expect(two.guid).toBe('https://ok.example/2');
  });

  test('an Article with no title, guid or link is skipped', () => {
    const xml = `<rss version="2.0"><channel><title>T</title><item><description>x</description></item></channel></rss>`;
    expect(parse(xml).articles).toEqual([]);
  });

  test('titles and Subtitles are capped', () => {
    const long = 'x'.repeat(5000);
    const xml = `<rss version="2.0"><channel><title>${long}</title><item><title>${long}</title><guid>1</guid><description>${long}</description></item></channel></rss>`;
    const feed = parse(xml);
    expect(feed.title.length).toBeLessThanOrEqual(200);
    expect(feed.articles[0].title!.length).toBeLessThanOrEqual(300);
    expect(feed.articles[0].subtitle!.length).toBeLessThanOrEqual(500);
  });
});

describe('lead images and the site (FEE-27)', () => {
  const item = (inner: string) =>
    `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>T</title><link>https://site.example.com/</link><item><title>A</title><guid>1</guid>${inner}</item></channel></rss>`;

  test.each([
    ['media:content', '<media:content url="https://cdn.example.com/a.jpg" medium="image"/>'],
    ['media:content by type', '<media:content url="https://cdn.example.com/a.jpg" type="image/jpeg"/>'],
    ['media:thumbnail', '<media:thumbnail url="https://cdn.example.com/a.jpg"/>'],
    ['an image enclosure', '<enclosure url="https://cdn.example.com/a.jpg" type="image/jpeg" length="1"/>'],
  ])('an RSS Article takes its lead image from %s', (_case, inner) => {
    expect(parse(item(inner)).articles[0].imageUrl).toBe('https://cdn.example.com/a.jpg');
  });

  test.each([
    ['an http image', '<media:thumbnail url="http://cdn.example.com/a.jpg"/>'],
    ['a javascript: URL', '<media:thumbnail url="javascript:alert(1)"/>'],
    ['a data: URL', '<media:thumbnail url="data:image/png;base64,AAAA"/>'],
    ['a video enclosure', '<enclosure url="https://cdn.example.com/a.mp4" type="video/mp4" length="1"/>'],
    ['an oversized URL', `<media:thumbnail url="https://cdn.example.com/${'a'.repeat(3000)}.jpg"/>`],
  ])('%s is never a lead image', (_case, inner) => {
    expect(parse(item(inner)).articles[0].imageUrl).toBeUndefined();
  });

  test("an Atom entry takes its lead image from an image enclosure", () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><link href="https://atom.example.com/"/>
      <entry><title>A</title><id>1</id><link rel="enclosure" type="image/png" href="https://cdn.example.com/b.png"/></entry></feed>`;
    expect(parse(xml).articles[0].imageUrl).toBe('https://cdn.example.com/b.png');
  });

  test("the Feed's site comes from its own link: https only, origin only", () => {
    expect(parse(item('')).siteUrl).toBe('https://site.example.com');
    expect(parse(verge).siteUrl).toBe('https://www.theverge.com');
    expect(parse(atom).siteUrl).toBe('https://atom.example.com');
    expect(parse(item('').replace('https://site.example.com/', 'http://site.example.com/')).siteUrl).toBeUndefined();
    expect(parse(item('').replace('https://site.example.com/', 'https://site.example.com/path?key=1')).siteUrl).toBe(
      'https://site.example.com',
    );
  });
});

describe("an Article's authors (FEE-41)", () => {
  const rssItem = (inner: string) =>
    `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T</title><item><title>A</title><guid>1</guid>${inner}</item></channel></rss>`;
  const atomEntry = (inner: string) =>
    `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><id>1</id><title>A</title>${inner}</entry></feed>`;
  const authorsOf = (xml: string) => parse(xml).articles[0].authors;

  test("The Verge's Articles carry their authors from dc:creator", () => {
    expect(parse(verge).articles.map((a) => a.authors)).toEqual([['Terrence O’Brien'], ['Terrence O’Brien'], ['Sheena Vasani']]);
  });

  test.each([
    ['RSS dc:creator, several', rssItem('<dc:creator>Emma Roth</dc:creator><dc:creator>Jay Peters</dc:creator>'), ['Emma Roth', 'Jay Peters']],
    ['an RSS author given as email (name)', rssItem('<author>emma@example.com (Emma Roth)</author>'), ['Emma Roth']],
    ['an Atom author', atomEntry('<author><name>John Gruber</name></author>'), ['John Gruber']],
    ['several Atom authors', atomEntry('<author><name>A. One</name></author><author><name>B. Two</name></author>'), ['A. One', 'B. Two']],
    ['the same name twice', rssItem('<dc:creator>Emma Roth</dc:creator><author>e@example.com (Emma Roth)</author>'), ['Emma Roth']],
    ['a name with markup and spacing', rssItem('<dc:creator><![CDATA[  <b>Emma</b>   Roth ]]></dc:creator>'), ['Emma Roth']],
    ['a name with a role in brackets, kept as written', rssItem('<dc:creator>Jane Doe (Editor)</dc:creator>'), ['Jane Doe (Editor)']],
    ['a name followed by its email in brackets', rssItem('<dc:creator>Emma Roth (emma@example.com)</dc:creator>'), ['Emma Roth']],
    ['a name, then its email after a comma', rssItem('<dc:creator>Emma Roth, emma@example.com</dc:creator>'), ['Emma Roth']],
    ['a name with its email in angle brackets', rssItem('<dc:creator>Emma Roth &lt;emma@example.com&gt;</dc:creator>'), ['Emma Roth']],
  ])('reads %s', (_case, xml, authors) => {
    expect(authorsOf(xml)).toEqual(authors);
  });

  test.each([
    ['a bare email', rssItem('<author>emma@example.com</author>')],
    ['an email inside a name', rssItem('<dc:creator>Emma Roth (emma@example.com)</dc:creator>')],
    ['an Atom author with only an email', atomEntry('<author><email>emma@example.com</email></author>')],
  ])('never keeps an email address: %s', (_case, xml) => {
    expect(JSON.stringify(parse(xml).articles[0])).not.toContain('@');
  });

  test('an Article with no author has none', () => {
    expect(authorsOf(rssItem(''))).toBeUndefined();
  });

  test('authors are capped in number and length', () => {
    const many = Array.from({ length: 30 }, (_, i) => `<dc:creator>Writer ${i}</dc:creator>`).join('');
    expect(authorsOf(rssItem(many))).toHaveLength(10);
    expect(authorsOf(rssItem(`<dc:creator>${'N'.repeat(500)}</dc:creator>`))![0]).toHaveLength(100);
  });
});

// FEED-173: dates real feeds send that Date.parse rejects or reads in local time, each read to the instant it means.
describe('reading the dates feeds really send', () => {
  const at = (iso: string) => Date.parse(iso);
  test.each([
    ['RFC 822, GMT', 'Tue, 02 Dec 2025 10:00:00 GMT', at('2025-12-02T10:00:00Z')],
    ['RFC 822, numeric zone', 'Sat, 21 Nov 2026 15:03:37 -0500', at('2026-11-21T20:03:37Z')],
    ['RFC 822, US zone name', 'Tue, 02 Dec 2025 10:00:00 EST', at('2025-12-02T15:00:00Z')],
    ['Central European summer time', 'Mon, 15 Sep 2025 08:30:00 CEST', at('2025-09-15T06:30:00Z')],
    ['Central European time', 'Tue, 02 Dec 2025 08:30:00 CET', at('2025-12-02T07:30:00Z')],
    ['India Standard Time', 'Tue, 02 Dec 2025 15:30:00 IST', at('2025-12-02T10:00:00Z')],
    ['Australian Eastern daylight time', 'Wed, 03 Dec 2025 09:00:00 AEDT', at('2025-12-02T22:00:00Z')],
    ['no seconds', 'Tue, 02 Dec 2025 10:00 GMT', at('2025-12-02T10:00:00Z')],
    ['no zone: read as UTC', 'Tue, 02 Dec 2025 10:00:00', at('2025-12-02T10:00:00Z')],
    ['no weekday, single-digit day', '2 Dec 2025 10:00:00 +0000', at('2025-12-02T10:00:00Z')],
    ['full month name', 'Tuesday, 02 December 2025 10:00:00 GMT', at('2025-12-02T10:00:00Z')],
    ['two-digit year', 'Tue, 02 Dec 25 10:00:00 GMT', at('2025-12-02T10:00:00Z')],
    ['zone with a colon', 'Tue, 02 Dec 2025 10:00:00 +01:00', at('2025-12-02T09:00:00Z')],
    ['German', 'Di, 02 Dez 2025 10:00:00 +0100', at('2025-12-02T09:00:00Z')],
    ['German, March with an umlaut', 'Mo, 03 Mär 2025 10:00:00 +0100', at('2025-03-03T09:00:00Z')],
    ['French', 'mar., 02 déc. 2025 10:00:00 +0100', at('2025-12-02T09:00:00Z')],
    ['French, July', 'jeu., 17 juil. 2025 10:00:00 +0200', at('2025-07-17T08:00:00Z')],
    ['French, June', 'mer., 18 juin 2025 10:00:00 +0200', at('2025-06-18T08:00:00Z')],
    ['Spanish', 'mar, 02 dic 2025 10:00:00 +0100', at('2025-12-02T09:00:00Z')],
    ['Spanish, January', 'jue, 08 ene 2026 10:00:00 +0100', at('2026-01-08T09:00:00Z')],
    ['Italian', 'mar, 02 dic 2025 10:00:00 +0100', at('2025-12-02T09:00:00Z')],
    ['Italian, May', 'ven, 09 mag 2025 10:00:00 +0200', at('2025-05-09T08:00:00Z')],
    ['Dutch', 'di, 04 mrt 2025 10:00:00 +0100', at('2025-03-04T09:00:00Z')],
    ['Portuguese', 'ter, 07 out 2025 10:00:00 -0300', at('2025-10-07T13:00:00Z')],
    ['ISO 8601, Z', '2025-12-02T10:00:00Z', at('2025-12-02T10:00:00Z')],
    ['ISO 8601, fractional seconds and offset', '2025-12-02T10:00:00.123+02:00', at('2025-12-02T08:00:00.123Z')],
    ['ISO 8601, no zone: read as UTC', '2025-12-02T10:00:00', at('2025-12-02T10:00:00Z')],
    ['ISO 8601, space for T', '2025-12-02 10:00:00', at('2025-12-02T10:00:00Z')],
    ['ISO 8601, no seconds', '2025-12-02T10:00+01:00', at('2025-12-02T09:00:00Z')],
    ['date only', '2025-12-02', at('2025-12-02T00:00:00Z')],
    ['padded with whitespace', '  Tue, 02 Dec 2025 10:00:00 GMT\n', at('2025-12-02T10:00:00Z')],
  ])('%s: %s', (_, value, expected) => {
    expect(readDate(value)).toBe(expected);
  });

  test.each(['', 'yesterday', 'Tue, 32 Dec 2025 10:00:00 GMT', '02 Foo 2025 10:00:00 GMT', '2025-13-02T10:00:00Z', 'Tue, 02 Dec 2025 25:00:00 GMT'])(
    'an unreadable date is no date: %j',
    (value) => {
      expect(readDate(value)).toBeUndefined();
    },
  );

  test('a hostile date, a hundred thousand spaces between words, is read as no date, quickly (Q8)', () => {
    const hostile = `a${' '.repeat(100_000)}x`;
    const started = performance.now();
    expect(readDate(hostile)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(50);
  });

  test('undated Articles keep their feed order, after the dated ones', () => {
    const xml = `<rss version="2.0"><channel><title>T</title>
      <item><title>U1</title><guid>u1</guid><pubDate>someday</pubDate></item>
      <item><title>D1</title><guid>d1</guid><pubDate>Tue, 02 Dec 2025 10:00:00 GMT</pubDate></item>
      <item><title>U2</title><guid>u2</guid></item>
      <item><title>U3</title><guid>u3</guid></item>
    </channel></rss>`;
    expect(parse(xml).articles.map((a) => a.title)).toEqual(['D1', 'U1', 'U2', 'U3']);
  });
});

describe('an item with no title but text is an untitled Article (FEED-179)', () => {
  test("a Mastodon account's posts are kept untitled, their HTML as their text, with no Subtitle", () => {
    const [post, short] = parse(mastodon).articles;
    expect(post).toEqual({
      guid: 'https://social.example/@jane/1002',
      link: 'https://social.example/@jane/1002',
      publishedAt: Date.parse('Sat, 21 Nov 2026 11:00:00 +0000'),
      imageUrl: 'https://files.social.example/media/garden.jpg',
      html: expect.stringContaining('<p>The garden is finally'),
    });
    expect(post).not.toHaveProperty('title');
    expect(short.html).toBe('<p>Reading slowly today.</p>');
  });

  test("a Bluesky account's plain text keeps its paragraphs and line breaks, escaped; a post with no text is skipped", () => {
    const articles = parse(bluesky).articles;
    expect(articles).toHaveLength(1);
    expect(articles[0]).not.toHaveProperty('title');
    expect(articles[0].html).toBe(
      '<p>A thought on reading &amp; &lt;3 lists</p><p>second paragraph<br>with a line break</p><p>[contains quote post or other embedded content]</p>',
    );
    expect(articles[0].subtitle).toBeUndefined();
  });

  test('an untitled Atom entry takes its content, else its summary, as its text', () => {
    const entry = (body: string) =>
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><id>1</id><updated>2026-11-21T12:00:00Z</updated>${body}</entry></feed>`;
    expect(parse(entry('<content type="html">&lt;p&gt;Hello&lt;/p&gt;</content>')).articles[0]).toMatchObject({ html: '<p>Hello</p>' });
    expect(parse(entry('<summary>Just a note</summary>')).articles[0]).toMatchObject({ html: '<p>Just a note</p>' });
    expect(parse(entry('<title> </title>')).articles).toEqual([]);
  });

  test('a titled item keeps its description as its Subtitle, and as HTML to tell a Brief from', () => {
    const xml = `<rss version="2.0"><channel><title>T</title><item><title>Hi</title><guid>1</guid><description>Short.</description></item></channel></rss>`;
    expect(parse(xml).articles[0]).toEqual({ guid: '1', title: 'Hi', subtitle: 'Short.', description: '<p>Short.</p>' });
  });
});

describe("a feed of one page of its site: a profile's (FEED-181)", () => {
  test.each([
    ['a Mastodon profile', mastodon, true],
    ['a Bluesky profile', bluesky, true],
    ["a site's homepage", '<rss version="2.0"><channel><title>T</title><link>https://site.example.com/</link></channel></rss>', false],
    ['no link', '<rss version="2.0"><channel><title>T</title></channel></rss>', false],
    ['an Atom profile', '<feed xmlns="http://www.w3.org/2005/Atom"><title>J</title><link href="https://social.example/@jane"/></feed>', true],
    ["an Atom site's homepage", '<feed xmlns="http://www.w3.org/2005/Atom"><title>J</title><link href="https://social.example"/></feed>', false],
  ])('%s: %s', (_, xml, ofOnePage) => {
    expect(parse(xml).ofOnePage === true).toBe(ofOnePage);
  });
});

describe("a feed's own picture: an account's avatar (FEED-181)", () => {
  test("an RSS channel's image is read", () => {
    expect(parse(mastodon).imageUrl).toBe('https://files.social.example/accounts/avatars/jane.jpg');
  });

  test("an Atom feed's icon is read, resolved against its link", () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Jane</title><link href="https://social.example/@jane"/><icon>/avatars/jane.png</icon></feed>`;
    expect(parse(xml).imageUrl).toBe('https://social.example/avatars/jane.png');
  });

  test.each([
    ['none at all', '<rss version="2.0"><channel><title>T</title></channel></rss>'],
    ['not https', '<rss version="2.0"><channel><title>T</title><image><url>http://x.example.com/a.png</url></image></channel></rss>'],
    ['on an IP address', '<rss version="2.0"><channel><title>T</title><image><url>https://127.0.0.1/a.png</url></image></channel></rss>'],
    ['too long', `<rss version="2.0"><channel><title>T</title><image><url>https://x.example.com/${'a'.repeat(3000)}.png</url></image></channel></rss>`],
  ])('a picture that is %s is none', (_, xml) => {
    expect(parse(xml)).not.toHaveProperty('imageUrl');
  });
});

describe('a feed marked up in the page: h-feed (FEED-164)', () => {
  const read = (html: string, pageUrl: string) => Effect.runSync(parseHFeed(html, pageUrl));
  const fails = (html: string) => Exit.isFailure(Effect.runSyncExit(parseHFeed(html, 'https://site.example.com/')));

  test("reads each h-entry with a link, a title and a date as an Article, newest first, its excerpt its Subtitle", () => {
    const feed = read(hfeed, 'https://jane.example.com/');
    expect(feed.title).toBe("Jane's Notes");
    expect(feed.siteUrl).toBe('https://jane.example.com');
    expect(feed.articles).toEqual([
      { guid: 'https://jane.example.com/posts/two', link: 'https://jane.example.com/posts/two', title: 'Post two', publishedAt: Date.parse('2026-12-03T08:30:00Z') },
      {
        guid: 'https://jane.example.com/posts/one',
        link: 'https://jane.example.com/posts/one',
        title: 'Post one',
        subtitle: "The first post's excerpt.",
        publishedAt: Date.parse('2026-12-01T10:00:00Z'),
      },
    ]);
  });

  test("never takes a nested author's or reply's properties as the entry's, nor a reply as a post", () => {
    const titles = read(hfeed, 'https://jane.example.com/').articles.map((article) => article.title);
    expect(titles).not.toContain('Jane Doe');
    expect(titles).not.toContain('A reply, not a post');
  });

  test('skips entries without a link, a title or a date, and links that are not https', () => {
    const links = read(hfeed, 'https://jane.example.com/').articles.map((article) => article.link);
    expect(links).toEqual(['https://jane.example.com/posts/two', 'https://jane.example.com/posts/one']);
  });

  test("reads a page's h-entries without an h-feed wrapper, named by the page's title", () => {
    const feed = read(hentries, 'https://bob.example.com/');
    expect(feed.title).toBe("Bob's Blog | Notes and links");
    expect(feed.articles.map(({ link, title, subtitle }) => ({ link, title, subtitle }))).toEqual([
      { link: 'https://bob.example.com/2026/12/hello', title: 'Hello again', subtitle: undefined },
      { link: 'https://bob.example.com/2026/11/first', title: 'First post', subtitle: 'Where it started.' },
    ]);
  });

  test('reads what it can of malformed markup, and only entries with a link, a title and a date', () => {
    const feed = read(hfeedMalformed, 'https://broken.example.com/');
    expect(feed.articles.map((article) => article.link)).toContain('https://broken.example.com/a');
    for (const article of feed.articles) {
      expect(article.link).toMatch(/^https:\/\/broken\.example\.com\//);
      expect(article.title).toBeTruthy();
      expect(article.publishedAt).toEqual(expect.any(Number));
    }
  });

  test.each([
    ['a page with no microformats', '<html><head><title>Plain</title></head><body><p>Hello</p></body></html>'],
    ['an h-feed with no entry it can read', '<div class="h-feed"><div class="h-entry"><span class="p-name">Only a name</span></div></div>'],
    ['an empty body', ''],
  ])('%s is not a feed', (_, html) => {
    expect(fails(html)).toBe(true);
  });

  test('caps the Articles it keeps, and the title of each', () => {
    const entry = (i: number) =>
      `<div class="h-entry"><a class="u-url p-name" href="/p/${i}">${'T'.repeat(1000)}</a><time class="dt-published" datetime="2026-11-01T00:00:${String(i % 60).padStart(2, '0')}Z"></time></div>`;
    const feed = read(Array.from({ length: MAX_ARTICLES + 50 }, (_, i) => entry(i)).join(''), 'https://site.example.com/');
    expect(feed.articles).toHaveLength(MAX_ARTICLES);
    expect(feed.articles[0].title!.length).toBeLessThanOrEqual(300);
  });

  test('a page nested 50,000 deep is read in a blink (FEE-57, Q8)', () => {
    const entry = '<div class="h-entry"><a class="u-url p-name" href="/p">Post</a><time class="dt-published" datetime="2026-12-01"></time></div>';
    const html = `<div class="h-feed">${entry}${'<div>'.repeat(50_000)}deep${'</div>'.repeat(50_000)}</div>`;
    let feed: ReturnType<typeof read> | undefined;
    expect(cpuMs(() => (feed = read(html, 'https://site.example.com/')))).toBeLessThan(250);
    expect(feed!.articles).toHaveLength(1);
  });
});

describe('JSON Feed (FEED-175)', () => {
  test('1.1: the Feed, its site and picture, and its items newest first', () => {
    const feed = parse(jsonFeed11);
    expect(feed).toMatchObject({ title: 'Example JSON Feed', siteUrl: 'https://json.example.com', imageUrl: 'https://json.example.com/icon.png' });
    expect(feed.ofOnePage).toBeUndefined();
    expect(feed.articles.map((a) => a.title)).toEqual(['Newer & better', 'Older post']);
  });

  test('1.1: id is the guid, url the link, summary the Subtitle, date_modified the date when unpublished, authors by name, image the lead image', () => {
    const [newer, older] = parse(jsonFeed11).articles;
    expect(newer).toEqual({
      guid: 'post-2',
      link: 'https://json.example.com/newer',
      title: 'Newer & better',
      subtitle: 'A short summary.',
      publishedAt: Date.parse('2026-11-20T18:30:02Z'),
      imageUrl: 'https://json.example.com/images/lead.jpg',
      html: '<p>Hello <b>there</b>.</p>',
      authors: ['Jane Doe', 'Ann Lee'],
    });
    // content_text is the body when there's no content_html: escaped, its paragraphs kept.
    expect(older.html).toBe('<p>First paragraph.</p><p>Second &lt;one&gt;.</p>');
    expect(older.publishedAt).toBe(Date.parse('2026-11-18T09:00:00Z'));
  });

  test("1.0: a number id, and author's name", () => {
    const feed = parse(jsonFeed10);
    expect(feed.title).toBe('Old JSON Feed');
    expect(feed.articles).toEqual([
      {
        guid: '42',
        link: 'https://old.example.com/42',
        title: 'Number id',
        publishedAt: Date.parse('2026-11-19T10:00:00Z'),
        imageUrl: 'https://old.example.com/42.png',
        html: '<p>Body</p>',
        authors: ['Sam Roe'],
      },
    ]);
  });

  const json = (feed: object) => JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'T', ...feed });

  test.each([
    ['JSON without a JSON Feed version', JSON.stringify({ title: 'T', items: [] })],
    ['a title of the wrong type', json({ title: 7, items: [] })],
    ['items that are not a list', json({ items: 'nope' })],
    ['broken JSON', '{"version": "https://jsonfeed.org/version/1.1", "title": '],
    ['a bare JSON array', '[1, 2, 3]'],
  ])('%s is not a feed', (_case, body) => {
    expect(failure(body)).toMatch(/NotAFeed/);
  });

  test('an item of the wrong shape or with a field of the wrong type is skipped, the rest kept; unsafe addresses are dropped', () => {
    const feed = parse(
      json({
        items: [
          'not an item',
          { id: { nested: true }, title: 'Bad id' },
          { id: '2', title: 'Bad date', date_published: 12 },
          { id: '3', title: 'Bad authors', authors: 'Jane' },
          { id: '1', title: 'Good', url: 'javascript:alert(1)', image: 'http://plain.example.com/a.png' },
        ],
      }),
    );
    expect(feed.articles).toEqual([{ guid: '1', title: 'Good' }]);
  });

  test("content_html's script is cleaned away before it's stored (Q8)", () => {
    const feed = parse(json({ items: [{ id: '1', title: 'Hi', content_html: '<p>Safe</p><script>alert(1)</script><img src="x" onerror="alert(2)">' }] }));
    const stored = JSON.stringify(articlesToStore(feed.articles));
    expect(stored).toContain('Safe');
    expect(stored).not.toMatch(/script|alert|onerror/);
  });

  test(`a huge JSON Feed is read quickly and keeps only the newest ${MAX_ARTICLES}`, () => {
    const items = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), title: 'T'.repeat(1000), date_published: new Date(NOW - i * 60_000).toISOString() }));
    let feed: ReturnType<typeof parse> | undefined;
    expect(cpuMs(() => (feed = parse(json({ items }))))).toBeLessThan(1000);
    expect(feed!.articles).toHaveLength(MAX_ARTICLES);
    expect(feed!.articles[0]).toMatchObject({ guid: '0' });
    expect(feed!.articles[0].title!.length).toBeLessThanOrEqual(300);
  });
});
