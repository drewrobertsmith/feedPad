import { v } from 'convex/values';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, internalQuery } from './_generated/server';
import { deleteArticles } from './lib/deleteArticles';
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

/**
 * FEED-100: drops what Pinned and Saved left in the database when they left the app (D40, D41), so the schema can stop
 * describing it. Every Feed's Pin value goes; every Article's Saved mark and kept Feed name go, and a Saved Article
 * whose Feed was removed goes with its body and page read; every catalog entry goes (FEE-98). Safe to run more than
 * once. Run once on the dev deployment (prod has never been deployed), check `migrations:pinAndSavedLeft` reports
 * nothing left, then deploy the schema without them: `bunx convex run migrations:dropPinAndSaved`.
 */
export const dropPinAndSaved = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(0, internal.migrations.dropPins, { cursor: null });
    await ctx.scheduler.runAfter(0, internal.migrations.dropSaved, { cursor: null });
    await ctx.scheduler.runAfter(0, internal.migrations.dropCatalog, {});
    return null;
  },
});

/** One page of Feeds at a time: clears each leftover Pin value. */
export const dropPins = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('feeds').paginate({ cursor, numItems: BATCH });
    const pinned = page.page.filter((feed) => feed.pinOrder !== undefined);
    await Promise.all(pinned.map((feed) => ctx.db.patch(feed._id, { pinOrder: undefined })));
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.dropPins, { cursor: page.continueCursor });
    return null;
  },
});

/**
 * One page of Articles at a time: an Article whose Feed is gone, kept only because it was Saved (T23), is deleted with
 * its body and page read; any other loses its Saved mark and kept Feed name.
 */
export const dropSaved = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query('articles').paginate({ cursor, numItems: BATCH });
    const feedIds = [...new Set(page.page.map((article) => article.feedId))];
    const feeds = await Promise.all(feedIds.map((id) => ctx.db.get(id)));
    const gone = new Set(feedIds.filter((_, i) => feeds[i] === null));
    await deleteArticles(
      ctx,
      page.page.filter((article) => gone.has(article.feedId)),
    );
    const marked = page.page.filter((article) => !gone.has(article.feedId) && (article.savedAt !== undefined || article.feedTitle !== undefined));
    await Promise.all(marked.map((article) => ctx.db.patch(article._id, { savedAt: undefined, feedTitle: undefined })));
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.dropSaved, { cursor: page.continueCursor });
    return null;
  },
});

/** A batch of catalog entries at a time, until none are left. */
export const dropCatalog = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const entries = await ctx.db.query('feedCatalog').take(BATCH);
    await Promise.all(entries.map((entry) => ctx.db.delete(entry._id)));
    if (entries.length === BATCH) await ctx.scheduler.runAfter(0, internal.migrations.dropCatalog, {});
    return null;
  },
});

/** How much of Pinned, Saved and the catalog is left, up to `BATCH` of each: all 0 once `dropPinAndSaved` is done. */
export const pinAndSavedLeft = internalQuery({
  args: {},
  returns: v.object({ pins: v.number(), saved: v.number(), catalog: v.number() }),
  handler: async (ctx) => {
    const feeds = await ctx.db.query('feeds').take(1000);
    const saved = await ctx.db
      .query('articles')
      .withIndex('by_saved_published', (q) => q.gt('savedAt', 0))
      .take(BATCH);
    const catalog = await ctx.db.query('feedCatalog').take(BATCH);
    return { pins: feeds.filter((feed) => feed.pinOrder !== undefined).length, saved: saved.length, catalog: catalog.length };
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
