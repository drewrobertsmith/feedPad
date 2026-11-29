/**
 * The CPU time `work` takes in this process, in ms. Unlike the wall clock it doesn't stretch while the Mac runs other
 * work (the test gate's other workers, typecheck, lint), so a time bound fails only when the work itself grows
 * (FEE-158). For Vitest's Convex tests, which run each file in its own process.
 */
export function cpuMs(work: () => unknown): number {
  const start = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
}
