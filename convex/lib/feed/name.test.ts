import { describe, expect, test } from 'vitest';

import { feedName, feedPicture } from './name';

describe("a Feed's name: its site's, unless its feed names a part of that site (FEED-187)", () => {
  test.each([
    // One of a site's feeds, named the way pages are: "<section> | <site>". It names the Feed whole.
    ['The Verge', 'Quick Posts | The Verge', 'Quick Posts | The Verge'],
    ['The Guardian', 'Technology – The Guardian', 'Technology – The Guardian'],
    ['Example', 'Notes — Example', 'Notes — Example'],
    ['Example', 'Notes - Example', 'Notes - Example'],
    ['Example', 'Notes · example', 'Notes · example'],
    // The site's own name, or its name with a tagline or anything else after it: the site's name.
    ['The Verge', 'The Verge', 'The Verge'],
    ['Site Example', 'Site Example – Everything, all the time', 'Site Example'],
    ['Margelo', 'Margelo Blog', 'Margelo'],
    ['React Native', 'React Native Blog', 'React Native'],
    ['Stratechery', 'Stratechery by Ben Thompson', 'Stratechery'],
    // The site's own main feed, its title starting with the site's name too (FEED-188): the site's name.
    ['The Verge', 'The Verge - Full RSS for subscribers | The Verge', 'The Verge'],
    // Only a separator before the site's name, or the name inside another word, says nothing more.
    ['Example', ' | Example', 'Example'],
    ['Example', 'Notes | MyExample', 'Example'],
  ])('site %j, feed %j: %j', (site, feed, name) => {
    expect(feedName(site, feed)).toBe(name);
  });

  test("with no site name, the feed's own title names it", () => {
    expect(feedName(undefined, 'Own Title')).toBe('Own Title');
  });
});

describe("a profile's feed, whose title doesn't name its site, is named by its own title: the person's (FEED-181)", () => {
  // A profile's feed links to one page of its site, the profile, not to its homepage.
  test.each([
    // A Mastodon account's feed is titled by the person's name; its instance names the site.
    ['Mastodon.social', 'Casey Liss', 'Casey Liss'],
    ['Social.example', 'Jane Example', 'Jane Example'],
    // A Bluesky account's feed puts its handle first: the name after it is the person's.
    ['Bluesky Social', '@reckless.bsky.social - nilay patel', 'nilay patel'],
    ['Bluesky Social', '@jane.example.com - Jane Example', 'Jane Example'],
    // A handle with no name after it is all there is.
    ['Bluesky Social', '@jane.example.com', '@jane.example.com'],
  ])('site %j, feed %j: %j', (site, feed, name) => {
    expect(feedName(site, feed, { ofOnePage: true })).toBe(name);
  });

  test("a site's own feed, linking to its homepage, keeps the site's name whatever its title", () => {
    expect(feedName('The Site', 'Feed title')).toBe('The Site');
    expect(feedName('The Site', 'Feed title', { ofOnePage: false })).toBe('The Site');
  });

  test("a profile's feed with no title of its own leaves the site's name", () => {
    expect(feedName('Example', '', { ofOnePage: true })).toBe('Example');
    expect(feedName('Example', '   ', { ofOnePage: true })).toBe('Example');
  });

  test("a profile's feed whose title names its site keeps the site's rules", () => {
    expect(feedName('The Verge', 'The Verge', { ofOnePage: true })).toBe('The Verge');
    expect(feedName('The Verge', 'Quick Posts | The Verge', { ofOnePage: true })).toBe('Quick Posts | The Verge');
  });
});

describe("a new Feed's picture (FEED-181)", () => {
  const AVATAR = 'https://files.social.example/jane.jpg';
  const ICON = 'https://social.example/favicon.png';
  test("a profile's feed named by its own title is pictured by its own image", () => {
    expect(feedPicture('Social.example', 'Jane Example', { ofOnePage: true, siteIcon: ICON, feedImage: AVATAR })).toBe(AVATAR);
  });
  test.each([
    ['a profile with no image of its own', 'Jane Example', true, undefined],
    ["a site's own feed", 'Feed title', false, AVATAR],
    ['a feed named by its site', 'Social.example', true, AVATAR],
  ])("%s is pictured by its site's icon", (_, title, ofOnePage, feedImage) => {
    expect(feedPicture('Social.example', title, { ofOnePage, siteIcon: ICON, feedImage })).toBe(ICON);
  });
});
