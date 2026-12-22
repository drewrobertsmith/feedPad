import { useState, useSyncExternalStore } from 'react';
import { Uniwind } from 'uniwind';

import type { Account, Auth } from '@/auth/auth-context';
import type { SignInView } from '@/auth/sign-in-outcome';
import type { Environment } from '@/environment';
import type { Connection } from '@/feeds/connection';
import { memoryPlaceStore, type Place } from '@/navigation/place';
import { usePull } from '@/feeds/use-pull';
import { isAddress, type AddFeedReason, type AddFeedView, type AddOutcome, type AddressForm, type FeedPreview, type ArticleRow, type ArticleView, type FeedChip, type FeedsData, type FetchFailure } from '@/feeds/feeds-data';
import {
  FIXTURE_ACCOUNT,
  FIXTURE_ARTICLE,
  FIXTURE_ADDED_CHIP,
  FIXTURE_ARRIVED_ROWS,
  FIXTURE_MANY_ARRIVED_ROWS,
  FIXTURE_CHIPS,
  FIXTURE_CHOICES,
  FIXTURE_SITE_PREVIEWS,
  FIXTURE_LAST_UPDATED_AGO,
  FIXTURE_EXTRACTING_ARTICLE,
  FIXTURE_LONG_FEED_ARTICLE,
  FIXTURE_MANY_CHIPS,
  FIXTURE_NO_AUTHOR_ARTICLE,
  FIXTURE_NO_LEAD_IMAGE_ARTICLE,
  FIXTURE_NOW,
  FIXTURE_PREVIEW,
  FIXTURE_PREVIEW_EMPTY,
  FIXTURE_LINK_GROUPS,
  FIXTURE_PAGE_PREVIEW,
  FIXTURE_PREVIEW_UNTITLED,
  FIXTURE_OMITTED_ARTICLE,
  FIXTURE_CODE_ARTICLE,
  FIXTURE_POSTS_ARTICLE,
  FIXTURE_VIDEOS_ARTICLE,
  FIXTURE_IMAGE_SHAPES_ARTICLE,
  FIXTURE_READ_ROWS,
  FIXTURE_ROWS,
  FIXTURE_SOCIAL_CHIPS,
  FIXTURE_UNTITLED_ARTICLE,
  FIXTURE_SOCIAL_ROWS,
  FIXTURE_BUSY_ROWS,
  FIXTURE_LONG_ROWS,
  FIXTURE_IMAGES_LOADING_ROWS,
  FIXTURE_KEPT_ROWS,
  FIXTURE_SEVERAL_AUTHORS_ARTICLE,
  FIXTURE_UNEXTRACTED_ARTICLE,
} from '@/worlds/fixtures';
import type { ThemeName } from '@/theme/tokens';
import { memoryThemeChoiceStore, type ThemeChoice, type ThemeChoiceStore } from '@/theme/theme-choice';
import { accountInitial } from '../../convex/lib/account';

/**
 * One state the app can be in, as plain data (T13). Later tickets extend it with their
 * own axes (signed in or out, network, fixture Feeds…), reached through the real modules.
 */
export type WorldSpec = {
  colorScheme: ThemeName;
  reduceMotion?: boolean;
  /** Android's largest font size is 2.0. */
  fontScale?: number;
  /** The screen the world opens on. */
  section?: 'feeds' | 'add-feed' | 'article';
  /** Where the User is in signing in. Defaults to signed in. */
  auth?: 'signed-in' | 'signed-out' | 'signing-in' | 'not-allowed' | 'failed';
  /** The signed-in User's Account. `no-name`: Google gave no name, so the email stands in. */
  account?: 'no-name';
  /** The Account sheet starts open (the state gallery; tests tap the circle). */
  accountSheet?: 'open';
  /** The Theme you chose, as the phone keeps it (FEED-191). Defaults to nothing kept: Follow device settings. */
  theme?: ThemeChoice;
  /** Choosing the Theme starts open, over the Account sheet (the state gallery; tests tap the Theme row). */
  themeDialog?: 'open';
  /** Signing out: `busy` is under way; `no-server` can't reach the server, and signs out anyway. */
  signOut?: 'busy' | 'no-server';
  /** Deleting the Account: `busy` is under way; `failed` didn't reach the server. */
  deleteAccount?: 'busy' | 'failed';
  /**
   * What All holds. Defaults to no Feeds yet. `read` is every Article already Read. `busy`: `some`, with
   * The Verge posting more than five times in 30 days (FEE-93).
   */
  /** `images-loading`: All's rows, their pictures still on their way, each showing its thumbhash's blur (FEE-167). */
  /** `long`: `busy`, with a month more of The Verge, so All runs past two screens (FEED-178). */
  feeds?: 'none' | 'loading' | 'some' | 'read' | 'busy' | 'long' | 'images-loading' | 'social';
  /** Eight followed Feeds, one with a long name, instead of the usual three (FEE-44). */
  chips?: 'many';
  /** The Feeds with a live Return (FEE-157), newest first: their chips lead the row, as the server sends them. */
  returned?: readonly string[];
  /**
   * Where adding a Feed is up to. Defaults to idle, where previewing finds Kottke and adding it succeeds. `looking`:
   * the preview on its way. `preview`, `preview-untitled`, `preview-empty`: a site's, an account's or an empty Feed's
   * preview showing, as typed (FEED-208). `site`: The Verge's first of three feeds previewed (FEED-210); `site-other`:
   * its second, chosen from its menu; `site-picking`: its third on its way, never arriving; `site-failed`: the third
   * failed, the first still shown. `choose`: a site's feeds as a list. `already`: previewing finds The Verge, already
   * followed. Any other is that error.
   */
  addFeed?: 'idle' | 'looking' | 'busy' | 'choose' | 'already' | 'choose-links' | 'choose-links-one' | PreviewWorld | SiteWorld | AddFeedReason;
  /** A site's menu of its feeds starts open (FEED-210; the state gallery; tests press the feed's name). */
  siteMenu?: true;
  /**
   * A fetch brings new Articles while the screen is open (FEE-102): `later` adds them when the world's
   * `arrive` is called (tests call it; the state gallery calls it a moment after the world opens); `many`
   * brings a big batch the same way (FEED-219).
   */
  arrivals?: 'later' | 'many';
  /** The list starts scrolled down, past the header (FEE-102): the gallery opens it there; tests scroll. */
  scrolled?: boolean;
  /**
   * A pull's results reach the screen after the pull answers (`late`: `arrive` brings them later) or before it
   * (`early`) (FEE-103). Its Articles are `arrivals`'; without `pull`, a pull fetches nothing new.
   */
  pull?: 'late' | 'early';
  /** Whether a pull-down refresh is under way. */
  refreshing?: boolean;
  /**
   * The chosen Feed (The Verge when none is) stops updating (FEE-126): failing for a `day` (its chip badged), or
   * `recent`ly (not yet). Its site is The Verge's, or `none` (FEE-127).
   */
  failing?: 'day' | 'recent';
  failingSite?: 'none';
  /**
   * Try again on the failing Feed's page (FEE-128): `busy` is under way and never ends; `works` brings the Feed back;
   * by default it fails again, now unreachable.
   */
  tryAgain?: 'busy' | 'works';
  /**
   * New address on the failing Feed's page (FEE-129), as `addFeed` for adding: idle works, and the Feed works again;
   * `already`: Calm Notes uses that address.
   */
  newAddress?: 'idle' | 'busy' | 'choose' | 'already' | 'preview' | AddFeedReason;
  /** The place the phone held when the app started (FEE-130): as stored, or any text, to test what's untrusted. */
  place?: Place | string;
  /** The connection to the server (FEE-32): offline from the start; tests change it with the world's `setNetwork`. */
  network?: 'offline';
  /** The chosen Feed's chip, by id: All shows only its Articles (P5). */
  feed?: string;
  /** The chip that starts long-pressed, or being named (D79; the state gallery; tests press it). */
  chipEdit?: { id: string; naming?: true };
  /** Removing a Feed doesn't reach the server. */
  removes?: 'fail';
  /** Renaming a Feed doesn't reach the server (D79). */
  renames?: 'fail';
  /** The Article the Reading view opens. Defaults to one with every kind of block. */
  article?:
    | 'full'
    | 'no-lead-image'
    | 'long-feed-name'
    | 'several-authors'
    | 'no-author'
    | 'omitted'
    | 'code'
    | 'posts'
    | 'videos'
    /** Images of every shape, each keeping its own (FEE-166). */
    | 'image-shapes'
    | 'extracting'
    | 'unextracted'
    | 'unextracted-no-image'
    /** A post, with no title (FEED-179). */
    | 'untitled'
    | 'missing'
    | 'loading'
    /** Still loading, with the title the list had (FEE-48). */
    | 'loading-with-title';
};

/** What a world's fake Feeds were asked to do. */
export type FeedsLog = {
  added: string[];
  /** Addresses previewed (FEED-208), as typed. */
  looked: string[];
  refreshes: number;
  read: string[];
  removed: string[];
  /** Names given (D79), as sent. */
  renamed: { id: string; name: string }[];
  /** Articles whose loading began as a row was touched (FEE-114). */
  prefetched: string[];
  /** Feeds Try again fetched (FEE-128). */
  triedAgain: string[];
  /** New addresses sent, by Feed (FEE-129). */
  moved: { id: string; url: string }[];
  /** The groups of a page's links each preview or add was sent with (FEED-228). */
  chosenLinks: string[][];
};

const emptyLog = (): FeedsLog => ({
  chosenLinks: [],
  added: [],
  looked: [],
  refreshes: 0,
  read: [],
  removed: [],
  renamed: [],
  prefetched: [],
  triedAgain: [],
  moved: [],
});

/** What a world's fake auth was asked to do. */
export type SignInLog = { starts: number; completions: { code?: string; error?: string }[]; signOuts: number; deletes: number };

const emptySignInLog = (): SignInLog => ({ starts: 0, completions: [], signOuts: 0, deletes: 0 });

/** The Article each Reading world shows. */
const READING_FIXTURES = {
  full: FIXTURE_ARTICLE,
  'no-lead-image': FIXTURE_NO_LEAD_IMAGE_ARTICLE,
  'long-feed-name': FIXTURE_LONG_FEED_ARTICLE,
  'several-authors': FIXTURE_SEVERAL_AUTHORS_ARTICLE,
  'no-author': FIXTURE_NO_AUTHOR_ARTICLE,
  omitted: FIXTURE_OMITTED_ARTICLE,
  code: FIXTURE_CODE_ARTICLE,
  posts: FIXTURE_POSTS_ARTICLE,
  videos: FIXTURE_VIDEOS_ARTICLE,
  'image-shapes': FIXTURE_IMAGE_SHAPES_ARTICLE,
  extracting: FIXTURE_EXTRACTING_ARTICLE,
  unextracted: FIXTURE_UNEXTRACTED_ARTICLE,
  'unextracted-no-image': { ...FIXTURE_UNEXTRACTED_ARTICLE, imageUrl: undefined },
  untitled: FIXTURE_UNTITLED_ARTICLE,
} as const;

/** A world's Feeds, and `arrive`, which brings its new Articles as a fetch would (FEE-102). */
export type WorldFeeds = FeedsData & {
  arrive: () => void;
  /** The server's chip order changes (reversed), as a new post would reorder it (FEE-154). */
  reorder: () => void;
  /** These Feeds now have a live Return, newest first, and no others: one arriving, or one Read (FEE-157). */
  setReturned: (ids: readonly string[]) => void;
  /** The failing Feed works again (FEE-126), as a working fetch would record. */
  recover: () => void;
  /** Drops or restores the connection, as switching networks or airplane mode would (FEE-32). */
  setNetwork: (connection: Connection) => void;
};

const HOUR = 3_600_000;

/** The previews a world's Add a Feed can show (FEED-208), and the text each was looked up by. */
type PreviewWorld = 'preview' | 'preview-untitled' | 'preview-empty' | 'preview-page';
const PREVIEWS: Record<PreviewWorld, { typed: string; preview: FeedPreview; links?: string[] }> = {
  // A page followed by its links (FEED-228).
  'preview-page': { typed: 'theinfatuation.com/chicago', preview: FIXTURE_PAGE_PREVIEW, links: ['/chicago/reviews/*', '/chicago/guides/*'] },
  preview: { typed: 'kottke.org', preview: FIXTURE_PREVIEW },
  'preview-untitled': { typed: '@jane@social.example', preview: FIXTURE_PREVIEW_UNTITLED },
  'preview-empty': { typed: 'kill-the-newsletter.example/feeds/abc123.xml', preview: FIXTURE_PREVIEW_EMPTY },
};
const isPreviewWorld = (state: string): state is PreviewWorld => state in PREVIEWS;

/** The Verge's three feeds, one previewed (FEED-210): the first, the second, the third on its way, or the third failed. */
type SiteWorld = 'site' | 'site-other' | 'site-picking' | 'site-failed';
const [SITE_FIRST, SITE_SECOND, SITE_THIRD] = FIXTURE_CHOICES.map(({ url }) => url);
const SITES: Record<SiteWorld, { chosen: string; picking?: string; failed?: AddFeedReason }> = {
  site: { chosen: SITE_FIRST },
  'site-other': { chosen: SITE_SECOND },
  'site-picking': { chosen: SITE_FIRST, picking: SITE_THIRD },
  'site-failed': { chosen: SITE_FIRST, failed: 'not-a-feed' },
};
const isSiteWorld = (state: string): state is SiteWorld => state in SITES;

/** Where adding a Feed, or giving one a new address, starts in a world. */
function addressView(state: NonNullable<WorldSpec['addFeed']>): AddFeedView {
  if (state === 'idle' || state === 'already') return { status: 'idle' };
  if (state === 'looking') return { status: 'looking' };
  if (isPreviewWorld(state)) return { status: 'preview', ...PREVIEWS[state] };
  if (isSiteWorld(state)) {
    const site = SITES[state];
    return { status: 'preview', typed: 'theverge.com', preview: FIXTURE_SITE_PREVIEWS[site.chosen], site: { choices: FIXTURE_CHOICES, ...site } };
  }
  if (state === 'busy') return { status: 'busy' };
  if (state === 'choose') return { status: 'choose', choices: FIXTURE_CHOICES };
  // A page with no feed (FEED-228): its three groups of links, or only its reviews.
  if (state === 'choose-links') return { status: 'choose-links', typed: 'theinfatuation.com/chicago', groups: FIXTURE_LINK_GROUPS };
  if (state === 'choose-links-one') return { status: 'choose-links', typed: 'theinfatuation.com/chicago', groups: FIXTURE_LINK_GROUPS.slice(1, 2) };
  return { status: 'error', reason: state };
}

/**
 * A world's address form (adding, or a new address): as the app's, text that isn't an address is never sent (FEE-96);
 * an error stays on the screen until the next try.
 */
function useAddress(start: AddFeedView, send: (url: string, links?: string[]) => Promise<AddOutcome>): AddressForm;
function useAddress(
  start: AddFeedView,
  send: (url: string, links?: string[]) => Promise<AddOutcome>,
  find: (typed: string, links?: string[]) => Promise<AddFeedView | AddOutcome>,
): Required<AddressForm>;
function useAddress(
  start: AddFeedView,
  send: (url: string, links?: string[]) => Promise<AddOutcome>,
  find?: (typed: string, links?: string[]) => Promise<AddFeedView | AddOutcome>,
): AddressForm {
  const [view, setView] = useState(start);
  const refused = (url: string) => {
    if (isAddress(url)) return false;
    setView({ status: 'error', reason: 'invalid-url' });
    return true;
  };
  const add = (url: string, links?: string[]): Promise<AddOutcome> => (refused(url) ? Promise.resolve({ kind: 'stay' }) : send(url, links));
  if (!find) return { view, add };
  /** Previewing (FEED-208): the world's answer is a view to show, or an outcome (a Feed already followed). */
  const look = async (typed: string, links?: string[]): Promise<AddOutcome> => {
    if (refused(typed.trim())) return { kind: 'stay' };
    setView({ status: 'looking' });
    const answer = await find(typed.trim(), links);
    if ('kind' in answer) {
      setView({ status: 'idle' });
      return answer;
    }
    setView(answer);
    return { kind: 'stay' };
  };
  /** Another of a site's feeds (FEED-210): the shown preview stays while it comes, and stays, saying why, if it fails. */
  const shown = view.status === 'preview' && view.site ? view : null;
  if (!shown) return { view, add, look };
  const site = { choices: shown.site!.choices, chosen: shown.site!.chosen };
  const pick = async (url: string): Promise<AddOutcome> => {
    setView({ ...shown, site: { ...site, picking: url } });
    const answer = await find(url);
    if ('kind' in answer) {
      setView({ ...shown, site });
      return answer;
    }
    if (answer.status === 'preview') setView({ ...shown, preview: answer.preview, site: { ...site, chosen: url } });
    else setView({ ...shown, site: { ...site, failed: answer.status === 'error' ? answer.reason : 'unreachable' } });
    return { kind: 'stay' };
  };
  return { view, add, look, pick };
}

/** A world's Feeds and Articles: fixture data, and a log of what it's asked. */
export function worldFeeds(
  spec: WorldSpec,
  log: FeedsLog = emptyLog(),
): WorldFeeds {
  const feeds = spec.feeds ?? 'none';
  /** The chips a world with Feeds shows: a few, or enough to run off the screen (FEE-44). */
  const someChips = spec.chips === 'many' ? FIXTURE_MANY_CHIPS : spec.feeds === 'social' ? [...FIXTURE_CHIPS, ...FIXTURE_SOCIAL_CHIPS] : FIXTURE_CHIPS;
  const addFeed = spec.addFeed ?? 'idle';
  const article = spec.article ?? 'full';
  const addView = addressView(addFeed);
  const newAddress = spec.newAddress ?? 'idle';
  // A Feed added in this world joins the chips, and one removed leaves them, as Convex's live query would (FEE-45).
  let addedChips: FeedChip[] = [];
  let removedIds = new Set<string>();
  const chipListeners = new Set<() => void>();
  const subscribeChips = (listener: () => void) => {
    chipListeners.add(listener);
    return () => void chipListeners.delete(listener);
  };
  const addChip = (chip: FeedChip) => {
    addedChips = [...addedChips, chip];
    chipListeners.forEach((listener) => listener());
  };
  // A world's failing Feed is the chosen one (The Verge by default), failing since a day and an hour ago, or an hour ago (FEE-126).
  let failingSince: number | null = spec.failing === 'day' ? FIXTURE_NOW - 25 * HOUR : spec.failing === 'recent' ? FIXTURE_NOW - HOUR : null;
  let failingReason: FetchFailure = 'not-a-feed';
  const recover = () => {
    failingSince = null;
    chipListeners.forEach((listener) => listener());
  };
  /** Try again failing again: still failing since the same time, for a new reason (FEE-128). */
  const failAgain = () => {
    failingReason = 'unreachable';
    chipListeners.forEach((listener) => listener());
  };
  const failingId = spec.feed ?? 'f1';
  const failingSite = spec.failingSite === 'none' ? {} : { siteUrl: 'https://www.theverge.com' };
  const withHealth = (chip: FeedChip): FeedChip =>
    chip.id === failingId && failingSince !== null ? { ...chip, failing: { since: failingSince, reason: failingReason, ...failingSite } } : chip;
  let reversed = false;
  let returnedIds: readonly string[] = spec.returned ?? [];
  const setReturned = (ids: readonly string[]) => {
    returnedIds = ids;
    chipListeners.forEach((listener) => listener());
  };
  const reorder = () => {
    reversed = !reversed;
    chipListeners.forEach((listener) => listener());
  };
  let givenNames: Readonly<Record<string, string>> = {};
  const nameChip = (id: string, name: string) => {
    givenNames = { ...givenNames, [id]: name };
    chipListeners.forEach((listener) => listener());
  };
  const dropChip = (id: string) => {
    removedIds = new Set([...removedIds, id]);
    chipListeners.forEach((listener) => listener());
  };
  // Each view is built once per state, as a query's result stays the same object until it changes.
  const views = new WeakMap<object, Map<string, unknown>>();
  const viewOf = <T,>(state: object, key: string, build: () => T): T => {
    const forState = views.get(state) ?? new Map<string, unknown>();
    views.set(state, forState);
    if (!forState.has(key)) forState.set(key, build());
    return forState.get(key) as T;
  };
  /**
   * A world's Articles change only when its new ones arrive (FEE-102): each state builds its views once, and
   * arriving moves to a new state, as Convex's live query hands the app a new result.
   */
  let articlesState: object = {};
  let arrived = false;
  const articleListeners = new Set<() => void>();
  const subscribeArticles = (listener: () => void) => {
    articleListeners.add(listener);
    return () => void articleListeners.delete(listener);
  };
  let connection: Connection = spec.network ?? 'online';
  const connectionListeners = new Set<() => void>();
  const subscribeConnection = (listener: () => void) => {
    connectionListeners.add(listener);
    return () => void connectionListeners.delete(listener);
  };
  const setNetwork = (next: Connection) => {
    connection = next;
    connectionListeners.forEach((listener) => listener());
  };
  /** When the world's Feeds were last fetched: a while ago, or just now once new Articles arrived (FEE-103). */
  const lastUpdatedAt = () => (feeds === 'none' ? null : arrived ? FIXTURE_NOW : FIXTURE_NOW - FIXTURE_LAST_UPDATED_AGO);
  const arrive = () => {
    if (spec.arrivals === undefined || arrived) return;
    arrived = true;
    articlesState = {};
    articleListeners.forEach((listener) => listener());
  };
  const articleView: ArticleView =
    article === 'loading'
      ? { status: 'loading' }
      : article === 'loading-with-title'
        ? { status: 'loading', title: READING_FIXTURES.full.title }
        : article === 'missing'
          ? { status: 'missing' }
          : { status: 'ready', article: READING_FIXTURES[article ?? 'full'] };

  return {
    arrive,
    reorder,
    setReturned,
    recover,
    setNetwork,
    useConnection: () => useSyncExternalStore(subscribeConnection, () => connection),
    useAll: (feedId) => {
      const state = useSyncExternalStore(subscribeArticles, () => articlesState);
      if (feeds === 'loading') return { status: 'loading' };
      return viewOf(state, `all:${feedId}`, () => {
        // All is the last 30 days; a Feed's page adds its kept older posts (FEE-93), as the backend does.
        const fetched =
          feeds === 'some'
            ? FIXTURE_ROWS
            : feeds === 'social'
              ? [...FIXTURE_ROWS, ...FIXTURE_SOCIAL_ROWS]
            : feeds === 'busy'
              ? [...FIXTURE_ROWS, ...FIXTURE_BUSY_ROWS]
              : feeds === 'long'
                ? [...FIXTURE_ROWS, ...FIXTURE_BUSY_ROWS, ...FIXTURE_LONG_ROWS]
              : feeds === 'read'
                ? FIXTURE_READ_ROWS
                : feeds === 'images-loading'
                  ? FIXTURE_IMAGES_LOADING_ROWS
                  : [];
        const recent = arrived ? [...(spec.arrivals === 'many' ? FIXTURE_MANY_ARRIVED_ROWS : FIXTURE_ARRIVED_ROWS), ...fetched] : fetched;
        const kept = feeds === 'some' || feeds === 'busy' || feeds === 'long' ? FIXTURE_KEPT_ROWS : [];
        const newestFirst = (list: ArticleRow[]) => [...list].sort((x, y) => y.publishedAt - x.publishedAt);
        const shown =
          feedId === null ? newestFirst(recent) : newestFirst([...recent, ...kept].filter((row) => row.feedId === feedId));
        return { status: 'ready' as const, articles: shown };
      });
    },
    useChips: () => {
      const added = useSyncExternalStore(subscribeChips, () => addedChips);
      const removed = useSyncExternalStore(subscribeChips, () => removedIds);
      useSyncExternalStore(subscribeChips, () => failingSince);
      useSyncExternalStore(subscribeChips, () => failingReason);
      const names = useSyncExternalStore(subscribeChips, () => givenNames);
      const backwards = useSyncExternalStore(subscribeChips, () => reversed);
      const back = useSyncExternalStore(subscribeChips, () => returnedIds);
      if (feeds === 'loading') return { status: 'loading' };
      const chips = [...(feeds === 'none' ? [] : someChips), ...added].filter((chip) => !removed.has(chip.id)).map(withHealth).map((chip) => ({ ...chip, title: names[chip.id] || chip.title }));
      const ordered = backwards ? chips.toReversed() : chips;
      // As the server sends them: Returns first, newest first, flagged; then the rest in their order (FEE-156).
      const returns = back.flatMap((id) => ordered.filter((chip) => chip.id === id)).map((chip) => ({ ...chip, returned: true }));
      const backIds = new Set(back);
      return { status: 'ready', chips: [...returns, ...ordered.filter((chip) => !backIds.has(chip.id))] };
    },
    useRemoveFeed: () => async (id) => {
      if (spec.removes === 'fail') return 'failed';
      log.removed.push(id);
      dropChip(id);
      return 'ok';
    },
    useRenameFeed: () => async (id, name) => {
      if (spec.renames === 'fail') return 'failed';
      log.renamed.push({ id, name });
      nameChip(id, name);
      return 'ok';
    },
    useTryAgain: (feedId) => {
      const [trying, setTrying] = useState(spec.tryAgain === 'busy');
      const tryAgain = () => {
        if (trying) return;
        log.triedAgain.push(feedId);
        setTrying(true);
        // As the server records it: the live chips change, then the call answers.
        if (spec.tryAgain === 'busy') return;
        if (spec.tryAgain === 'works') recover();
        else failAgain();
        setTrying(false);
      };
      return { trying, tryAgain };
    },
    usePrefetchArticle: () => (id) => {
      log.prefetched.push(id);
    },
    useArticle: (id) => {
      // Every Reading world shows one Article, whatever the id.
      void id;
      return articleView;
    },
    useAddFeed: () =>
      useAddress(
        addView,
        (url, links) => {
          log.added.push(url);
          if (links) log.chosenLinks.push(links);
          // Busy stays busy; an error stays on the screen; idle, a preview and a page's links add the Feed.
          if (addFeed === 'busy') return new Promise(() => {});
          if (addFeed === 'idle' || isPreviewWorld(addFeed) || isSiteWorld(addFeed) || links) {
            addChip(FIXTURE_ADDED_CHIP);
            return Promise.resolve({ kind: 'added', feedId: FIXTURE_ADDED_CHIP.id });
          }
          return Promise.resolve({ kind: 'stay' });
        },
        (typed, links) => {
          log.looked.push(typed);
          // A page's groups chosen preview it by them (FEED-228).
          if (links) {
            log.chosenLinks.push(links);
            return Promise.resolve({ status: 'preview', typed, preview: FIXTURE_PAGE_PREVIEW, links });
          }
          // Looking stays looking; idle previews Kottke, a preview world its own; the rest answer as they start.
          if (addFeed === 'looking') return new Promise(() => {});
          if (addFeed === 'already') return Promise.resolve({ kind: 'already', title: 'The Verge', feedId: 'f1' });
          if (addFeed === 'idle') return Promise.resolve({ status: 'preview', typed, preview: FIXTURE_PREVIEW });
          if (isPreviewWorld(addFeed)) return Promise.resolve({ status: 'preview', typed, preview: PREVIEWS[addFeed].preview });
          // A site's other feeds (FEED-210): the third never comes while picking, and fails in the failed world.
          if (isSiteWorld(addFeed)) {
            if (addFeed === 'site-picking' && typed === SITE_THIRD) return new Promise(() => {});
            if (addFeed === 'site-failed' && typed === SITE_THIRD) return Promise.resolve({ status: 'error', reason: 'not-a-feed' });
            const preview = FIXTURE_SITE_PREVIEWS[typed];
            if (preview) return Promise.resolve({ status: 'preview', typed, preview });
          }
          return Promise.resolve(addView);
        },
      ),
    useNewAddress: (feedId) =>
      useAddress(
        addressView(newAddress),
        (url) => {
          log.moved.push({ id: feedId, url });
          if (newAddress === 'busy') return new Promise(() => {});
          // Idle and a preview find a working feed: the Feed keeps its name and Articles and works again, as the server records it.
          if (newAddress === 'idle' || newAddress === 'preview') {
            recover();
            return Promise.resolve({ kind: 'added', feedId });
          }
          return Promise.resolve({ kind: 'stay' });
        },
        (typed) => {
          log.looked.push(typed);
          // Previewing first (FEED-211): idle finds Kottke; another Feed's address is that Feed (T22); the rest answer as they start.
          if (newAddress === 'idle' || newAddress === 'preview') return Promise.resolve({ status: 'preview', typed, preview: FIXTURE_PREVIEW });
          if (newAddress === 'already') return Promise.resolve({ kind: 'already', title: 'Calm Notes', feedId: 'f2' });
          return Promise.resolve(addressView(newAddress));
        },
      ),
    useMarkRead: () => (id) => {
      log.read.push(id);
    },
    useLastUpdated: () => {
      useSyncExternalStore(subscribeArticles, () => articlesState);
      if (feeds === 'loading') return { status: 'loading' };
      return { status: 'ready', at: lastUpdatedAt() };
    },
    useRefresh: () => {
      // Re-reads the time whenever the world's Articles change, as the live query would.
      useSyncExternalStore(subscribeArticles, () => articlesState);
      const at = lastUpdatedAt();
      const pull = usePull(async () => {
        log.refreshes += 1;
        if (!spec.pull) return null;
        // `early`: the results are in before the pull answers; `late`: the test brings them with `arrive`.
        if (spec.pull === 'early') arrive();
        return FIXTURE_NOW;
      }, at);
      return spec.refreshing ? { ...pull, refreshing: true } : pull;
    },
  };
}

export type World = {
  /** What `<AppRoot environment>` takes. */
  environment: Environment;
  /** What `<AppRoot auth>` takes: a fixed auth that records what it's asked. */
  auth: Auth;
  signInLog: SignInLog;
  /** What `<AppRoot feeds>` takes: fixture Feeds and Articles that record what they're asked. */
  feeds: WorldFeeds;
  feedsLog: FeedsLog;
  /** What `<AppRoot place>` takes: the phone's store, holding the spec's place, counting its writes (FEE-130). */
  place: ReturnType<typeof memoryPlaceStore>;
  /** What `<AppRoot themeChoice>` takes: the phone's store for the Theme, holding the spec's (FEED-191). */
  themeChoice: ThemeChoiceStore;
  /** Where the router starts. */
  initialUrl: '/' | '/sign-in' | `/article/${string}` | `/?feed=${string}`;
  /** Puts back what the world changed: the Theme in effect before it. */
  dispose: () => void;
};

/** The environment a world gives the app, without applying anything. */
export function worldEnvironment(spec: WorldSpec): Environment {
  return {
    colorScheme: spec.colorScheme,
    reduceMotion: spec.reduceMotion ?? false,
    fontScale: spec.fontScale ?? 1,
    now: () => FIXTURE_NOW,
  };
}

const SIGN_IN_VIEWS: Record<NonNullable<WorldSpec['auth']>, SignInView> = {
  'signed-in': { status: 'idle' },
  'signed-out': { status: 'idle' },
  'signing-in': { status: 'busy' },
  'not-allowed': { status: 'error', kind: 'not-allowed' },
  failed: { status: 'error', kind: 'failed' },
};

/** A world's auth, without applying anything: fixed state, and a log of what it's asked. */
export function worldAuth(spec: WorldSpec, log: SignInLog = emptySignInLog()): Auth {
  const state = spec.auth ?? 'signed-in';
  const signedIn = state === 'signed-in';
  const account: Account = spec.account === 'no-name' ? { email: FIXTURE_ACCOUNT.email, initial: accountInitial({ email: FIXTURE_ACCOUNT.email }) } : FIXTURE_ACCOUNT;
  return {
    session: signedIn ? 'signed-in' : 'signed-out',
    account: signedIn ? account : null,
    signIn: SIGN_IN_VIEWS[state],
    signOut: async () => {
      log.signOuts += 1;
      // With no server, the real adapter still clears the phone's tokens: the fake resolves as it does.
    },
    signingOut: spec.signOut === 'busy',
    deleteAccount: async () => {
      log.deletes += 1;
    },
    deletion: spec.deleteAccount === 'busy' ? 'deleting' : spec.deleteAccount === 'failed' ? 'failed' : 'idle',
    startSignIn: () => {
      log.starts += 1;
    },
    completeSignIn: (link) => {
      log.completions.push(link);
    },
  };
}

const SECTION_URLS = {
  feeds: '/',
  // Adding a Feed is a sheet over Feeds (FEE-45): tests tap +, the gallery opens it at once.
  'add-feed': '/',
  article: `/article/${FIXTURE_ROWS[0].id}`,
} as const satisfies Record<NonNullable<WorldSpec['section']>, World['initialUrl']>;

export function createWorld(spec: WorldSpec): World {
  // The Theme in effect before the world pinned its own: yours, Light, Dark or following device settings (FEED-191).
  const before = Uniwind.hasAdaptiveThemes ? 'system' : Uniwind.currentTheme;
  Uniwind.setTheme(spec.colorScheme);
  const signInLog = emptySignInLog();
  const signedIn = (spec.auth ?? 'signed-in') === 'signed-in';
  const feedsLog: FeedsLog = emptyLog();

  return {
    environment: worldEnvironment(spec),
    auth: worldAuth(spec, signInLog),
    signInLog,
    feeds: worldFeeds(spec, feedsLog),
    feedsLog,
    themeChoice: memoryThemeChoiceStore(spec.theme ?? null),
    place: memoryPlaceStore(spec.place === undefined ? null : typeof spec.place === 'string' ? spec.place : JSON.stringify(spec.place)),
    initialUrl: !signedIn
      ? '/sign-in'
      : spec.feed && (spec.section ?? 'feeds') === 'feeds'
        ? `/?feed=${encodeURIComponent(spec.feed)}`
        : SECTION_URLS[spec.section ?? 'feeds'],
    dispose: () => Uniwind.setTheme(before),
  };
}

export type CatalogWorld = { id: string; label: string; spec: WorldSpec };
