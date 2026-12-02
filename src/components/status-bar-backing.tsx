import { View } from 'react-native';
import Reanimated, { cubicBezier } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { backingSettle } from '@/components/status-bar-settle';
import { useEnvironment } from '@/environment';
import { themes } from '@/theme/tokens';

/**
 * Edge-to-edge (Q18), a scrolling screen draws behind the status bar, and this strip keeps its icons legible: always
 * opaque in the page colour, so at the top it can't be seen. Once content passes under it, a fade from the surface tone
 * down to the page colour eases in over it, a tint with no edge (FEED-193, D70). It never takes a touch.
 */
export function StatusBarBacking({ raised }: { raised: boolean }) {
  const insets = useSafeAreaInsets();
  const { colorScheme, reduceMotion } = useEnvironment();
  const theme = themes[colorScheme];
  const { duration, easing } = backingSettle(reduceMotion);
  return (
    <View
      testID="status-bar-backing"
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: theme.background }}
    >
      <Reanimated.View
        testID="status-bar-tint"
        style={{
          flex: 1,
          backgroundImage: `linear-gradient(to bottom, ${theme.surface}, ${theme.background})`,
          opacity: raised ? 1 : 0,
          transitionProperty: 'opacity',
          transitionDuration: duration,
          transitionTimingFunction: cubicBezier(...easing),
        }}
      />
    </View>
  );
}
