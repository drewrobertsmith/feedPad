'use node';

import { v } from 'convex/values';
import { Effect, Layer } from 'effect';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalAction, type ActionCtx } from './_generated/server';
import type { ImageDecoder } from './lib/feed/decoder';
import { ImageDecoderLive } from './lib/feed/decoderLive';
import type { FeedHttp } from './lib/feed/http';
import { ServerLayer } from './lib/feed/server';
import { thumbhashOf } from './lib/feed/thumbhash';
import { HASHES_PER_RUN } from './thumbhashStore';

/**
 * Thumbhashes for lead images (FEE-167), made in Convex's Node runtime, where sharp runs: scheduled when Articles with a
 * lead image are stored, and once over every stored Article by `backfill`. One image after another, at most
 * `HASHES_PER_RUN` a run; an image that can't be read, believed or decoded gets no hash, and its row looks as before.
 */

const Live = Layer.mergeAll(ServerLayer, ImageDecoderLive);

/**
 * Hashes these Articles' lead images, one after another, and stores them together (FEED-213); how many got a hash.
 * Logs counts, never an address (Q9).
 */
const hashLeads = Effect.fnUntraced(function* (ctx: ActionCtx, articleIds: Id<'articles'>[]): Effect.fn.Return<number, never, FeedHttp | ImageDecoder> {
  const hashes: { articleId: Id<'articles'>; imageUrl: string; thumbhash: string }[] = [];
  for (const articleId of articleIds) {
    const imageUrl = yield* Effect.promise(() => ctx.runQuery(internal.thumbhashStore.leadToHash, { articleId }));
    if (!imageUrl) continue;
    const thumbhash = yield* thumbhashOf(imageUrl);
    if (thumbhash) hashes.push({ articleId, imageUrl, thumbhash });
  }
  if (hashes.length > 0) yield* Effect.promise(() => ctx.runMutation(internal.thumbhashStore.setThumbhashes, { hashes }));
  yield* Effect.logInfo('thumbhashes').pipe(Effect.annotateLogs({ asked: articleIds.length, hashed: hashes.length }));
  return hashes.length;
});

/** Hashes the first `HASHES_PER_RUN` of these Articles' lead images, and schedules a run for the rest. */
export const make = internalAction({
  args: { articleIds: v.array(v.id('articles')) },
  returns: v.null(),
  handler: async (ctx, { articleIds }) => {
    // The rest are booked first, so a run that fails can't drop them.
    const rest = articleIds.slice(HASHES_PER_RUN);
    if (rest.length > 0) await ctx.scheduler.runAfter(0, internal.thumbhashes.make, { articleIds: rest });
    await Effect.runPromise(hashLeads(ctx, articleIds.slice(0, HASHES_PER_RUN)).pipe(Effect.provide(Live)));
    return null;
  },
});

/** Hashes stored Articles' lead images, a page at a time, each page after the last (`npx convex run thumbhashes:backfill`). */
export const backfill = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.runQuery(internal.thumbhashStore.unhashedPage, { paginationOpts: { numItems: HASHES_PER_RUN, cursor: cursor ?? null } });
    await Effect.runPromise(hashLeads(ctx, page.articleIds).pipe(Effect.provide(Live)));
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.thumbhashes.backfill, { cursor: page.continueCursor });
    return null;
  },
});
