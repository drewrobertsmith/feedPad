import { render } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { EnvironmentProvider } from '@/environment';
import { worldEnvironment } from '@/worlds/world';

// The real menu, not the setup's stand-in: Compose has no Jest renderer, so Expo UI's pieces record their props.
jest.unmock('@/components/native-menu');
const drawn: { name: string; props: Record<string, unknown> }[] = [];
jest.mock('@expo/ui/jetpack-compose', () => {
  const piece =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) => {
      drawn.push({ name, props });
      return children ?? null;
    };
  // Compose's Text holds strings natively; here it only records them.
  const Text = ({ children, ...props }: { children: ReactNode }) => {
    drawn.push({ name: 'ComposeText', props: { children, ...props } });
    return null;
  };
  return {
    Host: piece('Host'),
    RNHostView: piece('RNHostView'),
    Icon: piece('Icon'),
    Text,
    DropdownMenu: Object.assign(piece('DropdownMenu'), { Trigger: piece('Trigger'), Items: piece('Items') }),
    DropdownMenuItem: Object.assign(piece('DropdownMenuItem'), { Text: piece('ItemText') }),
    SelectableDropdownMenuItem: Object.assign(piece('SelectableDropdownMenuItem'), {
      Text: piece('ItemText'),
      LeadingIcon: piece('LeadingIcon'),
      SelectedLeadingIcon: piece('SelectedLeadingIcon'),
    }),
  };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { NativeMenu } = require('@/components/native-menu') as typeof import('@/components/native-menu');

beforeEach(() => {
  drawn.length = 0;
});

const named = (name: string) => drawn.filter((piece) => piece.name === name);
const onPress = () => {};

test.each([1, 2])("at font scale %d, a menu's words are in the app's face (FEED-240)", async (fontScale) => {
  await render(
    <EnvironmentProvider environment={worldEnvironment({ colorScheme: 'dark', fontScale })}>
      <NativeMenu open onClose={() => {}} actions={[{ label: 'Rename', onPress }, { label: 'The Verge', selected: true, onPress }]}>
        <View />
      </NativeMenu>
    </EnvironmentProvider>,
  );
  for (const { props } of named('ComposeText')) {
    expect(props.style).toMatchObject({ fontFamily: 'InstrumentSans', fontSize: 16 * fontScale, lineHeight: 24 * fontScale });
  }
  expect(named('ComposeText').map(({ props }) => props.children)).toEqual(['Rename', 'The Verge']);
});

test('in a menu of choices, every item keeps room for the tick, so their names line up (FEED-240)', async () => {
  await render(
    <EnvironmentProvider environment={worldEnvironment({ colorScheme: 'light' })}>
      <NativeMenu open onClose={() => {}} actions={[{ label: 'All', selected: true, onPress }, { label: 'Reviews', selected: false, onPress }]}>
        <View />
      </NativeMenu>
    </EnvironmentProvider>,
  );
  expect(named('LeadingIcon')).toHaveLength(named('SelectableDropdownMenuItem').length);
});
