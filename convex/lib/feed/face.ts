import type { Doc } from '../../_generated/dataModel';

/** A Feed's icon: the one its site names, else `/favicon.ico` on its site; never from its secret URL (Q9). */
export function faviconOf(feed: Pick<Doc<'feeds'>, 'iconUrl' | 'siteUrl'>): string | undefined {
  if (feed.iconUrl) return feed.iconUrl;
  return feed.siteUrl ? new URL('/favicon.ico', feed.siteUrl).href : undefined;
}

/** A Feed's name wherever it's shown: the one its User gave it (D79), else its site's. */
export function nameOf(feed: Pick<Doc<'feeds'>, 'title' | 'givenName'>): string {
  return feed.givenName ?? feed.title;
}
