// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

// A later block's `no-restricted-imports` replaces an earlier one's for the same file, so each block
// lists every restriction that applies to its files, built from these.

/** Vendored source is read, never imported: app code imports the installed packages (T38). */
const NO_REPOS = { group: ['**/repos/**', 'repos/**'], message: 'repos/ is read-only reference (T38): import the installed package instead.' };
/** Effect stays on the server: the app is screens fed by Convex's live queries (T44). */
const NO_EFFECT_PATH = { name: 'effect', message: 'Effect belongs on the server, in convex/lib/ (T44), not in the app.' };
const NO_EFFECT_PATTERN = { group: ['effect/*', '@effect/*'], message: NO_EFFECT_PATH.message };
/**
 * Symbols are drawn by AppSymbol, which sizes the box to the glyph Android grows (D31, FEE-39). One exception: the
 * floating button's +, drawn as strokes in `src/components/plus-arrow.tsx` so it can morph into ↑ (D67, FEED-176).
 * It draws no SymbolView, so the rule needs no carve-out, and it grows with the font size as AppSymbol does.
 */
const NO_BARE_SYMBOL = {
  name: 'expo-symbols',
  importNames: ['SymbolView'],
  message: 'Use AppSymbol from @/components/app-symbol: a bare SymbolView clips at a large Android font size (D31).',
};
/** App code takes the router from useRouter(): the module-level one throws before the first render (T72, FEED-192). */
const NO_GLOBAL_ROUTER = {
  name: 'expo-router',
  importNames: ['router'],
  message: 'Use const router = useRouter() (T72): the module-level router throws if called before the first render.',
};
/** Tests may import the module-level router to drive navigation themselves (T72). */
const SRC_TESTS = ['src/**/__tests__/**', 'src/**/*.test.{ts,tsx}'];

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'example/*', 'repos/**', '.agents/*', '.claude/*'],
  },
  {
    files: ['**/*.{ts,tsx,js,mjs,cjs}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [NO_REPOS] }] },
  },
  {
    // Server Effect code logs through the URL-scrubbing logger (convex/lib/log.ts), never the console (Q9, FEE-113).
    files: ['convex/lib/feed/**/*.ts', 'convex/extractPages.ts'],
    ignores: ['**/*.test.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    // The server reaches the network only by running an Effect program on ServerLayer, through FeedHttp (T44, FEE-168).
    files: ['convex/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: "Reach the network through FeedHttp in an Effect program run on ServerLayer (T44); only FeedHttp's live layer calls fetch." },
      ],
    },
  },
  {
    // Effect programs read the time from Clock, so tests can drive it (T44, FEE-168).
    files: ['convex/lib/feed/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Effect programs read the time with Clock.currentTimeMillis, not Date.now() (T44).' },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { paths: [NO_EFFECT_PATH, NO_GLOBAL_ROUTER], patterns: [NO_REPOS, NO_EFFECT_PATTERN] }] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/components/app-symbol.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [NO_EFFECT_PATH, NO_BARE_SYMBOL, NO_GLOBAL_ROUTER], patterns: [NO_REPOS, NO_EFFECT_PATTERN] },
      ],
    },
  },
  {
    files: SRC_TESTS,
    rules: {
      'no-restricted-imports': ['error', { paths: [NO_EFFECT_PATH, NO_BARE_SYMBOL], patterns: [NO_REPOS, NO_EFFECT_PATTERN] }],
    },
  },
]);
