import type { LegendListRef } from '@legendapp/list/react-native';
import { useEffect, useRef, type RefObject } from 'react';
import { Easing, useWindowDimensions } from 'react-native';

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
 * Takes `list` back to the top as a fast scroll you can watch, not a jump (FEED-178): Android's own animated scroll
 * covers a long list in a frame, so the offset is stepped each frame on `motion.backToTop`'s curve. `track` takes each
 * offset the list reports; a finger on the list (`stop`) or leaving the screen ends it where it is.
 */
export function useBackToTop(list: RefObject<LegendListRef | null>, reduceMotion: boolean) {
  const { height } = useWindowDimensions();
  const offset = useRef(0);
  const frame = useRef<number | null>(null);
  const stop = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  useEffect(() => stop, []);
  const scrollTo = (y: number) => list.current?.scrollToOffset({ offset: y, animated: false });
  const go = () => {
    stop();
    const path = backToTopPath(offset.current, height, reduceMotion);
    if (!path) {
      scrollTo(0);
      return;
    }
    const ease = Easing.bezier(...motion.backToTop.easing);
    const start = performance.now();
    const step = () => {
      const progress = Math.min(1, (performance.now() - start) / path.duration);
      scrollTo(Math.round(path.from * (1 - ease(progress))));
      frame.current = progress < 1 ? requestAnimationFrame(step) : null;
    };
    step();
  };
  return {
    track: (y: number) => {
      offset.current = y;
    },
    stop,
    go,
  };
}
