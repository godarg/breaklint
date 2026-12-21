/**
 * Positioned text and the lines of a paragraph (0.12.0 review, after d8cde8c).
 *
 * THE DEFECT. The collector started to keep text under a positioned element apart from the text in
 * flow when it grouped rectangles into lines, so a footnote marker set `position: absolute` at its
 * static place after the last word became a line of its own, level with the line it ends
 * (`TextLine.outOfFlow`). layout/widow and type/short-last-line count and judge the lines of a
 * paragraph and did not pass over such a line. Measured on a generated document: a one-line widow
 * ending with a marker read as two lines and was lost (0.11.1 reported it), and every paragraph
 * ending with a marker got a type/short-last-line finding for the marker alone. A WebAIM
 * visually-hidden span (`left: -10000px`, 1 px wide) wraps word by word into lines of its own
 * below the paragraph's; those inflated the line counts already in 0.11.1.
 *
 * THE FIX, in two halves under test here: the collector joins positioned text NEAR a line to that
 * line (level, and less than one overflow-column gap away), a line being out of the flow only when
 * every text on it is; and the rules that count or judge a paragraph's lines (`lineOwnership`, so
 * widow, orphan and excessive-word-spacing, and short-last-line) pass over a line out of the flow.
 * The live half is tests/fixtures/positioned-markers.html in tests/live/printed-lines.test.ts.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { runDocument } from "../../src/core/engine.ts";
import type { BlockRecord, Snapshot, TextLine } from "../../src/core/types.ts";
import type { RawSnapshot } from "../../src/measure/snapshot.ts";
import { SNAPSHOT_SOURCE } from "../../src/measure/snapshot.ts";
import { orphan } from "../../src/rules/layout/orphan.ts";
import { widow } from "../../src/rules/layout/widow.ts";
import { lineOwnership } from "../../src/rules/shared.ts";
import { shortLastLine } from "../../src/rules/type/short-last-line.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { evaluatePayload, pagedDocument, pagedPage } from "../fixtures/paged-dom.ts";

describe("the collector joins positioned text near a line to that line", () => {
  const raw = evaluatePayload<RawSnapshot>(SNAPSHOT_SOURCE, pagedDocument([pagedPage({
    pageBox: [0, 0, 500, 700], contentBox: [20, 20, 460, 660], content:
      // A marker at its static place, 3 px after the closing line's last word.
      `<p data-bl-sid="mark" data-test-box="20 20 300 40"><span style="display: inline" data-test-box="20 20 300 20">the first line of it</span>` +
      `<span style="display: inline" data-test-box="20 40 120 20">closing line</span>` +
      `<span style="display: inline; position: absolute" data-test-box="143 40 6 20">*</span></p>` +
      // A visually-hidden label level with the closing line, ten thousand pixels to its left.
      `<p data-bl-sid="sr" data-test-box="20 80 300 40"><span style="display: inline" data-test-box="20 80 300 20">the first line of it</span>` +
      `<span style="display: inline" data-test-box="20 100 120 20">closing line</span>` +
      `<span style="display: inline; position: absolute" data-test-box="-9980 100 1 20">hidden</span></p>` +
      // A margin note set beside the page level with a printed line, and a tail Paged.js left in the
      // overflow column on that baseline: within one gap of the note, not of the line's text in flow.
      `<p data-bl-sid="bridge" data-test-box="20 140 300 20"><span style="display: inline" data-test-box="20 140 300 20">printed head</span>` +
      `<span style="display: inline; position: absolute" data-test-box="900 140 60 20">note</span>` +
      `<span style="display: inline" data-test-box="1700 140 100 20">lost tail</span></p>` +
      // The same with the tail inside an inline-block: an atomic inline finds its host line in a
      // pass of its own, which must measure the distance from the line's text in flow as well.
      `<p data-bl-sid="bridge-atom" data-test-box="20 180 300 20"><span style="display: inline" data-test-box="20 180 300 20">printed head</span>` +
      `<span style="display: inline; position: absolute" data-test-box="900 180 60 20">note</span>` +
      `<span style="display: inline-block" data-test-box="1700 180 100 20">lost tail</span></p>`,
  })]));
  const linesOf = (sid: string) => {
    const block = raw.blocks.find((item) => item.sid === sid)!;
    return raw.textLines.filter((line) => line.blockKey === block.nodeKey)
      .map((line) => ({ x: line.box.x, y: line.box.y, width: line.box.width, outOfFlow: line.outOfFlow === true }));
  };

  it("makes a marker level with the closing line part of it, in the flow", () => {
    assert.deepEqual(linesOf("mark"), [
      { x: 20, y: 20, width: 300, outOfFlow: false },
      { x: 20, y: 40, width: 129, outOfFlow: false },
    ]);
  });

  it("never lets positioned text it took in bridge a line to a tail in the overflow column", () => {
    assert.deepEqual(linesOf("bridge"), [
      { x: 20, y: 140, width: 940, outOfFlow: false },
      { x: 1700, y: 140, width: 100, outOfFlow: false },
    ]);
  });

  it("never lets it bridge a line to an atomic inline in the overflow column either", () => {
    assert.deepEqual(linesOf("bridge-atom"), [
      { x: 20, y: 180, width: 940, outOfFlow: false },
      { x: 1700, y: 180, width: 100, outOfFlow: false },
    ]);
  });

  it("keeps a visually-hidden label far from the line a line of its own, out of the flow", () => {
    assert.deepEqual(linesOf("sr"), [
      { x: 20, y: 80, width: 300, outOfFlow: false },
      { x: -9980, y: 100, width: 1, outOfFlow: true },
      { x: 20, y: 100, width: 120, outOfFlow: false },
    ]);
  });
});

const LINE = 15.4;
const y = (page: number, slot: number) => (page - 1) * 800 + 48 + slot * LINE;

function base(): Snapshot {
  // A real corpus snapshot for its meta and two overflow-connected pages; blocks and lines replaced.
  const snapshot = structuredClone(loadCorpus().find((entry) => entry.name === "widow-trigger")!.snapshot);
  snapshot.blocks = [];
  snapshot.textLines = [];
  return snapshot;
}

function record(snapshot: Snapshot, nodeKey: string, over: Partial<BlockRecord> & { page: number }): BlockRecord {
  const template = structuredClone(loadCorpus().find((entry) => entry.name === "widow-trigger")!.snapshot.blocks[0]!);
  const block: BlockRecord = {
    ...template, nodeKey, sid: `s-${nodeKey.split(":")[0]}`, blockSignature: `signature of ${nodeKey}`, lines: [],
    fragmentIndex: 0, fragmentCount: 1, tag: "p", ...over,
    box: { x: 48, y: y(over.page, 0), width: 399, height: 9 * LINE },
    effectiveStyle: { ...template.effectiveStyle, widows: 2, orphans: 2, textAlign: "start", ...over.effectiveStyle },
  };
  snapshot.blocks.push(block);
  return block;
}

/** A line at a slot; `outOfFlow` lines are a visually-hidden label's, ten thousand pixels left. */
function lineOf(snapshot: Snapshot, block: BlockRecord, page: number, slot: number, width: number, outOfFlow = false): TextLine {
  const index = block.lines!.length;
  const x = outOfFlow ? -9952 : 48;
  const line: TextLine = {
    blockKey: block.nodeKey, index, box: { x, y: y(page, slot), width, height: 14 }, visible: true, ownText: true, width, wordBoxes: null,
    ...(outOfFlow ? { outOfFlow: true } : {}),
  };
  block.lines!.push(index);
  snapshot.textLines.push(line);
  return line;
}

function findings(snapshot: Snapshot): string[] {
  return runDocument(
    { path: "doc.html", snapshot, infrastructure: [] },
    { failOn: "never", activeRules: [widow, orphan, shortLastLine], optionsByRule: {}, coverageFloors: {} },
  ).report.findings.map((finding) => `${finding.ruleId} ${finding.target.nodeKey}`);
}

/**
 * A paragraph split `head` + `tail` over two pages; `label` adds a hidden label's two lines, level
 * with and below the last line of that fragment.
 */
function split(head: number, tail: number, label: "head" | "tail" | null): Snapshot {
  const snapshot = base();
  const first = record(snapshot, "p:0", { page: 1, fragmentIndex: 0, fragmentCount: 2 });
  for (let slot = 0; slot < head; slot += 1) lineOf(snapshot, first, 1, slot, 300);
  if (label === "head") { lineOf(snapshot, first, 1, head - 1, 30, true); lineOf(snapshot, first, 1, head, 12, true); }
  const second = record(snapshot, "p:1", { page: 2, fragmentIndex: 1, fragmentCount: 2 });
  for (let slot = 0; slot < tail; slot += 1) lineOf(snapshot, second, 2, slot, 300);
  if (label === "tail") { lineOf(snapshot, second, 2, tail - 1, 30, true); lineOf(snapshot, second, 2, tail, 12, true); }
  return snapshot;
}

describe("a line out of the flow is no line of the paragraph", () => {
  it("still reports a one-line widow that ends with a visually-hidden label", () => {
    assert.deepEqual(findings(split(8, 1, null)), ["layout/widow p:1"], "the premise: the split is a widow");
    assert.deepEqual(findings(split(8, 1, "tail")), ["layout/widow p:1"]);
  });

  it("still reports a one-line orphan that ends with a visually-hidden label", () => {
    assert.deepEqual(findings(split(1, 8, null)), ["layout/orphan p:0"], "the premise: the split is an orphan");
    assert.deepEqual(findings(split(1, 8, "head")), ["layout/orphan p:0"]);
  });

  it("gives type/excessive-word-spacing no out-of-flow line to judge", () => {
    const snapshot = split(8, 1, "head");
    for (const containers of [true, false]) {
      const lines = lineOwnership(snapshot, { containers })(snapshot.blocks[0]!).lines;
      assert.equal(lines.length, 8, `containers: ${containers}`);
      assert.equal(lines.some((entry) => entry.line.outOfFlow === true), false, `containers: ${containers}`);
    }
  });

  it("does not take a hidden label's last word for the paragraph's closing line, and keeps a real runt", () => {
    const paragraph = (closing: number, hidden: boolean) => {
      const snapshot = base();
      const block = record(snapshot, "p", { page: 1 });
      lineOf(snapshot, block, 1, 0, 300);
      lineOf(snapshot, block, 1, 1, closing);
      if (hidden) { lineOf(snapshot, block, 1, 1, 40, true); lineOf(snapshot, block, 1, 2, 12, true); }
      return snapshot;
    };
    assert.deepEqual(findings(paragraph(280, false)), [], "the premise: a full closing line");
    assert.deepEqual(findings(paragraph(280, true)), []);
    assert.deepEqual(findings(paragraph(12, true)), ["type/short-last-line p"], "a real runt is still reported");
  });

  it("makes no candidate of a one-line paragraph with a visually-hidden label", () => {
    const snapshot = base();
    const block = record(snapshot, "p", { page: 1 });
    lineOf(snapshot, block, 1, 0, 300);
    lineOf(snapshot, block, 1, 0, 40, true);
    lineOf(snapshot, block, 1, 1, 12, true);
    const report = runDocument({ path: "doc.html", snapshot, infrastructure: [] },
      { failOn: "never", activeRules: [shortLastLine], optionsByRule: {}, coverageFloors: {} }).report;
    assert.equal(report.coverage["type/short-last-line"]?.candidates, 0);
  });
});
