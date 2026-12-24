import { act, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { Uniwind } from 'uniwind';

import FeedsRoute from '@/app/index';
import AuthReturnRoute from '@/app/auth';
import GalleryRoute from '@/app/gallery';
import SignInRoute from '@/app/sign-in';
import { AppRoot } from '@/navigation/app-root';
import { memoryThemeChoiceStore } from '@/theme/theme-choice';
import { GALLERY } from '@/screens/gallery/registry';
import * as catalog from '@/worlds/catalog';
import { FIXTURE_ARRIVED_ROWS, FIXTURE_ARTICLE, FIXTURE_UNEXTRACTED_ARTICLE } from '@/worlds/fixtures';
import { worldAuth, worldFeeds } from '@/worlds/world';
import { layOutList } from '../../../../test/world-router';

const routes = {
  _layout: () => <AppRoot auth={worldAuth({ colorScheme: 'dark' })} feeds={worldFeeds({ colorScheme: 'dark' })} />,
  index: FeedsRoute,
  gallery: GalleryRoute,
  'sign-in': SignInRoute,
  auth: AuthReturnRoute,
};

const setDev = (value: boolean) => {
  (globalThis as unknown as { __DEV__: boolean }).__DEV__ = value;
};

afterEach(() => {
  setDev(true);
  Uniwind.setTheme('system');
});

test('a release build never opens the gallery, even from its deep link', async () => {
  setDev(false);

  await renderRouter(routes, { initialUrl: '/gallery' });

  expect(screen.queryByRole('heading', { name: 'State gallery' })).not.toBeOnTheScreen();
});

test('renders the real screen for the world named in the link', async () => {
  await renderRouter(routes, { initialUrl: '/gallery?world=reading-dark' });

  expect(await screen.findByRole('heading', { name: 'State gallery' })).toBeOnTheScreen();
  expect(screen.getByRole('heading', { name: FIXTURE_ARTICLE.title })).toBeOnTheScreen();
  expect(Uniwind.currentTheme).toBe('dark');
});

test('a second link into the open gallery switches to its world', async () => {
  await renderRouter(routes, { initialUrl: '/gallery?world=dark' });
  await screen.findByRole('heading', { name: 'State gallery' });

  await act(() => router.setParams({ world: 'reading-unextracted-light' }));

  expect(screen.getByRole('radio', { name: "Page couldn't be read, light" })).toBeChecked();
  expect(screen.getByRole('heading', { name: FIXTURE_UNEXTRACTED_ARTICLE.title })).toBeOnTheScreen();
  expect(Uniwind.currentTheme).toBe('light');
});

test('lists every shell world, and picking one shows it', async () => {
  const user = userEvent.setup();
  await renderRouter(routes, { initialUrl: '/gallery' });

  await user.press(await screen.findByRole('radio', { name: 'Largest font size' }));

  expect(screen.getByRole('radio', { name: 'Largest font size' })).toBeChecked();
  expect(screen.getByRole('heading', { name: 'Feeds' })).toHaveStyle({ fontSize: 80 });
});

test('the light and dark toggle switches the world’s theme', async () => {
  const user = userEvent.setup();
  await renderRouter(routes, { initialUrl: '/gallery?world=dark' });

  await user.press(await screen.findByRole('radio', { name: 'Light' }));

  expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
  expect(Uniwind.currentTheme).toBe('light');
});

test('a world pins its theme only while the gallery is in front (FEED-186)', async () => {
  // The phone is light (Jest's default); the world is dark.
  await renderRouter(routes, { initialUrl: '/gallery?world=dark' });
  await screen.findByRole('heading', { name: 'State gallery' });
  expect(Uniwind.currentTheme).toBe('dark');

  // A link opens Feeds over the gallery, which stays beneath it: the app follows the phone again.
  await act(() => router.push('/'));
  expect(Uniwind.hasAdaptiveThemes).toBe(true);
  expect(Uniwind.currentTheme).toBe('light');

  // Back in the gallery, its world pins its theme again.
  await act(() => router.back());
  expect(Uniwind.currentTheme).toBe('dark');
});

test('leaving the gallery puts back the Theme you chose, not the phone’s (FEED-191)', async () => {
  // You chose Dark; the phone is light (Jest's default), and the world is light.
  Uniwind.setTheme('dark');
  await renderRouter(routes, { initialUrl: '/gallery?world=light' });
  await screen.findByRole('heading', { name: 'State gallery' });
  expect(Uniwind.currentTheme).toBe('light');

  await act(() => router.push('/'));

  expect(Uniwind.hasAdaptiveThemes).toBe(false);
  expect(Uniwind.currentTheme).toBe('dark');
});

test('an Account world with the sheet open shows it at once (FEE-35)', async () => {
  await renderRouter(routes, { initialUrl: '/gallery?world=account-sheet' });

  expect(await screen.findByRole('heading', { name: 'State gallery' })).toBeOnTheScreen();
  expect(screen.getByTestId('account-sheet')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeOnTheScreen();
});

test('a Theme world shows its own choice open, and choosing there never keeps it on the phone (FEED-191)', async () => {
  const phone = memoryThemeChoiceStore(null);
  await renderRouter(
    { ...routes, _layout: () => <AppRoot auth={worldAuth({ colorScheme: 'dark' })} feeds={worldFeeds({ colorScheme: 'dark' })} themeChoice={phone} /> },
    { initialUrl: '/gallery?world=account-theme-choosing-light' },
  );
  await screen.findByRole('heading', { name: 'State gallery' });

  expect(screen.getByRole('button', { name: 'Theme, Light' })).toBeOnTheScreen();
  // The gallery's own Light and Dark are radios too: these are the dialog's.
  const dialog = screen.getByRole('dialog', { name: 'Theme' });
  expect(within(dialog).getByRole('radio', { name: 'Light' })).toBeChecked();

  await userEvent.press(within(dialog).getByRole('radio', { name: 'Dark' }));

  expect(screen.getByRole('button', { name: 'Theme, Dark' })).toBeOnTheScreen();
  expect(phone.read()).toBeNull();
});

test('capture mode shows only the world, filling the screen (FEE-70)', async () => {
  await renderRouter(routes, { initialUrl: '/gallery?world=reading-dark&theme=light&capture=1' });

  expect(await screen.findByRole('heading', { name: FIXTURE_ARTICLE.title })).toBeOnTheScreen();
  expect(screen.queryByRole('heading', { name: 'State gallery' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('radiogroup', { name: 'Theme' })).not.toBeOnTheScreen();
  expect(Uniwind.currentTheme).toBe('light');
});

test("a world's new Articles arrive just after it opens (FEE-102)", async () => {
  jest.useFakeTimers();
  try {
    await renderRouter(routes, { initialUrl: '/gallery?world=arrive-top&theme=dark&capture=1' });
    await act(async () => jest.advanceTimersByTime(50));
    await layOutList('all-list');
    expect(screen.queryByText(FIXTURE_ARRIVED_ROWS[0].title)).not.toBeOnTheScreen();
    // They stream in one at a time, the newest last (FEED-219).
    for (let passed = 0; passed < 5000; passed += 50) await act(async () => jest.advanceTimersByTime(50));
    await layOutList('all-list');
    expect(screen.getByText(FIXTURE_ARRIVED_ROWS[0].title)).toBeOnTheScreen();
  } finally {
    jest.useRealTimers();
  }
});

test('every world in the catalog is in the gallery, once', () => {
  const inCatalog = Object.values(catalog).flatMap((worlds) => worlds.map((world) => world.id));
  const inGallery = GALLERY.flatMap((entry) => entry.worlds.map((world) => world.id));

  expect(inGallery.toSorted()).toEqual(inCatalog.toSorted());
  expect(new Set(inGallery).size).toBe(inGallery.length);
});

test('a link with parameters the gallery doesn\'t know falls back to its defaults (Q25)', async () => {
  await renderRouter(routes, { initialUrl: `/gallery?world=nope&theme=${'x'.repeat(500)}&capture=yes` });

  // Not capture mode, the first world, and its own theme.
  expect(await screen.findByRole('heading', { name: 'State gallery' })).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Dark, Feeds' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
  expect(Uniwind.currentTheme).toBe('dark');
});

// FEE-105: a world sets where it starts (a sheet open, a chip being edited; the list scrolled is walked on a device) through the gallery,
// never through a screen's props; the app itself always starts with all of them shut.
describe('a world opens in its starting state', () => {
  test.each([
    ['add-idle', () => screen.getByRole('heading', { name: 'Add a Feed' })],
    ['account-sheet', () => screen.getByRole('button', { name: 'Sign out' })],
    ['feed-edit', () => screen.getByRole('button', { name: 'Remove The Verge' })],
    ['feed-naming', () => screen.getByLabelText('Name')],
    ['new-address', () => screen.getByRole('heading', { name: 'New address for The Verge' })],
  ])('%s', async (world, shows) => {
    await renderRouter(routes, { initialUrl: `/gallery?world=${world}` });
    await screen.findByRole('heading', { name: 'State gallery' });
    expect(shows()).toBeOnTheScreen();
  });

  test('the app starts with no sheet or menu open, at the top', async () => {
    await renderRouter(routes, { initialUrl: '/' });
    await screen.findByRole('heading', { name: 'Feeds' });
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('heading', { name: 'Add a Feed' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeOnTheScreen();
  });
});
