/**
 * Nothing is judged that did not print on a page.
 *
 * THE DEFECT, MEASURED on breaklint 0.11.1 over ten shipped print documents (579 findings): 39
 * findings pointed at block records whose page-relative box lay entirely to the right of the page —
 * x 1839 to 2542 css px on a 793.69 px page — 37 `layout/orphan` and 2 `layout/unbreakable-block-too-tall`
 * ERRORS, and 34 `layout/widow` findings sat on the printed copies of the same cells. Paged.js had
 * laid a tall `break-inside: avoid` figure into the overflow column beside the page, printed it on
 * the following pages, and not removed the copy; the collector recorded the copy as fragment 0.
 *
 * The snapshots below repeat that geometry, rounded from the measured report: a 793.69 x 1122.52 px
 * page with a 994.02 px content box, the copy one column pitch to the right, a figure that printed
 * 685.86 + 352.7 px over two pages, and table cells of one line each. They are run through the
 * engine with the default configuration, which is the path the CLI and the API take.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { exitCodeFor, runDocument } from "../../src/core/engine.ts";
import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import { NON_APPLICABLE_ENV_IDS, SNAPSHOT_SCHEMA_VERSION, TOOL_CAPABILITY_ENV_IDS } from "../../src/core/enums.ts";
import type { BlockRecord, Box, PageRecord, Snapshot, SvgRecord, TextLine, TextRun } from "../../src/core/types.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { judgePrint, judgeTableFragment, pagePlacement, printedFigureBodyFragments, printedTableFragments, settlePlacement } from "../../src/rules/placement.ts";
import { declined, targetEvaluation } from "../../src/rules/shared.ts";
import { defineRule } from "../../src/core/rule.ts";
import { listingItsLines, loadCorpus } from "../fixtures/corpus.ts";

const PAGE_W = 793.69;
const PAGE_H = 1122.52;
const STRIDE = PAGE_H;
/** Where the measured copies sat: content left plus one column pitch. */
const RESIDUE_X = 1838.53;
const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const top = (page: number) => (page - 1) * STRIDE;

function page(n: number, over: Partial<PageRecord> = {}): PageRecord {
  return {
    pageNumber: n, nodeKey: `pg${n}`, epoch: 0, blank: false, isLast: false,
    pageBox: box(0, top(n), PAGE_W, PAGE_H),
    contentBox: box(44.84, top(n) + 52.91, 704, 994.02),
    marginBoxes: [],
    incomingBreakCause: n === 1
      ? { kind: "document-start", determinedBy: "document-boundary", cascadeHint: null }
      : { kind: "overflow", determinedBy: "break-token", cascadeHint: null },
    outgoingBreakCause: { kind: "overflow", determinedBy: "break-token", cascadeHint: null },
    fill: { vertical: 0.9, topGap: 0.02, net: 0.7, area: 1 },
    firstSemanticBlockKey: `sig:page${n}`,
    notMeasured: [],
    ...over,
  };
}

function block(sid: string, fragmentIndex: number, fragmentCount: number, pageNumber: number, at: Box, over: Partial<BlockRecord> = {}): BlockRecord {
  return {
    nodeKey: `bl:${sid}:${fragmentIndex}`, sid, authorId: null, blockSignature: `signature of ${sid}`,
    fragmentIndex, fragmentCount, page: pageNumber, box: at, tag: "td", classList: [], lineHeight: 20, spaceWidth: 4,
    effectiveStyle: {
      breakInside: "auto", breakBefore: "auto", breakAfter: "auto", columns: "auto", writingMode: "horizontal-tb",
      visibility: "visible", widows: 2, orphans: 2, textAlign: "left", wordSpacing: "normal",
      fontFamily: "serif", fontSize: 16, lineHeight: 20, lang: "en",
    },
    display: "table-cell", marginCopies: 0, float: "none", position: "static", boundaryHyphen: false,
    // What the Snapshot 8 collector records for an element the browser paints. Without it the
    // record's paint is unknown and it witnesses nothing unless a line or ink shows paint.
    painted: true,
    lines: [0],
    ...over,
  };
}

function line(of: BlockRecord): TextLine {
  return { blockKey: of.nodeKey, index: 0, box: box(of.box.x + 6, of.box.y + 6, of.box.width - 12, 20), visible: true, ownText: true, width: of.box.width - 12, wordBoxes: null };
}

/**
 * An SVG whose one label overhangs its viewport by 40 px, clipped: a `svg/text-overflows-viewport`
 * finding wherever it is judged. `sid` is the label's source id, which a copy shares with the SVG
 * that printed.
 */
function chart(nodeKey: string, pageNumber: number, x: number, sid: string): SvgRecord {
  const y = top(pageNumber) + 60;
  const ink = (count: number) => ({ count, maskHash: `h${count}` });
  return {
    nodeKey, page: pageNumber, sourceKey: "svgsig:chart", measurable: true, viewportScreen: box(x, y, 300, 200),
    overflow: "hidden", textTargetCount: 1, textTargetsCapped: false, unreadableTargets: 0, unsupportedTargets: 0,
    notRenderedTargets: 0,
    texts: [{
      targetKey: `bt-${sid}`, svgTextKey: `svg:svgsig:chart|id:${sid}`, sourceAddressKey: sid,
      boxScreen: box(x + 260, y + 60, 80, 12), clipState: "none", ambiguityGroupSize: 1,
      ink: { T: { ...ink(100), intersectShapes: 0, missingInFull: 0 }, T0: ink(100) },
    }],
    shapes: [{ boxScreen: box(x + 12, y + 12, 200, 120), strokeWidth: 2 }], paths: [],
    inkPasses: { E: ink(0), S: ink(9000), F: ink(11100) }, inkCollected: true, inkStable: true,
  };
}

function snapshot(pages: PageRecord[], blocks: BlockRecord[], textLines: TextLine[] = blocks.filter((b) => b.tag === "td").map(line), svg: SvgRecord[] = []): Snapshot {
  return listingItsLines({
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    meta: {
      renderer: null, browserVersion: "", layoutSource: { engine: "pagedjs", version: "0.4.3" }, platform: "", locale: "en-US", inputIdentity: null,
      freezeSignature: "fixture", freezeRetries: 0, epochCount: 1, interventions: [],
    },
    source: {
      map: {}, parser: "fixture", complete: true, injectedAttribute: "data-bl-sid", collisionChecked: true,
      input: { identityStatus: "unknown", rawBytesSha256: null, byteLength: null, encoding: null, complete: false },
      provenance: {
        binding: "unavailable", copyIntegrity: "unavailable", sourceRole: "unknown",
        producerId: null, receiptHash: null, diagnostics: ["fixture has no source-bound provenance"],
      },
    },
    pages, blocks, textLines, textRuns: [], svg, uriRefs: [], resources: [], notMeasured: [],
  });
}

const AVOID = { breakInside: "avoid" } as const;
const figureStyle = (b: BlockRecord): BlockRecord => ({ ...b, tag: "figure", display: "block", lines: null, effectiveStyle: { ...b.effectiveStyle, ...AVOID } });

/**
 * Complication: every off-page record HAS a printed twin, and the twin is what makes two of the
 * three false findings — the figure's summed height counts the copy, and the printed cell is judged
 * as the continuation of its copy. Excluding the copies from the candidate set alone leaves both.
 */
function residueDocument(pageBox = true): Snapshot {
  const pages = [page(1), page(2), page(3, { isLast: true })].map((p) => (pageBox ? p : (({ pageBox: _, ...rest }) => rest)(p) as PageRecord));
  const heading = { ...block("s-h", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)), tag: "h2", display: "block" };
  const figure = [
    figureStyle(block("s-fig", 0, 3, 1, box(RESIDUE_X, top(1) + 52.91, 704, 961.45))),
    figureStyle(block("s-fig", 1, 3, 2, box(44.84, top(2) + 52.91, 704, 685.86))),
    figureStyle(block("s-fig", 2, 3, 3, box(44.84, top(3) + 52.91, 704, 352.7))),
  ];
  const cells = ["s-c1", "s-c2"].flatMap((sid, i) => [
    block(sid, 0, 2, 1, box(RESIDUE_X + i * 102.78, top(1) + 797.95, 102.78, 41.09)),
    block(sid, 1, 2, 3, box(44.84 + i * 101.11, top(3) + 112.1, 101.11, 41.09)),
  ]);
  return snapshot(pages, [heading, ...figure, ...cells]);
}

/**
 * Complication: the off-page records have NO printed twin — Paged.js stopped and the content is on
 * no page. Dropping them would turn a document that lost a figure into a clean run.
 */
function lostDocument(): Snapshot {
  const figure = figureStyle(block("s-lost", 0, 1, 2, box(RESIDUE_X, top(2) + 52.91, 704, 900)));
  const cell = [
    block("s-lc", 0, 2, 2, box(RESIDUE_X, top(2) + 797.95, 102.78, 41.09)),
    block("s-lc", 1, 2, 2, box(RESIDUE_X + 1816, top(2) + 52.91, 102.78, 41.09)),
  ];
  const prose = { ...block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)), tag: "p", display: "block" };
  return snapshot([page(1), page(2, { isLast: true })], [prose, figure, ...cell]);
}

function run(snap: Snapshot) {
  const config = resolveConfig({ file: {}, cli: {} });
  return runDocument(
    { path: "overflow-residue.html", snapshot: snap, infrastructure: [] },
    { failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config) },
  ).report;
}

const offPage = (finding: { target: { renderBox?: { x: number; width: number; pageWidth: number } } }) =>
  finding.target.renderBox !== undefined &&
  (finding.target.renderBox.x > finding.target.renderBox.pageWidth || finding.target.renderBox.x + finding.target.renderBox.width < 0);

describe("targets outside their page", () => {
  it("classifies the measured geometry: copies with a printed twin are residue, the rest is on the page", () => {
    const snap = residueDocument();
    const placement = pagePlacement(snap);
    assert.deepEqual(
      snap.blocks.map((b) => `${b.nodeKey}=${placement.of(b)}`),
      ["bl:s-h:0=page", "bl:s-fig:0=overflow-residue", "bl:s-fig:1=page", "bl:s-fig:2=page",
        "bl:s-c1:0=overflow-residue", "bl:s-c1:1=page", "bl:s-c2:0=overflow-residue", "bl:s-c2:1=page"],
    );
    // The printed chain renumbers the twins: the printed cell is the cell's only fragment.
    assert.deepEqual(placement.chain(snap.blocks[5]!), { index: 0, count: 1 });
    assert.deepEqual(placement.chain(snap.blocks[2]!), { index: 0, count: 2 });
  });

  it("reports no finding on a copy beside the page; the figure's true error moves to its printed fragment", () => {
    // The figure printed 685.86 + 352.7 = 1038.56 px against a 994.02 px content box after Paged.js
    // moved it: 0.11.1 reported it (on the copy, with the copy's height summed in). The error stays,
    // on the printed fragment and with the printed height. The copied cells report nothing.
    const report = run(residueDocument());
    assert.deepEqual(report.findings.map((f) => `${f.ruleId}@${f.target.nodeKey}`), ["layout/unbreakable-block-too-tall@bl:s-fig:1"]);
    assert.equal(report.findings.filter(offPage).length, 0);
    assert.equal(report.findings[0]!.page, 2);
    assert.notEqual(report.verdict, "clean");
  });

  it("excludes every copy from every rule with rule/overflow-residue, outside coverage", () => {
    const report = run(residueDocument());
    const copies = new Set(["bl:s-fig:0", "bl:s-c1:0", "bl:s-c2:0"]);
    const rows = report.evaluations.filter((e) => copies.has(e.targetRef.nodeKey));
    assert.ok(rows.length >= 6, `only ${rows.length} rows on the copies`);
    for (const row of rows) {
      assert.equal(row.status, "excluded", `${row.ruleId} ${row.targetRef.nodeKey}`);
      assert.equal(row.reason, "rule/overflow-residue");
      assert.equal(row.countsTowardCoverage, false);
      const printed = row.targetRef.nodeKey === "bl:s-fig:0" ? 2 : 1;
      assert.deepEqual(row.measurements.map((m) => [m.name, m.value]), [["target-on-page", false], ["printed-fragments-of-element", printed]]);
    }
    // No rule measured or declined a copy: the coverage base holds printed targets only. Declines
    // the engine takes out of the base (a capability of the build, a question that does not arise)
    // are left out here the same way.
    const outsideBase = new Set<string>([...TOOL_CAPABILITY_ENV_IDS, ...NON_APPLICABLE_ENV_IDS]);
    for (const [ruleId, coverage] of Object.entries(report.coverage)) {
      const counted = report.evaluations.filter((e) => e.ruleId === ruleId && e.status !== "excluded" && e.countsTowardCoverage !== false
        && !(e.status === "not-measured" && e.reason !== null && outsideBase.has(e.reason)))
        .reduce((n, e) => n + (e.targetCount ?? 1), 0);
      assert.equal(coverage.candidates, counted, ruleId);
    }
    assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/target-outside-page"), []);
  });

  it("judges the printed figure on its printed fragments only", () => {
    const report = run(residueDocument());
    const judged = report.evaluations.filter((e) => e.ruleId === "layout/unbreakable-block-too-tall" && e.targetRef.sid === "s-fig");
    assert.deepEqual(judged.map((e) => `${e.targetRef.nodeKey}:${e.status}:${e.reason}`), [
      "bl:s-fig:0:excluded:rule/overflow-residue",
      "bl:s-fig:1:measured:null",
      "bl:s-fig:2:not-applicable:rule/non-initial-fragment",
    ]);
    // Two printed fragments after a copy: their sum — not the first one's box alone (685.86 px, a
    // true error lost), and not 2000.01 px with the copy counted in.
    assert.ok(Math.abs((judged[1]!.measurements[0]!.value as number) - 1038.56) < 1e-6, String(judged[1]!.measurements[0]!.value));
    // The printed cells open their element: no widow candidate, no orphan candidate.
    for (const ruleId of ["layout/widow", "layout/orphan"]) {
      const printed = report.evaluations.filter((e) => e.ruleId === ruleId && /^bl:s-c\d:1$/u.test(e.targetRef.nodeKey));
      assert.deepEqual(printed, [], `${ruleId} judged a printed cell as a fragment of its copy`);
    }
  });

  it("does not sum a copy into an in-page figure whose copy sits BETWEEN its printed fragments", () => {
    // Complication: the judged fragment is on the page, so excluding off-page TARGETS alone leaves
    // the copy inside the sum (600 + 961.45 + 300 = 1861.45 px against 994.02, three fragments).
    const blocks = [
      figureStyle(block("s-mid", 0, 3, 1, box(44.84, top(1) + 400, 704, 600))),
      figureStyle(block("s-mid", 1, 3, 1, box(RESIDUE_X, top(1) + 52.91, 704, 961.45))),
      figureStyle(block("s-mid", 2, 3, 2, box(44.84, top(2) + 52.91, 704, 300))),
    ];
    const snap = snapshot([page(1), page(2, { isLast: true })], blocks);
    assert.deepEqual(pagePlacement(snap).chain(blocks[2]!), { index: 1, count: 2 });
    const report = run(snap);
    assert.deepEqual(report.findings.map((f) => `${f.ruleId}@${f.target.nodeKey}`), []);
    const judged = report.evaluations.find((e) => e.ruleId === "layout/unbreakable-block-too-tall" && e.status === "measured");
    // The two printed fragments are summed (600 + 300), the copy is not.
    assert.deepEqual([judged?.targetRef.nodeKey, judged?.measurements[0]?.value], ["bl:s-mid:0", 900]);
  });

  it("declines a target nothing of which printed, counted against coverage — never a clean run", () => {
    const report = run(lostDocument());
    assert.deepEqual(report.findings.map((f) => `${f.ruleId}@${f.target.nodeKey}`), []);
    const outside = report.evaluations.filter((e) => e.reason === "env/target-outside-page");
    assert.deepEqual(outside.map((e) => `${e.ruleId}@${e.targetRef.nodeKey}:${e.status}`).sort(), [
      "layout/hyphen-across-page@bl:s-lc:0:not-measured",
      "layout/orphan@bl:s-lc:0:not-measured",
      "layout/unbreakable-block-too-tall@bl:s-lost:0:not-measured",
      "layout/widow@bl:s-lc:1:not-measured",
    ]);
    for (const row of outside) assert.deepEqual(row.measurements.map((m) => [m.name, m.value]), [["target-on-page", false], ["printed-fragments-of-element", 0]]);
    const tall = report.coverage["layout/unbreakable-block-too-tall"]!;
    assert.deepEqual([tall.candidates, tall.measured, tall.ok], [1, 0, false]);
    assert.ok(report.notMeasured.some((n) => n.ruleId === "layout/unbreakable-block-too-tall" && n.reason === "env/target-outside-page" && n.count === 1));
    assert.equal(report.verdict, "insufficient-coverage");
    // The cell printed on no page: the document-level decline decides, before any floor. The figure
    // records no ink of its own here (no line, no `paint`): it is declined rule by rule, and only
    // content with ink evidence is claimed lost.
    assert.equal(report.exitReason, "env/content-not-printed");
    assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/content-not-printed").map((n) => `${n.scope}:${n.ruleId}:${n.count}`), ["document:null:2"]);
  });

  it("withdraws a decline a rule had counted on a copy", () => {
    const snap = residueDocument();
    // A multi-column copy: the orphan rule declines it with env/multicolumn and counts it.
    const copy = snap.blocks[4]!;
    copy.effectiveStyle = { ...copy.effectiveStyle, columns: "2" };
    const report = run(snap);
    const orphan = report.coverage["layout/orphan"]!;
    assert.deepEqual(orphan.notMeasured, []);
    // The one orphan candidate left is the printed figure's first printed fragment.
    assert.deepEqual([orphan.candidates, orphan.measured], [1, 1]);
    assert.equal(report.evaluations.find((e) => e.ruleId === "layout/orphan" && e.targetRef.nodeKey === copy.nodeKey)?.reason, "rule/overflow-residue");
  });

  it("settles SVG text the same way: a copy is excluded, an SVG on no page is declined", () => {
    const base = residueDocument();
    const printedChart = chart("svg:printed", 2, 44.84, "s-label");
    // Control: the printed chart's overhang is a finding, so the rule is live on this geometry.
    const control = run(snapshot(base.pages, base.blocks, base.textLines, [printedChart]));
    const tall = "layout/unbreakable-block-too-tall@bl:s-fig:1";
    assert.deepEqual(control.findings.map((f) => `${f.ruleId}@${f.target.nodeKey}`), [tall, "svg/text-overflows-viewport@svg:printed"]);

    const withCopy = run(snapshot(base.pages, base.blocks, base.textLines, [chart("svg:copy", 1, RESIDUE_X, "s-label"), printedChart]));
    assert.deepEqual(withCopy.findings.map((f) => `${f.ruleId}@${f.target.nodeKey}`), [tall, "svg/text-overflows-viewport@svg:printed"]);
    const copyRows = withCopy.evaluations.filter((e) => e.targetRef.nodeKey === "svg:copy");
    assert.deepEqual(copyRows.map((e) => `${e.status}:${e.reason}`), ["excluded:rule/overflow-residue"]);
    assert.deepEqual(withCopy.coverage["svg/text-overflows-viewport"]!.candidates, 1);

    const lost = run(snapshot(base.pages, base.blocks, base.textLines, [chart("svg:lost", 1, RESIDUE_X, "s-only")]));
    assert.deepEqual(lost.findings.map((f) => f.ruleId), ["layout/unbreakable-block-too-tall"]);
    assert.deepEqual(lost.notMeasured.filter((n) => n.reason === "env/target-outside-page").map((n) => [n.ruleId, n.scope, n.count]),
      [["svg/text-overflows-viewport", "svgText", 1]]);
    assert.equal(lost.verdict, "insufficient-coverage");
  });

  it("keeps a block that bleeds past the page edge on the page", () => {
    const snap = residueDocument();
    snap.blocks[0] = { ...snap.blocks[0]!, box: box(-30, top(1) + 52.91, 40, 40) };
    snap.blocks[3] = { ...snap.blocks[3]!, box: box(PAGE_W - 10, top(3) + 52.91, 704, 352.7) };
    const placement = pagePlacement(snap);
    assert.equal(placement.of(snap.blocks[0]!), "page");
    assert.equal(placement.of(snap.blocks[3]!), "page");
  });

  it("decides nothing on a page without a recorded page box (legacy snapshot)", () => {
    const snap = residueDocument(false);
    assert.deepEqual(pagePlacement(snap).offPage, []);
  });
});

/**
 * The rules that read the page around a target, or key a source-level fact to one of its records,
 * read the PRINTED records only: a copy beside the page is neither the record a text run or a
 * reference belongs to, nor content after a heading, nor a fragment of a table or of a page's flow.
 * Each case is built so that the copy, left in, changes the verdict; the control is the same
 * document with the copy removed.
 */
describe("rules read the printed records, not the copies beside the page", () => {
  const judgeWith = (snap: Snapshot, id: string) => runDocument({ path: "residue.html", snapshot: snap, infrastructure: [] },
    { activeRules: [RULES_BY_ID.get(id)!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const PAINT = { decoration: ["background-color" as const, "border-left" as const], inkElements: 0 };
  /** A paragraph Paged.js moved whole from page 1 to page 2, its copy left beside page 1 and recorded first. */
  const moved = (sid: string) => [
    prose(block(sid, 0, 2, 1, box(RESIDUE_X, top(1) + 600, 704, 60))),
    prose(block(sid, 1, 2, 2, box(44.84, top(2) + 52.91, 704, 60))),
  ];
  const textRun = (blockKey: string, text: string): TextRun =>
    ({ blockKey, text, nodeType: "#text", ancestorTags: ["p", "body"], lang: "de", excluded: false });

  it("judges the text of a moved paragraph on its printed record when its runs are keyed to the copy", () => {
    for (const [id, text] of [["type/straight-quotes", 'Er sagte "ja".'], ["type/spaced-hyphen", "Der Bahnhof - direkt am Fluss - wurde saniert."]] as const) {
      const blocks = moved("s-moved");
      const snap = snapshot([page(1), page(2, { isLast: true })], blocks, blocks.map(line));
      // As assembleSnapshot keys them: to the first record of the sid, which is the copy.
      snap.textRuns = [textRun("bl:s-moved:0", text)];
      const report = judgeWith(snap, id);
      assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-moved:1@2"], id);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [1, 1], id);
    }
  });

  it("judges a reference in a moved paragraph on its printed record", () => {
    const blocks = moved("s-ref");
    const snap = snapshot([page(1), page(2, { isLast: true })], blocks, blocks.map(line));
    snap.figureIndex = { complete: true, ids: {}, namedAnchors: {}, figures: [],
      referenceBlocks: [{ sid: "s-ref", references: [{ href: "#plot", targetId: "plot" }] }] };
    const report = judgeWith(snap, "figure/dangling-reference");
    assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-ref:1@2"]);
  });

  it("judges a moved caption on its printed record, not as two captions", () => {
    const captions = moved("s-caption").map((b) => ({ ...b, tag: "figcaption" }));
    const snap = snapshot([page(1), page(2, { isLast: true })], captions, captions.map(line));
    snap.figureIndex = { complete: true, ids: { plot: 1, caption: 1 }, referenceBlocks: [], figures: [{ sid: "s-plot", captionSids: ["s-caption"],
      body: { tag: "img", identity: "authored-image" }, bodyFragments: [{ page: 1, box: box(60, top(1) + 100, 100, 60), visible: true, identity: "authored-image" }] }] };
    const report = judgeWith(snap, "figure/caption-separated");
    assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-caption:1@2"]);
  });

  /**
   * A figure Paged.js moved whole from page 1 to page 2, image and caption together; `copy` adds the
   * image copy it left beside page 1, recorded as a body fragment like the printed one. `candidates`
   * reads the body through `bodyCandidates` (a second, display:none alternative) instead of `body`.
   */
  function movedFigure(copy: boolean, candidates: boolean): Snapshot {
    const caption = { ...prose(block("s-cap", 0, 1, 2, box(44.84, top(2) + 300, 704, 24))), tag: "figcaption" };
    const snap = snapshot([page(1), page(2, { isLast: true })], [caption], [line(caption)]);
    const printed = { page: 2, box: box(60, top(2) + 60, 300, 200), visible: true, identity: "image:a" };
    const residue = { ...printed, page: 1, box: box(RESIDUE_X, top(1) + 600, 300, 200) };
    const hidden = { page: 2, box: box(0, 0, 0, 0), visible: false, nonRendered: true, identity: "image:b" };
    const bodyFragments = [...(copy ? [residue] : []), printed, ...(candidates ? [hidden] : [])];
    snap.figureIndex = { complete: true, ids: {}, referenceBlocks: [], figures: [{ sid: "s-fig", captionSids: ["s-cap"], captionPosition: "after",
      body: candidates ? null : { tag: "img", identity: "image:a" },
      ...(candidates ? { bodyCandidates: [{ tag: "img" as const, identity: "image:a" }, { tag: "img" as const, identity: "image:b" }] } : {}),
      bodyFragments }] };
    return snap;
  }

  it("judges a moved figure on its printed image, not on the image copy beside the page", () => {
    const id = "figure/caption-separated";
    for (const candidates of [false, true]) {
      const control = judgeWith(movedFigure(false, candidates), id);
      assert.deepEqual(control.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}:${e.status}`), ["bl:s-cap:0:measured"], `control, candidates=${candidates}`);
      const report = judgeWith(movedFigure(true, candidates), id);
      assert.deepEqual(report.notMeasured, [], `candidates=${candidates}`);
      assert.deepEqual(report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}:${e.status}`), ["bl:s-cap:0:measured"], `candidates=${candidates}`);
      assert.deepEqual(report.findings, [], `the image printed on the caption's page; candidates=${candidates}`);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [1, 1], `candidates=${candidates}`);
    }
  });

  /** A table whose header is not repeated on page 2; `copy` adds the page-2 fragment's copy beside page 1. */
  function table(copy: boolean): Snapshot {
    const cell = (sid: string, text: string, i: number, x: number, y: number) => ({ sid: `${sid}-${i}`, tag: sid === "head" ? "th" : "td", text,
      box: box(x + i * 180, y, 180, 24), visible: true, colSpan: 1, rowSpan: 1 });
    const row = (sid: string, words: string[], x: number, y: number) => ({ sid, cells: words.map((w, i) => cell(sid, w, i, x, y)) });
    const source = [row("head", ["Name", "Value"], 0, 0), row("row-a", ["Alpha", "1"], 0, 0), row("row-b", ["Beta", "2"], 0, 0)];
    const lead = { page: 1, flowReason: null, visible: true, box: box(44.84, top(1) + 900, 360, 48),
      rows: [row("head", ["Name", "Value"], 44.84, top(1) + 900), row("row-a", ["Alpha", "1"], 44.84, top(1) + 924)] };
    const residue = { page: 1, flowReason: null, visible: true, box: box(RESIDUE_X, top(1) + 52.91, 360, 24),
      rows: [row("row-b", ["Beta", "2"], RESIDUE_X, top(1) + 52.91)] };
    const continued = { page: 2, flowReason: null, visible: true, box: box(44.84, top(2) + 52.91, 360, 24),
      rows: [row("row-b", ["Beta", "2"], 44.84, top(2) + 52.91)] };
    const tableBlock = (n: number, pageNumber: number, at: Box) => ({ ...block("s-table", n, copy ? 3 : 2, pageNumber, at), tag: "table", display: "table", lines: null });
    const blocks = [tableBlock(0, 1, lead.box), ...(copy ? [tableBlock(1, 1, residue.box)] : []), tableBlock(copy ? 2 : 1, 2, continued.box)];
    const snap = snapshot([page(1), page(2, { isLast: true })], blocks, []);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-table", headerRowSids: ["head"], rows: source,
      fragments: copy ? [lead, residue, continued] : [lead, continued] }] };
    return snap;
  }

  it("reports a table whose continuation lacks its header although a copy of that continuation sits beside the page before", () => {
    const control = judgeWith(table(false), "layout/table-header-not-repeated");
    assert.deepEqual(control.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-table:1@2"]);
    const report = judgeWith(table(true), "layout/table-header-not-repeated");
    assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-table:2@2"]);
    assert.deepEqual(report.notMeasured, []);
    assert.equal(exitCodeFor(report.verdict), 1);
  });

  it("keys the lead fragment of a table to its printed record when the copy is recorded after it on the same page", () => {
    // table(true) records the copy of the page-2 fragment beside page 1 AFTER the lead's record, so
    // both share the key s-table:1. Taking the last record for that key would key the lead's
    // evaluation to the copy, and the copy's evaluation is settled as excluded: the lead, which
    // printed and was measured, would drop out of coverage.
    for (const id of ["layout/table-header-not-repeated", "layout/table-column-drift"]) {
      const report = judgeWith(table(true), id);
      const rows = report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}:${e.status}`);
      assert.deepEqual(rows, ["bl:s-table:0:measured", "bl:s-table:2:measured"], id);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [2, 2], id);
    }
  });

  /** A heading at the foot of page 1. `room` is what is left below it, in px; `after` is recorded below it on page 1. */
  function heading(room: number, after: BlockRecord[]): Snapshot {
    const bottom = top(1) + 52.91 + 994.02;
    const h = { ...block("s-h", 0, 1, 1, box(44.84, bottom - room - 30, 704, 30)), tag: "h2", display: "block", lineHeight: 30 };
    const next = prose(block("s-next", 0, 1, 2, box(44.84, top(2) + 52.91, 704, 60)));
    const blocks = [h, ...after, next];
    const p1 = page(1, { fill: { vertical: (bottom - room - top(1) - 52.91) / 994.02, topGap: 0, net: 0.5, area: 1 } });
    return snapshot([p1, page(2, { isLast: true })], blocks, blocks.filter((b) => b.lines !== null && b.lines.length > 0).map(line));
  }

  it("does not take a copy beside the page for content following a stranded heading", () => {
    // The copy of a paragraph that printed on page 2, recorded below the heading on page 1.
    const copy = prose(block("s-para", 0, 2, 1, box(RESIDUE_X, top(1) + 52.91 + 994.02 - 20, 704, 60)));
    const printed = prose(block("s-para", 1, 2, 2, box(44.84, top(2) + 120, 704, 60)));
    const control = judgeWith(heading(20, [printed]), "layout/heading-at-page-bottom");
    assert.deepEqual(control.findings.map((f) => f.target.nodeKey), ["bl:s-h:0"]);
    const report = judgeWith(heading(20, [copy, printed]), "layout/heading-at-page-bottom");
    assert.deepEqual(report.findings.map((f) => f.target.nodeKey), ["bl:s-h:0"]);
  });

  it("does not take an empty copy beside the page for a stub that strands a heading", () => {
    const stub = { ...block("s-box", 0, 2, 1, box(RESIDUE_X, top(1) + 52.91 + 994.02 - 200, 704, 20)), tag: "div", display: "block", lines: [], paint: PAINT };
    const printed = { ...block("s-box", 1, 2, 2, box(44.84, top(2) + 120, 704, 60)), tag: "div", display: "block", paint: PAINT };
    const report = judgeWith(heading(300, [stub, printed]), "layout/heading-at-page-bottom");
    assert.deepEqual(report.findings.map((f) => f.target.nodeKey), []);
    // Control: the same stub on the page strands the heading.
    const onPage = { ...stub, box: { ...stub.box, x: 44.84 } };
    assert.deepEqual(judgeWith(heading(300, [onPage, printed]), "layout/heading-at-page-bottom").findings.map((f) => f.target.nodeKey), ["bl:s-h:0"]);
  });

  it("reports a page holding only a continuation although a copy of the next page's opening block sits beside it", () => {
    // Page 2 holds the short tail of a paragraph begun on page 1; the next block printed whole on
    // page 3 and left its first-fragment copy beside page 2.
    const tail = [prose(block("s-tail", 0, 2, 1, box(44.84, top(1) + 52.91, 704, 980))), prose(block("s-tail", 1, 2, 2, box(44.84, top(2) + 52.91, 704, 40)))];
    const next = [prose(block("s-next", 0, 2, 2, box(RESIDUE_X, top(2) + 120, 704, 400))), prose(block("s-next", 1, 2, 3, box(44.84, top(3) + 52.91, 704, 400)))];
    const pages = [page(1), page(2, { fill: { vertical: 0.05, topGap: 0, net: 0.04, area: 1 } }), page(3, { isLast: true, fill: { vertical: 0.4, topGap: 0, net: 0.4, area: 1 } })];
    const blocks = [...tail, ...next];
    const report = judgeWith(snapshot(pages, blocks, blocks.map(line)), "layout/orphaned-continuation-page");
    assert.deepEqual(report.findings.map((f) => f.page), [2]);
  });

  it("reports an empty fragment of a split box that has no source id, by the collector's own chain", () => {
    const corpusTrigger = structuredClone(loadCorpus().find((entry) => entry.name === "empty-box-fragment-trigger")!.snapshot);
    for (const b of corpusTrigger.blocks) b.sid = null;
    const report = judgeWith(corpusTrigger, "layout/empty-box-fragment");
    assert.equal(report.findings.length, 1);
    assert.deepEqual([report.coverage["layout/empty-box-fragment"]!.candidates, report.coverage["layout/empty-box-fragment"]!.measured], [2, 2]);
  });

  it("recognises a copy beside the page without source ids, by the collector's fragment identity", () => {
    // --no-source-map: no sid, and the collector's node key carries the paginator's data-ref.
    const snap = residueDocument();
    for (const b of snap.blocks) {
      b.nodeKey = b.nodeKey.replace(/^bl:/u, "bl:ref:");
      b.sid = null;
    }
    snap.textLines = snap.blocks.filter((b) => b.tag === "td").map(line);
    const placement = pagePlacement(snap);
    assert.deepEqual(snap.blocks.map((b) => placement.of(b)),
      ["page", "overflow-residue", "page", "page", "overflow-residue", "page", "overflow-residue", "page"]);
    assert.deepEqual(placement.chain(snap.blocks[5]!), { index: 0, count: 1 });
    const report = run(snap);
    assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/target-outside-page"), []);
    assert.ok(!report.infrastructure.some((event) => event.kind === "checker-crashed"));
  });

  it("declines a decorated split box nothing of which printed, instead of crashing", () => {
    for (const sid of ["s-box", null]) {
      const records = [
        { ...block("s-box", 0, 2, 1, box(RESIDUE_X, top(1) + 900, 704, 40)), lines: [], paint: PAINT },
        { ...block("s-box", 1, 2, 1, box(RESIDUE_X, top(1) + 52.91, 704, 60)), paint: PAINT },
      ].map((b) => ({ ...b, tag: "div", display: "block", sid }));
      const prose1 = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
      const snap = snapshot([page(1, { isLast: true })], [prose1, ...records], [line(prose1), line(records[1]!)]);
      const report = run(snap);
      assert.deepEqual(report.infrastructure.filter((event) => event.kind === "checker-crashed").map((event) => event.detail), [], String(sid));
      const empty = report.coverage["layout/empty-box-fragment"]!;
      assert.deepEqual([empty.candidates, empty.measured], [2, 0], String(sid));
      assert.ok(report.notMeasured.some((n) => n.ruleId === "layout/empty-box-fragment" && n.reason === "env/target-outside-page" && n.count === 2), String(sid));
    }
  });

  it("withdraws the decline of a copy by its target, keeping the decline of the printed element", () => {
    const blocks = [prose(block("s-a", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 60))), ...moved("s-b")];
    const snap = snapshot([page(1), page(2, { isLast: true })], blocks, blocks.map(line));
    const reason = "env/figure-body-unsupported" as const;
    const row = (b: BlockRecord) => targetEvaluation({ ruleId: "figure/caption-separated", keyType: "block", nodeKey: b.nodeKey, sid: b.sid, status: "not-measured", reason });
    const decline = (b: BlockRecord) => declined({ scope: "block", ruleId: "figure/caption-separated", reason, target: { keyType: "block", nodeKey: b.nodeKey, sid: b.sid } });
    const settled = settlePlacement(RULES_BY_ID.get("figure/caption-separated")!, {
      findings: [], candidates: 2, measured: 0, notMeasured: [decline(blocks[0]!), decline(blocks[1]!)], evaluations: [row(blocks[0]!), row(blocks[1]!)],
    }, snap);
    assert.deepEqual(settled.notMeasured.map((n) => [n.target?.nodeKey, n.count]), [["bl:s-a:0", 1]]);
  });

  it("says of a target that is not visible on its page that it is not, and of no other", () => {
    const at = (n: number) => box(44.84, top(1) + 52.91 + n * 70, 704, 60);
    const style = (visibility: string) => ({ ...block("s", 0, 1, 1, at(0)).effectiveStyle, visibility });
    const make = (sid: string, n: number, over: Partial<BlockRecord> = {}) => prose(block(sid, 0, 1, 1, at(n), over));
    const shown = make("s-shown", 0);
    // The collector's words for opacity: 0 on it or around it, visibility: hidden, and an author's clip.
    const faded = make("s-faded", 1, { painted: false }), hidden = make("s-hidden", 2, { effectiveStyle: style("hidden") }), clipped = make("s-clipped", 3, { clipped: true });
    // Hidden wrapper, visible line: it prints. A stored record that says nothing about paint: unknown.
    const wrapper = make("s-wrapper", 4, { effectiveStyle: style("hidden") }), unknown = make("s-unknown", 5);
    delete unknown.painted;
    // A running element is hidden where it stands and prints in the margin boxes.
    const running = make("s-running", 7, { painted: false, marginCopies: 2 });
    const away = make("s-away", 6, { box: box(-9000, top(1) + 400, 704, 60) });
    const charts = [chart("svg:shown", 1, 100, "bt1"), { ...chart("svg:clipped", 1, 100, "bt2"), clipped: true }, chart("svg:away", 1, -9000, "bt3")];
    const snap = snapshot([page(1, { isLast: true })], [shown, faded, hidden, clipped, wrapper, unknown, running, away], [line(shown), line(wrapper), line(away)], charts);
    const report = run(snap);
    const marked = (id: string) => report.evaluations.filter((e) => e.ruleId === id).map((e) => [e.targetRef.nodeKey, e.targetPainted]);
    assert.deepEqual(marked("layout/unbreakable-block-too-tall"), [["bl:s-shown:0", undefined], ["bl:s-faded:0", false], ["bl:s-hidden:0", false], ["bl:s-clipped:0", false],
      ["bl:s-wrapper:0", undefined], ["bl:s-unknown:0", undefined], ["bl:s-running:0", undefined], ["bl:s-away:0", false]]);
    assert.deepEqual(marked("svg/text-overflows-viewport"), [["svg:shown", undefined], ["svg:clipped", false], ["svg:away", false]]);
    // Without the target off the page nothing is declined, and the marks still stand.
    const onPage = run(snapshot([page(1, { isLast: true })], [shown, faded], [line(shown)]));
    assert.deepEqual(onPage.evaluations.filter((e) => e.targetPainted === false).map((e) => e.targetRef.nodeKey).filter((key) => key !== "bl:s-faded:0"), []);
    assert.ok(onPage.evaluations.some((e) => e.targetPainted === false));
  });

  it("says it of a block that its own clip hides, that is one pixel in size, or that shows nothing", () => {
    const at = (n: number) => box(44.84, top(1) + 52.91 + n * 70, 704, 60);
    const NOTHING = { decoration: [], inkElements: 0 };
    const make = (sid: string, n: number, over: Partial<BlockRecord> = {}) => prose(block(sid, 0, 1, 1, at(n), { paint: NOTHING, ...over }));
    const PIXEL = { box: box(44.84, top(1) + 600, 1, 1) };
    const records: [BlockRecord, line: Partial<TextLine> | null, painted: false | undefined][] = [
      [make("s-text", 0), {}, undefined],
      [make("s-own-clip", 1, { clippedAway: true, paint: { decoration: ["background-color"], inkElements: 1 } }), {}, false],
      [make("s-pixel", 2, PIXEL), { box: box(44.84, top(1) + 600, 40, 20) }, false],
      // Every line lies outside what its author shows: text-indent: -9999px under overflow: hidden.
      [make("s-indented", 3), { clipped: true }, false],
      [make("s-empty", 4), null, false],
      // A picture or a frame is there to see, also beside a label meant for screen readers.
      [make("s-picture", 5, { paint: { decoration: [], inkElements: 1 } }), { clipped: true }, undefined],
      [make("s-frame", 6, { paint: { decoration: ["border-top"], inkElements: 0 } }), { clipped: true }, undefined],
      // Without paint facts (Snapshot 5 to 7) nothing is known.
      [make("s-older", 7, { paint: undefined as never }), { clipped: true }, undefined],
    ];
    delete records.at(-1)![0].paint;
    const report = run(snapshot([page(1, { isLast: true })], records.map(([record]) => record), records.flatMap(([record, over]) => over ? [{ ...line(record), ...over }] : [])));
    assert.deepEqual(report.evaluations.filter((e) => e.ruleId === "layout/unbreakable-block-too-tall").map((e) => [e.targetRef.nodeKey, e.targetPainted]),
      records.map(([record, , painted]) => [record.nodeKey, painted]));
  });

  it("judges an SVG text on its own box: cut by the paper or by an element around the SVG, it is not shown", () => {
    const paper = page(1, { isLast: true }).pageBox!;
    const shown = (key: string, textBox: Box, over: Partial<SvgRecord["texts"][number]> = {}, overflow = "visible") => {
      const svg = chart(key, 1, 100, `bt-${key}`);
      return { ...svg, overflow, texts: [{ ...svg.texts[0]!, boxScreen: textBox, ...over }] };
    };
    const y = top(1) + 120;
    const cases: [SvgRecord, painted: false | undefined][] = [
      [shown("svg:in", box(120, y, 80, 12)), undefined],
      [shown("svg:beyond-its-viewport", box(500, y, 80, 12)), undefined],
      [shown("svg:left-edge", box(paper.x - 22.22, y, 80, 12)), false],
      [shown("svg:far-left", box(paper.x - 362, y, 80, 12)), false],
      [shown("svg:far-right", box(9037, y, 80, 12)), false],
      [shown("svg:above", box(120, paper.y - 6, 80, 12)), false],
      [shown("svg:below", box(120, paper.y + paper.height - 6, 80, 12)), false],
      // Two rounded coordinates can differ by 0.01 where the text ends on the edge.
      [shown("svg:on-the-edge", box(paper.x - 0.01, y, 80, 12)), undefined],
      [shown("svg:cut-by-its-wrapper", box(120, y, 80, 12), { clipped: true }), false],
      [shown("svg:measured-and-cut", box(120, y, 80, 12), { clipped: true }, "hidden"), false],
      [shown("svg:measured", box(120, y, 80, 12), {}, "hidden"), undefined],
    ];
    const report = run(snapshot([page(1, { isLast: true })], [], [], cases.map(([svg]) => svg)));
    const rows = report.evaluations.filter((e) => e.ruleId === "svg/text-overflows-viewport");
    assert.deepEqual(rows.map((e) => [e.targetRef.nodeKey, e.targetPainted]), cases.map(([svg, painted]) => [svg.nodeKey, painted]));
    // Two texts of one SVG: the one that is cut does not speak for the other.
    const pair = shown("svg:pair", box(120, y, 80, 12));
    pair.texts.push({ ...pair.texts[0]!, sourceAddressKey: "bt-second", boxScreen: box(9037, y, 80, 12) });
    pair.textTargetCount = 2;
    assert.deepEqual(run(snapshot([page(1, { isLast: true })], [], [], [pair])).evaluations
      .filter((e) => e.ruleId === "svg/text-overflows-viewport").map((e) => [e.targetRef.sid, e.targetPainted]), [["bt-svg:pair", undefined], ["bt-second", false]]);
  });
});

/**
 * Re-audit of the 0.12.0 residue fixes (Codex and Gemini, second round). Every case is judged
 * against the same document without the copy beside the page: a copy must not change a decision.
 */
describe("a copy beside the page changes no decision (second audit round)", () => {
  const judgeWith = (snap: Snapshot, id: string, extra: Partial<Parameters<typeof runDocument>[0]> = {}) =>
    runDocument({ path: "residue.html", snapshot: snap, infrastructure: [], ...extra },
      { activeRules: [RULES_BY_ID.get(id)!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const PAINT = { decoration: ["background-color" as const, "border-left" as const], inkElements: 0 };
  const rows = (report: ReturnType<typeof judgeWith>, id: string) =>
    report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}#${e.targetRef.fragmentIndex}:${e.status}:${e.reason ?? ""}`);

  it("binds the evidence of a moved paragraph's typography finding on the page it printed on", () => {
    for (const [id, text] of [["type/straight-quotes", 'Er sagte "ja".'], ["type/spaced-hyphen", "Der Bahnhof - direkt am Fluss - wurde saniert."]] as const) {
      const blocks = [
        prose(block("s-moved", 0, 2, 1, box(RESIDUE_X, top(1) + 600, 704, 60))),
        prose(block("s-moved", 1, 2, 2, box(44.84, top(2) + 52.91, 704, 60))),
      ];
      const snap = snapshot([page(1), page(2, { isLast: true })], blocks, blocks.map(line));
      snap.textRuns = [{ blockKey: "bl:s-moved:0", text, nodeType: "#text", ancestorTags: ["p", "body"], lang: "de", excluded: false }];
      const evidence = [1, 2].map((n) => ({
        key: `residue#${n}`, page: n, path: `evidence/residue-page-00${n}.png`, origin: "pdf-raster" as const,
        pdfConformance: "verified" as const, conformance: null,
        overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false },
        // Only the page that printed the paragraph binds; the page its copy sits beside does not.
        bindsFinding: n === 2,
      }));
      const report = judgeWith(snap, id, { evidence, boundSids: ["s-moved"] });
      assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}#${f.target.fragmentIndex}@${f.page}`), ["bl:s-moved:1#1@2"], id);
      assert.deepEqual(report.findings[0]!.evidence, { ref: "evidence/residue-page-002.png", bindsFinding: true }, id);
      const evaluation = report.evaluations.find((e) => e.ruleId === id)!;
      assert.equal(evaluation.targetRef.fragmentIndex, 1, id);
      assert.equal(evaluation.evidenceBound, true, `${id}: the evaluation must bind where the finding binds`);
    }
  });

  /**
   * A figure whose body is a table, printed on page 2, its caption on page 3 (authored after the
   * table): one separated caption. `copy` adds a copy of the table beside page 1, the page Paged.js
   * moved it from, recorded in the table index like a fragment. `candidates` reads the table through `bodyCandidates` (beside a
   * display:none image alternative) instead of `body`.
   */
  function tableFigure(copy: boolean, candidates: boolean): Snapshot {
    const caption = { ...prose(block("s-tcap", 0, 1, 3, box(44.84, top(3) + 300, 704, 24))), tag: "figcaption" };
    const snap = snapshot([page(1), page(2), page(3, { isLast: true })], [caption], [line(caption)]);
    const cell = (rowSid: string, text: string, x: number, y: number) => ({ sid: `${rowSid}-c`, tag: "td", text, colSpan: 1, rowSpan: 1, box: box(x, y, 180, 24), visible: true });
    const at = (x: number, y: number) => [
      { sid: "r1", cells: [cell("r1", "Alpha", x, y)] },
      { sid: "r2", cells: [cell("r2", "Beta", x, y + 24)] },
    ];
    const printed = { page: 2, flowReason: null, visible: true, box: box(44.84, top(2) + 600, 180, 48), rows: at(44.84, top(2) + 600) };
    const residue = { page: 1, flowReason: null, visible: true, box: box(RESIDUE_X, top(1) + 600, 180, 48), rows: at(RESIDUE_X, top(1) + 600) };
    snap.tableIndex = { complete: true, tables: [{ sid: "s-tt", headerRowSids: [],
      rows: [{ sid: "r1", cells: [{ sid: "r1-c", tag: "td", text: "Alpha", colSpan: 1, rowSpan: 1 }] }, { sid: "r2", cells: [{ sid: "r2-c", tag: "td", text: "Beta", colSpan: 1, rowSpan: 1 }] }],
      fragments: copy ? [printed, residue] : [printed] }] };
    const tableBody = { tag: "table" as const, tableSid: "s-tt", identity: "table:s-tt" };
    snap.figureIndex = { complete: true, ids: {}, referenceBlocks: [], figures: [{ sid: "s-tfig", captionSids: ["s-tcap"], captionPosition: "after",
      body: candidates ? null : tableBody,
      ...(candidates ? { bodyCandidates: [tableBody, { tag: "img" as const, identity: "image:alt" }] } : {}),
      bodyFragments: candidates ? [{ page: 2, box: box(0, 0, 0, 0), visible: false, nonRendered: true, identity: "image:alt" }] : [] }] };
    return snap;
  }

  it("judges a table-backed figure on the table fragments that printed, through body and bodyCandidates", () => {
    const id = "figure/caption-separated";
    for (const candidates of [false, true]) {
      const control = judgeWith(tableFigure(false, candidates), id);
      assert.deepEqual(control.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-tcap:0@3"], `control, candidates=${candidates}`);
      const report = judgeWith(tableFigure(true, candidates), id);
      assert.deepEqual(report.notMeasured, [], `candidates=${candidates}`);
      assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-tcap:0@3"], `candidates=${candidates}`);
      assert.deepEqual(rows(report, id), rows(control, id), `candidates=${candidates}`);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [1, 1], `candidates=${candidates}`);
    }
  });

  it("decides a table with a display:none fragment the same on every page (nonRendered fragments are kept)", () => {
    // A nonRendered fragment has no layout box (0,0,0,0). On page 1 that box touches the page box,
    // on page 2 it does not: a filter that judged it by position kept it on one page and dropped it
    // on the other, and the figure was declined on page 1 but measured on page 2.
    const id = "figure/caption-separated";
    const decide = (pageNumber: number) => {
      const snap = tableFigure(false, false);
      const table = snap.tableIndex!.tables[0]!;
      table.fragments.push({ page: pageNumber, flowReason: null, visible: false, nonRendered: true, box: box(0, 0, 0, 0), rows: [] });
      return rows(judgeWith(snap, id), id);
    };
    assert.deepEqual(decide(2), decide(1));
    assert.deepEqual(decide(2), ["bl:s-tcap:0#0:not-measured:env/figure-body-unsupported"]);
  });

  it("matches each table fragment to its own record: two fragments beside one page never crash", () => {
    // Both fragments of a split table sit beside page 1 and nothing of the table printed.
    const cell = (rowSid: string, text: string, y: number, tag = "td") => ({ sid: `${rowSid}-c`, tag, text, colSpan: 1, rowSpan: 1, box: box(RESIDUE_X, y, 180, 24), visible: true });
    const first = { page: 1, flowReason: null, visible: true, box: box(RESIDUE_X, top(1) + 600, 180, 48),
      rows: [{ sid: "h", cells: [cell("h", "Name", top(1) + 600, "th")] }, { sid: "r1", cells: [cell("r1", "Alpha", top(1) + 624)] }] };
    const second = { page: 1, flowReason: null, visible: true, box: box(RESIDUE_X, top(1) + 52.91, 180, 24),
      rows: [{ sid: "r2", cells: [cell("r2", "Beta", top(1) + 52.91)] }] };
    const tableBlock = (n: number, at: Box) => ({ ...block("s-off", n, 2, 1, at), tag: "table", display: "table", lines: null });
    const text = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const tableIndex = { complete: true, tables: [{ sid: "s-off", headerRowSids: ["h"],
      rows: [{ sid: "h", cells: [{ sid: "h-c", tag: "th", text: "Name", colSpan: 1, rowSpan: 1 }] },
        { sid: "r1", cells: [{ sid: "r1-c", tag: "td", text: "Alpha", colSpan: 1, rowSpan: 1 }] },
        { sid: "r2", cells: [{ sid: "r2-c", tag: "td", text: "Beta", colSpan: 1, rowSpan: 1 }] }],
      fragments: [first, second] }] };
    // The records in fragment order, and in the other order: a fragment is matched by its box, not
    // by taking the next record of its page.
    for (const records of [[tableBlock(0, first.box), tableBlock(1, second.box)], [tableBlock(1, second.box), tableBlock(0, first.box)]]) {
      const snap = snapshot([page(1, { isLast: true })], [text, ...records], [line(text)]);
      snap.tableIndex = structuredClone(tableIndex);
      for (const id of ["layout/table-header-not-repeated", "layout/table-column-drift"]) {
        const report = judgeWith(snap, id);
        assert.deepEqual(report.infrastructure.filter((event) => event.kind === "checker-crashed").map((event) => event.detail), [], id);
        assert.notEqual(exitCodeFor(report.verdict), 3, id);
        // In fragment order: the lead (first) fragment, then the second, each on its own record.
        assert.deepEqual(rows(report, id), ["bl:s-off:0#0:not-measured:env/target-outside-page", "bl:s-off:1#1:not-measured:env/target-outside-page"], id);
        assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [2, 0], id);
      }
    }
    const snap = snapshot([page(1, { isLast: true })], [text, tableBlock(0, first.box), tableBlock(1, second.box)], [line(text)]);
    snap.tableIndex = structuredClone(tableIndex);
    // Without the collector records the two fragments are declined distinctly, too.
    const bare = structuredClone(snap);
    bare.blocks = [text];
    for (const id of ["layout/table-header-not-repeated", "layout/table-column-drift"]) {
      const report = judgeWith(bare, id);
      assert.deepEqual(report.infrastructure.filter((event) => event.kind === "checker-crashed").map((event) => event.detail), [], id);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [2, 0], id);
    }
  });

  /**
   * A responsive figure Paged.js moved whole from page 1 to page 2: a visible image `image:a` and a
   * display:none alternative `image:b`, both recorded again for the copy beside page 1. `records`
   * adds the figure's own block records (the copy beside page 1, the printed figure on page 2).
   */
  function responsiveFigure(copy: boolean, records: boolean): Snapshot {
    const caption = { ...prose(block("s-cap", 0, 1, 2, box(44.84, top(2) + 300, 704, 24))), tag: "figcaption" };
    const figureRecords = [
      ...(copy ? [{ ...block("s-fig", 0, 2, 1, box(RESIDUE_X, top(1) + 590, 704, 240)), tag: "figure", display: "block", lines: null }] : []),
      { ...block("s-fig", copy ? 1 : 0, copy ? 2 : 1, 2, box(44.84, top(2) + 52.91, 704, 280)), tag: "figure", display: "block", lines: null },
    ];
    const snap = snapshot([page(1), page(2, { isLast: true })], [...(records ? figureRecords : []), caption], [line(caption)]);
    const printed = { page: 2, box: box(60, top(2) + 60, 300, 200), visible: true, identity: "image:a" };
    const hidden = { page: 2, box: box(0, 0, 0, 0), visible: false, nonRendered: true, identity: "image:b" };
    const copies = [{ ...printed, page: 1, box: box(RESIDUE_X, top(1) + 600, 300, 200) }, { ...hidden, page: 1 }];
    snap.figureIndex = { complete: true, ids: {}, referenceBlocks: [], figures: [{ sid: "s-fig", captionSids: ["s-cap"], captionPosition: "after",
      body: null, bodyCandidates: [{ tag: "img" as const, identity: "image:a" }, { tag: "img" as const, identity: "image:b" }],
      bodyFragments: [...(copy ? copies : []), printed, hidden] }] };
    return snap;
  }

  it("judges a moved responsive figure without the hidden alternative its copy repeats", () => {
    const id = "figure/caption-separated";
    for (const records of [false, true]) {
      const control = judgeWith(responsiveFigure(false, records), id);
      assert.deepEqual(rows(control, id), ["bl:s-cap:0#0:measured:"], `control, records=${records}`);
      const report = judgeWith(responsiveFigure(true, records), id);
      assert.deepEqual(rows(report, id), rows(control, id), `records=${records}`);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [1, 1], `records=${records}`);
    }
  });

  it("declines, never excludes, a record beside the page after a paragraph's last printed fragment (short-last-line)", () => {
    const id = "type/short-last-line";
    const paragraph = (copy: boolean) => {
      const printed = prose(block("s-runt", 0, copy ? 2 : 1, 1, box(44.84, top(1) + 52.91, 704, 40), { lines: [0, 1] }));
      const lines: TextLine[] = [
        { blockKey: printed.nodeKey, index: 0, box: box(44.84, top(1) + 52.91, 704, 20), visible: true, ownText: true, width: 704, wordBoxes: null },
        { blockKey: printed.nodeKey, index: 1, box: box(44.84, top(1) + 72.91, 20, 20), visible: true, ownText: true, width: 20, wordBoxes: null },
      ];
      const residue = prose(block("s-runt", 1, 2, 1, box(RESIDUE_X, top(1) + 600, 704, 40), { lines: [] }));
      return snapshot([page(1, { isLast: true })], copy ? [printed, residue] : [printed], lines);
    };
    const control = judgeWith(paragraph(false), id);
    assert.deepEqual(control.findings.map((f) => f.target.nodeKey), ["bl:s-runt:0"]);
    // Fifth audit round: the record beside page 1 has no witness on a LATER page, so it is the
    // paragraph's lost continuation (Paged.js stopped mid-element on the last page), not a copy:
    // declined, and the run is not clean. It once was excluded as residue.
    const lost = paragraph(true);
    assert.equal(pagePlacement(lost).of(lost.blocks[1]!), "outside-page");
    const report = judgeWith(lost, id);
    assert.ok(!rows(report, id).some((row) => row.includes("overflow-residue")), rows(report, id).join(", "));
    // In the default run it stays in the coverage base as a decline.
    assert.ok(run(lost).evaluations.some((e) => e.targetRef.nodeKey === "bl:s-runt:1" && e.reason === "env/target-outside-page"));
  });

  it("declines, never excludes, a record beside the page of a paragraph's last printed fragment (hyphen-across-page)", () => {
    const id = "layout/hyphen-across-page";
    const paragraph = (copy: boolean) => {
      const count = copy ? 3 : 2;
      const blocks = [
        prose(block("s-hy", 0, count, 1, box(44.84, top(1) + 900, 704, 140))),
        prose(block("s-hy", 1, count, 2, box(44.84, top(2) + 52.91, 704, 60), { boundaryHyphen: true })),
        ...(copy ? [prose(block("s-hy", 2, 3, 2, box(RESIDUE_X, top(2) + 600, 704, 60), { boundaryHyphen: true }))] : []),
      ];
      return snapshot([page(1), page(2, { isLast: true })], blocks, blocks.map(line));
    };
    const control = judgeWith(paragraph(false), id);
    assert.deepEqual(rows(control, id), ["bl:s-hy:0#0:measured:"]);
    // Fifth audit round: no witness on a later page, so the record beside page 2 is lost content.
    const lost = paragraph(true);
    assert.equal(pagePlacement(lost).of(lost.blocks[2]!), "outside-page");
    const report = judgeWith(lost, id);
    assert.ok(!rows(report, id).some((row) => row.includes("overflow-residue")), rows(report, id).join(", "));
    // In the default run it stays in the coverage base as a decline.
    assert.ok(run(lost).evaluations.some((e) => e.targetRef.nodeKey === "bl:s-hy:2" && e.reason === "env/target-outside-page"));
  });

  it("declines, never excludes, a record beside the page of a frame's last printed fragment (heading-at-page-bottom)", () => {
    const id = "layout/heading-at-page-bottom";
    const bottom = top(1) + 52.91 + 994.02;
    const document = (copy: boolean) => {
      const h = { ...block("s-h", 0, 1, 1, box(44.84, bottom - 300 - 30, 704, 30)), tag: "h2", display: "block", lineHeight: 30 };
      // An empty, decorated frame below the heading that ends its element's printed chain.
      const frame = { ...block("s-box", 0, copy ? 2 : 1, 1, box(44.84, bottom - 280, 704, 20)), tag: "div", display: "block", lines: [], paint: PAINT };
      const residue = { ...block("s-box", 1, 2, 1, box(RESIDUE_X, top(1) + 52.91, 704, 60)), tag: "div", display: "block", lines: [], paint: PAINT };
      const next = prose(block("s-next", 0, 1, 2, box(44.84, top(2) + 52.91, 704, 60)));
      const blocks = [h, frame, ...(copy ? [residue] : []), next];
      const p1 = page(1, { fill: { vertical: (bottom - 300 - top(1) - 52.91) / 994.02, topGap: 0, net: 0.5, area: 1 } });
      return snapshot([p1, page(2, { isLast: true })], blocks, blocks.filter((b) => b.lines !== null && b.lines.length > 0).map(line));
    };
    const control = judgeWith(document(false), id);
    assert.deepEqual(control.findings.map((f) => f.target.nodeKey), []);
    // Fifth audit round: no witness on a later page, so the frame continues into lost content and
    // its printed fragment is the stub it leaves; the record beside page 1 is declined.
    const lost = document(true);
    assert.equal(pagePlacement(lost).of(lost.blocks[2]!), "outside-page");
    const report = judgeWith(lost, id);
    assert.ok(!rows(report, id).some((row) => row.includes("overflow-residue")), rows(report, id).join(", "));
    // In the default run it stays in the coverage base as a decline.
    assert.ok(run(lost).evaluations.some((e) => e.targetRef.nodeKey === "bl:s-box:1" && e.reason === "env/target-outside-page"));
  });
});

/**
 * Re-audit of the 0.12.0 residue fixes (Codex and Gemini, third round). A record makes another
 * record of its element a copy only when it WITNESSES that the element printed: on its page, with a
 * position, and painted. A hidden record witnesses nothing.
 */
describe("a hidden record proves nothing printed (third audit round)", () => {
  const judgeWith = (snap: Snapshot, id: string, extra: Partial<Parameters<typeof runDocument>[0]> = {}) =>
    runDocument({ path: "residue.html", snapshot: snap, infrastructure: [], ...extra },
      { activeRules: [RULES_BY_ID.get(id)!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const rows = (report: ReturnType<typeof judgeWith>, id: string) =>
    report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}#${e.targetRef.fragmentIndex}:${e.status}:${e.reason ?? ""}`);
  const TABLE_RULES = ["layout/table-header-not-repeated", "layout/table-column-drift"];
  const cell = (rowSid: string, text: string, x: number, y: number, tag = "td") =>
    ({ sid: `${rowSid}-c`, tag, text, colSpan: 1, rowSpan: 1, box: box(x, y, 180, 24), visible: true });
  const sourceRows = [
    { sid: "h", cells: [{ sid: "h-c", tag: "th", text: "Name", colSpan: 1, rowSpan: 1 }] },
    { sid: "r1", cells: [{ sid: "r1-c", tag: "td", text: "Alpha", colSpan: 1, rowSpan: 1 }] },
    { sid: "r2", cells: [{ sid: "r2-c", tag: "td", text: "Beta", colSpan: 1, rowSpan: 1 }] },
  ];
  const tableBlock = (n: number, count: number, pageNumber: number, at: Box): BlockRecord =>
    ({ ...block("s-t", n, count, pageNumber, at), tag: "table", display: "table", lines: null });
  /** The lead (header and Alpha) at (x, y) on `pageNumber`, the continuation (Beta) at the head of the next page. */
  const lead = (pageNumber: number, x: number, y: number) => ({ page: pageNumber, flowReason: null, visible: true, box: box(x, y, 180, 48),
    rows: [{ sid: "h", cells: [cell("h", "Name", x, y, "th")] }, { sid: "r1", cells: [cell("r1", "Alpha", x, y + 24)] }] });
  const continued = (pageNumber: number, x: number) => ({ page: pageNumber, flowReason: null, visible: true, box: box(x, top(pageNumber) + 52.91, 180, 24),
    rows: [{ sid: "r2", cells: [cell("r2", "Beta", x, top(pageNumber) + 52.91)] }] });

  /**
   * A table nothing of which printed: a hidden record of it on page 1 and its only visible fragment
   * entirely beside page 2.
   */
  function unprintedTable(hidden: "display-none" | "visibility-hidden"): Snapshot {
    const text = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const beside = { page: 2, flowReason: null, visible: true, box: box(RESIDUE_X, top(2) + 52.91, 180, 72),
      rows: [{ sid: "h", cells: [cell("h", "Name", RESIDUE_X, top(2) + 52.91, "th")] }, { sid: "r1", cells: [cell("r1", "Alpha", RESIDUE_X, top(2) + 76.91)] },
        { sid: "r2", cells: [cell("r2", "Beta", RESIDUE_X, top(2) + 100.91)] }] };
    const hiddenBox = hidden === "display-none" ? box(0, 0, 0, 0) : box(44.84, top(1) + 600, 180, 72);
    const hiddenFragment = { page: 1, flowReason: null, visible: false, box: hiddenBox, rows: [], ...(hidden === "display-none" ? { nonRendered: true } : {}) };
    const hiddenRecord = tableBlock(0, 2, 1, hiddenBox);
    if (hidden === "display-none") hiddenRecord.display = "none";
    else hiddenRecord.effectiveStyle = { ...hiddenRecord.effectiveStyle, visibility: "hidden" };
    const snap = snapshot([page(1), page(2, { isLast: true })], [text, hiddenRecord, tableBlock(1, 2, 2, beside.box)], [line(text)]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [hiddenFragment, beside] }] };
    return snap;
  }

  it("keeps a table whose only visible fragment lies beside the page in coverage, whatever hidden record it has on a page", () => {
    // Red before: the hidden record on page 1 counted as the table's printed record, the fragment
    // beside page 2 was excluded as residue, and both table rules came back with no candidate.
    for (const hidden of ["display-none", "visibility-hidden"] as const) {
      const snap = unprintedTable(hidden);
      assert.equal(pagePlacement(snap).of(snap.blocks[2]!), "outside-page", hidden);
      for (const id of TABLE_RULES) {
        const report = judgeWith(snap, id);
        assert.ok(rows(report, id).includes("bl:s-t:1#1:not-measured:env/target-outside-page"), `${hidden} ${id}: ${rows(report, id).join(", ")}`);
        assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [1, 0], `${hidden} ${id}`);
      }
    }
  });

  it("does not judge a display:contents table fragment by its zero box: a later page keeps its fragment", () => {
    // display: contents gives the table no box (0,0,0,0 at the origin) while its cells print. That
    // box touches the page box of page 1 and of no later page; red before: the page-2 fragment was
    // dropped as a copy and the header rule saw a one-page table.
    const contents = (pageNumber: number, rowsAt: ReturnType<typeof lead>["rows"]) => ({ page: pageNumber, flowReason: null, visible: false, box: box(0, 0, 0, 0), rows: rowsAt });
    const fragments = [contents(1, lead(1, 44.84, top(1) + 900).rows), contents(2, continued(2, 44.84).rows)];
    const snap = snapshot([page(1), page(2, { isLast: true })], [], []);
    assert.deepEqual(printedTableFragments(snap, { sid: "s-t", fragments }).map((f) => f.page), [1, 2]);
    // And a zero box with no visible cell has no position at all: kept, not judged.
    const blank = { page: 2, flowReason: null, visible: false, box: box(0, 0, 0, 0), rows: [] };
    assert.deepEqual(printedTableFragments(snap, { sid: "s-t", fragments: [lead(1, 44.84, top(1) + 900), blank] }).map((f) => f.page), [1, 2]);
  });

  /**
   * A figure whose printed body is a table, beside a display:none image alternative: Paged.js left
   * a copy of the figure beside page 1, printed the table on page 2 and the caption on page 3.
   * `records` adds the figure's own block records; `hiddenRecord` adds a display:none record of the
   * figure on page 1, which says nothing about where the figure printed.
   */
  function mixedFigure(copy: boolean, records: boolean, contents = false): Snapshot {
    const caption = { ...prose(block("s-cap", 0, 1, 3, box(44.84, top(3) + 52.91, 704, 24))), tag: "figcaption" };
    // `contents`: the figure is display: contents, so its records have no box and no line of their own.
    const shape = (b: BlockRecord): BlockRecord => contents ? { ...b, display: "contents", box: box(0, 0, 0, 0), painted: false } : b;
    const figureRecords = [
      ...(copy ? [{ ...block("s-fig", 0, 2, 1, box(RESIDUE_X, top(1) + 590, 704, 120)), tag: "figure", display: "block", lines: null }] : []),
      { ...block("s-fig", copy ? 1 : 0, copy ? 2 : 1, 2, box(44.84, top(2) + 52.91, 704, 120)), tag: "figure", display: "block", lines: null },
    ].map(shape);
    const snap = snapshot([page(1), page(2), page(3, { isLast: true })], [...(records ? figureRecords : []), caption], [line(caption)]);
    const tableAt = (pageNumber: number, x: number, y: number) => ({ page: pageNumber, flowReason: null, visible: true, box: box(x, y, 180, 48),
      rows: [{ sid: "r1", cells: [cell("r1", "Alpha", x, y)] }, { sid: "r2", cells: [cell("r2", "Beta", x, y + 24)] }] });
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: [], rows: sourceRows.slice(1),
      fragments: [...(copy ? [tableAt(1, RESIDUE_X, top(1) + 600)] : []), tableAt(2, 44.84, top(2) + 60)] }] };
    const hidden = (pageNumber: number) => ({ page: pageNumber, box: box(0, 0, 0, 0), visible: false, nonRendered: true, identity: "image:alt" });
    snap.figureIndex = { complete: true, ids: {}, referenceBlocks: [], figures: [{ sid: "s-fig", captionSids: ["s-cap"], captionPosition: "after",
      body: null, bodyCandidates: [{ tag: "table" as const, tableSid: "s-t", identity: "table:s-t" }, { tag: "img" as const, identity: "image:alt" }],
      bodyFragments: [...(copy ? [hidden(1)] : []), hidden(2)] }] };
    return snap;
  }

  it("judges a moved figure whose printed body is a table without the hidden image alternative its copy repeats", () => {
    // Red before: no image of the figure rendered, so every image fragment was kept, the hidden
    // alternative counted twice and the separated caption was declined as an unsupported body.
    const id = "figure/caption-separated";
    for (const records of [false, true]) {
      const control = judgeWith(mixedFigure(false, records), id);
      assert.deepEqual(rows(control, id), ["bl:s-cap:0#0:measured:"], `control, records=${records}`);
      assert.deepEqual(control.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-cap:0@3"], `control, records=${records}`);
      const report = judgeWith(mixedFigure(true, records), id);
      assert.deepEqual(rows(report, id), rows(control, id), `records=${records}`);
      assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-cap:0@3"], `records=${records}`);
    }
  });

  it("does not take a display:none record of a figure for its printed fragment when sorting out the copy's hidden alternative", () => {
    // A responsive image figure moved whole from page 1 to page 2, plus a record of the figure on
    // page 1 nothing printed from. Red before: that record counted as a figure fragment on the page,
    // so the hidden alternative beside page 1 was kept and the figure was declined.
    const id = "figure/caption-separated";
    const build = (copy: boolean) => {
      const caption = { ...prose(block("s-cap", 0, 1, 2, box(44.84, top(2) + 300, 704, 24))), tag: "figcaption" };
      const notRendered = { ...block("s-fig", 0, 2, 1, box(0, 0, 0, 0)), tag: "figure", display: "none", lines: null };
      const printedRecord = { ...block("s-fig", 1, 2, 2, box(44.84, top(2) + 52.91, 704, 280)), tag: "figure", display: "block", lines: null };
      const snap = snapshot([page(1), page(2, { isLast: true })], [notRendered, printedRecord, caption], [line(caption)]);
      const printed = { page: 2, box: box(60, top(2) + 60, 300, 200), visible: true, identity: "image:a" };
      const hidden = { page: 2, box: box(0, 0, 0, 0), visible: false, nonRendered: true, identity: "image:b" };
      const copies = [{ ...printed, page: 1, box: box(RESIDUE_X, top(1) + 600, 300, 200) }, { ...hidden, page: 1 }];
      snap.figureIndex = { complete: true, ids: {}, referenceBlocks: [], figures: [{ sid: "s-fig", captionSids: ["s-cap"], captionPosition: "after",
        body: null, bodyCandidates: [{ tag: "img" as const, identity: "image:a" }, { tag: "img" as const, identity: "image:b" }],
        bodyFragments: [...(copy ? copies : []), printed, hidden] }] };
      return snap;
    };
    const control = judgeWith(build(false), id);
    assert.deepEqual(rows(control, id), ["bl:s-cap:0#0:measured:"]);
    assert.deepEqual(rows(judgeWith(build(true), id), id), rows(control, id));
  });

  it("never matches a copy beside the page to a printed table fragment whose own record is missing", () => {
    // The lead printed on page 1 but its record is missing; the record of a copy beside page 1 is
    // there. Red before: the last fallback took the copy's record, the settlement excluded it, and
    // the printed lead left the coverage base (1 of 1 measured, exit 0).
    const residue = tableBlock(0, 2, 1, box(RESIDUE_X, top(1) + 52.91, 180, 24));
    const printed = tableBlock(1, 2, 2, continued(2, 44.84).box);
    const snap = snapshot([page(1), page(2, { isLast: true })], [residue, printed], []);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows,
      fragments: [lead(1, 44.84, top(1) + 900), { ...continued(1, RESIDUE_X), page: 1 }, continued(2, 44.84)] }] };
    for (const id of TABLE_RULES) {
      const report = judgeWith(snap, id);
      assert.deepEqual(rows(report, id), [
        "table:s-t:1#0:not-measured:env/table-structure-unsupported",
        "bl:s-t:1#1:measured:",
      ], id);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [2, 1], id);
    }
  });

  it("binds the evidence of a table fragment without a record to nothing, not to a record of another page", () => {
    // The page-1 fragment has no record; the page-2 record has fragment index 0, as the page-1
    // fragment's address does. Only page 2 binds. Red before: the page-1 decline bound on page 2.
    const snap = snapshot([page(1), page(2, { isLast: true })], [tableBlock(0, 1, 2, continued(2, 44.84).box)], []);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows,
      fragments: [lead(1, 44.84, top(1) + 900), continued(2, 44.84)] }] };
    const evidence = [1, 2].map((n) => ({
      key: `table#${n}`, page: n, path: `evidence/table-page-00${n}.png`, origin: "pdf-raster" as const,
      pdfConformance: "verified" as const, conformance: null,
      overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false },
      bindsFinding: n === 2,
    }));
    const id = "layout/table-header-not-repeated";
    const report = judgeWith(snap, id, { evidence, boundSids: ["s-t"] });
    assert.deepEqual(report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}:${e.evidenceBound}`),
      ["table:s-t:1:false", "bl:s-t:0:true"]);
  });

  it("renumbers only a chain whose fragment indices lie inside its fragment count, like fragmentNeighbours", () => {
    // Three records claiming a count of three, one of them a copy beside the page, indices 0, 1, 5:
    // not a chain the collector recorded completely. Red before: the printed records were renumbered.
    const blocks = [
      prose(block("s-x", 0, 3, 1, box(44.84, top(1) + 52.91, 704, 60))),
      prose(block("s-x", 1, 3, 1, box(RESIDUE_X, top(1) + 600, 704, 60))),
      prose(block("s-x", 5, 3, 2, box(44.84, top(2) + 52.91, 704, 60))),
    ];
    const snap = snapshot([page(1), page(2, { isLast: true })], blocks, blocks.map(line));
    const placement = pagePlacement(snap);
    assert.equal(placement.of(blocks[1]!), "overflow-residue");
    assert.deepEqual(placement.chain(blocks[2]!), { index: 5, count: 3 });
  });

  it("takes no visibility:hidden image for the figure's printed body: its only visible image beside the page is kept", () => {
    // The only visible image lies beside page 1; an image body hidden on page 2 has a box on its
    // page but paints nothing. Nothing printed the body, so both fragments are kept and the rules
    // decline the figure. Red if the paint check is dropped: the hidden image became the witness and
    // the visible image left the body as a copy.
    const snap = snapshot([page(1), page(2, { isLast: true })], [], []);
    const fragments = [
      { page: 1, box: box(RESIDUE_X, top(1) + 60, 300, 200), visible: true, identity: "image:a" },
      { page: 2, box: box(60, top(2) + 60, 300, 200), visible: false, identity: "image:a" },
    ];
    assert.deepEqual(printedFigureBodyFragments(snap, "s-fig", fragments).map((f) => f.page), [1, 2]);
    // Control: the same image painted on page 2 is a witness, and the image beside page 1 is a copy.
    assert.deepEqual(printedFigureBodyFragments(snap, "s-fig", [fragments[0]!, { ...fragments[1]!, visible: true }]).map((f) => f.page), [2]);
  });

  it("takes no image body without a layout box for a witness, though its zero box touches page 1", () => {
    // A visible image fragment with a zero box at the origin has no position: it touches the page
    // box of page 1 and of no later page. Red if the zero-area guard is dropped: it witnessed the
    // body on page 1 and the only positioned image, beside page 2, left as a copy.
    const snap = snapshot([page(1), page(2, { isLast: true })], [], []);
    const fragments = [
      { page: 1, box: box(0, 0, 0, 0), visible: true, identity: "image:a" },
      { page: 2, box: box(RESIDUE_X, top(2) + 60, 300, 200), visible: true, identity: "image:a" },
    ];
    assert.deepEqual(printedFigureBodyFragments(snap, "s-fig", fragments).map((f) => f.page), [1, 2]);
  });

  it("reports no printed fragment for a target outside the page whose element's only on-page record is hidden", () => {
    // The hidden record lies on page 1 and is no witness: the target is outside the page, and the
    // measurement that says why must count the witnesses (0), not the element's records on a page (1).
    for (const hidden of ["display-none", "visibility-hidden"] as const) {
      const snap = unprintedTable(hidden);
      const placement = pagePlacement(snap);
      assert.deepEqual(placement.target("block", "bl:s-t:1"), { placement: "outside-page", printed: 0 }, hidden);
      const report = judgeWith(snap, TABLE_RULES[0]!);
      const row = report.evaluations.find((e) => e.targetRef.nodeKey === "bl:s-t:1")!;
      assert.equal(row.measurements.find((m) => m.name === "printed-fragments-of-element")?.value, 0, hidden);
    }
  });

  it("binds source facts about a copy to the element's first witness, not to a hidden record on a page", () => {
    // Fragment 0 is visibility:hidden on page 1, fragment 1 a copy beside page 1, fragment 2 printed
    // on page 2. The copy is residue because fragment 2 printed; fragment 0 lies on a page but shows
    // nothing printed. Red if printedRecord takes the first non-residue record: it named fragment 0.
    const hiddenRecord = prose(block("s-x", 0, 3, 1, box(44.84, top(1) + 52.91, 704, 60)));
    hiddenRecord.effectiveStyle = { ...hiddenRecord.effectiveStyle, visibility: "hidden" };
    const copy = prose(block("s-x", 1, 3, 1, box(RESIDUE_X, top(1) + 600, 704, 60)));
    const printed = prose(block("s-x", 2, 3, 2, box(44.84, top(2) + 52.91, 704, 60)));
    const snap = snapshot([page(1), page(2, { isLast: true })], [hiddenRecord, copy, printed], [line(copy), line(printed)]);
    const placement = pagePlacement(snap);
    assert.equal(placement.of(copy), "overflow-residue");
    assert.equal(placement.printedRecord(copy.nodeKey), printed.nodeKey);
  });

  // Fourth audit round: one print witness for block records, table fragments, figure bodies and
  // the table rules (src/rules/placement.ts, `judgePrint`). Every case below was red on 50bb666.

  it("keeps a table painted at opacity 0 on its page in coverage: its only visible fragment beside the next page is no copy", () => {
    // checkVisibility (opacity included) says the on-page record paints nothing; its cells agree.
    // Red before: the record's visibility was 'visible', it witnessed the table, the fragment beside
    // page 2 was excluded as residue, and both table rules reported 0 candidates — a clean run.
    const text = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const fadedBox = box(44.84, top(1) + 600, 180, 72);
    const faded = { ...tableBlock(0, 2, 1, fadedBox), painted: false };
    const hiddenCells = (fragment: ReturnType<typeof lead>) => ({ ...fragment, visible: false,
      rows: fragment.rows.map((row) => ({ ...row, cells: row.cells.map((c) => ({ ...c, visible: false })) })) });
    const fadedFragment = hiddenCells({ ...lead(1, 44.84, top(1) + 600), box: fadedBox });
    const beside = { page: 2, flowReason: null, visible: true, box: box(RESIDUE_X, top(2) + 52.91, 180, 72),
      rows: [{ sid: "h", cells: [cell("h", "Name", RESIDUE_X, top(2) + 52.91, "th")] }, { sid: "r1", cells: [cell("r1", "Alpha", RESIDUE_X, top(2) + 76.91)] },
        { sid: "r2", cells: [cell("r2", "Beta", RESIDUE_X, top(2) + 100.91)] }] };
    const snap = snapshot([page(1), page(2, { isLast: true })], [text, faded, tableBlock(1, 2, 2, beside.box)], [line(text)]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [fadedFragment, beside] }] };
    assert.equal(pagePlacement(snap).of(snap.blocks[2]!), "outside-page");
    assert.deepEqual(printedTableFragments(snap, snap.tableIndex.tables[0]!).map((f) => f.page), [1, 2]);
    for (const id of TABLE_RULES) {
      // Declined, counted: the faded rows repeat the copy's (unsupported), and the copy is off the page.
      const report = judgeWith(snap, id);
      assert.ok(rows(report, id).some((row) => /^bl:s-t:1#1:not-measured:env\//u.test(row)), `${id}: ${rows(report, id).join(", ")}`);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [1, 0], id);
    }
  });

  it("disagreeing sources never make a copy: table fragments that witness, block records that do not", () => {
    // The table's on-page record paints nothing (opacity 0) while a hand-built fragment claims a
    // painted cell: the two sources about one element disagree, so nothing of it is a copy.
    const text = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const onPage = lead(1, 44.84, top(1) + 600);
    const besideFragment = { ...continued(1, RESIDUE_X), page: 1 };
    const snap = snapshot([page(1), page(2, { isLast: true })],
      [text, { ...tableBlock(0, 2, 1, onPage.box), painted: false }, tableBlock(1, 2, 1, besideFragment.box)], [line(text)]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [onPage, besideFragment] }] };
    assert.equal(pagePlacement(snap).of(snap.blocks[2]!), "outside-page");
    assert.deepEqual(printedTableFragments(snap, snap.tableIndex.tables[0]!).map((f) => f.page), [1, 1]);
    // And the other way round: a record that witnesses, table fragments that paint nothing on the page.
    const unpaintedLead = { ...onPage, visible: false, rows: onPage.rows.map((row) => ({ ...row, cells: row.cells.map((c) => ({ ...c, visible: false })) })) };
    const converse = snapshot([page(1), page(2, { isLast: true })],
      [text, tableBlock(0, 2, 1, onPage.box), tableBlock(1, 2, 1, besideFragment.box)], [line(text)]);
    converse.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [unpaintedLead, besideFragment] }] };
    assert.equal(pagePlacement(converse).of(converse.blocks[2]!), "outside-page");
    assert.deepEqual(printedTableFragments(converse, converse.tableIndex.tables[0]!).map((f) => f.page), [1, 1]);
  });

  it("takes no record the browser reports unpainted for a witness, in the measured order: copy beside page 1, twin on page 2", () => {
    // `painted: false` with no visible line and no ink is positive evidence of no paint. Red if
    // `blockPaint` reads any recorded `painted` as paint: the unpainted twin on page 2 witnessed
    // the element, and its copy beside page 1 left the coverage base as residue.
    const textless = (n: number, pageNumber: number, at: Box, painted: boolean): BlockRecord =>
      ({ ...block("s-x", n, 2, pageNumber, at), tag: "div", display: "block", lines: [], painted });
    const copy = textless(0, 1, box(RESIDUE_X, top(1) + 600, 704, 60), true);
    const snapWith = (painted: boolean) => snapshot([page(1), page(2, { isLast: true })],
      [copy, textless(1, 2, box(44.84, top(2) + 52.91, 704, 60), painted)], []);
    assert.equal(pagePlacement(snapWith(false)).of(copy), "outside-page");
    // Control: the same twin reported painted is the witness, and the copy is residue.
    assert.equal(pagePlacement(snapWith(true)).of(copy), "overflow-residue");
  });

  it("keeps a table's copy when its table fragments witness and its block records do not, in the measured order", () => {
    // Copy beside page 1, printed twin on page 2: the twin's table fragment paints a cell, its
    // block record is reported unpainted. The two sources disagree, so nothing is a copy. Red if
    // `tableWitnessed` ignores the block records (or reads `painted: false` as paint): the copy
    // fragment beside page 1 was dropped on the fragments' word alone.
    const besideFragment = { ...lead(1, RESIDUE_X, top(1) + 600) };
    const printedFragment = { ...lead(2, 44.84, top(2) + 52.91) };
    const snapWith = (painted: boolean) => {
      const snap = snapshot([page(1), page(2, { isLast: true })],
        [tableBlock(0, 2, 1, besideFragment.box), { ...tableBlock(1, 2, 2, printedFragment.box), painted }], []);
      snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [besideFragment, printedFragment] }] };
      return snap;
    };
    const disagree = snapWith(false);
    assert.deepEqual(printedTableFragments(disagree, disagree.tableIndex!.tables[0]!).map((f) => f.page), [1, 2]);
    assert.equal(pagePlacement(disagree).of(disagree.blocks[0]!), "outside-page");
    // Control: both sources witness the twin on page 2, and the fragment beside page 1 is its copy.
    const agree = snapWith(true);
    assert.deepEqual(printedTableFragments(agree, agree.tableIndex!.tables[0]!).map((f) => f.page), [2]);
    assert.equal(pagePlacement(agree).of(agree.blocks[0]!), "overflow-residue");
  });

  /** A table printed on page 1 whose continuation on page 2 is display: contents: no box, painted cells. */
  function contentsContinuation(): Snapshot {
    const head = lead(1, 44.84, top(1) + 900);
    const tail = { ...continued(2, 44.84), visible: false, box: box(0, 0, 0, 0) };
    const tailRecord = { ...tableBlock(1, 2, 2, box(0, 0, 0, 0)), display: "contents", painted: false };
    const caption = { ...prose(block("s-cap", 0, 1, 2, box(44.84, top(2) + 90, 704, 24))), tag: "figcaption" };
    const snap = snapshot([page(1), page(2, { isLast: true })], [tableBlock(0, 2, 1, head.box), tailRecord, caption], [line(caption)]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [head, tail] }] };
    snap.figureIndex = { complete: true, ids: {}, referenceBlocks: [], figures: [{ sid: "s-fig", captionSids: ["s-cap"], captionPosition: "after",
      body: { tag: "table" as const, tableSid: "s-t", identity: "table:s-t" }, bodyFragments: [] }] };
    return snap;
  }

  it("declines a table whose display:contents continuation has no box to compare, instead of judging one page clean", () => {
    // Red before: the continuation's wrapper is not visible, the chain dropped it, and both table
    // rules measured a one-page table: 1 of 1 measured, no finding, although the continuation
    // lacks its header.
    for (const id of TABLE_RULES) {
      const report = judgeWith(contentsContinuation(), id);
      assert.deepEqual(rows(report, id), [
        "bl:s-t:0#0:not-measured:env/table-structure-unsupported",
        "bl:s-t:1#1:not-measured:env/table-structure-unsupported",
      ], id);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [2, 0], id);
      assert.ok(report.notMeasured.some((row) => row.detail === "a table fragment has no box of its own (display: contents)"), id);
    }
  });

  it("reads a table body's last rows where its display:contents continuation painted them (caption-separated)", () => {
    // The caption follows the body's last rows on page 2. Red before: the continuation's invisible
    // wrapper took its cells out of the body, the body ended on page 1 and the caption was
    // reported one page away.
    const id = "figure/caption-separated";
    const report = judgeWith(contentsContinuation(), id);
    assert.deepEqual(rows(report, id), ["bl:s-cap:0#0:measured:"]);
    assert.deepEqual(report.findings, []);
  });

  it("takes a visibility:hidden wrapper whose image prints for a witness: its copy beside the page is residue", () => {
    // A textless chart wrapper, visibility: hidden, with a visible image (paint.inkElements 1).
    // Red before: only a visible line could make a hidden record a witness, so the copy beside
    // page 1 was declined as outside the page and cost coverage.
    const wrapper = (n: number, pageNumber: number, at: Box): BlockRecord => ({ ...block("s-chart", n, 2, pageNumber, at), tag: "div", display: "block",
      lines: null, notMeasuredReason: "env/invalid-measurement", painted: false, paint: { decoration: [], inkElements: 1 },
      effectiveStyle: { ...block("s-chart", n, 2, pageNumber, at).effectiveStyle, visibility: "hidden" } });
    const text = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const copy = wrapper(0, 1, box(RESIDUE_X, top(1) + 600, 704, 300));
    const printed = wrapper(1, 2, box(44.84, top(2) + 52.91, 704, 300));
    const snap = snapshot([page(1), page(2, { isLast: true })], [text, copy, printed], [line(text)]);
    assert.equal(pagePlacement(snap).of(copy), "overflow-residue");
    const report = run(snap);
    const copyRows = report.evaluations.filter((e) => e.targetRef.nodeKey === copy.nodeKey);
    assert.ok(copyRows.length > 0, "no rule evaluated the copy");
    assert.deepEqual([...new Set(copyRows.map((e) => `${e.status}:${e.reason}`))], ["excluded:rule/overflow-residue"]);
    // Control: at opacity 0 the image is no ink and the wrapper no witness; the copy is declined.
    const faded = (b: BlockRecord): BlockRecord => ({ ...b, paint: { decoration: [], inkElements: 0 } });
    const control = snapshot([page(1), page(2, { isLast: true })], [text, faded(copy), faded(printed)], [line(text)]);
    assert.equal(pagePlacement(control).of(control.blocks[1]!), "outside-page");
  });

  it("does not let a display:contents figure record without a position decide which page holds only a copy", () => {
    // Red before: the box-less figure records survived as "on the page" on page 1, so the hidden
    // image alternative the copy repeats was kept and the figure was declined as unsupported.
    const id = "figure/caption-separated";
    const control = judgeWith(mixedFigure(false, true, true), id);
    assert.deepEqual(rows(control, id), ["bl:s-cap:0#0:measured:"]);
    const report = judgeWith(mixedFigure(true, true, true), id);
    assert.deepEqual(rows(report, id), rows(control, id));
    assert.deepEqual(report.findings.map((f) => `${f.target.nodeKey}@${f.page}`), ["bl:s-cap:0@3"]);
  });

  it("never matches a copy's record to a printed fragment by its box, even when both are box-less", () => {
    // The measured order (a copy needs a witness on a later page, fifth audit round): a
    // display:contents table printed its head on page 1 and its tail on page 2, and Paged.js left a
    // copy of the tail beside page 1. The copy's record and the head's record both lie on page 1
    // with the zero box, and the copy's record comes first. Red if the box pass drops its
    // overflow-residue guard: the head fragment took the copy's record, the settlement excluded it
    // as residue, and the printed head left the coverage base (1 candidate instead of 2).
    const head = { ...lead(1, 44.84, top(1) + 900), box: box(0, 0, 0, 0) };
    const tail = { ...continued(2, 44.84), box: box(0, 0, 0, 0) };
    const tailCopy = { ...continued(1, RESIDUE_X), box: box(0, 0, 0, 0) };
    const contentsRecord = (n: number, pageNumber: number): BlockRecord => ({ ...tableBlock(n, 3, pageNumber, box(0, 0, 0, 0)), display: "contents", lines: [n] });
    const copyRecord = contentsRecord(1, 1);
    const headRecord = contentsRecord(0, 1);
    const tailRecord = contentsRecord(2, 2);
    const lineAt = (of: BlockRecord, x: number, y: number): TextLine => ({ blockKey: of.nodeKey, index: of.lines![0]!, box: box(x, y, 120, 20),
      visible: true, ownText: false, width: 120, wordBoxes: null });
    const snap = snapshot([page(1), page(2, { isLast: true })], [copyRecord, headRecord, tailRecord],
      [lineAt(copyRecord, RESIDUE_X, top(1) + 56), lineAt(headRecord, 44.84, top(1) + 904), lineAt(tailRecord, 44.84, top(2) + 56)]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [head, tailCopy, tail] }] };
    const placement = pagePlacement(snap);
    assert.deepEqual(snap.blocks.map((b) => `${b.nodeKey}=${placement.of(b)}`), ["bl:s-t:1=overflow-residue", "bl:s-t:0=page", "bl:s-t:2=page"]);
    assert.deepEqual(printedTableFragments(snap, snap.tableIndex.tables[0]!).map((f) => f.page), [1, 2]);
    for (const id of TABLE_RULES) {
      const report = judgeWith(snap, id);
      const tableRows = rows(report, id);
      assert.ok(tableRows.includes("bl:s-t:0#0:not-measured:env/table-structure-unsupported"), `${id}: ${tableRows.join(", ")}`);
      assert.ok(tableRows.includes("bl:s-t:2#2:not-measured:env/table-structure-unsupported"), `${id}: ${tableRows.join(", ")}`);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [2, 0], id);
    }
  });

  it("binds a block target that names no record to nothing, not to an SVG that shares its source id", () => {
    // Red before: the target fell back to the SVG on page 1 and bound the evidence there.
    const snap = snapshot([page(1), page(2, { isLast: true })], [tableBlock(0, 1, 2, continued(2, 44.84).box)], [], [chart("svg:1", 1, 60, "s-t")]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows,
      fragments: [lead(1, 44.84, top(1) + 900), continued(2, 44.84)] }] };
    const evidence = [1].map((n) => ({
      key: `svg#${n}`, page: n, path: `evidence/page-00${n}.png`, origin: "pdf-raster" as const,
      pdfConformance: "verified" as const, conformance: null,
      overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: true,
    }));
    const id = "layout/table-header-not-repeated";
    const report = judgeWith(snap, id, { evidence, boundSids: ["s-t"] });
    assert.deepEqual(report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}:${e.evidenceBound}`),
      ["table:s-t:1:false", "bl:s-t:0:false"]);
  });
});

/**
 * Fourth audit round. Paged.js leaves its copy beside the page it moved the element FROM, before
 * the page it printed on: residue.html has the copy on page 2 and the printed twins on pages 3-4,
 * the 'between' case a copy on page 1 and a printed fragment on page 2. A record beside a page
 * LATER than every printed record of its element is not a copy of anything printed: it is content
 * that went missing, and it must be declined, never excluded.
 */
describe("a copy lies beside the page its element was moved from (fourth audit round)", () => {
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });

  /** A paragraph split across pages 1 and 2: the head prints on page 1, the tail lies beside page 2. */
  function lostTail(): Snapshot {
    const head = prose(block("s-p", 0, 2, 1, box(44.84, top(1) + 980, 704, 60)));
    const tail = prose(block("s-p", 1, 2, 2, box(RESIDUE_X, top(2) + 52.91, 704, 60)));
    const next = prose(block("s-n", 0, 1, 2, box(44.84, top(2) + 52.91, 704, 400)));
    return snapshot([page(1), page(2, { isLast: true })], [head, tail, next], [head, tail, next].map(line));
  }

  it("declines a continuation beside a page after every printed record of its element (lost content), never excludes it", () => {
    // Red before: the head on page 1 witnessed the tail beside page 2, which was excluded as
    // residue, the chain was renumbered to the head alone, and the run came back clean.
    const snap = lostTail();
    const placement = pagePlacement(snap);
    assert.equal(placement.of(snap.blocks[1]!), "outside-page");
    assert.deepEqual(placement.chain(snap.blocks[0]!), { index: 0, count: 2 });
    assert.equal(placement.printedRecord("bl:s-p:1"), "bl:s-p:1");
    const report = run(snap);
    const tailRows = report.evaluations.filter((e) => e.targetRef.nodeKey === "bl:s-p:1");
    assert.ok(tailRows.length > 0, "no rule evaluated the tail");
    assert.ok(!tailRows.some((e) => e.reason === "rule/overflow-residue"), tailRows.map((e) => `${e.ruleId}:${e.reason}`).join(", "));
    assert.ok(tailRows.some((e) => e.reason === "env/target-outside-page"));
    assert.notEqual(report.verdict, "clean");
  });

  it("takes a copy beside an earlier page for residue, never one beside the page of its only printed record", () => {
    // Control for the order: the same tail beside page 1 (where its head printed) has no witness on
    // a LATER page, so it is no copy (fifth audit round: a same-page witness once made it residue).
    // Beside page 1 with a printed twin on page 2 it is the copy Paged.js leaves.
    const snap = lostTail();
    snap.blocks[1] = { ...snap.blocks[1]!, page: 1, box: box(RESIDUE_X, top(1) + 52.91, 704, 60) };
    snap.textLines = snap.blocks.map(line);
    assert.equal(pagePlacement(snap).of(snap.blocks[1]!), "outside-page");
    const moved = lostTail();
    moved.blocks[0] = { ...moved.blocks[0]!, box: box(RESIDUE_X, top(1) + 980, 704, 60) };
    moved.blocks[1] = { ...moved.blocks[1]!, box: box(44.84, top(2) + 500, 704, 60) };
    moved.textLines = moved.blocks.map(line);
    assert.equal(pagePlacement(moved).of(moved.blocks[0]!), "overflow-residue");
  });

  it("keeps a table fragment, a figure body fragment and an SVG beside a page after every printed one of its element", () => {
    // Red before: a witness on any page made each of them a copy, and it left the judged set.
    const snap = snapshot([page(1), page(2, { isLast: true })], [], []);
    const cell = (x: number, y: number) => ({ sid: "r1-c", tag: "td", text: "Alpha", colSpan: 1, rowSpan: 1, box: box(x, y, 180, 24), visible: true });
    const printedTable = { page: 1, flowReason: null, visible: true, box: box(44.84, top(1) + 600, 180, 24), rows: [{ sid: "r1", cells: [cell(44.84, top(1) + 600)] }] };
    const lostTable = { page: 2, flowReason: null, visible: true, box: box(RESIDUE_X, top(2) + 60, 180, 24), rows: [{ sid: "r1", cells: [cell(RESIDUE_X, top(2) + 60)] }] };
    const table = { sid: "s-t", fragments: [printedTable, lostTable] };
    assert.deepEqual(printedTableFragments(snap, table).map((f) => f.page), [1, 2]);
    // Control: the same fragment beside page 1 with the table printed on page 2 is its copy.
    assert.deepEqual(printedTableFragments(snap, { sid: "s-t", fragments: [{ ...lostTable, page: 1, box: box(RESIDUE_X, top(1) + 60, 180, 24) }, { ...printedTable, page: 2, box: box(44.84, top(2) + 600, 180, 24), rows: [{ sid: "r1", cells: [cell(44.84, top(2) + 600)] }] }] })
      .map((f) => `${f.page}@${f.box.x}`), [`2@44.84`]);

    const images = [
      { page: 1, box: box(60, top(1) + 60, 300, 200), visible: true, identity: "image:a" },
      { page: 2, box: box(RESIDUE_X, top(2) + 60, 300, 200), visible: true, identity: "image:a" },
    ];
    assert.deepEqual(printedFigureBodyFragments(snap, "s-fig", images).map((f) => f.page), [1, 2]);

    const svgSnap = snapshot([page(1), page(2, { isLast: true })], [], [], [chart("svg:printed", 1, 44.84, "s-label"), chart("svg:lost", 2, RESIDUE_X, "s-label")]);
    assert.deepEqual(pagePlacement(svgSnap).target("svg-text", "svg:lost"), { placement: "outside-page", printed: 0 });
  });

  it("declines a textless copy of a stored pre-0.12 snapshot (no paint facts) and says so in the known limits", () => {
    // A Snapshot 7 collector recorded neither `paint` nor `painted`: an image-only figure moved whole
    // from page 1 to page 2 shows no visible line and no ink, so nothing proves that it printed and
    // its copy is declined, not excluded. Fail-safe by design; a stored snapshot re-judged this way
    // can end with exit 4. Red before: the known limits did not say so.
    const legacy = (b: BlockRecord): BlockRecord => (({ painted: _, ...rest }) => rest)(figureStyle(b)) as BlockRecord;
    const text = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const copy = legacy(block("s-fig", 0, 2, 1, box(RESIDUE_X, top(1) + 500, 704, 300)));
    const printed = legacy(block("s-fig", 1, 2, 2, box(44.84, top(2) + 52.91, 704, 300)));
    const snap = { ...snapshot([page(1), page(2, { isLast: true })], [text, copy, printed], [line(text)]), schemaVersion: 7 };
    assert.equal(pagePlacement(snap).of(copy), "outside-page");
    const report = run(snap);
    assert.ok(report.evaluations.some((e) => e.ruleId === "layout/unbreakable-block-too-tall" && e.targetRef.nodeKey === copy.nodeKey && e.reason === "env/target-outside-page"));
    assert.equal(report.verdict, "insufficient-coverage");
    // Control: the same figure as Snapshot 8 records it, painted, is a witness and its copy residue.
    const current = snapshot([page(1), page(2, { isLast: true })], [text, figureStyle({ ...copy, painted: true }), figureStyle({ ...printed, painted: true })], [line(text)]);
    assert.equal(pagePlacement(current).of(current.blocks[1]!), "overflow-residue");
    assert.equal(run(current).verdict, "clean");

    const limits = readFileSync(new URL("../../docs/known-limits.md", import.meta.url), "utf8").replace(/\s+/gu, " ");
    assert.ok(/declined[^.]*older stored snapshot's textless copy/u.test(limits), "docs/known-limits.md does not say that an older snapshot's textless copy is declined");
    const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8").replace(/\s+/gu, " ");
    assert.ok(/stored Snapshot 5–7[^.]*without text[^.]*exit 4/u.test(changelog), "CHANGELOG.md does not say that re-judging a stored Snapshot 5–7 can now end with exit 4");
  });
});

/**
 * Fifth audit round. A witness on the SAME page is no evidence of a copy: Paged.js moves what it
 * moves to a LATER page, so a record beside the page its element printed on, with nothing of the
 * element on a later page, is the element's lost continuation (Paged.js stopped mid-element on the
 * last page). It must be declined, never excluded.
 */
describe("a copy needs a witness on a later page (fifth audit round)", () => {
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });

  /** Page 2 (the last) prints the head of s-p; its tail lies beside page 2 and nowhere else. */
  function lostTailOnLastPage(tailPage: 2 | 3): Snapshot {
    const a = prose(block("s-a", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const head = prose(block("s-p", 0, 2, 2, box(44.84, top(2) + 900, 704, 100)));
    const tail = prose(block("s-p", 1, 2, tailPage, box(RESIDUE_X, top(tailPage) + 52.91, 704, 60)));
    const pages = tailPage === 2 ? [page(1), page(2, { isLast: true })] : [page(1), page(2), page(3, { isLast: true })];
    const filler = tailPage === 3 ? [prose(block("s-z", 0, 1, 3, box(44.84, top(3) + 52.91, 704, 400)))] : [];
    const blocks = [a, head, tail, ...filler];
    return snapshot(pages, blocks, blocks.map(line));
  }

  it("declines a tail beside the page its head printed on when nothing of the element is on a later page", () => {
    // Red before: the head on page 2 witnessed the tail beside page 2 (`>=`), the tail was excluded
    // as residue and the run came back clean.
    const snap = lostTailOnLastPage(2);
    const placement = pagePlacement(snap);
    assert.equal(placement.of(snap.blocks[2]!), "outside-page");
    const report = run(snap);
    const tailRows = report.evaluations.filter((e) => e.targetRef.nodeKey === "bl:s-p:1");
    assert.ok(tailRows.length > 0, "no rule evaluated the tail");
    assert.ok(!tailRows.some((e) => e.reason === "rule/overflow-residue"), tailRows.map((e) => `${e.ruleId}:${e.reason}`).join(", "));
    assert.ok(tailRows.some((e) => e.reason === "env/target-outside-page"));
    assert.notEqual(report.verdict, "clean");
    // Control: the same tail beside a page 3 that follows was already declined.
    const later = lostTailOnLastPage(3);
    assert.equal(pagePlacement(later).of(later.blocks[2]!), "outside-page");
    assert.notEqual(run(later).verdict, "clean");
  });

  it("keeps a table fragment, a figure body fragment and an SVG beside the page their only witness is on", () => {
    const snap = snapshot([page(1, { isLast: true })], [], []);
    const cell = (x: number, y: number) => ({ sid: "r1-c", tag: "td", text: "Alpha", colSpan: 1, rowSpan: 1, box: box(x, y, 180, 24), visible: true });
    const printedTable = { page: 1, flowReason: null, visible: true, box: box(44.84, top(1) + 600, 180, 24), rows: [{ sid: "r1", cells: [cell(44.84, top(1) + 600)] }] };
    const beside = { page: 1, flowReason: null, visible: true, box: box(RESIDUE_X, top(1) + 60, 180, 24), rows: [{ sid: "r2", cells: [cell(RESIDUE_X, top(1) + 60)] }] };
    assert.deepEqual(printedTableFragments(snap, { sid: "s-t", fragments: [printedTable, beside] }).map((f) => f.box.x), [44.84, RESIDUE_X]);

    const images = [
      { page: 1, box: box(60, top(1) + 60, 300, 200), visible: true, identity: "image:a" },
      { page: 1, box: box(RESIDUE_X, top(1) + 60, 300, 200), visible: true, identity: "image:a" },
    ];
    assert.deepEqual(printedFigureBodyFragments(snap, "s-fig", images).map((f) => f.box.x), [60, RESIDUE_X]);

    const svgSnap = snapshot([page(1, { isLast: true })], [], [], [chart("svg:printed", 1, 44.84, "s-label"), chart("svg:beside", 1, RESIDUE_X, "s-label")]);
    assert.deepEqual(pagePlacement(svgSnap).target("svg-text", "svg:beside"), { placement: "outside-page", printed: 0 });
  });
});

describe("SVG evidence binds on the page of the SVG the target names (fifth audit round)", () => {
  const judgeWith = (snap: Snapshot, extra: Partial<Parameters<typeof runDocument>[0]>) =>
    runDocument({ path: "residue.html", snapshot: snap, infrastructure: [], ...extra },
      { activeRules: [RULES_BY_ID.get("svg/text-overflows-viewport")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
  const evidence = (binds: number) => [1, 2].map((n) => ({
    key: `residue#${n}`, page: n, path: `evidence/residue-page-00${n}.png`, origin: "pdf-raster" as const,
    pdfConformance: "verified" as const, conformance: null,
    overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: n === binds,
  }));

  it("binds a printed SVG's evaluation on its own page, never on the page of its copy recorded first", () => {
    // Red before: the engine took the first SVG carrying the label's source id — the copy beside
    // page 1 — so the evaluation claimed the evidence of page 1 while its finding, on page 2, did not.
    const snap = snapshot([page(1), page(2, { isLast: true })], [], [], [chart("svg:copy", 1, RESIDUE_X, "s-label"), chart("svg:printed", 2, 60, "s-label")]);
    for (const binds of [1, 2]) {
      const report = judgeWith(snap, { evidence: evidence(binds), boundSids: ["s-label"] });
      const measured = report.evaluations.filter((e) => e.targetRef.nodeKey === "svg:printed" && e.status === "measured");
      assert.equal(measured.length, 1, `binds=${binds}`);
      const finding = report.findings.find((f) => f.target.nodeKey === "svg:printed");
      assert.ok(finding, `binds=${binds}: no finding on the printed SVG`);
      assert.equal(measured[0]!.evidenceBound, binds === 2, `binds=${binds}: evaluation`);
      assert.equal(finding.evidence?.bindsFinding, binds === 2, `binds=${binds}: finding`);
    }
  });

  it("binds an SVG target by the SVG its node key names when another printed SVG carries the same text source id", () => {
    // Two printed SVGs, on pages 1 and 2, share the label's source id. The source-id fallback alone
    // takes the first SVG on a page — page 1 — for the target on page 2. Red if the node-key lookup
    // (`namedSvg`) is dropped: the evaluation of svg:second claimed page 1's evidence.
    const snap = snapshot([page(1), page(2, { isLast: true })], [], [], [chart("svg:first", 1, 60, "s-label"), chart("svg:second", 2, 60, "s-label")]);
    for (const binds of [1, 2]) {
      const report = judgeWith(snap, { evidence: evidence(binds), boundSids: ["s-label"] });
      const bound = (nodeKey: string) => report.evaluations.filter((e) => e.targetRef.nodeKey === nodeKey && e.status === "measured").map((e) => e.evidenceBound);
      assert.deepEqual(bound("svg:second"), [binds === 2], `binds=${binds}: svg:second`);
      assert.deepEqual(bound("svg:first"), [binds === 1], `binds=${binds}: svg:first`);
    }
  });
});

/**
 * Fifth audit round. A record or table fragment whose box TOUCHES the page while part of what it
 * painted lies entirely beside the page did not print whole: Paged.js stopped inside it and left
 * the rest in the overflow column. Measuring it as printed, or taking it for a print witness,
 * judges content no reader sees.
 */
describe("a straddling record or fragment did not print whole (fifth audit round)", () => {
  const TABLE_RULES = ["layout/table-header-not-repeated", "layout/table-column-drift"];
  const judgeWith = (snap: Snapshot, ids: string[]) => runDocument({ path: "residue.html", snapshot: snap, infrastructure: [] },
    { activeRules: ids.map((id) => RULES_BY_ID.get(id)!), optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const rows = (report: ReturnType<typeof judgeWith>, id: string) =>
    report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}:${e.status}:${e.reason ?? ""}`);
  const cell = (rowSid: string, text: string, x: number, y: number, tag = "td") =>
    ({ sid: `${rowSid}-c`, tag, text, colSpan: 1, rowSpan: 1, box: box(x, y, 180, 24), visible: true });
  const sourceRows = [
    { sid: "h", cells: [{ sid: "h-c", tag: "th", text: "Name", colSpan: 1, rowSpan: 1 }] },
    { sid: "r1", cells: [{ sid: "r1-c", tag: "td", text: "Alpha", colSpan: 1, rowSpan: 1 }] },
    { sid: "r2", cells: [{ sid: "r2-c", tag: "td", text: "Beta", colSpan: 1, rowSpan: 1 }] },
  ];

  /** Paged.js stopped on page 2 (the last) inside table s-t: Beta lies beside the page, printed nowhere. */
  function straddlingTable(straddle: boolean): Snapshot {
    const text = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const y = top(2) + 52.91;
    const betaX = straddle ? RESIDUE_X : 44.84;
    const betaY = straddle ? y : y + 48;
    const tableBox = straddle ? box(44.84, y, RESIDUE_X + 180 - 44.84, 48) : box(44.84, y, 180, 72);
    const fragment = { page: 2, flowReason: null, visible: true, box: tableBox,
      rows: [{ sid: "h", cells: [cell("h", "Name", 44.84, y, "th")] }, { sid: "r1", cells: [cell("r1", "Alpha", 44.84, y + 24)] },
        { sid: "r2", cells: [cell("r2", "Beta", betaX, betaY)] }] };
    const tableRecord: BlockRecord = { ...block("s-t", 0, 1, 2, tableBox), tag: "table", display: "table", lines: null };
    const cellRecords = fragment.rows.map((row) => block(`${row.sid}-c`, 0, 1, 2, row.cells[0]!.box));
    const snap = snapshot([page(1), page(2, { isLast: true })], [text, tableRecord, ...cellRecords], [line(text), ...cellRecords.map(line)]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"], rows: sourceRows, fragments: [fragment] }] };
    return snap;
  }

  it("declines a table whose fragment touches the page while one of its painted cells lies beside it", () => {
    // Red before: the fragment's box touched page 2, so the whole fragment counted as printed and
    // both table rules reported 1 of 1 measured, clean, for a table that lost its Beta row.
    const control = judgeWith(straddlingTable(false), TABLE_RULES);
    for (const id of TABLE_RULES) assert.deepEqual(rows(control, id), ["bl:s-t:0:measured:"], id);
    const report = judgeWith(straddlingTable(true), TABLE_RULES);
    for (const id of TABLE_RULES) {
      assert.deepEqual(rows(report, id), ["bl:s-t:0:not-measured:env/table-structure-unsupported"], id);
      assert.deepEqual([report.coverage[id]!.candidates, report.coverage[id]!.measured], [1, 0], id);
    }
  });

  it("takes no straddling table fragment for a witness: a copy of the table beside an earlier page stays a candidate", () => {
    // The straddling fragment on page 2 was the table's only witness; with it a fragment beside
    // page 1 was taken for its copy and left out.
    const snap = straddlingTable(true);
    const table = snap.tableIndex!.tables[0]!;
    const beside = { page: 1, flowReason: null, visible: true, box: box(RESIDUE_X, top(1) + 600, 180, 48),
      rows: [{ sid: "h", cells: [cell("h", "Name", RESIDUE_X, top(1) + 600, "th")] }, { sid: "r1", cells: [cell("r1", "Alpha", RESIDUE_X, top(1) + 624)] }] };
    assert.deepEqual(printedTableFragments(snap, { sid: table.sid, fragments: [beside, ...table.fragments] }).map((f) => f.page), [1, 2]);
  });

  /** A paragraph of 3 lines whose last line lies beside page `pageNumber`: one wide record. */
  function straddlingParagraph(pageNumber: number, fragmentIndex: number, fragmentCount: number): { record: BlockRecord; lines: TextLine[] } {
    const y = top(pageNumber) + 900;
    const record = prose(block("s-q", fragmentIndex, fragmentCount, pageNumber, box(44.84, y, RESIDUE_X + 704 - 44.84, 60), { lines: [0, 1, 2] }));
    const at = (index: number, x: number, ly: number): TextLine => ({ blockKey: record.nodeKey, index, box: box(x, ly, 700, 20), visible: true, ownText: true, width: 700, wordBoxes: null });
    return { record, lines: [at(0, 44.84, y), at(1, 44.84, y + 20), at(2, RESIDUE_X, top(pageNumber) + 52.91)] };
  }

  it("declines a block record whose visible line lies entirely beside its page, never measures it as printed", () => {
    // Red before: the record's box touched page 2, so it was placed on the page and judged with a
    // line no reader sees.
    const a = prose(block("s-a", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)));
    const { record, lines } = straddlingParagraph(2, 0, 1);
    const snap = snapshot([page(1), page(2, { isLast: true })], [a, record], [line(a), ...lines]);
    assert.equal(pagePlacement(snap).of(record), "outside-page");
    const report = run(snap);
    const rowsOf = report.evaluations.filter((e) => e.targetRef.nodeKey === record.nodeKey);
    assert.ok(rowsOf.some((e) => e.reason === "env/target-outside-page"), rowsOf.map((e) => `${e.ruleId}:${e.status}:${e.reason}`).join(", "));
    assert.ok(!rowsOf.some((e) => e.status === "measured"), rowsOf.map((e) => `${e.ruleId}:${e.status}:${e.reason}`).join(", "));
    // Control: the same paragraph with its third line on the page is on the page.
    const whole = snapshot([page(1), page(2, { isLast: true })], [a, record], [line(a), ...lines.slice(0, 2), { ...lines[2]!, box: box(44.84, top(2) + 940, 700, 20) }]);
    assert.equal(pagePlacement(whole).of(record), "page");
  });

  it("takes no straddling block record for a witness, and excuses a line inside a copy beside the page", () => {
    // The copy of s-q beside page 1 was excluded as residue on the witness of a record on page 2
    // that did not print whole.
    const copy = prose(block("s-q", 0, 2, 1, box(RESIDUE_X, top(1) + 600, 704, 60)));
    const { record, lines } = straddlingParagraph(2, 1, 2);
    const snap = snapshot([page(1), page(2, { isLast: true })], [copy, record], [line(copy), ...lines]);
    assert.equal(pagePlacement(snap).of(copy), "outside-page");
    // Control: a wrapper on page 2 whose descendant line lies inside a copy beside page 2 (its
    // element printed on page 3) did print: the line is the copy's, judged on its own.
    const wrapper: BlockRecord = { ...block("s-w", 0, 1, 2, box(44.84, top(2) + 52.91, RESIDUE_X + 704 - 44.84, 600)), tag: "section", display: "block", lines: [0, 1] };
    const figCopy = prose(block("s-f", 0, 2, 2, box(RESIDUE_X, top(2) + 300, 704, 100)));
    const figPrinted = prose(block("s-f", 1, 2, 3, box(44.84, top(3) + 52.91, 704, 100)));
    const wrapperLines: TextLine[] = [
      { blockKey: wrapper.nodeKey, index: 0, box: box(50, top(2) + 60, 600, 20), visible: true, ownText: true, width: 600, wordBoxes: null },
      { blockKey: wrapper.nodeKey, index: 1, box: box(RESIDUE_X + 6, top(2) + 306, 600, 20), visible: true, ownText: false, width: 600, wordBoxes: null },
    ];
    const nested = snapshot([page(1), page(2), page(3, { isLast: true })], [wrapper, figCopy, figPrinted], [...wrapperLines, line(figCopy), line(figPrinted)]);
    const placement = pagePlacement(nested);
    assert.equal(placement.of(wrapper), "page");
    assert.equal(placement.of(figCopy), "overflow-residue");
  });
});

/**
 * Sixth audit round. A line outside the page box is lost content only where Paged.js leaves what it
 * did not print: in the overflow column, beyond the page box's right edge and level with the page.
 * Authors move text off the screen on purpose in other directions — an image-replacement heading
 * (`text-indent: -9999px`), a visually-hidden label (`position: absolute; left: -10000px`), a label
 * pushed above the page — and those records printed whole.
 */
describe("only a part in the overflow column is lost beside the page (sixth audit round)", () => {
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const textLine = (of: BlockRecord, index: number, at: Box): TextLine =>
    ({ blockKey: of.nodeKey, index, box: at, visible: true, ownText: true, width: at.width, wordBoxes: null });
  const pageBoxes = new Map([[1, box(0, top(1), PAGE_W, PAGE_H)], [2, box(0, top(2), PAGE_W, PAGE_H)]]);
  const onPage = box(44.84, top(2) + 300, 704, 60);
  const judgeParts = (parts: Box[]) => judgePrint(pageBoxes, { page: 2, geometry: onPage, paint: "painted", parts });

  it("judges a part by direction: beside the page to the right in its rows, never left, above, below or of zero size", () => {
    // Red before: every part entirely outside the page box made the record partly off.
    assert.deepEqual(judgeParts([box(RESIDUE_X, top(2) + 52.91, 700, 20)]), { off: false, partlyOff: true, witness: false });
    assert.deepEqual(judgeParts([box(PAGE_W + 1, top(2) + PAGE_H - 10, 300, 20)]), { off: false, partlyOff: true, witness: false });
    for (const part of [
      box(-9999 + 44.84, top(2) + 300, 200, 20), // text-indent: -9999px
      box(-10000, top(2) + 320, 110, 20), // position: absolute; left: -10000px
      box(RESIDUE_X, top(2) - 9999, 700, 20), // beside, but above the page's rows
      box(RESIDUE_X, top(2) + PAGE_H + 9999, 700, 20), // beside, but below them
      box(RESIDUE_X, top(2) + 60, 0, 20), // zero width
      box(RESIDUE_X, top(2) + 60, 700, 0), // zero height
    ]) assert.deepEqual(judgeParts([box(50, top(2) + 300, 600, 20), part]), { off: false, partlyOff: false, witness: true }, JSON.stringify(part));
  });

  it("places an image-replacement heading and a paragraph with a visually-hidden label on the page, and the run stays clean", () => {
    // The measured repro (Paged.js 0.4.3, one A4 page): HEAD placed both outside the page and the
    // run ended insufficient-coverage.
    const heading: BlockRecord = { ...prose(block("s-h1", 0, 1, 1, box(75.59, top(1) + 75.59, 200, 40))), tag: "h1" };
    const paragraph = prose(block("s-p", 0, 1, 1, box(75.59, top(1) + 140, 642.5, 40), { lines: [0, 1] }));
    const plain = prose(block("s-plain", 0, 1, 1, box(75.59, top(1) + 200, 642.5, 20)));
    const lines = [
      textLine(heading, 0, box(75.59 - 9999, top(1) + 80, 150, 30)),
      textLine(paragraph, 0, box(75.59, top(1) + 140, 600, 20)),
      textLine(paragraph, 1, box(-10000, top(1) + 140, 110, 20)),
      textLine(plain, 0, box(75.59, top(1) + 200, 40, 20)),
    ];
    const snap = snapshot([page(1, { isLast: true })], [heading, paragraph, plain], lines);
    const placement = pagePlacement(snap);
    assert.deepEqual(snap.blocks.map((b) => `${b.nodeKey}=${placement.of(b)}`), ["bl:s-h1:0=page", "bl:s-p:0=page", "bl:s-plain:0=page"]);
    const report = run(snap);
    assert.deepEqual(report.evaluations.filter((e) => e.reason === "env/target-outside-page").map((e) => `${e.ruleId}@${e.targetRef.nodeKey}`), []);
    assert.equal(report.verdict, "clean");
    // Control: the paragraph's second line in the overflow column beside page 1 is lost content. Its
    // box spans the page and the column, as the browser reports a record fragmented between them.
    const spanning = { ...paragraph, box: box(75.59, top(1) + 52.91, RESIDUE_X + 600 - 75.59, 127.09) };
    const lost = snapshot([page(1, { isLast: true })], [heading, spanning, plain],
      lines.map((l) => l.index === 1 ? { ...l, box: box(RESIDUE_X, top(1) + 52.91, 600, 20) } : l));
    assert.equal(pagePlacement(lost).of(spanning), "outside-page");
  });

  it("keeps a table fragment with a cell moved off to the left, and declines one whose row lies in the overflow column", () => {
    const cell = (x: number, y: number) => ({ sid: "c", tag: "td", text: "x", colSpan: 1, rowSpan: 1, box: box(x, y, 180, 24), visible: true });
    const fragment = (x: number) => ({ page: 1, flowReason: null, visible: true, box: box(44.84, top(1) + 100, 180, 48),
      rows: [{ sid: "r1", cells: [cell(44.84, top(1) + 100)] }, { sid: "r2", cells: [cell(x, top(1) + 124)] }] });
    const snap = snapshot([page(1, { isLast: true })], []);
    assert.equal(judgeTableFragment(snap, fragment(-10000)).partlyOff, false);
    assert.equal(judgeTableFragment(snap, fragment(RESIDUE_X)).partlyOff, true);
  });
});

/**
 * Seventh audit round, reproduced with live Paged.js 0.4.3 (the live leaves are in
 * tests/live/overflow-residue.test.ts):
 *   - P1/P3: in `dir=rtl` the overflow column lies to the LEFT of the page (lost records at x =
 *     -1520 px beside a page box at x = 198), and text an author moves off the screen lies to the
 *     right. The side is the fragmentainer's inline end (`PageRecord.direction`).
 *   - P2: content that printed nowhere was declined rule by rule and absorbed by the 0.5 coverage
 *     floors: eight paragraphs missing from a one-page PDF came back clean.
 *   - P4: a wide table whose right-hand columns are clipped at the page edge printed every row; a
 *     clipped cell made the whole table declined and its true continuation findings vanished.
 *   - P5: a copy of content the collector keeps no record of (an inline SVG chart, a custom element)
 *     placed the wrapper that holds it outside the page, though the wrapper printed its heading.
 */
describe("the overflow column's side, lost content and clipped columns (seventh audit round)", () => {
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const textLine = (of: BlockRecord, index: number, at: Box, over: Partial<TextLine> = {}): TextLine =>
    ({ blockKey: of.nodeKey, index, box: at, visible: true, ownText: true, width: at.width, wordBoxes: null, ...over });
  /** The measured rtl page box: offset 198 px into the viewport. */
  const RTL_X = 198.31;
  const rtlPage = (n: number, over: Partial<PageRecord> = {}) =>
    page(n, { pageBox: box(RTL_X, top(n), PAGE_W, PAGE_H), contentBox: box(RTL_X + 75.59, top(n) + 75.59, 642.5, 971.33), direction: "rtl", ...over });
  /** Where Paged.js 0.4.3 left the measured rtl residue: one column pitch to the left of the content box. */
  const RTL_RESIDUE_X = -1520;

  it("takes a part left of an rtl page for lost, a part right of it for text moved off the screen", () => {
    const rtl = new Map([[1, { ...box(RTL_X, top(1), PAGE_W, PAGE_H), direction: "rtl" as const }]]);
    const onPage = box(RTL_X + 75.59, top(1) + 300, 642.5, 60);
    const judge = (part: Box) => judgePrint(rtl, { page: 1, geometry: onPage, paint: "painted", parts: [box(RTL_X + 80, top(1) + 300, 600, 20), part] });
    // Red before: only the right side was checked, so the lost rtl tail witnessed.
    assert.deepEqual(judge(box(RTL_RESIDUE_X, top(1) + 52.91, 614, 20)), { off: false, partlyOff: true, witness: false });
    // Red at HEAD before: a heading at text-indent: -9999px and RTLCSS's right: -10000px land right of an rtl page.
    assert.deepEqual(judge(box(RTL_X + 10566, top(1) + 80, 151, 30)), { off: false, partlyOff: false, witness: true });
    // An ltr page keeps its side.
    const ltr = new Map([[1, box(0, top(1), PAGE_W, PAGE_H)]]);
    assert.equal(judgePrint(ltr, { page: 1, geometry: onPage, paint: "painted", parts: [box(RTL_RESIDUE_X, top(1) + 52.91, 614, 20)] }).partlyOff, false);
    assert.equal(judgePrint(ltr, { page: 1, geometry: box(50, top(1) + 300, 600, 60), paint: "painted", parts: [box(RESIDUE_X, top(1) + 52.91, 614, 20)] }).partlyOff, true);
  });

  it("places a list item whose tail lies left of its rtl page outside the page, and the run is not clean", () => {
    // The measured repro (rtl-straddle2.html): one page, the li's head on it, its tail beside it to the left.
    const paragraphs = Array.from({ length: 3 }, (_, i) => prose(block(`s-p${i}`, 0, 1, 1, box(RTL_X + 75.59, top(1) + 75.59 + i * 60, 642.5, 40))));
    // The li's box spans its head on the page and its tail beside it, as measured: x -3313 to 876.
    const item: BlockRecord = { ...prose(block("s-li", 0, 1, 1, box(-3313, top(1) + 75.59, 876 + 3313, 900), { lines: [0, 1, 2] })), tag: "li", display: "list-item" };
    const lines = [
      ...paragraphs.map((p) => textLine(p, 0, box(p.box.x, p.box.y, 600, 20))),
      textLine(item, 0, box(RTL_X + 223, top(1) + 900, 614, 20)),
      textLine(item, 1, box(-3308, top(1) + 75.59, 314, 20)),
      textLine(item, 2, box(-2750, top(1) + 95.59, 338, 20)),
    ];
    const snap = snapshot([rtlPage(1, { isLast: true })], [...paragraphs, item], lines);
    assert.equal(pagePlacement(snap).of(item), "outside-page");
    const report = run(snap);
    assert.equal(report.verdict, "insufficient-coverage");
    assert.equal(report.exitReason, "env/content-not-printed");
    // Control: the same page read as ltr (a snapshot without the direction) never looks left.
    const { direction: _, ...ltrPage } = rtlPage(1, { isLast: true });
    const legacy = snapshot([ltrPage], [...paragraphs, item], lines);
    assert.equal(pagePlacement(legacy).of(item), "page");
  });

  it("does not take a line whose text is positioned out of the flow for a part lost beside the page", () => {
    // The WebAIM visually-hidden label wraps into 1 px lines; positioned absolutely, it never lies in an overflow column alone.
    // The box spans the line beside the page, so the record's own extent does not excuse it: only
    // `outOfFlow` does.
    const paragraph = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 140, RESIDUE_X + 48 - 44.84, 40), { lines: [0, 1] }));
    const lines = [textLine(paragraph, 0, box(50, top(1) + 140, 600, 20)), textLine(paragraph, 1, box(RESIDUE_X, top(1) + 140, 48, 20), { outOfFlow: true })];
    assert.equal(pagePlacement(snapshot([page(1, { isLast: true })], [paragraph], lines)).of(paragraph), "page");
    const inFlow = lines.map(({ outOfFlow: _, ...l }) => l);
    assert.equal(pagePlacement(snapshot([page(1, { isLast: true })], [paragraph], inFlow)).of(paragraph), "outside-page");
  });

  it("ends a run whose paragraphs printed nowhere with exit 4, whatever the coverage floors absorb", () => {
    // rtl-18.html: 18 paragraphs, 1 page, 8 of them in the overflow column. short-last-line measured 10 of 18: above its floor.
    const printed = Array.from({ length: 10 }, (_, i) => prose(block(`s-p${i}`, 0, 1, 1, box(RTL_X + 75.59, top(1) + 75.59 + i * 90, 642.5, 80), { lines: [0, 1] })));
    const lost = Array.from({ length: 8 }, (_, i) => prose(block(`s-q${i}`, 0, 1, 1, box(RTL_RESIDUE_X, top(1) + 75.59 + i * 90, 642.5, 80), { lines: [0, 1] })));
    const lines = [...printed, ...lost].flatMap((p) => [textLine(p, 0, box(p.box.x, p.box.y, 642.5, 20)), textLine(p, 1, box(p.box.x + 500, p.box.y + 20, 100, 20))]);
    const snap = snapshot([rtlPage(1, { isLast: true })], [...printed, ...lost], lines);
    const placement = pagePlacement(snap);
    assert.deepEqual(placement.lost.map((item) => `${item.block.sid}:${item.where}`), lost.map((p) => `${p.sid}:overflow-column`));
    const report = run(snap);
    assert.equal(report.coverage["type/short-last-line"]?.ok, true, "the premise: the floor absorbs the eight declines");
    assert.equal(report.verdict, "insufficient-coverage");
    assert.equal(exitCodeFor(report.verdict), 4);
    assert.equal(report.exitReason, "env/content-not-printed");
    const row = report.notMeasured.find((n) => n.reason === "env/content-not-printed");
    assert.deepEqual([row?.scope, row?.ruleId, row?.count], ["document", null, 8]);
    assert.match(row?.detail ?? "", /8 left in the paginator's overflow column/u);
  });

  it("raises no document-level decline for decoration moved off the page on purpose", () => {
    const paragraph = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)));
    // An absolutely positioned toast beside the page, a paragraph inside an off-canvas menu, a
    // visually-hidden heading to the left, and one hidden at opacity 0 in the overflow column.
    const toast: BlockRecord = { ...prose(block("s-toast", 0, 1, 1, box(PAGE_W + 400, top(1) + 60, 300, 40))), position: "absolute" };
    const menu: BlockRecord = { ...prose(block("s-nav", 0, 1, 1, box(PAGE_W + 20, top(1), 300, 600))), tag: "nav", position: "fixed" };
    const inMenu: BlockRecord = { ...prose(block("s-navp", 0, 1, 1, box(PAGE_W + 30, top(1) + 20, 280, 40))), outOfFlowAncestor: true };
    const hidden: BlockRecord = { ...prose(block("s-sr", 0, 1, 1, box(-10000, top(1) + 60, 300, 40))), tag: "h2" };
    const faded: BlockRecord = { ...prose(block("s-fade", 0, 1, 1, box(RESIDUE_X, top(1) + 60, 300, 40))), painted: false };
    const blocks = [paragraph, toast, menu, inMenu, hidden, faded];
    const snap = snapshot([page(1, { isLast: true })], blocks, blocks.filter((b) => b !== faded).map(line));
    assert.deepEqual(pagePlacement(snap).lost, []);
    const report = run(snap);
    assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/content-not-printed"), []);
    assert.notEqual(report.exitReason, "env/content-not-printed");
    // Control: the paragraph in the menu, out of the menu, lies beside the page in the flow.
    const { outOfFlowAncestor: _ancestor, ...outside } = inMenu;
    const loose = snapshot([page(1, { isLast: true })], [paragraph, outside], [paragraph, outside].map(line));
    assert.deepEqual(pagePlacement(loose).lost.map((item) => `${item.block.sid}:${item.where}`), ["s-navp:clipped"]);
  });

  it("measures a table whose right-hand column is clipped at the page edge, and reports the clipping on its own", () => {
    // widetable-bare-w.html, reduced: two rows of two cells over two pages; the second cell of every row lies past the page edge.
    const cell = (sid: string, x: number, y: number, tag = "td") => ({ sid, tag, text: sid, colSpan: 1, rowSpan: 1, box: box(x, y, 300, 24), visible: true });
    const clippedX = PAGE_W + 100;
    const y1 = top(1) + 900, y2 = top(2) + 52.91;
    const fragments = [
      { page: 1, flowReason: null, visible: true, box: box(44.84, y1, clippedX + 300 - 44.84, 48),
        rows: [{ sid: "h", cells: [cell("h-a", 44.84, y1, "th"), cell("h-b", clippedX, y1, "th")] }, { sid: "r1", cells: [cell("r1-a", 44.84, y1 + 24), cell("r1-b", clippedX, y1 + 24)] }] },
      { page: 2, flowReason: null, visible: true, box: box(44.84, y2, clippedX + 300 - 44.84, 24),
        rows: [{ sid: "r2", cells: [cell("r2-a", 44.84, y2), cell("r2-b", clippedX, y2)] }] },
    ];
    const tableRecords: BlockRecord[] = fragments.map((f, i) => ({ ...block("s-t", i, 2, f.page, f.box), tag: "table", display: "table", lines: null }));
    const cellRecords = fragments.flatMap((f) => f.rows.flatMap((row) => row.cells.map((c) => block(c.sid, 0, 1, f.page, c.box))));
    const snap = snapshot([page(1), page(2, { isLast: true })], [prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 800))), ...tableRecords, ...cellRecords]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"],
      rows: [{ sid: "h", cells: [{ sid: "h-a", tag: "th", text: "h-a", colSpan: 1, rowSpan: 1 }, { sid: "h-b", tag: "th", text: "h-b", colSpan: 1, rowSpan: 1 }] },
        ...["r1", "r2"].map((sid) => ({ sid, cells: [{ sid: `${sid}-a`, tag: "td", text: `${sid}-a`, colSpan: 1, rowSpan: 1 }, { sid: `${sid}-b`, tag: "td", text: `${sid}-b`, colSpan: 1, rowSpan: 1 }] }))],
      fragments }] };
    for (const fragment of fragments) assert.equal(judgeTableFragment(snap, fragment).partlyOff, false, `page ${fragment.page}`);
    const report = runDocument({ path: "wide.html", snapshot: snap, infrastructure: [] },
      { activeRules: [RULES_BY_ID.get("layout/table-header-not-repeated")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    // Red before: the table was declined (env/table-structure-unsupported) and the true finding vanished.
    assert.deepEqual(report.findings.map((f) => `${f.ruleId}@${f.page}`), ["layout/table-header-not-repeated@2"]);
    // The three clipped cells printed nowhere: a document-level decline, exit 4.
    const row = report.notMeasured.find((n) => n.reason === "env/content-not-printed");
    assert.deepEqual([row?.count, report.verdict], [3, "insufficient-coverage"]);
    assert.match(row?.detail ?? "", /3 beyond the page's inline-end edge, clipped/u);
    // Control: a whole row beside the page, in the overflow column, still declines the fragment.
    const residue = { ...fragments[1]!, rows: [{ sid: "r2", cells: [cell("r2-a", RESIDUE_X, y2), cell("r2-b", RESIDUE_X + 300, y2)] }, { sid: "r1", cells: [cell("r1-a", 44.84, y2 + 24)] }] };
    assert.equal(judgeTableFragment(snap, residue).partlyOff, true);
  });

  it("excuses a wrapper's line beside the page when its element printed on a later page: a copy of content with no record", () => {
    // svg2-20.html, reduced: a section on page 1 holds its h2 and an inline SVG chart whose copy
    // Paged.js left beside page 1; the chart printed on page 2, in the section's next fragment.
    const section = (i: number, pageNumber: number, at: Box): BlockRecord =>
      ({ ...block("s-sec", i, 2, pageNumber, at, { lines: [0, 1] }), tag: "section", display: "block" });
    // Its box spans the copy beside the page, as measured on svg-residue-wrapper.html (x 84 to 4313).
    const first = section(0, 1, box(44.84, top(1) + 52.91, RESIDUE_X + 704 - 44.84, 900));
    const second = section(1, 2, box(44.84, top(2) + 52.91, 704, 900));
    const heading: BlockRecord = { ...prose(block("s-h2", 0, 1, 1, box(44.84, top(1) + 900, 704, 30))), tag: "h2" };
    const lines = [
      textLine(first, 0, box(50, top(1) + 900, 300, 30), { ownText: false }),
      textLine(first, 1, box(RESIDUE_X + 20, top(1) + 60, 180, 16)), // a chart label of the copy
      textLine(second, 0, box(64, top(2) + 60, 180, 16)), // the same label, printed
      line(heading),
    ];
    const snap = snapshot([page(1), page(2, { isLast: true })], [first, heading, second], lines);
    // Red before: the first fragment was placed outside the page, and its h2's widow and orphan went unmeasured with it.
    assert.equal(pagePlacement(snap).of(first), "page");
    assert.deepEqual(pagePlacement(snap).lost, []);
    // Control: without a later fragment (the tail Paged.js stopped in on the last page) the line is lost.
    const last = snapshot([page(1, { isLast: true })], [{ ...first, fragmentCount: 1 }, heading], lines.slice(0, 2).concat(line(heading)));
    assert.equal(pagePlacement(last).of(last.blocks[0]!), "outside-page");
    assert.equal(pagePlacement(last).lost.length, 1);
  });

  it("refuses a snapshot whose direction or out-of-flow flag is malformed", () => {
    const paragraph = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)));
    const bad = snapshot([page(1, { isLast: true, direction: "up" as never })], [paragraph], [{ ...line(paragraph), outOfFlow: "yes" as never }]);
    const report = run(bad);
    assert.equal(report.verdict, "infrastructure");
    assert.match(report.infrastructure[0]?.detail ?? "", /PageRecord\.direction, TextLine\.outOfFlow/u);
  });
});

describe("positioned ancestors, ink, row evidence and witness agreement (fifth review round)", () => {
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const judgeWith = (snap: Snapshot, id: string, extra: Partial<Parameters<typeof runDocument>[0]> = {}) =>
    runDocument({ path: "residue.html", snapshot: snap, infrastructure: [], ...extra },
      { activeRules: [RULES_BY_ID.get(id)!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
  const textLine = (of: BlockRecord, index: number, at: Box, over: Partial<TextLine> = {}): TextLine =>
    ({ blockKey: of.nodeKey, index, box: at, visible: true, ownText: true, width: at.width, wordBoxes: null, ...over });
  const lostKeys = (snap: Snapshot) => pagePlacement(snap).lost.map((item) => `${item.block.nodeKey}:${item.where}`);

  it("does not let an unrelated positioned panel beside the page excuse a paragraph lost there", () => {
    // Red before: the paragraph lay geometrically inside an invisible off-canvas panel and was taken
    // for its content; the run was clean. Only a recorded positioned ancestor excuses a record.
    const paragraph = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)));
    const lostP = prose(block("s-lost", 0, 1, 1, box(RESIDUE_X, top(1) + 60, 300, 40)));
    const panel: BlockRecord = { ...block("s-panel", 0, 1, 1, box(RESIDUE_X - 100, top(1), 800, 900)), tag: "aside", display: "block", position: "absolute", painted: false };
    const snap = snapshot([page(1, { isLast: true })], [paragraph, panel, lostP], [line(paragraph), line(lostP)]);
    assert.deepEqual(lostKeys(snap), ["bl:s-lost:0:overflow-column"]);
    assert.equal(run(snap).exitReason, "env/content-not-printed");
  });

  it("does not claim the child of a positioned panel that touches the page lost when it lies beside it", () => {
    // Red before: the panel touched the page, so no off-page box contained the child, and an
    // off-canvas panel's own content ended the run with exit 4.
    const paragraph = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)));
    const panel: BlockRecord = { ...block("s-panel", 0, 1, 1, box(600, top(1), 2400, 300)), tag: "aside", display: "block", position: "absolute" };
    const child: BlockRecord = { ...prose(block("s-child", 0, 1, 1, box(RESIDUE_X, top(1) + 20, 300, 40))), outOfFlowAncestor: true };
    const snap = snapshot([page(1, { isLast: true })], [paragraph, panel, child], [line(paragraph), line(child)]);
    assert.deepEqual(lostKeys(snap), []);
    assert.notEqual(run(snap).exitReason, "env/content-not-printed");
    // Control: the same record without the recorded ancestor is lost.
    const { outOfFlowAncestor: _ancestor, ...looseChild } = child;
    const loose = snapshot([page(1, { isLast: true })], [paragraph, panel, looseChild], [line(paragraph), line(child)]);
    assert.deepEqual(lostKeys(loose), ["bl:s-child:0:overflow-column"]);
  });

  it("claims only a record with ink lost: an empty spacer the browser calls visible is not content", () => {
    // Red before: a painted, empty box beside the page ended an otherwise clean run with exit 4.
    const paragraph = prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)));
    const spacer: BlockRecord = { ...block("s-spacer", 0, 1, 1, box(RESIDUE_X, top(1) + 60, 300, 40)), tag: "div", display: "block",
      painted: true, paint: { decoration: [], inkElements: 0 }, lines: [] };
    const snap = snapshot([page(1, { isLast: true })], [paragraph, spacer], [line(paragraph)]);
    assert.equal(pagePlacement(snap).of(spacer), "outside-page", "the spacer itself stays declined rule by rule");
    assert.deepEqual(lostKeys(snap), []);
    assert.notEqual(run(snap).exitReason, "env/content-not-printed");
    // Control: the same box with a decoration of its own, or with an image, is content.
    for (const paint of [{ decoration: ["background-color" as const], inkElements: 0 }, { decoration: [], inkElements: 1 }]) {
      const inked = snapshot([page(1, { isLast: true })], [paragraph, { ...spacer, paint }], [line(paragraph)]);
      assert.deepEqual(lostKeys(inked), ["bl:s-spacer:0:overflow-column"], JSON.stringify(paint));
    }
  });

  it("judges a table's records by rows: text clipped in a cell that straddles the page edge is the cell's loss", () => {
    // A two-page table whose right-hand cell straddles the page edge, its right-aligned text entirely
    // past it. Red before: the table's continuation record had that text as a part beside the page,
    // was placed outside it, the header rule's finding was withdrawn, and the loss was called the
    // overflow column.
    const W = 1100;
    const cell = (sid: string, x: number, y: number, width: number, tag = "td") => ({ sid, tag, text: sid, colSpan: 1, rowSpan: 1, box: box(x, y, width, 24), visible: true });
    const y1 = top(1) + 900, y2 = top(2) + 52.91;
    const row = (sid: string, y: number, tag = "td") => ({ sid, cells: [cell(`${sid}-a`, 44.84, y, 600, tag), cell(`${sid}-b`, 644.84, y, 500, tag)] });
    const fragments = [
      { page: 1, flowReason: null, visible: true, box: box(44.84, y1, W, 48), rows: [row("h", y1, "th"), row("r1", y1 + 24)] },
      { page: 2, flowReason: null, visible: true, box: box(44.84, y2, W, 24), rows: [row("r2", y2)] },
    ];
    const table = (n: number, pageNumber: number, at: Box): BlockRecord => ({ ...block("s-t", n, 2, pageNumber, at), tag: "table", display: "table", lines: null });
    const tr = (sid: string, pageNumber: number, y: number): BlockRecord => ({ ...block(sid, 0, 1, pageNumber, box(44.84, y, W, 24)), tag: "tr", display: "table-row", lines: null });
    const td = (sid: string, pageNumber: number, y: number): BlockRecord => block(sid, 0, 1, pageNumber, box(644.84, y, 500, 24));
    const records = [table(0, 1, fragments[0]!.box), tr("s-h", 1, y1), tr("s-r1", 1, y1 + 24), td("s-r1-b", 1, y1 + 24),
      table(1, 2, fragments[1]!.box), tr("s-r2", 2, y2), td("s-r2-b", 2, y2)];
    // The right-aligned figure in each right-hand cell lies past the page edge (793.69), inside its cell.
    const figure = (of: BlockRecord, y: number) => textLine(of, 0, box(1040, y + 4, 90, 16));
    const lines = records.flatMap((record) => {
      const y = record.box.y;
      if (record.tag === "table") return [];
      return [figure(record, y)];
    });
    const tableLines = [figure(records[0]!, y1 + 24), figure(records[4]!, y2)];
    const snap = snapshot([page(1), page(2, { isLast: true })], records, [...lines, ...tableLines]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: ["h"],
      rows: ["h", "r1", "r2"].map((sid) => ({ sid, cells: ["a", "b"].map((side) =>
        ({ sid: `${sid}-${side}`, tag: sid === "h" ? "th" : "td", text: `${sid}-${side}`, colSpan: 1, rowSpan: 1 })) })), fragments }] };
    const placement = pagePlacement(snap);
    for (const record of records.filter((r) => r.tag !== "td")) assert.equal(placement.of(record), "page", record.nodeKey);
    const report = judgeWith(snap, "layout/table-header-not-repeated");
    assert.deepEqual(report.findings.map((f) => `${f.ruleId}@${f.target.nodeKey}`), ["layout/table-header-not-repeated@bl:s-t:1"]);
    // The clipped figures are the cells' loss, and they lie just past the edge: clipped, not the overflow column.
    assert.deepEqual(lostKeys(snap), ["bl:s-r1-b:0:clipped", "bl:s-r2-b:0:clipped"]);
  });

  it("makes a table copy only on a page where both inventories witness it", () => {
    // Page 1 witnesses in both; beside page 2 lie a record and a fragment; page 3 has a witnessing
    // record but a fragment with a row beside the page. Red before: the record beside page 2 was
    // residue (witnessed by the page-3 record) while its fragment was kept (no later fragment
    // witness) — the two inventories decided one copy differently.
    const at = (pageNumber: number, x: number) => box(x, top(pageNumber) + 52.91, 180, 24);
    const fragment = (pageNumber: number, x: number, rows: Box[]) => ({ page: pageNumber, flowReason: null, visible: true, box: at(pageNumber, x),
      rows: rows.map((cellBox, n) => ({ sid: `r${n}`, cells: [{ sid: `r${n}-c`, tag: "td", text: "x", colSpan: 1, rowSpan: 1, box: cellBox, visible: true }] })) });
    const fragments = [
      fragment(1, 44.84, [at(1, 44.84)]),
      fragment(2, RESIDUE_X, [at(2, RESIDUE_X)]),
      fragment(3, 44.84, [at(3, 44.84), box(RESIDUE_X, top(3) + 80, 180, 24)]),
    ];
    const tableRecord = (n: number, pageNumber: number, x: number): BlockRecord => ({ ...block("s-t", n, 3, pageNumber, at(pageNumber, x)), tag: "table", display: "table" });
    const records = [tableRecord(0, 1, 44.84), tableRecord(1, 2, RESIDUE_X), tableRecord(2, 3, 44.84)];
    const snap = snapshot([page(1), page(2), page(3, { isLast: true })], records, records.map(line));
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: [], rows: [], fragments }] };
    const placement = pagePlacement(snap);
    assert.equal(placement.of(records[1]!), "outside-page");
    assert.deepEqual(printedTableFragments(snap, snap.tableIndex.tables[0]!).map((f) => f.page), [1, 2, 3]);
  });

  it("does not take a zero SVG viewport at the origin for an SVG beside a later page", () => {
    // Red before: a 0x0 viewport touches page 1 and no later page, so the same SVG was on the page on
    // page 1 and outside it on page 2.
    const zero = { ...chart("svg:z", 2, 0, "s-z"), viewportScreen: box(0, 0, 0, 0) };
    const snap = snapshot([page(1), page(2, { isLast: true })], [], [], [zero]);
    assert.equal(pagePlacement(snap).target("svg-text", "svg:z")?.placement, "page");
  });

  it("excludes a wrapper's line inside an SVG copy beside the page even when its element prints on no later page", () => {
    // A section that ends on page 1 holds an inline chart whose copy lies beside page 1; the chart
    // printed on page 2 (shared label source id). Red before: the copy's label made the printed
    // section partly off its page and the run ended with exit 4.
    // The section's box spans the copy beside the page, as the browser reports it.
    const section: BlockRecord = { ...block("s-sec", 0, 1, 1, box(44.84, top(1) + 52.91, RESIDUE_X + 704 - 44.84, 400)), tag: "section", display: "block" };
    const copy = chart("svg:copy", 1, RESIDUE_X, "s-label");
    const printed = chart("svg:printed", 2, 60, "s-label");
    const heading = textLine(section, 0, box(44.84, top(1) + 60, 300, 20));
    const label = textLine(section, 1, copy.texts[0]!.boxScreen);
    const snap = snapshot([page(1), page(2, { isLast: true })], [section], [heading, label], [copy, printed]);
    assert.equal(pagePlacement(snap).of(section), "page");
    assert.deepEqual(lostKeys(snap), []);
    // Control: without the printed twin the chart beside the page is no copy, and its label is a part.
    const alone = snapshot([page(1), page(2, { isLast: true })], [section], [heading, label], [copy]);
    assert.equal(pagePlacement(alone).of(section), "outside-page");
  });

  it("binds a generated target with a node key of its own to no record, not to its table's first record", () => {
    // Red before: the (sid, fragmentIndex 0) fallback bound a table's column-edge target on the page
    // of the table's first record — here a copy beside page 1 — and reported its evidence bound.
    const id = "layout/generated-probe";
    const probe = defineRule(
      { id, severity: "warn", proofSource: null, calibrated: false, experimental: false, unit: "px", defaultOptions: {}, summary: "generated target", declines: ["env/table-structure-unsupported"] },
      () => ({ findings: [], candidates: 1, measured: 0,
        notMeasured: [declined({ scope: "block", ruleId: id, reason: "env/table-structure-unsupported", target: { keyType: "generated", nodeKey: "table-column-edge:s-t:left", sid: "s-t" } })],
        evaluations: [targetEvaluation({ ruleId: id, keyType: "generated", nodeKey: "table-column-edge:s-t:left", sid: "s-t", status: "not-measured", reason: "env/table-structure-unsupported" })] }),
    );
    const copy: BlockRecord = { ...block("s-t", 0, 2, 1, box(RESIDUE_X, top(1) + 600, 180, 24)), tag: "table", display: "table" };
    const snap = snapshot([page(1), page(2, { isLast: true })], [copy], []);
    const evidence = [{ key: "page#1", page: 1, path: "evidence/page-001.png", origin: "pdf-raster" as const, pdfConformance: "verified" as const,
      conformance: null, overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: true }];
    const report = runDocument({ path: "residue.html", snapshot: snap, infrastructure: [], evidence, boundSids: ["s-t"] },
      { activeRules: [probe], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    assert.deepEqual(report.evaluations.filter((e) => e.ruleId === id).map((e) => `${e.targetRef.nodeKey}:${e.evidenceBound}`), ["table-column-edge:s-t:left:false"]);
  });

  it("refuses a malformed table inventory with a structured report, never an exception", () => {
    // Red before: validation named TableIndex.fragment, and evidence binding then placed the
    // snapshot anyway and threw a TypeError out of runDocument.
    const tableRecord: BlockRecord = { ...block("s-t", 0, 1, 1, box(44.84, top(1) + 200, 180, 24)), tag: "table", display: "table" };
    const snap = snapshot([page(1, { isLast: true })], [prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40))), tableRecord]);
    snap.tableIndex = { complete: true, tables: [{ sid: "s-t", headerRowSids: [], rows: [], fragments: [{ page: 1, flowReason: null, visible: true, box: box(44.84, top(1) + 200, 180, 24), rows: null as never }] }] };
    const report = run(snap);
    assert.equal(report.verdict, "infrastructure");
    assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && /TableIndex\.fragment/u.test(event.detail)), JSON.stringify(report.infrastructure));
  });

  it("documents its known limit: image-only content beside its printed wrapper is not claimed lost", () => {
    // Known limit (docs/known-limits.md): a shape-only SVG left beside the page while its wrapper's
    // text printed — the wrapper has ink but no part beside the page, and the SVG has no text target.
    const wrapper: BlockRecord = { ...block("s-fig", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 400)), tag: "figure", display: "block",
      paint: { decoration: [], inkElements: 1 } };
    const shapes = { ...chart("svg:shape", 1, RESIDUE_X, "s-none"), texts: [], textTargetCount: 0 };
    const snap = snapshot([page(1, { isLast: true })], [wrapper], [textLine(wrapper, 0, box(44.84, top(1) + 60, 300, 20))], [shapes]);
    assert.deepEqual(lostKeys(snap), []);
  });
});

/**
 * Precision hunt (2026-12-21), each reproduced with live Paged.js 0.4.3 (the live leaves are in
 * tests/live/overflow-residue.test.ts):
 *   - P2: an `rtl` section's image-replacement heading (`text-indent: -9999px`) on an `ltr` page
 *     pushes its line past the heading's RIGHT edge, on the side where the overflow column lies.
 *   - P3: a screen-reader data table and a screen-only chart copy at `left: -10000px` were declined
 *     as env/target-outside-page and pulled gating rules below their floors (exit 4).
 *   - P4: two blank continuation pages 0.11.1 reported went unreported: one held only a 0 px fragment
 *     renumbered first in its printed chain, one only the continuation of an element positioned off
 *     the page.
 */
describe("precision hunt (2026-12-21)", () => {
  const textLine = (of: BlockRecord, index: number, at: Box): TextLine =>
    ({ blockKey: of.nodeKey, index, box: at, visible: true, ownText: true, width: at.width, wordBoxes: null });

  it("does not take a line entirely beside its own record's box for a part lost beside the page", () => {
    // Measured on ltr-rtl-section-ir.html: the h2's box at x 526..726, its line at 10615..10725.
    const intro: BlockRecord = { ...block("s-p", 0, 1, 1, box(75.59, top(1) + 75.59, 642.5, 60)), tag: "p", display: "block" };
    const heading: BlockRecord = { ...block("s-h2", 0, 1, 1, box(526, top(1) + 150, 200, 40)), tag: "h2", display: "block" };
    const section: BlockRecord = { ...block("s-sec", 0, 1, 1, box(75.59, top(1) + 150, 642.5, 200), { lines: null }), tag: "section", display: "block" };
    const ir = box(10615, top(1) + 155, 110, 20);
    const lines = [textLine(intro, 0, box(75.59, top(1) + 75.59, 600, 20)), textLine(heading, 0, ir)];
    const snap = snapshot([page(1, { isLast: true })], [intro, section, heading], lines);
    const placement = pagePlacement(snap);
    assert.deepEqual(snap.blocks.map((b) => `${b.nodeKey}=${placement.of(b)}`), ["bl:s-p:0=page", "bl:s-sec:0=page", "bl:s-h2:0=page"]);
    assert.deepEqual(placement.lost, []);
    const report = run(snap);
    assert.notEqual(report.exitReason, "env/content-not-printed");
    assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/target-outside-page" || n.reason === "env/content-not-printed"), []);
    // Control: a heading whose box spans the line — what the browser reports for a record Paged.js
    // fragmented between the page and its overflow column — did not print whole.
    const spanning = { ...heading, box: box(526, top(1) + 150, 10725 - 526, 40) };
    const lost = snapshot([page(1, { isLast: true })], [intro, section, spanning], lines);
    assert.equal(pagePlacement(lost).of(spanning), "outside-page");
    assert.deepEqual(pagePlacement(lost).lost.map((item) => item.block.nodeKey), ["bl:s-h2:0"]);
    assert.equal(run(lost).exitReason, "env/content-not-printed");
  });
  it("excludes a target its author positioned off the page on the inline-start side, and declines one beside the page", () => {
    // offscreen-positioned-targets.html, reduced: a WebAIM-hidden table (position: absolute;
    // left: -10000px) with break-inside: avoid, its row under it, and an SVG chart copy in a
    // positioned container off the page.
    const prose: BlockRecord = { ...block("s-p", 0, 1, 1, box(75.59, top(1) + 75.59, 642.5, 60)), tag: "p", display: "block" };
    const hidden = (x: number): BlockRecord[] => [
      { ...block("s-t", 0, 1, 1, box(x, top(1) + 300, 92, 140)), tag: "table", display: "table", position: "absolute", lines: null,
        effectiveStyle: { ...block("s-t", 0, 1, 1, box(0, 0, 1, 1)).effectiveStyle, breakInside: "avoid" } },
      { ...block("s-td", 0, 1, 1, box(x, top(1) + 300, 45, 28)), outOfFlowAncestor: true },
    ];
    const container = (x: number): BlockRecord =>
      ({ ...block("s-div", 0, 1, 1, box(x, top(1) + 50, 642.5, 300)), tag: "div", display: "block", position: "absolute", lines: null });
    const svgAt = (x: number) => chart("svg:screen", 1, x, "s-label");
    const judgeAt = (x: number, inFlow = false) => {
      const blocks = [prose, ...hidden(x), container(x)].map((b): BlockRecord => {
        if (!inFlow) return b;
        const { outOfFlowAncestor: _, ...rest } = b;
        return { ...rest, position: "static" };
      });
      return run(snapshot([page(1, { isLast: true })], blocks, blocks.filter((b) => b.tag === "td" || b.tag === "p").map(line), [svgAt(x + 10)]));
    };
    const left = judgeAt(-10000);
    const rows = left.evaluations.filter((e) => ["bl:s-t:0", "bl:s-td:0", "svg:screen"].includes(e.targetRef.nodeKey));
    assert.ok(rows.some((e) => e.ruleId === "layout/unbreakable-block-too-tall") && rows.some((e) => e.ruleId === "svg/text-overflows-viewport"),
      rows.map((e) => `${e.ruleId}@${e.targetRef.nodeKey}`).join(", "));
    assert.deepEqual([...new Set(rows.map((e) => `${e.status}:${e.reason}:${e.countsTowardCoverage}`))], ["excluded:rule/target-positioned-off-page:false"]);
    assert.deepEqual(left.notMeasured.filter((n) => n.reason === "env/target-outside-page"), []);
    assert.deepEqual(left.findings.map((f) => f.ruleId), []);
    assert.equal(left.verdict, "clean");
    // Controls: positioned beside the page on its inline-end side (where Paged.js leaves what it did
    // not print), or in the flow, the same targets stay declined and counted.
    for (const control of [judgeAt(RESIDUE_X), judgeAt(-10000, true)]) {
      const declinedRules = new Set(control.notMeasured.filter((n) => n.reason === "env/target-outside-page").map((n) => n.ruleId));
      assert.ok(declinedRules.has("layout/unbreakable-block-too-tall") && declinedRules.has("svg/text-overflows-viewport"), JSON.stringify([...declinedRules]));
      assert.notEqual(control.verdict, "clean");
    }
  });
  it("reports a blank page holding only a 0 px fragment that its element's copy made first in the printed chain", () => {
    // fz1-01.html, page 19: the figure's copy beside page 18, a 0 px fragment of it on page 19, the
    // figure on page 20. Red before: the fragment was renumbered 0, opened page 19, and the blank
    // page was measured clean.
    const judgeOrphaned = (snap: Snapshot) => runDocument({ path: "residue.html", snapshot: snap, infrastructure: [] },
      { activeRules: [RULES_BY_ID.get("layout/orphaned-continuation-page")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    const prose: BlockRecord = { ...block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 900)), tag: "p", display: "block" };
    const copy = figureStyle(block("s-fig", 0, 3, 1, box(RESIDUE_X, top(1) + 52.91, 704, 961.45)));
    // Measured there: 16 px below the content box's top (the figure's margin), 0 px tall, no ink.
    const empty = figureStyle(block("s-fig", 1, 3, 2, box(84.84, top(2) + 52.91 + 16, 664, 0)));
    const printed = figureStyle(block("s-fig", 2, 3, 3, box(44.84, top(3) + 52.91, 704, 961.45)));
    const blank = { vertical: 0, topGap: 0, net: 0, area: 0 };
    const pages = [page(1), page(2, { fill: blank }), page(3, { isLast: true })];
    const snap = snapshot(pages, [prose, copy, empty, printed], [line(prose)]);
    assert.equal(pagePlacement(snap).of(copy), "overflow-residue");
    assert.deepEqual(pagePlacement(snap).chain(empty), { index: 0, count: 2 });
    assert.deepEqual(judgeOrphaned(snap).findings.map((f) => `${f.ruleId}@${f.page}`), ["layout/orphaned-continuation-page@2"]);
    // Control: a fragment that paints (a visible line) opens the page it is on.
    const painted = snapshot(pages, [prose, copy, empty, printed], [line(prose), { ...line(empty), box: box(90, top(2) + 52.91 + 16, 600, 20) }]);
    assert.deepEqual(judgeOrphaned(painted).findings.map((f) => `${f.ruleId}@${f.page}`), []);
  });

  it("reports a blank trailing page that holds only the continuation of an element positioned off the page", () => {
    // offscreen-svg-nb.html, page 5. Red before: off-page records left the page's flow empty, and a
    // page with no flow carries no continuation.
    const judgeOrphaned = (snap: Snapshot) => runDocument({ path: "offscreen.html", snapshot: snap, infrastructure: [] },
      { activeRules: [RULES_BY_ID.get("layout/orphaned-continuation-page")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    const prose: BlockRecord = { ...block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 900)), tag: "p", display: "block" };
    const offscreen = (index: number, pageNumber: number, y: number): BlockRecord =>
      ({ ...block("s-div", index, 2, pageNumber, box(-10000, top(pageNumber) + y, 704, 300)), tag: "div", display: "block", position: "absolute", lines: null });
    const blank = { vertical: 0, topGap: 0, net: 0, area: 0 };
    const pages = [page(1), page(2, { fill: blank, isLast: true })];
    const snap = snapshot(pages, [prose, offscreen(0, 1, 800), offscreen(1, 2, 52.91)], [line(prose)]);
    assert.deepEqual(judgeOrphaned(snap).findings.map((f) => `${f.ruleId}@${f.page}`), ["layout/orphaned-continuation-page@2"]);
    // Control: the element starting on that page is no continuation.
    const fresh = snapshot(pages, [prose, { ...offscreen(0, 2, 52.91), fragmentCount: 1 }], [line(prose)]);
    assert.deepEqual(judgeOrphaned(fresh).findings.map((f) => `${f.ruleId}@${f.page}`), []);
  });
});

/**
 * Re-audit six (2026-12-21, Codex and Gemini on 6486aad..e9a8a64). Each case was red on e9a8a64;
 * the browser-geometry halves (author clipping, a screen-only chart in a 1 px wrapper, an
 * image-replacement icon) are live leaves in tests/live/overflow-residue.test.ts and
 * tests/live/printed-lines.test.ts.
 */
describe("re-audit six (2026-12-21)", () => {
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const textLine = (of: BlockRecord, index: number, at: Box, over: Partial<TextLine> = {}): TextLine =>
    ({ blockKey: of.nodeKey, index, box: at, visible: true, ownText: true, width: at.width, wordBoxes: null, ...over });
  const lostKeys = (snap: Snapshot) => pagePlacement(snap).lost.map((item) => `${item.block.nodeKey}:${item.where}`);
  const paragraph = () => prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)));

  it("C1: never claims a record its author clipped lost, and excludes it instead of declining it", () => {
    // A carousel card beyond the right edge of an overflow: hidden track (live: author-clipped.html).
    const card: BlockRecord = { ...prose(block("s-card", 0, 1, 1, box(PAGE_W + 130, top(1) + 200, 642, 24))), clipped: true };
    const snap = snapshot([page(1, { isLast: true })], [paragraph(), card], [line(paragraph()), textLine(card, 0, box(PAGE_W + 130, top(1) + 202, 512, 19), { clipped: true })]);
    assert.deepEqual(lostKeys(snap), []);
    assert.deepEqual(pagePlacement(snap).target("block", card.nodeKey), { placement: "outside-page", printed: 0, positioned: true, clipped: true });
    const report = run(snap);
    assert.notEqual(report.exitReason, "env/content-not-printed");
    const rows = report.evaluations.filter((e) => e.targetRef.nodeKey === card.nodeKey);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((e) => e.reason === "rule/target-positioned-off-page" && e.countsTowardCoverage === false &&
      e.measurements.some((m) => m.name === "target-clipped-by-author" && m.value === true)), JSON.stringify(rows.map((e) => e.reason)));
    // Control: the same record without the clipping fact is content Paged.js lost.
    const { clipped: _, ...loose } = card;
    assert.deepEqual(lostKeys(snapshot([page(1, { isLast: true })], [paragraph(), loose], [line(paragraph()), textLine(loose, 0, box(PAGE_W + 130, top(1) + 202, 512, 19))])), ["bl:s-card:0:clipped"]);
    // A clipped line of a wrapper as wide as its clipped track (a card without a record of its own)
    // is no part lost beside the page.
    const wrapper: BlockRecord = { ...block("s-sec", 0, 1, 1, box(44.84, top(1) + 200, PAGE_W + 700, 60)), tag: "section", display: "block" };
    const wrapped = (over: Partial<TextLine>) => snapshot([page(1, { isLast: true })], [wrapper],
      [textLine(wrapper, 0, box(44.84, top(1) + 202, 600, 19)), textLine(wrapper, 1, box(PAGE_W + 130, top(1) + 232, 512, 19), over)]);
    assert.equal(pagePlacement(wrapped({ clipped: true })).of(wrapper), "page");
    assert.equal(pagePlacement(wrapped({})).of(wrapper), "outside-page");
  });

  it("C2: keeps the content-not-printed gate silent on a stored Snapshot 5–7, which records no author placement", () => {
    // A static paragraph inside an absolutely positioned panel beside the page; a Snapshot 7 has no
    // outOfFlowAncestor to say so. Red before: claimed lost, exit 4 where 0.11.1 was clean.
    const legacy = (b: BlockRecord): BlockRecord => (({ painted: _, ...rest }) => rest)(b) as BlockRecord;
    const child = legacy(prose(block("s-child", 0, 1, 1, box(RESIDUE_X, top(1) + 300, 300, 40))));
    const panel = legacy({ ...block("s-panel", 0, 1, 1, box(RESIDUE_X - 20, top(1) + 280, 400, 120)), tag: "aside", display: "block", position: "absolute", lines: null });
    const text = legacy(paragraph());
    const stored = { ...snapshot([page(1, { isLast: true })], [text, panel, child], [line(text), line(child)]), schemaVersion: 7 };
    assert.deepEqual(lostKeys(stored), []);
    assert.equal(run(stored).verdict, "clean");
    // Control: a Snapshot 8 that records no positioned ancestor for it claims it lost.
    const current = { ...stored, schemaVersion: SNAPSHOT_SCHEMA_VERSION };
    assert.deepEqual(lostKeys(current), ["bl:s-child:0:overflow-column"]);
    const limits = readFileSync(new URL("../../docs/known-limits.md", import.meta.url), "utf8").replace(/\s+/gu, " ");
    assert.ok(/Snapshot 5–7[^.]*never ends with `?env\/content-not-printed`?/u.test(limits), "docs/known-limits.md does not say that a stored Snapshot 5–7 never ends with env/content-not-printed");
  });

  it("C5: reports a blank page holding only a 1 px fragment that paints nothing, renumbered first after a copy", () => {
    const judgeOrphaned = (snap: Snapshot) => runDocument({ path: "residue.html", snapshot: snap, infrastructure: [] },
      { activeRules: [RULES_BY_ID.get("layout/orphaned-continuation-page")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    const text: BlockRecord = { ...block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 900)), tag: "p", display: "block" };
    const copy = figureStyle(block("s-fig", 0, 3, 1, box(RESIDUE_X, top(1) + 52.91, 704, 961.45)));
    const nothing = { decoration: [], inkElements: 0 };
    // Measured lines (none), as the collector records them: unmeasured lines prove no emptiness.
    const empty = { ...figureStyle(block("s-fig", 1, 3, 2, box(84.84, top(2) + 52.91 + 16, 664, 1))), paint: nothing, lines: [] };
    const printed = figureStyle(block("s-fig", 2, 3, 3, box(44.84, top(3) + 52.91, 704, 961.45)));
    const blank = { vertical: 0, topGap: 0, net: 0, area: 0 };
    const pages = [page(1), page(2, { fill: blank }), page(3, { isLast: true })];
    const snap = snapshot(pages, [text, copy, empty, printed], [line(text)]);
    assert.deepEqual(pagePlacement(snap).chain(empty), { index: 0, count: 2 }, "the premise: the copy renumbers the empty fragment first");
    assert.deepEqual(judgeOrphaned(snap).findings.map((f) => `${f.ruleId}@${f.page}`), ["layout/orphaned-continuation-page@2"]);
    // Control: a 1 px fragment with a border of its own paints, and opens its page.
    const bordered = snapshot(pages, [text, copy, { ...empty, paint: { decoration: ["border-top" as const], inkElements: 0 } }, printed], [line(text)]);
    assert.deepEqual(judgeOrphaned(bordered).findings.map((f) => `${f.ruleId}@${f.page}`), []);
  });

  it("C6 and G7: refuses a malformed Snapshot 7 without blocks with a structured report that names its schema", () => {
    const stored = { ...snapshot([page(1, { isLast: true })], [paragraph()], [line(paragraph())]), schemaVersion: 7 } as Snapshot;
    delete (stored as unknown as Record<string, unknown>).blocks;
    let report: ReturnType<typeof run> | null = null;
    assert.doesNotThrow(() => { report = run(stored); });
    assert.equal(report!.verdict, "infrastructure");
    const event = report!.infrastructure.find((item) => item.kind === "checker-crashed");
    assert.match(event?.detail ?? "", /schema 7 but lacks required fields: Snapshot\.blocks/u);
  });

  it("G2: never lets a positioned panel beside the page excuse the lost line of an in-flow paragraph straddling the edge", () => {
    const straddling = prose(block("s-wide", 0, 1, 1, box(44.84, top(1) + 300, 1000, 60)));
    const lines = [textLine(straddling, 0, box(44.84, top(1) + 300, 700, 19)), textLine(straddling, 1, box(PAGE_W + 30, top(1) + 330, 130, 19))];
    const panel: BlockRecord = { ...block("s-panel", 0, 1, 1, box(PAGE_W + 10, top(1), 400, 900)), tag: "aside", display: "block", position: "fixed", lines: null };
    const snap = snapshot([page(1, { isLast: true })], [paragraph(), panel, straddling], [line(paragraph()), ...lines]);
    assert.equal(pagePlacement(snap).of(straddling), "outside-page");
    assert.deepEqual(lostKeys(snap), ["bl:s-wide:0:clipped"]);
    // Control: an in-flow record beside the page (a copy or lost content nested in a wrapper) still
    // accounts for a line inside it.
    const inFlow = { ...panel, position: "static" };
    assert.equal(pagePlacement(snapshot([page(1, { isLast: true })], [paragraph(), inFlow, straddling], [line(paragraph()), ...lines])).of(straddling), "page");
  });

  it("G3: takes no SVG with a 0 x 0 viewport, or on a page without a page box, for the witness of a copy", () => {
    const copy = chart("svg:copy", 1, RESIDUE_X, "s-label");
    const zero = { ...chart("svg:zero", 2, 60, "s-label"), viewportScreen: box(0, 0, 0, 0) };
    const noBox = chart("svg:nobox", 2, 60, "s-label");
    const pageWithout = (({ pageBox: _, ...rest }) => rest)(page(2, { isLast: true })) as PageRecord;
    assert.equal(pagePlacement(snapshot([page(1), page(2, { isLast: true })], [], [], [copy, zero])).target("svg-text", "svg:copy")?.placement, "outside-page");
    assert.equal(pagePlacement(snapshot([page(1), pageWithout], [], [], [copy, noBox])).target("svg-text", "svg:copy")?.placement, "outside-page");
    // Control: a printed SVG on a later page with a page box witnesses the copy.
    assert.equal(pagePlacement(snapshot([page(1), page(2, { isLast: true })], [], [], [copy, chart("svg:printed", 2, 60, "s-label")])).target("svg-text", "svg:copy")?.placement, "overflow-residue");
  });

  it("G1: excludes a screen-only SVG in a 1 px positioned wrapper by its recorded out-of-flow ancestor", () => {
    const hidden = { ...chart("svg:sr", 1, -10000, "s-sr"), outOfFlowAncestor: true };
    const wrapper: BlockRecord = { ...block("s-sr", 0, 1, 1, box(-10000, top(1) + 60, 1, 1)), tag: "div", display: "block", position: "absolute", lines: null };
    const snap = snapshot([page(1, { isLast: true })], [paragraph(), wrapper], [line(paragraph())], [hidden]);
    assert.equal(pagePlacement(snap).target("svg-text", "svg:sr")?.positioned, true);
    assert.equal(run(snap).verdict, "clean");
    // Control: without the fact the 1 px wrapper holds no viewport.
    const { outOfFlowAncestor: _, ...unknown } = hidden;
    assert.equal(pagePlacement(snapshot([page(1, { isLast: true })], [paragraph(), wrapper], [line(paragraph())], [unknown])).target("svg-text", "svg:sr")?.positioned, undefined);
  });

  it("G4: binds a generated target with a node key of its own to no SVG that shares its source id", () => {
    const id = "layout/generated-probe";
    const probe = defineRule(
      { id, severity: "warn", proofSource: null, calibrated: false, experimental: false, unit: "px", defaultOptions: {}, summary: "generated target", declines: ["env/table-structure-unsupported"] },
      () => ({ findings: [], candidates: 1, measured: 0,
        notMeasured: [declined({ scope: "block", ruleId: id, reason: "env/table-structure-unsupported", target: { keyType: "generated", nodeKey: "table-column-edge:s-label:left", sid: "s-label" } })],
        evaluations: [targetEvaluation({ ruleId: id, keyType: "generated", nodeKey: "table-column-edge:s-label:left", sid: "s-label", status: "not-measured", reason: "env/table-structure-unsupported" })] }),
    );
    const snap = snapshot([page(1, { isLast: true })], [paragraph()], [line(paragraph())], [chart("svg:printed", 1, 60, "s-label")]);
    const evidence = [{ key: "page#1", page: 1, path: "evidence/page-001.png", origin: "pdf-raster" as const, pdfConformance: "verified" as const,
      conformance: null, overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: true }];
    const report = runDocument({ path: "residue.html", snapshot: snap, infrastructure: [], evidence, boundSids: ["s-label"] },
      { activeRules: [probe], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    assert.deepEqual(report.evaluations.filter((e) => e.ruleId === id).map((e) => e.evidenceBound), [false]);
  });

  it("G6: reports a placement that fails as one checker-crashed event and runs no rule unsettled", () => {
    // A snapshot that lacks a part is refused before; here the placement itself fails.
    const broken = Object.defineProperty(page(1, { isLast: true }), "pageBox", { get() { throw new Error("no page box"); } });
    const report = run(snapshot([broken], [paragraph()], []));
    assert.equal(report.verdict, "infrastructure");
    assert.deepEqual(report.infrastructure.filter((event) => event.kind === "checker-crashed").map((event) => event.measured), [{ stage: "placement" }]);
  });

  it("G7: says a lost record lies in the overflow column when any part of it does, not only its nearest part", () => {
    const tail = prose(block("s-tail", 0, 1, 1, box(44.84, top(1) + 300, RESIDUE_X + 300 - 44.84, 100)));
    const lines = [
      textLine(tail, 0, box(44.84, top(1) + 300, 700, 19)),
      textLine(tail, 1, box(PAGE_W + 40, top(1) + 330, 100, 19)),
      textLine(tail, 2, box(RESIDUE_X, top(1) + 360, 300, 19)),
    ];
    assert.deepEqual(lostKeys(snapshot([page(1, { isLast: true })], [tail], lines)), ["bl:s-tail:0:overflow-column"]);
  });

  it("G7: names the schema the refused snapshot carries, not the one this build writes", () => {
    const stored = { ...snapshot([page(1, { isLast: true })], [{ ...paragraph(), display: "" }], [line(paragraph())]), schemaVersion: 7 };
    assert.match(run(stored).infrastructure[0]?.detail ?? "", /^the measurement snapshot is schema 7 but lacks required fields: BlockRecord\.display$/u);
  });
});

/**
 * Re-audit seven (2026-12-21, Codex and Gemini on e9a8a64..9156c9b). Each case was red on 9156c9b;
 * the collector halves are tests/unit/author-clip.test.ts and live leaves in
 * tests/live/overflow-residue.test.ts and tests/live/printed-lines.test.ts.
 */
describe("re-audit seven (2026-12-21)", () => {
  const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
  const paragraph = () => prose(block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)));
  const textLine = (of: BlockRecord, index: number, at: Box): TextLine =>
    ({ blockKey: of.nodeKey, index, box: at, visible: true, ownText: true, width: at.width, wordBoxes: null });

  it("K2: excludes an SVG its record says is out of the flow, entirely beside the page on its inline-end side", () => {
    // svg-positioned-end.html, reduced: a printed chart and a screen-only copy positioned off the
    // canvas to the right. Red before: declined, 1 of 2 measured, below the 1.0 floor.
    const printed = chart("svg:printed", 1, 60, "s-north");
    const beside = { ...chart("svg:copy", 1, RESIDUE_X, "s-south"), outOfFlowAncestor: true };
    const snap = snapshot([page(1, { isLast: true })], [paragraph()], [line(paragraph())], [printed, beside]);
    assert.deepEqual(pagePlacement(snap).target("svg-text", "svg:copy"), { placement: "outside-page", printed: 0, positioned: true });
    const report = run(snap);
    assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/target-outside-page"), []);
    assert.ok(report.evaluations.some((e) => e.targetRef.nodeKey === "svg:copy" && e.reason === "rule/target-positioned-off-page"));
    // The printed chart's own overhang is the only finding, and no floor fails.
    assert.deepEqual(report.findings.map((f) => f.target.nodeKey), ["svg:printed"]);
    assert.equal(report.verdict, "findings");
    // Control: without the fact, the same SVG beside the page stays declined.
    const { outOfFlowAncestor: _, ...unknown } = beside;
    const declined = run(snapshot([page(1, { isLast: true })], [paragraph()], [line(paragraph())], [printed, unknown]));
    assert.ok(declined.notMeasured.some((n) => n.reason === "env/target-outside-page" && n.ruleId === "svg/text-overflows-viewport"));
  });

  it("K3 and G7: refuses an inventory entry that is no object with a structured report, never a TypeError", () => {
    const base = () => snapshot([page(1, { isLast: true })], [paragraph()], [line(paragraph())], [chart("svg:printed", 1, 60, "s-label")]);
    for (const inventory of ["svg", "blocks", "textLines", "pages"] as const) {
      for (const bad of [null, 7, "x", []]) {
        const broken = base();
        (broken as unknown as Record<string, unknown[]>)[inventory] = [...(broken[inventory] as unknown[]), bad];
        let report: ReturnType<typeof run> | null = null;
        // With a source identity, as the CLI runs it: the SVG inventory is read before validation.
        const config = resolveConfig({ file: {}, cli: {} });
        assert.doesNotThrow(() => {
          report = runDocument({ path: "residue.html", snapshot: broken, infrastructure: [], sourceIdentity: { bySid: {}, inventory: { complete: true, omittedCount: 0, reason: null } } },
            { failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config) }).report;
        }, `${inventory}: ${JSON.stringify(bad)}`);
        assert.equal(report!.verdict, "infrastructure", inventory);
        assert.match(report!.infrastructure.find((e) => e.kind === "checker-crashed")?.detail ?? "", new RegExp(`lacks required fields: Snapshot\\.${inventory}\\[\\]`, "u"));
      }
    }
    // The rule Codex ran it with, on a stored Snapshot 7.
    const stored = { ...base(), schemaVersion: 7, svg: [null] } as unknown as Snapshot;
    const report = runDocument({ path: "residue.html", snapshot: stored, infrastructure: [] },
      { activeRules: [RULES_BY_ID.get("layout/orphaned-continuation-page")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    assert.equal(report.verdict, "infrastructure");
  });

  it("G4: takes no SVG its author clipped for the print witness of a copy", () => {
    const copy = chart("svg:copy", 1, RESIDUE_X, "s-lbl");
    const hidden = { ...chart("svg:hidden", 2, 60, "s-lbl"), clipped: true };
    const pages = [page(1), page(2, { isLast: true })];
    assert.equal(pagePlacement(snapshot(pages, [], [], [copy, hidden])).target("svg-text", "svg:copy")?.placement, "outside-page");
    // Control: unclipped, it witnesses the copy.
    const { clipped: _, ...shown } = hidden;
    assert.equal(pagePlacement(snapshot(pages, [], [], [copy, shown])).target("svg-text", "svg:copy")?.placement, "overflow-residue");
  });

  it("G5: never lets a block that paints nothing beside the page excuse another record's lost line", () => {
    const wide = prose(block("s-wide", 0, 1, 1, box(44.84, top(1) + 300, 1000, 60)));
    const lines = [textLine(wide, 0, box(44.84, top(1) + 300, 700, 19)), textLine(wide, 1, box(PAGE_W + 30, top(1) + 330, 130, 19))];
    const ghost = (over: Partial<BlockRecord>): BlockRecord =>
      ({ ...block("s-ghost", 0, 1, 1, box(PAGE_W + 10, top(1) + 300, 400, 100)), tag: "div", display: "block", lines: [], ...over });
    const lostOf = (other: BlockRecord) => pagePlacement(snapshot([page(1, { isLast: true })], [paragraph(), other, wide], [line(paragraph()), ...lines]))
      .lost.map((item) => item.block.nodeKey);
    const nothing = { decoration: [], inkElements: 0 };
    for (const empty of [ghost({ paint: nothing, painted: false }), ghost({ paint: nothing }), ghost({ painted: false }),
      ghost({ paint: nothing, effectiveStyle: { ...block("s-ghost", 0, 1, 1, box(0, 0, 1, 1)).effectiveStyle, visibility: "hidden" } })]) {
      assert.deepEqual(lostOf(empty), ["bl:s-wide:0"], JSON.stringify([empty.paint, empty.painted, empty.effectiveStyle.visibility]));
    }
    // Control: a decorated box beside the page — a record that paints, lost itself — still
    // accounts for the line inside it.
    assert.deepEqual(lostOf(ghost({ paint: { decoration: ["background-color" as const], inkElements: 0 } })), ["bl:s-ghost:0"]);
  });

  it("G6: takes a fragment whose lines were not measured for no evidence that it paints nothing", () => {
    const judgeOrphaned = (snap: Snapshot) => runDocument({ path: "residue.html", snapshot: snap, infrastructure: [] },
      { activeRules: [RULES_BY_ID.get("layout/orphaned-continuation-page")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
    const text: BlockRecord = { ...block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 900)), tag: "p", display: "block" };
    const copy = figureStyle(block("s-fig", 0, 2, 1, box(RESIDUE_X, top(1) + 52.91, 704, 961.45)));
    const nothing = { decoration: [], inkElements: 0 };
    const fragment = (lines: number[] | null) => ({ ...figureStyle(block("s-fig", 1, 2, 2, box(84.84, top(2) + 52.91, 664, 120))), paint: nothing, lines });
    const blank = { vertical: 0.1, topGap: 0, net: 0.1, area: 0.1 };
    const pages = [page(1), page(2, { fill: blank, isLast: true })];
    const unmeasured = fragment(null);
    assert.deepEqual(pagePlacement(snapshot(pages, [text, copy, unmeasured], [line(text)])).chain(unmeasured), { index: 0, count: 1 }, "the premise: the copy renumbers it first");
    // Red before: an unmeasured 120 px fragment counted as empty, kept index 1 and reported its page.
    assert.deepEqual(judgeOrphaned(snapshot(pages, [text, copy, fragment(null)], [line(text)])).findings.map((f) => `${f.ruleId}@${f.page}`), []);
    // Control: measured with no line, it paints nothing and the page is a continuation page.
    assert.deepEqual(judgeOrphaned(snapshot(pages, [text, copy, fragment([])], [line(text)])).findings.map((f) => `${f.ruleId}@${f.page}`), ["layout/orphaned-continuation-page@2"]);
  });

  it("V2 and V3: excludes an out-of-flow block beside the page whose in-flow anchor printed whole, and declines it otherwise", () => {
    // n16/n07 (hunt nine), reduced: a printed card holds a break-inside: avoid popover its author
    // set beside the page (`left: 100%` plus 300 px); a screen-only chart container at body level
    // hangs from the content area itself. Red before: both declined env/target-outside-page, the
    // avoid rule fell below its 1.0 floor and the run ended with exit 4 where 0.11.1 was clean.
    const prose = (b: BlockRecord): BlockRecord => ({ ...b, tag: "p", display: "block" });
    const card: BlockRecord = { ...block("s-card", 0, 1, 1, box(44.84, top(1) + 120, 704, 160)), tag: "div", display: "block", lines: null };
    const inCard = prose(block("s-in", 0, 1, 1, box(52.84, top(1) + 128, 688, 60)));
    const popover = (anchor: string | null | undefined, x = RESIDUE_X): BlockRecord => ({
      ...figureStyle(block("s-pop", 0, 1, 1, box(x, top(1) + 200, 260, 80))), tag: "aside", position: "absolute",
      lines: [0], ...(anchor === undefined ? {} : { inFlowAnchor: anchor }),
    });
    const popLine = (of: BlockRecord): TextLine => ({ ...line(of), blockKey: "bl:s-pop:0" });
    const run1 = (blocks: BlockRecord[]) => run(snapshot([page(1, { isLast: true })], blocks, [line(inCard), popLine(blocks.find((b) => b.sid === "s-pop")!)]));
    for (const [what, report] of [["anchored to the printed card", run1([card, inCard, popover(card.nodeKey)])],
      ["hanging from the content area", run1([card, inCard, popover(null)])]] as const) {
      assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/target-outside-page"), [], what);
      assert.ok(report.evaluations.some((e) => e.targetRef.nodeKey === "bl:s-pop:0" && e.reason === "rule/target-positioned-off-page"), what);
      assert.equal(report.verdict, "clean", what);
    }
    assert.deepEqual(pagePlacement(snapshot([page(1, { isLast: true })], [card, inCard, popover(card.nodeKey)], [line(inCard)])).target("block", "bl:s-pop:0"),
      { placement: "outside-page", printed: 0, positioned: true });
    // Controls: an anchor not recorded, missing, on another page, or itself beside the page proves
    // nothing about who put the popover there: it stays declined and the run is not clean.
    const cardOff: BlockRecord = { ...card, box: box(RESIDUE_X, top(1) + 120, 704, 160) };
    const pageTwo = [page(1), page(2, { isLast: true })];
    const cardOnTwo: BlockRecord = { ...card, page: 2, box: box(44.84, top(2) + 120, 704, 160) };
    for (const [what, report] of [["no anchor recorded", run1([card, inCard, popover(undefined)])],
      ["an anchor with no record", run1([card, inCard, popover("bl:s-none:0")])],
      ["an anchor beside the page", run1([cardOff, inCard, popover(card.nodeKey)])],
      ["an anchor on another page", run(snapshot(pageTwo, [cardOnTwo, inCard, popover(card.nodeKey)], [line(inCard), popLine(popover(null))]))]] as const) {
      assert.ok(report.evaluations.some((e) => e.targetRef.nodeKey === "bl:s-pop:0" && e.status === "not-measured" && e.reason === "env/target-outside-page"), what);
      assert.notEqual(report.verdict, "clean", what);
    }
    // A record in the flow is never anchored, whatever it carries: beside the page it is lost.
    const inFlow = { ...prose(block("s-pop", 0, 1, 1, box(RESIDUE_X, top(1) + 200, 260, 80))), inFlowAnchor: null };
    assert.equal(run1([card, inCard, inFlow]).exitReason, "env/content-not-printed");
  });

  it("excludes an out-of-flow block whose in-flow anchor is the copy of a figure printed on a later page", () => {
    // Paged.js moved a figure to page 2 and left its copy beside page 1; the popover its author set
    // beside the figure (`left: calc(100% + 300px)`) is off the page in both. Red before: the
    // copy's popover was declined, the avoid rule fell below its 1.0 floor, exit 4 (0.11.1 clean).
    const prose: BlockRecord = { ...block("s-in", 0, 1, 1, box(52.84, top(1) + 128, 688, 60)), tag: "p", display: "block" };
    const figure = (page: number, x: number): BlockRecord =>
      ({ ...figureStyle(block("s-fig", page - 1, 2, page, box(x, top(page) + 60, 704, 700))), paint: { decoration: [], inkElements: 1 } });
    const pop = (page: number, x: number, anchor: BlockRecord): BlockRecord =>
      ({ ...figureStyle(block("s-pop", page - 1, 2, page, box(x, top(page) + 60, 200, 60))), tag: "aside", position: "absolute", lines: [0], inFlowAnchor: anchor.nodeKey });
    const copy = figure(1, RESIDUE_X), printed = figure(2, 44.84);
    const pops = [pop(1, RESIDUE_X + 1004, copy), pop(2, 44.84 + 1004, printed)];
    const input = snapshot([page(1), page(2, { isLast: true })], [prose, copy, pops[0]!, printed, pops[1]!], [line(prose), line(pops[0]!), line(pops[1]!)]);
    const placement = pagePlacement(input);
    assert.equal(placement.target("block", copy.nodeKey)?.placement, "overflow-residue", "the anchor is a copy");
    for (const each of pops) {
      assert.deepEqual([placement.target("block", each.nodeKey)?.placement, placement.target("block", each.nodeKey)?.positioned], ["outside-page", true], each.nodeKey);
    }
    const report = run(input);
    assert.deepEqual(report.notMeasured.filter((n) => n.reason === "env/target-outside-page"), []);
    assert.equal(report.verdict, "clean");
  });

  it("refuses a snapshot whose in-flow anchor is neither a node key nor null", () => {
    const paragraph: BlockRecord = { ...block("s-p", 0, 1, 1, box(44.84, top(1) + 52.91, 704, 40)), tag: "p", display: "block", inFlowAnchor: 7 as never };
    const report = run(snapshot([page(1, { isLast: true })], [paragraph], [line(paragraph)]));
    assert.equal(report.verdict, "infrastructure");
    assert.match(report.infrastructure[0]?.detail ?? "", /BlockRecord\.inFlowAnchor/u);
  });
});
