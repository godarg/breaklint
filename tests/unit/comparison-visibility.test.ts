/**
 * `compare` confirms a repair only of a target that can be seen, in a document whose content was all
 * there, and against a finding whose rule had met its floor. The same decisions with a browser:
 * tests/unit/revision-comparison.test.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compareReports } from "../../src/api/compare.ts";
import { DOCUMENT_DECLINE_ENV_IDS } from "../../src/core/enums.ts";
import type { DocumentReport, Report, TargetEvaluation } from "../../src/core/types.ts";
import { comparableReport, evaluationOf } from "../fixtures/comparable-reports.ts";

const RULE = "layout/unbreakable-block-too-tall";
const withRows = (report: Report, evaluations: TargetEvaluation[], change: (document: DocumentReport) => void = () => {}): Report => {
  report.documents[0]!.evaluations = evaluations;
  change(report.documents[0]!);
  return report;
};
const broken = (change?: (document: DocumentReport) => void) => withRows(comparableReport("before", [{ id: "target", text: "Too tall." }]), [evaluationOf("target", {}, 1300)], change);
const fixed = (over: Partial<TargetEvaluation> = {}, height = 100, change?: (document: DocumentReport) => void) => withRows(comparableReport("after", []), [evaluationOf("target", over, height)], change);
const outcome = async (before: Report, after: Report) => {
  const { results } = await compareReports(before, after);
  assert.equal(results.length, 1);
  return [results[0]!.status, ...results[0]!.reasons];
};
/** `break-inside: avoid` removed: the rule has no question any more, and says the target is visible. */
const noLongerAvoids: Partial<TargetEvaluation> = {
  status: "not-applicable", countsTowardCoverage: false, reason: "rule/break-inside-not-avoid",
  measurements: [{ name: "break-inside-avoid", value: false, unit: null, operator: "=", threshold: true }, { name: "target-visible", value: true, unit: null, operator: "=", threshold: true }],
  predicate: { connective: "all", violated: null },
};
const UNSEEN = ["not-sufficiently-measured", "target-not-positively-measured"];
const INCOMPLETE = ["not-sufficiently-measured", "infrastructure-or-coverage-incomplete"];
const declined = (reason: (typeof DOCUMENT_DECLINE_ENV_IDS)[number]) => (document: DocumentReport) => { document.notMeasured.push({ scope: "document", ruleId: null, reason, target: null, count: 1 }); };

describe("what a repair is confirmed from", () => {
  it("a target that is there and fits is resolved, with break-inside: avoid kept or removed", async () => {
    assert.deepEqual(await outcome(broken(), fixed()), ["resolved", "positive-target-measurement"]);
    assert.deepEqual(await outcome(broken(), fixed(noLongerAvoids)), ["resolved", "positive-target-measurement"]);
  });

  it("a target that is invisible, or has no area, is not", async () => {
    for (const over of [{}, noLongerAvoids]) {
      assert.deepEqual(await outcome(broken(), fixed({ ...over, targetPainted: false })), UNSEEN);
      assert.deepEqual(await outcome(broken(), fixed(over, 0)), UNSEEN);
      const target = evaluationOf("target").targetRef;
      assert.deepEqual(await outcome(broken(), fixed({ ...over, targetRef: { ...target, boxScreen: { ...target.boxScreen!, width: 0 } } })), UNSEEN);
      assert.deepEqual(await outcome(broken(), fixed({ ...over, targetRef: { ...target, boxScreen: null } })), UNSEEN);
    }
  });

  it("a document that lost content confirms nothing, on either side, and neither does a rule below its floor before", async () => {
    for (const reason of DOCUMENT_DECLINE_ENV_IDS) {
      assert.deepEqual(await outcome(broken(), fixed({}, 100, declined(reason))), INCOMPLETE, `${reason} after`);
      assert.deepEqual(await outcome(broken(declined(reason)), fixed()), INCOMPLETE, `${reason} before`);
    }
    assert.deepEqual(await outcome(broken((document) => { document.coverage[RULE]!.ok = false; }), fixed()), INCOMPLETE);
    assert.deepEqual(await outcome(broken((document) => { delete document.coverage[RULE]; }), fixed()), INCOMPLETE);
  });

  it("nor is a finding new, or its target deleted, where the document lost content", async () => {
    const lost = declined("env/content-not-printed");
    assert.deepEqual(await outcome(fixed(), broken()), ["new", "finding-observed"]);
    assert.deepEqual(await outcome(fixed(), broken(lost)), INCOMPLETE);
    assert.deepEqual(await outcome(fixed({}, 100, lost), broken()), INCOMPLETE);
    const gone = (change?: (document: DocumentReport) => void) => withRows(comparableReport("after", []), [], change);
    assert.deepEqual(await outcome(broken(), gone()), ["unmatchable", "target-deleted-or-replaced"]);
    assert.deepEqual(await outcome(broken(), gone(lost)), INCOMPLETE);
  });
});
