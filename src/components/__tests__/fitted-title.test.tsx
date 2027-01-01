import { render, screen } from '@testing-library/react-native';

import { FittedTitle, titleFit } from '@/components/fitted-title';
import { EnvironmentProvider } from '@/environment';
import * as measure from '@/navigation/measure';
import { worldEnvironment } from '@/worlds/world';

// FEED-237: React Native's own shrinking ignores its limit on Android, so the title works out its size itself.
describe('how much of its size a title is drawn at (FEED-237)', () => {
  test('a name with room keeps its size', () => {
    expect(titleFit(100, 300)).toBe(1);
    expect(titleFit(300, 300)).toBe(1);
  });
  test('a longer one shrinks to fit, with a hair to spare for Android rounding its size up', () => {
    expect(titleFit(400, 300)).toBeCloseTo(0.735);
  });
  test('never below 60%: past that it ends in an ellipsis', () => {
    expect(titleFit(2000, 300)).toBe(0.6);
  });
});

test('a long name is drawn smaller on a line of the same height, whole and once to TalkBack', async () => {
  // Its room, then its words at full size, in the order they're measured.
  const rect = (width: number) => ({ x: 0, y: 0, width, height: 46 });
  const spy = jest.spyOn(measure, 'rectOf').mockReturnValueOnce(rect(300)).mockReturnValueOnce(rect(2000));
  await render(
    <EnvironmentProvider environment={worldEnvironment({ colorScheme: 'dark' })}>
      <FittedTitle>A very long Feed name that goes on</FittedTitle>
    </EnvironmentProvider>,
  );
  const heading = screen.getByRole('heading', { name: 'A very long Feed name that goes on' });
  expect(heading).toHaveStyle({ fontSize: 24, lineHeight: 46 });
  expect(heading).toHaveProp('numberOfLines', 1);
  spy.mockRestore();
});
