import { useEffect, useRef, useState } from 'react';
import { Animated, View, type LayoutChangeEvent, type PressableProps, type ScrollViewInstance } from 'react-native';
import Reanimated, { cubicBezier, Easing, LinearTransition } from 'react-native-reanimated';

import { AppSymbol } from '@/components/app-symbol';
import { DepthPressable } from '@/components/depth-pressable';
import { IN_SCROLLER_PRESS_DELAY } from '@/components/press-delay';
import { FeedIcon } from '@/components/feed-icon';
import { useEnvironment, useMinuteClock, useSizeScale } from '@/environment';
import type { FeedChip } from '@/feeds/feeds-data';
import { EDIT_ROOM, EditButton, EditRoom, NameField, type ChipEdit, type EditStage } from '@/screens/chip-edit';
import { useChipMoves } from '@/screens/chip-moves';
import { chipLabel, chipSettle, chipTone, fadeRanges, notUpdating, revealOffset, transparent, type ChipTone } from '@/screens/chip-row-layout';
import { motion } from '@/theme/motion';
import { typeScale } from '@/theme/type';
import { CHIP_CORNER, ON_CHOSEN, SHADOW_REACH } from '@/theme/depth';
import { spacing } from '@/theme/spacing';
import { themes } from '@/theme/tokens';

const ICON = 20;
/** A chip's height at the default font size; larger text makes it taller (Q16). */
const HEIGHT = 40;
/** The not-updating badge: its glyph, and the notch of page colour it sits in on the chip's corner (FEE-126). */
const BADGE = 16;
const NOTCH = 24;
/** How wide the fade is where the row runs off-screen (FEE-44). */
const FADE = spacing.section;

/**
 * One chip: a tab in the row. A flat pill, or filled Gold with squarer corners when chosen (FEED-234), so shape says it
 * as well as colour; what it shows is its children: a Feed's icon and name.
 */
function Chip({
  accessibleName,
  selected,
  children,
  notUpdating: failing = false,
  raised = false,
  ...props
}: {
  accessibleName: string;
  selected: boolean;
  children: React.ReactNode;
  /** Its Feed has failed every try for a day (FEE-126): a badge on its corner, and its name says so. */
  notUpdating?: boolean;
  /** Raised as a chip picked up: riding on top while the row reorders (FEE-157), or being edited (D79). Gold stays Gold. */
  raised?: boolean;
} & Pick<PressableProps, 'onPress' | 'onLongPress' | 'accessible' | 'accessibilityActions' | 'onAccessibilityAction'>) {
  const settle = useChipSettle();
  const badgeRoom = useBadgeRoom();
  const pill = Math.max(HEIGHT, typeScale.chip.lineHeight * useSizeScale() + 2 * spacing.related) / 2;
  return (
    <>
      <DepthPressable
        {...props}
        level={selected ? 'chosen' : raised ? 'raised' : 'tonal'}
        corner={selected ? CHIP_CORNER.chosen : pill}
        pressedCorner={CHIP_CORNER.pressed}
        settle={settle}
        role="tab"
        aria-label={failing ? `${accessibleName}, not updating` : accessibleName}
        aria-selected={selected}
        // The row scrolls sideways: a swipe that starts on a chip never sinks it (FEE-147).
        unstable_pressDelay={IN_SCROLLER_PRESS_DELAY}
        // Drawn 40 tall, touched at 48 (FEED-240): half the gap to the next chip, so two never overlap.
        hitSlop={spacing.inside}
        // Its label identifies it, at 4.5:1 on every face (Q14, D26).
        className="flex-row items-center gap-inside px-group py-related"
        style={[{ minHeight: HEIGHT }, failing && { paddingRight: spacing.group + badgeRoom }]}
      >
        {children}
      </DepthPressable>
      {failing ? <NotUpdatingBadge tone={chipTone({ selected })} /> : null}
    </>
  );
}

/** The room a badged chip makes on its right, so its name never runs under the badge's notch, at any size. */
function useBadgeRoom() {
  return (NOTCH / 4) * useSizeScale();
}

/**
 * A Feed's chip. A long-press opens it in place (D79), with Remove and Rename at its ends, or closes it again; Rename
 * turns its name into a field. TalkBack offers both as actions by name (Q15).
 */
function FeedChipTab({
  chip,
  selected,
  lifted,
  failing,
  stage,
  edit,
  onSelect,
  onRemove,
  onRename,
}: {
  chip: FeedChip;
  selected: boolean;
  lifted: boolean;
  failing: boolean;
  /** Where its editing is up to, when it's the chip being edited. */
  stage?: EditStage;
  edit: ChipEdit;
  onSelect: () => void;
  onRemove: () => void;
  onRename: (name: string) => void;
}) {
  const badgeRoom = useBadgeRoom();
  const open = stage === 'choosing' || stage === 'naming';
  const naming = stage === 'naming';
  const [draft, setDraft] = useState<string | null>(null);
  // Derived during render, as React recommends: a name left unsaved is forgotten.
  if (!naming && draft !== null) setDraft(null);
  const save = () => {
    const name = (draft ?? chip.title).trim();
    edit.close();
    if (name !== chip.title) onRename(name);
  };
  const remove = () => {
    edit.close();
    onRemove();
  };
  return (
    <>
      <Chip
        raised={lifted || open}
        // A Return is told in the chip's name too, so the lit look isn't only visual (FEE-157).
        accessibleName={chip.returned ? `${chip.title}, new post` : chip.title}
        selected={selected}
        notUpdating={failing}
        // While it holds a field it's no control itself, so TalkBack reaches the field.
        accessible={!naming}
        onPress={naming ? undefined : open ? edit.close : onSelect}
        onLongPress={open ? edit.close : () => edit.edit(chip.id)}
        accessibilityActions={[
          { name: 'rename', label: `Rename ${chip.title}` },
          { name: 'remove', label: `Remove ${chip.title}` },
        ]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          if (actionName === 'rename') edit.name(chip.id);
          if (actionName === 'remove') remove();
        }}
      >
        <EditRoom side="left" open={stage === 'choosing'} />
        <FeedIcon key={chip.faviconUrl} url={chip.faviconUrl} title={chip.title} size={ICON} fallback="none" />
        {naming ? (
          <NameField onGold={selected} value={draft ?? chip.title} onChange={setDraft} onSubmit={save} />
        ) : (
          <ChipLabel label={chipLabel(chip.title)} tone={chipTone({ selected, lit: chip.returned })} />
        )}
        <EditRoom side="right" open={open} />
      </Chip>
      {stage ? (
        <>
          <EditButton onGold={selected} side="left" does="remove" label={`Remove ${chip.title}`} shown={stage === 'choosing'} onPress={remove} />
          <EditButton
            onGold={selected}
            side="right"
            inset={failing ? badgeRoom : 0}
            does={naming ? 'save' : 'rename'}
            label={naming ? 'Save name' : `Rename ${chip.title}`}
            shown={open}
            onPress={naming ? save : () => edit.name(chip.id)}
          />
        </>
      ) : null}
    </>
  );
}

/**
 * A Feed that has stopped updating (FEE-126): a warning glyph in its chip's label tone (no new colour, Q30),
 * notched into the page colour on the chip's top-right corner, so it reads as a mark on that chip and not a
 * control. It takes no touch, and TalkBack hears it in the chip's name. It grows with the font size (Q16).
 */
function NotUpdatingBadge({ tone }: { tone: ChipTone }) {
  const { colorScheme } = useEnvironment();
  const notch = NOTCH * useSizeScale();
  return (
    <View
      testID="not-updating-badge"
      pointerEvents="none"
      accessible={false}
      className="absolute items-center justify-center rounded-full bg-background"
      style={{ top: -notch / 3, right: -notch / 4, width: notch, height: notch }}
    >
      <AppSymbol name={{ ios: 'exclamationmark.triangle', android: 'warning' }} size={BADGE} tintColor={themes[colorScheme][tone]} />
    </View>
  );
}

/** How a chip changes state (FEE-117): eased, or at once with Remove animations on (Q17). */
function useChipSettle() {
  return chipSettle(useEnvironment().reduceMotion);
}

/**
 * A chip's words, in `chipTone`'s colour (Midnight on the chosen chip's Gold), easing with the chip's face (FEE-117). Drawn
 * as the chip variant (D6), like `AppText`, which takes no style to ease. TalkBack hears the chip's own name.
 */
function ChipLabel({ label, tone }: { label: string; tone: ChipTone }) {
  const { colorScheme, fontScale } = useEnvironment();
  const { duration, easing } = useChipSettle();
  const { fontSize, lineHeight, ...face } = typeScale.chip;
  return (
    <Reanimated.Text
      accessible={false}
      numberOfLines={1}
      style={{
        ...face,
        fontSize: fontSize * fontScale,
        lineHeight: lineHeight * fontScale,
        color: tone === 'accent' ? ON_CHOSEN.text : themes[colorScheme][tone],
        transitionProperty: 'color',
        transitionDuration: duration,
        transitionTimingFunction: cubicBezier(...easing),
      }}
    >
      {label}
    </Reanimated.Text>
  );
}

/**
 * The chip row under the Feeds top bar (P5, P9, D12): All, then the Feeds in the server's order. For
 * choosing what to read: adding a Feed is the floating button (FEED-176), and a Feed's other actions,
 * Remove and Rename, wait behind a long-press (D79). Where the row runs off-screen it fades, and a chip chosen
 * from elsewhere (a link), or opened for editing, scrolls into view.
 */
export function ChipRow({
  chips,
  selected,
  onSelect,
  onRemove,
  onRename,
  edit,
}: {
  chips: FeedChip[];
  /** The chosen Feed's id, or null for All. */
  selected: string | null;
  onSelect: (feedId: string | null) => void;
  /** Remove chosen on a Feed's chip, or by TalkBack: the screen asks first (T23). */
  onRemove: (chip: FeedChip) => void;
  onRename: (chip: FeedChip, name: string) => void;
  /** The chip being edited, held by the screen, which hears touches outside it (D79). */
  edit: ChipEdit;
}) {
  const { colorScheme, reduceMotion } = useEnvironment();
  const background = themes[colorScheme].background;
  // A day of failing is told on the app's own clock, so a badge appears without the server saying so again.
  const now = useMinuteClock();
  // Room above the chips for a badge's notch, so the row never clips it (FEE-126).
  const badgeRoom = (NOTCH / 3) * useSizeScale();
  const scroller = useRef<ScrollViewInstance>(null);
  /** Each chip's place in the row, by Feed id (All is ''), measured as it lays out. */
  const chipAt = useRef(new Map<string, { x: number; width: number }>());
  const place = (event: LayoutChangeEvent, id: string) => {
    const { x, width } = event.nativeEvent.layout;
    chipAt.current.set(id, { x, width });
  };
  const [row, setRow] = useState({ width: 0, content: 0 });
  /** Where the row is scrolled to: native for the fades, a ref for the reveal (no React state on a scroll). */
  const [scroll] = useState(() => new Animated.Value(0));
  const scrollX = useRef(0);
  const [onScroll] = useState(() =>
    Animated.event([{ nativeEvent: { contentOffset: { x: scroll } } }], { useNativeDriver: true }),
  );
  const fades = fadeRanges(row.width, row.content, FADE);
  // The row reorders when a Return arrives or ends (FEE-157): chips glide to their places, the furthest-travelling on top.
  const lifted = useChipMoves(chips, reduceMotion);
  const { duration, easing } = motion.chipMove;
  // While a chip is being edited its neighbours follow its edge, frame by frame, so nothing glides after them (D79).
  const move = reduceMotion || edit.stage ? undefined : LinearTransition.duration(duration).easing(Easing.bezier(...easing));
  /** The choice last brought into view; undefined until the row has laid out once. */
  const revealed = useRef<string | null | undefined>(undefined);

  // The chosen chip is brought wholly into view once per choice: a link's chip from past the edge, or a tapped one
  // half under a fade. It never runs again for the same choice, so nothing (a scroll, a Feed added) pulls the row back.
  useEffect(() => {
    if (revealed.current === selected) return;
    const chip = chipAt.current.get(selected ?? '');
    if (!chip || row.width === 0) return;
    revealed.current = selected;
    const to = revealOffset(chip, { scrollX: scrollX.current, width: row.width, fade: FADE });
    if (to === null) return;
    scroller.current?.scrollTo({ x: to, animated: !reduceMotion });
    scrollX.current = Math.min(to, Math.max(0, row.content - row.width));
  }, [selected, reduceMotion, row.width, row.content]);

  // A chip opened for editing is brought wholly into view as it grows, and again once it has: the row's last chip has
  // nowhere to scroll to until then.
  const editRoom = 2 * EDIT_ROOM * useSizeScale();
  const { id: editId, open: editOpen } = edit;
  useEffect(() => {
    if (!editOpen || editId === undefined || row.width === 0) return;
    const reveal = (growth: number) => {
      const chip = chipAt.current.get(editId);
      if (!chip) return;
      const to = revealOffset({ x: chip.x, width: chip.width + growth }, { scrollX: scrollX.current, width: row.width, fade: FADE });
      if (to === null) return;
      scroller.current?.scrollTo({ x: to, animated: !reduceMotion });
      scrollX.current = to;
    };
    reveal(editRoom);
    const grown = setTimeout(() => reveal(0), motion.chipEdit.duration);
    return () => clearTimeout(grown);
  }, [editId, editOpen, editRoom, reduceMotion, row.width]);

  return (
    <View>
      <Animated.ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        testID="chip-row"
        role="tablist"
        aria-label="Feeds"
        onScroll={onScroll}
        // Where a person's scroll comes to rest, for the reveal; the fades follow every frame natively.
        onScrollEndDrag={(event) => {
          scrollX.current = event.nativeEvent.contentOffset.x;
        }}
        onMomentumScrollEnd={(event) => {
          scrollX.current = event.nativeEvent.contentOffset.x;
        }}
        // With the keyboard up, the first tap on Save counts (D79).
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onLayout={(event) => setRow((now) => ({ ...now, width: event.nativeEvent.layout.width }))}
        onContentSizeChange={(content) => setRow((now) => ({ ...now, content }))}
        contentContainerClassName="items-center gap-related px-edge"
        // Room for a badge grows only with Android's font size, never on a scroll or a keyboard (FEE-126). The row
        // clips what's drawn outside it, so it leaves room for the chosen chip's whole shadow below, and gives the
        // extra back, so the first row still sits `related` below the chips (FEE-148).
        // react-doctor-disable-next-line react-doctor/rn-scrollview-dynamic-padding
        contentContainerStyle={{ paddingTop: badgeRoom, paddingBottom: SHADOW_REACH }}
        style={{ marginBottom: spacing.related - SHADOW_REACH }}
      >
        <View onLayout={(event) => place(event, '')}>
          <Chip accessibleName="All" selected={selected === null} onPress={() => onSelect(null)}>
            <ChipLabel label="All" tone={chipTone({ selected: selected === null })} />
          </Chip>
        </View>
        {/* Every chip stays mounted: a chosen one is measured to scroll into view, and a person's Feeds are tens of small pills. */}
        {/* react-doctor-disable-next-line react-doctor/rn-no-scrollview-mapped-list */}
        {chips.map((chip) => (
          <Reanimated.View
            key={chip.id}
            testID={`chip-slot-${chip.id}`}
            layout={move}
            onLayout={(event) => place(event, chip.id)}
            style={{ zIndex: lifted.has(chip.id) ? 1 : 0 }}
          >
            {/* A plain view, since Reanimated's never takes up a ref given to it later. */}
            <View ref={edit.id === chip.id ? edit.chipRef : undefined} collapsable={false}>
              <FeedChipTab
                chip={chip}
                selected={selected === chip.id}
                lifted={lifted.has(chip.id)}
                failing={notUpdating(chip, now)}
                stage={edit.id === chip.id ? edit.stage : undefined}
                edit={edit}
                onSelect={() => onSelect(chip.id)}
                onRemove={() => onRemove(chip)}
                onRename={(name) => onRename(chip, name)}
              />
            </View>
          </Reanimated.View>
        ))}
      </Animated.ScrollView>
      {/* More chips lie past a faded edge; the fade is the page's own colour, so it never greys. */}
      {fades ? (
        <>
          <Animated.View
            testID="chip-fade-start"
            pointerEvents="none"
            className="absolute bottom-0 left-0 top-0"
            style={{
              width: FADE,
              opacity: scroll.interpolate({ inputRange: fades.start, outputRange: [0, 1], extrapolate: 'clamp' }),
              backgroundImage: `linear-gradient(to left, ${transparent(background)}, ${background})`,
            }}
          />
          <Animated.View
            testID="chip-fade-end"
            pointerEvents="none"
            className="absolute bottom-0 right-0 top-0"
            style={{
              width: FADE,
              opacity: scroll.interpolate({ inputRange: fades.end, outputRange: [1, 0], extrapolate: 'clamp' }),
              backgroundImage: `linear-gradient(to right, ${transparent(background)}, ${background})`,
            }}
          />
        </>
      ) : null}
    </View>
  );
}
