import { v } from 'convex/values';

import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type QueryCtx } from './_generated/server';
import { requireUserId } from './lib/currentUser';
import { ownFeed } from './feeds';
import { faviconOf } from './lib/feed/face';
import { RETENTION } from './lib/feed/record';
import { type ReadingPage, vBlock, vImageSize, vOmittedKind, vReadingPage } from './lib/feed/validators';

/** All shows a User's newest Articles, up to this many: the scrolling budget's 300 (FEE-27). */
const ALL_LIMIT = 300;

type FeedFace = { title: string; faviconUrl?: string };

/** Each Feed's name and favicon. The favicon comes from its site, never its secret URL (Q9). */
async function feedFaces(ctx: QueryCtx, feedIds: Id<'feeds'>[]) {
  const ids = [...new Set(feedIds)];
  const feeds = await Promise.all(ids.map((id) => ctx.db.get(id)));
  return new Map<Id<'feeds'>, FeedFace>(
    // A Feed that's gone has no face.
    ids.flatMap((id, i) => {
      const feed = feeds[i];
      if (!feed) return [];
      const face: FeedFace = { title: feed.title };
      const faviconUrl = faviconOf(feed);
      if (faviconUrl) face.faviconUrl = faviconUrl;
      return [[id, face] as const];
    }),
  );
}

/** One Article in a list: All, a Feed's, or Saved. Never a feed URL (Q9). */
const vRow = v.object({
  id: v.id('articles'),
  /** Absent for a Saved Article whose Feed was removed (T23). */
  feedId: v.optional(v.id('feeds')),
  title: v.string(),
  subtitle: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  /** A blur of the lead image's colours, shown while it loads (FEE-167). */
  thumbhash: v.optional(v.string()),
  authors: v.optional(v.array(v.string())),
  feedTitle: v.string(),
  faviconUrl: v.optional(v.string()),
  publishedAt: v.number(),
  read: v.boolean(),
  saved: v.boolean(),
});

/** An Article as a list row, named by its Feed, or by the name it kept when its Feed went (T23). */
function rowOf(article: Doc<'articles'>, face: FeedFace | undefined) {
  return {
    id: article._id,
    ...(face ? { feedId: article.feedId } : {}),
    title: article.title,
    subtitle: article.subtitle,
    imageUrl: article.imageUrl,
    ...(article.thumbhash ? { thumbhash: article.thumbhash } : {}),
    authors: article.authors,
    feedTitle: face?.title ?? article.feedTitle ?? '',
    faviconUrl: face?.faviconUrl,
    publishedAt: article.publishedAt,
    read: article.readAt !== undefined,
    saved: article.savedAt !== undefined,
  };
}

/** A link's id as one of the signed-in User's Articles, or null (Q25). */
async function ownArticle(ctx: QueryCtx, userId: Id<'users'>, rawId: string) {
  // Convex ids are well under 64 characters; longer strings aren't worth normalising.
  const id = rawId.length <= 64 ? ctx.db.normalizeId('articles', rawId) : null;
  const article = id ? await ctx.db.get(id) : null;
  return article && article.userId === userId ? article : null;
}

/**
 * All: every Article from the signed-in User's Feeds, newest first; with `feedId`, only that
 * Feed's (P5). The id may come from a link, so any string is checked here (Q25). Never a feed URL (Q9).
 */
export const all = query({
  args: { feedId: v.optional(v.string()) },
  returns: v.array(vRow),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    let articles;
    if (args.feedId === undefined) {
      // All is what's new: the last 30 days. A Feed's kept older posts (FEE-93) show on its own page instead.
      articles = await ctx.db
        .query('articles')
        .withIndex('by_user_published', (q) => q.eq('userId', userId).gte('publishedAt', Date.now() - RETENTION))
        .order('desc')
        .take(ALL_LIMIT);
    } else {
      const feed = await ownFeed(ctx, userId, args.feedId);
      if (!feed) return [];
      articles = await ctx.db
        .query('articles')
        .withIndex('by_feed_published', (q) => q.eq('feedId', feed._id))
        .order('desc')
        .take(ALL_LIMIT);
    }
    const faces = await feedFaces(ctx, articles.map((a) => a.feedId));
    // A removed Feed's Articles are deleted in batches after it; they're never shown meanwhile.
    return articles.filter((a) => faces.has(a.feedId)).map((a) => rowOf(a, faces.get(a.feedId)));
  },
});

/**
 * One Article for the Reading view, or null when the id isn't one of the signed-in User's
 * Articles. The id comes from a link, so any string is accepted and checked here (Q25).
 */
export const get = query({
  args: { id: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      title: v.string(),
      /** Its Feed, so the Reading view's Feed name links to it (FEE-47); absent once removed (T23). */
      feedId: v.optional(v.id('feeds')),
      feedTitle: v.string(),
      publishedAt: v.number(),
      link: v.optional(v.string()),
      subtitle: v.optional(v.string()),
      imageUrl: v.optional(v.string()),
      /** The lead image's size, so it keeps its own shape (FEE-166). */
      imageSize: v.optional(vImageSize),
      authors: v.optional(v.array(v.string())),
      blocks: v.array(vBlock),
      omitted: v.array(vOmittedKind),
      /** Summary only: its page is still being read, or couldn't be (T8, Q6). Absent once the text is whole. */
      page: v.optional(vReadingPage),
      saved: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ownArticle(ctx, userId, args.id);
    if (!article) return null;
    const [feed, body] = await Promise.all([
      ctx.db.get(article.feedId),
      ctx.db
        .query('articleBodies')
        .withIndex('by_article', (q) => q.eq('articleId', article._id))
        .unique(),
    ]);
    // A removed Feed's Articles are on their way out, except those Saved (T23); a link to one opens nothing.
    if (!feed && article.savedAt === undefined) return null;
    const read = await ctx.db
      .query('pageReads')
      .withIndex('by_article', (q) => q.eq('articleId', article._id))
      .unique();
    const page = pageOf(read?.state);
    return {
      title: article.title,
      ...(feed ? { feedId: feed._id } : {}),
      feedTitle: feed?.title ?? article.feedTitle ?? '',
      publishedAt: article.publishedAt,
      link: article.link,
      subtitle: article.subtitle,
      imageUrl: article.imageUrl,
      ...(article.imageSize ? { imageSize: article.imageSize } : {}),
      authors: article.authors,
      blocks: body?.blocks ?? [],
      omitted: body?.omitted ?? [],
      ...(page ? { page } : {}),
      saved: article.savedAt !== undefined,
    };
  },
});

/** What the Reading view is told about an Article's page: nothing once its text is whole (T8). */
function pageOf(state: 'pending' | 'reading' | 'failed' | undefined): ReadingPage | undefined {
  if (state === 'pending' || state === 'reading') return 'extracting';
  if (state === 'failed') return 'unavailable';
  return undefined;
}

/** Opening an Article marks it Read (P7). Only the User's own; the first opening counts. */
export const markRead = mutation({
  args: { id: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ownArticle(ctx, userId, args.id);
    if (article && article.readAt === undefined) await ctx.db.patch(article._id, { readAt: Date.now() });
    return null;
  },
});
