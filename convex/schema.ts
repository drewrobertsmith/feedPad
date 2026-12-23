import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

import { vAddFailure, vBlock, vFetchFailure, vImageSize, vOmittedKind } from './lib/feed/validators';

export default defineSchema({
  users: defineTable({
    email: v.string(),
    name: v.optional(v.string()),
  }),
  /** A User's Feeds. `url` is a secret: never logged, never returned to the app (T9, Q9). */
  feeds: defineTable({
    userId: v.id('users'),
    url: v.string(),
    /** Its site's name, kept up to date by its fetches (T68). What's shown is `nameOf`. */
    title: v.string(),
    /** The name its User gave it (D79), shown instead of `title`; a fetch never touches it. */
    givenName: v.optional(v.string()),
    /** The site's origin, from the Feed's own link (not the secret feed URL); its favicon lives there. */
    siteUrl: v.optional(v.string()),
    /** The icon the site names for itself (T21); else `/favicon.ico` on `siteUrl`. */
    iconUrl: v.optional(v.string()),
    /** No longer read (FEED-183): three dev Feeds still hold it, so it stays until they're cleared. */
    nameChecked: v.optional(v.boolean()),
    /**
     * The median gap between its posts, in ms (FEE-155): chips sit longest first. Written only when it changes, when
     * a fetch stores new posts; none with fewer than two posts, which sorts as rarest.
     */
    usualGap: v.optional(v.number()),
    /**
     * Whether its last fetch worked (P15), for Manage Feeds. Written only when it changes, so a
     * routine check never touches the Feed (FEE-54). Optional only for Feeds stored before FEE-24.
     */
    status: v.optional(v.union(v.literal('working'), v.literal('failing'))),
    /**
     * Since when it has failed every try, and why its latest try failed (FEE-126): the chip's badge and the
     * Feed's notice. Written only when they change, and cleared by a working fetch.
     */
    failingSince: v.optional(v.number()),
    failure: v.optional(vFetchFailure),
    /**
     * The post its Return starts from (FEE-156): when it was published and stored, kept here so the chip row never
     * reads Articles (FEED-213). Absent when it has no Return; `isLive` says whether one hasn't run out yet.
     */
    returnPost: v.optional(v.object({ publishedAt: v.number(), storedAt: v.number() })),
    /** A page with no feed, followed by these groups of its links, by shape (`/chicago/reviews/*`, FEED-228). */
    linkGroups: v.optional(v.array(v.string())),
  }).index('by_user_url', ['userId', 'url']),
  /**
   * When each Feed is next fetched, and what its last fetch learned (T19, FEE-54). Kept apart from
   * the Feed so a check, every few minutes, re-runs nothing the screens read.
   */
  feedSchedules: defineTable({
    feedId: v.id('feeds'),
    userId: v.id('users'),
    /** When it's next due; a lease pushes it out while a fetch runs. 0 means due now. */
    nextFetchAt: v.number(),
    lastFetchedAt: v.optional(v.number()),
    /** Failed fetches in a row; each backs the next try off further (Q7). */
    failures: v.number(),
    /** What the Feed said about its version last time, sent back on the next check (T19). */
    etag: v.optional(v.string()),
    lastModified: v.optional(v.string()),
    /** Since when every answer has been "slow down" (429 or 503); cleared by any other answer (FEED-171). */
    limitedSince: v.optional(v.number()),
    /** A page Feed's links in its chosen groups at its last check, at most `MAX_LISTING`, so a new one shows (FEED-228). */
    listing: v.optional(v.array(v.string())),
  })
    .index('by_feed', ['feedId'])
    .index('by_next_fetch', ['nextFetchAt'])
    .index('by_user', ['userId']),
  /**
   * The fetch scheduler's one booked run (FEE-55): at most one row, holding the scheduled
   * `refresh.scheduleDue`, so it can be moved or cancelled instead of a second one piling up.
   */
  /**
   * A Feed's recent publish dates (the pace window, newest first, at most `PACE_SAMPLE`), so a fetch is paced without
   * reading its Articles (FEED-212). One row per Feed, read by no screen.
   */
  feedPaces: defineTable({
    feedId: v.id('feeds'),
    userId: v.id('users'),
    publishedAts: v.array(v.number()),
  })
    .index('by_feed', ['feedId'])
    .index('by_user', ['userId']),
  fetchTimer: defineTable({
    scheduledId: v.id('_scheduled_functions'),
  }),
  /** A User's Articles: what All lists. Their content lives in `articleBodies`. */
  articles: defineTable({
    userId: v.id('users'),
    feedId: v.id('feeds'),
    guid: v.string(),
    /** Absent for an untitled Article (FEED-179): a post its Feed gave text but no title. */
    title: v.optional(v.string()),
    /** An untitled Article's first words, plain, for its row (FEED-179). */
    text: v.optional(v.string()),
    /** A Brief: a post that points elsewhere, which All shows as a small row (D80). */
    brief: v.optional(v.literal(true)),
    link: v.optional(v.string()),
    subtitle: v.optional(v.string()),
    publishedAt: v.number(),
    /** The lead image All shows beside it (https). */
    imageUrl: v.optional(v.string()),
    /** The lead image's size, read from its header; absent when it couldn't be (FEE-166). */
    imageSize: v.optional(vImageSize),
    /** A blur of the lead image's colours, as a base64 thumbhash, for its row while it loads (FEE-167). */
    thumbhash: v.optional(v.string()),
    /** Who wrote it, by name only; never an email (FEE-41). */
    authors: v.optional(v.array(v.string())),
    /** When the User first opened it (P7). */
    readAt: v.optional(v.number()),
    /**
     * Its feed gave no date that could be read when the Feed was added (FEED-173): it's timed just past retention, in
     * feed order, so it stays out of All, and those times don't count towards the usual gap.
     */
    undated: v.optional(v.literal(true)),
  })
    .index('by_user_published', ['userId', 'publishedAt'])
    .index('by_feed_guid', ['feedId', 'guid'])
    /** A post whose feed gave it a new guid is still found by its link (FEED-174). */
    .index('by_feed_link', ['feedId', 'link'])
    .index('by_feed_published', ['feedId', 'publishedAt']),
  /**
   * Reading a summary-only Article in full from its page (T8, T24): `pending`, `reading` while
   * one run has it, or `failed`. No row once its text is whole, or when its Feed carried full
   * text. Kept apart from the Article so reading pages re-runs nothing All shows (FEE-62).
   */
  pageReads: defineTable({
    articleId: v.id('articles'),
    feedId: v.id('feeds'),
    userId: v.id('users'),
    state: v.union(v.literal('pending'), v.literal('reading'), v.literal('failed')),
  })
    .index('by_article', ['articleId'])
    .index('by_feed_state', ['feedId', 'state']),
  /**
   * An Article's content as cleaned blocks (T17), apart from the Article so All reads
   * only titles and dates, never the bodies.
   */
  articleBodies: defineTable({
    userId: v.id('users'),
    articleId: v.id('articles'),
    blocks: v.array(vBlock),
    omitted: v.array(vOmittedKind),
  }).index('by_article', ['articleId']),
  /**
   * Why a typed site couldn't become a Feed (FEE-162), for the owner to read in the dashboard. Only the site's host,
   * never its path or query, where secrets live (T9), and no User, so deleting an Account leaves nothing here (Q28).
   * Forgotten after 90 days by the daily cleanup.
   */
  addFailures: defineTable({
    host: v.string(),
    reason: vAddFailure,
    at: v.number(),
  }).index('by_at', ['at']),
  /**
   * A preview pass (FEED-209): a User previewed this feed URL, spending one of their allowance (T60), so adding it
   * before `expiresAt` spends nothing and uses the pass up. No Articles; forgotten when it expires; deleted with the
   * Account (Q28). The URL stays on the server like a Feed's (Q9).
   */
  previewPasses: defineTable({
    userId: v.id('users'),
    url: v.string(),
    expiresAt: v.number(),
  }).index('by_user_url', ['userId', 'url']),
});
