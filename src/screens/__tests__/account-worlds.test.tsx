import { faceOf } from '../../../test/depth';
import { panelOf } from '../../../test/panel';
import { depth, depthStyle } from '@/theme/depth';
import { act, userEvent, within } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { Uniwind } from 'uniwind';

import FeedsRoute from '@/app/index';
import SignInRoute from '@/app/sign-in';
import { NativeSheet } from '@/components/native-sheet';
import { AppRoot } from '@/navigation/app-root';
import { ACCOUNT_WORLDS, type AccountWorldId } from '@/worlds/catalog';
import { createWorld, type World } from '@/worlds/world';
import { reanimatedReducesMotion } from '../../../test/reduced-motion';

type Shows = {
  theme: 'dark' | 'light';
  section: 'Feeds';
  /** What TalkBack hears for the circle (Q15). */
  circle: string;
  initial: string;
  /** The sheet's content, once the circle is tapped; `null` for the worlds that only show the circle. */
  sheet: { title: string; email?: string; signingOut: boolean; deletion: 'idle' | 'deleting' | 'failed' } | null;
  fontScale: number;
  reduceMotion: boolean;
  /** The Theme row's value (FEED-191): the Theme you chose, shown without opening anything (D16). */
  themeChoice?: 'Follow device settings' | 'Light' | 'Dark';
};

const ADA = 'Account, Ada Lovelace';
const OPEN = { title: 'Ada Lovelace', email: 'ada@example.com', signingOut: false, deletion: 'idle' } as const;

const SHOWS: Record<AccountWorldId, Shows> = {
  // The Theme (FEED-191): the sheet shows your choice; the choosing worlds open Theme, as the gallery does.
  'account-theme-light': { theme: 'light', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 1, reduceMotion: false, themeChoice: 'Light' },
  'account-theme-dark': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 1, reduceMotion: false, themeChoice: 'Dark' },
  'account-theme-choosing': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 1, reduceMotion: false },
  'account-theme-choosing-light': {
    theme: 'light',
    section: 'Feeds',
    circle: ADA,
    initial: 'A',
    sheet: OPEN,
    fontScale: 1,
    reduceMotion: false,
    themeChoice: 'Light',
  },
  'account-theme-largest-font': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 2, reduceMotion: false },
  'account-circle-dark': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: null, fontScale: 1, reduceMotion: false },
  'account-circle-light': { theme: 'light', section: 'Feeds', circle: ADA, initial: 'A', sheet: null, fontScale: 1, reduceMotion: false },
  'account-sheet': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 1, reduceMotion: false },
  'account-signing-out': {
    theme: 'dark',
    section: 'Feeds',
    circle: ADA,
    initial: 'A',
    sheet: { ...OPEN, signingOut: true },
    fontScale: 1,
    reduceMotion: false,
  },
  'account-no-server': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 1, reduceMotion: false },
  // Google gave no name: the email stands in, for the circle's letter and for TalkBack.
  'account-no-name': {
    theme: 'light',
    section: 'Feeds',
    circle: 'Account, ada@example.com',
    initial: 'A',
    sheet: { title: 'ada@example.com', signingOut: false, deletion: 'idle' },
    fontScale: 1,
    reduceMotion: false,
  },
  'account-largest-font': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 2, reduceMotion: false },
  'account-remove-animations': {
    theme: 'dark',
    section: 'Feeds',
    circle: ADA,
    initial: 'A',
    sheet: OPEN,
    fontScale: 1,
    reduceMotion: true,
  },
  // The confirmation itself is Android's own dialog: the test presses Delete account to reach it.
  'account-delete-confirm': { theme: 'dark', section: 'Feeds', circle: ADA, initial: 'A', sheet: OPEN, fontScale: 1, reduceMotion: false },
  'account-deleting': {
    theme: 'dark',
    section: 'Feeds',
    circle: ADA,
    initial: 'A',
    sheet: { ...OPEN, deletion: 'deleting' },
    fontScale: 1,
    reduceMotion: false,
  },
  'account-delete-failed': {
    theme: 'light',
    section: 'Feeds',
    circle: ADA,
    initial: 'A',
    sheet: { ...OPEN, deletion: 'failed' },
    fontScale: 1,
    reduceMotion: false,
  },
};

const FAILED = "Couldn't delete your account. Check your connection and try again.";
/** Which build this is (FEE-140): a test runs as a development build. */
const BUILD = 'feedPad 1.0.0 · dev';

function renderWorld(world: World) {
  return renderRouter(
    {
      _layout: () => <AppRoot environment={world.environment} auth={world.auth} feeds={world.feeds} themeChoice={world.themeChoice} />,
      index: FeedsRoute,
      'sign-in': SignInRoute,
    },
    { initialUrl: world.initialUrl },
  );
}

const sheet = () => screen.getByTestId('account-sheet');

/** Both tabs are mounted, as on a phone: the circle is the one in the shown section's top bar. */
async function circle(shows: Shows) {
  const bar = await screen.findByTestId('top-bar');
  return within(bar).getByRole('button', { name: shows.circle });
}

describe.each(ACCOUNT_WORLDS)('$label', ({ id, spec }) => {
  const shows = SHOWS[id];

  test('the top bar holds the title and the account circle (Q31)', async () => {
    const world = createWorld(spec);
    await renderWorld(world);

    const bar = await screen.findByTestId('top-bar');
    expect(within(bar).getByRole('heading', { name: shows.section })).toHaveStyle({ fontSize: 40 * shows.fontScale });
    expect(within(await circle(shows)).getByText(shows.initial)).toBeOnTheScreen();
    // Manage Feeds is gone (FEE-97): not in the top bar either.
    expect(screen.queryByRole('button', { name: 'Manage Feeds' })).toBeNull();
    expect(screen.queryByTestId('account-sheet')).toBeNull();
    expect(Uniwind.currentTheme).toBe(shows.theme);
    // Reanimated itself reduces motion exactly when the world's Remove animations is on (Q17).
    expect(reanimatedReducesMotion()).toBe(shows.reduceMotion);

    world.dispose();
  });

  test('the circle is flat and tonal, like the chips, and its target is at least 48 (FEED-237, Q15)', async () => {
    const world = createWorld(spec);
    await renderWorld(world);
    const button = await circle(shows);
    expect(faceOf(button)).toMatchObject(depthStyle(shows.theme, 'tonal'));
    // 40 at the default font size (Jest's phone has its own), and larger with it (Q16).
    const size = 40 * shows.fontScale * Dimensions.get('window').fontScale;
    expect(within(button).getByText(shows.initial).parent).toHaveStyle({ width: size, height: size });
    expect(40 + 2 * button.props.hitSlop).toBeGreaterThanOrEqual(48);
    world.dispose();
  });

  if (shows.sheet === null) return;
  const open = shows.sheet;

  test('tapping the circle opens the Account sheet', async () => {
    const world = createWorld(spec);
    await renderWorld(world);

    await userEvent.press(await circle(shows));

    expect(jest.mocked(NativeSheet)).toHaveBeenLastCalledWith(expect.objectContaining({ open: true }), undefined);
    expect(within(sheet()).getByRole('heading', { name: open.title })).toBeOnTheScreen();
    if (open.email) expect(within(sheet()).getByText(open.email)).toBeOnTheScreen();
    // Manage Feeds is gone (FEE-97): the sheet is who's signed in, Sign out and Delete account.
    expect(within(sheet()).queryByText(/Manage/)).toBeNull();
    const signOut = within(sheet()).getByRole('button', { name: open.signingOut ? 'Signing out' : 'Sign out' });
    const deleteRow = within(sheet()).getByRole('button', { name: open.deletion === 'deleting' ? 'Deleting account' : 'Delete account' });
    if (open.deletion === 'deleting') {
      expect(deleteRow).toBeBusy();
      expect(deleteRow).toBeDisabled();
    } else {
      expect(deleteRow).not.toBeBusy();
      expect(deleteRow).toBeEnabled();
    }
    // A failure says what happened and what to do, and the User stays signed in (P18).
    if (open.deletion === 'failed') expect(within(sheet()).getByRole('alert')).toHaveTextContent(FAILED);
    else expect(within(sheet()).queryByText(FAILED)).toBeNull();
    // Last, plain text: nothing to press, read as written.
    const build = within(sheet()).getByText(BUILD);
    expect(build).not.toHaveProp('role');
    expect(within(sheet()).queryByRole('button', { name: /feedPad/ })).toBeNull();
    if (open.signingOut) {
      expect(signOut).toBeBusy();
      expect(signOut).toBeDisabled();
    } else {
      expect(signOut).not.toBeBusy();
      expect(signOut).toBeEnabled();
    }

    world.dispose();
  });

  test('closing the sheet (swipe, tap outside, back) puts the section back', async () => {
    const world = createWorld(spec);
    await renderWorld(world);
    await userEvent.press(await circle(shows));

    // The native sheet reports every kind of dismissal the same way.
    const { onClose } = jest.mocked(NativeSheet).mock.lastCall![0];
    await act(async () => onClose());

    expect(jest.mocked(NativeSheet)).toHaveBeenLastCalledWith(expect.objectContaining({ open: false }), undefined);
    expect(within(screen.getByTestId('top-bar')).getByRole('heading', { name: shows.section })).toBeOnTheScreen();

    world.dispose();
  });

  if (open.deletion !== 'deleting') {
    test('Delete account asks first, in Android\'s own dialog; Cancel deletes nothing (FEE-49)', async () => {
      const world = createWorld(spec);
      await renderWorld(world);
      await userEvent.press(await circle(shows));

      await userEvent.press(within(sheet()).getByRole('button', { name: 'Delete account' }));

      const dialog = screen.getByRole('alertdialog', { name: 'Delete your account and everything in it?' });
      expect(within(dialog).getByText("This can't be undone.")).toBeOnTheScreen();
      // Cancel, then the button that deletes.
      const [cancel, confirmDelete] = within(dialog).getAllByRole('button');
      expect(cancel).toHaveAccessibleName('Cancel');
      expect(confirmDelete).toHaveAccessibleName('Delete');
      await userEvent.press(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('alertdialog')).not.toBeOnTheScreen();
      expect(world.signInLog.deletes).toBe(0);

      await userEvent.press(within(sheet()).getByRole('button', { name: 'Delete account' }));
      await userEvent.press(screen.getByRole('button', { name: 'Delete' }));
      expect(screen.queryByRole('alertdialog')).not.toBeOnTheScreen();
      expect(world.signInLog.deletes).toBe(1);

      world.dispose();
    });
  }

  const THEMES = ['Follow device settings', 'Light', 'Dark'] as const;
  const shownChoice = shows.themeChoice ?? 'Follow device settings';
  const CHOICE_VALUES = { 'Follow device settings': 'system', Light: 'light', Dark: 'dark' } as const;

  test('the Theme row shows the Theme you chose, and TalkBack hears it (FEED-191, D16)', async () => {
    const world = createWorld(spec);
    await renderWorld(world);
    await userEvent.press(await circle(shows));

    const row = within(sheet()).getByRole('button', { name: `Theme, ${shownChoice}` });
    expect(row).toBeEnabled();
    expect(within(row).getByText('Theme')).toBeOnTheScreen();
    expect(within(row).getByText(shownChoice)).toBeOnTheScreen();
    // In a group of its own, with Sign out and Delete account last in the one below it (D17, Q32, FEED-238).
    const order = [`Theme, ${shownChoice}`, open.signingOut ? 'Signing out' : 'Sign out', open.deletion === 'deleting' ? 'Deleting account' : 'Delete account'];
    const buttons = within(sheet()).getAllByRole('button');
    expect(buttons).toHaveLength(order.length);
    order.forEach((name, index) => expect(buttons[index]).toHaveAccessibleName(name));

    world.dispose();
  });

  test('the rows sit on panels: Theme alone, then Sign out with Delete account, each at least 56 tall (FEED-238)', async () => {
    const world = createWorld(spec);
    await renderWorld(world);
    await userEvent.press(await circle(shows));

    const { face } = depth[shows.theme].soft;
    const [theme, signOut, deleteAccount] = within(sheet()).getAllByRole('button');
    expect(panelOf(theme)).toEqual({ face, top: 20, bottom: 20 });
    expect(panelOf(signOut)).toEqual({ face, top: 20, bottom: 4 });
    expect(panelOf(deleteAccount)).toEqual({ face, top: 4, bottom: 20 });
    for (const row of [theme, signOut, deleteAccount]) expect(row).toHaveStyle({ minHeight: 56 });

    world.dispose();
  });

  test('Theme opens Android\'s choice, with yours selected; Cancel changes nothing', async () => {
    const world = createWorld(spec);
    await renderWorld(world);
    await userEvent.press(await circle(shows));

    await userEvent.press(within(sheet()).getByRole('button', { name: `Theme, ${shownChoice}` }));

    const dialog = screen.getByRole('dialog', { name: 'Theme' });
    const radios = within(dialog).getAllByRole('radio');
    expect(radios).toHaveLength(THEMES.length);
    THEMES.forEach((name, index) => {
      expect(radios[index]).toHaveAccessibleName(name);
      if (name === shownChoice) expect(radios[index]).toBeChecked();
      else expect(radios[index]).not.toBeChecked();
    });

    await userEvent.press(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeOnTheScreen();
    expect(within(sheet()).getByRole('button', { name: `Theme, ${shownChoice}` })).toBeOnTheScreen();
    expect(world.themeChoice.read()).toBe(shows.themeChoice ? CHOICE_VALUES[shows.themeChoice] : null);

    world.dispose();
  });

  test.each(THEMES)('choosing %s applies it at once and keeps it on the phone', async (label) => {
    const world = createWorld(spec);
    await renderWorld(world);
    await userEvent.press(await circle(shows));
    await userEvent.press(within(sheet()).getByRole('button', { name: `Theme, ${shownChoice}` }));

    await userEvent.press(within(screen.getByRole('dialog', { name: 'Theme' })).getByRole('radio', { name: label }));

    expect(screen.queryByRole('dialog')).not.toBeOnTheScreen();
    expect(within(sheet()).getByRole('button', { name: `Theme, ${label}` })).toBeOnTheScreen();
    expect(world.themeChoice.read()).toBe(CHOICE_VALUES[label]);
    if (label === 'Follow device settings') {
      expect(Uniwind.hasAdaptiveThemes).toBe(true);
    } else {
      // Held whatever the phone says.
      expect(Uniwind.hasAdaptiveThemes).toBe(false);
      expect(Uniwind.currentTheme).toBe(CHOICE_VALUES[label]);
    }

    world.dispose();
  });

  if (open.signingOut) return;

  test('Sign out signs out once, server or not', async () => {
    const world = createWorld(spec);
    await renderWorld(world);
    await userEvent.press(await circle(shows));

    const alertsBefore = screen.queryAllByRole('alert').length;
    await userEvent.press(within(sheet()).getByRole('button', { name: 'Sign out' }));

    expect(world.signInLog.signOuts).toBe(1);
    // Signing out never shows an error of its own, server or not.
    expect(screen.queryAllByRole('alert')).toHaveLength(alertsBefore);

    world.dispose();
  });
});
