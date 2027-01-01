import type { ReactNode } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/app-text';
import { SlideFade } from '@/components/chip-switch';
import { FittedTitle } from '@/components/fitted-title';

/**
 * The top bar every top-level section shares (Q31): a large left-aligned title on one line, level with `trailing` on
 * its right (the account circle), and an optional one-line `summary` under them. The title fades with the rows it names
 * (FEED-237). Adding a Feed floats at the bottom of Feeds instead (FEED-176).
 */
export function TopBar({
  title,
  summary,
  trailing,
}: {
  title: string;
  /** One line under the title: text, or a line drawn in parts (the "Updated" line, FEE-104). */
  summary?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <View testID="top-bar" className="gap-inside px-edge">
      <View className="flex-row items-center gap-group">
        <View className="flex-1">
          <SlideFade>
            <FittedTitle>{title}</FittedTitle>
          </SlideFade>
        </View>
        {trailing}
      </View>
      {typeof summary === 'string' ? (
        <AppText variant="label" className="text-text-muted">
          {summary}
        </AppText>
      ) : (
        summary
      )}
    </View>
  );
}
