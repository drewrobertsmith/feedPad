import { render } from '@testing-library/react-native';
import { useEffect } from 'react';
import { View } from 'react-native';

import Root from '@/app/_layout';

const mockRuns: string[] = [];

jest.mock('@/navigation/app-root', () => ({
  AppRoot: function AppRoot() {
    const { useEffect: useMockEffect } = jest.requireActual<{ useEffect: typeof useEffect }>('react');
    useMockEffect(() => {
      mockRuns.push('run');
      return () => void mockRuns.push('clean up');
    }, []);
    return null;
  },
}));
jest.mock('@/monitoring/sentry', () => ({ initSentry: jest.fn(), useScreenTracking: jest.fn() }));
jest.mock('@sentry/react-native', () => ({ wrap: (component: unknown) => component }));

const app = globalThis as unknown as { __DEV__: boolean };

beforeEach(() => {
  mockRuns.length = 0;
});
afterEach(() => {
  app.__DEV__ = true;
});

// FEED-160: React skips effects first mounted in the same commit as a <StrictMode> that isn't the root, and React
// Native always puts a view of its own above the app's root layout, as here.
test("development runs the app's launch effects twice, so one that only works once fails early", async () => {
  await render(<View><Root /></View>);
  expect(mockRuns).toEqual(['run', 'clean up', 'run']);
});

test('a release build mounts the app at once', async () => {
  app.__DEV__ = false;
  await render(<View><Root /></View>);
  // Jest runs React's development build, which would clean up and run again had the app been mounted late.
  expect(mockRuns).toEqual(['run']);
});
