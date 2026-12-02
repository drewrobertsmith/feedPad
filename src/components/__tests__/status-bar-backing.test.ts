import { backingSettle } from '@/components/status-bar-backing';
import { motion } from '@/theme/motion';

describe('the status bar strip changing tone (FEED-193)', () => {
  test('eases on its token', () => {
    expect(backingSettle(false)).toEqual({ duration: motion.statusBarTint.duration, easing: motion.statusBarTint.easing });
  });

  test('changes at once with Remove animations (Q17)', () => {
    expect(backingSettle(true).duration).toBe(0);
  });
});
