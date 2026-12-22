import { screen } from 'expo-router/testing-library';

import { createWorld, type World } from '@/worlds/world';
import { changeSession, renderWorld } from '../../../test/world-router';

let world: World;
afterEach(() => world.dispose());

const onSignIn = async () => {
  expect(await screen.findByRole('heading', { name: 'feedPad' })).toBeOnTheScreen();
  expect(screen).toHavePathname('/sign-in');
};
const onFeeds = async () => {
  expect(await screen.findByRole('heading', { name: 'Feeds' })).toBeOnTheScreen();
  expect(screen).toHavePathname('/');
};

// Q25: whatever link or screen a session change leaves behind, you land on sign-in or Feeds, never on nothing.
describe('where the session guards send you', () => {
  test.each(['/', '/article/a1'])('signed out, %s opens sign-in', async (url) => {
    world = createWorld({ colorScheme: 'dark', auth: 'signed-out' });
    await renderWorld(world, url);
    await onSignIn();
  });

  test.each(['/', '/article/a1'])('signing out on %s opens sign-in', async (url) => {
    world = createWorld({ colorScheme: 'dark', auth: 'signed-in' });
    await renderWorld(world, url);
    await changeSession('signed-out');
    await onSignIn();
  });

  test.each(['/sign-in', '/auth?convexAuthCode=abc123'])('signing in on %s opens Feeds', async (url) => {
    world = createWorld({ colorScheme: 'dark', auth: 'signed-out' });
    await renderWorld(world, url);
    await onSignIn();
    await changeSession('signed-in');
    await onFeeds();
  });

  test('signed in, a sign-in link opens Feeds', async () => {
    world = createWorld({ colorScheme: 'dark', auth: 'signed-in' });
    await renderWorld(world, '/sign-in');
    await onFeeds();
  });
});
