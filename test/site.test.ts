import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { USER_AGENT } from '../convex/lib/feed/userAgent';

const SITE = join(__dirname, '..', 'site');
const page = (path: string) => readFileSync(join(SITE, path, 'index.html'), 'utf8');

/** feedpad.app, served from `site/` (FEED-170): the page the server's User-Agent points site owners to. */
describe('the page about feedPad\'s fetcher', () => {
  const link = USER_AGENT.match(/\(\+(https:\/\/feedpad\.app(\/[^)]*))\)/);

  test('is a page in the site', () => {
    expect(link).not.toBeNull();
    expect(existsSync(join(SITE, link![2], 'index.html'))).toBe(true);
  });

  test('shows the User-Agent site owners see in their logs, by name and link', () => {
    const bot = page(link![2]);
    expect(bot).toContain('feedPad/');
    expect(bot).toContain(`(+${link![1]})`);
  });

  test.each([
    ['every 15 minutes', 'how often it checks at most'],
    ['If-None-Match', 'that unchanged feeds cost almost nothing'],
    ['mailto:hello@feedpad.app', 'how to ask it to stop'],
  ])('says %s (%s)', (text) => {
    expect(page(link![2])).toContain(text);
  });

  test('is linked from the home page', () => {
    expect(page('')).toContain(`href="${link![2]}`);
  });
});
