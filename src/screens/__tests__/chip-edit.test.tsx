import { act, userEvent } from '@testing-library/react-native';
import { screen } from 'expo-router/testing-library';
import { BackHandler, DeviceEventEmitter, ToastAndroid } from 'react-native';

import * as measure from '@/navigation/measure';
import { depthStyle, ON_CHOSEN } from '@/theme/depth';
import { motion } from '@/theme/motion';
import { themes } from '@/theme/tokens';
import { createWorld, type World, type WorldSpec } from '@/worlds/world';
import { faceOf } from '../../../test/depth';
import { layOutList, renderWorld } from '../../../test/world-router';

let world: World | undefined;
const open = async (spec: Partial<WorldSpec> = {}) => {
  world = createWorld({ colorScheme: 'dark', feeds: 'some', ...spec });
  await renderWorld(world);
  await layOutList('all-list');
  return world;
};
afterEach(() => {
  world?.dispose();
  world = undefined;
  jest.restoreAllMocks();
});

const chip = (name = 'The Verge') => screen.findByRole('tab', { name });
const edit = async () => userEvent.longPress(await chip());
const startNaming = async () => {
  await edit();
  await userEvent.press(screen.getByRole('button', { name: 'Rename The Verge' }));
};
const expectClosed = () => {
  expect(screen.queryByRole('button', { name: /^(Remove|Rename) / })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText('Name')).not.toBeOnTheScreen();
};
/** A finger lands at a point, with the chip being edited at 100–300 across, 200–240 down: whether Feeds keeps the touch. */
const touchAt = async (pageX: number, pageY: number) => {
  jest.spyOn(measure, 'rectOf').mockImplementation((view) => (view ? { x: 100, y: 200, width: 200, height: 40 } : undefined));
  let taken: boolean | undefined;
  await act(async () => {
    taken = screen.getByTestId('feeds-screen').props.onStartShouldSetResponderCapture({ nativeEvent: { pageX, pageY } });
  });
  return taken;
};

describe('leaving a chip as it was (D79)', () => {
  test.each([
    ['long-pressing it again', edit],
    ['tapping it', async () => userEvent.press(await chip())],
  ])('%s closes it, and chooses nothing', async (_, leave) => {
    const w = await open();
    await edit();
    expect(screen.getByRole('button', { name: 'Remove The Verge' })).toBeOnTheScreen();
    await leave();
    expectClosed();
    expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName('All');
    expect(w.feedsLog).toMatchObject({ removed: [], renamed: [] });
  });

  test.each([
    ['being edited', edit],
    ['being named', startNaming],
  ])('%s, a tap anywhere else only closes it: what was tapped never hears it', async (_, start) => {
    const w = await open();
    await start();
    expect(await touchAt(50, 600)).toBe(true);
    expectClosed();
    expect(w.feedsLog.renamed).toEqual([]);
    // Closed, the next tap goes where it's aimed.
    expect(await touchAt(50, 600)).toBe(false);
  });

  test('a tap on the chip itself, or just past its edge where its buttons still reach, is its own', async () => {
    await open();
    await edit();
    expect(await touchAt(110, 220)).toBe(false);
    expect(await touchAt(110, 195)).toBe(false);
    expect(screen.getByRole('button', { name: 'Remove The Verge' })).toBeOnTheScreen();
  });

  test('Back closes it, and is Android’s again afterwards (Q20)', async () => {
    const remove = jest.fn();
    const listen = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
    await open();
    listen.mockClear();
    await edit();
    const back = listen.mock.lastCall![1] as () => boolean;
    await act(async () => expect(back()).toBe(true));
    expectClosed();
    expect(remove).toHaveBeenCalled();
  });

  test('putting the keyboard away while naming closes it', async () => {
    const w = await open();
    await startNaming();
    await act(async () => DeviceEventEmitter.emit('keyboardDidHide', {}));
    expectClosed();
    expect(w.feedsLog.renamed).toEqual([]);
  });

  test('All can’t be edited', async () => {
    await open();
    await userEvent.longPress(await chip('All'));
    expectClosed();
  });
});

describe('renaming a Feed from its chip (D79)', () => {
  const type = async (text: string) => {
    await userEvent.clear(screen.getByLabelText('Name'));
    if (text) await userEvent.type(screen.getByLabelText('Name'), text);
  };

  test('the pencil turns its name into a field, with no Remove beside it; Save names it', async () => {
    const w = await open();
    await startNaming();
    expect(screen.getByLabelText('Name')).toHaveProp('value', 'The Verge');
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeOnTheScreen();
    await type('  Verge ');
    await userEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(w.feedsLog.renamed).toEqual([{ id: 'f1', name: 'Verge' }]);
    expectClosed();
    expect(await chip('Verge')).toBeOnTheScreen();
  });

  test('the title takes the name it was given, too (FEED-237)', async () => {
    await open({ feed: 'f1' });
    await startNaming();
    await type('Verge');
    await userEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('heading', { name: 'Verge' })).toBeOnTheScreen();
  });

  test('the keyboard’s own Done saves too', async () => {
    const w = await open();
    await startNaming();
    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'Verge', { submitEditing: true });
    expect(w.feedsLog.renamed).toEqual([{ id: 'f1', name: 'Verge' }]);
  });

  test('cleared, it asks for the site’s own name back', async () => {
    const w = await open();
    await startNaming();
    await type('');
    await userEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(w.feedsLog.renamed).toEqual([{ id: 'f1', name: '' }]);
  });

  test('an unchanged name sends nothing, and an abandoned one is forgotten', async () => {
    const w = await open();
    await startNaming();
    await type('Half a na');
    await touchAt(50, 600);
    await startNaming();
    expect(screen.getByLabelText('Name')).toHaveProp('value', 'The Verge');
    await userEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(w.feedsLog.renamed).toEqual([]);
  });

  test("a name that doesn't reach the server says so, and the old one stays (Q5)", async () => {
    const toast = jest.spyOn(ToastAndroid, 'show').mockImplementation(() => {});
    await open({ renames: 'fail' });
    await startNaming();
    await type('Verge');
    await userEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(toast).toHaveBeenCalledWith("Couldn't rename The Verge. Try again.", ToastAndroid.SHORT);
    expect(await chip()).toBeOnTheScreen();
  });

  test('TalkBack’s Rename action opens the field, which it can reach (Q15)', async () => {
    await open();
    const tab = await chip('Calm Notes');
    await act(async () => tab.props.onAccessibilityAction({ nativeEvent: { actionName: 'rename' } }));
    expect(screen.getByLabelText('Name')).toHaveProp('value', 'Calm Notes');
    expect(screen.queryByRole('tab', { name: 'Calm Notes' })).not.toBeOnTheScreen();
  });

  test('the first tap on Save counts with the keyboard up', async () => {
    await open();
    await chip();
    expect(screen.getByTestId('chip-row')).toHaveProp('keyboardShouldPersistTaps', 'handled');
    expect(screen.getByTestId('all-list')).toHaveProp('keyboardShouldPersistTaps', 'handled');
  });
});

test('chips keep still under the growing chip, and glide again once it has closed (FEE-157)', async () => {
  await open();
  await edit();
  expect(screen.getByTestId('chip-slot-f2').props.layout).toBeUndefined();
  await edit();
  await act(async () => jest.advanceTimersByTime(motion.chipEdit.duration));
  expect(screen.getByTestId('chip-slot-f2').props.layout).toBeDefined();
});

// FEED-234: an open chip is Gold when it's the chosen one, so what's drawn on it takes Gold's own colours.
describe('what an open chip is drawn in (Q14)', () => {
  /** The colours a button's symbol is drawn in. */
  const inks = (name: string) => JSON.stringify(screen.getByRole('button', { name }).children, (key, value) => (key === 'parent' ? undefined : value));

  test.each(['dark', 'light'] as const)('chosen, in %s: Midnight and the deep brick, on Gold', async (colorScheme) => {
    await open({ colorScheme, feed: 'f1' });
    await edit();
    expect(faceOf(await chip())).toMatchObject(depthStyle(colorScheme, 'chosen'));
    expect(inks('Remove The Verge')).toContain(ON_CHOSEN.destructive);
    expect(inks('Rename The Verge')).toContain(ON_CHOSEN.text);
    await userEvent.press(screen.getByRole('button', { name: 'Rename The Verge' }));
    expect(screen.getByLabelText('Name')).toHaveStyle({ color: ON_CHOSEN.text });
  });

  test.each(['dark', 'light'] as const)('not chosen, in %s: the theme’s own, on a raised chip', async (colorScheme) => {
    await open({ colorScheme });
    await edit();
    expect(faceOf(await chip())).toMatchObject(depthStyle(colorScheme, 'raised'));
    expect(inks('Remove The Verge')).toContain(themes[colorScheme].destructive);
    await userEvent.press(screen.getByRole('button', { name: 'Rename The Verge' }));
    expect(screen.getByLabelText('Name')).toHaveStyle({ color: themes[colorScheme].text });
  });
});
