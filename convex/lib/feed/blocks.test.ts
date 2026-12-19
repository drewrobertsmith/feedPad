import { parseDocument } from 'htmlparser2';
import { describe, expect, test } from 'vitest';

import { type ParsedBlock, htmlToBlocks, httpsUrl, MAX_BLOCKS, MAX_DEPTH, MAX_ENTRIES, MAX_SIZE, MAX_SPANS, MAX_URL, NO_BASE } from './blocks';
import { MAX_BYTES } from './http';
import { cpuMs } from '../../../test/cpu-time';

const BASE = 'https://example.com/posts/1';

describe('hostile HTML never reaches the stored blocks (Q8)', () => {
  test('scripts, styles and their text are dropped', () => {
    const { blocks } = htmlToBlocks(
      '<p>Hello</p><script>alert(1)</script><style>p{}</style><noscript>x</noscript><p>World</p>',
      BASE,
    );
    expect(blocks).toEqual([
      { type: 'paragraph', spans: [{ text: 'Hello' }] },
      { type: 'paragraph', spans: [{ text: 'World' }] },
    ]);
  });

  test('event handlers and other attributes never survive', () => {
    const { blocks } = htmlToBlocks('<p onclick="steal()" style="color:red" class="x">Hi</p>', BASE);
    expect(JSON.stringify(blocks)).not.toMatch(/steal|style|class|onclick/);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'Hi' }] }]);
  });

  test.each(['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'http://example.com/', 'vbscript:x'])(
    'a %s link keeps its text but loses the link',
    (href) => {
      const { blocks } = htmlToBlocks(`<p><a href="${href}">click</a></p>`, BASE);
      expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'click' }] }]);
    },
  );

  test("an unknown iframe becomes an omitted embed; a video file is kept to play (FEE-150)", () => {
    const { blocks, omitted } = htmlToBlocks(
      '<p>a</p><iframe src="https://evil.example/"></iframe><video src="https://x.example/v.mp4"></video>',
      BASE,
    );
    expect(blocks).toEqual([
      { type: 'paragraph', spans: [{ text: 'a' }] },
      { type: 'omitted', kind: 'embed' },
      { type: 'video', kind: 'file', src: 'https://x.example/v.mp4' },
    ]);
    expect(omitted).toEqual(['embed']);
  });

  test.each([
    ['a 1×1 tracking pixel', '<img src="https://t.example/p.gif" width="1" height="1">'],
    ['a zero-size pixel', '<img src="https://t.example/p.gif" width="0" height="0">'],
    ['a data: image', '<img src="data:image/gif;base64,R0lGOD">'],
    ['an http image', '<img src="http://example.com/a.jpg">'],
    ['an image with no source', '<img alt="x">'],
  ])('%s is dropped', (_case, html) => {
    expect(htmlToBlocks(html, BASE)).toEqual({ blocks: [], omitted: [] });
  });

  test("relative links and images in a Feed with no address resolve to nothing, never a placeholder", () => {
    const { blocks } = htmlToBlocks('<p><a href="/x">x</a></p><img src="/i.jpg">', NO_BASE);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'x' }] }]);
  });

  test('forms and inputs are dropped', () => {
    expect(htmlToBlocks('<form action="https://x"><input name="pw"><button>Go</button></form>', BASE).blocks).toEqual([]);
  });

  test(`stops at ${MAX_BLOCKS} blocks and notes the rest as omitted`, () => {
    const html = '<p>x</p>'.repeat(MAX_BLOCKS + 50);
    const { blocks, omitted } = htmlToBlocks(html, BASE);
    expect(blocks).toHaveLength(MAX_BLOCKS + 1);
    expect(blocks.at(-1)).toEqual({ type: 'omitted', kind: 'other' });
    expect(omitted).toEqual(['other']);
  });

  test('like spans merged into one keep single spaces where they joined', () => {
    const { blocks } = htmlToBlocks('<p><span>a </span><span> b</span>\n<span>c</span><br><br>d</p>', BASE);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'a b c d' }] }]);
  });

  test(`a run of styles keeps at most ${MAX_SPANS} spans per block, losing no text`, () => {
    const html = `<p>${'<b>x</b>y'.repeat(5000)}</p>`;
    const [block] = htmlToBlocks(html, BASE).blocks;
    if (block.type !== 'paragraph') throw new Error('expected a paragraph');
    expect(block.spans.length).toBeLessThanOrEqual(MAX_SPANS);
    expect(block.spans.map((s) => s.text).join('')).toBe('xy'.repeat(5000));
  });

  test(`keeps an Article's blocks under ${MAX_SIZE} characters of stored JSON, overhead included`, () => {
    // Each paragraph holds 1,000 characters of text but about 25,000 of JSON, so 20 of them pass
    // the cap on overhead alone, from 160 KB of HTML (FEE-68).
    const html = `<p>${'<b>x</b><i>y</i>'.repeat(500)}</p>`.repeat(20);
    const { blocks } = htmlToBlocks(html, BASE);
    expect(JSON.stringify(blocks).length).toBeLessThanOrEqual(MAX_SIZE + 100);
    expect(blocks.length).toBeLessThan(20);
    expect(blocks.at(-1)).toEqual({ type: 'omitted', kind: 'other' });
  });

  test(`a page at the ${MAX_BYTES} byte fetch cap costs a few parses, not a second (FEE-68)`, () => {
    const unit = '<span>x</span>';
    const count = Math.floor(MAX_BYTES / unit.length) - 1;
    const html = `<p>${unit.repeat(count)}</p>`;
    // Warm the JIT on this very input, so the times below are the work's.
    parseDocument(html, { decodeEntities: true });
    htmlToBlocks(unit.repeat(1000), BASE);
    // Timed against the parser on the same input, in CPU time, so neither a slower Mac nor a busy one moves the bound.
    const parse = cpuMs(() => parseDocument(html, { decodeEntities: true }));
    let blocks: ParsedBlock[] = [];
    const clean = cpuMs(() => ({ blocks } = htmlToBlocks(html, BASE)));
    // Like spans merge into one run, joined once. Rescanning the run on every merge cost 16 parses.
    expect(clean).toBeLessThan(parse * 5);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'x'.repeat(count) }] }]);
  });

  test('a link too long to be real is kept as plain text, never copied into each span', () => {
    // One huge href repeated in 999 spans once cost hundreds of MB of JSON (FEE-68).
    const href = `https://a.example/${'p'.repeat(MAX_BYTES - 20_000)}`;
    const html = `<p><a href="${href}">${'<b>x</b>y'.repeat(999)}</a></p>`;
    let block: ParsedBlock | undefined;
    expect(cpuMs(() => ([block] = htmlToBlocks(html, BASE).blocks))).toBeLessThan(1000);
    if (block?.type !== 'paragraph') throw new Error('expected a paragraph');
    expect(block.spans.some((span) => span.href)).toBe(false);
    expect(block.spans.map((span) => span.text).join('')).toBe('xy'.repeat(999));
  });

  test(`a URL is kept up to ${MAX_URL} characters, and dropped past them`, () => {
    const url = (length: number) => `https://a.example/${'p'.repeat(length - 'https://a.example/'.length)}`;
    expect(httpsUrl(url(MAX_URL), BASE)).toBe(url(MAX_URL));
    expect(httpsUrl(url(MAX_URL + 1), BASE)).toBeUndefined();
    // Short as written, too long once resolved against the Article's address.
    expect(httpsUrl('p'.repeat(MAX_URL - 10), BASE)).toBeUndefined();
  });

  test(`a list keeps at most ${MAX_ENTRIES} entries, and a quote as many paragraphs`, () => {
    const list = htmlToBlocks(`<ul>${'<li>x</li>'.repeat(10_000)}</ul>`, BASE).blocks;
    expect(list[0].type === 'list' && list[0].items.length).toBe(MAX_ENTRIES);
    expect(list.at(-1)).toEqual({ type: 'omitted', kind: 'other' });
    const quote = htmlToBlocks(`<blockquote>${'<p>x</p>'.repeat(10_000)}</blockquote>`, BASE).blocks;
    expect(quote[0].type === 'quote' && quote[0].paragraphs.length).toBe(MAX_ENTRIES);
  });

  test(`markup nested 50,000 deep never overflows the stack, and is cleaned in a blink (FEE-57)`, () => {
    const deep = (tag: string) => `${`<${tag}>`.repeat(50_000)}deep${`</${tag}>`.repeat(50_000)}`;
    for (const html of [deep('div'), `<p>${deep('span')}</p>`]) {
      // The parser's cost grows with the square of the depth; bounded first, it never gets the chance.
      expect(cpuMs(() => expect(() => htmlToBlocks(html, BASE)).not.toThrow())).toBeLessThan(250);
    }
  });

  test('what comes before hostile nesting is kept, and the rest is noted as left out (FEE-57)', () => {
    const { blocks, omitted } = htmlToBlocks(`<p>Kept.</p>${'<div>'.repeat(50_000)}lost`, BASE);
    expect(blocks[0]).toEqual({ type: 'paragraph', spans: [{ text: 'Kept.' }] });
    expect(JSON.stringify(blocks)).not.toContain('lost');
    expect(omitted).toContain('other');
  });

  test.each(['constructor', 'toString', 'hasOwnProperty'])('a <%s> tag is just a container', (tag) => {
    expect(htmlToBlocks(`<${tag}>Hi</${tag}>`, BASE).blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'Hi' }] }]);
  });
});

describe('what passes through (T17)', () => {
  test('bold, italic and https links become spans', () => {
    const { blocks } = htmlToBlocks(
      '<p>Plain <strong>bold</strong> <em>italic</em> <a href="https://example.com/a">link</a>.</p>',
      BASE,
    );
    expect(blocks).toEqual([
      {
        type: 'paragraph',
        spans: [
          { text: 'Plain ' },
          { text: 'bold', bold: true },
          { text: ' ' },
          { text: 'italic', italic: true },
          { text: ' ' },
          { text: 'link', href: 'https://example.com/a' },
          { text: '.' },
        ],
      },
    ]);
  });

  test('relative links and images resolve against the Article, and must end up https', () => {
    const { blocks } = htmlToBlocks('<p><a href="/b">b</a></p><img src="/i.jpg" alt="An image">', BASE);
    expect(blocks).toEqual([
      { type: 'paragraph', spans: [{ text: 'b', href: 'https://example.com/b' }] },
      { type: 'image', src: 'https://example.com/i.jpg', alt: 'An image' },
    ]);
  });

  test('headings, lists and quotes', () => {
    const { blocks } = htmlToBlocks(
      '<h3>Head</h3><ul><li>One</li><li><b>Two</b></li></ul><ol><li>First</li></ol><blockquote><p>Said.</p><p>Again.</p></blockquote>',
      BASE,
    );
    expect(blocks).toEqual([
      { type: 'heading', spans: [{ text: 'Head' }] },
      { type: 'list', ordered: false, items: [[{ text: 'One' }], [{ text: 'Two', bold: true }]] },
      { type: 'list', ordered: true, items: [[{ text: 'First' }]] },
      { type: 'quote', paragraphs: [[{ text: 'Said.' }], [{ text: 'Again.' }]] },
    ]);
  });

  test('a figure becomes an image with its caption', () => {
    const { blocks } = htmlToBlocks(
      '<figure><img src="https://cdn.example/a.jpg" alt="Robot" width="1200" height="800"><figcaption>A robot. <em>Photo: Someone</em></figcaption></figure>',
      BASE,
    );
    expect(blocks).toEqual([
      { type: 'image', src: 'https://cdn.example/a.jpg', alt: 'Robot', caption: 'A robot. Photo: Someone', width: 1200, height: 800 },
    ]);
  });

  test('a data table is omitted in place, and a code block kept as code (FEE-149)', () => {
    const { blocks, omitted } = htmlToBlocks('<p>a</p><table><tr><th>Year</th><th>Rate</th></tr><tr><td>2025</td><td>3%</td></tr></table><pre>code</pre><p>b</p>', BASE);
    expect(blocks).toEqual([
      { type: 'paragraph', spans: [{ text: 'a' }] },
      { type: 'omitted', kind: 'table' },
      { type: 'code', lines: [[{ text: 'code' }]] },
      { type: 'paragraph', spans: [{ text: 'b' }] },
    ]);
    expect(omitted).toEqual(['table']);
  });

  test('loose text and containers become paragraphs; whitespace collapses; entities decode', () => {
    const { blocks } = htmlToBlocks('<div>Loose   text\n here &amp; there</div><div><p>Inner</p></div>', BASE);
    expect(blocks).toEqual([
      { type: 'paragraph', spans: [{ text: 'Loose text here & there' }] },
      { type: 'paragraph', spans: [{ text: 'Inner' }] },
    ]);
  });

  test('empty paragraphs are left out', () => {
    expect(htmlToBlocks('<p> </p><p><br></p>', BASE).blocks).toEqual([]);
  });
});

describe('a newsletter laid out with tables reads as an Article (FEED-205)', () => {
  test("a layout table's cells are read like a div's children", () => {
    const { blocks, omitted } = htmlToBlocks(
      '<table width="100%"><tbody><tr><td><h2>Rates</h2><p>First <b>point</b>.</p></td></tr><tr><td><p>Second.</p></td></tr></tbody></table>',
      BASE,
    );
    expect(blocks).toEqual([
      { type: 'heading', spans: [{ text: 'Rates' }] },
      { type: 'paragraph', spans: [{ text: 'First ' }, { text: 'point', bold: true }, { text: '.' }] },
      { type: 'paragraph', spans: [{ text: 'Second.' }] },
    ]);
    expect(omitted).toEqual([]);
  });

  const row = (cells: string[], tag = 'td') => `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join('')}</tr>`;
  const grid = (rows: number, columns: number) => Array.from({ length: rows }, (_, r) => row(Array.from({ length: columns }, (_, c) => `r${r}c${c}`))).join('');

  test.each([
    ['a header cell', `<table>${row(['Year', 'Rate'], 'th')}${row(['2025', '3%'])}</table>`],
    ['a caption', `<table><caption>Rates</caption>${grid(2, 2)}</table>`],
    ['a thead', `<table><thead>${row(['Year', 'Rate'])}</thead><tbody>${row(['2025', '3%'])}</tbody></table>`],
    ['a tfoot', `<table><tbody>${grid(2, 2)}</tbody><tfoot>${row(['Total', '6%'])}</tfoot></table>`],
    ['a colgroup', `<table><colgroup><col><col></colgroup>${grid(2, 2)}</table>`],
    ['a summary', `<table summary="Rates by year">${grid(2, 2)}</table>`],
    ['ten cells', `<table>${grid(2, 5)}</table>`],
  ])('a table with %s holds data, and is omitted', (_, html) => {
    expect(htmlToBlocks(html, BASE)).toEqual({ blocks: [{ type: 'omitted', kind: 'table' }], omitted: ['table'] });
  });

  test.each([
    ['role="presentation"', `<table role="presentation">${row(['Year', 'Rate'], 'th')}${grid(3, 4)}</table>`],
    ['role="none"', `<table role="NONE">${grid(4, 4)}</table>`],
    ['one row', `<table>${grid(1, 6)}</table>`],
    ['one column', `<table>${grid(12, 1)}</table>`],
    ['fewer than ten cells', `<table>${grid(3, 3)}</table>`],
    ['a table inside it', `<table>${row(['<table><tr><td>inner</td></tr></table>', 'b', 'c', 'd', 'e'])}${grid(2, 5)}</table>`],
  ])('a table with %s lays out the page, and is read', (_, html) => {
    const { blocks, omitted } = htmlToBlocks(html, BASE);
    expect(omitted).toEqual([]);
    expect(blocks.length).toBeGreaterThan(0);
  });

  test('a table of 300,000 rows is judged without overflowing the stack', () => {
    const { omitted } = htmlToBlocks(`<table>${'<tr><td>a</td><td>b</td></tr>'.repeat(300_000)}</table>`, BASE);
    expect(omitted).toEqual(['table']);
  });

  test("a data table inside a layout table is still omitted, and only it", () => {
    const html = `<table role="presentation"><tr><td><p>Before.</p><table>${row(['Year', 'Rate'], 'th')}${row(['2025', '3%'])}</table><p>After.</p></td></tr></table>`;
    expect(htmlToBlocks(html, BASE).blocks).toEqual([
      { type: 'paragraph', spans: [{ text: 'Before.' }] },
      { type: 'omitted', kind: 'table' },
      { type: 'paragraph', spans: [{ text: 'After.' }] },
    ]);
  });
});

describe("what a page hides isn't shown (FEED-205)", () => {
  test.each([
    ['the hidden attribute', 'hidden'],
    ['aria-hidden', 'aria-hidden="true"'],
    ['display:none', 'style="display:none;max-height:0;overflow:hidden"'],
    ['display: none !important', 'style="color: red; DISPLAY : None !important"'],
    ['visibility:hidden', 'style="visibility:hidden"'],
  ])('an element hidden by %s is dropped with everything in it', (_, attribute) => {
    const html = `<div ${attribute}>Preview text.&#160;&zwnj;<p>Inner.</p><img src="https://cdn.example/a.jpg"></div><p>Real text, <span ${attribute}>not this, </span>shown.</p><p><img ${attribute} src="https://cdn.example/b.jpg"></p>`;
    expect(htmlToBlocks(html, BASE).blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'Real text, shown.' }] }]);
  });

  test.each(['style="display:block"', 'style="display: none-ish"', 'aria-hidden="false"', 'style="visibility:visible"'])(
    'an element with %s is shown',
    (attribute) => {
      expect(htmlToBlocks(`<div ${attribute}><p>Shown.</p></div>`, BASE).blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'Shown.' }] }]);
    },
  );
});

describe('an address written as plain text becomes a link (FEED-188)', () => {
  // A link post on The Verge's Quick Posts, as its feed sends it: the link is text after the paragraph.
  const QUICK_POST = `<p class="wp-block-paragraph">Anthropic mathematician Levent Alpöge claims he <a href="https://www.theverge.com/ai-artificial-intelligence/1010051/anthropic-riemann-hypothesis-millennium-prize-problem">solved one of mathematics’ hardest puzzles</a>.</p>
[Link: Institute unsure AI-assisted mathematician can claim $1m prize | https://www.bbc.co.uk/news/articles/c6wy0pe2g1jdo | BBC News]`;

  test("a Quick Post's link line links its address", () => {
    const { blocks } = htmlToBlocks(QUICK_POST, BASE);
    expect(blocks[1]).toEqual({
      type: 'paragraph',
      spans: [
        { text: '[Link: Institute unsure AI-assisted mathematician can claim $1m prize | ' },
        { text: 'https://www.bbc.co.uk/news/articles/c6wy0pe2g1jdo', href: 'https://www.bbc.co.uk/news/articles/c6wy0pe2g1jdo' },
        { text: ' | BBC News]' },
      ],
    });
  });

  test('punctuation after an address ends it, and a bold address stays bold', () => {
    const { blocks } = htmlToBlocks('<p>See <strong>https://example.com/a.</strong> or (https://example.com/b), then stop.</p>', BASE);
    expect(blocks).toEqual([
      {
        type: 'paragraph',
        spans: [
          { text: 'See ' },
          { text: 'https://example.com/a', bold: true, href: 'https://example.com/a' },
          { text: '.', bold: true },
          { text: ' or (' },
          { text: 'https://example.com/b', href: 'https://example.com/b' },
          { text: '), then stop.' },
        ],
      },
    ]);
  });

  test("an address inside a link keeps that link's address", () => {
    const { blocks } = htmlToBlocks('<p><a href="https://example.com/real">https://example.com/shown</a></p>', BASE);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: 'https://example.com/shown', href: 'https://example.com/real' }] }]);
  });

  test.each(['http://example.com/a', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com/a'])('%s written as text stays text', (address) => {
    const { blocks } = htmlToBlocks(`<p>Go ${address} now</p>`, BASE);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: `Go ${address} now` }] }]);
  });

  test(`an address past ${MAX_URL} characters stays text`, () => {
    const long = `https://example.com/${'a'.repeat(MAX_URL)}`;
    const { blocks } = htmlToBlocks(`<p>${long}</p>`, BASE);
    expect(blocks).toEqual([{ type: 'paragraph', spans: [{ text: long }] }]);
  });
});

test(`a page at the ${MAX_BYTES} byte fetch cap, all addresses, costs a few parses, not a second (FEED-188)`, () => {
  const unit = 'https://a.example/x ';
  const html = `<p>${unit.repeat(Math.floor(MAX_BYTES / unit.length) - 1)}</p>`;
  parseDocument(html, { decodeEntities: true });
  htmlToBlocks(unit.repeat(1000), BASE);
  const parse = cpuMs(() => parseDocument(html, { decodeEntities: true }));
  let blocks: ParsedBlock[] = [];
  const clean = cpuMs(() => ({ blocks } = htmlToBlocks(html, BASE)));
  expect(clean).toBeLessThan(parse * 5);
  // However many addresses, what's stored stays within the cap.
  expect(JSON.stringify(blocks).length).toBeLessThanOrEqual(MAX_SIZE);
});

test(`a paragraph of addresses links at most ${MAX_SPANS} of them (FEED-188)`, () => {
  const { blocks } = htmlToBlocks(`<p>${'https://a.example/x '.repeat(MAX_SPANS * 2)}</p>`, BASE);
  if (blocks[0].type !== 'paragraph') throw new Error('expected a paragraph');
  expect(blocks[0].spans.length).toBeLessThanOrEqual(MAX_SPANS);
  expect(blocks[0].spans[0]).toEqual({ text: 'https://a.example/x', href: 'https://a.example/x' });
});
