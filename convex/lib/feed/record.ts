import { internal } from '../../_generated/api';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import { newestPosts, updateReturn } from './returns';
import type { Validators } from './http';
import { afterLimit, backoff, LONGEST_WAIT, nextCheckIn, PACE_WINDOW, withMaxAge } from './pace';
import { bringFetchForward } from './timer';
import type { FetchFailure, StoredArticle } from './validators';

const MINUTE = 60_000;

/** Articles that aren't Saved are kept this long after publication (P14)... */
export const RETENTION = 30 * 24 * 60 * 60_000;
/** ...except each Feed's newest few, whatever their age, so a rare writer's page is never empty (FEE-93). */
export const KEEP_NEWEST = 5;
/** Enough of a Feed's recent Articles to judge its pace; busier Feeds sit at the floor anyway. */
const PACE_SAMPLE = 700;

/** The median gap between consecutive posts, by publish date; none with fewer than two posts (FEE-155). */
export function usualGapOf(publishedAts: number[]): number | undefined {
  const sorted = publishedAts.toSorted((x, y) => y - x);
  const gaps = sorted.slice(1).map((at, i) => sorted[i] - at).toSorted((x, y) => x - y);
  if (gaps.length === 0) return undefined;
  const middle = Math.floor(gaps.length / 2);
  return gaps.length % 2 ? gaps[middle] : (gaps[middle - 1] + gaps[middle]) / 2;
}

/**
 * Works a Feed's usual gap between posts out again from its newest stored Articles (FEE-155), and writes it only
 * when it changes: the chip row reads the Feed. Kept on the Feed, not its schedule, which no screen reads (T27).
 * `newest` saves the read when the caller has it.
 */
export async function updateUsualGap(ctx: MutationCtx, feed: Doc<'feeds'>, newest?: Doc<'articles'>[]) {
  newest ??= await newestPosts(ctx, feed._id);
  const usualGap = usualGapOf(newest.filter((article) => !article.undated).map((article) => article.publishedAt));
  if (usualGap !== feed.usualGap) await ctx.db.patch(feed._id, { usualGap });
}

/**
 * When each Article counts from (FEED-173). One the feed didn't date takes the time feedPad first saw it, except
 * when its Feed is being added: then it's timed just past retention, in feed order, so a back catalogue never shows
 * in All as new, and marked undated.
 */
function dated(articles: StoredArticle[], now: number, added: boolean) {
  let undated = 0;
  return articles.map(({ publishedAt, ...fields }) => {
    // A date ahead of the fetch (a typo'd year, a missing time zone) would pin it atop All and outlive cleanup (FEED-215).
    if (publishedAt !== undefined) return { ...fields, publishedAt: Math.min(publishedAt, now) };
    if (!added) return { ...fields, publishedAt: now };
    undated += 1;
    return { ...fields, publishedAt: now - RETENTION - undated * MINUTE, undated: true as const };
  });
}

/** Links that more than one of a fetch's Articles give: a feed that links every post to its home page (FEED-174). */
export function sharedLinks(articles: { link?: string }[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { link } of articles) {
    if (link === undefined) continue;
    if (seen.has(link)) shared.add(link);
    seen.add(link);
  }
  return shared;
}

/**
 * The Article the Feed already holds for this fetched one: by guid, else by link, since some feeds give their posts
 * new guids on every fetch (FEED-174). A link in `shared` names no one post, so it's never matched on. The stored
 * guid is left as it is: rewriting it would touch every such Article on every fetch and re-send All for nothing.
 */
export async function heldArticle(
  ctx: QueryCtx,
  feedId: Id<'feeds'>,
  { guid, link }: { guid: string; link?: string },
  shared: Set<string>,
) {
  const byGuid = await ctx.db
    .query('articles')
    .withIndex('by_feed_guid', (q) => q.eq('feedId', feedId).eq('guid', guid))
    .first();
  if (byGuid || link === undefined || shared.has(link)) return byGuid;
  return ctx.db
    .query('articles')
    .withIndex('by_feed_link', (q) => q.eq('feedId', feedId).eq('link', link))
    .first();
}

/**
 * Stores the Articles the Feed doesn't have yet, by guid or else by link (`heldArticle`). One past retention is stored only when it's
 * among this fetch's `KEEP_NEWEST` newest, so a Feed that rarely posts still shows its last posts (FEE-93).
 * Expects each guid once in `articles` (`articlesToStore` guarantees it): the check is against
 * what's already stored, not within the batch. When any new one is summary only, its Feed's
 * pages are read next (T8). `added`: this is the fetch that adds the Feed, which dates undated Articles apart.
 * `firstSeen`: their order says nothing of their age, so every one not held is new (a page's links, FEED-229).
 * `readAtMost`: only so many new pages are read; the rest are never fetched and fall back at once (FEED-231).
 */
export async function storeNewArticles(
  ctx: MutationCtx,
  userId: Id<'users'>,
  feedId: Id<'feeds'>,
  fetched: StoredArticle[],
  now: number,
  { added, firstSeen = false, readAtMost = Infinity }: { added: boolean; firstSeen?: boolean; readAtMost?: number },
) {
  const articles = dated(fetched, now, added);
  // One run reads a Feed's pages at a time: one already going picks up what's stored now (T24).
  // Checked before storing, on purpose: the Articles about to be stored would otherwise count themselves.
  const reading = await Promise.all(
    (['pending', 'reading'] as const).map((state) =>
      ctx.db
        .query('pageReads')
        .withIndex('by_feed_state', (q) => q.eq('feedId', feedId).eq('state', state))
        .first(),
    ),
  );
  const newest = new Set(
    [...articles]
      .sort((x, y) => y.publishedAt - x.publishedAt)
      .slice(0, KEEP_NEWEST)
      .map((article) => article.guid),
  );
  const shared = sharedLinks(articles);
  /** When the newly stored Articles were published, for the Feed's pace (FEED-212). */
  const published: number[] = [];
  /** Articles that now have a lead image to hash (FEE-167). */
  const toHash: Id<'articles'>[] = [];
  const held = await Promise.all(articles.map((article) => heldArticle(ctx, feedId, article, shared)));
  // An undated post after one the Feed holds, in parsed order, is old: skipped on add, or since cleaned up (FEED-214).
  const firstHeld = held.findIndex(Boolean);
  const stored = await Promise.all(
    articles.map(async ({ blocks, omitted, extraction, ...fields }, i) => {
      if (fields.publishedAt < now - RETENTION && !newest.has(fields.guid)) return 'skipped';
      const existing = held[i];
      if (!existing && !added && !firstSeen && fetched[i].publishedAt === undefined && firstHeld >= 0 && i > firstHeld) return 'skipped';
      if (existing) {
        // Stored before lead images, authors or Briefs were kept: fill them in, and nothing else changes.
        const backfill = {
          ...(!existing.imageUrl && fields.imageUrl ? { imageUrl: fields.imageUrl } : {}),
          ...(!existing.authors && fields.authors ? { authors: fields.authors } : {}),
          ...(!existing.brief && fields.brief ? { brief: fields.brief } : {}),
        };
        if (Object.keys(backfill).length > 0) await ctx.db.patch(existing._id, backfill);
        if (backfill.imageUrl) toHash.push(existing._id);
        return 'skipped';
      }
      // Claimed in the fetch's order, before anything is awaited, so the first ones are read.
      const toRead = extraction === 'pending' && readAtMost-- > 0;
      const articleId = await ctx.db.insert('articles', { userId, feedId, ...fields });
      published.push(fields.publishedAt);
      if (fields.imageUrl) toHash.push(articleId);
      await ctx.db.insert('articleBodies', { userId, articleId, blocks, omitted });
      if (extraction !== 'pending') return 'stored';
      if (!toRead) {
        await ctx.db.insert('pageReads', { articleId, feedId, userId, state: 'failed' });
        return 'stored';
      }
      // Its page is read later, tracked apart from the Article so All doesn't re-run meanwhile (FEE-62).
      await ctx.db.insert('pageReads', { articleId, feedId, userId, state: 'pending' });
      return 'to-read';
    }),
  );
  // A Feed with no pace row yet gets one from its Articles, these included, when it's next marked working.
  const pace = published.length > 0 ? await paceOf(ctx, feedId) : null;
  if (pace) await ctx.db.patch(pace._id, { publishedAts: paceDates([...pace.publishedAts, ...published], now) });
  if (stored.includes('to-read') && !reading.some(Boolean)) await ctx.scheduler.runAfter(0, internal.extractPages.run, { feedId });
  // Their rows' placeholders are made in the background, from the lead images (FEE-167).
  if (toHash.length > 0) await ctx.scheduler.runAfter(0, internal.thumbhashes.make, { articleIds: toHash });
  // Only new posts can change the usual gap (FEE-155) or the Return (FEE-156): both come from one read.
  const feed = stored.some((outcome) => outcome !== 'skipped') ? await ctx.db.get(feedId) : null;
  if (feed) {
    const newest = await newestPosts(ctx, feedId);
    await updateUsualGap(ctx, feed, newest);
    await updateReturn(ctx, feed, newest);
  }
}

/** A Feed's recent publish dates (FEED-212), or null for a Feed stored before they were kept. */
function paceOf(ctx: QueryCtx, feedId: Id<'feeds'>) {
  return ctx.db
    .query('feedPaces')
    .withIndex('by_feed', (q) => q.eq('feedId', feedId))
    .unique();
}

/**
 * The dates a pace is judged from: those in the pace window, newest first, at most `PACE_SAMPLE`. Over that many in the
 * window always paces at the floor, so which ones are kept doesn't change the answer.
 */
function paceDates(publishedAts: number[], now: number) {
  return publishedAts
    .filter((at) => at >= now - PACE_WINDOW)
    .toSorted((x, y) => y - x)
    .slice(0, PACE_SAMPLE);
}

/** A Feed's fetch schedule (FEE-54), or null for a Feed stored before schedules existed. */
export function scheduleOf(ctx: QueryCtx, feedId: Id<'feeds'>) {
  return ctx.db
    .query('feedSchedules')
    .withIndex('by_feed', (q) => q.eq('feedId', feedId))
    .unique();
}

type ScheduleFields = Omit<Doc<'feedSchedules'>, '_id' | '_creationTime' | 'feedId' | 'userId'>;

/** Writes a Feed's schedule, creating it the first time. */
async function writeSchedule(ctx: MutationCtx, feed: Doc<'feeds'>, schedule: Doc<'feedSchedules'> | null, fields: ScheduleFields) {
  if (schedule) await ctx.db.patch(schedule._id, fields);
  else await ctx.db.insert('feedSchedules', { feedId: feed._id, userId: feed.userId, ...fields });
  // A Feed now due sooner than the scheduler's next run brings that run forward (FEE-55).
  await bringFetchForward(ctx, fields.nextFetchAt);
}

/**
 * Sets whether a Feed works (P15), and since when and why it fails (FEE-126), only when that changes: the
 * screens read the Feed. The first failure sets since when; later ones keep it and update why.
 */
async function setHealth(ctx: MutationCtx, feed: Doc<'feeds'>, health: { failing: false } | { failing: true; now: number; reason: FetchFailure }) {
  const next = health.failing
    ? { status: 'failing' as const, failingSince: feed.failingSince ?? health.now, failure: health.reason }
    : { status: 'working' as const, failingSince: undefined, failure: undefined };
  if (feed.status !== next.status || feed.failingSince !== next.failingSince || feed.failure !== next.failure) {
    await ctx.db.patch(feed._id, next);
  }
}

/**
 * Marks a Feed working and sets its next check from its pace (T19), pushed out by its feed's max-age (FEED-171).
 * Callers check first that no newer fetch has finished (`recordFetch`, `recordNotModified`), so an older result never wins.
 */
export async function markWorking(
  ctx: MutationCtx,
  feedId: Id<'feeds'>,
  now: number,
  { validators, maxAgeMs, listing }: { validators?: Validators; maxAgeMs?: number; listing?: string[] } = {},
) {
  const feed = await ctx.db.get(feedId);
  if (!feed) return;
  const publishedAts = (await paceOf(ctx, feedId))?.publishedAts ?? (await firstPace(ctx, feed, now));
  const schedule = await scheduleOf(ctx, feedId);
  await writeSchedule(ctx, feed, schedule, {
    failures: 0,
    lastFetchedAt: now,
    nextFetchAt: now + withMaxAge(nextCheckIn(publishedAts, now), maxAgeMs),
    // A 304 brings no new validators: the ones the Feed gave last time still stand.
    etag: validators ? validators.etag : schedule?.etag,
    lastModified: validators ? validators.lastModified : schedule?.lastModified,
    limitedSince: undefined,
    ...(listing ? { listing } : {}),
  });
  await setHealth(ctx, feed, { failing: false });
}

/** A Feed's pace row, from its Articles: once per Feed, the first time it's marked working (FEED-212). */
async function firstPace(ctx: MutationCtx, feed: Doc<'feeds'>, now: number) {
  const recent = await ctx.db
    .query('articles')
    .withIndex('by_feed_published', (q) => q.eq('feedId', feed._id).gte('publishedAt', now - PACE_WINDOW))
    .take(PACE_SAMPLE);
  const publishedAts = paceDates(
    recent.map((article) => article.publishedAt),
    now,
  );
  await ctx.db.insert('feedPaces', { feedId: feed._id, userId: feed.userId, publishedAts });
  return publishedAts;
}

/** Marks a Feed failing and backs its next try off (Q7). Its Articles stay. */
export async function markFailing(ctx: MutationCtx, feedId: Id<'feeds'>, now: number, reason: FetchFailure) {
  const feed = await ctx.db.get(feedId);
  if (!feed) return;
  const schedule = await scheduleOf(ctx, feedId);
  // A newer fetch already finished: an older failure never overwrites it.
  if ((schedule?.lastFetchedAt ?? 0) > now) return;
  const failures = (schedule?.failures ?? 0) + 1;
  await writeSchedule(ctx, feed, schedule, {
    failures,
    lastFetchedAt: now,
    nextFetchAt: now + backoff(failures),
    etag: schedule?.etag,
    lastModified: schedule?.lastModified,
    limitedSince: undefined,
  });
  await setHealth(ctx, feed, { failing: true, now, reason });
}

/**
 * Records a site asking feedPad to wait (FEED-171): its next try is when it asked, within `afterLimit`'s bounds. It
 * isn't a failure, so the Feed's health is left as it was, until every answer has been "slow down" for longer than a
 * day: then it's failing since the first, so a site can't hide behind 429 forever.
 */
export async function markLimited(ctx: MutationCtx, feedId: Id<'feeds'>, now: number, retryAfterMs?: number) {
  const feed = await ctx.db.get(feedId);
  if (!feed) return;
  const schedule = await scheduleOf(ctx, feedId);
  // A newer fetch already finished: an older answer never overwrites it.
  if ((schedule?.lastFetchedAt ?? 0) > now) return;
  const failures = (schedule?.failures ?? 0) + 1;
  const limitedSince = schedule?.limitedSince ?? now;
  await writeSchedule(ctx, feed, schedule, {
    failures,
    lastFetchedAt: now,
    nextFetchAt: now + afterLimit(failures, retryAfterMs),
    etag: schedule?.etag,
    lastModified: schedule?.lastModified,
    limitedSince,
  });
  if (now - limitedSince > LONGEST_WAIT) await setHealth(ctx, feed, { failing: true, now: limitedSince, reason: 'unreachable' });
}
