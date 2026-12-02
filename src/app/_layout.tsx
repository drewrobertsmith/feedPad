import '@/global.css';

import * as Sentry from '@sentry/react-native';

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

export default Sentry.wrap(RootLayout);
