import { useAction, useConvex, useConvexAuth, useConvexConnectionState, useMutation, useQuery } from 'convex/react';
import type { FunctionArgs, FunctionReference } from 'convex/server';
import { useEffect, useState, type ReactNode } from 'react';

import { api } from '../../convex/_generated/api';
import { useAuth } from '@/auth/auth-context';
import { connectionOf, type Connection } from '@/feeds/connection';
import {
  FeedsContext,
  isAddress,
  type AddFeedReason,
  type AddFeedView,
  type AddressForm,
  type AddOutcome,
  type AllView,
  type FeedChoice,
  type FeedPreview,
  type ArticleView,
  type ChipsView,
  type RemoveFeed,
  type RenameFeed,
  type TryAgain,
  type FeedsData,
  type LastUpdatedView,
  type LinkGroup,
} from '@/feeds/feeds-data';
import { usePull } from '@/feeds/use-pull';
import { trail, type TrailAction } from '@/monitoring/trail';

/**
 * A query that runs only while signed in, and not while the Account is being deleted. Every User
 * query refuses a caller without a session (Q10), and the session ends before the route guard
 * leaves Feeds: on signing out (FEE-35), and the moment `deleteAccount` revokes it on the server
 * (FEE-36). A query still subscribed then would throw; skipped, it just stops, and comes back if
 * the delete fails.
 */
function useSignedInQuery<Query extends FunctionReference<'query'>>(query: Query, args: FunctionArgs<Query> | 'skip') {
  const { isAuthenticated } = useConvexAuth();
  const { deletion } = useAuth();
  const live = isAuthenticated && deletion !== 'deleting';
  return useQuery(query, ...((live ? [args] : ['skip']) as [FunctionArgs<Query> | 'skip']));
}

/**
 * The titles of the Articles the lists have shown, by id, so the Reading view can show an Article's headline
 * from its first frame, before the Article itself arrives (FEE-48). Only titles the User already saw; kept in
 * memory for this run of the app, at most `TITLES_KEPT` of them, and forgotten when the User signs out.
 */
const shownTitles = new Map<string, string>();
const TITLES_KEPT = 500;

function rememberTitles(articles: { id: string; title?: string }[] | undefined) {
  for (const { id, title } of articles ?? []) {
    shownTitles.delete(id);
    // An untitled Article has no headline to carry (FEED-179).
    if (title !== undefined) shownTitles.set(id, title);
  }
  for (const oldest of shownTitles.keys()) {
    if (shownTitles.size <= TITLES_KEPT) break;
    shownTitles.delete(oldest);
  }
}

function useAll(feedId: string | null): AllView {
  const articles = useSignedInQuery(api.articles.all, feedId === null ? {} : { feedId });
  useEffect(() => rememberTitles(articles), [articles]);
  return articles === undefined ? { status: 'loading' } : { status: 'ready', articles };
}

function useChips(): ChipsView {
  const chips = useSignedInQuery(api.feeds.chips, {});
  return chips === undefined ? { status: 'loading' } : { status: 'ready', chips };
}

function useArticle(id: string): ArticleView {
  const article = useSignedInQuery(api.articles.get, { id });
  useEffect(() => trail('article.opened', { articleId: id }), [id]);
  if (article === undefined) return { status: 'loading', title: shownTitles.get(id) };
  return article === null ? { status: 'missing' } : { status: 'ready', article };
}

/** How long a touched row's Article keeps loading for the Reading view to pick up (FEE-114). */
const PREFETCH_KEPT = 5000;

/**
 * The Articles touched rows are holding, by id: one watch each, and when it's let go. Never two watches of one
 * Article: the React Compiler gives every prefetch the same empty callback, and Convex crashed letting go of the
 * second of two watches sharing one (FEE-143, FEEDPAD-X).
 */
const held = new Map<string, { stop: () => void; timer: ReturnType<typeof setTimeout> }>();

function letGo(id: string) {
  const watch = held.get(id);
  if (!watch) return;
  clearTimeout(watch.timer);
  held.delete(id);
  watch.stop();
}

function usePrefetchArticle() {
  const client = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const { deletion } = useAuth();
  return (id: string) => {
    // Only while signed in, as every query here (`useSignedInQuery`).
    if (!isAuthenticated || deletion === 'deleting') return;
    // Watched briefly: the Reading view's own query shares it if it opens, and it's let go either way (Q20).
    // Touched again while held, it's held five seconds more instead of watched twice.
    const watch = held.get(id);
    if (watch) clearTimeout(watch.timer);
    const stop = watch?.stop ?? client.watchQuery(api.articles.get, { id }).onUpdate(() => {});
    held.set(id, { stop, timer: setTimeout(() => letGo(id), PREFETCH_KEPT) });
    trail('article.prefetched', { articleId: id });
  };
}

type PreviewResult = { ok: true; preview: FeedPreview; site?: { choices: FeedChoice[]; chosen: string } } | Exclude<AddressResult, { ok: true }>;

type AddressResult =
  | { ok: true; feedId: string }
  | { ok: false; reason: 'already-added'; title: string; feedId: string }
  | { ok: false; reason: 'choose'; choices: { url: string; title: string }[] }
  | { ok: false; reason: 'choose-links'; groups: LinkGroup[] }
  | { ok: false; reason: AddFeedReason | 'not-found' };

/**
 * A form that sends an address to the server: adding a Feed, or giving one a new address (FEE-129). Only an address
 * is sent; anything else (a name, say) never is (FEE-96).
 */
function useAddressForm(
  send: (url: string, links?: string[]) => Promise<AddressResult>,
  action: Extract<TrailAction, 'feed.added' | 'feed.new-address'>,
  feedId?: string,
  find?: (url: string, links?: string[]) => Promise<PreviewResult>,
): AddressForm {
  const [view, setView] = useState<AddFeedView>({ status: 'idle' });

  /** Text that isn't an address is the invalid-address error, and never sent (FEE-96). */
  const refused = (text: string) => {
    if (isAddress(text)) return false;
    setView({ status: 'error', reason: 'invalid-url' });
    return true;
  };
  /**
   * A miss, as the view shows it: the choice, a page's groups of links for `typed` (FEED-228), or the error. A Feed
   * removed meanwhile can't be reached at any address.
   */
  const missed = (result: Extract<AddressResult, { ok: false }>, typed: string) => {
    if (result.reason === 'choose') setView({ status: 'choose', choices: result.choices });
    else if (result.reason === 'choose-links') setView({ status: 'choose-links', typed, groups: result.groups });
    else if (result.reason !== 'already-added') setView({ status: 'error', reason: result.reason === 'not-found' ? 'unreachable' : result.reason });
  };

  /** Previewing (FEED-208): finds the Feed as adding would, and adds nothing. */
  const look = find
    ? async (typed: string, links?: string[]): Promise<AddOutcome> => {
        const text = typed.trim();
        if (refused(text)) return { kind: 'stay' };
        setView({ status: 'looking' });
        try {
          const result = await find(text, links);
          trail('feed.previewed', result.ok ? { outcome: 'ok' } : outcomeOf(result, feedId));
          if (result.ok)
            setView({ status: 'preview', typed: text, preview: result.preview, ...(result.site ? { site: result.site } : {}), ...(links ? { links } : {}) });
          else if (result.reason === 'already-added') {
            setView({ status: 'idle' });
            return { kind: 'already', title: result.title, feedId: result.feedId };
          } else missed(result, text);
          return { kind: 'stay' };
        } catch {
          trail('feed.previewed', { outcome: 'failed' });
          setView({ status: 'error', reason: 'unreachable' });
          return { kind: 'stay' };
        }
      }
    : undefined;

  /**
   * Previews another of a site's feeds in place of the one shown (FEED-210): the preview stays, saying which is coming,
   * until it's found; one that fails leaves it, saying why. Spends one of the allowance, as any preview does (T60).
   */
  const pick =
    find && view.status === 'preview' && view.site
      ? async (url: string): Promise<AddOutcome> => {
          if (view.status !== 'preview' || !view.site) return { kind: 'stay' };
          const shown = view;
          const site = { choices: shown.site!.choices, chosen: shown.site!.chosen };
          setView({ ...shown, site: { ...site, picking: url } });
          try {
            const result = await find(url);
            trail('feed.previewed', result.ok ? { outcome: 'ok' } : outcomeOf(result, feedId));
            if (result.ok) {
              setView({ ...shown, preview: result.preview, site: { ...site, chosen: url } });
              return { kind: 'stay' };
            }
            if (result.reason === 'already-added') {
              setView({ ...shown, site });
              return { kind: 'already', title: result.title, feedId: result.feedId };
            }
            setView({ ...shown, site: { ...site, failed: result.reason === 'choose' || result.reason === 'choose-links' || result.reason === 'not-found' ? 'unreachable' : result.reason } });
          } catch {
            trail('feed.previewed', { outcome: 'failed' });
            setView({ ...shown, site: { ...site, failed: 'unreachable' } });
          }
          return { kind: 'stay' };
        }
      : undefined;

  const add = async (typed: string, links?: string[]): Promise<AddOutcome> => {
    const text = typed.trim();
    if (refused(text)) return { kind: 'stay' };
    setView({ status: 'busy' });
    try {
      const result = await send(text, links);
      trail(action, outcomeOf(result, feedId));
      if (result.ok) {
        setView({ status: 'idle' });
        return { kind: 'added', feedId: result.feedId };
      }
      if (result.reason === 'already-added') {
        setView({ status: 'idle' });
        return { kind: 'already', title: result.title, feedId: result.feedId };
      }
      missed(result, text);
      return { kind: 'stay' };
    } catch {
      // The call itself failed (no connection, or the server is down).
      trail(action, { outcome: 'failed', ...(feedId ? { feedId } : {}) });
      setView({ status: 'error', reason: 'unreachable' });
      return { kind: 'stay' };
    }
  };

  if (!look) return { view, add };
  return pick ? { view, add, look, pick } : { view, add, look };
}

/** What an address form's answer leaves in the trail: its outcome and the Feed it names, never the address (Q12). */
function outcomeOf(result: AddressResult, feedId: string | undefined) {
  if (result.ok) return { outcome: 'added' as const, feedId: result.feedId };
  if (result.reason === 'already-added') return { outcome: 'already' as const, feedId: result.feedId };
  const of = feedId ? { feedId } : {};
  return result.reason === 'choose' || result.reason === 'choose-links' ? { outcome: 'choose' as const, ...of } : { outcome: 'failed' as const, ...of };
}

function useAddFeed(): AddressForm {
  const addFeed = useAction(api.feeds.add);
  const preview = useAction(api.feeds.preview);
  return useAddressForm(
    (url, links) => addFeed({ url, ...(links ? { links } : {}) }),
    'feed.added',
    undefined,
    (url, links) => preview({ url, ...(links ? { links } : {}) }),
  );
}

function useNewAddress(feedId: string): AddressForm {
  const newAddress = useAction(api.feeds.newAddress);
  const preview = useAction(api.feeds.preview);
  // Previewed first (FEED-211), with the Feed named so its own address isn't "already followed".
  return useAddressForm((url) => newAddress({ id: feedId, url }), 'feed.new-address', feedId, (url) => preview({ url, id: feedId }));
}

function useRefresh() {
  const refreshAll = useAction(api.feeds.refreshAll);
  const at = useSignedInQuery(api.feeds.lastUpdated, {});
  // A failed pull changes nothing on screen; the schedule keeps Feeds fresh regardless. A pull's results
  // reach the line and the rows together, after the pull answers: "Updating…" lasts until then (FEE-103).
  const run = () =>
    refreshAll().then(
      (until) => (trail('feeds.refreshed', { outcome: 'ok' }), until),
      () => (trail('feeds.refreshed', { outcome: 'failed' }), null),
    );
  return usePull(run, at);
}

function useMarkRead() {
  const markRead = useMutation(api.articles.markRead);
  return (id: string) => {
    // Read is best-effort: a dropped call leaves the Article undimmed, nothing worse.
    trail('article.read', { articleId: id });
    void markRead({ id }).catch(() => null);
  };
}

function useRemoveFeed(): RemoveFeed {
  const remove = useMutation(api.feeds.remove);
  return async (id) => {
    const outcome = (await remove({ id }).catch(() => null)) ? 'ok' : 'failed';
    trail('feed.removed', { feedId: id, outcome });
    return outcome;
  };
}

function useRenameFeed(): RenameFeed {
  // The chip takes its new name at once, and gives it back if the server never does. Cleared, only the server knows the site's.
  const rename = useMutation(api.feeds.rename).withOptimisticUpdate((store, { id, name }) => {
    const chips = store.getQuery(api.feeds.chips, {});
    if (chips && name) store.setQuery(api.feeds.chips, {}, chips.map((chip) => (chip.id === id ? { ...chip, title: name } : chip)));
  });
  return async (id, name) => {
    const outcome = (await rename({ id, name }).catch(() => null))?.ok ? 'ok' : 'failed';
    trail('feed.renamed', { feedId: id, outcome });
    return outcome;
  };
}

function useTryAgain(feedId: string): TryAgain {
  const fetchNow = useAction(api.feeds.tryAgain);
  const [trying, setTrying] = useState(false);
  const tryAgain = () => {
    if (trying) return;
    setTrying(true);
    // Whatever it finds, the chips' live query shows; a call that never reached the server changes nothing (Q5).
    void fetchNow({ id: feedId })
      .then(
        () => trail('feed.try-again', { feedId, outcome: 'ok' }),
        () => trail('feed.try-again', { feedId, outcome: 'failed' }),
      )
      .finally(() => setTrying(false));
  };
  return { trying, tryAgain };
}

function useLastUpdated(): LastUpdatedView {
  const at = useSignedInQuery(api.feeds.lastUpdated, {});
  return at === undefined ? { status: 'loading' } : { status: 'ready', at };
}

function useConnection(): Connection {
  return connectionOf(useConvexConnectionState());
}

const convexFeeds: FeedsData = {
  useAll,
  useChips,
  useRemoveFeed,
  useRenameFeed,
  useTryAgain,
  useArticle,
  usePrefetchArticle,
  useAddFeed,
  useNewAddress,
  useRefresh,
  useMarkRead,
  useLastUpdated,
  useConnection,
};

/** The app's Feeds and Articles, from Convex. Sits inside `ConvexAuth`, which owns the client. */
export function ConvexFeeds({ children }: { children: ReactNode }) {
  // Signing out, or deleting the Account, forgets the titles the lists showed: another account never sees them.
  // It lets go of every Article a touched row was holding, too.
  const { isAuthenticated } = useConvexAuth();
  useEffect(() => {
    if (isAuthenticated) return;
    shownTitles.clear();
    for (const id of [...held.keys()]) letGo(id);
  }, [isAuthenticated]);
  return <FeedsContext value={convexFeeds}>{children}</FeedsContext>;
}
