import { v } from 'convex/values';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { updateUsualGap } from './lib/feed/record';

const BATCH = 100;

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

/**
 * FEED-205: converts again every Article stored with a table left out, now that a table laying out a page (as emails
 * do) is read and what a page hides is dropped. Only blocks are stored, so each Feed holding one is fetched again,
 * spaced apart; see `extractPages.reconvertTables`. Safe to run more than once. Run once on dev after the deploy that
 * reads layout tables, then delete it with its test: `bunx convex run migrations:reconvertTables`.
 */
export const reconvertTables = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), queued: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cursor, queued = 0 }) => {
    const page = await ctx.db.query('articleBodies').paginate({ cursor: cursor ?? null, numItems: BODY_BATCH });
    const articles = await Promise.all(page.page.filter((body) => body.omitted.includes('table')).map((body) => ctx.db.get(body.articleId)));
    const byFeed = new Map<Id<'feeds'>, Id<'articles'>[]>();
    for (const article of articles) if (article) byFeed.set(article.feedId, [...(byFeed.get(article.feedId) ?? []), article._id]);
    // Each Feed is fetched once per page of bodies, spaced apart, so no site is asked twice at once (T24).
    await Promise.all(
      [...byFeed].map(([feedId, articleIds], i) =>
        ctx.scheduler.runAfter((queued + i) * REREAD_SPACING, internal.extractPages.reconvertTables, { feedId, articleIds }),
      ),
    );
    const next = queued + byFeed.size;
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.reconvertTables, { cursor: page.continueCursor, queued: next });
    return null;
  },
});
