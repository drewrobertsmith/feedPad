import { render, screen, userEvent } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import { AppButton } from '@/components/app-button';
import { EnvironmentProvider } from '@/environment';
import { depthStyle } from '@/theme/depth';
import { worldEnvironment } from '@/worlds/world';
import { faceOf } from '../../../test/depth';

const show = async (colorScheme: 'dark' | 'light', props: Partial<ComponentProps<typeof AppButton>>) => {
  await render(
    <EnvironmentProvider environment={worldEnvironment({ colorScheme })}>
      <AppButton label="Go" onPress={() => {}} {...props} />
    </EnvironmentProvider>,
  );
  return screen.getByRole('button', { name: 'Go' });
};

describe.each(['dark', 'light'] as const)('the shared button in %s (FEED-236)', (scheme) => {
  test('the main thing to do is Forest with a cream label, across its space', async () => {
    const button = await show(scheme, { tone: 'primary' });
    expect(faceOf(button)).toMatchObject({ ...depthStyle(scheme, 'action'), borderRadius: 28 });
    expect(button).toHaveProp('className', expect.stringContaining('self-stretch'));
    expect(screen.getByText('Go')).toHaveProp('className', expect.stringContaining('text-on-action'));
    // A bigger button, so bigger words (FEED-240).
    expect(screen.getByText('Go')).toHaveStyle({ fontSize: 16 });
  });

  test("not ready, it's quiet, heard as disabled, and does nothing", async () => {
    const onPress = jest.fn();
    const button = await show(scheme, { tone: 'primary', disabled: true, onPress });
    expect(button).toBeDisabled();
    expect(faceOf(button)).toMatchObject(depthStyle(scheme, 'soft'));
    expect(screen.getByText('Go')).not.toHaveProp('className', expect.stringContaining('text-on-action'));
    await userEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  test('busy, it stays Forest', async () => {
    expect(faceOf(await show(scheme, { tone: 'primary', busy: true }))).toMatchObject(depthStyle(scheme, 'action'));
  });

  test.each([
    ['plain', 'text-text'],
    ['destructive', 'text-destructive'],
  ] as const)('%s is flat and tonal, as wide as its label', async (tone, colour) => {
    const button = await show(scheme, { tone });
    expect(faceOf(button)).toMatchObject({ ...depthStyle(scheme, 'tonal'), borderRadius: 20 });
    expect(button).toHaveProp('className', expect.stringContaining('self-start'));
    expect(screen.getByText('Go')).toHaveProp('className', expect.stringContaining(colour));
    expect(screen.getByText('Go')).toHaveStyle({ fontSize: 13 });
  });
});
