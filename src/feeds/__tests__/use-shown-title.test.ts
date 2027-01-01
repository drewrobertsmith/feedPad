import { renderHook } from '@testing-library/react-native';

import { useShownTitle } from '@/feeds/use-shown-title';

const VERGE = { id: 'f1', title: 'The Verge' };
const CALM = { id: 'f2', title: 'Calm Notes' };

type Props = { chip: string | null; chips: { id: string; title: string }[] };
const render = (initialProps: Props) => renderHook(({ chip, chips }: Props) => useShownTitle(chip, chips), { initialProps });

// FEED-237: the title names the rows on screen, never a list that isn't showing.
test('it is the Feed whose rows show, or Feeds on All', async () => {
  const { result, rerender } = await render({ chip: null, chips: [VERGE, CALM] });
  expect(result.current).toBe('Feeds');
  await rerender({ chip: 'f2', chips: [VERGE, CALM] });
  expect(result.current).toBe('Calm Notes');
});

test('a Feed renamed while it shows changes its title at once (D79)', async () => {
  const { result, rerender } = await render({ chip: 'f1', chips: [VERGE] });
  await rerender({ chip: 'f1', chips: [{ ...VERGE, title: 'Verge' }] });
  expect(result.current).toBe('Verge');
});

test('a Feed just removed keeps its name until its rows go, then it is Feeds', async () => {
  const { result, rerender } = await render({ chip: 'f1', chips: [VERGE, CALM] });
  await rerender({ chip: 'f1', chips: [CALM] });
  expect(result.current).toBe('The Verge');
  await rerender({ chip: null, chips: [CALM] });
  expect(result.current).toBe('Feeds');
});

test('with no Feeds left there are no rows to name, so it is Feeds', async () => {
  const { result, rerender } = await render({ chip: 'f1', chips: [VERGE] });
  await rerender({ chip: 'f1', chips: [] });
  expect(result.current).toBe('Feeds');
});
