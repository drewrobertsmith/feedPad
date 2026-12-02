import { createContext, use, useState, type ReactNode } from 'react';
import { Uniwind } from 'uniwind';

/** The Theme the User chose (FEED-191, D71): Follow device settings (`system`, the default), Light or Dark. */
export type ThemeChoice = 'system' | 'light' | 'dark';

/** Where the choice is kept: on the phone in the app, in memory in a world. */
export type ThemeChoiceStore = {
  read: () => string | null;
  write: (choice: ThemeChoice) => void;
};

export function memoryThemeChoiceStore(initial: string | null = null): ThemeChoiceStore {
  let value = initial;
  return {
    read: () => value,
    write: (choice) => {
      value = choice;
    },
  };
}

/** What the phone kept is untrusted (Q25): anything but a known choice follows device settings. */
export function parseThemeChoice(stored: string | null): ThemeChoice {
  return stored === 'light' || stored === 'dark' ? stored : 'system';
}

/**
 * Makes the choice the theme. Uniwind sets React Native's colour scheme too, so the environment, the status bar
 * and Android's own controls follow on the same frame; `system` hands it back to the phone.
 */
export function applyThemeChoice(choice: ThemeChoice) {
  Uniwind.setTheme(choice);
}

/** At startup, before anything draws, so the first frame is already in the chosen theme. */
export function applySavedThemeChoice(store: ThemeChoiceStore) {
  applyThemeChoice(parseThemeChoice(store.read()));
}

type ThemeChoiceState = { choice: ThemeChoice; choose: (choice: ThemeChoice) => void };

const ThemeChoiceContext = createContext<ThemeChoiceState | null>(null);

/**
 * The Theme you chose, read from its store once. Choosing keeps it there and applies it at once. Nothing is applied
 * on mount: the app applied the saved choice before it drew (`applySavedThemeChoice`), and a world pins its own.
 */
export function ThemeChoiceProvider({ store, children }: { store: ThemeChoiceStore; children: ReactNode }) {
  const [choice, setChoice] = useState(() => parseThemeChoice(store.read()));
  const choose = (next: ThemeChoice) => {
    store.write(next);
    applyThemeChoice(next);
    setChoice(next);
  };
  return <ThemeChoiceContext value={{ choice, choose }}>{children}</ThemeChoiceContext>;
}

export function useThemeChoice(): ThemeChoiceState {
  const state = use(ThemeChoiceContext);
  if (!state) throw new Error('useThemeChoice needs a <ThemeChoiceProvider> above it');
  return state;
}
