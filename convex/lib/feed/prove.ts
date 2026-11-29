import { Effect } from 'effect';

import { findFeedLinks, siteMeta } from './discover';
import { siteHost } from './face';
import { fetchFeedEffect, type FetchOutcome } from './fetch';
import { commonFeedUrls, looksParked, nameMatch } from './find';
import type { FeedHttp } from './http';

/** A Feed proven for a typed name: a real site of that name, with a feed that parses (FEE-80). */
export type Proven = {
  url: string;
  name: string;
  /** The site's host as shown, without `www.`. */
  host: string;
  siteUrl: string;
  iconUrl?: string;
  source: 'declared' | 'common-path';
};

/** A homepage declaring several feeds is proven by its first that parses, trying this many. */
const DECLARED_TRIES = 3;

/**
 * A search's fetch budget: at most `fetches` fetches started. Every fetch goes through
 * `fetchFeedEffect`, so each keeps the fetch policy (T18): https, 10 seconds, 2 MB, three
 * redirects, no private addresses. The search's deadline is the search's own (FEE-109).
 */
export class Budget {
  #left: number;
  #used = 0;

  constructor(fetches: number) {
    this.#left = fetches;
  }

  /** Fetches started so far, for the search's log line (FEE-113). */
  get used(): number {
    return this.#used;
  }

  fetch(url: string): Effect.Effect<FetchOutcome, never, FeedHttp> {
    return Effect.suspend(() => {
      if (this.#left <= 0) return Effect.succeed({ _tag: 'Failed', reason: 'timeout' } as const);
      this.#left--;
      this.#used++;
      return fetchFeedEffect(url);
    });
  }
}

/**
 * Proves a guessed host for a typed name, or null: its homepage answers (after redirects, and not
 * at a site already tried in this search), isn't parked, names itself like what was typed, and
 * has a feed that parses, declared by the page or else at a common address.
 */
export const proveSite = Effect.fn('proveSite')(function* (
  host: string,
  typed: string,
  budget: Budget,
  tried: Set<string>,
): Effect.fn.Return<Proven | null, never, FeedHttp> {
  const page = yield* budget.fetch(`https://${host}/`);
  if (page._tag !== 'Page') return null;
  const site = new URL(page.url);
  const shown = siteHost(site.href);
  // Candidates that land on one site collapse into one.
  if (tried.has(shown)) return null;
  tried.add(shown);

  const links = findFeedLinks(page.body, page.url);
  if (looksParked(page.body, page.url, links.length > 0)) return null;
  const meta = siteMeta(page.body, page.url);
  if (!meta.name || nameMatch(typed, meta.name) === 0) return null;

  const tries =
    links.length > 0
      ? links.slice(0, DECLARED_TRIES).map((link) => ({ url: link.url, source: 'declared' as const }))
      : commonFeedUrls(site.origin).map((url) => ({ url, source: 'common-path' as const }));
  for (const attempt of tries) {
    const outcome = yield* budget.fetch(attempt.url);
    if (outcome._tag !== 'Fetched') continue;
    const proven: Proven = { url: attempt.url, name: meta.name, host: shown, siteUrl: site.origin, source: attempt.source };
    if (meta.iconUrl) proven.iconUrl = meta.iconUrl;
    return proven;
  }
  return null;
});
