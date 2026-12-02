import { Uniwind } from 'uniwind';

import { applySavedThemeChoice, memoryThemeChoiceStore, parseThemeChoice } from '@/theme/theme-choice';

afterEach(() => Uniwind.setTheme('system'));

describe('parseThemeChoice: what the phone kept is untrusted (Q25)', () => {
  test.each([
    ['system', 'system'],
    ['light', 'light'],
    ['dark', 'dark'],
  ] as const)('%s is that choice', (stored, choice) => {
    expect(parseThemeChoice(stored)).toBe(choice);
  });

  test.each([null, '', 'Light', 'DARK', ' dark', 'sepia', '{"theme":"dark"}', 'system\n'])('%j follows device settings', (stored) => {
    expect(parseThemeChoice(stored)).toBe('system');
  });
});

describe('applySavedThemeChoice: the saved choice is the theme before anything draws (FEED-191)', () => {
  test('a saved Dark holds the app dark, whatever the phone says', () => {
    applySavedThemeChoice(memoryThemeChoiceStore('dark'));

    expect(Uniwind.currentTheme).toBe('dark');
    expect(Uniwind.hasAdaptiveThemes).toBe(false);
  });

  test('a saved Light holds the app light', () => {
    applySavedThemeChoice(memoryThemeChoiceStore('light'));

    expect(Uniwind.currentTheme).toBe('light');
    expect(Uniwind.hasAdaptiveThemes).toBe(false);
  });

  test('nothing saved follows device settings', () => {
    Uniwind.setTheme('dark');

    applySavedThemeChoice(memoryThemeChoiceStore(null));

    expect(Uniwind.hasAdaptiveThemes).toBe(true);
  });

  test('a store that holds anything else follows device settings', () => {
    Uniwind.setTheme('dark');

    applySavedThemeChoice(memoryThemeChoiceStore('midnight'));

    expect(Uniwind.hasAdaptiveThemes).toBe(true);
  });
});
