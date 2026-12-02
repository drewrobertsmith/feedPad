import type { ReactNode } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/app-text';

/**
 * The top bar every top-level section shares (Q31): a large left-aligned title, with an optional
 * one-line `summary` under it, then `trailing` on the right (the account circle). Adding a Feed floats at the
 * bottom of Feeds instead (FEED-176).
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
    <View testID={`top-bar-${title}`} className="flex-row items-center justify-between gap-group px-edge">
      <View className="shrink gap-inside">
        <AppText variant="title" className="text-text">
          {title}
        </AppText>
        {typeof summary === 'string' ? (
          <AppText variant="label" className="text-text-muted">
            {summary}
          </AppText>
        ) : (
          summary
        )}
      </View>
      {trailing}
    </View>
  );
}
