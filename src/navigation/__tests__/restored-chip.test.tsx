import { userEvent } from '@testing-library/react-native';
import { screen } from 'expo-router/testing-library';

import { createWorld, type World } from '@/worlds/world';
import { layOutList, renderWorld } from '../../../test/world-router';

/**
 * On a cold start the restore's `setParams` can run before navigation is ready, and Expo Router drops it (it isn't
 * queued like `push`). Here it's always lost, so the route never carries the restored chip (FEE-146).
 */
jest.mock('expo-router', () => {
  const actual = jest.requireActual('expo-router');
  return { ...actual, useRouter: () => ({ ...actual.useRouter(), setParams: () => {} }) };
});

let world: World | undefined;
afterEach(() => {
  world?.dispose();
  world = undefined;
});

test('All shows All after the app reopens on a Feed, even when the restore never reaches the route (FEE-146)', async () => {
  world = createWorld({ colorScheme: 'dark', feeds: 'some', place: { feed: 'f1', listOffset: 0, articleOffset: 0 } });
  await renderWorld(world);
  await layOutList('all-list');
  expect(await screen.findByRole('tab', { name: 'The Verge', selected: true })).toBeOnTheScreen();

  await userEvent.press(screen.getByRole('tab', { name: 'All' }));

  expect(await screen.findByRole('tab', { name: 'All', selected: true })).toBeOnTheScreen();
});
