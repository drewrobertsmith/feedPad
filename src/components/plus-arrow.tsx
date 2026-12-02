import { View } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';

import { useSizeScale } from '@/environment';

/** The drawing's box, stroke and arm length at the default font size, in points (FEE-177). */
const BOX = 24;
const STROKE = 2.5;
const ARM = 7.5;
/** Where the arms meet: the centre as +, rising to the tip as ↑ (FEE-177). */
const PIVOT_Y = { plus: 12, arrow: 5.5 };
/** Each arm's angle from the pivot: flat across the middle as +, turned 45° down as ↑. */
const LEFT_ARM = { plus: 180, arrow: 135 };
const RIGHT_ARM = { plus: 0, arrow: 45 };

type Transition = { duration: number; easing: readonly [number, number, number, number] };

/**
 * The floating button's icon (FEED-176), drawn rather than a symbol: three rounded strokes, a shaft and two arms
 * pivoting where they meet. As + the arms lie flat across the middle; as ↑ (`arrow`) the pivot rises to the tip and
 * each arm turns 45° down, so the button's meaning changes by a morph, not a swap (FEED-178), over `transition`, or
 * at once without one (Q17). It's the one icon not drawn by `AppSymbol` (D31, D67), and like it, it grows with the
 * font size (Q16).
 */
export function PlusArrow({ color, arrow, transition }: { color: string; arrow: boolean; transition: Transition | null }) {
  const scale = useSizeScale();
  const stroke = STROKE * scale;
  const arm = ARM * scale;
  const centre = (BOX / 2) * scale;
  const shape = arrow ? 'arrow' : 'plus';
  const rise = (PIVOT_Y[shape] - PIVOT_Y.plus) * scale;
  const strokeStyle = { position: 'absolute', height: stroke, borderRadius: stroke / 2, backgroundColor: color } as const;
  const armAt = (angle: number) => (
    <Animated.View
      testID="plus-arrow-stroke"
      style={[
        strokeStyle,
        {
          // From the pivot's centre to the arm's rounded end, `arm` away, as far as the shaft reaches.
          width: arm + stroke,
          left: centre - stroke / 2,
          top: centre - stroke / 2,
          // Turns about its end at the pivot, then rides up with it.
          transformOrigin: `${stroke / 2}px ${stroke / 2}px`,
          transform: [{ translateY: rise }, { rotate: `${angle}deg` }],
        },
        transition && {
          transitionProperty: 'transform',
          transitionDuration: transition.duration,
          transitionTimingFunction: cubicBezier(...transition.easing),
        },
      ]}
    />
  );
  return (
    <View aria-hidden style={{ width: BOX * scale, height: BOX * scale }}>
      {/* The shaft, upright through the middle: as long as both arms together. */}
      <View
        testID="plus-arrow-stroke"
        style={[strokeStyle, { width: stroke, height: 2 * arm + stroke, left: centre - stroke / 2, top: centre - arm - stroke / 2 }]}
      />
      {armAt(LEFT_ARM[shape])}
      {armAt(RIGHT_ARM[shape])}
    </View>
  );
}
