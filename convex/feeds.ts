import { v } from 'convex/values';
import { Effect } from 'effect';

import { internal } from './_generated/api';
import { DELETE_BATCH } from './lib/feed/blocks';
import { deleteArticles } from './lib/deleteArticles';
import { MAX_FEED_NAME } from './lib/feedName';
import type { Id } from './_generated/dataModel';
import { action, internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireUserId } from './lib/currentUser';
import { findFeedLinks, siteMeta, type FeedLink, type SiteMeta } from './lib/feed/discover';
import { faviconOf, hostOf } from './lib/feed/face';
import { fetchFeed, type FetchOutcome } from './lib/feed/fetch';
import { safeUrl } from './lib/feed/http';
import { ServerLayer } from './lib/feed/server';
import { markWorking, scheduleOf, storeNewArticles } from './lib/feed/record';
import { returnOf } from './lib/feed/returns';
import { commonFeedUrls } from './lib/feed/find';
import { vAddFailure, vAddFeedReason, vFeedChoice, vFetchFailure, vStoredArticle, vValidators, type AddFailure, type AddFeedReason, type FetchFailure } from './lib/feed/validators';
import { rateLimiter } from './rateLimits';
import { refreshFeedEffect } from './refresh';

const MAX_URL = 2048;
/** Pulling down skips a Feed fetched this recently, so repeated pulls can't hammer a site. */
const PULL_GAP = 2 * 60_000;
/** Feeds one pull fetches at most. */
const PULL_LIMIT = 200;
/** Fetches one pull runs at once: each can hold a couple of megabytes while it parses. */
const PULL_CONCURRENCY = 4;

const vAddResult = v.union(
  /** Added: the new Feed, by its id, so the app can open its chip (FEE-45). */
  v.object({ ok: v.literal(true), feedId: v.id('feeds') }),
  v.object({ ok: v.literal(false), reason: vAddFeedReason }),
  v.object({ ok: v.literal(false), reason: v.literal('choose'), choices: v.array(vFeedChoice) }),
  /** A Feed the User already follows, by the same URL: the app takes them back to it, by name. */
  v.object({ ok: v.literal(false), reason: v.literal('already-added'), title: v.string(), feedId: v.id('feeds') }),
);
type AddResult =
  | { ok: true; feedId: Id<'feeds'> }
  | { ok: false; reason: AddFeedReason }
  | { ok: false; reason: 'choose'; choices: FeedLink[] }
  | { ok: false; reason: 'already-added'; title: string; feedId: Id<'feeds'> };

/** A typed address without a scheme is a website: `theverge.com` means `https://theverge.com` (T21). */
function withScheme(typed: string): string {
  const trimmed = typed.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** What a Feed's site says about itself, read from its homepage; nothing when it can't be read. */
async function homepageMeta(siteUrl: string | undefined): Promise<SiteMeta> {
  if (!siteUrl) return {};
  const page = await fetchFeed(siteUrl);
  return page._tag === 'Page' ? siteMeta(page.body, page.url) : {};
}

/**
 * Shortens a Feed named, before FEE-89, by its site's whole page title: re-reads the homepage, and when the
 * Feed's name is still exactly that title, renames it to the part before the tagline. Scheduled once per
 * Feed from a fetch (`refresh.recordFetch`); a name the site states, or the Feed's own title, is left alone.
 */
export const shortenName = internalAction({
  args: { feedId: v.id('feeds'), siteUrl: v.string() },
  returns: v.null(),
  handler: async (ctx, { feedId, siteUrl }) => {
    const meta = await homepageMeta(siteUrl);
    if (meta.pageTitle && meta.name && meta.name !== meta.pageTitle) {
      await ctx.runMutation(internal.feeds.renameFromPageTitle, { feedId, from: meta.pageTitle, to: meta.name });
    }
    return null;
  },
});

/** Renames a Feed `from` its whole page title `to` the part before the tagline, only if it still has that name. */
export const renameFromPageTitle = internalMutation({
  args: { feedId: v.id('feeds'), from: v.string(), to: v.string() },
  returns: v.null(),
  handler: async (ctx, { feedId, from, to }) => {
    const feed = await ctx.db.get(feedId);
    if (feed && feed.title === from) await ctx.db.patch(feedId, { title: to });
    return null;
  },
});

/** A working feed found at a typed address: its URL, the fetch that proved it, and what its site said, when a website led to it. */
type Found = { ok: true; feedUrl: string; outcome: Extract<FetchOutcome, { _tag: 'Fetched' }>; meta?: SiteMeta };
/** No feed at a typed address: the answer for the app, and what the failure table records, if it's a failure (FEE-162). */
type Miss = { ok: false; answer: Exclude<AddResult, { ok: true }>; failure?: { host: string; reason: AddFailure } };

/** Failure rows are kept this long, then forgotten by the daily cleanup (FEE-162). */
const FAILURE_RETENTION = 90 * 24 * 60 * 60 * 1000;

/** Guessing stops starting new guesses once it has taken this long (FEE-162). */
const GUESS_DEADLINE = 20_000;

/**
 * The first guessed address for the page at `pageUrl` that's a working feed (FEE-162), or null. Each guess keeps the
 * fetch policy (T18); one that times out ends the guessing, since the site would likely keep doing it, and no guess
 * starts after `GUESS_DEADLINE`, so a slow site can't hold an add for ten whole fetches.
 */
async function guessFeed(pageUrl: string): Promise<{ url: string; outcome: Extract<FetchOutcome, { _tag: 'Fetched' }> } | null> {
  const started = Date.now();
  for (const url of commonFeedUrls(pageUrl)) {
    if (Date.now() - started >= GUESS_DEADLINE) return null;
    const outcome = await fetchFeed(url);
    if (outcome._tag === 'Fetched') return { url, outcome };
    if (outcome._tag === 'Failed' && outcome.reason === 'timeout') return null;
  }
  return null;
}

/**
 * Finds the feed at a typed address, as adding does (T21, T22): a feed URL, or a website's one feed link; several
 * links to choose from; or why not. A Feed the User already follows at that URL is found before anything is fetched,
 * except `self`, the Feed being given a new address (FEE-129). The URL is never logged (Q9).
 */
async function findFeed(ctx: ActionCtx, userId: Id<'users'>, url: string, self?: Id<'feeds'>): Promise<Found | Miss> {
  // One spelling per Feed: the parsed URL, its host lower-cased and its spaces trimmed.
  const typed = url.length <= MAX_URL ? safeUrl(withScheme(url))?.href : undefined;
  if (!typed) return { ok: false, answer: { ok: false, reason: 'invalid-url' } };
  /** Another of the User's Feeds at any of these addresses: one feed's twins in other formats count too (FEE-133). */
  const followedOther = async (...addresses: string[]) => {
    for (const at of addresses) {
      const following = await ctx.runQuery(internal.feeds.followed, { userId, url: at });
      if (following !== null && following.feedId !== self) return following;
    }
    return null;
  };

  // Already followed at this URL: known before fetching anything.
  const following = await followedOther(typed);
  if (following !== null) return { ok: false, answer: { ok: false, reason: 'already-added', ...following } };

  /** A failure, recorded by the typed site's host alone (T9); a refusal is recorded as `blocked`. */
  const host = new URL(typed).hostname;
  const fail = (reason: Exclude<AddFeedReason, 'limited'>, blocked?: true): Miss => ({
    ok: false,
    answer: { ok: false, reason },
    failure: { host, reason: blocked ? 'blocked' : reason },
  });
  /** A guessed feed already followed counts as that Feed, like a feed link (T22). */
  const alreadyAt = async (feedUrl: string, ...twins: string[]): Promise<Miss | null> => {
    const followingAt = await followedOther(feedUrl, ...twins);
    return followingAt === null ? null : { ok: false, answer: { ok: false, reason: 'already-added', ...followingAt } };
  };

  // Anything past here fetches: it spends one of the User's allowance, and past it nothing is fetched or recorded (T60).
  if (!(await ctx.runMutation(internal.feeds.spendAddAllowance, { userId }))) return { ok: false, answer: { ok: false, reason: 'limited' } };

  let feedUrl = typed;
  let outcome: FetchOutcome = await fetchFeed(typed);
  let meta: SiteMeta | undefined;
  if (outcome._tag === 'Page') {
    // A web page: its feed links are its feeds, followed one level only (T21).
    const links = findFeedLinks(outcome.body, outcome.url);
    // A choice offers each feed by its address and title only.
    if (links.length > 1) return { ok: false, answer: { ok: false, reason: 'choose', choices: links.map(({ url, title }) => ({ url, title })) } };
    meta = siteMeta(outcome.body, outcome.url);
    if (links.length === 0) {
      // None advertised: a feed at a common address is still the site's (FEE-162).
      const guessed = await guessFeed(outcome.url);
      if (!guessed) return fail('no-feed-found');
      ({ url: feedUrl, outcome } = guessed);
      const followingGuess = await alreadyAt(feedUrl);
      if (followingGuess) return followingGuess;
    } else {
      feedUrl = links[0].url;
      const followingLink = await alreadyAt(feedUrl, ...(links[0].twins ?? []));
      if (followingLink) return followingLink;
      outcome = await fetchFeed(feedUrl);
    }
  } else if (outcome._tag === 'Failed' && outcome.blocked) {
    // A site that refuses its page may still serve its feed (FEE-162).
    const guessed = await guessFeed(typed);
    if (!guessed) return fail('unreachable', true);
    ({ url: feedUrl, outcome } = guessed);
    const followingGuess = await alreadyAt(feedUrl);
    if (followingGuess) return followingGuess;
  }
  if (outcome._tag === 'Failed') return fail(outcome.reason, outcome.blocked);
  // A feed link that led to another page: links are followed one level only (T21).
  if (outcome._tag === 'Page') return fail('not-a-feed');
  // Without validators of ours, a "not modified" answer is no answer at all.
  if (outcome._tag === 'NotModified') return fail('unreachable');
  return { ok: true, feedUrl, outcome, meta };
}

/**
 * Adds a Feed for the signed-in User: fetches it at once under the fetch policy (T18),
 * and only a working feed becomes a Feed. The URL is never logged (Q9).
 */
export const add = action({
  args: { url: v.string() },
  returns: vAddResult,
  handler: async (ctx, { url }): Promise<AddResult> => {
    const userId = await ctx.runQuery(internal.feeds.viewer, {});
    const found = await findFeed(ctx, userId, url);
    if (!found.ok) {
      if (found.failure) await ctx.runMutation(internal.feeds.recordAddFailure, found.failure);
      return found.answer;
    }
    const { feedUrl, outcome } = found;
    // A new Feed is named and pictured by its site: read from its homepage when a website didn't lead here.
    const meta = found.meta ?? (await homepageMeta(outcome.siteUrl));

    const stored = await ctx.runMutation(internal.feeds.store, {
      userId,
      url: feedUrl,
      title: meta.name ?? outcome.title,
      siteUrl: outcome.siteUrl,
      iconUrl: meta.iconUrl,
      articles: outcome.articles,
      now: Date.now(),
      ...outcome.validators,
    });
    if (stored === null) {
      // The Account was deleted while this add was fetching: nothing was stored, and no one is left
      // to tell, so the reason is a placeholder no one sees.
      return { ok: false, reason: 'unreachable' };
    }
    return stored.added ? { ok: true, feedId: stored.feedId } : { ok: false, reason: 'already-added', title: stored.title, feedId: stored.feedId };
  },
});

/**
 * New address, on a not-updating Feed's page (FEE-129): finds the feed at a typed address as adding does, then gives
 * one of the signed-in User's Feeds that address. The Feed keeps its name, icon and Articles, stores the new ones it
 * doesn't hold, and works again. Refuses another of the User's Feeds' addresses with that Feed (T22), and answers
 * not-found, with nothing fetched, for an id that isn't one of the User's Feeds (Q10). Never answers or logs an address (Q9).
 */
export const newAddress = action({
  args: { id: v.string(), url: v.string() },
  returns: v.union(vAddResult, v.object({ ok: v.literal(false), reason: v.literal('not-found') })),
  handler: async (ctx, { id, url }): Promise<AddResult | { ok: false; reason: 'not-found' }> => {
    const userId = await ctx.runQuery(internal.feeds.viewer, {});
    const feedId = await ctx.runQuery(internal.feeds.owned, { userId, id });
    if (!feedId) return { ok: false, reason: 'not-found' };
    const found = await findFeed(ctx, userId, url, feedId);
    if (!found.ok) return found.answer;
    const { feedUrl, outcome } = found;
    return ctx.runMutation(internal.feeds.moveFeed, {
      userId,
      feedId,
      url: feedUrl,
      siteUrl: outcome.siteUrl,
      articles: outcome.articles,
      now: Date.now(),
      ...outcome.validators,
    });
  },
});

/**
 * Gives a Feed its new address (FEE-129), checking again that it's still the User's and that no other of their Feeds
 * took the address meanwhile. Stores the Articles it doesn't hold, by guid, and marks it working from this fetch.
 */
export const moveFeed = internalMutation({
  args: {
    userId: v.id('users'),
    feedId: v.id('feeds'),
    url: v.string(),
    siteUrl: v.optional(v.string()),
    articles: v.array(vStoredArticle),
    now: v.number(),
    ...vValidators,
  },
  returns: v.union(vAddResult, v.object({ ok: v.literal(false), reason: v.literal('not-found') })),
  handler: async (ctx, { userId, feedId, url, siteUrl, articles, now, etag, lastModified }) => {
    const feed = await ctx.db.get(feedId);
    if (!feed || feed.userId !== userId) return { ok: false as const, reason: 'not-found' as const };
    const other = await ctx.db
      .query('feeds')
      .withIndex('by_user_url', (q) => q.eq('userId', userId).eq('url', url))
      .first();
    if (other && other._id !== feedId) return { ok: false as const, reason: 'already-added' as const, title: other.title, feedId: other._id };
    await ctx.db.patch(feedId, { url, ...(siteUrl ? { siteUrl } : {}) });
    await storeNewArticles(ctx, userId, feedId, articles, now);
    await markWorking(ctx, feedId, now, { etag, lastModified });
    return { ok: true as const, feedId };
  },
});

/**
 * Pulling down on Feeds: fetches every one of the signed-in User's Feeds now (P15). Answers with the newest
 * fetch it recorded, or null when it fetched none, so the app holds "Updating…" until its "Updated" line,
 * which reads the same fetches, has caught up (FEE-103).
 */
export const refreshAll = action({
  args: {},
  returns: v.union(v.null(), v.number()),
  handler: async (ctx): Promise<number | null> => {
    const userId = await ctx.runQuery(internal.feeds.viewer, {});
    const feedIds = await ctx.runQuery(internal.feeds.toRefresh, { userId, now: Date.now() });
    // Each Feed records its own outcome, failures and defects included, so one never stops the rest (FEE-108, FEE-110).
    const recorded = await Effect.runPromise(
      Effect.forEach(feedIds, (feedId) => refreshFeedEffect(ctx, feedId), { concurrency: PULL_CONCURRENCY }).pipe(
        Effect.map((results) => results.filter((result) => result !== null)),
        Effect.tap((results) =>
          Effect.logInfo('pull').pipe(Effect.annotateLogs({ fetched: results.length, failed: results.filter((result) => result.failed).length })),
        ),
        Effect.provide(ServerLayer),
      ),
    );
    return recorded.length > 0 ? Math.max(...recorded.map((result) => result.at)) : null;
  },
});

/**
 * Try again, on a not-updating Feed's page (FEE-128): fetches one of the signed-in User's Feeds now, recorded as a
 * scheduled fetch is, so a failure still backs off (Q7). Answers whether it works now, or not-found for an id that
 * isn't one of the User's Feeds, with nothing fetched (Q10). Not limited, like adding and pulling down (T36).
 */
export const tryAgain = action({
  args: { id: v.string() },
  returns: v.union(v.literal('working'), v.literal('failing'), v.literal('not-found')),
  handler: async (ctx, { id }): Promise<'working' | 'failing' | 'not-found'> => {
    const userId = await ctx.runQuery(internal.feeds.viewer, {});
    const feedId = await ctx.runQuery(internal.feeds.owned, { userId, id });
    if (!feedId) return 'not-found';
    const recorded = await Effect.runPromise(refreshFeedEffect(ctx, feedId).pipe(Effect.provide(ServerLayer)));
    if (!recorded) return 'not-found';
    return recorded.failed ? 'failing' : 'working';
  },
});

/** The caller's id as one of this User's Feeds, for actions; null when it isn't (Q10, Q25). */
export const owned = internalQuery({
  args: { userId: v.id('users'), id: v.string() },
  returns: v.union(v.null(), v.id('feeds')),
  handler: async (ctx, { userId, id }) => (await ownFeed(ctx, userId, id))?._id ?? null,
});

/** The signed-in User, for actions; refuses a signed-out caller (Q10). */
export const viewer = internalQuery({
  args: {},
  returns: v.id('users'),
  handler: (ctx) => requireUserId(ctx),
});

const vFollowed = v.union(v.null(), v.object({ title: v.string(), feedId: v.id('feeds') }));

/** The User's Feed at this exact URL (its name and id), or null when they don't follow it. */
export const followed = internalQuery({
  args: { userId: v.id('users'), url: v.string() },
  returns: vFollowed,
  handler: async (ctx, { userId, url }) => {
    const feed = await ctx.db
      .query('feeds')
      .withIndex('by_user_url', (q) => q.eq('userId', userId).eq('url', url))
      .first();
    return feed ? { title: feed.title, feedId: feed._id } : null;
  },
});

/**
 * When All was last brought up to date: the newest fetch across the signed-in User's Feeds, for
 * the "Updated 5 min ago" line under the Feeds title (FEE-47). Null with no Feeds, or none
 * fetched yet. It reads the schedules, so it re-runs on each check, and only it does (FEE-54).
 */
export const lastUpdated = query({
  args: {},
  returns: v.union(v.null(), v.number()),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const schedules = await ctx.db
      .query('feedSchedules')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(CHIP_LIMIT);
    const fetched = schedules.map((schedule) => schedule.lastFetchedAt ?? 0);
    const newest = Math.max(0, ...fetched);
    return newest > 0 ? newest : null;
  },
});

/** A User's Feeds that weren't fetched in the last couple of minutes. */
export const toRefresh = internalQuery({
  args: { userId: v.id('users'), now: v.number() },
  returns: v.array(v.id('feeds')),
  handler: async (ctx, { userId, now }) => {
    const schedules = await ctx.db
      .query('feedSchedules')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(PULL_LIMIT);
    return schedules.filter((schedule) => (schedule.lastFetchedAt ?? 0) <= now - PULL_GAP).map((schedule) => schedule.feedId);
  },
});

/**
 * Saves a newly fetched Feed and its Articles, unless the User already follows it (checked again
 * here, in case two adds raced). Returns the Feed followed at this URL, by name and id, with `added`
 * true when this call created it; null when the Account was deleted mid-add, and nothing was stored.
 */
export const store = internalMutation({
  args: {
    userId: v.id('users'),
    url: v.string(),
    title: v.string(),
    siteUrl: v.optional(v.string()),
    iconUrl: v.optional(v.string()),
    articles: v.array(vStoredArticle),
    now: v.number(),
    ...vValidators,
  },
  // The Feed now followed at this URL: `added` when this call created it. Null when the Account is gone.
  returns: v.union(v.null(), v.object({ title: v.string(), feedId: v.id('feeds'), added: v.boolean() })),
  handler: async (ctx, { userId, url, title, siteUrl, iconUrl, articles, now, etag, lastModified }) => {
    const existing = await ctx.db
      .query('feeds')
      .withIndex('by_user_url', (q) => q.eq('userId', userId).eq('url', url))
      .first();
    if (existing) return { title: existing.title, feedId: existing._id, added: false };
    // The Account was deleted while this add was fetching: store nothing for it (P18, Q28).
    if ((await ctx.db.get(userId)) === null) return null;
    const feedId = await ctx.db.insert('feeds', { userId, url, title, siteUrl, iconUrl });
    await storeNewArticles(ctx, userId, feedId, articles, now);
    await markWorking(ctx, feedId, now, { etag, lastModified });
    return { title, feedId, added: true };
  },
});

/** A link's or caller's id as one of the signed-in User's Feeds, or null (Q25). */
export async function ownFeed(ctx: QueryCtx, userId: Id<'users'>, rawId: string) {
  // Convex ids are well under 64 characters; longer strings aren't worth normalising.
  const feedId = rawId.length <= 64 ? ctx.db.normalizeId('feeds', rawId) : null;
  const feed = feedId ? await ctx.db.get(feedId) : null;
  return feed && feed.userId === userId ? feed : null;
}

/** The User's Pinned Feeds in their order, read straight from the Pin index. */
export function pinnedFeeds(ctx: QueryCtx, userId: Id<'users'>) {
  return ctx.db
    .query('feeds')
    .withIndex('by_user_pin', (q) => q.eq('userId', userId).gte('pinOrder', 0))
    .take(MAX_PINS + 1);
}

/** A User has at most this many Pinned Feeds (P9). */
export const MAX_PINS = 3;
/** Chips are a User's Feeds; more than this many isn't a reading list any more. */
const CHIP_LIMIT = 200;

/**
 * The chip row (P5): the signed-in User's Feeds with a live Return first, newest arrival first (FEE-156); then the
 * rest, rarest first, by their usual gap between posts (FEE-155), one with fewer than two posts counting as rarest.
 * The app never re-sorts. A leftover Pin value changes nothing (D40). Never reads `feedSchedules` (T27); never a feed URL (Q9).
 */
export const chips = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id('feeds'),
      title: v.string(),
      faviconUrl: v.optional(v.string()),
      pinned: v.boolean(),
      /** It has a live Return (FEE-156): it came back after a day or more of silence, and isn't Read yet. */
      returned: v.boolean(),
      /** Since when it has failed every try, and why (FEE-126); the app decides when that's been a day. */
      failing: v.optional(v.object({ since: v.number(), reason: vFetchFailure, siteUrl: v.optional(v.string()) })),
    }),
  ),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const feeds = await ctx.db
      .query('feeds')
      .withIndex('by_user_url', (q) => q.eq('userId', userId))
      .take(CHIP_LIMIT);
    const now = Date.now();
    const returns = await Promise.all(feeds.map((feed) => returnOf(ctx, feed, now)));
    const ranked = feeds.map((feed, i) => ({ feed, back: returns[i]?.storedAt }));
    // Returns first, newest arrival first; then quiet Feeds, rarest first. Ties keep their stored order (stable sort).
    const order = (x: (typeof ranked)[number], y: (typeof ranked)[number]) => {
      if (x.back !== undefined || y.back !== undefined) return (y.back ?? -1) - (x.back ?? -1);
      const [a, b] = [x.feed.usualGap, y.feed.usualGap];
      return a === b ? 0 : a === undefined ? -1 : b === undefined ? 1 : b - a;
    };
    return ranked.toSorted(order).map(({ feed, back }) => {
      const chip: {
        id: typeof feed._id;
        title: string;
        faviconUrl?: string;
        pinned: boolean;
        returned: boolean;
        failing?: { since: number; reason: FetchFailure; siteUrl?: string };
      } = {
        id: feed._id,
        title: feed.title,
        pinned: feed.pinOrder !== undefined,
        returned: back !== undefined,
      };
      const faviconUrl = faviconOf(feed);
      if (faviconUrl) chip.faviconUrl = faviconUrl;
      // Never the address (Q9): only since when and why.
      if (feed.status === 'failing' && feed.failingSince !== undefined && feed.failure) {
        chip.failing = { since: feed.failingSince, reason: feed.failure };
        // Its site, the public homepage, for Open site (FEE-127): only for a failing Feed, never its feed address.
        if (feed.siteUrl) chip.failing.siteUrl = feed.siteUrl;
      }
      return chip;
    });
  },
});

/** A Pin refused: a fourth Pin (P9), or a Feed that isn't the User's. */
const vPinRefused = v.object({ ok: v.literal(false), reason: v.union(v.literal('pins-full'), v.literal('not-found')) });

/**
 * Pins or unpins one of the signed-in User's Feeds (P9). A fourth Pin is refused. Unpinning says
 * where the Feed was among the Pins (`place`, from 0), so Undo can put it back there (Q35).
 */
export const setPinned = mutation({
  args: { id: v.string(), pinned: v.boolean() },
  returns: v.union(
    v.object({ ok: v.literal(true), place: v.optional(v.number()) }),
    vPinRefused,
  ),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const feed = await ownFeed(ctx, userId, args.id);
    if (!feed) return { ok: false as const, reason: 'not-found' as const };
    if (!args.pinned) {
      if (feed.pinOrder === undefined) return { ok: true as const };
      const place = (await pinnedFeeds(ctx, userId)).findIndex((f) => f._id === feed._id);
      await ctx.db.patch(feed._id, { pinOrder: undefined });
      // Past the Pin index's first few only with old, bad data: then there's no place to report.
      return place >= 0 ? { ok: true as const, place } : { ok: true as const };
    }
    if (feed.pinOrder !== undefined) return { ok: true as const };
    const pins = (await pinnedFeeds(ctx, userId)).map((f) => f.pinOrder ?? 0);
    if (pins.length >= MAX_PINS) return { ok: false as const, reason: 'pins-full' as const };
    await ctx.db.patch(feed._id, { pinOrder: Math.max(0, ...pins) + 1 });
    return { ok: true as const };
  },
});

/**
 * Undo for Unpin (Q35): Pins a Feed again at `place` among the Pins (from 0), as near as the Pins
 * now allow, and renumbers them in that order. With no place, or one that's no place, it goes last;
 * a Feed already Pinned stays put; a fourth Pin is still refused (P9). It's Pinning at a position,
 * so it gives nothing `setPinned` and `orderPins` don't already.
 */
export const restorePin = mutation({
  args: { id: v.string(), place: v.optional(v.number()) },
  returns: v.union(v.object({ ok: v.literal(true) }), vPinRefused),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const feed = await ownFeed(ctx, userId, args.id);
    if (!feed) return { ok: false as const, reason: 'not-found' as const };
    if (feed.pinOrder !== undefined) return { ok: true as const };
    const pinned = await pinnedFeeds(ctx, userId);
    if (pinned.length >= MAX_PINS) return { ok: false as const, reason: 'pins-full' as const };
    const asked = args.place;
    const place = asked !== undefined && Number.isInteger(asked) && asked >= 0 ? Math.min(asked, pinned.length) : pinned.length;
    const order = pinned.map((f) => f._id).toSpliced(place, 0, feed._id);
    await Promise.all(order.map((id, i) => ctx.db.patch(id, { pinOrder: i + 1 })));
    return { ok: true as const };
  },
});

/**
 * Manage Feeds (D13): every one of the signed-in User's Feeds, Pinned first in their order,
 * then by name. Each shows its site host, never its URL (Q9), and whether it's working (P15).
 */
export const manage = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id('feeds'),
      title: v.string(),
      faviconUrl: v.optional(v.string()),
      host: v.string(),
      pinned: v.boolean(),
      working: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const feeds = await ctx.db
      .query('feeds')
      .withIndex('by_user_url', (q) => q.eq('userId', userId))
      .take(CHIP_LIMIT);
    feeds.sort((x, y) => {
      if (x.pinOrder !== undefined || y.pinOrder !== undefined) {
        if (x.pinOrder === undefined) return 1;
        if (y.pinOrder === undefined) return -1;
        return x.pinOrder - y.pinOrder;
      }
      return x.title.localeCompare(y.title, undefined, { sensitivity: 'base' });
    });
    return feeds.map((feed) => {
      const row: {
        id: typeof feed._id;
        title: string;
        faviconUrl?: string;
        host: string;
        pinned: boolean;
        working: boolean;
      } = {
        id: feed._id,
        title: feed.title,
        host: hostOf(feed),
        pinned: feed.pinOrder !== undefined,
        working: feed.status !== 'failing',
      };
      const faviconUrl = faviconOf(feed);
      if (faviconUrl) row.faviconUrl = faviconUrl;
      return row;
    });
  },
});

/** Renames one of the signed-in User's Feeds: its chip, its Articles' Feed name, everywhere. */
export const rename = mutation({
  args: { id: v.string(), title: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({ ok: v.literal(false), reason: v.union(v.literal('invalid-name'), v.literal('not-found')) }),
  ),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const feed = await ownFeed(ctx, userId, args.id);
    if (!feed) return { ok: false as const, reason: 'not-found' as const };
    const title = args.title.replace(/\s+/g, ' ').trim();
    if (!title || title.length > MAX_FEED_NAME) return { ok: false as const, reason: 'invalid-name' as const };
    await ctx.db.patch(feed._id, { title });
    return { ok: true as const };
  },
});

/**
 * Removes one of the signed-in User's Feeds and its Articles, except those Saved (T23). The Feed
 * goes at once; its other Articles follow in batches, and All never shows them meanwhile.
 */
export const remove = mutation({
  args: { id: v.string() },
  returns: v.union(v.object({ ok: v.literal(true) }), v.object({ ok: v.literal(false), reason: v.literal('not-found') })),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const feed = await ownFeed(ctx, userId, args.id);
    if (!feed) return { ok: false as const, reason: 'not-found' as const };
    const schedule = await scheduleOf(ctx, feed._id);
    if (schedule) await ctx.db.delete(schedule._id);
    // Saved Articles stay, still named by the Feed (T23): the first page now, any more after.
    const named = await nameSavedPage(ctx, feed._id, feed.title, null);
    if (!named.isDone) {
      await ctx.scheduler.runAfter(0, internal.feeds.nameSaved, { feedId: feed._id, feedTitle: feed.title, cursor: named.continueCursor });
    }
    await ctx.db.delete(feed._id);
    // Its page budget (T24) is keyed by the Feed, so it goes with it (Q28).
    await rateLimiter.reset(ctx, 'pageRead', { key: feed._id });
    await ctx.scheduler.runAfter(0, internal.feeds.removeArticles, { feedId: feed._id });
    return { ok: true as const };
  },
});

/** Gives one page of a removed Feed's Saved Articles the Feed's name to keep (T23). */
async function nameSavedPage(ctx: MutationCtx, feedId: Id<'feeds'>, feedTitle: string, cursor: string | null) {
  const page = await ctx.db
    .query('articles')
    .withIndex('by_feed_saved', (q) => q.eq('feedId', feedId).gt('savedAt', 0))
    .paginate({ numItems: DELETE_BATCH, cursor });
  await Promise.all(page.page.map((article) => ctx.db.patch(article._id, { feedTitle })));
  return page;
}

/** Names the rest of a removed Feed's Saved Articles, a page at a time, so no removal is too big for one transaction. */
export const nameSaved = internalMutation({
  args: { feedId: v.id('feeds'), feedTitle: v.string(), cursor: v.string() },
  returns: v.null(),
  handler: async (ctx, { feedId, feedTitle, cursor }) => {
    const named = await nameSavedPage(ctx, feedId, feedTitle, cursor);
    if (!named.isDone) await ctx.scheduler.runAfter(0, internal.feeds.nameSaved, { feedId, feedTitle, cursor: named.continueCursor });
    return null;
  },
});

/**
 * Deletes a removed Feed's Articles and their bodies, a batch at a time. Saved ones stay in Saved
 * until Done (T23); `remove` already gave them the Feed's name to keep.
 */
export const removeArticles = internalMutation({
  args: { feedId: v.id('feeds') },
  returns: v.null(),
  handler: async (ctx, { feedId }) => {
    const articles = await ctx.db
      .query('articles')
      .withIndex('by_feed_saved', (q) => q.eq('feedId', feedId).eq('savedAt', undefined))
      .take(DELETE_BATCH);
    await deleteArticles(ctx, articles);
    if (articles.length === DELETE_BATCH) await ctx.scheduler.runAfter(0, internal.feeds.removeArticles, { feedId });
    return null;
  },
});

/** Sets the order of the signed-in User's Pinned Feeds: `ids` must be exactly those Feeds (P9). */
export const orderPins = mutation({
  args: { ids: v.array(v.string()) },
  returns: v.union(v.object({ ok: v.literal(true) }), v.object({ ok: v.literal(false), reason: v.literal('not-pinned') })),
  handler: async (ctx, { ids }) => {
    const userId = await requireUserId(ctx);
    const pinned = await pinnedFeeds(ctx, userId);
    const byId = new Map(pinned.map((feed) => [feed._id as string, feed]));
    const same = ids.length === pinned.length && new Set(ids).size === ids.length && ids.every((id) => byId.has(id));
    if (!same) return { ok: false as const, reason: 'not-pinned' as const };
    await Promise.all(ids.map((id, i) => ctx.db.patch(byId.get(id)!._id, { pinOrder: i + 1 })));
    return { ok: true as const };
  },
});

/** Records why a typed site couldn't become a Feed (FEE-162): its host, the reason and when; no User. */
export const recordAddFailure = internalMutation({
  args: { host: v.string(), reason: vAddFailure },
  returns: v.null(),
  handler: async (ctx, { host, reason }) => {
    await ctx.db.insert('addFailures', { host, reason, at: Date.now() });
    return null;
  },
});

/** Forgets failure rows past retention, a batch at a time (FEE-162). Run by the daily cleanup. */
export const forgetAddFailures = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query('addFailures')
      .withIndex('by_at', (q) => q.lt('at', Date.now() - FAILURE_RETENTION))
      .take(DELETE_BATCH);
    await Promise.all(old.map((row) => ctx.db.delete(row._id)));
    if (old.length === DELETE_BATCH) await ctx.scheduler.runAfter(0, internal.feeds.forgetAddFailures, {});
    return null;
  },
});

/** Spends one of the User's allowance of fetching adds (T60), shared with guessing searches; false when none is left. */
export const spendAddAllowance = internalMutation({
  args: { userId: v.id('users') },
  returns: v.boolean(),
  handler: async (ctx, { userId }) => (await rateLimiter.limit(ctx, 'guessingSearch', { key: userId })).ok,
});
