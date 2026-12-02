import { extendTransition, morphTransition, sinkTransition } from '@/screens/floating-button-motion';
import { motion } from '@/theme/motion';

const EMPHASIZED = [0.2, 0, 0, 1];

// FEED-176: the floating button sinks under the Add a Feed sheet quickly and comes back a little slower, on
// Material's emphasized curve; with Remove animations on, it goes and comes back at once (Q17).
describe('how the floating button sinks and comes back (FEED-176)', () => {
  test('sinking takes 150 ms, on the emphasized curve', () => {
    expect(sinkTransition(true, false)).toEqual({ duration: 150, easing: EMPHASIZED });
  });
  test('coming back takes 250 ms, on the same curve', () => {
    expect(sinkTransition(false, false)).toEqual({ duration: 250, easing: EMPHASIZED });
  });
  test.each([true, false])('with Remove animations on, at once, sunk %s (Q17)', (sunk) => {
    expect(sinkTransition(sunk, true)).toBeNull();
  });
  test('the tokens say the same', () => {
    expect(motion.fabSink).toMatchObject({ down: 150, back: 250, scale: 0.8 });
  });
});

// FEED-178: + and ↑ are one drawing, so the button's meaning changes by a quick, small morph; with Remove
// animations on, at once (Q17).
describe('how + morphs into ↑ and back (FEED-178)', () => {
  test('250 ms, on the emphasized curve', () => {
    expect(morphTransition(false)).toEqual({ duration: 250, easing: EMPHASIZED });
  });
  test('with Remove animations on, at once (Q17)', () => {
    expect(morphTransition(true)).toBeNull();
  });
});

// FEED-178: ↑ extends to "↑ New Articles" over 300 ms; the label fades in over the second half, once the face has
// room for it. Collapsing mirrors it: the label fades out first, then the face closes, so the label is never cut.
describe('how ↑ extends to New Articles and collapses (FEED-178)', () => {
  test('extending: the face over 300 ms, the label in over its second half', () => {
    expect(extendTransition(true, false)).toEqual({
      easing: EMPHASIZED,
      face: { duration: 300, delay: 0 },
      label: { duration: 150, delay: 150 },
    });
  });
  test('collapsing: the label out over the first half, then the face closes over the second', () => {
    expect(extendTransition(false, false)).toEqual({
      easing: EMPHASIZED,
      face: { duration: 150, delay: 150 },
      label: { duration: 150, delay: 0 },
    });
  });
  test.each([true, false])('with Remove animations on, at once, extended %s (Q17)', (extended) => {
    expect(extendTransition(extended, true)).toBeNull();
  });
});

test('the pill is gone: its motion token with it (FEED-178)', () => {
  expect(motion).not.toHaveProperty('newArticlesNote');
});
