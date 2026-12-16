import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';

import { internalMutation, internalQuery } from './_generated/server';

/**
 * What the thumbhash runs (FEE-167, `thumbhashes.ts`, in Node) read and write: an Article's lead image still without a
 * hash, and the hash once made. Here because Node action files can hold only actions.
 */

/** A run hashes at most this many lead images, one after another, then schedules the next for the rest. */
export const HASHES_PER_RUN = 10;

/** The Article's lead image, while it has one and no hash yet; else null. */
export const leadToHash = internalQuery({
  args: { articleId: v.id('articles') },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { articleId }) => {
    const article = await ctx.db.get(articleId);
    return article?.imageUrl && !article.thumbhash ? article.imageUrl : null;
  },
});

/**
 * Stores a run's hashes together, so All re-runs once per run, not once per image (FEED-213). Each only while `imageUrl`
 * is still its Article's lead image and it has no hash.
 */
export const setThumbhashes = internalMutation({
  args: { hashes: v.array(v.object({ articleId: v.id('articles'), imageUrl: v.string(), thumbhash: v.string() })) },
  returns: v.null(),
  handler: async (ctx, { hashes }) => {
    await Promise.all(
      hashes.map(async ({ articleId, imageUrl, thumbhash }) => {
        const article = await ctx.db.get(articleId);
        if (article && article.imageUrl === imageUrl && !article.thumbhash) await ctx.db.patch(articleId, { thumbhash });
      }),
    );
    return null;
  },
});

/** A page of stored Articles, as the ids of those with a lead image and no hash, for the one-off backfill. */
export const unhashedPage = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({ articleIds: v.array(v.id('articles')), continueCursor: v.string(), isDone: v.boolean() }),
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db.query('articles').paginate(paginationOpts);
    return {
      articleIds: page.page.filter((article) => article.imageUrl && !article.thumbhash).map((article) => article._id),
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});
