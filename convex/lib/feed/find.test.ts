import { describe, expect, test } from 'vitest';

import { commonFeedUrls, MAX_GUESSES } from './find';

describe('where an unadvertised feed may be (FEE-162)', () => {
  test("a page's own path first, then the site's root, at most MAX_GUESSES", () => {
    const urls = commonFeedUrls('https://site.example.com/blog/');
    expect(urls.slice(0, 2)).toEqual(['https://site.example.com/blog/feed', 'https://site.example.com/blog/rss']);
    expect(urls).toContain('https://site.example.com/feed');
    expect(urls).toHaveLength(MAX_GUESSES);
  });

  test("a homepage guesses the root alone, and never carries the page's query", () => {
    expect(commonFeedUrls('https://site.example.com/?key=SECRET')[0]).toBe('https://site.example.com/feed');
    expect(commonFeedUrls('https://site.example.com/').every((url) => !url.includes('SECRET') && !url.includes('//feed'))).toBe(true);
  });

  test.each([
    ['a file', 'https://site.example.com/blog/index.html', 'https://site.example.com/blog/feed'],
    ['a common path itself', 'https://site.example.com/blog/feed', 'https://site.example.com/blog/feed'],
    ['the root feed', 'https://site.example.com/feed', 'https://site.example.com/feed'],
  ])('a page that is %s guesses from its folder', (_, page, first) => {
    const urls = commonFeedUrls(page);
    expect(urls[0]).toBe(first);
    expect(urls.some((url) => /\.html\/|\/feed\/feed/.test(url))).toBe(false);
  });
});
