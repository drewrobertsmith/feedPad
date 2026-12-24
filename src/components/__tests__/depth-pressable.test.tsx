import { faceOf } from '../../../test/depth';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { AppText } from '@/components/app-text';
import { DepthPressable } from '@/components/depth-pressable';
import { EnvironmentProvider } from '@/environment';
import { depthStyle } from '@/theme/depth';
import { worldEnvironment } from '@/worlds/world';

const press = async (colorScheme: 'dark' | 'light') =>
  render(
    <EnvironmentProvider environment={worldEnvironment({ colorScheme })}>
      <DepthPressable level="soft" role="button" aria-label="Go" onPress={() => {}}>
        <AppText variant="label">Go</AppText>
      </DepthPressable>
    </EnvironmentProvider>,
  );

// The ripple (D29) is Android-only, so Jest, which renders as iOS, can't see it: its colour is pinned in the
// theme's tests (`rippleColor`) and it's checked on the emulator.
test('a press also sinks the control to pressed, and letting go raises it again', async () => {
  await press('dark');
  await fireEvent(screen.getByRole('button', { name: 'Go' }), 'pressIn');
  expect(faceOf(screen.getByRole('button', { name: 'Go' }))).toMatchObject(depthStyle('dark', 'pressed'));
  await fireEvent(screen.getByRole('button', { name: 'Go' }), 'pressOut');
  expect(faceOf(screen.getByRole('button', { name: 'Go' }))).toMatchObject(depthStyle('dark', 'soft'));
});

// FEED-234, FEED-236: a chosen control stays Gold under the finger, and the main one Forest; corners tighten instead.
test.each(['chosen', 'action'] as const)('a control at %s keeps its face while pressed, and its corners tighten until let go', async (level) => {
  await render(
    <EnvironmentProvider environment={worldEnvironment({ colorScheme: 'dark' })}>
      <DepthPressable level={level} corner={12} pressedCorner={8} role="button" aria-label="Go" onPress={() => {}} />
    </EnvironmentProvider>,
  );
  const face = () => faceOf(screen.getByRole('button', { name: 'Go' }));
  expect(face()).toMatchObject({ ...depthStyle('dark', level), borderRadius: 12 });
  await fireEvent(screen.getByRole('button', { name: 'Go' }), 'pressIn');
  expect(face()).toMatchObject({ ...depthStyle('dark', level), borderRadius: 8 });
  await fireEvent(screen.getByRole('button', { name: 'Go' }), 'pressOut');
  expect(face()).toMatchObject({ borderRadius: 12 });
});
