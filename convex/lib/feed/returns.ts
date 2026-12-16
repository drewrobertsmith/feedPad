import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';

const DAY = 24 * 60 * 60_000;

/** A post that ends at least this much silence from its Feed, by publish date, is a Return (FEE-156). */
export const SILENCE = DAY;
/** A Return lasts the Feed's usual gap between posts, never longer than this (FEE-156). */
export const RETURN_CAP = 14 * DAY;
/** How many of a Feed's newest posts its usual gap and Return are judged from (FEE-155, FEE-156). */
const POST_SAMPLE = 51;

type Post = { publishedAt: number; storedAt: number; read: boolean };
/** The post a Feed's Return starts from: kept on the Feed, so the chip row never reads Articles (FEED-213). */
export type ReturnPost = { publishedAt: number; storedAt: number };

/** A Feed's newest stored Articles, newest first: what its usual gap and Return are worked out from. */
export function newestPosts(ctx: QueryCtx, feedId: Id<'feeds'>) {
  return ctx.db
    .query('articles')
    .withIndex('by_feed_published', (q) => q.eq('feedId', feedId))
    .order('desc')
    .take(POST_SAMPLE);
}

/**
 * The post a Feed's Return starts from (FEE-156), from its posts newest first: the newest post that ends a day or more
 * of silence, or a Feed's only post. None once any post from it onwards is Read. How long it lasts is `isLive`'s call.
 */
export function returnPostOf(newestFirst: Post[]): ReturnPost | null {
  const ends = newestFirst.findIndex((post, i) => i + 1 < newestFirst.length && post.publishedAt - newestFirst[i + 1].publishedAt >= SILENCE);
  const start = newestFirst.length === 1 ? 0 : ends;
  if (start < 0) return null;
  if (newestFirst.slice(0, start + 1).some((post) => post.read)) return null;
  const { publishedAt, storedAt } = newestFirst[start];
  return { publishedAt, storedAt };
}

/** A Return lasts its Feed's usual gap (at most `RETURN_CAP`, all of it with no gap yet), counted from when its post was stored. */
export function isLive({ storedAt }: ReturnPost, usualGap: number | undefined, now: number) {
  return storedAt + Math.min(usualGap ?? RETURN_CAP, RETURN_CAP) > now;
}

/** Opening this post ends its Feed's Return when it's the Return's post or newer: the posts the Return covers. */
export function endsReturn(returnPost: ReturnPost | undefined, publishedAt: number) {
  return returnPost !== undefined && publishedAt >= returnPost.publishedAt;
}

/**
 * Works a Feed's Return out again from its newest stored Articles, and writes it only when it changes: the chip row
 * reads the Feed. Run whenever its posts change (stored, or cleaned up); `newest` saves the read when the caller has it.
 */
export async function updateReturn(ctx: MutationCtx, feed: Doc<'feeds'>, newest?: Doc<'articles'>[]) {
  newest ??= await newestPosts(ctx, feed._id);
  const posts = newest.map((article) => ({ publishedAt: article.publishedAt, storedAt: article._creationTime, read: article.readAt !== undefined }));
  const returnPost = returnPostOf(posts) ?? undefined;
  const same = returnPost?.publishedAt === feed.returnPost?.publishedAt && returnPost?.storedAt === feed.returnPost?.storedAt;
  if (!same) await ctx.db.patch(feed._id, { returnPost });
}
