import { v } from 'convex/values';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { updateUsualGap } from './lib/feed/record';
import { ensureFetchBooked } from './lib/feed/timer';

const BATCH = 100;

/**
 * FEE-54: moves each Feed's fetch schedule off the Feed into `feedSchedules`, keeping it exactly,
 * so no Feed is fetched early or skipped. A Feed with no next check yet stays due now. Safe to
 * run more than once. Run once on each deployment: `bunx convex run migrations:moveFeedSchedules`.
 */
export const moveFeedSchedules = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('feeds').paginate({ cursor: cursor ?? null, numItems: BATCH });
    for (const feed of page.page) {
      const existing = await ctx.db
        .query('feedSchedules')
        .withIndex('by_feed', (q) => q.eq('feedId', feed._id))
        .unique();
      if (!existing) {
        await ctx.db.insert('feedSchedules', {
          feedId: feed._id,
          userId: feed.userId,
          nextFetchAt: feed.nextFetchAt ?? 0,
          lastFetchedAt: feed.lastFetchedAt,
          failures: feed.failures ?? 0,
          etag: feed.etag,
          lastModified: feed.lastModified,
        });
      }
      // Only a Feed that still has them: rewriting the rest would re-run every open chip row.
      const moved = ['nextFetchAt', 'lastFetchedAt', 'failures', 'etag', 'lastModified'] as const;
      if (moved.some((field) => feed[field] !== undefined)) {
        await ctx.db.patch(feed._id, {
          nextFetchAt: undefined,
          lastFetchedAt: undefined,
          failures: undefined,
          etag: undefined,
          lastModified: undefined,
        });
      }
    }
    // Moved Feeds are due when they were: the fetch scheduler wakes for them (FEE-55).
    await ensureFetchBooked(ctx);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.moveFeedSchedules, { cursor: page.continueCursor });
    return null;
  },
});

/**
 * FEE-62: moves each Article's page-reading state off the Article into `pageReads`, so reading
 * pages stops re-running All. `extracted` needs no row (its text is whole); `reading` becomes
 * `pending`, and each Feed with pages waiting gets a run, so none is stranded. Safe to run more
 * than once. Run once on each deployment straight after the deploy that
 * adds the table: `bunx convex run migrations:movePageReads`.
 */
export const movePageReads = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('articles').paginate({ cursor: cursor ?? null, numItems: BATCH });
    const waiting = new Set<Id<'feeds'>>();
    for (const article of page.page) {
      if (article.extraction === undefined) continue;
      // A claim made by the code before this move belongs to a run that's gone, and its lease
      // check may already have missed it: the page is simply read again.
      const state = article.extraction === 'reading' ? 'pending' : article.extraction;
      if (state === 'pending') waiting.add(article.feedId);
      if (state !== 'extracted') {
        const existing = await ctx.db
          .query('pageReads')
          .withIndex('by_article', (q) => q.eq('articleId', article._id))
          .unique();
        if (!existing) {
          await ctx.db.insert('pageReads', { articleId: article._id, feedId: article.feedId, userId: article.userId, state });
        }
      }
      await ctx.db.patch(article._id, { extraction: undefined });
    }
    // A run booked before the move may already have found nothing and stopped: book one for each
    // Feed with pages waiting, so none is stranded. A second run at once is safe (`claim` decides).
    for (const feedId of waiting) await ctx.scheduler.runAfter(0, internal.extractPages.run, { feedId });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.movePageReads, { cursor: page.continueCursor });
    return null;
  },
});

/**
 * FEE-145: reads once more every page that failed, now that pages streamed by React's server rendering can be read,
 * so Articles already shown with only their Subtitle get their full text. Each Feed with pages to read gets a run;
 * the daily page budget still applies (T24), and a page that fails again stays failed. Run once on each deployment
 * after the deploy that reads streamed pages: `bunx convex run migrations:rereadFailedPages`.
 */
export const rereadFailedPages = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('pageReads').paginate({ cursor: cursor ?? null, numItems: BATCH });
    const waiting = new Set<Id<'feeds'>>();
    for (const read of page.page) {
      if (read.state !== 'failed') continue;
      await ctx.db.patch(read._id, { state: 'pending' });
      waiting.add(read.feedId);
    }
    // A second run for a Feed already reading is safe: `claim` decides who reads each page.
    for (const feedId of waiting) await ctx.scheduler.runAfter(0, internal.extractPages.run, { feedId });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.rereadFailedPages, { cursor: page.continueCursor });
    return null;
  },
});

/** Bodies read per page of FEE-149's walk: a body can reach about 750 KB, and a mutation reads at most 16 MiB. */
const BODY_BATCH = 16;
/** Re-reads are spaced this far apart, so no site is asked for many pages at once (T24). */
const REREAD_SPACING = 2_000;

/**
 * FEE-149: reads once more the page of every Article whose body left code out, now that code is kept, and puts the
 * code in when the page gives it. Each read spends its Feed's daily page budget; a page that can't be read changes
 * nothing. Safe to run more than once. Run once on each deployment after the deploy that keeps code:
 * `bunx convex run migrations:rereadCode`.
 */
export const rereadCode = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), queued: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cursor, queued = 0 }) => {
    const page = await ctx.db.query('articleBodies').paginate({ cursor: cursor ?? null, numItems: BODY_BATCH });
    let next = queued;
    for (const body of page.page) {
      if (!body.omitted.includes('code')) continue;
      const article = await ctx.db.get(body.articleId);
      if (!article?.link) continue;
      await ctx.scheduler.runAfter(next * REREAD_SPACING, internal.extractPages.rereadCode, {
        articleId: article._id,
        feedId: article.feedId,
        link: article.link,
      });
      next++;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.rereadCode, { cursor: page.continueCursor, queued: next });
    return null;
  },
});

/**
 * FEE-153: clears every Feed's leftover Pin value, so no Feed carries Pinned (removed by D40) any more. Only a Feed
 * that has one is rewritten, so open chip rows don't re-run for the rest. The field itself goes with FEE-100. Safe to
 * run more than once. Run once on each deployment after this deploy: `bunx convex run migrations:clearPins`.
 */
export const clearPins = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('feeds').paginate({ cursor: cursor ?? null, numItems: BATCH });
    const pinned = page.page.filter((feed) => feed.pinOrder !== undefined);
    await Promise.all(pinned.map((feed) => ctx.db.patch(feed._id, { pinOrder: undefined })));
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.clearPins, { cursor: page.continueCursor });
    return null;
  },
});

/** Feeds per page of FEE-155's backfill: each reads up to 51 of its Articles. */
const GAP_BATCH = 50;

/**
 * FEE-155: gives every existing Feed its usual gap between posts, so chips sit rarest first from the start. Writes a
 * Feed only when its gap changes. Safe to run more than once. Run once on each deployment after the deploy that adds
 * it: `bunx convex run migrations:fillUsualGaps`.
 */
export const fillUsualGaps = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('feeds').paginate({ cursor: cursor ?? null, numItems: GAP_BATCH });
    await Promise.all(page.page.map((feed) => updateUsualGap(ctx, feed)));
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.fillUsualGaps, { cursor: page.continueCursor });
    return null;
  },
});
