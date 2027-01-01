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
 * every text on it is; and the rules that count a paragraph's lines (`lineOwnership` in containers
 * mode, so widow and orphan, and short-last-line) pass over a line out of the flow.
 * type/excessive-word-spacing judges one where it printed on the page (re-audit six).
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
import { excessiveWordSpacing } from "../../src/rules/type/excessive-word-spacing.ts";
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
      `<span style="display: inline-block" data-test-box="1700 180 100 20">lost tail</span></p>` +
      // Two positioned rectangles AHEAD of the text in flow in document order, then a tail Paged.js
      // left in the overflow column on that baseline, 889 px past the second (sixth audit round).
      `<p data-bl-sid="ahead" data-test-box="20 220 300 20"><span style="display: inline; position: absolute" data-test-box="100 220 20 20">a</span>` +
      `<span style="display: inline; position: absolute" data-test-box="900 220 50 20">note</span>` +
      `<span style="display: inline" data-test-box="1839 220 100 20">lost tail</span></p>`,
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

  it("forms the lines in flow first: positioned text ahead of a tail never bridges it to the page", () => {
    // Red before: the two positioned rectangles formed a line 100..950 in document order, the tail
    // 889 px further joined it, and one line 100..1939 touching the page hid the lost tail.
    assert.deepEqual(linesOf("ahead"), [
      { x: 100, y: 220, width: 850, outOfFlow: true },
      { x: 1839, y: 220, width: 100, outOfFlow: false },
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

describe("a raised or smaller inline joins the line it overlaps", () => {
  // Boxes as Blink gives them: the block's own text is 14 px high, and raised or smaller text has a top edge
  // of its own. Read by top edges alone, one printed line was two and a one-line widow was none. The fake
  // tree inherits no style, so text without a font here has the block's.
  const inline = (box: string, text: string, style = "") => `<span style="display: inline; ${style}" data-test-box="${box}">${text}</span>`;
  const collect = (content: string) => {
    const raw = evaluatePayload<RawSnapshot>(SNAPSHOT_SOURCE, pagedDocument([pagedPage({
      pageBox: [0, 0, 500, 700], contentBox: [20, 20, 460, 660],
      content: `<p data-bl-sid="p" style="text-align: justify" data-test-box="20 20 300 100">${content}</p>`,
    })]));
    return raw.textLines.map((line) => ({ y: line.box.y, height: line.box.height, right: line.box.x + line.box.width, words: line.wordBoxes!.map((word) => word.text) }));
  };
  const before = inline("20 20 60 14", "20 m");
  const after = inline("86 20 60 14", "alone");
  const joined = (word: string) => [{ y: 20, height: 14, right: 146, words: ["20", "m", word, "alone"] }];

  it("as the browser sets sup, as normalize.css does, and for sub, code and another font", () => {
    for (const [name, box, style] of [
      ["sup", "80 16 5 11", "vertical-align: super; font-size: 10px"],
      ["normalize.css sup", "80 17 5 10", "font-size: 9px; position: relative; top: -4.5px; vertical-align: baseline"],
      ["raised in the same size", "80 15 5 14", "position: relative; top: -5px"],
      ["sub", "80 25 5 11", "vertical-align: sub; font-size: 10px"],
      ["small code", "80 22.5 5 11", "font-size: 10px; font-family: monospace"],
      ["code in the same size", "80 21 5 13", "font-family: monospace"],
    ]) assert.deepEqual(collect(before + inline(box!, "2", style) + after), joined("2"), name);
  });

  it("with the element between the two marked, not the text's own parent", () => {
    assert.deepEqual(collect(`${before}<sup style="display: inline; vertical-align: super">${inline("80 16 5 14", "2")}</sup>${after}`), joined("2"));
  });

  it("and a line of its own stays one: small text on the next line, a paragraph set in small text, a block in it", () => {
    const small = "font-size: 10px";
    assert.deepEqual(collect(before + inline("20 31 60 11", "small", small)).map((line) => line.y), [20, 31], "3 px over the line above, of 11");
    assert.deepEqual(collect(inline("20 20 60 11", "one", small) + inline("20 32 60 11", "two", small)).map((line) => [line.y, line.height]), [[20, 11], [32, 11]]);
    // A block has lines of its own, whatever its font: the case before this one, and not shifted.
    assert.deepEqual(collect(before + `<span style="display: block; ${small}" data-test-box="20 22 60 11">label</span>`).map((line) => line.y), [20, 22]);
  });

  it("and text in small type forms the line that a smaller note in it joins, in whichever order", () => {
    const text = inline("20 20 60 12", "small", "font-size: 10px"), note = inline("80 17 4 8", "1", "font-size: 7px; vertical-align: super");
    for (const content of [text + note, note + text]) assert.deepEqual(collect(content).map((line) => [line.y, line.height, line.right]), [[20, 12, 84]]);
  });

  it("and large text over two lines joins the one it stands on", () => {
    // Under a fixed line height a 40 px word covers the line above as well.
    const lines = collect(inline("20 20 300 14", "the line above") + inline("20 40 60 14", "see") + inline("84 12 80 46", "BIG", "font-size: 40px"));
    assert.deepEqual(lines.map((line) => [line.y, line.words.at(-1)]), [[20, "above"], [40, "BIG"]]);
  });

  it("and a badge finds its line among lines opened by shifted text", () => {
    const badge = `<span style="display: inline-block" data-test-box="80 16 30 20">${inline("84 19 20 14", "new")}</span>`;
    assert.deepEqual(collect(inline("20 20 60 11", "small", "font-size: 10px") + badge).map((line) => line.y), [20]);
  });
});

describe("lines of two author columns never join", () => {
  const inline = (box: string, text: string, style = "") => `<span style="display: inline; ${style}" data-test-box="${box}">${text}</span>`;
  /** The lines of a justified paragraph (id p) inside `around`, as [x, y, words], in the order they are recorded. */
  const collect = (around: string, lines: string, pageColumns = "", block = "") => {
    const page = pagedPage({
      pageBox: [0, 0, 500, 700], contentBox: [20, 20, 460, 660],
      content: `<div style="${around}" data-test-box="20 20 460 200"><p data-bl-sid="p" style="text-align: justify; ${block}" data-test-box="20 20 460 200">${lines}</p></div>`,
    }).replace('class="pagedjs_page_content"', `class="pagedjs_page_content" style="${pageColumns}"`);
    return evaluatePayload<RawSnapshot>(SNAPSHOT_SOURCE, pagedDocument([page])).textLines
      .map((line) => [line.box.x, line.box.y, line.wordBoxes!.map((word) => word.text).join(" ")]);
  };
  // Two columns of 220 px, 20 px apart, with two lines each; the right column begins level with the left one.
  const four = inline("20 20 220 14", "one") + inline("20 40 220 14", "two") + inline("260 20 220 14", "three") + inline("260 40 60 14", "four");
  const apart = [[20, 20, "one"], [20, 40, "two"], [260, 20, "three"], [260, 40, "four"]];
  const joined = [[20, 20, "one three"], [20, 40, "two four"]];

  it("however the columns are declared, and read one column after the other", () => {
    for (const columns of ["column-count: 2; column-gap: 20px", "column-width: 200px; column-gap: 20px", "column-count: 4; column-width: 220px; column-gap: 20px",
      "column-count: 2; font-size: 20px", "column-count: 2; column-gap: 4.35%"]) assert.deepEqual(collect(columns, four), apart, columns);
  });

  it("and text that is not in columns joins as before", () => {
    for (const columns of ["", "column-count: 1", "column-width: 300px; column-gap: 20px", "column-width: 225px; font-size: 20px", "display: flex; column-count: 2; column-gap: 20px"]) assert.deepEqual(collect(columns, four), joined, columns);
    assert.deepEqual(collect("column-count: 2; column-gap: 20px", four, "", "column-span: all"), joined, "a block across all columns");
  });

  it("the paginator's own columns are no author columns", () => {
    assert.deepEqual(collect("", four, "column-width: 200px; column-gap: 20px"), joined);
  });

  it("from right to left the first column is the right one", () => {
    assert.deepEqual(collect("column-count: 2; column-gap: 20px; direction: rtl", four), [apart[2], apart[3], apart[0], apart[1]]);
  });

  it("raised text and a badge join the line of their own column", () => {
    const sup = inline("480 16 5 11", "2", "vertical-align: super; font-size: 10px");
    const badge = `<span style="display: inline-block" data-test-box="330 18 30 20">${inline("332 21 20 14", "new")}</span>`;
    assert.deepEqual(collect("column-count: 2; column-gap: 20px", inline("20 20 220 14", "one") + inline("260 20 60 14", "three") + sup + badge),
      [[20, 20, "one"], [260, 20, "three new 2"]]);
  });

  it("a line of code too long for its column stays in the column it begins in", () => {
    assert.deepEqual(collect("column-count: 2; column-gap: 20px", inline("20 20 600 14", "long") + inline("20 40 60 14", "next") + inline("260 40 60 14", "right")),
      [[20, 20, "long"], [20, 40, "next"], [260, 40, "right"]]);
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

describe("word spacing judges a positioned line where it printed (sixth audit round)", () => {
  // A justified paragraph with a natural space of 4 px; a line of a positioned annotation, alone on
  // its line, with a 20 px gap (factor 5). 0.11.1 judged it; the out-of-flow filter that keeps such
  // a line out of a paragraph's line COUNT dropped it from the word spacing too.
  const paragraph = (annotationX: number) => {
    const snapshot = base();
    // The page boxes Snapshot 8 records: 500 x 800 px, stacked as the lines' slots are.
    snapshot.pages = snapshot.pages.map((page) => ({ ...page, pageBox: { x: 0, y: (page.pageNumber - 1) * 800, width: 500, height: 800 } }));
    const block = record(snapshot, "p", { page: 1, spaceWidth: 4, effectiveStyle: { textAlign: "justify" } as BlockRecord["effectiveStyle"] });
    const words = (x: number, gap: number) => [{ text: "one", x, y: 0, width: 30, height: 14 }, { text: "two", x: x + 30 + gap, y: 0, width: 30, height: 14 }];
    lineOf(snapshot, block, 1, 0, 300).wordBoxes = words(48, 4);
    const annotation = lineOf(snapshot, block, 1, 1, 80, true);
    annotation.box = { ...annotation.box, x: annotationX };
    annotation.wordBoxes = words(annotationX, 20);
    return snapshot;
  };
  const spacing = (snapshot: Snapshot) => runDocument({ path: "doc.html", snapshot, infrastructure: [] },
    { failOn: "never", activeRules: [excessiveWordSpacing], optionsByRule: {}, coverageFloors: {} }).report.findings.map((f) => f.ruleId);

  it("reports the gap of a positioned annotation printed on the page", () => {
    const snapshot = paragraph(120);
    assert.ok(snapshot.pages[0]?.pageBox, "the premise: the page box is recorded");
    assert.deepEqual(spacing(snapshot), ["type/excessive-word-spacing"]);
    // The fragmentation rules still count no such line.
    assert.equal(lineOwnership(snapshot, { containers: true })(snapshot.blocks[0]!).lines.length, 1);
    assert.equal(lineOwnership(snapshot, { containers: false })(snapshot.blocks[0]!).lines.length, 2);
  });

  it("judges no positioned line off the page, such as a visually-hidden label at left: -10000px", () => {
    assert.deepEqual(spacing(paragraph(-9952)), []);
  });
});
