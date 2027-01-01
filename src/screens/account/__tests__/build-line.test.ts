import { buildLine } from '@/screens/account/build-line';

// FEE-140: which build is installed, as the Account sheet's last line says it.
describe('buildLine', () => {
  test('a release shows its version and build number (FEED-199)', () => {
    expect(buildLine({ version: '1.2.0', build: '42', dev: false })).toBe('feedPad 1.2.0 · 42');
  });

  test('a development build says dev, since its code drifts from any one build', () => {
    expect(buildLine({ version: '1.0.0', build: '1', dev: true })).toBe('feedPad 1.0.0 · dev');
  });

  test('with no build number, the version alone', () => {
    expect(buildLine({ version: '1.0.0', build: null, dev: false })).toBe('feedPad 1.0.0');
  });

  test('with no version either, just the name', () => {
    expect(buildLine({ version: null, build: null, dev: false })).toBe('feedPad');
  });
});
