import { renderRouter, screen } from 'expo-router/testing-library';
import { Uniwind } from 'uniwind';

import FeedsRoute from '@/app/index';
import AuthReturnRoute from '@/app/auth';
import GalleryRoute from '@/app/gallery';
import SignInRoute from '@/app/sign-in';
import { AppRoot } from '@/navigation/app-root';
import { SHELL_WORLDS, type ShellWorldId } from '@/worlds/catalog';
import { createWorld } from '@/worlds/world';
import { reanimatedReducesMotion } from '../../../test/reduced-motion';

type Shows = {
  heading: 'Feeds';
  message: RegExp;
  theme: 'dark' | 'light';
  titleSize: number;
  reduceMotion: boolean;
};

const FEEDS = /Add a Feed to see its Articles here/;

const SHOWS: Record<ShellWorldId, Shows> = {
  dark: { heading: 'Feeds', message: FEEDS, theme: 'dark', titleSize: 40, reduceMotion: false },
  light: { heading: 'Feeds', message: FEEDS, theme: 'light', titleSize: 40, reduceMotion: false },
  'largest-font': { heading: 'Feeds', message: FEEDS, theme: 'dark', titleSize: 80, reduceMotion: false },
  'remove-animations': { heading: 'Feeds', message: FEEDS, theme: 'dark', titleSize: 40, reduceMotion: true },
};

test.each(SHELL_WORLDS)('$label', async ({ id, spec }) => {
  const world = createWorld(spec);
  const shows = SHOWS[id];

  await renderRouter(
    {
      _layout: () => <AppRoot environment={world.environment} auth={world.auth} feeds={world.feeds} />,
      index: FeedsRoute,
      gallery: GalleryRoute,
      'sign-in': SignInRoute,
      auth: AuthReturnRoute,
    },
    { initialUrl: world.initialUrl },
  );

  expect(await screen.findByRole('heading', { name: shows.heading })).toHaveStyle({ fontSize: shows.titleSize });
  expect(screen.getByText(shows.message)).toBeOnTheScreen();
  expect(Uniwind.currentTheme).toBe(shows.theme);
  // Reanimated itself reduces motion exactly when the world's Remove animations is on (Q17).
  expect(reanimatedReducesMotion()).toBe(shows.reduceMotion);

  world.dispose();
});

test('disposing a world hands the theme back to the phone', () => {
  const world = createWorld({ colorScheme: 'light' });
  expect(Uniwind.hasAdaptiveThemes).toBe(false);

  world.dispose();
  expect(Uniwind.hasAdaptiveThemes).toBe(true);
});
