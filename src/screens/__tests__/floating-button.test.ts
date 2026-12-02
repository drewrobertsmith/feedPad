import { sinkTransition } from '@/screens/floating-button';
import { motion } from '@/theme/motion';

// FEED-176: the floating button sinks under the Add a Feed sheet quickly and comes back a little slower, on
// Material's emphasized curve; with Remove animations on, it goes and comes back at once (Q17).
describe('how the floating button sinks and comes back (FEED-176)', () => {
  test('sinking takes 150 ms, on the emphasized curve', () => {
    expect(sinkTransition(true, false)).toEqual({ duration: 150, easing: [0.2, 0, 0, 1] });
  });
  test('coming back takes 250 ms, on the same curve', () => {
    expect(sinkTransition(false, false)).toEqual({ duration: 250, easing: [0.2, 0, 0, 1] });
  });
  test.each([true, false])('with Remove animations on, at once, sunk %s (Q17)', (sunk) => {
    expect(sinkTransition(sunk, true)).toBeNull();
  });
  test('the tokens say the same', () => {
    expect(motion.fabSink).toMatchObject({ down: 150, back: 250, scale: 0.8 });
  });
});
