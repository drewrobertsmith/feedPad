import { backToTopDrawDistance, backToTopPath } from '@/screens/scroll-to-top';

const SCREEN = 900;

// FEED-178: Back to top scrolls rather than jumps, quickly, from at most three screens up, so it reads as one fast
// scroll however far down you were; with Remove animations on it jumps (Q17).
describe('the way back to the top', () => {
  test('from two and a half screens down, it scrolls the whole way', () => {
    expect(backToTopPath(2250, SCREEN, false)).toEqual({ from: 2250, duration: 400 });
  });
  test('from far further down, it first jumps to three screens from the top, then scrolls', () => {
    expect(backToTopPath(30_000, SCREEN, false)).toEqual({ from: 2700, duration: 400 });
  });
  test('with Remove animations on, it jumps (Q17)', () => {
    expect(backToTopPath(2250, SCREEN, true)).toBeNull();
  });
  test('at the top already, there is nothing to scroll', () => {
    expect(backToTopPath(0, SCREEN, false)).toBeNull();
  });
  // The scroll runs on the UI thread, faster than the list draws rows from JS: the rows it passes are drawn already,
  // so it never shows a blank list (owner's look, FEED-178).
  test('the list keeps drawn every row the scroll passes', () => {
    expect(backToTopDrawDistance(SCREEN)).toBeGreaterThanOrEqual(backToTopPath(30_000, SCREEN, false)!.from);
  });
});
