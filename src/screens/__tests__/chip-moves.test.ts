import { act, renderHook } from '@testing-library/react-native';

import type { FeedChip } from '@/feeds/feeds-data';
import { useChipMoves } from '@/screens/chip-moves';
import { motion } from '@/theme/motion';

const chip = (id: string, returned = false): FeedChip => ({ id, title: id, ...(returned ? { returned } : {}) });
const row = (...ids: string[]) => ids.map((id) => chip(id.replace('*', ''), id.endsWith('*')));
const { duration, settle } = motion.chipMove;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const render = (reduceMotion = false) =>
  renderHook(({ chips }: { chips: FeedChip[] }) => useChipMoves(chips, reduceMotion), { initialProps: { chips: row('a', 'b', 'c', 'd') } });

// FEE-157: a chip that changes place travels there on top, so two chips never share a place unseen.
describe('which chips ride on top while the row reorders (FEE-157)', () => {
  test('nothing is lifted when the row first shows, or when its order stays the same', async () => {
    const { result, rerender } = await render();
    expect([...result.current]).toEqual([]);
    await rerender({ chips: row('a', 'b', 'c*', 'd') });
    expect([...result.current]).toEqual([]);
  });

  test('the chip that travels furthest is lifted for the move, then sets down', async () => {
    const { result, rerender } = await render();
    // d goes to the front (three places); a, b and c each make room by one.
    await rerender({ chips: row('d', 'a', 'b', 'c') });
    expect([...result.current]).toEqual(['d']);
    await act(async () => jest.advanceTimersByTime(duration + 10));
    expect([...result.current]).toEqual([]);
  });

  test('in a swap of neighbours, the one moving toward the front rides on top', async () => {
    const { result, rerender } = await render();
    await rerender({ chips: row('a', 'c', 'b', 'd') });
    expect([...result.current]).toEqual(['c']);
  });

  test('a Return arriving stays lifted a beat after it lands, then sets down', async () => {
    const { result, rerender } = await render();
    await rerender({ chips: row('c*', 'a', 'b', 'd') });
    await act(async () => jest.advanceTimersByTime(duration + 10));
    expect([...result.current]).toEqual(['c']);
    await act(async () => jest.advanceTimersByTime(settle));
    expect([...result.current]).toEqual([]);
  });

  test('a Return ending sets down as soon as it lands: the beat is only for arriving', async () => {
    const { result, rerender } = await render();
    await rerender({ chips: row('c*', 'a', 'b', 'd') });
    await act(async () => jest.advanceTimersByTime(duration + settle + 10));
    await rerender({ chips: row('a', 'b', 'c', 'd') });
    expect([...result.current]).toEqual(['c']);
    await act(async () => jest.advanceTimersByTime(duration + 10));
    expect([...result.current]).toEqual([]);
  });

  test('a Feed added or removed lifts nothing: only chips that were there move', async () => {
    const { result, rerender } = await render();
    await rerender({ chips: row('a', 'c', 'd') });
    expect([...result.current]).toEqual([]);
    await rerender({ chips: row('a', 'c', 'd', 'e') });
    expect([...result.current]).toEqual([]);
  });

  test('with Remove animations on, nothing is ever lifted (Q17)', async () => {
    const { result, rerender } = await render(true);
    await rerender({ chips: row('d*', 'a', 'b', 'c') });
    expect([...result.current]).toEqual([]);
  });
});
