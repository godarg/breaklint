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
import { resolveConfig } from "../../src/config/resolve.ts";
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

  it("does not report a box that printed whole, when its other recorded fragment is a copy beside the page", () => {
    // Paged.js moved the box whole to the next page and left a copy of its first fragment beside
    // the page it came from. The printed box is one piece; the copy is no fragment of it.
    const snapshot = sample("empty-box-fragment-trigger");
    const [stub, rest] = snapshot.blocks;
    assert.equal(stub!.sid, rest!.sid, "premise: both records belong to one element");
    // Each page box spans the page's records, so only the record moved beside it falls outside.
    for (const page of snapshot.pages) {
      const boxes = snapshot.blocks.filter((block) => block.page === page.pageNumber).map((block) => block.box);
      const top = Math.min(...boxes.map((box) => box.y)) - 10;
      const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + 10;
      page.pageBox = { x: 0, y: top, width: 800, height: bottom - top };
    }
    rest!.box = { ...rest!.box, x: 900 };
    snapshot.textLines = snapshot.textLines.map((line) => line.blockKey === rest!.nodeKey
      ? { ...line, box: { ...line.box, x: line.box.x + 900 } } : line);
    const report = judge(snapshot, RULE);
    assert.deepEqual(report.findings, []);
    // Control: on its page, the same record is a stub and is reported.
    assert.equal(judge(sample("empty-box-fragment-trigger"), RULE).findings.length, 1);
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

  it("in the default profile, declines a split box in multicolumn flow without ending exit 4", () => {
    // Red before 0.12.0 shipped: the rule ran by default at the warning floor 0.5, so a document
    // 0.11.1 passed (the rule did not exist) ended exit 4 on declines nobody asked for.
    const snapshot = sample("empty-box-fragment-trigger");
    // A shaded two-column box (a glossary, a sidebar) that breaks at a page.
    for (const block of snapshot.blocks.slice(0, 2)) block.effectiveStyle.columns = "auto 2";
    const defaults = resolveConfig({ file: undefined, cli: {} });
    // A rule that measures the rest of the document, so the run is not empty.
    const measuring = "layout/orphaned-continuation-page";
    const report = runDocument({ path: "authored.html", snapshot, infrastructure: [] }, {
      activeRules: defaults.activeRules.filter((rule) => rule.id === RULE || rule.id === measuring),
      optionsByRule: defaults.optionsByRule, coverageFloors: defaults.coverageFloorsByRule, failOn: defaults.failOn,
    }).report;
    assert.equal(report.coverage[measuring]!.measured > 0, true, "premise: another rule measured");
    assert.deepEqual(report.findings.filter((finding) => finding.ruleId === RULE), []);
    assert.deepEqual(report.notMeasured.filter((row) => row.ruleId === RULE).map((row) => row.reason), ["env/multicolumn"],
      "the decline stays listed");
    assert.equal(report.coverage[RULE]!.measured, 0, "premise: nothing was measured");
    assert.equal(report.coverage[RULE]!.floor, 0);
    assert.equal(report.coverage[RULE]!.ok, true);
    assert.notEqual(exitCodeFor(report.verdict), 4, `verdict ${report.verdict}`);
    // strict still asks for every candidate.
    assert.equal(resolveConfig({ file: { profile: "strict" }, cli: {} }).coverageFloorsByRule[RULE], 1);
  });

  it("reports one finding for two stubs with the same box, on the one earlier in the document", () => {
    const snapshot = sample("empty-box-fragment-trigger");
    const outer = snapshot.blocks[0]!;
    // A wrapper and the box it holds, without padding between them: identical boxes.
    snapshot.blocks.push({ ...structuredClone(outer), nodeKey: "same-a", sid: "s-same", tag: "div" },
      { ...structuredClone(snapshot.blocks[1]!), nodeKey: "same-b", sid: "s-same" });
    snapshot.textLines.push(...snapshot.textLines.filter((line) => line.blockKey === snapshot.blocks[1]!.nodeKey)
      .map((line) => ({ ...line, blockKey: "same-b" })));
    const report = judge(snapshot, RULE);
    assert.deepEqual(report.findings.map((finding) => finding.target.nodeKey), [outer.nodeKey]);
    const excluded = report.evaluations.filter((row) => row.ruleId === RULE && row.status === "excluded");
    assert.deepEqual(excluded.map((row) => [row.targetRef.nodeKey, row.reason]), [["same-a", "rule/target-inside-empty-fragment"]]);
  });

  it("declines a decorated fragment whose lines were not measured, instead of passing it", () => {
    const snapshot = sample("empty-box-fragment-trigger");
    const stub = snapshot.blocks[0]!;
    stub.lines = null;
    stub.notMeasuredReason = "env/invalid-measurement";
    const report = judge(snapshot, RULE);
    assert.deepEqual(report.findings, []);
    const row = report.evaluations.find((entry) => entry.ruleId === RULE && entry.targetRef.nodeKey === stub.nodeKey)!;
    assert.deepEqual([row.status, row.reason], ["not-measured", "env/invalid-measurement"]);
    assert.deepEqual(report.notMeasured.map((entry) => [entry.reason, entry.count]), [["env/invalid-measurement", 1]]);
    assert.equal(report.coverage[RULE]!.measured, 1, "only the continuation with its two lines was measured");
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
      ["following-block-count", 0], ["following-line-count", 0], ["following-empty-fragment-count", 1],
      ["printed-content-before-empty-fragment", 0], ["remaining-line-heights", 6.2],
    ]);
    assert.equal(row.predicate.violated, true);
    // The finding's measurement is the empty fragment, not the room, which is above the threshold
    // and read "6.2 > 2 line heights" next to a finding that says the heading is stranded.
    const measurement = report.findings[0]!.measurement;
    assert.deepEqual([measurement.value, measurement.threshold, measurement.unit], [1, 0, "empty fragments"]);
    assert.match(report.findings[0]!.message, /does not count/u);
  });

  it("does not report it when content without a record prints between the heading and the stub", () => {
    // An image with no record: the page's ink reaches below the heading.
    assert.deepEqual(judge(sample("heading-bottom-clean-unrecorded-image-before-stub"), HEADING).findings, []);
    // A visible line of another record (the section around both) between them.
    const snapshot = sample("heading-bottom-trigger-empty-stub");
    snapshot.blocks.push({ ...structuredClone(snapshot.blocks[0]!), nodeKey: "section", sid: "s-section", tag: "section",
      box: { x: 48, y: 400, width: 399, height: 200 }, lines: [90] });
    snapshot.textLines.push({ blockKey: "section", index: 90, box: { x: 48, y: 534, width: 120, height: 15 },
      visible: true, ownText: true, width: 120, wordBoxes: null });
    assert.deepEqual(judge(snapshot, HEADING).findings, []);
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

describe("layout/heading-at-page-bottom and what follows the heading", () => {
  const found = (snapshot: Snapshot) => judge(snapshot, HEADING).findings.map((finding) => finding.target.nodeKey);
  const measured = (snapshot: Snapshot) => {
    const row = judge(snapshot, HEADING).evaluations.find((entry) => entry.targetRef.nodeKey === "h1")!;
    return Object.fromEntries(row.measurements.map((m) => [m.name, m.value]));
  };

  it("says that only empty elements follow, and counts them", () => {
    const report = judge(sample("heading-bottom-trigger-empty-anchor"), HEADING);
    assert.match(report.findings[0]!.message, /with 0\.20 of its own line heights left.* Only empty elements follow it on this page\./u);
    assert.deepEqual(measured(sample("heading-bottom-trigger-empty-anchor")),
      { "following-block-count": 0, "following-line-count": 0, "following-empty-block-count": 1, "other-printed-content-below": false, "remaining-line-heights": 0.2 });
    assert.doesNotMatch(judge(sample("heading-bottom-trigger"), HEADING).findings[0]!.message, /empty elements/u);
  });

  it("does not take a block that prints something, or may, for an empty one", () => {
    const anchor = (change: (block: BlockRecord, snapshot: Snapshot) => void) => {
      const snapshot = sample("heading-bottom-trigger-empty-anchor");
      change(snapshot.blocks[1]!, snapshot);
      return found(snapshot);
    };
    assert.deepEqual(anchor(() => undefined), ["h1"], "the unchanged anchor is empty");
    assert.deepEqual(anchor((block) => { block.box.height = 4; block.paint = { decoration: ["background-color"], inkElements: 0 }; }), [], "a coloured bar");
    assert.deepEqual(anchor((block) => { block.box.height = 4; block.paint = { decoration: [], inkElements: 1 }; }), [], "an image inside it");
    assert.deepEqual(anchor((block) => { block.box.height = 4; delete block.paint; }), [], "a Snapshot 5 to 7 does not know its paint");
    assert.deepEqual(anchor((block) => { block.box.height = 4; block.lines = null; block.notMeasuredReason = "env/invalid-measurement"; }), [], "its lines were not measured");
    // Text of an element without a record: the section around both holds its line.
    assert.deepEqual(anchor((block, snapshot) => {
      snapshot.blocks.unshift({ ...structuredClone(block), nodeKey: "section", sid: "s-section", tag: "section", box: { x: 48, y: 400, width: 399, height: 254 }, lines: [7] });
      snapshot.textLines.push({ blockKey: "section", index: 7, box: { x: 48, y: 650, width: 90, height: 3 }, visible: true, ownText: true, width: 90, wordBoxes: null });
    }), [], "a line of text without a record");
  });

  it("counts printed lines, not raised letters, hidden text or text set elsewhere", () => {
    const one = (change: (line: Snapshot["textLines"][number]) => void) => {
      const snapshot = sample("heading-bottom-clean-two-lines-overlapping-box");
      change(snapshot.textLines.at(-1)!);
      return [measured(snapshot)["following-line-count"], found(snapshot).length];
    };
    assert.deepEqual(one(() => undefined), [2, 0]);
    // The second record of a line is a superscript: 3 px higher and smaller than the text beside it.
    assert.deepEqual(one((line) => { line.box = { x: 300, y: 599, width: 6, height: 9 }; }), [1, 1], "a superscript is no second line");
    assert.deepEqual(one((line) => { line.box = { ...line.box, y: 602.4 }; }), [1, 1], "two columns at one height are one line");
    // Set solid, the letter boxes of two lines overlap a little.
    assert.deepEqual(one((line) => { line.box = { ...line.box, y: 614 }; }), [2, 0], "lines set close together stay two");
    assert.deepEqual(one((line) => { line.visible = false; }), [1, 1], "hidden text");
    assert.deepEqual(one((line) => { line.outOfFlow = true; }), [1, 1], "a positioned note");
    assert.deepEqual(one((line) => { line.clipped = true; }), [1, 1], "text its author cut away");
    assert.deepEqual(one((line) => { line.box = { ...line.box, y: 660 }; }), [1, 1], "text below the page's content box");
  });

  it("does not count the heading's own lines, nor a copy of them in the section around it", () => {
    const snapshot = sample("heading-bottom-trigger-one-line-overlapping-box");
    const heading = snapshot.blocks[0]!;
    heading.box = { ...heading.box, y: 520, height: 100 };
    snapshot.textLines[0]!.box = { x: 48, y: 539, width: 200, height: 22 };
    const second = { ...snapshot.textLines[0]!, index: 1, box: { x: 48, y: 579, width: 90, height: 22 } };
    snapshot.textLines.push(second);
    snapshot.blocks.unshift({ ...structuredClone(heading), nodeKey: "section", sid: "s-section", tag: "section", box: { x: 48, y: 400, width: 399, height: 254 } });
    snapshot.textLines.push(...snapshot.textLines.map((line) => ({ ...line, blockKey: "section", ownText: false })));
    assert.deepEqual([measured(snapshot)["following-line-count"], found(snapshot)], [1, ["h1"]]);
  });
});
