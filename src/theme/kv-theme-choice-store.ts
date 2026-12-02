import { Storage } from 'expo-sqlite/kv-store';

import type { ThemeChoiceStore } from '@/theme/theme-choice';

const KEY = 'theme';

/**
 * The Theme you chose, on the phone (FEED-191): expo-sqlite's key-value store, read synchronously so the app applies
 * it before its first frame.
 */
export const kvThemeChoiceStore: ThemeChoiceStore = {
  read: () => Storage.getItemSync(KEY),
  write: (choice) => Storage.setItemSync(KEY, choice),
};
