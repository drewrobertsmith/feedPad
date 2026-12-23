import { v, type Infer } from 'convex/values';
import { Effect } from 'effect';

import { internal } from './_generated/api';
import { DELETE_BATCH } from './lib/feed/blocks';
import { deleteArticles } from './lib/deleteArticles';
import type { Id } from './_generated/dataModel';
import { action, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireUserId } from './lib/currentUser';
import { findFeed, findFeedToAdd, findFeedToPreview, type AddAnswer, type Book, type Found, type LinkChoice, type Miss, type Site } from './lib/feed/add';
import { OFFERED_GROUPS } from './lib/feed/links';
import { faviconOf, nameOf } from './lib/feed/face';
import { feedName, feedPicture } from './lib/feed/name';
import type { FeedHttp } from './lib/feed/http';
import { ServerLayer } from './lib/feed/server';
import { markWorking, scheduleOf, storeNewArticles } from './lib/feed/record';
import { isLive } from './lib/feed/returns';
import { vAddFailure, vAddFeedReason, vFeedChoice, vFetchFailure, vStoredArticle, vValidators, type AddFailure, type AddFeedReason, type FetchFailure } from './lib/feed/validators';
import { PREVIEW_PASS_TTL, rateLimiter } from './rateLimits';
import { refreshFeedEffect, withNewSizes } from './refresh';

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
  /** A page with no feed: its groups of links, to choose which to follow (FEED-228). Names and words, never addresses (Q9). */
  v.object({
    ok: v.literal(false),
    reason: v.literal('choose-links'),
    groups: v.array(v.object({ shape: v.string(), name: v.string(), count: v.number(), samples: v.array(v.string()) })),
  }),
  /** A Feed the User already follows, by the same URL: the app takes them back to it, by name. */
  v.object({ ok: v.literal(false), reason: v.literal('already-added'), title: v.string(), feedId: v.id('feeds') }),
);
type AddResult = { ok: true; feedId: Id<'feeds'> } | AddAnswer;

/** Articles a preview shows at most (FEED-208): enough to tell it's the feed meant, not to read. */
const PREVIEW_ARTICLES = 5;

const vPreview = v.object({
  /** The feed found, which Add Feed adds, so the Feed added is the one shown. */
  feedUrl: v.string(),
  title: v.string(),
  siteUrl: v.optional(v.string()),
  iconUrl: v.optional(v.string()),
  /** Newest first: a title, or an untitled Article's first words (T75), and when it was published, if the feed said. */
  articles: v.array(v.object({ title: v.optional(v.string()), text: v.optional(v.string()), publishedAt: v.optional(v.number()) })),
});
type Preview = Infer<typeof vPreview>;

/** A found Feed's name and picture, by adding's rules (FEE-89, T76): a profile is named and pictured after its person. */
function namedFound({ outcome, meta = {} }: Found): { title: string; iconUrl?: string } {
  const linked = { ofOnePage: outcome.ofOnePage };
  const iconUrl = feedPicture(meta.name, outcome.title, { ...linked, siteIcon: meta.iconUrl, feedImage: outcome.imageUrl });
  return { title: feedName(meta.name, outcome.title, linked), ...(iconUrl ? { iconUrl } : {}) };
}

/** What a preview shows of a found Feed: its name, picture and site, and its newest Articles, undated ones last. */
function previewOf(found: Found): Preview {
  const newest = [...found.outcome.articles]
    .sort((x, y) => (y.publishedAt ?? -Infinity) - (x.publishedAt ?? -Infinity))
    .slice(0, PREVIEW_ARTICLES)
    .map(({ title, text, publishedAt }) => ({
      ...(title !== undefined ? { title } : { text }),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
    }));
  const { siteUrl } = found.outcome;
  return { feedUrl: found.feedUrl, ...namedFound(found), ...(siteUrl ? { siteUrl } : {}), articles: newest };
}

/** Failure rows are kept this long, then forgotten by the daily cleanup (FEE-162). */
const FAILURE_RETENTION = 90 * 24 * 60 * 60 * 1000;

/**
 * The User's store as finding a Feed asks it (FEE-168): `self`, the Feed being given a new address, doesn't count
 * (FEE-129). Adding and New address use the User's preview passes (FEED-209, FEED-211); a preview always spends.
 */
function bookOf(ctx: ActionCtx, userId: Id<'users'>, { self, usePasses = false }: { self?: Id<'feeds'>; usePasses?: boolean } = {}): Book {
  return {
    followed: async (url) => {
      const following = await ctx.runQuery(internal.feeds.followed, { userId, url });
      return following !== null && following.feedId !== self ? following : null;
    },
    spendAllowance: (url) => ctx.runMutation(internal.feeds.spendAddAllowance, { userId, ...(usePasses && url !== undefined ? { passUrl: url } : {}) }),
  };
}

/**
 * How a page with no feed is followed (FEED-228): with groups chosen, those of them the page offers, at most three and
 * none absurdly long, since they come from the app (Q25); otherwise the page offers its groups to choose from.
 */
function linkChoice(links: string[] | undefined): LinkChoice {
  return links ? { links: links.slice(0, OFFERED_GROUPS).filter((shape) => shape.length <= MAX_SHAPE) } : { offerLinks: true };
}
const MAX_SHAPE = 2048;

/**
 * Adds a Feed for the signed-in User: fetches it at once under the fetch policy (T18),
 * and only a working feed becomes a Feed. The URL is never logged (Q9). `links`: the groups chosen on a page with no
 * feed, which is then followed by them (FEED-228).
 */
export const add = action({
  args: { url: v.string(), links: v.optional(v.array(v.string())) },
  returns: vAddResult,
  handler: async (ctx, { url, links }): Promise<AddResult> => {
    const userId = await ctx.runQuery(internal.feeds.viewer, {});
    const found = await Effect.runPromise(findFeedToAdd(url, bookOf(ctx, userId, { usePasses: true }), linkChoice(links)).pipe(Effect.provide(ServerLayer)));
    if (!found.ok) {
      if (found.failure) await ctx.runMutation(internal.feeds.recordAddFailure, found.failure);
      return found.answer;
    }
    const { feedUrl, outcome } = found;

    const stored = await ctx.runMutation(internal.feeds.store, {
      userId,
      url: feedUrl,
      siteUrl: outcome.siteUrl,
      ...namedFound(found),
      articles: outcome.articles,
      now: Date.now(),
      maxAgeMs: outcome.maxAgeMs,
      ...outcome.validators,
      ...(found.links ? { linkGroups: found.links, listing: found.listing } : {}),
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
 * Previews the Feed at a typed address or Handle for the signed-in User (FEED-208): found exactly as adding finds it,
 * spending one of their allowance (T60), but no Feed or Article is stored. Answers adding's misses unchanged, a failure
 * recorded by its host alone (T59), or the Feed's name, picture, site and newest Articles, leaving a preview pass so
 * adding the feed found spends nothing more (FEED-209). The address is never logged (Q9).
 *
 * Given `id`, it previews a new address for that Feed (FEED-211): its own address doesn't count as followed, and an id
 * that isn't one of the User's Feeds answers not-found with nothing fetched or spent (Q10).
 */
export const preview = action({
  args: { url: v.string(), id: v.optional(v.string()), links: v.optional(v.array(v.string())) },
  returns: v.union(
    // One of a site's several feeds says which, and lists them all (FEED-210).
    v.object({ ok: v.literal(true), preview: vPreview, site: v.optional(v.object({ choices: v.array(vFeedChoice), chosen: v.string() })) }),
    ...vAddResult.members.slice(1),
    v.object({ ok: v.literal(false), reason: v.literal('not-found') }),
  ),
  handler: async (ctx, { url, id, links }): Promise<{ ok: true; preview: Preview; site?: Site } | AddAnswer | { ok: false; reason: 'not-found' }> => {
    const userId = await ctx.runQuery(internal.feeds.viewer, {});
    const self = id === undefined ? undefined : await ctx.runQuery(internal.feeds.owned, { userId, id });
    if (self === null) return { ok: false, reason: 'not-found' };
    // A new address must be a feed: only adding follows a page by its links (FEED-228). Groups chosen after they were
    // offered use the pass the offer left, so choosing spends nothing more.
    const choice = self ? {} : linkChoice(links);
    const book = bookOf(ctx, userId, { self, usePasses: choice.links !== undefined });
    const found = await Effect.runPromise(findFeedToPreview(url, book, choice).pipe(Effect.provide(ServerLayer)));
    if (!found.ok) {
      if (found.failure) await ctx.runMutation(internal.feeds.recordAddFailure, found.failure);
      if (found.pass) await ctx.runMutation(internal.feeds.grantPreviewPass, { userId, url: found.pass });
      return found.answer;
    }
    await ctx.runMutation(internal.feeds.grantPreviewPass, { userId, url: found.feedUrl });
    return { ok: true, preview: previewOf(found), ...(found.site ? { site: found.site } : {}) };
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
    // The Articles the Feed gains have their images sized; those it holds were sized when first stored (FEE-166).
    const found: Found | Miss = await Effect.runPromise(
      findFeed(url, bookOf(ctx, userId, { self: feedId, usePasses: true })).pipe(
        Effect.flatMap((result): Effect.Effect<Found | Miss, never, FeedHttp> =>
          result.ok
            ? withNewSizes(ctx, feedId, result.outcome.articles).pipe(Effect.map((articles) => ({ ...result, outcome: { ...result.outcome, articles } })))
            : Effect.succeed(result),
        ),
        Effect.provide(ServerLayer),
      ),
    );
    if (!found.ok) {
      if (found.failure) await ctx.runMutation(internal.feeds.recordAddFailure, found.failure);
      return found.answer;
    }
    const { feedUrl, outcome } = found;
    return ctx.runMutation(internal.feeds.moveFeed, {
      userId,
      feedId,
      url: feedUrl,
      siteUrl: outcome.siteUrl,
      articles: outcome.articles,
      now: Date.now(),
      maxAgeMs: outcome.maxAgeMs,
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
    /** How long the feed said it stays fresh (FEED-171). */
    maxAgeMs: v.optional(v.number()),
    ...vValidators,
  },
  returns: v.union(vAddResult, v.object({ ok: v.literal(false), reason: v.literal('not-found') })),
  handler: async (ctx, { userId, feedId, url, siteUrl, articles, now, maxAgeMs, etag, lastModified }) => {
    const feed = await ctx.db.get(feedId);
    if (!feed || feed.userId !== userId) return { ok: false as const, reason: 'not-found' as const };
    const other = await ctx.db
      .query('feeds')
      .withIndex('by_user_url', (q) => q.eq('userId', userId).eq('url', url))
      .first();
    if (other && other._id !== feedId) return { ok: false as const, reason: 'already-added' as const, title: nameOf(other), feedId: other._id };
    await ctx.db.patch(feedId, { url, ...(siteUrl ? { siteUrl } : {}) });
    await storeNewArticles(ctx, userId, feedId, articles, now, { added: false });
    await markWorking(ctx, feedId, now, { validators: { etag, lastModified }, maxAgeMs });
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
    return feed ? { title: nameOf(feed), feedId: feed._id } : null;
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
    /** How long the feed said it stays fresh (FEED-171). */
    maxAgeMs: v.optional(v.number()),
    ...vValidators,
    /** A page followed by its links: the groups chosen, and every link of them on the page (FEED-228). */
    linkGroups: v.optional(v.array(v.string())),
    listing: v.optional(v.array(v.string())),
  },
  // The Feed now followed at this URL: `added` when this call created it. Null when the Account is gone.
  returns: v.union(v.null(), v.object({ title: v.string(), feedId: v.id('feeds'), added: v.boolean() })),
  handler: async (ctx, { userId, url, title, siteUrl, iconUrl, articles, now, maxAgeMs, etag, lastModified, linkGroups, listing }) => {
    const existing = await ctx.db
      .query('feeds')
      .withIndex('by_user_url', (q) => q.eq('userId', userId).eq('url', url))
      .first();
    if (existing) return { title: nameOf(existing), feedId: existing._id, added: false };
    // The Account was deleted while this add was fetching: store nothing for it (P18, Q28).
    if ((await ctx.db.get(userId)) === null) return null;
    const feedId = await ctx.db.insert('feeds', { userId, url, title, siteUrl, iconUrl, ...(linkGroups ? { linkGroups } : {}) });
    await storeNewArticles(ctx, userId, feedId, articles, now, { added: true });
    await markWorking(ctx, feedId, now, { validators: { etag, lastModified }, maxAgeMs, listing });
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
    // Each Return is kept on its Feed (FEED-213): the chip row reads no Articles, so storing or opening one re-runs it only when a Return changes.
    const ranked = feeds.map((feed) => ({ feed, back: feed.returnPost && isLive(feed.returnPost, feed.usualGap, now) ? feed.returnPost.storedAt : undefined }));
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
        returned: boolean;
        failing?: { since: number; reason: FetchFailure; siteUrl?: string };
      } = {
        id: feed._id,
        title: nameOf(feed),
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

/** The longest name a User can give a Feed; the app's field stops there too. */
const MAX_NAME = 100;

/**
 * Names one of the signed-in User's Feeds (D79): its chip, its Articles, everywhere. An empty name, or its site's own,
 * gives it back its site's name, which its fetches keep up to date (T68).
 */
export const rename = mutation({
  args: { id: v.string(), name: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true) }),
    v.object({ ok: v.literal(false), reason: v.union(v.literal('not-found'), v.literal('invalid-name')) }),
  ),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const feed = await ownFeed(ctx, userId, args.id);
    if (!feed) return { ok: false as const, reason: 'not-found' as const };
    const name = args.name.replace(/\s+/g, ' ').trim();
    if (name.length > MAX_NAME) return { ok: false as const, reason: 'invalid-name' as const };
    await ctx.db.patch(feed._id, { givenName: name === '' || name === feed.title ? undefined : name });
    return { ok: true as const };
  },
});

/**
 * Removes one of the signed-in User's Feeds and all its Articles (D41). The Feed goes at once; its
 * Articles follow in batches, and All never shows them meanwhile.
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
    // Its pace goes with it (FEED-212, Q28).
    const pace = await ctx.db
      .query('feedPaces')
      .withIndex('by_feed', (q) => q.eq('feedId', feed._id))
      .unique();
    if (pace) await ctx.db.delete(pace._id);
    await ctx.db.delete(feed._id);
    // Its page budget (T24) is keyed by the Feed, so it goes with it (Q28).
    await rateLimiter.reset(ctx, 'pageRead', { key: feed._id });
    await ctx.scheduler.runAfter(0, internal.feeds.removeArticles, { feedId: feed._id });
    return { ok: true as const };
  },
});

/** Deletes a removed Feed's Articles and their bodies, a batch at a time. */
export const removeArticles = internalMutation({
  args: { feedId: v.id('feeds') },
  returns: v.null(),
  handler: async (ctx, { feedId }) => {
    const articles = await ctx.db
      .query('articles')
      .withIndex('by_feed_published', (q) => q.eq('feedId', feedId))
      .take(DELETE_BATCH);
    await deleteArticles(ctx, articles);
    if (articles.length === DELETE_BATCH) await ctx.scheduler.runAfter(0, internal.feeds.removeArticles, { feedId });
    return null;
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

/**
 * Spends one of the User's allowance of fetching adds (T60), shared with guessing searches; false when none is left.
 * Given `passUrl`, the User's live preview pass for that feed URL is used up instead, spending nothing (FEED-209).
 */
export const spendAddAllowance = internalMutation({
  args: { userId: v.id('users'), passUrl: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { userId, passUrl }) => {
    if (passUrl !== undefined) {
      const pass = await ctx.db
        .query('previewPasses')
        .withIndex('by_user_url', (q) => q.eq('userId', userId).eq('url', passUrl))
        .first();
      if (pass && pass.expiresAt > Date.now()) {
        await ctx.db.delete(pass._id);
        return true;
      }
    }
    return (await rateLimiter.limit(ctx, 'guessingSearch', { key: userId })).ok;
  },
});

/**
 * Leaves the User a preview pass for a feed URL they just previewed (FEED-209), replacing any they had for it, and
 * books its forgetting for when it expires.
 */
export const grantPreviewPass = internalMutation({
  args: { userId: v.id('users'), url: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, url }) => {
    const old = await ctx.db
      .query('previewPasses')
      .withIndex('by_user_url', (q) => q.eq('userId', userId).eq('url', url))
      .collect();
    await Promise.all(old.map((pass) => ctx.db.delete(pass._id)));
    const passId = await ctx.db.insert('previewPasses', { userId, url, expiresAt: Date.now() + PREVIEW_PASS_TTL });
    await ctx.scheduler.runAfter(PREVIEW_PASS_TTL, internal.feeds.forgetPreviewPass, { passId });
    return null;
  },
});

/** Forgets a preview pass once it expires (FEED-209); one already used, replaced or deleted with its Account is gone. */
export const forgetPreviewPass = internalMutation({
  args: { passId: v.id('previewPasses') },
  returns: v.null(),
  handler: async (ctx, { passId }) => {
    if (await ctx.db.get(passId)) await ctx.db.delete(passId);
    return null;
  },
});
