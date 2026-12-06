'use node';

import { v } from 'convex/values';

import { Cause, Effect } from 'effect';

import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalAction, type ActionCtx } from './_generated/server';
import { fetchAndExtractEffect, type ExtractOutcome } from './lib/feed/extract';
import { fetchFeedEffect, REASONS } from './lib/feed/fetch';
import { ServerLayer } from './lib/feed/server';

const FAILED: ExtractOutcome = { _tag: 'Failed' };

/** A page read's line: its outcome, by the Article's id (annotated by the caller), never its link (FEE-113). */
const logRead = (outcome: string) => Effect.logInfo('page read').pipe(Effect.annotateLogs({ outcome }));
/** A bug while reading or storing a page: logged as an error, its cause scrubbed of URLs (FEE-113). */
const logDefect = (stage: 'reading' | 'storing') => (defect: unknown) =>
  Effect.logError('defect while reading a page', Cause.die(defect)).pipe(Effect.annotateLogs({ stage }));

/**
 * Reads one Article's page and stores what it found. A page that can't be fetched or read falls
 * back, and so does a defect while reading it or storing it: a bug costs only that Article, which
 * falls back rather than waiting forever (FEE-110). Every line it logs carries the Article's id.
 */
const readPage = Effect.fn('readPage')(function* (ctx: ActionCtx, articleId: Id<'articles'>, link: string | undefined) {
  const outcome = link
    ? yield* fetchAndExtractEffect(link).pipe(
        Effect.tap((read) => logRead(read._tag === 'Extracted' ? 'extracted' : 'fell-back')),
        Effect.catch((error) => logRead(REASONS[error._tag]).pipe(Effect.as(FAILED))),
        Effect.catchDefect((defect) => logDefect('reading')(defect).pipe(Effect.as(FAILED))),
      )
    : yield* logRead('no-link').pipe(Effect.as(FAILED));
  yield* Effect.promise(() => ctx.runMutation(internal.extract.record, { articleId, outcome })).pipe(
    // Too big to store, or anything else unexpected: the Article falls back rather than waiting forever.
    Effect.catchDefect((defect) =>
      logDefect('storing')(defect).pipe(
        Effect.andThen(Effect.promise(() => ctx.runMutation(internal.extract.record, { articleId, outcome: FAILED }))),
      ),
    ),
  );
});

/**
 * Reads a Feed's summary-only Articles in full from their pages (T8, T24), a few per run, one
 * page at a time. Each page is fetched under the fetch policy and cleaned like a Feed's own text
 * (Q8); an Article whose page can't be read keeps its Subtitle, and the Reading view falls back
 * (Q6). Runs in Node, which has room to parse a page of up to 2 MB into a document.
 */
export const run = internalAction({
  args: { feedId: v.id('feeds') },
  returns: v.null(),
  handler: async (ctx, { feedId }) => {
    const batch = await ctx.runQuery(internal.extract.pending, { feedId });
    // One page after another, so a site is never hit all at once (T24); each is claimed first.
    await Effect.runPromise(
      Effect.forEach(
        batch,
        ({ articleId, link }) =>
          Effect.promise(() => ctx.runMutation(internal.extract.claim, { articleId })).pipe(
            Effect.flatMap((claim) =>
              claim === 'claimed' ? readPage(ctx, articleId, link) : claim === 'over-budget' ? logRead('over-budget') : Effect.void,
            ),
            Effect.annotateLogs({ articleId }),
          ),
        { concurrency: 1, discard: true },
      ).pipe(Effect.provide(ServerLayer)),
    );
    // Keep going while anything's waiting, including Articles stored while this run read.
    if (batch.length > 0) await ctx.scheduler.runAfter(0, internal.extractPages.run, { feedId });
    return null;
  },
});

/**
 * Reads one Article's page again for the code it left out before code was kept (FEE-149), within its Feed's page
 * budget. Whatever happens, only `recordCode` decides, and a page that can't be read changes nothing.
 */
export const rereadCode = internalAction({
  args: { articleId: v.id('articles'), feedId: v.id('feeds'), link: v.string() },
  returns: v.null(),
  handler: async (ctx, { articleId, feedId, link }) => {
    if (!(await ctx.runMutation(internal.extract.spendPage, { feedId }))) return null;
    const outcome = await Effect.runPromise(
      fetchAndExtractEffect(link).pipe(
        Effect.tap((read) => logRead(read._tag === 'Extracted' ? 'extracted' : 'fell-back')),
        Effect.catch((error) => logRead(REASONS[error._tag]).pipe(Effect.as(FAILED))),
        Effect.catchDefect((defect) => logDefect('reading')(defect).pipe(Effect.as(FAILED))),
        Effect.annotateLogs({ articleId }),
        Effect.provide(ServerLayer),
      ),
    );
    await ctx.runMutation(internal.extract.recordCode, { articleId, outcome });
    return null;
  },
});

/** A line of FEED-205's migration: what became of one Article, by its id, never its link. */
const logReconvert = (outcome: string) => Effect.logInfo('reconvert').pipe(Effect.annotateLogs({ outcome }));

/**
 * Converts again a Feed's Articles stored with a table left out (FEED-205). The Feed is fetched once, with no
 * validators and nothing recorded about it: an Article whose entry has its own text takes it; a summary-only one has
 * its page read again, within the Feed's page budget (T24); one the Feed no longer lists is left as it is. Only
 * `recordReconverted` decides whether a body changes.
 */
const reconvert = Effect.fn('reconvertTables')(function* (ctx: ActionCtx, feedId: Id<'feeds'>, articleIds: Id<'articles'>[]) {
  const targets = yield* Effect.promise(() => ctx.runQuery(internal.extract.reconvertTargets, { feedId, articleIds }));
  if (!targets) return;
  // Every failure to fetch is a value, never an error: anything but a feed leaves every Article as it is.
  const fetched = yield* fetchFeedEffect(targets.url);
  if (fetched._tag !== 'Fetched') return yield* logReconvert(fetched._tag === 'Failed' ? fetched.reason : fetched._tag);
  const byGuid = new Map(fetched.articles.map((article) => [article.guid, article]));
  const byLink = new Map(fetched.articles.flatMap((article) => (article.link ? [[article.link, article] as const] : [])));
  for (const { articleId, guid, link } of targets.articles) {
    // Matched as storing matches: by guid, else by link (FEED-174).
    const entry = byGuid.get(guid) ?? (link ? byLink.get(link) : undefined);
    const record = (blocks: Doc<'articleBodies'>['blocks'], omitted: Doc<'articleBodies'>['omitted']) =>
      Effect.promise(() => ctx.runMutation(internal.extract.recordReconverted, { articleId, blocks, omitted }));
    if (!entry) {
      yield* logReconvert('gone').pipe(Effect.annotateLogs({ articleId }));
    } else if (entry.extraction !== 'pending') {
      yield* record(entry.blocks, entry.omitted).pipe(Effect.andThen(logReconvert('from-feed')), Effect.annotateLogs({ articleId }));
    } else if (link && (yield* Effect.promise(() => ctx.runMutation(internal.extract.spendPage, { feedId })))) {
      const read = yield* fetchAndExtractEffect(link).pipe(
        Effect.catch((error) => logReconvert(REASONS[error._tag]).pipe(Effect.as(FAILED))),
        Effect.catchDefect((defect) => logDefect('reading')(defect).pipe(Effect.as(FAILED))),
      );
      yield* (read._tag === 'Extracted' ? record(read.blocks, read.omitted).pipe(Effect.andThen(logReconvert('from-page'))) : logReconvert('fell-back')).pipe(
        Effect.annotateLogs({ articleId }),
      );
    } else {
      yield* logReconvert('over-budget').pipe(Effect.annotateLogs({ articleId }));
    }
  }
});

export const reconvertTables = internalAction({
  args: { feedId: v.id('feeds'), articleIds: v.array(v.id('articles')) },
  returns: v.null(),
  handler: async (ctx, { feedId, articleIds }) => {
    await Effect.runPromise(
      reconvert(ctx, feedId, articleIds).pipe(
        Effect.catchDefect((defect) => Effect.logError('defect while converting again', Cause.die(defect))),
        Effect.annotateLogs({ feedId }),
        Effect.provide(ServerLayer),
      ),
    );
    return null;
  },
});
