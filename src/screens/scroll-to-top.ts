import type { LegendListRef } from '@legendapp/list/react-native';
import { useRef, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { motion } from '@/theme/motion';

/**
 * How the way back to the top goes from `offset`, with the window `screen` tall (FEED-178): a scroll from where you
 * are, or, from further down than `motion.backToTop.screens`, from that far up, so it reads as one fast scroll
 * however far down you were. Null when there's nothing to scroll, or with Remove animations on: then it jumps (Q17).
 */
export function backToTopPath(offset: number, screen: number, reduceMotion: boolean): { from: number; duration: number } | null {
  if (reduceMotion || offset <= 0) return null;
  const { screens, duration } = motion.backToTop;
  return { from: Math.min(offset, screens * screen), duration };
}

/**
 * How far past the screen the list keeps rows drawn (FEED-178): the whole way back to the top. The scroll runs on the
 * UI thread, faster than the list draws rows from JS, so the rows it passes must be drawn already, or it shows a blank
 * list on the way.
 */
export function backToTopDrawDistance(screen: number): number {
  return motion.backToTop.screens * screen;
}

/**
 * Takes the list back to the top as a fast scroll you can watch, not a jump (FEED-178). Android's own animated scroll
 * covers a long list in a frame, and stepping it from JS stutters while the list draws rows, so Reanimated scrolls it
 * on the UI thread (`scrollView` goes to the list's `refScrollView`), keeping `drawDistance` drawn. `track` takes each
 * offset the list reports; a finger on the list (`stop`) ends it where it is. `list` jumps with Remove animations on.
 */
export function useBackToTop(list: RefObject<LegendListRef | null>, reduceMotion: boolean) {
  const { height } = useWindowDimensions();
  const scrollView = useAnimatedRef<Animated.ScrollView>();
  const offset = useRef(0);
  // Where the scroll is on its way to the top, frame by frame; null when it isn't going.
  const going = useSharedValue<number | null>(null);
  useAnimatedReaction(
    () => going.get(),
    (y) => {
      if (y !== null) scrollTo(scrollView, 0, y, false);
    },
  );
  const stop = () => {
    cancelAnimation(going);
    going.set(null);
  };
  const go = () => {
    stop();
    const path = backToTopPath(offset.current, height, reduceMotion);
    if (!path) {
      list.current?.scrollToOffset({ offset: 0, animated: false });
      return;
    }
    going.set(path.from);
    going.set(withTiming(0, { duration: path.duration, easing: Easing.bezier(...motion.backToTop.easing) }));
  };
  return {
    scrollView,
    drawDistance: backToTopDrawDistance(height),
    track: (y: number) => {
      offset.current = y;
    },
    stop,
    go,
  };
}
