import { Effect } from 'effect';

import type { FetchError } from './errors';
import { FeedHttp, type Validators } from './http';
import { parseFeed } from './parse';
import { MAX_THUMBNAILS, wantsThumbnail, withVideoThumbnails } from './thumbnails';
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
    }
  | { _tag: 'NotModified'; maxAgeMs?: number }
  /** A web page, not a feed: its HTML and the address it was finally read from (T21). */
  | { _tag: 'Page'; body: string; url: string }
  /**
   * `blocked`: the site refused feedPad; the app is told it's unreachable, the failure table that it was blocked (FEE-162).
   * `limited`: the site said "slow down", with how long its Retry-After asked to wait, when it said (FEED-171).
   */
  | { _tag: 'Failed'; reason: FetchFailure; blocked?: true; limited?: { retryAfterMs?: number } };

/**
 * Fetches a Feed under the fetch policy (T18), sending its validators (T19), and turns it
 * into what's stored. Every failure becomes a value: it never fails. Interrupting it aborts
 * the request still in flight (FEE-108).
 */
export const fetchFeedEffect = Effect.fn('fetchFeed')(
  function* (url: string, validators?: Validators): Effect.fn.Return<FetchOutcome, FetchError, FeedHttp> {
    const http = yield* FeedHttp;
    const response = yield* http.get(url, validators);
    if (response._tag === 'NotModified') return response;
    const feed = yield* parseFeed(response.body).pipe(Effect.catchTag('NotAFeed', () => Effect.succeed(null)));
    if (!feed) return { _tag: 'Page', body: response.body, url: response.url };
    const { etag, lastModified, maxAgeMs } = response;
    // Vimeo's thumbnails, asked of Vimeo: at most MAX_THUMBNAILS in one fetch, across all its Articles (FEE-150).
    let left = MAX_THUMBNAILS;
    const articles: ReturnType<typeof articlesToStore> = [];
    for (const article of articlesToStore(feed.articles)) {
      const wanted = article.blocks.filter(wantsThumbnail).length;
      if (wanted === 0 || left === 0) {
        articles.push(article);
        continue;
      }
      articles.push({ ...article, blocks: yield* withVideoThumbnails(article.blocks, left) });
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
  },
  Effect.catch((error): Effect.Effect<FetchOutcome> => {
    const failed = { _tag: 'Failed' as const, reason: REASONS[error._tag] };
    if (error._tag === 'Blocked') return Effect.succeed({ ...failed, blocked: true as const });
    if (error._tag === 'RateLimited') return Effect.succeed({ ...failed, limited: error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs } });
    return Effect.succeed(failed);
  }),
);

