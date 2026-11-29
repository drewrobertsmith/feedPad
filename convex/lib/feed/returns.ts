import type { Doc } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';

const DAY = 24 * 60 * 60_000;

/** A post that ends at least this much silence from its Feed, by publish date, is a Return (FEE-156). */
export const SILENCE = DAY;
/** A Return lasts the Feed's usual gap between posts, never longer than this (FEE-156). */
export const RETURN_CAP = 14 * DAY;
/** How many of a Feed's newest posts are looked through for the silence a Return ends. */
const RETURN_SAMPLE = 51;

type Post = { publishedAt: number; storedAt: number; read: boolean };

/**
 * A Feed's live Return (FEE-156), from its posts newest first: the newest post that ends a day or more of silence,
 * or a Feed's only post. It lasts its usual gap (at most `RETURN_CAP`, all of it with no gap yet), counted from when
 * that post was stored, until any post from it onwards is Read. Null when there's none, or it has ended.
 */
export function liveReturn(newestFirst: Post[], usualGap: number | undefined, now: number): { storedAt: number } | null {
  const ends = newestFirst.findIndex((post, i) => i + 1 < newestFirst.length && post.publishedAt - newestFirst[i + 1].publishedAt >= SILENCE);
  const start = newestFirst.length === 1 ? 0 : ends;
  if (start < 0) return null;
  if (newestFirst.slice(0, start + 1).some((post) => post.read)) return null;
  const { storedAt } = newestFirst[start];
  return storedAt + Math.min(usualGap ?? RETURN_CAP, RETURN_CAP) > now ? { storedAt } : null;
}

/** A Feed's live Return, read from its newest stored Articles. Never reads its schedule (T27). */
export async function returnOf(ctx: QueryCtx, feed: Doc<'feeds'>, now: number) {
  const newest = await ctx.db
    .query('articles')
    .withIndex('by_feed_published', (q) => q.eq('feedId', feed._id))
    .order('desc')
    .take(RETURN_SAMPLE);
  const posts = newest.map((article) => ({ publishedAt: article.publishedAt, storedAt: article._creationTime, read: article.readAt !== undefined }));
  return liveReturn(posts, feed.usualGap, now);
}
