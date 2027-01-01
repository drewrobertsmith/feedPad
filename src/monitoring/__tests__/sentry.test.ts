import * as Sentry from '@sentry/react-native';

import { renderHook } from '@testing-library/react-native';

import { StrictMode } from 'react';

import { initSentry, useScreenTracking } from '@/monitoring/sentry';

import type { ExpoConfig } from 'expo/config';
import appJson from '../../../app.json';
import appConfig from '../../../app.config';

jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  mobileReplayIntegration: jest.fn((options: object) => ({ name: 'MobileReplay', options })),
  feedbackIntegration: jest.fn(() => ({ name: 'Feedback' })),
  reactNavigationIntegration: jest.fn(() => ({ name: 'ReactNavigation', registerNavigationContainer: jest.fn() })),
}));

/** Expo Router 58's navigation container, as far as Sentry uses it: listeners by event, and the current route. */
function fakeContainer() {
  const listeners: { type: string; listener: (event?: unknown) => void }[] = [];
  return {
    addListener: (type: string, listener: (event?: unknown) => void) => {
      listeners.push({ type, listener });
      return () => {};
    },
    getCurrentRoute: () => ({ name: 'article/[id]', key: 'article-1' }),
    emit: (type: string) => listeners.filter((l) => l.type === type).forEach(({ listener }) => listener({ data: {} })),
  };
}
const mockNavigationRef: { current: ReturnType<typeof fakeContainer> | null } = { current: null };
jest.mock('expo-router', () => ({ useNavigationContainerRef: () => mockNavigationRef }));

const init = jest.mocked(Sentry.init);

function initOptions() {
  init.mockClear();
  initSentry();
  expect(init).toHaveBeenCalledTimes(1);
  return init.mock.calls[0][0]!;
}

/** Runs `check` with none of the variables a build sets, and puts them back after. */
function withBuildEnv(check: () => void) {
  // Restored key by key: the app reads `process.env` through a reference Expo captures, so it's never replaced.
  const saved = {
    SENTRY_RELEASE: process.env.SENTRY_RELEASE,
    EXPO_PUBLIC_COMMIT: process.env.EXPO_PUBLIC_COMMIT,
    EAS_BUILD_GIT_COMMIT_HASH: process.env.EAS_BUILD_GIT_COMMIT_HASH,
  };
  for (const key of Object.keys(saved)) delete process.env[key];
  try {
    check();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
const runAppConfig = () => appConfig({ config: appJson.expo as ExpoConfig, projectRoot: '.', staticConfigPath: null, packageJsonPath: null });

// T16 / Q12: crash reports with PII, Sentry Logs and Session Replay, replay masked.
describe('initSentry', () => {
  test('reports to a Sentry ingest address over HTTPS', () => {
    expect(initOptions().dsn).toMatch(/^https:\/\/[0-9a-f]+@[\w.]+\.ingest\.(us\.)?sentry\.io\/\d+$/);
  });

  test.each([
    [false, true],
    [true, false],
  ])('in a build with __DEV__ %s, reporting is on: %s', (dev, enabled) => {
    const app = globalThis as unknown as { __DEV__: boolean };
    const was = app.__DEV__;
    app.__DEV__ = dev;
    try {
      expect(initOptions()).toMatchObject({ enabled, enableNative: enabled });
    } finally {
      app.__DEV__ = was;
    }
  });

  test('sends default PII and Sentry Logs', () => {
    const options = initOptions();
    expect(options.sendDefaultPii).toBe(true);
    expect(options.enableLogs).toBe(true);
  });

  // Q26: console output (the app's libraries included) never becomes a Sentry log.
  test('sends only logs written on purpose, not console output', () => {
    expect(initOptions().enableAutoConsoleLogs).toBe(false);
  });

  test('replays 10% of sessions and every session with an error', () => {
    const options = initOptions();
    expect(options.replaysSessionSampleRate).toBe(0.1);
    expect(options.replaysOnErrorSampleRate).toBe(1);
  });

  test('masks all text, images and vectors in replays', () => {
    initOptions();
    expect(Sentry.mobileReplayIntegration).toHaveBeenCalledWith({
      maskAllText: true,
      maskAllImages: true,
      maskAllVectors: true,
    });
  });

  // FEED-199: Sentry's own default, `<app id>@<version>+<build number>`, is what Gradle uploads the source maps under.
  test('names no release of its own, and neither does the app config', () => {
    withBuildEnv(() => {
      runAppConfig();
      expect(process.env.SENTRY_RELEASE).toBeUndefined();
      expect(initOptions()).not.toHaveProperty('release');
    });
  });

  test('tags every report with the commit the build came from', () => {
    withBuildEnv(() => {
      runAppConfig();
      expect(initOptions().initialScope).toEqual({ tags: { commit: expect.stringMatching(/^[0-9a-f]{7,}(-dirty)?$/) } });
    });
  });

  test('on EAS, the commit is the one EAS names, since its builders may have no git checkout (FEED-201)', () => {
    withBuildEnv(() => {
      process.env.EAS_BUILD_GIT_COMMIT_HASH = '88f28ab5ea39108ade978de2d0d1adeedf0ece76';
      runAppConfig();
      expect(initOptions().initialScope).toEqual({ tags: { commit: '88f28ab' } });
    });
  });

  test('outside a git checkout, tags no commit', () => {
    withBuildEnv(() => expect(initOptions().initialScope).toBeUndefined());
  });

  test('takes no screenshots or view hierarchy, and adds no feedback widget', () => {
    const options = initOptions();
    expect(options.attachScreenshot).not.toBe(true);
    expect(options.attachViewHierarchy).not.toBe(true);
    expect(Sentry.feedbackIntegration).not.toHaveBeenCalled();
    const names = (options.integrations as { name: string }[]).map(({ name }) => name);
    expect(names).not.toContain('Feedback');
  });
});

// FEE-136 (T50): every event names its screen, and app start, screen loads and Convex calls are traced.
describe('initSentry: screens, traces and profiles', () => {
  test('traces every session', () => {
    expect(initOptions().tracesSampleRate).toBe(1);
  });

  // T51: the free Sentry plan drops profiles, so collecting them would only cost the phone CPU, battery and data.
  test('collects no profiles', () => {
    expect(initOptions().profilesSampleRate).toBe(0);
  });

  test('follows navigation, so events name their screen and screen changes leave breadcrumbs', () => {
    const names = (initOptions().integrations as { name: string }[]).map(({ name }) => name);
    expect(names).toEqual(['MobileReplay', 'ReactNavigation']);
  });

  function registered() {
    const navigation = (initOptions().integrations as { name: string; registerNavigationContainer?: jest.Mock }[]).find(
      ({ name }) => name === 'ReactNavigation',
    )!;
    navigation.registerNavigationContainer!.mockClear();
    return navigation.registerNavigationContainer!;
  }

  test("registers Expo Router's navigation container with it", async () => {
    mockNavigationRef.current = fakeContainer();
    const register = registered();
    await renderHook(() => useScreenTracking());
    const container = register.mock.calls[0][0];
    expect(container.getCurrentRoute()).toEqual({ name: 'article/[id]', key: 'article-1' });
  });

  // FEED-160: Sentry adds its listeners again for each container it's given, so a second one would trace every screen twice.
  test('registers it once when development runs effects twice', async () => {
    mockNavigationRef.current = fakeContainer();
    const register = registered();
    await renderHook(() => useScreenTracking(), { wrapper: StrictMode });
    expect(register).toHaveBeenCalledTimes(1);
  });

  // FEE-139: Expo Router 58's container emits only `state`, never the dispatch event (`__unsafe_action__`) Sentry
  // starts a screen's span on, so every screen after the first went unnamed. Each screen change stands in for it.
  test('every screen change starts a span before Sentry names it', async () => {
    const expoContainer = fakeContainer();
    mockNavigationRef.current = expoContainer;
    const register = registered();
    await renderHook(() => useScreenTracking());
    const container = register.mock.calls[0][0];
    const seen: string[] = [];
    container.addListener('__unsafe_action__', (event?: unknown) => seen.push(`start ${String(event)}`));
    container.addListener('state', () => seen.push('name'));

    expoContainer.emit('state');
    expoContainer.emit('state');
    expect(seen).toEqual(['start undefined', 'name', 'start undefined', 'name']);
  });

  test('registers nothing before the navigation container exists', async () => {
    mockNavigationRef.current = null;
    const register = registered();
    await renderHook(() => useScreenTracking());
    expect(register).not.toHaveBeenCalled();
  });

  test('sends trace headers only to the Convex deployment', () => {
    const saved = process.env.EXPO_PUBLIC_CONVEX_URL;
    process.env.EXPO_PUBLIC_CONVEX_URL = 'https://dusty-okapi-659.convex.cloud';
    try {
      expect(initOptions().tracePropagationTargets).toEqual(['https://dusty-okapi-659.convex.cloud']);
    } finally {
      process.env.EXPO_PUBLIC_CONVEX_URL = saved;
    }
  });

  test('sends no trace headers when no Convex deployment is configured', () => {
    const saved = process.env.EXPO_PUBLIC_CONVEX_URL;
    delete process.env.EXPO_PUBLIC_CONVEX_URL;
    try {
      expect(initOptions().tracePropagationTargets).toEqual([]);
    } finally {
      process.env.EXPO_PUBLIC_CONVEX_URL = saved;
    }
  });

  // Q25: link params are untrusted, and `feedpad://auth?code=…` carries a sign-in code. With PII on (T16),
  // the router integration would attach the concrete URL, the params and the raw deep link; only names go.
  describe('a screen-load trace', () => {
    const detail = {
      'route.name': '/article/[id]',
      'route.path': '/article/[id]',
      'route.url': '/article/k57abc?from=all',
      'route.params.id': 'k57abc',
      'deeplink.url': 'feedpad://auth?code=secret-sign-in-code',
      'navigation.trigger': 'deeplink',
    };
    const named = { 'route.name': '/article/[id]', 'route.path': '/article/[id]', 'navigation.trigger': 'deeplink' };

    function send(event: object) {
      const beforeSendTransaction = initOptions().beforeSendTransaction!;
      return beforeSendTransaction(event as Parameters<typeof beforeSendTransaction>[0], {}) as Record<string, any>;
    }

    test('keeps route names but drops the URL, params and deep link from the screen load', () => {
      const sent = send({ type: 'transaction', contexts: { trace: { data: { ...detail } } } });
      expect(sent.contexts.trace.data).toEqual(named);
    });

    test('drops them from every span inside the trace too', () => {
      const sent = send({ type: 'transaction', spans: [{ data: { ...detail } }, { data: { 'http.method': 'POST' } }] });
      expect(sent.spans[0].data).toEqual(named);
      expect(sent.spans[1].data).toEqual({ 'http.method': 'POST' });
    });

    test('passes a trace with no route detail through unchanged', () => {
      const event = { type: 'transaction', contexts: { trace: { data: { 'app.start': true } } }, spans: [] };
      expect(send(structuredClone(event))).toEqual(event);
    });
  });
});
