import { View } from 'react-native';

import { useSizeScale } from '@/environment';

/** The drawing's box, stroke and arm length at the default font size, in points (FEE-177). */
const BOX = 24;
const STROKE = 2.5;
const ARM = 7.5;
/** Where the arms meet the shaft: the centre, as +. As ↑ (FEED-178) the pivot rises to y 5.5. */
const PIVOT_Y = 12;
/** Each arm's angle from the pivot: flat across the middle, as +. As ↑ they turn to 135° and 45°. */
const LEFT_ARM = 180;
const RIGHT_ARM = 0;

/**
 * The floating button's icon (FEED-176), drawn rather than a symbol: three rounded strokes, a shaft and two arms
 * pivoting where they meet, resting as +, so it can later morph into ↑ by moving the pivot and turning the arms
 * (FEE-177). It's the one icon not drawn by `AppSymbol` (D31, D67), and like it, it grows with the font size (Q16).
 */
export function PlusArrow({ color }: { color: string }) {
  const scale = useSizeScale();
  const stroke = STROKE * scale;
  const arm = ARM * scale;
  const centre = (BOX / 2) * scale;
  const pivot = PIVOT_Y * scale;
  const strokeStyle = { position: 'absolute', height: stroke, borderRadius: stroke / 2, backgroundColor: color } as const;
  const armAt = (angle: number) => (
    <View
      testID="plus-arrow-stroke"
      style={[
        strokeStyle,
        {
          // From the pivot's centre to the arm's rounded end, `arm` away, as far as the shaft reaches.
          width: arm + stroke,
          left: centre - stroke / 2,
          top: pivot - stroke / 2,
          // Turns about its end at the pivot.
          transformOrigin: `${stroke / 2}px ${stroke / 2}px`,
          transform: [{ rotate: `${angle}deg` }],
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
      {armAt(LEFT_ARM)}
      {armAt(RIGHT_ARM)}
    </View>
  );
}
