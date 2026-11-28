import { describe, expect, test } from 'vitest';

import { type Block, htmlToBlocks, MAX_ENTRIES } from './blocks';

const BASE = 'https://www.404media.co/all-the-worst-government-gta-memes-from-around-the-world/';

/** An X embed as 404 Media's page carries it: the post, then its author, then a link to it. */
const tweet = ({ text = 'The Golden Age is now.', byline = '— Vice President JD Vance (@VP) ', href = 'https://x.com/VP/status/2123553176574132612?ref_src=twsrc%5Etfw&ref=404media.co' } = {}) =>
  `<blockquote class="twitter-tweet"><p lang="en" dir="ltr">${text} <a href="https://t.co/572ytj8Yxm?ref=404media.co">pic.twitter.com/572ytj8Yxm</a></p>${byline}<a href="${href}">November 19, 2026</a></blockquote>`;

const instagram = (permalink = 'https://www.instagram.com/p/Df863EXpEJ5/?utm_source=ig_embed&amp;utm_campaign=loading') =>
  `<blockquote class="instagram-media" data-instgrm-permalink="${permalink}" style="background:#FFF"><div><a href="${permalink}"><div>View this post on Instagram</div></a></div></blockquote>`;

const only = (html: string) => {
  const { blocks } = htmlToBlocks(html, BASE);
  expect(blocks).toHaveLength(1);
  return blocks[0]!;
};

describe('an embedded post says where it comes from (FEE-151)', () => {
  test("an X post keeps its words, its author and handle, and a clean link to the post on X", () => {
    expect(only(tweet())).toEqual({
      type: 'post',
      site: 'X',
      url: 'https://x.com/VP/status/2123553176574132612',
      author: 'Vice President JD Vance',
      handle: '@VP',
      paragraphs: [[{ text: 'The Golden Age is now.' }]],
    });
  });

  test("its photo placeholder (a pic.twitter.com link) is dropped: the photo can't be shown here", () => {
    const post = only(tweet({ text: 'Look:' }));
    expect(JSON.stringify(post)).not.toMatch(/pic\.twitter\.com|t\.co/);
  });

  test('its other links are kept, as in any quote', () => {
    const post = only(tweet({ text: 'Read <a href="https://example.com/story">this</a>' })) as Extract<Block, { type: 'post' }>;
    expect(post.paragraphs[0]).toContainEqual({ text: 'this', href: 'https://example.com/story' });
  });

  test('a post from twitter.com links to the same post on x.com', () => {
    const post = only(tweet({ href: 'https://twitter.com/VP/status/2123553176574132612' })) as Extract<Block, { type: 'post' }>;
    expect(post.url).toBe('https://x.com/VP/status/2123553176574132612');
  });

  test('a post whose author line is missing still says where it is from', () => {
    const post = only(tweet({ byline: ' ' })) as Extract<Block, { type: 'post' }>;
    expect(post).toMatchObject({ site: 'X', url: 'https://x.com/VP/status/2123553176574132612' });
    expect(post).not.toHaveProperty('author');
    expect(post).not.toHaveProperty('handle');
  });

  test("an Instagram post, whose embed carries no words, is just where it's from and its link", () => {
    expect(only(instagram())).toEqual({ type: 'post', site: 'Instagram', url: 'https://www.instagram.com/p/Df863EXpEJ5/', paragraphs: [] });
  });

  test("a post in Ghost's embed card (404 Media's pages) is a post too", () => {
    const card = `<figure class="kg-card kg-embed-card">${tweet()}<script async src="https://platform.x.com/widgets.js"></script></figure>`;
    expect(only(card)).toMatchObject({ type: 'post', site: 'X', handle: '@VP' });
  });

  test('a post sits in its place among the other blocks', () => {
    const { blocks } = htmlToBlocks(`<p>Before</p>${tweet()}<p>After</p>`, BASE);
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'post', 'paragraph']);
  });
});

describe("a quote that only claims to be a post stays a quote (FEE-151, Q8)", () => {
  test('an ordinary blockquote is a quote, as before', () => {
    expect(only('<blockquote><p>Said someone.</p></blockquote>')).toEqual({ type: 'quote', paragraphs: [[{ text: 'Said someone.' }]] });
  });

  test.each([
    ['its link is not https', 'http://x.com/VP/status/2123553176574132612'],
    ['its link is on another site', 'https://evil.example/VP/status/2123553176574132612'],
    ['its link is on a look-alike host', 'https://x.com.evil.example/VP/status/2123553176574132612'],
    ['its link is not a post', 'https://x.com/VP'],
    ['its link is javascript:', 'javascript:alert(1)'],
  ])('an X embed whose %s is a plain quote, its link dropped', (_, href) => {
    const block = only(tweet({ href }));
    expect(block.type).toBe('quote');
    expect(JSON.stringify(block)).not.toMatch(/evil|javascript/);
  });

  test.each([
    ['not https', 'http://www.instagram.com/p/Df863EXpEJ5/'],
    ['on another site', 'https://instagram.com.evil.example/p/Df863EXpEJ5/'],
    ['not a post', 'https://www.instagram.com/accounts/login/'],
  ])("an Instagram embed whose link is %s isn't a post", (_, permalink) => {
    const { blocks } = htmlToBlocks(instagram(permalink), BASE);
    // It reads as an ordinary quote: any https link inside is kept as in every quote (T17), never offered as the post.
    expect(blocks.some((block) => block.type === 'post')).toBe(false);
  });

  test("an author line that isn't a name and handle names no one", () => {
    const post = only(tweet({ byline: `— ${'A'.repeat(500)} (@VP) ` })) as Extract<Block, { type: 'post' }>;
    expect(post).not.toHaveProperty('author');
    const odd = only(tweet({ byline: '— Someone (@not a handle!) ' })) as Extract<Block, { type: 'post' }>;
    expect(odd).not.toHaveProperty('handle');
  });

  test(`a post of ${MAX_ENTRIES + 50} paragraphs keeps ${MAX_ENTRIES}, and notes the rest as omitted`, () => {
    const html = `<blockquote class="twitter-tweet">${'<p>x</p>'.repeat(MAX_ENTRIES + 50)}<a href="https://x.com/VP/status/1">d</a></blockquote>`;
    const { blocks, omitted } = htmlToBlocks(html, BASE);
    const post = blocks.find((block) => block.type === 'post') as Extract<Block, { type: 'post' }>;
    expect(post.paragraphs).toHaveLength(MAX_ENTRIES);
    expect(omitted).toContain('other');
  });
});
