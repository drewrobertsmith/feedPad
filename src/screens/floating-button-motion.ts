import { motion } from '@/theme/motion';

type Easing = readonly [number, number, number, number];
type Timing = { duration: number; delay: number };

/**
 * What Feeds' floating button is (FEED-178): Add a Feed near the top (`add`), Back to top far down (`top`), and Back
 * to top saying New Articles wait there (`new`), extended.
 */
export type FloatingButtonMode = 'add' | 'top' | 'new';

/** New Articles whenever they wait above you, Back to top far down, otherwise Add a Feed (FEED-178). */
export function floatingButtonMode(waiting: boolean, farDown: boolean): FloatingButtonMode {
  if (waiting) return 'new';
  return farDown ? 'top' : 'add';
}

/** How the button sinks (`sunk`) or comes back: quickly down, a little slower back; or at once with Remove animations (Q17). */
export function sinkTransition(sunk: boolean, reduceMotion: boolean): { duration: number; easing: Easing } | null {
  const { down, back, easing } = motion.fabSink;
  return reduceMotion ? null : { duration: sunk ? down : back, easing };
}

/** How + morphs into ↑ and back (FEED-178), or at once with Remove animations (Q17). */
export function morphTransition(reduceMotion: boolean): { duration: number; easing: Easing } | null {
  const { duration, easing } = motion.fabMorph;
  return reduceMotion ? null : { duration, easing };
}

/**
 * How ↑ extends to New Articles (`extended`) or collapses (FEED-178). Extending, the face grows over the whole duration
 * and the label fades in over its second half, once there's room for it; collapsing mirrors it, the label fading out
 * over the first half before the face closes over the second, so the label is never cut by the face. At once with
 * Remove animations (Q17).
 */
export function extendTransition(
  extended: boolean,
  reduceMotion: boolean,
): { easing: Easing; face: Timing; label: Timing } | null {
  const { duration, easing } = motion.fabExtend;
  const half = duration / 2;
  if (reduceMotion) return null;
  return extended
    ? { easing, face: { duration, delay: 0 }, label: { duration: half, delay: half } }
    : { easing, face: { duration: half, delay: half }, label: { duration: half, delay: 0 } };
}
