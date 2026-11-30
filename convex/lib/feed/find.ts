/**
 * Where an unadvertised feed may be on a site (FEE-162): the common paths to guess when its homepage names no feed.
 * Pure: no fetching happens here.
 */

/** Where a site's feed usually is, when its homepage doesn't say (tried in this order). */
export const COMMON_PATHS = ['/feed', '/rss', '/feed.xml', '/rss.xml', '/atom.xml', '/index.xml', '/feeds/posts/default'];

/** One add guesses at most this many addresses (FEE-162). */
export const MAX_GUESSES = 10;

/**
 * Where an unadvertised feed may be for the page at `pageUrl`, in the order to try (FEE-162): the common paths under
 * the page's own folder when it has one (`/blog/feed`), then at the site's root, at most `MAX_GUESSES`. A page that is
 * a file (`/blog/index.html`) or a common path itself (`/blog/feed`) guesses from the folder it's in.
 */
export function commonFeedUrls(pageUrl: string): string[] {
  const page = new URL(pageUrl);
  const path = page.pathname.replace(/\/+$/, '');
  const tail = COMMON_PATHS.find((common) => path.endsWith(common));
  const folder = tail ? path.slice(0, -tail.length) : path.replace(/\/[^/]*\.[^/]*$/, '');
  const under = folder ? COMMON_PATHS.map((common) => `${page.origin}${folder}${common}`) : [];
  const root = COMMON_PATHS.map((common) => `${page.origin}${common}`);
  return [...under, ...root].slice(0, MAX_GUESSES);
}
