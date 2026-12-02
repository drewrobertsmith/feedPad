import Animated, { cubicBezier } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DepthPressable } from '@/components/depth-pressable';
import { PlusArrow } from '@/components/plus-arrow';
import { useEnvironment, useSizeScale } from '@/environment';
import { motion } from '@/theme/motion';
import { spacing } from '@/theme/spacing';
import { themes } from '@/theme/tokens';

/** Material's floating button: 56 points at the default font size, its 24-point icon 16 in from each edge. */
const ICON = 24;
const PADDING = 16;

/** How much room the button takes above the navigation bar, so the list can scroll its last row clear of it. */
export function useFloatingButtonRoom(): number {
  return (ICON * useSizeScale()) + 2 * PADDING + spacing.group;
}

const { drop, scale, down, back, easing } = motion.fabSink;

/** How the button sinks (`sunk`) or comes back: quickly down, a little slower back; or at once with Remove animations (Q17). */
export function sinkTransition(sunk: boolean, reduceMotion: boolean): { duration: number; easing: typeof easing } | null {
  return reduceMotion ? null : { duration: sunk ? down : back, easing };
}

/**
 * Feeds' floating button (FEED-176): Add a Feed, bottom right, always in the same spot, above the navigation bar
 * (Q18). A raised face on Material's proportions with card corners and Android's ripple (D27, D29), its + in the
 * text colour, not Gold (D5); it grows with the font size, so its icon never clips (Q16).
 *
 * While the Add a Feed sheet is open (`sunk`), it sinks under it, dropping a little, shrinking and fading
 * (`motion.fabSink`), and is out of reach of touch and TalkBack, so nothing floats over the sheet. With Remove
 * animations on, it goes and comes back at once (Q17).
 */
export function FloatingButton({ sunk, onPress }: { sunk: boolean; onPress: () => void }) {
  const insets = useSafeAreaInsets();
  const { colorScheme, reduceMotion } = useEnvironment();
  const transition = sinkTransition(sunk, reduceMotion);
  return (
    <Animated.View
      testID="floating-button"
      pointerEvents={sunk ? 'none' : 'box-none'}
      aria-hidden={sunk}
      className="absolute"
      style={[
        { right: spacing.edge, bottom: insets.bottom + spacing.group },
        { opacity: sunk ? 0 : 1, transform: [{ translateY: sunk ? drop : 0 }, { scale: sunk ? scale : 1 }] },
        transition && {
          transitionProperty: ['opacity', 'transform'],
          transitionDuration: transition.duration,
          transitionTimingFunction: cubicBezier(...transition.easing),
        },
      ]}
    >
      <DepthPressable level="raised" shape="card" role="button" aria-label="Add a Feed" onPress={onPress} style={{ padding: PADDING }}>
        <PlusArrow color={themes[colorScheme].text} />
      </DepthPressable>
    </Animated.View>
  );
}
