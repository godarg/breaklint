import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { liveJobs, runPool, type LiveSpec } from "../tools/live-pool.mjs";

const SPECS: LiveSpec[] = [
  { file: "short", leaves: 1 }, { file: "measures", leaves: 5, alone: true }, { file: "long", leaves: 9 }, { file: "middle", leaves: 4 },
];

/** Runs the pool and records, at each start, which files were running. */
async function trace(specs: LiveSpec[], jobs: number, red = "") {
  const running = new Set<string>();
  const starts: string[] = [];
  const result = await runPool(specs, jobs, async ({ file, leaves }) => {
    running.add(file);
    starts.push([...running].join("+"));
    await new Promise((resolve) => setTimeout(resolve, leaves * 10));
    running.delete(file);
    return { validationError: file === red ? "red" : null };
  });
  return { starts, files: result.map(({ spec }) => spec.file), red: result.filter(({ outcome }) => outcome.validationError !== null).length };
}

describe("the pool of live files", () => {
  it("runs every file once, a measuring one alone, the longest first, and reports in list order", async () => {
    assert.deepEqual(await trace(SPECS, 2), { starts: ["measures", "long", "long+middle", "long+short"], files: ["short", "measures", "long", "middle"], red: 0 });
    assert.deepEqual((await trace(SPECS, 1)).starts, ["short", "measures", "long", "middle"]);
  });

  it("starts nothing new after a red file, and keeps the verdict of what was running", async () => {
    assert.deepEqual(await trace(SPECS, 2, "middle"), { starts: ["measures", "long", "long+middle"], files: ["measures", "long", "middle"], red: 1 });
    assert.deepEqual(await trace(SPECS, 2, "measures"), { starts: ["measures"], files: ["measures"], red: 1 });
  });

  it("uses two jobs on a GitHub runner, one elsewhere, and refuses a number that makes no sense", () => {
    assert.equal(liveJobs({ GITHUB_ACTIONS: "true" }), 2);
    assert.equal(liveJobs({}), 1);
    assert.equal(liveJobs({ GITHUB_ACTIONS: "true", BREAKLINT_LIVE_JOBS: "3" }), 3);
    for (const value of ["0", "2.5", "many", "99"]) assert.throws(() => liveJobs({ BREAKLINT_LIVE_JOBS: value }), /must be 1 to 4/u);
  });
});
