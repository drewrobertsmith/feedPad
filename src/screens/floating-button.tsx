import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { cubicBezier, type CSSTransitionProperties } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/app-text';
import { DepthPressable } from '@/components/depth-pressable';
import { PlusArrow } from '@/components/plus-arrow';
import { useEnvironment, useSizeScale } from '@/environment';
import { FAB_CORNER } from '@/theme/depth';
import { motion } from '@/theme/motion';
import { spacing } from '@/theme/spacing';
import { themes } from '@/theme/tokens';
import {
  extendTransition,
  morphTransition,
  sinkTransition,
  type FloatingButtonMode,
} from '@/screens/floating-button-motion';

/** Material's floating button: 56 points at the default font size, its 24-point icon 16 in from each edge. */
const ICON = 24;
const PADDING = 16;

const LABEL: Record<FloatingButtonMode, string> = { add: 'Add a Feed', top: 'Back to top', new: 'New Articles, back to top' };

/** How much room the button takes above the navigation bar, so the list can scroll its last row clear of it. */
export function useFloatingButtonRoom(): number {
  return ICON * useSizeScale() + 2 * PADDING + spacing.group;
}

/** A transition on `properties` over `timing`, or none: the style changes at once. */
const transitionOf = (
  properties: CSSTransitionProperties['transitionProperty'],
  timing: { duration: number; easing: readonly [number, number, number, number]; delay?: number } | null,
): CSSTransitionProperties | null =>
  timing && {
    transitionProperty: properties,
    transitionDuration: timing.duration,
    transitionDelay: `${timing.delay ?? 0}ms`,
    transitionTimingFunction: cubicBezier(...timing.easing),
  };

/**
 * Feeds' floating button (FEED-176, FEED-178), bottom right, always in the same spot, above the navigation bar (Q18):
 * + to Add a Feed near the top, ↑ to go back to the top far down, extended to "↑ New Articles" when they wait there
 * (`mode`), never with a count (P7). Forest, the main thing to do, on Material's proportions with Android's ripple, its
 * icon and label cream (FEED-236); it grows with the font size (Q16).
 *
 * + and ↑ are one drawing that morphs, and with it the face, from a rounded square to a circle; extending, the face grows to the left while the ↑ keeps its shape and the label
 * fades in beside it. While the Add a Feed sheet is open (`sunk`), it sinks under it and is out of reach of touch and
 * TalkBack. With Remove animations on, every change is instant (Q17).
 */
export function FloatingButton({
  mode,
  sunk,
  onAdd,
  onTop,
}: {
  mode: FloatingButtonMode;
  sunk: boolean;
  /** + opens Add a Feed. */
  onAdd: () => void;
  /** ↑ and New Articles go back to the top. */
  onTop: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { colorScheme, reduceMotion } = useEnvironment();
  const icon = ICON * useSizeScale();
  const windowWidth = useWindowDimensions().width;
  const [labelWidth, setLabelWidth] = useState(0);
  const extended = mode === 'new';
  const sink = sinkTransition(sunk, reduceMotion);
  const extend = extendTransition(extended, reduceMotion);
  const morph = morphTransition(reduceMotion);
  const { drop, scale } = motion.fabSink;
  return (
    <Animated.View
      testID="floating-button"
      pointerEvents={sunk ? 'none' : 'box-none'}
      aria-hidden={sunk}
      className="absolute"
      style={[
        { right: spacing.edge, bottom: insets.bottom + spacing.group },
        { opacity: sunk ? 0 : 1, transform: [{ translateY: sunk ? drop : 0 }, { scale: sunk ? scale : 1 }] },
        transitionOf(['opacity', 'transform'], sink),
      ]}
    >
      <DepthPressable
        level="action"
        // Half its height as ↑, rather than a pill's huge radius, so the corner eases evenly.
        corner={mode === 'add' ? FAB_CORNER.add : (icon + 2 * PADDING) / 2}
        pressedCorner={FAB_CORNER.pressed}
        settle={morph ?? undefined}
        role="button"
        aria-label={LABEL[mode]}
        onPress={mode === 'add' ? onAdd : onTop}
        style={{ padding: PADDING }}
      >
        {/* The ↑ stays put on the face while the face grows: only the label's side changes (FEED-178). */}
        <Animated.View
          style={[
            { height: icon, width: extended ? icon + spacing.related + labelWidth : icon, overflow: 'hidden' },
            transitionOf(['width'], extend && { ...extend.face, easing: extend.easing }),
          ]}
        >
          <PlusArrow color={themes[colorScheme].onAction} arrow={mode !== 'add'} transition={morph} />
          <Animated.View
            aria-hidden
            className="absolute items-start justify-center"
            style={[
              // As wide as the window, so the label lays out at its own width rather than the clip's; the clip hides it.
              { top: 0, bottom: 0, left: icon + spacing.related, width: windowWidth },
              { opacity: extended ? 1 : 0, transform: [{ translateX: extended ? 0 : -motion.fabExtend.slide }] },
              transitionOf(['opacity', 'transform'], extend && { ...extend.label, easing: extend.easing }),
            ]}
          >
            <View onLayout={(event) => setLabelWidth(event.nativeEvent.layout.width)}>
              <AppText variant="label" numberOfLines={1} className="text-on-action">
                New Articles
              </AppText>
            </View>
          </Animated.View>
        </Animated.View>
      </DepthPressable>
    </Animated.View>
  );
}
