import { createContext, use } from 'react';

import { useSaysOffline, type Connection } from '@/feeds/connection';
import type { Block, OmittedKind, Span } from '../../convex/lib/feed/blocks';
import type { CodeToken } from '../../convex/lib/feed/code';
import type { AddFeedReason, FetchFailure, ReadingPage } from '../../convex/lib/feed/validators';

export type { AddFeedReason, Block, CodeToken, FetchFailure, OmittedKind, Span };
export { isAddress } from '../../convex/lib/feed/typed';

/** One Article in All or a Feed's list (P12). Never carries a feed URL (Q9). */
export type ArticleRow = {
  id: string;
  /** Absent only for an Article whose Feed is gone; the server still allows it until FEE-98. */
  feedId?: string;
  /** Absent for an untitled Article (FEED-179), whose row shows its `text` where a title goes. */
  title?: string;
  /** An untitled Article's first words, plain (FEED-179). */
  text?: string;
  /** A Brief: a post that points elsewhere, a small row in All (D80). */
  brief?: true;
  subtitle?: string;
  /** The lead image beside it, when there is one. */
  imageUrl?: string;
  /** A blur of the lead image's colours, as a thumbhash, shown while it loads (FEE-167). */
  thumbhash?: string;
  /** Who wrote it, by name (FEE-41). */
  authors?: string[];
  feedTitle: string;
  /** From the Feed's site; absent when the Feed gave no site. */
  faviconUrl?: string;
  publishedAt: number;
  /** Opened before (P7): dimmed, never hidden. */
  read: boolean;
};

/** One Article as the Reading view shows it. */
export type ReadingArticle = {
  /** Absent for an untitled Article: the Reading view has no headline (FEED-179). */
  title?: string;
  /** Its Feed, which the Reading view's Feed name links to (FEE-47); absent once removed (T23). */
  feedId?: string;
  feedTitle: string;
  publishedAt: number;
  /** The original page, when the Feed gave an https one. */
  link?: string;
  subtitle?: string;
  /** Who wrote it, by name (FEE-41). */
  authors?: string[];
  /** The lead image (the Feed's, else its page's), for when the text couldn't be brought in. */
  imageUrl?: string;
  /** The lead image's size, when its header gave one, so it keeps its own shape (FEE-166). */
  imageSize?: { width: number; height: number };
  blocks: Block[];
  omitted: OmittedKind[];
  /**
   * A summary-only Article (T8): its page is still being read, or couldn't be (Q6). Absent once
   * the text is whole.
   */
  page?: ReadingPage;
};

export type AllView = { status: 'loading' } | { status: 'ready'; articles: ArticleRow[] };
/** When All was last brought up to date (FEE-47); `at` is null with no Feeds, or none fetched yet. */
export type LastUpdatedView = { status: 'loading' } | { status: 'ready'; at: number | null };

/** One Feed's chip (P5, P9). Never carries a feed URL (Q9). */
export type FeedChip = {
  id: string;
  title: string;
  faviconUrl?: string;
  /** Since when it has failed every try, and why (FEE-126), and its site for Open site (FEE-127). Never its feed address (Q9). */
  failing?: { since: number; reason: FetchFailure; siteUrl?: string };
  /** It has a live Return (FEE-156): it came back after a day or more of silence and isn't Read yet. Absent means quiet. */
  returned?: boolean;
};
export type ChipsView = { status: 'loading' } | { status: 'ready'; chips: FeedChip[] };
/**
 * Removing a Feed and its Articles (T23): `ok` once it's gone (or already was); `failed` when it didn't
 * reach the server (offline, or an error), so nothing changed (Q5).
 */
export type RemoveFeed = (id: string) => Promise<'ok' | 'failed'>;
/** Naming a Feed (D79); an empty name gives it back its site's. `failed` when nothing changed (Q5). */
export type RenameFeed = (id: string, name: string) => Promise<'ok' | 'failed'>;
/**
 * Try again on a not-updating Feed's page (FEE-128): `trying` while its fetch runs on the server, so it isn't
 * tapped twice. What it finds reaches the screen through the chips, as any fetch's does.
 */
export type TryAgain = { trying: boolean; tryAgain: () => void };

/**
 * The Article the Reading view opens. While it loads, `title` is the one a list already showed for it, when
 * there was one, so the page fades in with its headline as it grows from the row (FEE-48, FEE-114).
 */
export type ArticleView = { status: 'loading'; title?: string } | { status: 'missing' } | { status: 'ready'; article: ReadingArticle };
/**
 * What adding a Feed came to: added, by the new Feed's id, so its chip can open (FEE-45); already
 * followed at that URL (by its name), which takes the User back to it; or stay, with the view saying
 * why (an error, or feeds to choose from).
 */
export type AddOutcome =
  | { kind: 'added'; feedId: string }
  | { kind: 'already'; title: string; feedId: string }
  | { kind: 'stay' };

/**
 * A form that takes an address: where it's up to, and `add`, which resolves to what happened. One that previews first
 * (FEED-208) also has `look`, which finds the Feed as adding would but adds nothing: it resolves to `stay` with the
 * preview, choices or error in the view, or to `already` for a Feed the User follows. With one of a site's several feeds
 * previewed, `pick` previews another of them in its place (FEED-210), resolving as `look` does.
 */
export type AddressForm = {
  view: AddFeedView;
  /** `links`: the groups chosen on a page with no feed, which it's then followed by (FEED-228). */
  add: (typed: string, links?: string[]) => Promise<AddOutcome>;
  look?: (typed: string, links?: string[]) => Promise<AddOutcome>;
  pick?: (url: string) => Promise<AddOutcome>;
};

/** A group of a page's links, offered to follow when it has no feed (FEED-228): its shape, a name, and its first links' words. */
export type LinkGroup = { shape: string; name: string; count: number; samples: string[] };

/** One of a previewed Feed's newest Articles (FEED-208): its title, or an untitled Article's first words (T75). */
export type PreviewArticle = { title?: string; text?: string; publishedAt?: number };

/** A Feed found but not added (FEED-208): what Add Feed would add, and enough to tell it's the one meant. */
export type FeedPreview = {
  /** The feed found, which Add Feed adds: never the text typed, so the Feed added is the one shown. */
  feedUrl: string;
  title: string;
  siteUrl?: string;
  iconUrl?: string;
  /** Newest first, five at most; none for a Feed with no Articles yet. */
  articles: PreviewArticle[];
};

/** A feed a site advertises, to choose from (T21). */
export type FeedChoice = { url: string; title: string };

/**
 * A site's several feeds, with one previewed (FEED-210): which, by its address in `choices`; one on its way
 * (`picking`); or why the last pick failed, while the preview before it stays.
 */
export type SiteFeeds = { choices: FeedChoice[]; chosen: string; picking?: string; failed?: AddFeedReason };

export type AddFeedView =
  | { status: 'idle' }
  /** Finding the Feed to preview (FEED-208). */
  | { status: 'looking' }
  /**
   * A Feed found for `typed`, the text looked up: editing the field leaves it behind (FEED-208). One of a site's
   * several feeds also has the site's feeds (FEED-210); a page followed by its links, the groups chosen (FEED-228).
   */
  | { status: 'preview'; typed: string; preview: FeedPreview; site?: SiteFeeds; links?: string[] }
  /** A page with no feed, for `typed`: its groups of links, to choose which to follow (FEED-228). */
  | { status: 'choose-links'; typed: string; groups: LinkGroup[] }
  /** Adding a Feed. */
  | { status: 'busy' }
  | { status: 'error'; reason: AddFeedReason }
  | { status: 'choose'; choices: FeedChoice[] };

/**
 * Everything the screens read and do with Feeds and Articles. Convex backs it in the app
 * (`ConvexFeeds`); a world gives fixture data in tests and the state gallery. Each member is
 * a hook, so call them unconditionally, at the top of a component.
 */
export type FeedsData = {
  /** All, or with a Feed's id, only that Feed's Articles (P5). */
  useAll: (feedId: string | null) => AllView;
  /** The chip row's Feeds, in order (P9). */
  useChips: () => ChipsView;
  /** Removing a Feed, from its chip (FEE-97). */
  useRemoveFeed: () => RemoveFeed;
  /** Naming a Feed, from its chip (D79). */
  useRenameFeed: () => RenameFeed;
  /** Fetching one Feed now, from its not-updating notice (FEE-128). */
  useTryAgain: (feedId: string) => TryAgain;
  useArticle: (id: string) => ArticleView;
  /**
   * Starts loading an Article as its row is touched (FEE-114), so the page can grow into its lead image
   * rather than open before it's there. Kept loading briefly, then let go.
   */
  usePrefetchArticle: () => (id: string) => void;
  /**
   * Adding a Feed: where it's up to, `look`, which previews the Feed at an address (FEED-208), and `add`, which
   * resolves to what happened. Only an address is sent (T21); any other text is the invalid-address error, with
   * nothing sent (FEE-96).
   */
  useAddFeed: () => AddressForm;
  /**
   * Giving a Feed a new address (FEE-129): `look` previews the feed there as adding does (FEED-211), and `add` moves the
   * Feed to it: `added` with this Feed's id once it has it, `already` with another Feed that uses it, or stay. The Feed
   * keeps its name and Articles.
   */
  useNewAddress: (feedId: string) => AddressForm;
  /** Pulling down: fetches every Feed now, on the server (P15, Q21). */
  useRefresh: () => { refreshing: boolean; refresh: () => Promise<void> };
  /** The newest fetch across the User's Feeds, for the line under the Feeds title (FEE-47). */
  useLastUpdated: () => LastUpdatedView;
  /** Marks an Article Read (P7), for the Reading view to call when it opens one. */
  useMarkRead: () => (id: string) => void;
  /** Whether the server can be reached (FEE-32); the client reconnects by itself. */
  useConnection: () => Connection;
};

export const FeedsContext = createContext<FeedsData | null>(null);

/**
 * Whether to tell the User the app is offline (FEE-32): after a drop that lasts, never for a passing blip.
 * What's on screen stays readable meanwhile (Q5).
 */
export function useOffline(): boolean {
  const { useConnection: read } = useFeedsData();
  return useSaysOffline(read());
}

export function useFeedsData(): FeedsData {
  const feeds = use(FeedsContext);
  if (!feeds) throw new Error('useFeedsData needs a feeds provider above it');
  return feeds;
}

// The adapters' hooks are chosen at runtime, which React Compiler can't follow; calling them
// from these one-line hooks keeps the bail-out here instead of in every screen.

/** All, or one Feed's Articles, from whichever Feeds the app or world provides. */
export function useAll(feedId: string | null): AllView {
  const { useAll: read } = useFeedsData();
  return read(feedId);
}

/** The chip row's Feeds. */
export function useChips(): ChipsView {
  const { useChips: read } = useFeedsData();
  return read();
}

/** Removing a Feed. */
export function useRemoveFeed(): RemoveFeed {
  const { useRemoveFeed: read } = useFeedsData();
  return read();
}

/** Naming a Feed. */
export function useRenameFeed(): RenameFeed {
  const { useRenameFeed: read } = useFeedsData();
  return read();
}

/** Fetching one Feed now. */
export function useTryAgain(feedId: string): TryAgain {
  const { useTryAgain: read } = useFeedsData();
  return read(feedId);
}

/** One Article for the Reading view. */
export function useArticle(id: string): ArticleView {
  const { useArticle: read } = useFeedsData();
  return read(id);
}

/** Starting to load an Article before it's opened. */
export function usePrefetchArticle(): (id: string) => void {
  const { usePrefetchArticle: read } = useFeedsData();
  return read();
}

/** Adding a Feed. */
export function useAddFeed(): ReturnType<FeedsData['useAddFeed']> {
  const { useAddFeed: read } = useFeedsData();
  return read();
}

/** Giving a Feed a new address. */
export function useNewAddress(feedId: string): AddressForm {
  const { useNewAddress: read } = useFeedsData();
  return read(feedId);
}

/** Marking an Article Read. */
export function useMarkRead(): ReturnType<FeedsData['useMarkRead']> {
  const { useMarkRead: read } = useFeedsData();
  return read();
}

/** Pulling down to fetch every Feed now. */
export function useRefresh(): ReturnType<FeedsData['useRefresh']> {
  const { useRefresh: read } = useFeedsData();
  return read();
}

/** When All was last brought up to date. */
export function useLastUpdated(): LastUpdatedView {
  const { useLastUpdated: read } = useFeedsData();
  return read();
}
