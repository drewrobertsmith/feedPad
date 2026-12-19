import { v } from 'convex/values';
import { Cause, Effect } from 'effect';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, type ActionCtx } from './_generated/server';
import { DELETE_BATCH } from './lib/feed/blocks';
import { deleteArticles } from './lib/deleteArticles';
import { fetchFeedEffect, type FetchOutcome } from './lib/feed/fetch';
import { withImageSizes } from './lib/feed/sizes';
import type { FeedHttp } from './lib/feed/http';
import { ServerLayer } from './lib/feed/server';
import { heldArticle, KEEP_NEWEST, markFailing, markLimited, markWorking, RETENTION, scheduleOf, sharedLinks, storeNewArticles } from './lib/feed/record';
import { updateReturn } from './lib/feed/returns';
import { bookNextFetch, ensureFetchBooked } from './lib/feed/timer';
import { vFetchFailure, vStoredArticle, vValidators, type StoredArticle } from './lib/feed/validators';
import { feedName } from './lib/feed/name';

/** A followed page's new links whose own pages one check reads (FEED-231). */
const PAGES_A_CHECK = 10;
/** How long a Feed handed to a fetch stays out of the next tick, so a slow fetch isn't doubled. */
const LEASE = 10 * 60_000;
/** Feeds started per tick; the rest wait for the next one. */
const PER_TICK = 50;
/** A fetch that was recorded: when, and whether it counted as a failure (for a pull's log line, FEE-113). */
export type Recorded = { at: number; failed: boolean };

/** What a fetch's outcome says in its log line: never the URL, only what happened (FEE-113). */
function described(outcome: FetchOutcome): Record<string, string | number> {
  switch (outcome._tag) {
    case 'Fetched':
      return { outcome: 'fetched', articles: outcome.articles.length };
    case 'NotModified':
      return { outcome: 'not-modified' };
    case 'Page':
      return { outcome: 'failed', reason: 'page-not-feed' };
    case 'Failed':
      return outcome.limited ? { outcome: 'limited' } : { outcome: 'failed', reason: outcome.reason };
  }
}

/**
 * A fetch's Articles, the ones the Feed doesn't hold yet with their images sized (FEE-166): those it holds were sized
 * when first stored, so their images are never asked about again.
 */
export const withNewSizes = Effect.fnUntraced(function* (ctx: ActionCtx, feedId: Id<'feeds'>, articles: StoredArticle[]): Effect.fn.Return<StoredArticle[], never, FeedHttp> {
  const unheld = new Set(yield* Effect.promise(() => ctx.runQuery(internal.refresh.unheldGuids, { feedId, articles: articles.map(({ guid, link }) => ({ guid, link })) })));
  if (unheld.size === 0) return articles;
  const sized = new Map((yield* withImageSizes(articles.filter((article) => unheld.has(article.guid)))).map((article) => [article.guid, article]));
  return articles.map((article) => sized.get(article.guid) ?? article);
});

/** Fetches a Feed and records the outcome. Every outcome, failures included, is a value. */
const fetchAndRecord = Effect.fnUntraced(function* (
  ctx: ActionCtx,
  feedId: Id<'feeds'>,
  feed: { url: string; etag?: string; lastModified?: string; linkGroups?: string[] },
): Effect.fn.Return<Recorded, never, FeedHttp> {
  // A Feed at a page reads the page's h-feed (FEED-164), or its links when it follows them (FEED-229); a feed is read
  // as it always was.
  const outcome = yield* fetchFeedEffect(feed.url, { etag: feed.etag, lastModified: feed.lastModified }, { hFeed: true, links: feed.linkGroups });
  if (outcome._tag === 'Fetched') {
    const articles = yield* withNewSizes(ctx, feedId, outcome.articles);
    const now = Date.now();
    yield* Effect.promise(() => ctx.runMutation(internal.refresh.recordFetch, {
        feedId,
        now,
        siteUrl: outcome.siteUrl,
        // A page's links name no Feed: it keeps the name it was added with.
        ...(outcome.listing ? { listing: outcome.listing } : { feedTitle: outcome.title, ofOnePage: outcome.ofOnePage }),
        articles,
        maxAgeMs: outcome.maxAgeMs,
        ...outcome.validators,
      }));
    yield* Effect.logInfo('fetch').pipe(Effect.annotateLogs(described(outcome)));
    return { at: now, failed: false };
  }
  const now = Date.now();
  if (outcome._tag === 'NotModified') {
    yield* Effect.promise(() => ctx.runMutation(internal.refresh.recordNotModified, { feedId, now, maxAgeMs: outcome.maxAgeMs }));
  } else if (outcome._tag === 'Failed' && outcome.limited) {
    // The site asked feedPad to wait: not a failure, until it has asked for longer than a day (FEED-171).
    const { retryAfterMs } = outcome.limited;
    yield* Effect.promise(() => ctx.runMutation(internal.refresh.recordLimited, { feedId, now, retryAfterMs }));
  } else {
    // Failed, or a page where a feed used to be: either way the Feed isn't working, and a page is no feed.
    const reason = outcome._tag === 'Page' ? 'not-a-feed' : outcome.reason;
    yield* Effect.promise(() => ctx.runMutation(internal.refresh.recordFailure, { feedId, now, reason }));
  }
  yield* Effect.logInfo('fetch').pipe(Effect.annotateLogs(described(outcome)));
  return { at: now, failed: outcome._tag === 'Failed' || outcome._tag === 'Page' };
});

/**
 * Fetches one Feed and records what happened. Shared by the cron and pulling down. Answers when it
 * recorded the fetch (null for a Feed that's gone), so a pull can say when the "Updated" line catches up (FEE-103).
 * A defect (a bug, or a limit hit while storing) is kept apart from those outcomes: it's logged as an error, its
 * cause scrubbed of URLs by the server logger, and still recorded as a failure, so the Feed backs off instead of
 * retrying when its lease ends (Q7, Q9, FEE-110, FEE-113). Every line it logs carries the Feed's id, never its URL.
 */
export const refreshFeedEffect = Effect.fn('refreshFeed')(function* (
  ctx: ActionCtx,
  feedId: Id<'feeds'>,
): Effect.fn.Return<Recorded | null, never, FeedHttp> {
  const feed = yield* Effect.promise(() => ctx.runQuery(internal.refresh.forRefresh, { feedId }));
  if (!feed) return null;
  return yield* fetchAndRecord(ctx, feedId, feed).pipe(
    Effect.withLogSpan('fetch'),
    Effect.catchDefect((defect) =>
      Effect.logError('defect while fetching a Feed', Cause.die(defect)).pipe(
        Effect.andThen(
          Effect.promise(async () => {
            const now = Date.now();
            // An unexpected error while fetching or storing counts as unreachable (FEE-126).
            await ctx.runMutation(internal.refresh.recordFailure, { feedId, now, reason: 'unreachable' });
            return { at: now, failed: true };
          }),
        ),
      ),
    ),
    Effect.annotateLogs({ feedId }),
  );
});

/** `refreshFeedEffect` on the live network and logger, for Promise callers: when it recorded the fetch. */
export async function refreshOne(ctx: ActionCtx, feedId: Id<'feeds'>): Promise<number | null> {
  const recorded = await Effect.runPromise(refreshFeedEffect(ctx, feedId).pipe(Effect.provide(ServerLayer)));
  return recorded?.at ?? null;
}

/**
 * The guids of the fetched Articles the Feed doesn't hold yet, so only new Articles' images are sized (FEE-166).
 * Held is as storing judges it: by guid, else by link (FEED-174).
 */
export const unheldGuids = internalQuery({
  args: { feedId: v.id('feeds'), articles: v.array(v.object({ guid: v.string(), link: v.optional(v.string()) })) },
  returns: v.array(v.string()),
  handler: async (ctx, { feedId, articles }) => {
    const shared = sharedLinks(articles);
    const held = await Promise.all(articles.map((article) => heldArticle(ctx, feedId, article, shared)));
    return articles.filter((_, i) => held[i] === null).map((article) => article.guid);
  },
});

/** What a fetch needs to know about a Feed. Internal: the URL never leaves the server (Q9). */
export const forRefresh = internalQuery({
  args: { feedId: v.id('feeds') },
  returns: v.union(v.null(), v.object({ url: v.string(), ...vValidators, linkGroups: v.optional(v.array(v.string())) })),
  handler: async (ctx, { feedId }) => {
    const feed = await ctx.db.get(feedId);
    if (!feed) return null;
    const schedule = await scheduleOf(ctx, feedId);
    return { url: feed.url, etag: schedule?.etag, lastModified: schedule?.lastModified, ...(feed.linkGroups ? { linkGroups: feed.linkGroups } : {}) };
  },
});

export const recordFetch = internalMutation({
  args: {
    feedId: v.id('feeds'),
    now: v.number(),
    siteUrl: v.optional(v.string()),
    /** The feed's own title, as fetched: it may name the Feed (FEED-187). */
    feedTitle: v.optional(v.string()),
    /** The feed links to one page of its site, a profile: its title may be the person's name (FEED-181). */
    ofOnePage: v.optional(v.boolean()),
    articles: v.array(vStoredArticle),
    /** How long the feed said it stays fresh (FEED-171). */
    maxAgeMs: v.optional(v.number()),
    ...vValidators,
    /** A page followed by its links: every link of its groups on it now (FEED-229). */
    listing: v.optional(v.array(v.string())),
  },
  returns: v.null(),
  handler: async (ctx, { feedId, now, siteUrl, feedTitle, ofOnePage, articles, maxAgeMs, etag, lastModified, listing }) => {
    const feed = await ctx.db.get(feedId);
    // Gone, or a newer fetch already finished: an older result never overwrites it.
    if (!feed || ((await scheduleOf(ctx, feedId))?.lastFetchedAt ?? 0) > now) return null;
    if (siteUrl && siteUrl !== feed.siteUrl) await ctx.db.patch(feedId, { siteUrl });
    if (listing) {
      // A link is new when the page didn't list it last time and the Feed doesn't hold it: first seen dates it, wherever
      // it sits on the page (FEED-229, so T81 never applies). The listing is then what's on the page now.
      const seen = new Set((await scheduleOf(ctx, feedId))?.listing);
      await storeNewArticles(ctx, feed.userId, feedId, articles.filter(({ guid }) => !seen.has(guid)), now, { added: false, firstSeen: true, readAtMost: PAGES_A_CHECK });
    } else {
      await storeNewArticles(ctx, feed.userId, feedId, articles, now, { added: false });
    }
    await markWorking(ctx, feedId, now, { validators: { etag, lastModified }, maxAgeMs, listing });
    // A Feed named by its site may be one of its feeds, named the way pages are ("Quick Posts | The Verge", FEED-187).
    // An account's Feed named by its instance, before FEED-181, takes the person's name.
    const name = feedTitle ? feedName(feed.title, feedTitle, { ofOnePage }) : feed.title;
    if (name !== feed.title) await ctx.db.patch(feedId, { title: name });
    return null;
  },
});

export const recordNotModified = internalMutation({
  args: { feedId: v.id('feeds'), now: v.number(), maxAgeMs: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { feedId, now, maxAgeMs }) => {
    const schedule = await scheduleOf(ctx, feedId);
    if ((schedule?.lastFetchedAt ?? 0) <= now) await markWorking(ctx, feedId, now, { maxAgeMs });
    return null;
  },
});

/** A site asked feedPad to wait, `retryAfterMs` when it said how long (FEED-171). */
export const recordLimited = internalMutation({
  args: { feedId: v.id('feeds'), now: v.number(), retryAfterMs: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { feedId, now, retryAfterMs }) => {
    await markLimited(ctx, feedId, now, retryAfterMs);
    return null;
  },
});

export const recordFailure = internalMutation({
  args: { feedId: v.id('feeds'), now: v.number(), reason: vFetchFailure },
  returns: v.null(),
  handler: async (ctx, { feedId, now, reason }) => {
    await markFailing(ctx, feedId, now, reason);
    return null;
  },
});

export const refreshFeed = internalAction({
  args: { feedId: v.id('feeds') },
  returns: v.null(),
  handler: async (ctx, { feedId }) => {
    await refreshOne(ctx, feedId);
    return null;
  },
});

/**
 * The fetch scheduler's run: starts a fetch for each Feed that's due (T19), leasing it meanwhile,
 * then books its next run for when the next Feed falls due (FEE-55).
 */
export const scheduleDue = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query('feedSchedules')
      .withIndex('by_next_fetch', (q) => q.lte('nextFetchAt', now))
      .take(PER_TICK);
    await Promise.all(
      due.map(async (schedule) => {
        // The lease goes on the schedule, never the Feed, so it re-runs nothing on screen (FEE-54).
        await ctx.db.patch(schedule._id, { nextFetchAt: now + LEASE });
        await ctx.scheduler.runAfter(0, internal.refresh.refreshFeed, { feedId: schedule.feedId });
      }),
    );
    // More were due than one run starts: the soonest is still due, so the next run is now.
    await bookNextFetch(ctx);
    return null;
  },
});

/**
 * The hourly safety check (FEE-55): books the fetch scheduler again if its run was lost, so Feeds
 * can't silently stop updating. With no Feeds, or a run already waiting, it does nothing.
 */
export const ensureFetchTimer = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ensureFetchBooked(ctx);
    return null;
  },
});

/** Feeds handed to their own cleanup per run. */
const FEEDS_PER_RUN = 100;

/**
 * Deletes Articles 30 days after publication (P14), Feed by Feed: each Feed keeps its `KEEP_NEWEST`
 * newest whatever their age, so a rare writer's page is never empty (FEE-93).
 */
export const cleanup = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db.query('feeds').paginate({ cursor: args.cursor ?? null, numItems: FEEDS_PER_RUN });
    await Promise.all(page.page.map((feed) => ctx.scheduler.runAfter(0, internal.refresh.cleanupFeed, { feedId: feed._id, cursor: null })));
    // Once per run: the failure table's rows past retention (FEE-162).
    if (!args.cursor) {
      await ctx.scheduler.runAfter(0, internal.feeds.forgetAddFailures, {});
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.refresh.cleanup, { cursor: page.continueCursor });
    return null;
  },
});

/**
 * One Feed's cleanup: pages through its Articles past retention, oldest first, deleting those that
 * aren't among its newest few. Paging by cursor gets past the ones it keeps, so a page of
 * kept Articles never stalls it, and identical publish times can't keep extra.
 */
export const cleanupFeed = internalMutation({
  args: { feedId: v.id('feeds'), cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { feedId, cursor }) => {
    const newest = await ctx.db
      .query('articles')
      .withIndex('by_feed_published', (q) => q.eq('feedId', feedId))
      .order('desc')
      .take(KEEP_NEWEST);
    const keep = new Set(newest.map((article) => article._id));
    const page = await ctx.db
      .query('articles')
      .withIndex('by_feed_published', (q) => q.eq('feedId', feedId).lt('publishedAt', Date.now() - RETENTION))
      .paginate({ cursor, numItems: DELETE_BATCH });
    const gone = page.page.filter((article) => !keep.has(article._id));
    await deleteArticles(ctx, gone);
    // The posts a Return is judged from may have gone with them (FEE-156, FEED-213).
    const feed = gone.length > 0 ? await ctx.db.get(feedId) : null;
    if (feed) await updateReturn(ctx, feed);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.refresh.cleanupFeed, { feedId, cursor: page.continueCursor });
    return null;
  },
});
