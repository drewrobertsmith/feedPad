/**
 * Which build is installed, for the Account sheet's last line (FEE-140): the installed app's version and build number
 * (FEED-199). A development build says `dev`, since under Fast Refresh its code drifts from any one build.
 */
export function buildLine({ version, build, dev }: { version: string | null; build: string | null; dev: boolean }) {
  const named = dev ? 'dev' : build;
  return `feedPad${version ? ` ${version}` : ''}${named ? ` · ${named}` : ''}`;
}
