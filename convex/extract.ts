import { v } from 'convex/values';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, internalQuery, type QueryCtx } from './_generated/server';
import { vBlock, vExtractOutcome, vOmittedKind } from './lib/feed/validators';
import { rateLimiter } from './rateLimits';

/** Pages read per run, one after another, so a site is never hit all at once; a backlog continues in the next run. */
export const PER_RUN = 5;
/** An Article claimed for reading this long ago, and still not stored, is given up on: the run died (T24). */
const READING_LEASE = 15 * 60_000;

/** An Article's page-reading row (FEE-62), or null once its text is whole. */
function pageRead(ctx: QueryCtx, articleId: Id<'articles'>) {
  return ctx.db
    .query('pageReads')
    .withIndex('by_article', (q) => q.eq('articleId', articleId))
    .unique();
}

/** A Feed's Articles still waiting for their page to be read (T8). None once the Feed is gone. */
export const pending = internalQuery({
  args: { feedId: v.id('feeds') },
  returns: v.array(v.object({ articleId: v.id('articles'), link: v.optional(v.string()) })),
  handler: async (ctx, { feedId }) => {
    if (!(await ctx.db.get(feedId))) return [];
    const reads = await ctx.db
      .query('pageReads')
      .withIndex('by_feed_state', (q) => q.eq('feedId', feedId).eq('state', 'pending'))
      .take(PER_RUN);
    const articles = await Promise.all(reads.map((read) => ctx.db.get(read.articleId)));
    return articles.flatMap((article) => (article ? [{ articleId: article._id, link: article.link }] : []));
  },
});

/**
 * Claims one Article for reading, so no other run reads its page too. If the claim isn't
 * settled in time (the run died mid-page), the Article falls back instead of waiting forever.
 * `gone` when it's no longer waiting. Each claim spends one of its Feed's pages for the day (T24): with none left,
 * the Article falls back at once, its page never fetched (`over-budget`). Only its page-reading row changes, never
 * the Article (FEE-62).
 */
export const claim = internalMutation({
  args: { articleId: v.id('articles') },
  returns: v.union(v.literal('claimed'), v.literal('gone'), v.literal('over-budget')),
  handler: async (ctx, { articleId }) => {
    const read = await pageRead(ctx, articleId);
    if (read?.state !== 'pending') return 'gone' as const;
    const { ok } = await rateLimiter.limit(ctx, 'pageRead', { key: read.feedId });
    if (!ok) {
      await ctx.db.patch(read._id, { state: 'failed' });
      return 'over-budget' as const;
    }
    await ctx.db.patch(read._id, { state: 'reading' });
    await ctx.scheduler.runAfter(READING_LEASE, internal.extract.expire, { articleId });
    return 'claimed' as const;
  },
});

/** Gives up on a claim that was never settled. */
export const expire = internalMutation({
  args: { articleId: v.id('articles') },
  returns: v.null(),
  handler: async (ctx, { articleId }) => {
    const read = await pageRead(ctx, articleId);
    if (read?.state === 'reading') await ctx.db.patch(read._id, { state: 'failed' });
    return null;
  },
});

/**
 * Stores what reading a claimed Article's page came to. An Article that's gone, or not claimed,
 * is left alone. The Article itself changes only when the page brings a lead image it lacked.
 */
export const record = internalMutation({
  args: { articleId: v.id('articles'), outcome: vExtractOutcome },
  returns: v.null(),
  handler: async (ctx, { articleId, outcome }) => {
    const read = await pageRead(ctx, articleId);
    const article = await ctx.db.get(articleId);
    if (!article || read?.state !== 'reading') return null;
    if (outcome._tag === 'Extracted') {
      const body = await ctx.db
        .query('articleBodies')
        .withIndex('by_article', (q) => q.eq('articleId', articleId))
        .unique();
      if (body) await ctx.db.patch(body._id, { blocks: outcome.blocks, omitted: outcome.omitted });
      // Whole now: no row is what "its text is in" looks like.
      await ctx.db.delete(read._id);
    } else {
      await ctx.db.patch(read._id, { state: 'failed' });
    }
    // The page's own image stands in when the Feed gave none, for All and for the fallback.
    if (!article.imageUrl && outcome.imageUrl) {
      await ctx.db.patch(articleId, { imageUrl: outcome.imageUrl, ...(outcome.imageSize ? { imageSize: outcome.imageSize } : {}) });
      // Its row's placeholder, made from that image (FEE-167).
      await ctx.scheduler.runAfter(0, internal.thumbhashes.make, { articleIds: [articleId] });
    }
    return null;
  },
});

/**
 * FEE-149's re-read spends one of its Feed's pages for the day (T24), as any page read does. `false` when there's
 * none left: the page isn't fetched.
 */
export const spendPage = internalMutation({
  args: { feedId: v.id('feeds') },
  returns: v.boolean(),
  handler: async (ctx, { feedId }) => (await rateLimiter.limit(ctx, 'pageRead', { key: feedId })).ok,
});

/**
 * Stores what reading a page again for its code came to (FEE-149): the body is replaced only when the page gave code
 * back and the body still left it out. Anything else changes nothing, so an Article never falls back over it.
 */
export const recordCode = internalMutation({
  args: { articleId: v.id('articles'), outcome: vExtractOutcome },
  returns: v.null(),
  handler: async (ctx, { articleId, outcome }) => {
    if (outcome._tag !== 'Extracted' || !outcome.blocks.some((block) => block.type === 'code')) return null;
    const body = await ctx.db
      .query('articleBodies')
      .withIndex('by_article', (q) => q.eq('articleId', articleId))
      .unique();
    if (body?.omitted.includes('code')) await ctx.db.patch(body._id, { blocks: outcome.blocks, omitted: outcome.omitted });
    return null;
  },
});

/**
 * What FEED-205's migration converts again for a Feed: its address, and each of `articleIds` still held, by guid and
 * link so the fetched Feed's entry can be matched (FEED-174). Null once the Feed is gone.
 */
export const reconvertTargets = internalQuery({
  args: { feedId: v.id('feeds'), articleIds: v.array(v.id('articles')) },
  returns: v.union(
    v.null(),
    v.object({
      url: v.string(),
      articles: v.array(v.object({ articleId: v.id('articles'), guid: v.string(), link: v.optional(v.string()) })),
    }),
  ),
  handler: async (ctx, { feedId, articleIds }) => {
    const feed = await ctx.db.get(feedId);
    if (!feed) return null;
    const articles = await Promise.all(articleIds.map((id) => ctx.db.get(id)));
    return {
      url: feed.url,
      articles: articles.flatMap((article) =>
        article?.feedId === feedId ? [{ articleId: article._id, guid: article.guid, ...(article.link ? { link: article.link } : {}) }] : [],
      ),
    };
  },
});

const tablesIn = (omitted: string[]) => omitted.filter((kind) => kind === 'table').length;

/**
 * Stores an Article's content converted again (FEED-205): the body is replaced only when it leaves out fewer tables
 * than the one stored, so a real data table, a page that's changed for the worse or a second run changes nothing.
 */
export const recordReconverted = internalMutation({
  args: { articleId: v.id('articles'), blocks: v.array(vBlock), omitted: v.array(vOmittedKind) },
  returns: v.null(),
  handler: async (ctx, { articleId, blocks, omitted }) => {
    const body = await ctx.db
      .query('articleBodies')
      .withIndex('by_article', (q) => q.eq('articleId', articleId))
      .unique();
    if (body && tablesIn(omitted) < tablesIn(body.omitted)) await ctx.db.patch(body._id, { blocks, omitted });
    return null;
  },
});
