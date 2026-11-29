import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import { Effect } from 'effect';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, type ActionCtx } from './_generated/server';
import type { Block } from './lib/feed/blocks';
import type { FeedHttp } from './lib/feed/http';
import { ServerLayer } from './lib/feed/server';
import { withImageSizes } from './lib/feed/sizes';
import { vBlock } from './lib/feed/validators';

/**
 * Sizes for Articles stored before FEE-166: their lead images and body images without a width and height get one from
 * their headers, a batch of Articles at a time, one Article's images after another. Run once per deployment
 * (`npx convex run imageSizes:backfill`); it schedules its own next batch. Only missing sizes are filled.
 */

/** Articles read per batch. */
export const BACKFILL_BATCH = 25;

const vSize = v.object({ src: v.string(), width: v.number(), height: v.number() });
type Size = { src: string; width: number; height: number };

const unsized = (block: Block) => block.type === 'image' && !(block.width && block.height);

/** A page of Articles, each with its lead image if it lacks a size and its images that lack one. */
export const unsizedPage = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    articles: v.array(v.object({ articleId: v.id('articles'), imageUrl: v.optional(v.string()), blocks: v.array(vBlock) })),
    continueCursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db.query('articles').paginate(paginationOpts);
    const articles = await Promise.all(
      page.page.map(async (article) => {
        const body = await ctx.db
          .query('articleBodies')
          .withIndex('by_article', (q) => q.eq('articleId', article._id))
          .unique();
        const lead = article.imageUrl && !article.imageSize ? { imageUrl: article.imageUrl } : {};
        return { articleId: article._id, ...lead, blocks: (body?.blocks ?? []).filter(unsized) };
      }),
    );
    return { articles: articles.filter((a) => a.imageUrl || a.blocks.length > 0), continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Fills in sizes read for an Article: its lead image's, if it's still that image and still unsized, and each image in its
 * body still unsized at that address. What's stored now decides, so a body rewritten meanwhile keeps its new blocks.
 */
export const fillSizes = internalMutation({
  args: { articleId: v.id('articles'), lead: v.optional(vSize), sizes: v.array(vSize) },
  returns: v.null(),
  handler: async (ctx, { articleId, lead, sizes }) => {
    const article = await ctx.db.get(articleId);
    if (!article) return null;
    if (lead && article.imageUrl === lead.src && !article.imageSize) await ctx.db.patch(articleId, { imageSize: { width: lead.width, height: lead.height } });
    const bySrc = new Map(sizes.map((size) => [size.src, size]));
    const body = await ctx.db
      .query('articleBodies')
      .withIndex('by_article', (q) => q.eq('articleId', articleId))
      .unique();
    if (!body || !body.blocks.some((block) => unsized(block) && block.type === 'image' && bySrc.has(block.src))) return null;
    const blocks = body.blocks.map((block) => {
      const size = block.type === 'image' && unsized(block) ? bySrc.get(block.src) : undefined;
      return size ? { ...block, width: size.width, height: size.height } : block;
    });
    await ctx.db.patch(body._id, { blocks });
    return null;
  },
});

/** One batch: each Article's images read one after another, its sizes written as soon as they're read. */
const sizeBatch = Effect.fnUntraced(function* (
  ctx: ActionCtx,
  articles: { articleId: Id<'articles'>; imageUrl?: string; blocks: Block[] }[],
): Effect.fn.Return<number, never, FeedHttp> {
  let sized = 0;
  for (const { articleId, ...unsizedImages } of articles) {
    const [read] = yield* withImageSizes([unsizedImages]);
    const sizes: Size[] = read.blocks.flatMap((block) => (block.type === 'image' && block.width && block.height ? [{ src: block.src, width: block.width, height: block.height }] : []));
    const lead = read.imageUrl && read.imageSize ? { src: read.imageUrl, ...read.imageSize } : undefined;
    if (sizes.length === 0 && !lead) continue;
    sized += sizes.length + (lead ? 1 : 0);
    yield* Effect.promise(() => ctx.runMutation(internal.imageSizes.fillSizes, { articleId, sizes, ...(lead ? { lead } : {}) }));
  }
  return sized;
});

/** Sizes one batch of stored Articles' images, then schedules the next, until every Article has been seen. */
export const backfill = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.runQuery(internal.imageSizes.unsizedPage, { paginationOpts: { numItems: BACKFILL_BATCH, cursor: cursor ?? null } });
    await Effect.runPromise(
      sizeBatch(ctx, page.articles).pipe(
        // How far it got, never an address (Q9).
        Effect.flatMap((sized) => Effect.logInfo('image sizes backfilled').pipe(Effect.annotateLogs({ articles: page.articles.length, sized, done: page.isDone }))),
        Effect.provide(ServerLayer),
      ),
    );
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.imageSizes.backfill, { cursor: page.continueCursor });
    return null;
  },
});
