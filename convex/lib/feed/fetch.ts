import { Effect } from 'effect';

import type { FetchError } from './errors';
import { FeedHttp, type Validators } from './http';
import { linksFeed, listedFeed } from './links';
import { parseFeed, parseHFeed, type ParsedFeed } from './parse';
import { asks, MAX_THUMBNAILS, withVideos } from './thumbnails';
import { articlesToStore } from './store';
import type { FetchFailure, StoredArticle } from './validators';

export type { FetchFailure };

/** The one place a fetch's typed failure becomes the reason the app shows (T44). */
export const REASONS = {
  InvalidUrl: 'invalid-url',
  Unreachable: 'unreachable',
  // A Feed's address that answers "nothing here" is unreachable, as any other error status (FEED-181).
  NotFound: 'unreachable',
  Blocked: 'unreachable',
  // Shown only once it has lasted a day; until then it isn't counted as failing (FEED-171).
  RateLimited: 'unreachable',
  Timeout: 'timeout',
  TooLarge: 'too-large',
  NotAFeed: 'not-a-feed',
} as const satisfies Record<string, FetchFailure>;

export type FetchOutcome =
  /** `maxAgeMs`: how long the feed said it stays fresh, which may push its next check out (FEED-171). */
  /** `imageUrl`: the feed's own picture; `ofOnePage`: its link is one page of its site, a profile's (FEED-181). */
  | {
      _tag: 'Fetched';
      title: string;
      siteUrl?: string;
      imageUrl?: string;
      ofOnePage?: true;
      articles: StoredArticle[];
      validators: Validators;
      maxAgeMs?: number;
      /** A page followed by its links: every link of its groups on it now, to tell new ones from seen (FEED-229). */
      listing?: string[];
    }
  | { _tag: 'NotModified'; maxAgeMs?: number }
  /** A web page, not a feed: its HTML and the address it was finally read from (T21). */
  | { _tag: 'Page'; body: string; url: string }
  /**
   * `blocked`: the site refused feedPad; the app is told it's unreachable, the failure table that it was blocked (FEE-162).
   * `limited`: the site said "slow down", with how long its Retry-After asked to wait, when it said (FEED-171).
   */
  | { _tag: 'Failed'; reason: FetchFailure; blocked?: true; limited?: { retryAfterMs?: number } };

type Fetched = Extract<FetchOutcome, { _tag: 'Fetched' }>;

/** A read Feed as it's stored, with what its response said about freshness. */
const fetched = Effect.fnUntraced(function* (
  feed: ParsedFeed,
  { etag, lastModified, maxAgeMs }: Validators & { maxAgeMs?: number },
): Effect.fn.Return<Fetched, never, FeedHttp> {
  // Vimeo's thumbnails and VideoPress's files, asked of them: at most MAX_THUMBNAILS in one fetch, across all its
  // Articles (FEE-150, FEED-222). Every Article goes through, so a VideoPress video past them is left out.
  let left = MAX_THUMBNAILS;
  const articles = [];
  for (const article of articlesToStore(feed.articles)) {
    const wanted = article.blocks.filter(asks).length;
    articles.push({ ...article, ...(yield* withVideos(article, left)) });
    left -= Math.min(wanted, left);
  }
  return {
    _tag: 'Fetched',
    title: feed.title,
    siteUrl: feed.siteUrl,
    ...(feed.imageUrl === undefined ? {} : { imageUrl: feed.imageUrl }),
    ...(feed.ofOnePage ? { ofOnePage: feed.ofOnePage } : {}),
    articles,
    validators: { etag, lastModified },
    ...(maxAgeMs === undefined ? {} : { maxAgeMs }),
  };
});

/**
 * The posts a fetched page marks up as an h-feed, as a Feed's fetch (FEED-164), or null when it marks up none.
 * `freshness`: what the page's response said, when it's at hand.
 */
export const readPage = Effect.fnUntraced(function* (
  page: { body: string; url: string },
  freshness: Validators & { maxAgeMs?: number } = {},
): Effect.fn.Return<Fetched | null, never, FeedHttp> {
  const feed = yield* parseHFeed(page.body, page.url).pipe(Effect.catchTag('NotAFeed', () => Effect.succeed(null)));
  return feed ? yield* fetched(feed, freshness) : null;
});

/**
 * A fetched page read as a Feed of the links in its chosen groups (FEED-228), with the groups kept and every link of
 * them as its listing; null when none of the chosen groups is on the page.
 */
export const readLinks = Effect.fnUntraced(function* (
  page: { body: string; url: string },
  chosen: readonly string[],
): Effect.fn.Return<{ outcome: Fetched; links: string[]; listing: string[] } | null, never, FeedHttp> {
  const read = linksFeed(page.body, page.url, chosen);
  return read && { outcome: yield* fetched(read.feed, {}), links: read.links, listing: read.listing };
});

/**
 * Fetches a Feed under the fetch policy (T18), sending its validators (T19), and turns it
 * into what's stored. Every failure becomes a value: it never fails. Interrupting it aborts
 * the request still in flight (FEE-108). `hFeed`: a page whose posts are marked up as an h-feed is read as the Feed,
 * as each check of one does (FEED-164); adding reads one only when it finds no feed. `links`: the Feed is a page
 * followed by these groups of its links, read for them alone, and a page with none of them is no feed (FEED-229).
 */
export const fetchFeedEffect = Effect.fn('fetchFeed')(
  function* (url: string, validators?: Validators, { hFeed = false, links }: { hFeed?: boolean; links?: readonly string[] } = {}): Effect.fn.Return<FetchOutcome, FetchError, FeedHttp> {
    const http = yield* FeedHttp;
    const response = yield* http.get(url, validators);
    if (response._tag === 'NotModified') return response;
    if (links) {
      const listed = listedFeed(response.body, response.url, links);
      return listed ? { ...(yield* fetched(listed.feed, response)), listing: listed.listing } : { _tag: 'Failed', reason: REASONS.NotAFeed };
    }
    const feed = yield* parseFeed(response.body).pipe(Effect.catchTag('NotAFeed', () => Effect.succeed(null)));
    if (feed) return yield* fetched(feed, response);
    const page = { _tag: 'Page' as const, body: response.body, url: response.url };
    return (hFeed ? yield* readPage(page, response) : null) ?? page;
  },
  Effect.catch((error): Effect.Effect<FetchOutcome> => {
    const failed = { _tag: 'Failed' as const, reason: REASONS[error._tag] };
    if (error._tag === 'Blocked') return Effect.succeed({ ...failed, blocked: true as const });
    if (error._tag === 'RateLimited') return Effect.succeed({ ...failed, limited: error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs } });
    return Effect.succeed(failed);
  }),
);

