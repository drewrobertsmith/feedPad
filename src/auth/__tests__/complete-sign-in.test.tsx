import { act, render } from '@testing-library/react-native';
import { StrictMode } from 'react';

import AuthReturnRoute from '@/app/auth';
import { ConvexAuth } from '@/auth/convex-auth';

/** The return link's params, and every code Convex Auth was asked to redeem. */
let mockLink: { convexAuthCode?: string; convexAuthError?: string } = {};
const mockRedeem = jest.fn(async (_: { code: string }) => ({ status: 'complete' }));

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockLink,
  Redirect: () => null,
}));
jest.mock('convex/react', () => ({
  ConvexReactClient: class {},
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: false }),
  useQuery: () => undefined,
  useMutation: () => async () => null,
}));
jest.mock('@convex-dev/auth/react', () => ({
  ConvexAuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuthActions: () => ({ signOut: async () => {} }),
}));
jest.mock('@convex-dev/auth/methods/google/react', () => ({
  useSignInWithGoogle: () => ({ signIn: (args: { code: string }) => mockRedeem(args) }),
}));
jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-web-browser', () => ({}));
jest.mock('../../../convex/_generated/api', () => ({
  api: new Proxy({}, { get: (_, module: string) => new Proxy({}, { get: (__, fn: string) => `${module}:${fn}` }) }),
}));
jest.mock('@/monitoring/identify', () => ({ identify: jest.fn() }));
jest.mock('@/monitoring/trail', () => ({ trail: jest.fn() }));

/** Development runs every effect twice (Strict Mode); a single-use code must still be redeemed once. */
const arrive = () =>
  render(
    <StrictMode>
      <ConvexAuth>
        <AuthReturnRoute />
      </ConvexAuth>
    </StrictMode>,
  );

beforeEach(() => {
  mockLink = {};
  mockRedeem.mockClear();
});

test('a return link redeems its code once, even when effects run twice', async () => {
  mockLink = { convexAuthCode: 'one-time' };
  await act(async () => {
    await arrive();
  });
  expect(mockRedeem.mock.calls).toEqual([[{ code: 'one-time' }]]);
});

test('a later link with a new code redeems that code too', async () => {
  mockLink = { convexAuthCode: 'first' };
  const screen = await act(async () => arrive());
  mockLink = { convexAuthCode: 'second' };
  await act(async () => {
    await screen.rerender(
      <StrictMode>
        <ConvexAuth>
          <AuthReturnRoute />
        </ConvexAuth>
      </StrictMode>,
    );
  });
  expect(mockRedeem.mock.calls).toEqual([[{ code: 'first' }], [{ code: 'second' }]]);
});
