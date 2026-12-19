/// <reference types="vite/client" />
import { Effect, Layer } from 'effect';
import { parseHTML } from 'linkedom';
import { describe, expect, test } from 'vitest';

import type { ParsedBlock } from './blocks';
import { Unreachable } from './errors';
import { extractFromPage, fetchAndExtractEffect } from './extract';
import { latin } from './fixtures/latin';
import { pngHeader } from './fixtures/png';
import { FeedHttp } from './http';
import { revealStreamed } from './streamed';
import { cpuMs } from '../../../test/cpu-time';
import article from './fixtures/page-article.html?raw';
import index from './fixtures/page-index.html?raw';
import paywall from './fixtures/page-paywall.html?raw';
import review from './fixtures/page-review.html?raw';
import streamed from './fixtures/page-streamed.html?raw';

const URL = 'https://calmnotes.example/2026/slow-reading';

/** Every span's text, every image's src, and every link, as one searchable string. */
function flatten(blocks: ParsedBlock[]) {
  return JSON.stringify(blocks);
}

describe('extracting an Article from its page (FEE-25, T8)', () => {
  test("an Article page gives its text, in the Feed's own block format", () => {
    const result = extractFromPage(article, URL);
    expect(result._tag).toBe('Extracted');
    if (result._tag !== 'Extracted') return;
    const text = flatten(result.blocks);
    expect(text).toContain('Slow reading is a practice, not a speed.');
    expect(result.blocks).toContainEqual({ type: 'heading', spans: [{ text: 'Why it matters' }] });
    expect(result.blocks).toContainEqual(expect.objectContaining({ type: 'image', src: 'https://calmnotes.example/img/desk.jpg' }));
    expect(text).toContain('https://calmnotes.example/notes');
  });

  test("only the Article: never the page's navigation, sidebar or footer", () => {
    const result = extractFromPage(article, URL);
    if (result._tag !== 'Extracted') throw new Error('expected an Article');
    const text = flatten(result.blocks);
    expect(text).not.toMatch(/Archive|Related|© Calm Notes/);
  });

  test("a page's scripts, frames, handlers, javascript: links and tracking pixels never get through (Q8)", () => {
    const result = extractFromPage(article, URL);
    if (result._tag !== 'Extracted') throw new Error('expected an Article');
    const text = flatten(result.blocks);
    expect(text).not.toMatch(/track\(|tracker\.example|javascript:|alert|evil\.example|onclick|onerror/);
  });

  test("the page's own image becomes the lead image", () => {
    expect(extractFromPage(article, URL)).toMatchObject({ imageUrl: 'https://calmnotes.example/img/slow-reading.jpg' });
  });

  test('a page with no Article on it fails, so the Reading view falls back (Q6)', () => {
    // Its own title comes along, for an Article from a followed page's links (FEED-231).
    expect(extractFromPage(index, 'https://calmnotes.example/')).toEqual({ _tag: 'Failed', title: 'Calm Notes' });
  });

  test('a page behind a paywall fails rather than storing its teaser, and keeps its image for the fallback', () => {
    const outcome = extractFromPage(paywall, 'https://daily.example/long-game');
    expect(outcome).toMatchObject({ _tag: 'Failed', imageUrl: 'https://daily.example/img/long-game.jpg' });
    expect(outcome).not.toHaveProperty('blocks');
  });

  test("markup that isn't a page at all fails quietly, never throws", () => {
    expect(extractFromPage('', URL)).toEqual({ _tag: 'Failed' });
    expect(extractFromPage('<<<<>>>>\u0000', URL)).toEqual({ _tag: 'Failed' });
  });

  test('a lead image must be https, like every other image (T18)', () => {
    const page = article.replace('https://calmnotes.example/img/slow-reading.jpg', 'http://calmnotes.example/x.jpg');
    expect(extractFromPage(page, URL)).not.toHaveProperty('imageUrl');
  });
});

describe('the paywall check reads JSON-LD through Effect Schema (FEE-112, Q6)', () => {
  /** The Article page, declaring `json` (its text, as the page carries it) the way publishers do for search engines. */
  const declaring = (...json: string[]) =>
    article.replace('</head>', `${json.map((text) => `<script type="application/ld+json">${text}</script>`).join('')}</head>`);
  /** `inner` wrapped in `levels` objects, each one level deeper. */
  const nested = (levels: number, inner: string) => '{"hasPart":'.repeat(levels) + inner + '}'.repeat(levels);

  test.each([
    ['says so at the top', '{"@type":"NewsArticle","isAccessibleForFree":false}'],
    ['says so as the string "False"', '{"@type":"NewsArticle","isAccessibleForFree":"False"}'],
    ['says so in a part', '{"@type":"NewsArticle","hasPart":{"@type":"WebPageElement","isAccessibleForFree":false}}'],
    ['says so inside an array', '[{"@type":"WebSite"},{"@type":"NewsArticle","isAccessibleForFree":false}]'],
    ['says so in its graph', '{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","isAccessibleForFree":"false"}]}'],
    ['says so at the depth limit', nested(7, '{"isAccessibleForFree":false}')],
  ])('a page whose JSON-LD %s is paywalled, so it falls back', (_, json) => {
    expect(extractFromPage(declaring(json), URL)._tag).toBe('Failed');
  });

  test('one paywalled script among others is enough', () => {
    expect(extractFromPage(declaring('{oops', '{"@type":"NewsArticle","isAccessibleForFree":false}'), URL)._tag).toBe('Failed');
  });

  test.each([
    ['is malformed', '{"@type":"NewsArticle","isAccessibleForFree":false'],
    ['is empty', ''],
    ['is a bare value', 'false'],
    ['never mentions access', '{"@type":"NewsArticle","headline":"Slow reading"}'],
    ['says the Article is free', '{"@type":"NewsArticle","isAccessibleForFree":true}'],
    ['says "True"', '{"@type":"NewsArticle","isAccessibleForFree":"True"}'],
    ['says so only past the depth limit', nested(9, '{"isAccessibleForFree":false}')],
  ])('a page whose JSON-LD %s is read normally', (_, json) => {
    expect(extractFromPage(declaring(json), URL)._tag).toBe('Extracted');
  });

  test('JSON-LD nested 100,000 deep is read normally, quickly, and never throws (Q8)', () => {
    const page = declaring('['.repeat(100_000) + '{"isAccessibleForFree":false}' + ']'.repeat(100_000));
    expect(cpuMs(() => expect(extractFromPage(page, URL)._tag).toBe('Extracted'))).toBeLessThan(500);
  });
});

test('a page nested 50,000 deep is read in well under a second, never at the parser\'s quadratic cost (FEE-57)', () => {
  const page = `<html><body>${'<div>'.repeat(50_000)}deep${'</div>'.repeat(50_000)}</body></html>`;
  expect(cpuMs(() => expect(() => extractFromPage(page, URL)).not.toThrow())).toBeLessThan(500);
});

describe("a page streamed by React's server rendering is read in full (FEE-145)", () => {
  /** Enough words to count as an Article (MIN_ARTICLE_TEXT), opening with `opening`. */
  const paragraph = (opening: string) => `<p>${opening} ${'Slow reading rewards attention with understanding. '.repeat(8)}</p>`;
  /** A streamed page: the body as given, then the browser's swap instructions, as text the page would run. */
  const page = (body: string, swaps: [string, string][]) =>
    `<html><body><main>${body}</main>${swaps.map(([b, s]) => `<script>$RC("${b}","${s}")</script>`).join('')}</body></html>`;
  const textOf = (html: string) => {
    const result = extractFromPage(html, URL);
    return result._tag === 'Extracted' ? flatten(result.blocks) : '';
  };

  test('an Expo Blog page, its post in hidden streamed blocks, gives the post (saved 2026-11-28)', () => {
    const url = 'https://expo.dev/blog/agentic-workflows-with-expo-simulators';
    expect(textOf(streamed.replace(/\$RC\([^)]*\)/g, ''))).toBe('');
    const result = extractFromPage(streamed, url);
    expect(result._tag).toBe('Extracted');
    expect(textOf(streamed)).toContain('Mobile development teams on the cutting edge');
  });

  test('two segments streamed out of order land in their placeholders, in page order', () => {
    const html = page(
      `<article><h1>Slow reading</h1><template id="B:0"></template><template id="B:1"></template></article>` +
        `<div hidden id="S:1">${paragraph('Second part.')}</div><div hidden id="S:0">${paragraph('First part.')}</div>`,
      [['B:1', 'S:1'], ['B:0', 'S:0']],
    );
    const text = textOf(html);
    expect(text).toContain('First part.');
    expect(text.indexOf('First part.')).toBeLessThan(text.indexOf('Second part.'));
  });

  test('the browser pairs placeholders and segments by its instructions, not by their numbers', () => {
    const html = page(
      `<article><template id="B:0"></template><template id="B:1"></template></article>` +
        `<div hidden id="S:0">${paragraph('Goes second.')}</div><div hidden id="S:1">${paragraph('Goes first.')}</div>`,
      [['B:0', 'S:1'], ['B:1', 'S:0']],
    );
    const text = textOf(html);
    expect(text.indexOf('Goes first.')).toBeLessThan(text.indexOf('Goes second.'));
  });

  test('a segment streamed inside another segment lands too', () => {
    const html = page(
      `<article><template id="B:0"></template></article>` +
        `<div hidden id="S:0">${paragraph('Outer part.')}<template id="B:1"></template></div><div hidden id="S:1">${paragraph('Inner part.')}</div>`,
      [['B:0', 'S:0'], ['B:1', 'S:1']],
    );
    const text = textOf(html);
    expect(text.indexOf('Outer part.')).toBeLessThan(text.indexOf('Inner part.'));
    expect(text).toContain('Inner part.');
  });

  test.each([
    ['no instruction moves it', `<template id="B:0"></template><div hidden id="S:0">${paragraph('Hidden.')}</div>`, []],
    ['its placeholder is missing', `<div hidden id="S:0">${paragraph('Hidden.')}</div>`, [['B:0', 'S:0']]],
    ['its id is not S:<n>', `<template id="B:0"></template><div hidden id="S:0x">${paragraph('Hidden.')}</div>`, [['B:0', 'S:0x']]],
    ['its placeholder id is not B:<n>', `<template id="nav"></template><div hidden id="S:0">${paragraph('Hidden.')}</div>`, [['nav', 'S:0']]],
    ['the placeholder is a real element, not a template', `<div id="B:0">Menu</div><div hidden id="S:0">${paragraph('Hidden.')}</div>`, [['B:0', 'S:0']]],
  ] as [string, string, [string, string][]][])('a hidden block stays hidden when %s', (_, body, swaps) => {
    expect(textOf(page(body, swaps))).not.toContain('Hidden.');
  });

  test('a block told to go into a placeholder inside itself stays hidden, and the page still reads', () => {
    const html = page(`<article>${paragraph('Shown.')}</article><div hidden id="S:0"><template id="B:0"></template>${paragraph('Hidden.')}</div>`, [['B:0', 'S:0']]);
    expect(textOf(html)).toContain('Shown.');
    expect(textOf(html)).not.toContain('Hidden.');
  });

  test("a page's ordinary hidden content, unstreamed, stays hidden", () => {
    const html = page(`<article>${paragraph('Shown.')}</article><div hidden id="menu">${paragraph('Hidden.')}</div>`, []);
    expect(textOf(html)).toContain('Shown.');
    expect(textOf(html)).not.toContain('Hidden.');
  });

  test('revealing 20,000 streamed blocks on a 2 MB page takes well under a second, never instructions × elements (Q8)', () => {
    const count = 20_000;
    const placeholders = Array.from({ length: count }, (_, n) => `<template id="B:${n}"></template>`).join('');
    const blocks = Array.from({ length: count }, (_, n) => `<div hidden id="S:${n}"><p>x</p></div>`).join('');
    const swaps = Array.from({ length: count }, (_, n): [string, string] => [`B:${n}`, `S:${n}`]);
    const html = page(placeholders + blocks, swaps);
    expect(html.length).toBeGreaterThan(1_500_000);
    const { document } = parseHTML(html);
    // Timed alone: parsing and Readability cost every page the same, streamed or not. About a tenth of a second on
    // a Mac and half a second on a CI runner (FEE-172); instructions × elements would take many seconds.
    expect(cpuMs(() => expect(revealStreamed(document)).toBe(true))).toBeLessThan(1000);
    expect(document.querySelectorAll('div[hidden]').length).toBe(0);
  });

  test('segments chained to nest 50,000 deep are read in well under a second, within the nesting bound (Q8)', () => {
    const deep = (n: number) => `${'<div>'.repeat(100)}<template id="B:${n + 1}"></template>${'</div>'.repeat(100)}`;
    const segments = Array.from({ length: 500 }, (_, n) => `<div hidden id="S:${n}">${deep(n)}</div>`).join('');
    const swaps = Array.from({ length: 500 }, (_, n): [string, string] => [`B:${n}`, `S:${n}`]);
    const html = page(`<template id="B:0"></template>${segments}`, swaps);
    // About a tenth of a second of work; unbounded, the parse would cost the square of the depth (FEE-57).
    expect(cpuMs(() => expect(() => extractFromPage(html, URL)).not.toThrow())).toBeLessThan(1000);
  });
});

describe("code on an Article's page comes through Readability untouched (FEE-149)", () => {
  const prose = `<p>${'Real prose that reads like an Article for the scorer. '.repeat(12)}</p>`;
  const page = (code: string) => `<html><body><nav>Home Archive</nav><article><h1>Post</h1>${prose}${code}${prose}</article></body></html>`;
  const codeBlocks = (html: string) => {
    const result = extractFromPage(html, URL);
    if (result._tag !== 'Extracted') throw new Error('expected an Article');
    return result.blocks.filter((block) => block.type === 'code');
  };

  test("a highlighter's roles and blank lines survive, though Readability strips classes and empty lines", () => {
    const blocks = codeBlocks(
      page(
        '<pre class="grid"><div class="token-line"><span class="token keyword">one</span></div>' +
          '<div class="token-line"><span class="token plain">\n</span></div>' +
          '<div class="token-line"><span class="token string">"three"</span></div></pre>',
      ),
    );
    expect(blocks).toEqual([{ type: 'code', lines: [[{ text: 'one', role: 'keyword' }], [], [{ text: '"three"', role: 'string' }]] }]);
  });

  test('two code blocks come back in their own places, in order', () => {
    const blocks = codeBlocks(page('<pre>first</pre><p>Between them.</p><pre>second</pre>'));
    expect(blocks.map((block) => block.type === 'code' && block.lines[0]![0]!.text)).toEqual(['first', 'second']);
  });

  test("a page can't forge where a code block goes back: text that looks like a marker stays text", () => {
    const blocks = codeBlocks(page('<pre>real</pre><p>&lt;pre&gt;fskept0&lt;/pre&gt;</p>'));
    expect(blocks).toHaveLength(1);
  });
});

describe("an embedded post on an Article's page comes through Readability as a post (FEE-151)", () => {
  const prose = `<p>${'Real prose that reads like an Article for the scorer. '.repeat(12)}</p>`;
  test('an X post and an Instagram post keep what marks them, though Readability strips classes', () => {
    const html =
      `<html><body><article><h1>Post</h1>${prose}` +
      '<blockquote class="twitter-tweet"><p>The Golden Age is now.</p>— Vice President JD Vance (@VP) <a href="https://x.com/VP/status/2123553176574132612">November 19, 2026</a></blockquote>' +
      '<blockquote class="instagram-media" data-instgrm-permalink="https://www.instagram.com/p/Df863EXpEJ5/"><a href="https://www.instagram.com/p/Df863EXpEJ5/">View this post on Instagram</a></blockquote>' +
      `${prose}</article></body></html>`;
    const result = extractFromPage(html, URL);
    if (result._tag !== 'Extracted') throw new Error('expected an Article');
    expect(result.blocks.filter((block) => block.type === 'post').map((block) => block.type === 'post' && block.site)).toEqual(['X', 'Instagram']);
  });
});

describe("a video on an Article's page comes through Readability (FEE-150)", () => {
  const prose = `<p>${'Real prose that reads like an Article for the scorer. '.repeat(12)}</p>`;
  test('a Vimeo player Readability would drop, a YouTube player, a video file, and VideoPress and TikTok players (FEED-222) all come through', () => {
    const html =
      `<html><body><div class="sidebar"><a href="/">Home</a></div><article><h1>Post</h1>${prose}` +
      '<p><iframe src="https://player.vimeo.com/video/1243971093?badge=0" width="640" height="360"></iframe></p>' +
      '<iframe src="https://www.youtube.com/embed/tfOgKEYbdV8?feature=oembed"></iframe>' +
      '<video src="https://storage.ghost.io/a/sandstorm.mp4" width="720" height="1280"></video>' +
      '<p><iframe src="https://videopress.com/embed/4cLTLvfD?cover=1" width="500" height="281"></iframe></p>' +
      '<p><iframe src="https://www.tiktok.com/player/v1/7718494003909381389?embed_from=oembed" width="325" height="578"></iframe></p>' +
      `${prose}</article></body></html>`;
    const result = extractFromPage(html, URL);
    if (result._tag !== 'Extracted') throw new Error('expected an Article');
    expect(result.blocks.filter((block) => block.type === 'video').map((block) => block.type === 'video' && block.kind)).toEqual(['vimeo', 'youtube', 'file', 'videopress', 'tiktok']);
  });
});

describe("a page read sizes its images, so they keep their own shape (FEE-166)", () => {
  test("its images without a size, and the page's own image, get sizes from their headers", async () => {
    const headers: Record<string, Uint8Array> = {
      'https://calmnotes.example/img/desk.jpg': pngHeader(1200, 1600),
      'https://calmnotes.example/img/slow-reading.jpg': pngHeader(1600, 900),
    };
    const http = Layer.succeed(
      FeedHttp,
      FeedHttp.of({
        get: (url) => Effect.succeed({ _tag: 'Fetched' as const, body: article, url }),
        head: (url) => (url in headers ? Effect.succeed(headers[url]) : Effect.fail(new Unreachable())),
        image: () => Effect.fail(new Unreachable()),
      }),
    );
    const outcome = await Effect.runPromise(fetchAndExtractEffect(URL).pipe(Effect.provide(http)));
    if (outcome._tag !== 'Extracted') throw new Error('expected the page to be read');
    expect(outcome.imageSize).toEqual({ width: 1600, height: 900 });
    expect(outcome.blocks.find((block) => block.type === 'image')).toMatchObject({ src: 'https://calmnotes.example/img/desk.jpg', width: 1200, height: 1600 });
  });
});

test("a Windows-1252 page declared by its <meta charset> reads correctly in the Reading view (FEED-169)", async () => {
  const sentence = 'Renée’s café asks for “slow” reading — nothing more.';
  const page = article.replace('<meta charset="utf-8">', '<meta charset="windows-1252">').replace('<p>Start small.', `<p>${sentence} Start small.`);
  const http = Layer.succeed(FeedHttp, FeedHttp.make((async () => new Response(latin(page) as BodyInit, { headers: { 'content-type': 'text/html' } })) as unknown as typeof globalThis.fetch));
  const outcome = await Effect.runPromise(fetchAndExtractEffect(URL).pipe(Effect.provide(http)));
  if (outcome._tag !== 'Extracted') throw new Error('expected the page to be read');
  expect(flatten(outcome.blocks)).toContain(sentence);
});

describe("a page's own title and Subtitle, for an Article from a followed page's links (FEED-231)", () => {
  const REVIEW = 'https://www.theinfatuation.com/chicago/reviews/leos-steaks';
  const page = (head: string) => `<html><head>${head}</head><body><p>Hi.</p></body></html>`;

  test('og:title cut where the site is named, og:description and og:image; never the page\'s dates', () => {
    expect(extractFromPage(review, REVIEW)).toEqual({
      _tag: 'Failed',
      title: "Leo's Steaks Review",
      subtitle: 'A tiny counter in Logan Square doing one sandwich, very well.',
      imageUrl: 'https://res.cloudinary.example/leos-steaks.jpg',
    });
  });

  test.each([
    ['falls back to <title>', '<title>Taan | The Infatuation</title>', 'Taan'],
    ['keeps a headline whole at its colon', '<meta property="og:title" content="The Hit List: New Chicago Restaurants To Try Right Now - Chicago - The Infatuation">', 'The Hit List: New Chicago Restaurants To Try Right Now'],
    ['is clipped when absurdly long', `<title>${'Long '.repeat(200)}</title>`, 'Long '.repeat(60).trim()],
  ])('a title %s', (_case, head, title) => {
    expect(extractFromPage(page(head), REVIEW)).toMatchObject({ title });
  });

  test('a page with no title or description gives neither', () => {
    expect(extractFromPage(page('<title>  </title>'), REVIEW)).toEqual({ _tag: 'Failed' });
  });
});
