import { motion } from '@/theme/motion';

/** How the status bar strip tints (FEED-193): eased on its token, or at once with Remove animations on (Q17). */
export function backingSettle(reduceMotion: boolean): { duration: number; easing: readonly [number, number, number, number] } {
  const { duration, easing } = motion.statusBarTint;
  return { duration: reduceMotion ? 0 : duration, easing };
}
