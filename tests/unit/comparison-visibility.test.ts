/**
 * `compare` confirms a repair only of a target that can be seen, in a document whose content was all
 * there, and against a finding whose rule had met its floor. It calls a finding new only where the
 * report before could have shown it. The same decisions with a browser:
 * tests/unit/revision-comparison.test.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compareReports } from "../../src/api/compare.ts";
import { DOCUMENT_DECLINE_ENV_IDS } from "../../src/core/enums.ts";
import type { DocumentReport, Report, TargetEvaluation } from "../../src/core/types.ts";
import { comparableReport, evaluationOf, identityOf } from "../fixtures/comparable-reports.ts";
import { asStoredReport6 } from "../fixtures/legacy-reports.ts";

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

  it("a report before 7, which cannot say that a target was hidden, confirms nothing", async () => {
    for (const over of [{}, noLongerAvoids]) {
      const pair = [broken(), fixed(over)].map(asStoredReport6) as [Report, Report];
      assert.deepEqual(pair.map((report) => report.schemaVersion), [6, 6]);
      assert.deepEqual(await outcome(...pair), UNSEEN);
      // What such a pair can still say: the finding is there, or is new.
      assert.deepEqual(await outcome(pair[0], { ...pair[0], runId: "again" }), ["persisting", "finding-observed"]);
      assert.deepEqual(await outcome(pair[1], pair[0]), ["new", "finding-observed"]);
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

  it("nor is it new where the rule was below its floor before, or had declined that target", async () => {
    const short = fixed({}, 100, (document) => { document.coverage[RULE]!.ok = false; });
    assert.deepEqual(await outcome(short, broken()), INCOMPLETE);
    assert.deepEqual(await outcome(fixed({}, 100, (document) => { delete document.coverage[RULE]; }), broken()), INCOMPLETE);
    // A floor below 1 is met although this one target was never judged.
    const declinedBefore = fixed({ status: "not-measured", reason: "env/multicolumn", predicate: { connective: "all", violated: null } });
    assert.deepEqual(await outcome(declinedBefore, broken()), INCOMPLETE);
    // Another target that was declined says nothing about this one.
    const other = fixed({ status: "not-measured", reason: "env/multicolumn", stableIdentity: identityOf("other") });
    assert.deepEqual(await outcome(other, broken()), ["new", "finding-observed"]);
    // A table is declined as a whole under a key of its own, and found by its fragment.
    const target = evaluationOf("target").targetRef;
    const whole = fixed({ status: "not-measured", reason: "env/table-structure-unsupported", targetRef: { ...target, keyType: "generated", nodeKey: "table-inventory:s1", boxScreen: null } });
    assert.deepEqual(await outcome(whole, broken()), INCOMPLETE);
  });

  it("nor when it may be a target whose identity was ambiguous when the rule declined it", async () => {
    const [target, elsewhere] = [identityOf("target").value!, identityOf("elsewhere").value!];
    const declinedAs = (candidates: string[], over: Partial<TargetEvaluation> = {}) => fixed({
      status: "not-measured", reason: "env/multicolumn", stableIdentity: { status: "ambiguous", value: null, candidates }, ...over });
    assert.deepEqual(await outcome(declinedAs([elsewhere, target]), broken()), ["not-sufficiently-measured", "identity-ambiguous"]);
    assert.deepEqual(await outcome(declinedAs([elsewhere]), broken()), ["new", "finding-observed"], "a target that was no candidate is new");
    assert.deepEqual(await outcome(declinedAs([target], { ruleId: "layout/widow" }), broken()), ["new", "finding-observed"], "another rule's decline says nothing");
    assert.deepEqual(await outcome(declinedAs([target], { status: "measured", reason: null }), broken()), ["new", "finding-observed"], "a target that was judged and fitted is new");
  });

  it("nor when it may be a finding whose identity was ambiguous before", async () => {
    const twice = comparableReport("before", [{ ambiguous: true, text: "Too tall." }]);
    const candidates = [identityOf("target").value!, identityOf("elsewhere").value!];
    const old = twice.documents[0]!.findings[0]!;
    old.stableIdentity.candidates = candidates;
    const results = async (before: Report) => (await compareReports(before, broken())).results.map((row) => [row.beforeRunFindingId !== null, row.status, ...row.reasons]);
    const unmatched = [true, "unmatchable", "identity-ambiguous"];
    assert.deepEqual(await results(twice), [unmatched, [false, "not-sufficiently-measured", "identity-ambiguous"]]);
    old.stableIdentity.candidates = [candidates[1]!];
    assert.deepEqual(await results(twice), [unmatched, [false, "new", "finding-observed"]], "a target that was no candidate is new");
    old.stableIdentity.candidates = candidates;
    old.ruleId = "layout/widow";
    assert.deepEqual(await results(twice), [unmatched, [false, "new", "finding-observed"]], "a finding of another rule is no earlier form of it");
  });

  it("a report whose documents lack a part confirms nothing, and does not throw", async () => {
    for (const part of ["coverage", "notMeasured", "infrastructure"] as const) {
      const without = (document: DocumentReport) => { delete (document as Partial<DocumentReport>)[part]; };
      assert.deepEqual(await outcome(broken(without), fixed()), INCOMPLETE, `${part} before`);
      assert.deepEqual(await outcome(broken(), fixed({}, 100, without)), INCOMPLETE, `${part} after`);
      assert.deepEqual(await outcome(fixed({}, 100, without), broken()), INCOMPLETE, `${part} before, a new finding`);
    }
  });

  it("only a value of the right type is evidence", async () => {
    const target = evaluationOf("target").targetRef;
    assert.deepEqual(await outcome(broken(), fixed({ targetPainted: "false" as never })), UNSEEN);
    assert.deepEqual(await outcome(broken(), fixed({ targetRef: { ...target, boxScreen: { ...target.boxScreen!, width: "12" as never } } })), UNSEEN);
    assert.deepEqual(await outcome(broken((document) => { document.coverage[RULE]!.ok = "false" as never; }), fixed()), INCOMPLETE);
    assert.deepEqual(await outcome(broken(), fixed({}, 100, (document) => { document.coverage[RULE]!.ok = "false" as never; })), INCOMPLETE);
  });

  it("the order of the keys in a report file does not matter", async () => {
    const reversed = (value: unknown): unknown => Array.isArray(value) ? value.map(reversed)
      : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value;
    assert.notEqual(JSON.stringify(reversed(fixed())), JSON.stringify(fixed()), "premise");
    assert.deepEqual(await outcome(broken(), reversed(fixed()) as Report), ["resolved", "positive-target-measurement"]);
    assert.deepEqual(await outcome(fixed(), reversed(broken()) as Report), ["new", "finding-observed"]);
    const elsewhere = fixed();
    elsewhere.environment.rasterizerVersion = "2";
    assert.deepEqual(await outcome(broken(), reversed(elsewhere) as Report), ["not-sufficiently-measured", "environment-incompatible-or-unknown"], "another value still does");
  });
});
