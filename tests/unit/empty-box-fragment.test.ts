/**
 * layout/empty-box-fragment and the empty-fragment exclusion of layout/heading-at-page-bottom.
 *
 * The corpus carries the trigger and the clean cases (undecorated, first lines kept, image only,
 * zero height). These are the decisions the corpus shape cannot hold: a stub nested in a stub, a
 * stub at the top of a page, the accounting of a snapshot without paint facts (Snapshot 5–7), and
 * a heading whose only following block is a stub. Every snapshot is written out here by hand; the
 * live counterpart renders the same structure through Chromium and Paged.js
 * (tests/live/printed-lines.test.ts).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { exitCodeFor, runDocument } from "../../src/core/engine.ts";
import type { BlockRecord, Snapshot } from "../../src/core/types.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { loadCorpus } from "../fixtures/corpus.ts";

const corpus = loadCorpus();
const sample = (name: string): Snapshot => structuredClone(corpus.find((entry) => entry.name === name)!.snapshot);
const judge = (snapshot: Snapshot, id: string) => runDocument({ path: "authored.html", snapshot, infrastructure: [] },
  { activeRules: [RULES_BY_ID.get(id)!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
const RULE = "layout/empty-box-fragment";
const HEADING = "layout/heading-at-page-bottom";

describe("layout/empty-box-fragment", () => {
  it("reports one finding for a stub inside a stub, on the outer box, and excludes the inner", () => {
    const snapshot = sample("empty-box-fragment-trigger");
    const outer = snapshot.blocks[0]!;
    const inner: BlockRecord = {
      ...structuredClone(outer), nodeKey: "inner-a", sid: "s-inner", tag: "div",
      box: { x: outer.box.x + 4, y: outer.box.y + 4, width: outer.box.width - 8, height: outer.box.height - 8 },
    };
    snapshot.blocks.push(inner, { ...structuredClone(snapshot.blocks[1]!), nodeKey: "inner-b", sid: "s-inner" });
    // The inner box's continuation holds the same two lines as the outer one's.
    snapshot.textLines.push(...snapshot.textLines.filter((line) => line.blockKey === snapshot.blocks[1]!.nodeKey)
      .map((line) => ({ ...line, blockKey: "inner-b" })));
    const report = judge(snapshot, RULE);
    assert.deepEqual(report.findings.map((finding) => finding.target.nodeKey), [outer.nodeKey]);
    const excluded = report.evaluations.filter((row) => row.ruleId === RULE && row.status === "excluded");
    assert.deepEqual(excluded.map((row) => [row.targetRef.nodeKey, row.reason]), [["inner-a", "rule/target-inside-empty-fragment"]]);
    assert.equal(report.coverage[RULE]!.candidates, 3, "outer stub, outer continuation, inner continuation");
    assert.equal(report.coverage[RULE]!.measured, 3);
  });

  it("names a stub at the top of a page, left by a box whose last line ended the page before", () => {
    const snapshot = sample("empty-box-fragment-trigger");
    // Swap the roles: the first fragment holds the lines, the second is the empty stub.
    const [first, second] = snapshot.blocks;
    first!.lines = [0, 1];
    second!.lines = [];
    snapshot.textLines = snapshot.textLines.map((line) => ({ ...line, blockKey: first!.nodeKey }));
    second!.box = { ...second!.box, height: 20 };
    const report = judge(snapshot, RULE);
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0]!.target.nodeKey, second!.nodeKey);
    assert.match(report.findings[0]!.message, /at the top of page 2/u);
    assert.equal(report.findings[0]!.page, 2);
  });

  it("without paint facts declines only a fragment that could be a stub, outside the coverage base", () => {
    const snapshot = sample("empty-box-fragment-trigger");
    for (const block of snapshot.blocks) delete block.paint;
    const report = judge(snapshot, RULE);
    assert.deepEqual(report.findings, []);
    // The empty first fragment may be a stub: declined. The second holds two lines: no candidate.
    assert.deepEqual(report.notMeasured.map((row) => [row.reason, row.count]), [["env/block-paint-unavailable", 1]]);
    assert.equal(report.coverage[RULE]!.candidates, 0, "a capability of the measuring build is outside the base");
    assert.equal(report.coverage[RULE]!.ok, true);
    // With a rule that measures the same document, the decline does not make the run exit 4.
    const withOrphan = runDocument({ path: "authored.html", snapshot, infrastructure: [] },
      { activeRules: [RULES_BY_ID.get(RULE)!, RULES_BY_ID.get("layout/orphan")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    assert.equal(withOrphan.coverage["layout/orphan"]!.measured > 0, true, "premise: orphan measures the split box");
    assert.notEqual(exitCodeFor(withOrphan.verdict), 4, `verdict ${withOrphan.verdict}`);
  });

  it("declines a decorated stub in multicolumn flow instead of judging it", () => {
    const snapshot = sample("empty-box-fragment-trigger");
    for (const block of snapshot.blocks) block.effectiveStyle = { ...block.effectiveStyle, columns: "2" };
    const report = judge(snapshot, RULE);
    assert.deepEqual(report.findings, []);
    assert.equal(report.notMeasured[0]?.reason, "env/multicolumn");
  });
});

describe("layout/heading-at-page-bottom with an empty fragment after the heading", () => {
  it("reports the heading although 6.2 of its line heights remain, and records why", () => {
    const report = judge(sample("heading-bottom-trigger-empty-stub"), HEADING);
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0]!.target.nodeKey, "h1");
    assert.match(report.findings[0]!.message, /only an empty fragment of the box that follows/u);
    const row = report.evaluations.find((entry) => entry.ruleId === HEADING && entry.targetRef.nodeKey === "h1")!;
    assert.deepEqual(row.measurements.map((m) => [m.name, m.value]), [
      ["following-block-count", 0], ["following-empty-fragment-count", 1], ["remaining-line-heights", 6.2],
    ]);
    assert.equal(row.predicate.violated, true);
  });

  it("does not report it when a real block follows the stub on the same page", () => {
    const snapshot = sample("heading-bottom-trigger-empty-stub");
    snapshot.blocks.push({ ...structuredClone(snapshot.blocks[0]!), nodeKey: "p-after", sid: "s-p-after", tag: "p",
      box: { x: 48, y: 600, width: 399, height: 30 } });
    assert.deepEqual(judge(snapshot, HEADING).findings, []);
  });

  it("keeps the earlier judgement where the snapshot carries no paint facts: the fragment counts", () => {
    const snapshot = sample("heading-bottom-trigger-empty-stub");
    for (const block of snapshot.blocks) delete block.paint;
    assert.deepEqual(judge(snapshot, HEADING).findings, []);
  });
});
