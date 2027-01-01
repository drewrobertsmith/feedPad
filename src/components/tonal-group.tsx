import { Children, isValidElement, type ReactNode } from 'react';
import { View } from 'react-native';

import { useEnvironment } from '@/environment';
import { depth, GROUP_CORNER } from '@/theme/depth';

/**
 * Rows that belong together on a sheet (FEED-238), as Material 3 Expressive groups them: each on a flat panel, a hair
 * apart, round where the group ends and nearly square between rows. A panel clips its row, so a ripple keeps its corners.
 */
export function TonalGroup({ children }: { children: ReactNode }) {
  const { face } = depth[useEnvironment().colorScheme].soft;
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View className="gap-inside">
      {rows.map((row, i) => {
        const top = i === 0 ? GROUP_CORNER.outer : GROUP_CORNER.inner;
        const bottom = i === rows.length - 1 ? GROUP_CORNER.outer : GROUP_CORNER.inner;
        return (
          <View
            key={row.key}
            className="overflow-hidden"
            style={{
              backgroundColor: face,
              borderTopLeftRadius: top,
              borderTopRightRadius: top,
              borderBottomLeftRadius: bottom,
              borderBottomRightRadius: bottom,
            }}
          >
            {row}
          </View>
        );
      })}
    </View>
  );
}
