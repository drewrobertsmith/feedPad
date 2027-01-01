import type { LegendListRef } from '@legendapp/list/react-native';
import { AnimatedLegendList } from '@legendapp/list/reanimated';
import { useRouter } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { RefreshControl, ToastAndroid, useWindowDimensions, View } from 'react-native';
import { Easing, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppButton } from '@/components/app-button';
import { AppText } from '@/components/app-text';
import { ChipSwitch, SlideRow, useChipSwitch } from '@/components/chip-switch';
import { ArticleRow } from '@/components/article-row';
import { isBriefRow, spaceAbove } from '@/components/article-row-style';
import { ArrivalProvider, ArrivingRow } from '@/components/arriving-row';
import { useScrollLine } from '@/components/scroll-line';
import { StatusBarBacking } from '@/components/status-bar-backing';
import { ArticleRowsSkeleton, ChipRowSkeleton } from '@/components/skeleton';
import { TopBar } from '@/components/top-bar';
import { useEnvironment } from '@/environment';
import { useAll, useChips, useOffline, useRefresh, useRemoveFeed, useRenameFeed, type FeedChip } from '@/feeds/feeds-data';
import { useHeldChips } from '@/feeds/held-order';
import { useNewArticles } from '@/feeds/use-new-articles';
import { useShownRows } from '@/feeds/use-shown-rows';
import { useShownTitle } from '@/feeds/use-shown-title';
import { usePlaceKeeper } from '@/navigation/place-context';
import { AccountButton } from '@/screens/account/account-sheet';
import { useSheet, useStartState } from '@/navigation/start-state';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { AddFeedSheet } from '@/screens/add-feed-sheet';
import { useChipEdit } from '@/screens/chip-edit';
import { ChipRow } from '@/screens/chip-row';
import { FloatingButton, useFloatingButtonRoom } from '@/screens/floating-button';
import { floatingButtonMode } from '@/screens/floating-button-motion';
import { FeedPageTop } from '@/screens/not-updating-notice';
import { useBackToTop } from '@/screens/scroll-to-top';
import { FeedsUpdatedLine } from '@/screens/updated-line';
import { spacing } from '@/theme/spacing';
import { motion } from '@/theme/motion';
import { themes } from '@/theme/tokens';

/**
 * How the rows below make room for a New Article at the top (FEE-104, FEED-219): Legend List moves each row on the
 * UI thread, eased on `motion.rowsArrive`, so a stream of arrivals never jumps. Remove animations moves nothing (Q17).
 */
const rowsMakeRoom = (reduceMotion: boolean) =>
  reduceMotion ? undefined : LinearTransition.duration(motion.rowsArrive.duration).easing(Easing.bezier(...motion.rowsArrive.easing));

/**
 * Removing a Feed (FEE-97, T23): Android's dialog asks first (Q32, FEE-49), saying its Articles go too. Once it's
 * gone, Feeds shows All (`onRemoved`); a remove that didn't reach the server says so and changes nothing (Q5).
 * `ask` opens the question for a chip; `dialog` is the question, to render once on the screen.
 */
function useConfirmRemove(onRemoved: () => void) {
  const remove = useRemoveFeed();
  const [asking, setAsking] = useState<FeedChip | null>(null);
  const removeFeed = async (chip: FeedChip) => {
    if ((await remove(chip.id)) === 'failed') ToastAndroid.show(`Couldn't remove ${chip.title}. Try again.`, ToastAndroid.SHORT);
    else onRemoved();
  };
  const dialog = (
    <ConfirmDialog
      open={asking !== null}
      title={`Remove ${asking?.title}?`}
      message="Its Articles go too."
      confirmLabel="Remove"
      onCancel={() => setAsking(null)}
      onConfirm={() => {
        setAsking(null);
        if (asking) void removeFeed(asking);
      }}
    />
  );
  return { ask: setAsking, dialog };
}

/** Renaming a Feed (D79): a name that didn't reach the server says so, and the old one is back (Q5). */
function useRenameChip() {
  const rename = useRenameFeed();
  return async (chip: FeedChip, name: string) => {
    if ((await rename(chip.id, name)) === 'failed') ToastAndroid.show(`Couldn't rename ${chip.title}. Try again.`, ToastAndroid.SHORT);
  };
}

/** Offline, a pull asks for nothing: the spinner ends at once and the line says why (FEE-32). */
const ignorePull = () => {};

/**
 * Pulling down (P15), unless the app is offline (FEE-32, Q5): then a pull can't reach the server, so nothing
 * is asked and no spinner waits for it, and the line under the title says why.
 */
function usePullUnlessOffline() {
  const { refreshing, refresh } = useRefresh();
  const offline = useOffline();
  return { refreshing: refreshing && !offline, onRefresh: offline ? ignorePull : refresh, offline };
}

/**
 * Your place in Feeds (FEE-130, Q4): the chip you're on and how far down its list, kept in memory and written when
 * the app leaves the screen (Q21). The list's Articles arrive after it opens, so a restored place is scrolled to
 * once there's room for it.
 */
function useListPlace(list: RefObject<LegendListRef | null>, selection: string | null, startAtOffset: number | undefined) {
  const keeper = usePlaceKeeper();
  const pending = useRef(startAtOffset ?? 0);
  useEffect(() => {
    keeper.update({ feed: selection ?? undefined });
  }, [keeper, selection]);
  return {
    onScroll: (offset: number) => keeper.update({ listOffset: offset }),
    onContentSizeChange: (_width: number, height: number) => {
      if (pending.current > 0 && height > pending.current) {
        list.current?.scrollToOffset({ offset: pending.current, animated: false });
        pending.current = 0;
      }
    },
  };
}

/**
 * The chip asked for: the link's (`?feed=`), or else the one you left (FEE-130), until you choose one. All is no
 * `?feed=`, so the restored chip is held here, not written into the link, and any choice lets it go (FEE-146).
 */
function useChosenFeed(feed: string | undefined) {
  const keeper = usePlaceKeeper();
  const router = useRouter();
  const [restored, setRestored] = useState(() => keeper.restored?.feed);
  const select = (feedId: string | null) => {
    setRestored(undefined);
    router.setParams({ feed: feedId ?? undefined });
  };
  return { asked: feed ?? restored, select };
}

/**
 * A chip you choose starts at its top (FEED-190, D69): once its rows are the ones shown, the list goes to the top
 * before paint. Only a chip you choose: the chip a restart or a link opens on keeps its place (FEE-130). The function
 * it returns takes the chip chosen (null for All), and answers whether the list is going to the top.
 */
function useChosenChipAtTop(list: RefObject<LegendListRef | null>, shownChip: string | null) {
  const [chosen, setChosen] = useState<{ chip: string | null } | null>(null);
  /** How many times a chosen chip's rows have come in: each time, the list goes to the top. */
  const [arrivals, setArrivals] = useState(0);
  // Derived during render, as React recommends for adjusting state to new props.
  if (chosen && shownChip === chosen.chip) {
    setChosen(null);
    setArrivals((count) => count + 1);
  }
  useLayoutEffect(() => {
    if (arrivals > 0) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [list, arrivals]);
  // The chip already shown keeps its place.
  return (chip: string | null) => {
    if (chip === shownChip) return false;
    setChosen({ chip });
    return true;
  };
}

/** A row's usual height, for the list's first layout before rows measure themselves. */
const ESTIMATED_ROW = 112;

/** How near the top still counts as at the top, where new Articles are in view (FEE-102). */
const AT_TOP = spacing.related;
/** How many window heights down counts as far down, where the floating button goes back to the top (FEED-178). */
const FAR_DOWN_SCREENS = 2;

/**
 * The Feeds section: All, or one Feed's Articles, newest first (Q1, P5, P12), under the chip
 * row (P9). The chosen chip lives in the route (`?feed=`), so it can be linked to (until you choose, the one you
 * left stands in for an empty one: FEE-130, FEE-146); a link's value is untrusted, so anything but one of the User's chips means All (Q25).
 * Adding a Feed is a sheet over it, from the floating button (FEE-45, FEED-176); removing or renaming one is on its chip, long-pressed (D79). New Articles that
 * arrive while you're scrolled down wait above you, your place held, and the floating button says so (FEE-102, FEED-178).
 * `startAtOffset` opens the list where you left it (FEE-130). A state gallery world may start with a sheet or a
 * chip being edited, or the list scrolled to a row, through its start state (FEE-105).
 */
export function FeedsScreen({
  feed,
  startAtOffset,
}: {
  feed?: string;
  startAtOffset?: number;
}) {
  const { startAtRow } = useStartState();
  const insets = useSafeAreaInsets();
  const { asked, select } = useChosenFeed(feed);
  // On a Feed, chips change place only when you arrive (FEE-154); on All, as the server's order changes (FEE-157).
  // The row, the chosen chip's place and the slide all read this order.
  const chipsView = useHeldChips(useChips(), asked);
  const chips = chipsView.status === 'ready' ? chipsView.chips : [];
  // All or one of the User's Feeds; anything else in a link, `pinned` included (FEE-94), means All (Q25).
  const selectedChip = chips.find((chip) => chip.id === asked) ?? null;
  const selection = selectedChip?.id ?? null;
  const all = useAll(selection);
  // The chosen chip's place in the row: All is 0, then each chip in order.
  const order = ['', ...chips.map((chip) => chip.id)];
  const chipIndex = order.indexOf(selection ?? '');
  // What the list shows: the last ready rows while a newly chosen Feed's load (FEE-42).
  const { colorScheme, reduceMotion } = useEnvironment();
  // The rows on screen: the old chip's stay while they leave, so everything below reads what's shown (FEE-116).
  const { shown, slide } = useChipSwitch(useShownRows(all, chipIndex, selection), reduceMotion);
  // Read from what's shown, as the rows are, not from the chip just tapped (FEED-237).
  const title = useShownTitle(shown.chip, chips);
  // All mixes Feeds, so its rows name theirs; one Feed's chip already names it (P20).
  const rowsNameFeeds = order[shown.index] === '';
  // Scrolled down, new Articles wait above you, and the list holds your place (FEE-102); at the top they're in view.
  const list = useRef<LegendListRef>(null);
  const [atTop, trackTop] = useScrollLine(startAtRow === undefined && startAtOffset === undefined, (offset) => offset <= AT_TOP);
  // Far down, the floating button takes you back to the top (FEED-178); a list opened far down starts there.
  const farLine = FAR_DOWN_SCREENS * useWindowDimensions().height;
  const [farDown, trackFarDown] = useScrollLine((startAtOffset ?? 0) > farLine, (offset) => offset > farLine);
  const chooseAtTop = useChosenChipAtTop(list, shown.chip);
  /**
   * Chooses a chip, which starts at its top: the list counts as there from now, so it doesn't anchor on the old
   * chip's rows (D46) and the floating button is + again.
   */
  const choose = (feedId: string | null) => {
    if (chooseAtTop(feedId)) {
      trackTop(0);
      trackFarDown(0);
    }
    select(feedId);
  };
  // At the top, a batch streams in one Article at a time (FEED-219): the list shows what's in so far.
  const newArticles = useNewArticles(order[shown.index] ?? '', shown.articles, atTop);
  const backToTop = useBackToTop(list, reduceMotion);
  const goToTop = () => {
    newArticles.clear();
    backToTop.go();
  };
  const { refreshing, onRefresh, offline } = usePullUnlessOffline();
  const theme = themes[colorScheme];
  const noFeeds = chipsView.status === 'ready' && chips.length === 0;
  // Offline, nothing is on its way: the "Updated" line says so instead (Q5).
  const onItsWay = (view: { status: string }) => !offline && view.status === 'loading';
  const empty = all.status === 'ready' && all.articles.length === 0;

  const listPlace = useListPlace(list, selection, startAtOffset);
  // Adding a Feed is the floating button once there are Feeds (FEED-176); the empty state has its own button.
  const floating = chips.length > 0;
  const floatingRoom = useFloatingButtonRoom();
  const [adding, setAdding] = useSheet('add-feed');
  const addFeed = () => setAdding(true);
  // A Feed added, or one already followed: the sheet closes on its chip (FEE-45, T22).
  const showFeed = (feedId: string) => {
    setAdding(false);
    choose(feedId);
  };
  const { ask: confirmRemove, dialog: removeDialog } = useConfirmRemove(() => choose(null));
  const chipEdit = useChipEdit();
  const renameChip = useRenameChip();
  const addSheet = <AddFeedSheet open={adding} onClose={() => setAdding(false)} onFeed={showFeed} />;

  const header = (
    <View className="gap-group pb-related" style={{ paddingTop: insets.top + spacing.group }}>
      <TopBar
        title={title}
        summary={<FeedsUpdatedLine refreshing={refreshing} offline={offline} streaming={newArticles.streaming} />}
        trailing={<AccountButton />}
      />
      {chips.length > 0 ? (
        <ChipRow chips={chips} selected={selection} onSelect={choose} onRemove={confirmRemove} onRename={renameChip} edit={chipEdit} />
      ) : (
        <ChipRowSkeleton waiting={onItsWay(chipsView)} />
      )}
      {selectedChip && selection === selectedChip.id ? (
        // A Feed's page: whether it's not updating (FEE-127), and never a dead end when it has no Articles (Q34).
        <FeedPageTop
          key={selectedChip.id}
          chip={selectedChip}
          empty={empty}
          onRemove={() => confirmRemove(selectedChip)}
          onFeed={choose}
        />
      ) : null}
    </View>
  );

  if (noFeeds) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <View className="gap-group px-edge pt-group">
          <AppText variant="reading" className="text-text-muted">
            Add a Feed to see its Articles here.
          </AppText>
          <AppButton label="Add a Feed" tone="primary" onPress={addFeed} />
        </View>
        <StatusBarBacking raised={false} />
        {addSheet}
      </View>
    );
  }

  return (
    <View testID="feeds-screen" className="flex-1 bg-background" {...chipEdit.outside}>
      <ChipSwitch index={shown.index} slide={slide}>
        <ArrivalProvider arrived={newArticles.arrived}>
        <AnimatedLegendList
          ref={list}
          // Back to top scrolls it on the UI thread, over rows already drawn (FEED-178).
          refScrollView={backToTop.scrollView}
          drawDistance={backToTop.drawDistance}
          testID="all-list"
          // A renamed chip's Save counts on the first tap, with the keyboard up (D79).
          keyboardShouldPersistTaps="handled"
          data={newArticles.articles}
          // New Articles at the top push the rows below down on the UI thread (FEE-104, FEED-219).
          itemLayoutAnimation={rowsMakeRoom(reduceMotion)}
          // Your place holds when Articles arrive above you; at the top they push in, in view (FEE-102).
          maintainVisibleContentPosition={{ data: !atTop }}
          initialScrollIndex={startAtRow}
          initialScrollOffset={startAtOffset}
          onContentSizeChange={listPlace.onContentSizeChange}
          // A finger on the list ends the way back to the top where it is (FEED-178).
          onScrollBeginDrag={backToTop.stop}
          onScroll={(event) => {
            trackTop(event.nativeEvent.contentOffset.y);
            trackFarDown(event.nativeEvent.contentOffset.y);
            backToTop.track(event.nativeEvent.contentOffset.y);
            listPlace.onScroll(event.nativeEvent.contentOffset.y);
          }}
          keyExtractor={(article) => article.id}
          // A row in the same place on both chips' lists is drawn again when rows start or stop naming their Feeds (FEED-240).
          extraData={rowsNameFeeds}
          renderItem={({ item, index }) => (
            <SlideRow>
              <ArrivingRow id={item.id}>
                <View testID="row-space" className={spaceAbove(isBriefRow(item, rowsNameFeeds), index > 0 && isBriefRow(newArticles.articles[index - 1], rowsNameFeeds))}>
                  <ArticleRow article={item} feedNamed={rowsNameFeeds} />
                </View>
              </ArrivingRow>
            </SlideRow>
          )}
          estimatedItemSize={ESTIMATED_ROW}
          // Rows hold small state (a favicon that failed): a reused row must start fresh.
          recycleItems={false}
          ListHeaderComponent={header}
          ListEmptyComponent={<ArticleRowsSkeleton waiting={onItsWay(all)} />}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              progressViewOffset={insets.top}
              colors={[theme.accent]}
              progressBackgroundColor={theme.surface}
            />
          }
          className="flex-1 bg-background"
          // Room to scroll the last row clear of the floating button (FEED-176).
          contentContainerStyle={{ paddingBottom: insets.bottom + floatingRoom }}
        />
        </ArrivalProvider>
      </ChipSwitch>
      {/* Edge-to-edge (Q18): the rows scroll behind the status bar, under this strip (FEED-193). */}
      <StatusBarBacking raised={!atTop} />
      {floating ? (
        <FloatingButton mode={floatingButtonMode(newArticles.waiting, farDown)} sunk={adding} onAdd={addFeed} onTop={goToTop} />
      ) : null}
      {addSheet}
      {removeDialog}
    </View>
  );
}
