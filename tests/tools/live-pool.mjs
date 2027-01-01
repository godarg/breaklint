/**
 * Runs the live files, at most `jobs` at a time.
 *
 * One after the other they outgrew the 45 minutes of the CI job. A file marked `alone` has the
 * machine to itself: it measures, or waits for a moment of its own. The rest starts with the most
 * tests, so that no long file is left over at the end. After a red file nothing new starts; what
 * runs is still judged. Returns one outcome per file that ran, in the order of `specs`.
 */
export async function runPool(specs, jobs, runOne) {
  const outcomes = new Map();
  let red = false;
  const judge = async (spec) => {
    const outcome = await runOne(spec);
    outcomes.set(spec, outcome);
    if (outcome.validationError !== null) red = true;
  };
  const shared = jobs > 1 ? specs.filter((spec) => !spec.alone).sort((a, b) => b.leaves - a.leaves) : [];
  for (const spec of specs) {
    if (!red && !shared.includes(spec)) await judge(spec);
  }
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (!red && shared.length > 0) await judge(shared.shift());
  }));
  return specs.flatMap((spec) => (outcomes.has(spec) ? [{ spec, outcome: outcomes.get(spec) }] : []));
}

/** Two on a GitHub runner (4 cores), one elsewhere; BREAKLINT_LIVE_JOBS decides otherwise. */
export function liveJobs(env) {
  const asked = Number(env.BREAKLINT_LIVE_JOBS ?? (env.GITHUB_ACTIONS === "true" ? 2 : 1));
  if (!Number.isInteger(asked) || asked < 1 || asked > 4) throw new Error(`BREAKLINT_LIVE_JOBS must be 1 to 4, got ${env.BREAKLINT_LIVE_JOBS}`);
  return asked;
}
