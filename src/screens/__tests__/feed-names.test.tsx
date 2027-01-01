import { screen, userEvent } from '@testing-library/react-native';

import { createWorld } from '@/worlds/world';
import { layOutList, renderWorld } from '../../../test/world-router';

test.each([true, false])('rows name their Feeds on All and only there, however you got there (FEED-240), Remove animations %s', async (reduceMotion) => {
  const world = createWorld({ colorScheme: 'dark', feeds: 'some', reduceMotion });
  await renderWorld(world);
  await screen.findByTestId('all-list');
  await layOutList('all-list');
  const user = userEvent.setup();
  await screen.findAllByRole('link');
  const rows = screen.getAllByRole('link').length;
  expect(screen.getAllByTestId('row-feed-name')).toHaveLength(rows);
  await user.press(screen.getByRole('tab', { name: 'The Verge' }));
  await screen.findByRole('heading', { name: 'The Verge' });
  await layOutList('all-list');
  await screen.findAllByRole('link');
  expect(screen.queryAllByTestId('row-feed-name')).toHaveLength(0);
  await user.press(screen.getByRole('tab', { name: 'All' }));
  await screen.findByRole('heading', { name: 'Feeds' });
  await layOutList('all-list');
  await screen.findAllByRole('link');
  expect(screen.getAllByTestId('row-feed-name')).toHaveLength(screen.getAllByRole('link').length);
  world.dispose();
});
