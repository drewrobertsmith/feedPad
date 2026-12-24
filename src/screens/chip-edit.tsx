import { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Pressable, TextInput, type GestureResponderEvent } from 'react-native';
import Reanimated, { cubicBezier, FadeIn } from 'react-native-reanimated';

import { AppSymbol } from '@/components/app-symbol';
import { useEnvironment, useSizeScale } from '@/environment';
import { rectOf, type ViewRef } from '@/navigation/measure';
import { useStartState } from '@/navigation/start-state';
import { ON_CHOSEN, rippleColor } from '@/theme/depth';
import { motion } from '@/theme/motion';
import { spacing } from '@/theme/spacing';
import { themes } from '@/theme/tokens';
import { typeScale } from '@/theme/type';

/** `choosing`: Remove and Rename showing; `naming`: its name is a field; `closing`: shrinking back, already inert. */
export type EditStage = 'choosing' | 'naming' | 'closing';

const ICON = 18;
/** How much a chip grows at each side to hold a button. */
export const EDIT_ROOM = 26;
/** How far a button's touch reaches past the chip, above and below, so it's 48 points tall (Q15). */
const REACH = 7;
/** The longest name a Feed can have, as the server allows. */
const MAX_NAME = 100;

/**
 * The Feed chip being edited (D79): a long-press opens it in place, for Remove and Rename. Back, a long-press or tap on
 * it, or a touch anywhere else closes it with nothing changed; `outside` goes on the screen's root, and keeps that
 * touch from reaching what's under it, as a menu does. A world may start with a chip open (FEE-105).
 */
export function useChipEdit() {
  const { reduceMotion } = useEnvironment();
  const { chipEdit: start } = useStartState();
  const [editing, setEditing] = useState<{ id: string; stage: EditStage } | null>(
    start ? { id: start.id, stage: start.naming ? 'naming' : 'choosing' } : null,
  );
  const chipRef = useRef<ViewRef>(null);
  const stage = editing?.stage;
  const open = stage === 'choosing' || stage === 'naming';
  const close = () => setEditing((now) => (now && !reduceMotion ? { ...now, stage: 'closing' } : null));

  useEffect(() => {
    if (stage !== 'closing') return;
    const closed = setTimeout(() => setEditing(null), motion.chipEdit.duration);
    return () => clearTimeout(closed);
  }, [stage]);

  useEffect(() => {
    if (!open) return;
    const leave = () => setEditing((now) => (now && !reduceMotion ? { ...now, stage: 'closing' } : null));
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    // Android gives the first Back to the keyboard: putting it away is leaving too.
    const keyboard = Keyboard.addListener('keyboardDidHide', leave);
    return () => {
      back.remove();
      keyboard.remove();
    };
  }, [open, reduceMotion]);

  const outside = {
    onStartShouldSetResponderCapture: ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
      if (!open) return false;
      const chip = rectOf(chipRef.current);
      const within =
        chip && pageX >= chip.x && pageX <= chip.x + chip.width && pageY >= chip.y - REACH && pageY <= chip.y + chip.height + REACH;
      if (within) return false;
      close();
      return true;
    },
  };

  return {
    id: editing?.id,
    stage,
    open,
    chipRef,
    edit: (id: string) => setEditing({ id, stage: 'choosing' }),
    name: (id: string) => setEditing({ id, stage: 'naming' }),
    close,
    outside,
  };
}
export type ChipEdit = ReturnType<typeof useChipEdit>;

/** The room a chip makes at one side for a button, growing and closing with it; none takes no space at all. */
export function EditRoom({ side, open }: { side: 'left' | 'right'; open: boolean }) {
  const { reduceMotion } = useEnvironment();
  const width = EDIT_ROOM * useSizeScale();
  const { duration, easing } = motion.chipEdit;
  return (
    <Reanimated.View
      style={{
        width: open ? width : 0,
        // Takes back the gap the chip puts between its parts.
        [side === 'left' ? 'marginRight' : 'marginLeft']: -spacing.inside,
        transitionProperty: 'width',
        transitionDuration: reduceMotion ? 0 : duration,
        transitionTimingFunction: cubicBezier(...easing),
      }}
    />
  );
}

const SYMBOLS = {
  remove: { ios: 'xmark', android: 'close' },
  rename: { ios: 'pencil', android: 'edit' },
  save: { ios: 'checkmark', android: 'check' },
} as const;

/**
 * One of an open chip's buttons, over its end: beside the chip's own pressable, not in it, so TalkBack reaches it and
 * its touch isn't clipped to the chip's face. It fades in once the chip has begun to open, and out as it closes.
 */
export function EditButton({
  onGold,
  side,
  inset = 0,
  does,
  label,
  shown,
  onPress,
}: {
  /** Its chip is the chosen one, filled Gold (FEED-234). */
  onGold: boolean;
  side: 'left' | 'right';
  /** Kept clear of the chip's end, for the not-updating badge. */
  inset?: number;
  does: keyof typeof SYMBOLS;
  label: string;
  shown: boolean;
  onPress: () => void;
}) {
  const { colorScheme, reduceMotion } = useEnvironment();
  const ink = onGold ? ON_CHOSEN : themes[colorScheme];
  // It leaves as what it was: a tick never turns back into a pencil on its way out.
  const [drawn, setDrawn] = useState(does);
  if (shown && drawn !== does) setDrawn(does);
  const width = 2 * spacing.edge + ICON * useSizeScale();
  const { fadeIn, fadeOut } = motion.chipEdit;
  return (
    <Reanimated.View
      // A button that starts hidden (Remove, when it opens straight to its name) has nothing to fade in.
      entering={reduceMotion || !shown ? undefined : FadeIn.duration(fadeIn.duration).delay(fadeIn.delay)}
      pointerEvents={shown ? 'auto' : 'none'}
      aria-hidden={!shown}
      className="absolute bottom-0 top-0"
      style={{
        [side]: inset,
        width,
        opacity: shown ? 1 : 0,
        transitionProperty: 'opacity',
        transitionDuration: reduceMotion ? 0 : fadeOut,
      }}
    >
      <Pressable
        role="button"
        aria-label={label}
        hitSlop={{ top: REACH, bottom: REACH }}
        android_ripple={{ color: rippleColor(colorScheme, onGold ? 'chosen' : undefined), borderless: true, radius: ICON }}
        onPress={onPress}
        className="flex-1 items-center justify-center"
      >
        <AppSymbol name={SYMBOLS[drawn]} size={ICON} tintColor={drawn === 'remove' ? ink.destructive : ink.text} />
      </Pressable>
    </Reanimated.View>
  );
}

/** A Feed's name as a field, where its chip's label was: all of it selected, so typing replaces it. */
export function NameField({
  onGold,
  value,
  onChange,
  onSubmit,
}: {
  /** Its chip is the chosen one, filled Gold (FEED-234). */
  onGold: boolean;
  value: string;
  onChange: (text: string) => void;
  onSubmit: () => void;
}) {
  const { colorScheme, fontScale } = useEnvironment();
  const theme = themes[colorScheme];
  // On Gold everything is Midnight: neither the muted text nor the accent reads there.
  const { text, textMuted, accent } = onGold ? { text: ON_CHOSEN.text, textMuted: ON_CHOSEN.text, accent: ON_CHOSEN.text } : theme;
  const { fontSize, lineHeight, ...face } = typeScale.chip;
  // As tall as the label it stands in for, so the chip keeps its height.
  const height = lineHeight * useSizeScale();
  return (
    <TextInput
      aria-label="Name"
      // Shown once it's cleared, since saving nothing brings the site's name back.
      placeholder="Site’s own name"
      placeholderTextColor={textMuted}
      autoFocus
      selectTextOnFocus
      autoCapitalize="words"
      maxLength={MAX_NAME}
      returnKeyType="done"
      value={value}
      onChangeText={onChange}
      onSubmitEditing={onSubmit}
      cursorColor={accent}
      // Lighter on Gold, so the Midnight name still reads at 4.5:1 on it.
      selectionColor={`${accent}${onGold ? '33' : '4D'}`}
      underlineColorAndroid="transparent"
      className="p-0"
      style={{ ...face, fontSize: fontSize * fontScale, height, color: text, includeFontPadding: false }}
    />
  );
}
