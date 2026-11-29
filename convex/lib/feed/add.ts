import { Cause, Effect, Option } from 'effect';

import type { Id } from '../../_generated/dataModel';
import { findFeedLinks, siteMeta, type FeedLink, type SiteMeta } from './discover';
import { fetchFeedEffect, type FetchOutcome } from './fetch';
import { commonFeedUrls } from './find';
import { safeUrl, type FeedHttp } from './http';
import { withImageSizes } from './sizes';
import type { AddFailure, AddFeedReason } from './validators';

/**
 * Finding a Feed at a typed address (T21, T22, FEE-162, FEE-168): one Effect program, from the typed address to its
 * advertised link or a guessed path, and the homepage's name and icon. Add, New address and Shorten name run it on
 * `ServerLayer`. It never fails: a bug is logged by host and answered as unreachable.
 */

const MAX_URL = 2048;
/** Guessing ends this long after it starts, cancelling the guess in flight (FEE-162, FEE-168). */
const GUESS_DEADLINE = '20 seconds';

/** A Feed the User follows: its name and id, for "already added". */
export type Following = { title: string; feedId: Id<'feeds'> };

/** What finding a Feed asks of the User's store. The caller decides which Feed doesn't count (New address's own). */
export type Book = {
  /** The User's Feed at this address, or null. */
  followed(url: string): Promise<Following | null>;
  /** Spends one of the User's allowance of fetching adds (T60); false when none is left. */
  spendAllowance(): Promise<boolean>;
};

/** Why a typed address isn't a new Feed, as the app is answered. */
export type AddAnswer =
  | { ok: false; reason: AddFeedReason }
  | { ok: false; reason: 'choose'; choices: FeedLink[] }
  | ({ ok: false; reason: 'already-added' } & Following);

type Fetched = Extract<FetchOutcome, { _tag: 'Fetched' }>;
/** A working feed found at a typed address: its URL, the fetch that proved it, and what its site said, when read. */
export type Found = { ok: true; feedUrl: string; outcome: Fetched; meta?: SiteMeta };
/** No feed at a typed address: the answer for the app, and what the failure table records, if it's a failure (FEE-162). */
export type Miss = { ok: false; answer: AddAnswer; failure?: { host: string; reason: AddFailure } };

/** A typed address without a scheme is a website: `theverge.com` means `https://theverge.com` (T21). */
function withScheme(typed: string): string {
  const trimmed = typed.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** What a Feed's site says about itself, read from its homepage; nothing when it can't be read. */
const readHomepage = Effect.fnUntraced(function* (siteUrl: string | undefined): Effect.fn.Return<SiteMeta, never, FeedHttp> {
  if (!siteUrl) return {};
  const page = yield* fetchFeedEffect(siteUrl);
  return page._tag === 'Page' ? siteMeta(page.body, page.url) : {};
});

/**
 * `readHomepage` for adding and Shorten name: a bug is logged, by the caller's fields and `named` (a host or an id,
 * never the URL), and reads as nothing. Only the defect's line is named: routine lines, retries included, never name the
 * site (FEE-113).
 */
export const homepageMeta = Effect.fn('homepageMeta')(function* (
  siteUrl: string | undefined,
  named: Record<string, string> = {},
): Effect.fn.Return<SiteMeta, never, FeedHttp> {
  return yield* readHomepage(siteUrl).pipe(
    Effect.catchDefect((defect) =>
      Effect.logError('defect while reading a homepage', Cause.die(defect)).pipe(Effect.annotateLogs(named), Effect.as({})),
    ),
  );
});

/**
 * The first guessed address for the page at `pageUrl` that's a working feed (FEE-162), or null. Each guess keeps the
 * fetch policy (T18); one that times out ends the guessing, since the site would likely keep doing it. At the
 * deadline the guess in flight is cancelled, its request aborted, and no other starts (FEE-168).
 */
const guessFeed = Effect.fnUntraced(function* (pageUrl: string): Effect.fn.Return<{ url: string; outcome: Fetched } | null, never, FeedHttp> {
  const guessing = Effect.gen(function* () {
    for (const url of commonFeedUrls(pageUrl)) {
      const outcome = yield* fetchFeedEffect(url);
      if (outcome._tag === 'Fetched') return { url, outcome };
      if (outcome._tag === 'Failed' && outcome.reason === 'timeout') return null;
    }
    return null;
  });
  return Option.getOrNull(yield* guessing.pipe(Effect.timeoutOption(GUESS_DEADLINE)));
});

/** Finding the feed at an address already spelled one way (`typed`), failures recorded by its host alone (T9). */
const findAt = Effect.fnUntraced(function* (typed: string, host: string, book: Book): Effect.fn.Return<Found | Miss, never, FeedHttp> {
  /** The User's Feed at any of these addresses: one feed's twins in other formats count too (FEE-133). */
  const followedAt = Effect.fnUntraced(function* (...addresses: string[]) {
    for (const at of addresses) {
      const following = yield* Effect.promise(() => book.followed(at));
      if (following !== null) return { ok: false, answer: { ok: false, reason: 'already-added', ...following } } satisfies Miss;
    }
    return null;
  });
  /** A failure, recorded by the typed site's host alone (T9); a refusal is recorded as `blocked`. */
  const fail = (reason: Exclude<AddFeedReason, 'limited'>, blocked?: true): Miss => ({
    ok: false,
    answer: { ok: false, reason },
    failure: { host, reason: blocked ? 'blocked' : reason },
  });

  // Already followed at this URL: known before fetching anything.
  const following = yield* followedAt(typed);
  if (following) return following;

  // Anything past here fetches: it spends one of the User's allowance, and past it nothing is fetched or recorded (T60).
  if (!(yield* Effect.promise(() => book.spendAllowance()))) return { ok: false, answer: { ok: false, reason: 'limited' } };

  let feedUrl = typed;
  let outcome: FetchOutcome = yield* fetchFeedEffect(typed);
  let meta: SiteMeta | undefined;
  if (outcome._tag === 'Page') {
    // A web page: its feed links are its feeds, followed one level only (T21).
    const links = findFeedLinks(outcome.body, outcome.url);
    // A choice offers each feed by its address and title only.
    if (links.length > 1) return { ok: false, answer: { ok: false, reason: 'choose', choices: links.map(({ url, title }) => ({ url, title })) } };
    meta = siteMeta(outcome.body, outcome.url);
    if (links.length === 0) {
      // None advertised: a feed at a common address is still the site's (FEE-162).
      const guessed = yield* guessFeed(outcome.url);
      if (!guessed) return fail('no-feed-found');
      ({ url: feedUrl, outcome } = guessed);
      const followingGuess = yield* followedAt(feedUrl);
      if (followingGuess) return followingGuess;
    } else {
      feedUrl = links[0].url;
      const followingLink = yield* followedAt(feedUrl, ...(links[0].twins ?? []));
      if (followingLink) return followingLink;
      outcome = yield* fetchFeedEffect(feedUrl);
    }
  } else if (outcome._tag === 'Failed' && outcome.blocked) {
    // A site that refuses its page may still serve its feed (FEE-162).
    const guessed = yield* guessFeed(typed);
    if (!guessed) return fail('unreachable', true);
    ({ url: feedUrl, outcome } = guessed);
    const followingGuess = yield* followedAt(feedUrl);
    if (followingGuess) return followingGuess;
  }
  if (outcome._tag === 'Failed') return fail(outcome.reason, outcome.blocked);
  // A feed link that led to another page: links are followed one level only (T21).
  if (outcome._tag === 'Page') return fail('not-a-feed');
  // Without validators of ours, a "not modified" answer is no answer at all.
  if (outcome._tag === 'NotModified') return fail('unreachable');
  return { ok: true, feedUrl, outcome, meta };
});

/**
 * Finds the feed at a typed address, as adding does (T21, T22): a feed URL, or a website's one feed link or a guessed
 * path; several links to choose from; or why not. A Feed the User already follows there is found before anything is
 * fetched. A bug is logged with the typed host only, never the URL (Q9), and answered as unreachable.
 */
export const findFeed = Effect.fn('findFeed')(function* (url: string, book: Book): Effect.fn.Return<Found | Miss, never, FeedHttp> {
  // One spelling per Feed: the parsed URL, its host lower-cased and its spaces trimmed.
  const typed = url.length <= MAX_URL ? safeUrl(withScheme(url))?.href : undefined;
  if (!typed) return { ok: false, answer: { ok: false, reason: 'invalid-url' } };
  const host = new URL(typed).hostname;
  return yield* findAt(typed, host, book).pipe(
    Effect.catchDefect((defect) =>
      Effect.logError('defect while finding a Feed', Cause.die(defect)).pipe(
        // Only the defect's line names the site; routine lines, retries included, never do (FEE-113).
        Effect.annotateLogs({ host }),
        Effect.as<Miss>({ ok: false, answer: { ok: false, reason: 'unreachable' } }),
      ),
    ),
  );
});

/** A found Feed with its Articles' images sized, so they keep their own shape (FEE-166). Its Articles are all new to it. */
const withSizes = Effect.fnUntraced(function* (found: Found): Effect.fn.Return<Found, never, FeedHttp> {
  const articles = yield* withImageSizes(found.outcome.articles);
  return { ...found, outcome: { ...found.outcome, articles } };
});

/**
 * `findFeed` for a new Feed, named and pictured by its site: its homepage is read when a website didn't lead here, and
 * its images are sized.
 */
export const findFeedToAdd = Effect.fn('findFeedToAdd')(function* (url: string, book: Book): Effect.fn.Return<Found | Miss, never, FeedHttp> {
  const found = yield* findFeed(url, book);
  if (!found.ok) return found;
  const meta = found.meta ?? (yield* homepageMeta(found.outcome.siteUrl, { host: new URL(found.feedUrl).hostname }));
  return yield* withSizes({ ...found, meta });
});

/** `findFeed` for New address (FEE-129): the Feed keeps its name, and the Articles it gains have their images sized. */
export const findFeedToMove = Effect.fn('findFeedToMove')(function* (url: string, book: Book): Effect.fn.Return<Found | Miss, never, FeedHttp> {
  const found = yield* findFeed(url, book);
  return found.ok ? yield* withSizes(found) : found;
});
