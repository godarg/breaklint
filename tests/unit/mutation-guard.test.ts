import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runDocument } from "../../src/core/engine.ts";
import { emptyBoxFragment } from "../../src/rules/layout/empty-box-fragment.ts";
import { tableHeaderNotRepeated } from "../../src/rules/layout/table-continuation.ts";
import { sourceTableMatches } from "../../src/source/table-index.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { mutate, mutantsFor, runMutationGuard } from "../tools/mutants.ts";

describe("applicable rule mutation controls", () => {
  it("tests the categorical header witness rather than perturbing absent numeric options", () => {
    assert.deepEqual(mutantsFor(tableHeaderNotRepeated),
      ["emits-nothing", "header-presence-swapped", "rule-id-swapped"]);
  });

  it("changes only repeated-header presence in a positive copy and preserves source membership", () => {
    const snapshot = loadCorpus().find(c => c.name === "table-header-not-repeated-trigger")!.snapshot;
    const before = JSON.stringify(snapshot);
    const original = runDocument({ path: "authored-header-case", snapshot, infrastructure: [] },
      { failOn: "never", activeRules: [tableHeaderNotRepeated], optionsByRule: {}, coverageFloors: {} });
    assert.equal(original.report.findings.length, 1, "authored two-page table lacks its continuation header");
    const [variant] = mutate(tableHeaderNotRepeated, "header-presence-swapped");
    const swapped = runDocument({ path: "authored-header-case", snapshot, infrastructure: [] },
      { failOn: "never", activeRules: [variant!], optionsByRule: {}, coverageFloors: {} });
    assert.equal(swapped.report.findings.length, 0, "source-matched repeated header restores column context");
    assert.equal(swapped.report.coverage[tableHeaderNotRepeated.id]!.measured, 2,
      "a decline cannot kill this witness control");
    assert.equal(JSON.stringify(snapshot), before, "original source and measurement objects remain immutable");
    assert.equal(sourceTableMatches(snapshot.tableIndex!.tables[0]!), true);
  });

  it("tests the categorical empty-fragment witness rather than perturbing absent numeric options", () => {
    assert.deepEqual(mutantsFor(emptyBoxFragment),
      ["emits-nothing", "content-presence-swapped", "rule-id-swapped"]);
    const snapshot = loadCorpus().find(c => c.name === "empty-box-fragment-trigger")!.snapshot;
    const before = JSON.stringify(snapshot);
    const judge = (rule: typeof emptyBoxFragment) => runDocument({ path: "authored-stub-case", snapshot, infrastructure: [] },
      { failOn: "never", activeRules: [rule], optionsByRule: {}, coverageFloors: {} }).report;
    assert.equal(judge(emptyBoxFragment).findings.length, 1, "the authored stub is reported");
    const [variant] = mutate(emptyBoxFragment, "content-presence-swapped");
    const swapped = judge(variant!);
    assert.equal(swapped.findings.length, 0, "an image in the first fragment makes it content");
    assert.equal(swapped.coverage[emptyBoxFragment.id]!.measured, 2, "a decline cannot kill this witness control");
    assert.equal(JSON.stringify(snapshot), before, "original measurement objects remain immutable");
  });

  it("kills every applicable mutation for exactly eighteen registered rules", () => {
    const reports = runMutationGuard();
    assert.equal(reports.length, 18);
    assert.ok(reports.every(report => report.triggerFixture !== null && report.survived.length === 0),
      JSON.stringify(reports.filter(report => report.survived.length > 0)));
    assert.equal(reports.reduce((sum, report) => sum + report.killed.length, 0), 86);
  });
});
