import { execSync } from 'node:child_process';

import type { ConfigContext, ExpoConfig } from 'expo/config';

/** The commit this build comes from, `-dirty` with uncommitted changes, or undefined outside a git checkout. */
function commit(): string | undefined {
  try {
    const git = (args: string) => execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return `${git('rev-parse --short=7 HEAD')}${git('status --porcelain') ? '-dirty' : ''}`;
  } catch {
    return undefined;
  }
}

/**
 * app.json passes through unchanged. Every build resolves this config before it bundles, so this is where its commit
 * is worked out: the bundle inlines `EXPO_PUBLIC_COMMIT`, and `initSentry` tags every report with it (FEED-199).
 * One already set in the environment wins. Gradle reuses a bundle whose code didn't change, so the tag can name an
 * earlier commit with the same code.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const from = process.env.EXPO_PUBLIC_COMMIT ?? commit();
  if (from) process.env.EXPO_PUBLIC_COMMIT = from;
  return config as ExpoConfig;
};
