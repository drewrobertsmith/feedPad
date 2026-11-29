import { Effect } from 'effect';

import type { FetchError } from './errors';
import { FeedHttp, type Validators } from './http';
import { parseFeed } from './parse';
import { MAX_THUMBNAILS, wantsThumbnail, withVideoThumbnails } from './thumbnails';
import { ServerLayer } from './server';
import { articlesToStore } from './store';
import type { FetchFailure, StoredArticle } from './validators';

export type { FetchFailure };



/** The one place a fetch's typed failure becomes the reason the app shows (T44). */
export const REASONS = {
  InvalidUrl: 'invalid-url',
  Unreachable: 'unreachable',
  Blocked: 'unreachable',
  Timeout: 'timeout',
  TooLarge: 'too-large',
  NotAFeed: 'not-a-feed',
} as const satisfies Record<string, FetchFailure>;

export type FetchOutcome =
  | { _tag: 'Fetched'; title: string; siteUrl?: string; articles: StoredArticle[]; validators: Validators }
  | { _tag: 'NotModified' }
  /** A web page, not a feed: its HTML and the address it was finally read from (T21). */
  | { _tag: 'Page'; body: string; url: string }
  /** `blocked`: the site refused feedSmith; the app is told it's unreachable, the failure table that it was blocked (FEE-162). */
  | { _tag: 'Failed'; reason: FetchFailure; blocked?: true };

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
    const feed = yield* parseFeed(response.body, Date.now()).pipe(Effect.catchTag('NotAFeed', () => Effect.succeed(null)));
    if (!feed) return { _tag: 'Page', body: response.body, url: response.url };
    const { etag, lastModified } = response;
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
      articles,
      validators: { etag, lastModified },
    };
  },
  Effect.catch((error) =>
    Effect.succeed(
      error._tag === 'Blocked'
        ? { _tag: 'Failed' as const, reason: REASONS[error._tag], blocked: true as const }
        : { _tag: 'Failed' as const, reason: REASONS[error._tag] },
    ),
  ),
);

/** `fetchFeedEffect` on the live network and logger, for Promise callers. */
export function fetchFeed(url: string, validators?: Validators): Promise<FetchOutcome> {
  return Effect.runPromise(fetchFeedEffect(url, validators).pipe(Effect.provide(ServerLayer)));
}
