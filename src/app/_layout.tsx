import '@/global.css';

import * as Sentry from '@sentry/react-native';
import { StrictMode, useLayoutEffect, useState } from 'react';

import { initSentry, useScreenTracking } from '@/monitoring/sentry';
import { AppRoot } from '@/navigation/app-root';
import { kvThemeChoiceStore } from '@/theme/kv-theme-choice-store';
import { applySavedThemeChoice } from '@/theme/theme-choice';

initSentry();
// The Theme you chose, before anything draws, so the app never opens in the wrong one (FEED-191).
applySavedThemeChoice(kvThemeChoiceStore);

function RootLayout() {
  useScreenTracking();
  return <AppRoot />;
}

/**
 * Development renders and runs every effect twice, so one that only works once fails early; a release build doesn't
 * (FEED-160). The app mounts just after Strict Mode does: React doesn't double effects that arrive in the same commit
 * as a Strict Mode below the root, and React Native's own views are always above this one.
 */
function StrictRoot() {
  const [mounted, setMounted] = useState(!__DEV__);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the second commit is the point
  useLayoutEffect(() => setMounted(true), []);
  return <StrictMode>{mounted ? <RootLayout /> : null}</StrictMode>;
}

export default Sentry.wrap(StrictRoot);
