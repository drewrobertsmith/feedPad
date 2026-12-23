import { v, type Infer } from 'convex/values';

import type { Block } from './blocks';

/** The block format (T17) as Convex validators: the stored shape can't drift from `Block`. */
const vSpan = v.object({
  text: v.string(),
  bold: v.optional(v.literal(true)),
  italic: v.optional(v.literal(true)),
  href: v.optional(v.string()),
});

export const vOmittedKind = v.union(
  v.literal('video'),
  v.literal('table'),
  v.literal('embed'),
  v.literal('code'),
  v.literal('other'),
);

export const vBlock = v.union(
  v.object({ type: v.literal('paragraph'), spans: v.array(vSpan) }),
  v.object({ type: v.literal('heading'), spans: v.array(vSpan) }),
  v.object({ type: v.literal('list'), ordered: v.boolean(), items: v.array(v.array(vSpan)) }),
  v.object({ type: v.literal('quote'), paragraphs: v.array(v.array(vSpan)) }),
  v.object({
    type: v.literal('image'),
    src: v.string(),
    alt: v.optional(v.string()),
    caption: v.optional(v.string()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
  }),
  v.object({
    type: v.literal('code'),
    lines: v.array(
      v.array(
        v.object({
          text: v.string(),
          role: v.optional(v.union(v.literal('keyword'), v.literal('string'), v.literal('comment'), v.literal('function'))),
        }),
      ),
    ),
  }),
  v.object({
    type: v.literal('post'),
    site: v.union(v.literal('X'), v.literal('Instagram')),
    url: v.string(),
    author: v.optional(v.string()),
    handle: v.optional(v.string()),
    paragraphs: v.array(v.array(vSpan)),
  }),
  v.object({
    type: v.literal('video'),
    kind: v.literal('file'),
    src: v.string(),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    poster: v.optional(v.string()),
  }),
  v.object({ type: v.literal('video'), kind: v.literal('youtube'), id: v.string(), thumbnail: v.string() }),
  v.object({ type: v.literal('video'), kind: v.literal('vimeo'), id: v.string(), thumbnail: v.optional(v.string()) }),
  v.object({ type: v.literal('video'), kind: v.literal('tiktok'), id: v.string() }),
  v.object({ type: v.literal('omitted'), kind: vOmittedKind }),
);

// Fails to compile if the validator and the converter's type ever disagree.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const blocksMatch: Same<Infer<typeof vBlock>, Block> = true;
void blocksMatch;

/** Why adding a Feed failed, as the app sees it. */
export const vAddFeedReason = v.union(
  v.literal('invalid-url'),
  v.literal('unreachable'),
  v.literal('timeout'),
  v.literal('too-large'),
  v.literal('not-a-feed'),
  v.literal('no-feed-found'),
  /** A fediverse handle that its instance says has no account (FEED-181). */
  v.literal('handle-not-found'),
  /** Past the User's allowance of adds (T60): nothing was fetched. */
  v.literal('limited'),
);

/** Why a Feed's latest fetch failed (FEE-126): a fetch's reasons, without discovery's. */
export const vFetchFailure = v.union(
  v.literal('invalid-url'),
  v.literal('unreachable'),
  v.literal('timeout'),
  v.literal('too-large'),
  v.literal('not-a-feed'),
);
export type FetchFailure = Infer<typeof vFetchFailure>;

/** A feed a web page advertises, offered to choose from (T21). */
export const vFeedChoice = v.object({ url: v.string(), title: v.string() });

export type AddFeedReason = Infer<typeof vAddFeedReason>;

/**
 * Why a site couldn't become a Feed, as the failure table records it (FEE-162): the app's reasons, and `blocked`.
 * `invalid-url` here is a site that redirected somewhere the fetch policy refuses; a typed address that isn't one has
 * no host and isn't recorded.
 */
export const vAddFailure = v.union(
  v.literal('blocked'),
  v.literal('invalid-url'),
  v.literal('unreachable'),
  v.literal('timeout'),
  v.literal('too-large'),
  v.literal('not-a-feed'),
  v.literal('no-feed-found'),
  v.literal('handle-not-found'),
);
export type AddFailure = Infer<typeof vAddFailure>;

/** What a Feed said about its version last time (T19). */
export const vValidators = { etag: v.optional(v.string()), lastModified: v.optional(v.string()) };

/** What the Reading view is told about a summary-only Article's page: still being read, or couldn't be (Q6). */
export const vReadingPage = v.union(v.literal('extracting'), v.literal('unavailable'));
export type ReadingPage = Infer<typeof vReadingPage>;

/** A lead image's size, read from its header (FEE-166). */
export const vImageSize = v.object({ width: v.number(), height: v.number() });

/** What reading an Article's page came to: its blocks, or a failure. Either may bring the page's image, and its size. */
/** The page's own title and Subtitle, for an Article from a followed page's links (FEED-231). */
const vPageWords = { title: v.optional(v.string()), subtitle: v.optional(v.string()) };

export const vExtractOutcome = v.union(
  v.object({
    _tag: v.literal('Extracted'),
    blocks: v.array(vBlock),
    omitted: v.array(vOmittedKind),
    imageUrl: v.optional(v.string()),
    imageSize: v.optional(vImageSize),
    ...vPageWords,
  }),
  v.object({ _tag: v.literal('Failed'), imageUrl: v.optional(v.string()), imageSize: v.optional(vImageSize), ...vPageWords }),
);

/** An Article as a fetch hands it to be stored: fields and its cleaned content. */
export const vStoredArticle = v.object({
  guid: v.string(),
  /** Absent for an untitled Article (FEED-179). */
  title: v.optional(v.string()),
  /** An untitled Article's first words, plain, for its row (FEED-179). */
  text: v.optional(v.string()),
  /** A Brief: a post that points elsewhere, which All shows as a small row (D80). */
  brief: v.optional(v.literal(true)),
  link: v.optional(v.string()),
  subtitle: v.optional(v.string()),
  /** Absent when the feed gave no date that can be read: storing it decides when it counts from (FEED-173). */
  publishedAt: v.optional(v.number()),
  imageUrl: v.optional(v.string()),
  /** The lead image's size, when its header gave one (FEE-166). */
  imageSize: v.optional(vImageSize),
  authors: v.optional(v.array(v.string())),
  blocks: v.array(vBlock),
  omitted: v.array(vOmittedKind),
  /** Summary only, with a page to read it from (T8). */
  extraction: v.optional(v.literal('pending')),
});

export type StoredArticle = Infer<typeof vStoredArticle>;
export type ExtractOutcome = Infer<typeof vExtractOutcome>;
