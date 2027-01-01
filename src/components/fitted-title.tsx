import { useLayoutEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { AppText } from '@/components/app-text';
import { rectOf, type ViewRef } from '@/navigation/measure';

/** The smallest a title is drawn, of its full size; a longer one ends in an ellipsis. */
const SMALLEST = 0.6;
/** Android rounds a font size up to a whole pixel, so a shrunk title aims just under its room. */
const SLACK = 0.98;

/** How much of its size a title is drawn at: all of it, or as much as fits its `words` in its `room`, both in points. */
export function titleFit(words: number, room: number): number {
  return words <= room ? 1 : Math.max(SMALLEST, (room / words) * SLACK);
}

/**
 * A title on one line that shrinks to fit (FEED-237), on a line that keeps its height, so nothing under it moves.
 * React Native's `adjustsFontSizeToFit` ignores `minimumFontScale` on Android and shrinks a long name until it can't be
 * read, so the words are measured here at full size, out of sight, and the size is set before they're painted.
 */
export function FittedTitle({ children: title }: { children: string }) {
  const windowWidth = useWindowDimensions().width;
  const room = useRef<ViewRef>(null);
  const words = useRef<ViewRef>(null);
  const [fit, setFit] = useState(1);
  const refit = () => {
    const [available, natural] = [rectOf(room.current), rectOf(words.current)];
    if (available && natural) setFit(titleFit(natural.width, available.width));
  };
  // Another name, before it's painted; its layout changing (a turn, the font size), as it does.
  useLayoutEffect(refit, [title]);
  return (
    <View ref={room} onLayout={refit}>
      <AppText variant="display" numberOfLines={1} fit={fit}>
        {title}
      </AppText>
      {/* Twice the window is more than any title needs to be at its smallest. */}
      <View aria-hidden pointerEvents="none" className="absolute items-start opacity-0" style={{ width: 2 * windowWidth }}>
        <View ref={words} onLayout={refit}>
          <AppText variant="display" numberOfLines={1}>
            {title}
          </AppText>
        </View>
      </View>
    </View>
  );
}
