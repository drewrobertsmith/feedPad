import Reanimated, { cubicBezier } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useEnvironment } from '@/environment';
import { motion } from '@/theme/motion';
import { themes } from '@/theme/tokens';

/** How the strip changes tone (FEED-193): eased on its token, or at once with Remove animations on (Q17). */
export function backingSettle(reduceMotion: boolean): { duration: number; easing: readonly [number, number, number, number] } {
  const { duration, easing } = motion.statusBarTint;
  return { duration: reduceMotion ? 0 : duration, easing };
}

/**
 * Edge-to-edge (Q18), a scrolling screen draws behind the status bar, and this strip keeps its icons legible: the page
 * colour at the top, so it can't be seen, and a tone off the page once content passes under it, as Material's top app
 * bar does (FEED-193). It never takes a touch.
 */
export function StatusBarBacking({ raised }: { raised: boolean }) {
  const insets = useSafeAreaInsets();
  const { colorScheme, reduceMotion } = useEnvironment();
  const theme = themes[colorScheme];
  const { duration, easing } = backingSettle(reduceMotion);
  return (
    <Reanimated.View
      testID="status-bar-backing"
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: insets.top,
        backgroundColor: raised ? theme.surface : theme.background,
        transitionProperty: 'backgroundColor',
        transitionDuration: duration,
        transitionTimingFunction: cubicBezier(...easing),
      }}
    />
  );
}
