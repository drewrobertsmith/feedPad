import { describe, expect, test } from 'vitest';

import { feedName } from './name';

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
