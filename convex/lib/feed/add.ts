import { Cause, Effect, Option, Schema } from 'effect';

import type { Id } from '../../_generated/dataModel';
import { findFeedLinks, siteMeta, type FeedLink, type SiteMeta } from './discover';
import { fetchFeedEffect, type FetchOutcome } from './fetch';
import { commonFeedUrls } from './find';
import { FeedHttp, safeUrl } from './http';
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
  /**
   * Spends one of the User's allowance of fetching adds (T60); false when none is left. `url`, the address about to be
   * fetched, lets an add use a preview pass for it instead (FEED-209).
   */
  spendAllowance(url?: string): Promise<boolean>;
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

/** A fediverse handle as typed: `@user@host` or `user@host`, with no scheme or path (FEED-181). */
const HANDLE = /^@?([a-z0-9_.-]{1,64})@([a-z0-9.-]{1,253})$/i;

/** An account on an instance, from its handle. */
type Handle = { user: string; host: string };

/**
 * The account a typed handle names, or null when what's typed isn't one: then it's an address (FEED-181). One spelling
 * per account, lower-cased, as instances look accounts up. The host must be one the fetch policy allows (T18), so a
 * handle on a local or IP host is refused the address's way.
 */
function handleOf(typed: string): Handle | null {
  const match = HANDLE.exec(typed.trim());
  if (!match) return null;
  const host = safeUrl(`https://${match[2]}/`)?.hostname;
  return host ? { user: match[1].toLowerCase(), host } : null;
}

/** WebFinger's answer, untrusted: only its links' relations and addresses are read (RFC 7033). */
const decodeJrd = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ links: Schema.Array(Schema.Struct({ rel: Schema.String, href: Schema.optionalKey(Schema.String) })) })),
);
const PROFILE_PAGE = 'http://webfinger.net/rel/profile-page';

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
  if (!(yield* Effect.promise(() => book.spendAllowance(typed)))) return { ok: false, answer: { ok: false, reason: 'limited' } };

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
 * Finding the feed of the account a handle names (FEED-181): its instance's WebFinger gives its profile page, which is
 * then found exactly as if its address had been typed. The whole lookup is one add, spending the allowance once (T60),
 * and failures are recorded by the instance's host alone, never the handle (T9, Q9).
 */
const findByHandle = Effect.fnUntraced(function* ({ user, host }: Handle, book: Book): Effect.fn.Return<Found | Miss, never, FeedHttp> {
  const fail = (reason: Exclude<AddFeedReason, 'limited'>, recorded: AddFailure = reason): Miss => ({
    ok: false,
    answer: { ok: false, reason },
    failure: { host, reason: recorded },
  });
  if (!(yield* Effect.promise(() => book.spendAllowance()))) return { ok: false, answer: { ok: false, reason: 'limited' } };
  const http = yield* FeedHttp;
  const resource = encodeURIComponent(`acct:${user}@${host}`);
  const reply = yield* http.get(`https://${host}/.well-known/webfinger?resource=${resource}`).pipe(Effect.result);
  if (reply._tag === 'Failure') {
    switch (reply.failure._tag) {
      case 'NotFound':
        return fail('handle-not-found');
      case 'Blocked':
        return fail('unreachable', 'blocked');
      case 'InvalidUrl':
        return fail('invalid-url');
      case 'TooLarge':
        return fail('too-large');
      default:
        // Down, busy, or too slow: the instance couldn't be reached.
        return fail('unreachable');
    }
  }
  if (reply.success._tag !== 'Fetched') return fail('unreachable');
  const page = Option.flatMapNullishOr(decodeJrd(reply.success.body), (jrd) => jrd.links.find((link) => link.rel === PROFILE_PAGE)?.href);
  const profile = Option.isSome(page) && page.value.length <= MAX_URL ? safeUrl(page.value)?.href : undefined;
  if (!profile) return fail('no-feed-found');
  // The allowance is spent: the profile page is found without spending it again.
  return yield* findAt(profile, host, { ...book, spendAllowance: async () => true });
});

/**
 * Finds the feed at a typed address, as adding does (T21, T22): a feed URL, or a website's one feed link or a guessed
 * path; several links to choose from; or why not. A Feed the User already follows there is found before anything is
 * fetched. A bug is logged with the typed host only, never the URL (Q9), and answered as unreachable.
 */
export const findFeed = Effect.fn('findFeed')(function* (url: string, book: Book): Effect.fn.Return<Found | Miss, never, FeedHttp> {
  // A fediverse handle is looked up before anything is read as an address (FEED-181).
  const handle = url.length <= MAX_URL ? handleOf(url) : null;
  // One spelling per Feed: the parsed URL, its host lower-cased and its spaces trimmed.
  const typed = handle || url.length > MAX_URL ? undefined : safeUrl(withScheme(url))?.href;
  if (!handle && !typed) return { ok: false, answer: { ok: false, reason: 'invalid-url' } };
  const host = handle ? handle.host : new URL(typed!).hostname;
  return yield* (handle ? findByHandle(handle, book) : findAt(typed!, host, book)).pipe(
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

/** A found Feed named and pictured by its site (FEED-208): its homepage is read when a website didn't lead here. */
const named = Effect.fnUntraced(function* (found: Found): Effect.fn.Return<Found, never, FeedHttp> {
  const meta = found.meta ?? (yield* homepageMeta(found.outcome.siteUrl, { host: new URL(found.feedUrl).hostname }));
  return { ...found, meta };
});

/** Trying a site's feeds in turn ends this long after it starts, cancelling the one in flight (FEED-210). */
const SITE_DEADLINE = '20 seconds';

/** A site's feeds, and which of them was found (FEED-210). */
export type Site = { choices: FeedLink[]; chosen: string };
/** A Feed found to preview: one of a site's several feeds says which, and lists them all (FEED-210). */
export type FoundToPreview = Found & { site?: Site };

/**
 * The first of a site's feeds that works (FEED-210), each found as if its address had been typed but spending nothing:
 * the look-up that led here already spent the allowance (T60). One the User follows is passed over. With none that
 * works, the first's answer (already added, or why not) and only its failure, by host (T59). One that times out ends
 * the trying, as guessing does, and so does the deadline.
 */
const firstOfSite = Effect.fnUntraced(function* (choices: FeedLink[], book: Book): Effect.fn.Return<FoundToPreview | Miss, never, FeedHttp> {
  const spent: Book = { ...book, spendAllowance: async () => true };
  let first: Miss | undefined;
  const trying = Effect.gen(function* () {
    for (const choice of choices) {
      const tried = yield* findFeed(choice.url, spent);
      if (tried.ok) return { ...tried, site: { choices, chosen: choice.url } } satisfies FoundToPreview;
      first ??= tried;
      if (tried.answer.reason === 'timeout') return null;
    }
    return null;
  });
  const found = Option.getOrNull(yield* trying.pipe(Effect.timeoutOption(SITE_DEADLINE)));
  return found ?? first ?? { ok: false, answer: { ok: false, reason: 'unreachable' } };
});

/**
 * `findFeed` for a Feed to be named and pictured by its site, as previewing shows it (FEED-208). A site with several
 * feeds previews its first that works, saying which of them it is (FEED-210). Its images aren't sized: a preview shows none.
 */
export const findFeedToPreview = Effect.fn('findFeedToPreview')(function* (url: string, book: Book): Effect.fn.Return<FoundToPreview | Miss, never, FeedHttp> {
  const found = yield* findFeed(url, book);
  const chosen: FoundToPreview | Miss = !found.ok && found.answer.reason === 'choose' ? yield* firstOfSite(found.answer.choices, book) : found;
  if (!chosen.ok) return chosen;
  const { site, ...rest } = chosen;
  return { ...(yield* named(rest)), ...(site ? { site } : {}) };
});

/** `findFeed` for a new Feed, named and pictured as a preview shows it, with its images sized to keep their shape (FEE-166). */
export const findFeedToAdd = Effect.fn('findFeedToAdd')(function* (url: string, book: Book): Effect.fn.Return<Found | Miss, never, FeedHttp> {
  const found = yield* findFeed(url, book);
  return found.ok ? yield* withSizes(yield* named(found)) : found;
});
