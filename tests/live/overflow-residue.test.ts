/**
 * Targets Paged.js left beside the page, asked of the browser through the production chain.
 *
 *   - tests/fixtures/overflow-residue.html: a tall `break-inside: avoid` figure is laid into the
 *     overflow column beside its page, printed on the following pages, and the copy stays. Every
 *     copied block has a printed twin. No rule may report on the copy, and the printed twin is judged
 *     as the chain that printed.
 *   - tests/fixtures/overflow-lost.html: the paginator stops and the figure prints on no page. The
 *     targets are declined, counted against coverage, and the run is not clean.
 *   - tests/fixtures/paint-witness.html: what the collector records for the print witness — a
 *     paragraph under an ancestor at opacity 0 is not painted, a visibility: hidden wrapper whose
 *     SVG is visible paints through its ink, a table at opacity 0 paints no cell.
 *   - tests/fixtures/offscreen-text.html: text moved off the screen on purpose (an image-replacement
 *     heading, a visually-hidden label far to the left) records a visible line outside the page
 *     box, to its left. Paged.js puts nothing there; the records printed whole and the run is clean.
 *   - tests/fixtures/rtl-overflow-straddle.html and rtl-overflow-lost.html: in rtl the overflow column
 *     lies to the LEFT of the page. A list item Paged.js stopped in, and eight paragraphs it never
 *     placed, printed nowhere: the run ends with exit 4, env/content-not-printed.
 *   - tests/fixtures/rtl-offscreen-text.html: the same off-screen text in rtl lies to the RIGHT, on the
 *     inline-start side; the run is clean.
 *   - tests/fixtures/offscreen-note-end.html: in ltr a margin note positioned past the paragraph's right
 *     edge records a visible line beside the page on the inline-END side, where the overflow column
 *     lies; the collector marks it out of flow and the run is clean.
 *   - tests/fixtures/wide-table-clipped.html: a table wider than the page prints every row with its
 *     right-hand columns clipped; the table rules keep their findings and the clipping is reported.
 *   - tests/fixtures/svg-residue-wrapper.html: an inline SVG chart's copy beside the page does not make
 *     the section that holds it, and printed its heading, partly off its page — even without the
 *     later witness of the section's own records.
 *   - tests/fixtures/rtl-overflow-baseline.html: a tail Paged.js left beside the page on the same
 *     baseline as the printed head stays a line of its own; the run ends with exit 4.
 *   - tests/fixtures/offscreen-block-child.html: paragraphs under a visually-hidden wrapper and an
 *     off-canvas panel, beside an ltr page, are not claimed lost.
 *   - tests/fixtures/wide-table-straddle.html: right-aligned amounts clipped past the page edge in
 *     cells that straddle it keep the table measured; the cells report the clipping.
 *   - tests/fixtures/avoid-box-moved-split.html: a break-inside: avoid box taller than the page, moved
 *     whole with a copy left beside the page, breaks again over two printed pages: the error stays,
 *     on the printed fragment, with the printed height.
 *   - tests/fixtures/ltr-rtl-section-ir.html: an rtl section's image-replacement heading on an ltr page
 *     records a line beside the page on the inline-end side, outside its own box; the run is clean.
 *   - tests/fixtures/offscreen-positioned-targets.html: screen-reader data tables and a screen-only
 *     chart copy at left: -10000px are excluded (rule/target-positioned-off-page); the run is clean.
 *   - tests/fixtures/residue-empty-fragment.html and offscreen-trailing-continuation.html: a blank page
 *     holding only a 0 px fragment after a copy, or only the continuation of an element positioned
 *     off the page, is reported by layout/orphaned-continuation-page.
 *   - tests/fixtures/author-clipped.html: carousel cards an overflow: hidden track or a clip-path
 *     clips beyond the page's right edge are their author's, never content Paged.js lost.
 *   - tests/fixtures/offscreen-svg-wrapper.html: screen-only charts in 1 px positioned wrappers are
 *     excluded by the SVG's own recorded positioned ancestor.
 *   - tests/fixtures/author-clip-inset.html: cards outside a clip-path inset() window but inside the
 *     track's box are clipped by their author; the run is clean (re-audit seven).
 *   - tests/fixtures/single-axis-clip.html: overflow-y: clip leaves the x axis open, so a paragraph
 *     beyond the page's right edge is content not printed; overflow-x: clip leaves the lines below
 *     its box unclipped (re-audit seven).
 *   - tests/fixtures/clip-escape-positioned.html: an absolute note escapes the overflow of a static
 *     box and is excluded as positioned beside its printed box, not as clipped; a positioned box
 *     clips its note (re-audit seven, hunt nine).
 *   - tests/fixtures/svg-positioned-end.html: a screen-only chart positioned off the canvas to the
 *     right is excluded by its recorded positioned ancestor; the run is clean (re-audit seven).
 *   - tests/fixtures/cv-popover.html: content-visibility: auto makes a card the containing block
 *     of its popover and clips it; the run is clean (hunt nine).
 *   - tests/fixtures/escaped-popover-avoid.html: break-inside: avoid popovers beside the page whose
 *     cards printed whole are excluded by their recorded in-flow anchor; the run is clean (hunt nine).
 *   - tests/fixtures/screen-copy-offcanvas.html: screen-only chart containers off the canvas to the
 *     right, split over a page break, hang from the content area and are excluded (hunt nine).
 *   - tests/fixtures/residue-anchor-popover.html: a popover beside a tall figure Paged.js moved to
 *     the next page hangs, on the page before, from the figure's copy; both are excluded.
 *
 * The chain is the production one: `renderDocuments` with the real source injector, loopback
 * server, primitives, Paged.js bundle and collector, then every default rule through `runDocument`.
 * Each case first asserts its premise — off-page records exist, with or without a twin — so a
 * Paged.js or fixture change that removes the residue fails here instead of passing vacuously.
 * Prerequisites FAIL rather than skip, as everywhere in the live suite.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { renderDocuments, type RenderResult } from "../../src/acquire/render-run.ts";
import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";
import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import type { DocumentInput } from "../../src/core/engine.ts";
import { runDocument } from "../../src/core/engine.ts";
import { blockEvidence, judgeTableFragment, pagePlacement, tableFragmentEvidence } from "../../src/rules/placement.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const RESIDUE_FIXTURE = "tests/fixtures/overflow-residue.html";
const LOST_FIXTURE = "tests/fixtures/overflow-lost.html";
const PAINT_FIXTURE = "tests/fixtures/paint-witness.html";
const OFFSCREEN_FIXTURE = "tests/fixtures/offscreen-text.html";
const RTL_STRADDLE_FIXTURE = "tests/fixtures/rtl-overflow-straddle.html";
const RTL_LOST_FIXTURE = "tests/fixtures/rtl-overflow-lost.html";
const RTL_OFFSCREEN_FIXTURE = "tests/fixtures/rtl-offscreen-text.html";
const WIDE_TABLE_FIXTURE = "tests/fixtures/wide-table-clipped.html";
const SVG_WRAPPER_FIXTURE = "tests/fixtures/svg-residue-wrapper.html";
const NOTE_END_FIXTURE = "tests/fixtures/offscreen-note-end.html";
const BASELINE_FIXTURE = "tests/fixtures/rtl-overflow-baseline.html";
const BLOCK_CHILD_FIXTURE = "tests/fixtures/offscreen-block-child.html";
const STRADDLE_TABLE_FIXTURE = "tests/fixtures/wide-table-straddle.html";
const MOVED_SPLIT_FIXTURE = "tests/fixtures/avoid-box-moved-split.html";
const RTL_IR_FIXTURE = "tests/fixtures/ltr-rtl-section-ir.html";
const POSITIONED_FIXTURE = "tests/fixtures/offscreen-positioned-targets.html";
const EMPTY_FRAGMENT_FIXTURE = "tests/fixtures/residue-empty-fragment.html";
const TRAILING_FIXTURE = "tests/fixtures/offscreen-trailing-continuation.html";
const CLIPPED_FIXTURE = "tests/fixtures/author-clipped.html";
const SVG_WRAPPER_SR_FIXTURE = "tests/fixtures/offscreen-svg-wrapper.html";
const INSET_FIXTURE = "tests/fixtures/author-clip-inset.html";
const AXIS_FIXTURE = "tests/fixtures/single-axis-clip.html";
const ESCAPE_FIXTURE = "tests/fixtures/clip-escape-positioned.html";
const SVG_END_FIXTURE = "tests/fixtures/svg-positioned-end.html";
const CV_POPOVER_FIXTURE = "tests/fixtures/cv-popover.html";
const POPOVER_FIXTURE = "tests/fixtures/escaped-popover-avoid.html";
const SCREEN_COPY_FIXTURE = "tests/fixtures/screen-copy-offcanvas.html";
const RESIDUE_ANCHOR_FIXTURE = "tests/fixtures/residue-anchor-popover.html";
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  resolvePackageRoot("pagedjs", REPO) ? null : "pagedjs",
  resolvePackageRoot("pdfjs-dist", REPO) ? null : "pdfjs-dist",
].filter((value): value is string => value !== null);

function judge(document: DocumentInput) {
  const config = resolveConfig({ file: {}, cli: {} });
  return runDocument(document, {
    failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config),
  }).report;
}

describe("targets outside their page, live", () => {
  let root = "";
  let result: RenderResult | null = null;
  let residue: DocumentInput | null = null;
  let lost: DocumentInput | null = null;
  let paint: DocumentInput | null = null;
  let offscreen: DocumentInput | null = null;
  let rtlStraddle: DocumentInput | null = null;
  let rtlLost: DocumentInput | null = null;
  let rtlOffscreen: DocumentInput | null = null;
  let wideTable: DocumentInput | null = null;
  let svgWrapper: DocumentInput | null = null;
  let noteEnd: DocumentInput | null = null;
  let baseline: DocumentInput | null = null;
  let blockChild: DocumentInput | null = null;
  let straddleTable: DocumentInput | null = null;
  let movedSplit: DocumentInput | null = null;
  let rtlIr: DocumentInput | null = null;
  let positioned: DocumentInput | null = null;
  let emptyFragment: DocumentInput | null = null;
  let trailing: DocumentInput | null = null;
  let clipped: DocumentInput | null = null;
  let svgSr: DocumentInput | null = null;
  let inset: DocumentInput | null = null;
  let axis: DocumentInput | null = null;
  let escape: DocumentInput | null = null;
  let svgEnd: DocumentInput | null = null;
  let cvPopover: DocumentInput | null = null;
  let popover: DocumentInput | null = null;
  let residueAnchor: DocumentInput | null = null;
  let screenCopy: DocumentInput | null = null;

  before(async () => {
    if (missing.length > 0) {
      if (optional) return;
      assert.fail(`this suite cannot run without: ${missing.join(", ")}. Set BREAKLINT_LIVE_OPTIONAL=1 to skip.`);
    }
    root = mkdtempSync(join(tmpdir(), "breaklint-residue-"));
    result = await renderDocuments([RESIDUE_FIXTURE, LOST_FIXTURE, PAINT_FIXTURE, OFFSCREEN_FIXTURE, RTL_STRADDLE_FIXTURE, RTL_LOST_FIXTURE,
      RTL_OFFSCREEN_FIXTURE, WIDE_TABLE_FIXTURE, SVG_WRAPPER_FIXTURE, NOTE_END_FIXTURE, BASELINE_FIXTURE, BLOCK_CHILD_FIXTURE,
      STRADDLE_TABLE_FIXTURE, MOVED_SPLIT_FIXTURE, RTL_IR_FIXTURE, POSITIONED_FIXTURE, EMPTY_FRAGMENT_FIXTURE, TRAILING_FIXTURE,
      CLIPPED_FIXTURE, SVG_WRAPPER_SR_FIXTURE, INSET_FIXTURE, AXIS_FIXTURE, ESCAPE_FIXTURE, SVG_END_FIXTURE,
      CV_POPOVER_FIXTURE, POPOVER_FIXTURE, SCREEN_COPY_FIXTURE, RESIDUE_ANCHOR_FIXTURE].map((fixture) => join(REPO, fixture)), {
      outDir: join(root, "evidence"),
      // The question is which recorded targets the rules judge. Evidence marks for the copies are
      // refused on their own (`env/evidence-fragment-outside-page`) and would decide the verdict first.
      evidenceBinding: false,
      sourceMapInjection: true,
      network: { mode: "offline", allowed: [] },
      locale: "en-US",
    });
    residue = result.documents[0] ?? null;
    lost = result.documents[1] ?? null;
    paint = result.documents[2] ?? null;
    offscreen = result.documents[3] ?? null;
    rtlStraddle = result.documents[4] ?? null;
    rtlLost = result.documents[5] ?? null;
    rtlOffscreen = result.documents[6] ?? null;
    wideTable = result.documents[7] ?? null;
    svgWrapper = result.documents[8] ?? null;
    noteEnd = result.documents[9] ?? null;
    baseline = result.documents[10] ?? null;
    blockChild = result.documents[11] ?? null;
    straddleTable = result.documents[12] ?? null;
    movedSplit = result.documents[13] ?? null;
    rtlIr = result.documents[14] ?? null;
    positioned = result.documents[15] ?? null;
    emptyFragment = result.documents[16] ?? null;
    trailing = result.documents[17] ?? null;
    clipped = result.documents[18] ?? null;
    svgSr = result.documents[19] ?? null;
    inset = result.documents[20] ?? null;
    axis = result.documents[21] ?? null;
    escape = result.documents[22] ?? null;
    svgEnd = result.documents[23] ?? null;
    cvPopover = result.documents[24] ?? null;
    popover = result.documents[25] ?? null;
    screenCopy = result.documents[26] ?? null;
    residueAnchor = result.documents[27] ?? null;
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("renders every fixture through the production chain on Paged.js 0.4.3", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    assert.equal(result?.fatal, null, `render failed: ${JSON.stringify(result?.fatal)}`);
    assert.deepEqual(result?.environment?.layoutSource, { engine: "pagedjs", version: "0.4.3" });
    for (const document of [residue, lost, paint, offscreen, rtlStraddle, rtlLost, rtlOffscreen, wideTable, svgWrapper, noteEnd, baseline, blockChild,
      straddleTable, movedSplit, rtlIr, positioned, emptyFragment, trailing, clipped, svgSr, inset, axis, escape, svgEnd,
      cvPopover, popover, screenCopy, residueAnchor]) {
      assert.ok(document?.snapshot, `${document?.path}: no snapshot — ${JSON.stringify(document?.infrastructure.map((event) => event.kind))}`);
    }
  });

  it("reports nothing on the copy beside the page and judges the printed twin as the chain that printed", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = residue?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    // Premise: Paged.js left copies, every one with a printed twin, and the rules have candidates there.
    const placement = pagePlacement(snapshot);
    const copies = placement.offPage;
    assert.ok(copies.length >= 20, `only ${copies.length} off-page records; the fixture no longer leaves residue`);
    assert.deepEqual([...new Set(copies.map((block) => placement.of(block)))], ["overflow-residue"]);
    assert.ok(copies.some((block) => block.fragmentIndex < block.fragmentCount - 1), "no copy is an orphan candidate by the collector's own numbering");

    const report = judge(residue!);
    const offPage = report.findings.filter((finding) => finding.target.renderBox !== undefined &&
      (finding.target.renderBox.x > finding.target.renderBox.pageWidth || finding.target.renderBox.x + finding.target.renderBox.width < 0));
    assert.deepEqual(offPage.map((finding) => `${finding.ruleId}@${finding.target.nodeKey}`), []);
    // On the elements that left copies, the findings are the figure's own error, on its first
    // PRINTED fragment (it is taller than the page: it printed over two pages after Paged.js moved
    // it), and the table checks on the table's printed continuation: its header is not repeated
    // there and its column tracks moved. All three are true of the printed pages. Judged with the
    // copy, the table's rows counted twice and the whole table was declined, so the two table
    // findings went missing; judged on its first printed fragment alone, the figure's error did.
    const copiedSids = new Set(copies.map((block) => block.sid));
    const table = copies.find((block) => block.tag === "table");
    assert.ok(table, "the table left no copy");
    const printedTable = snapshot.blocks.filter((block) => block.sid === table.sid && placement.of(block) === "page");
    const continuation = printedTable.at(-1)!;
    assert.ok(printedTable.length === 2 && continuation.page === printedTable[0]!.page + 1, "the table no longer prints over two pages");
    const figureCopy = copies.find((block) => block.tag === "figure");
    assert.ok(figureCopy, "the figure left no copy");
    const printedFigure = snapshot.blocks.filter((block) => block.sid === figureCopy.sid && placement.of(block) === "page")
      .sort((a, b) => a.fragmentIndex - b.fragmentIndex);
    assert.equal(printedFigure.length, 2, "the figure no longer prints in two fragments");
    assert.deepEqual(report.findings.filter((finding) => copiedSids.has(finding.target.sid)).map((finding) => `${finding.ruleId}@${finding.target.nodeKey}`), [
      `layout/unbreakable-block-too-tall@${printedFigure[0]!.nodeKey}`,
      `layout/table-header-not-repeated@${continuation.nodeKey}`,
      `layout/table-column-drift@${continuation.nodeKey}`,
    ]);
    assert.equal(report.verdict, "findings");

    const copyKeys = new Set(copies.map((block) => block.nodeKey));
    const rows = report.evaluations.filter((row) => copyKeys.has(row.targetRef.nodeKey));
    assert.ok(rows.length >= copies.length, "the copies left no evaluation behind: excluded silently");
    assert.deepEqual([...new Set(rows.map((row) => `${row.status}:${row.reason}:${row.countsTowardCoverage}`))], ["excluded:rule/overflow-residue:false"]);
    // The figure itself is judged once, at its first PRINTED fragment.
    const figure = copies.find((block) => block.tag === "figure");
    assert.ok(figure, "the figure left no copy");
    const judged = report.evaluations.filter((row) => row.ruleId === "layout/unbreakable-block-too-tall" && row.targetRef.sid === figure.sid && row.status === "measured");
    assert.equal(judged.length, 1);
    assert.notEqual(judged[0]!.targetRef.nodeKey, figure.nodeKey);
  });

  it("declines a figure that printed on no page and does not come back clean", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = lost?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    assert.ok(placement.offPage.length > 0, "the fixture no longer loses its figure");
    assert.deepEqual([...new Set(placement.offPage.map((block) => placement.of(block)))], ["outside-page"]);

    const report = judge(lost!);
    assert.deepEqual(report.findings.map((finding) => `${finding.ruleId}@${finding.target.nodeKey}`), []);
    const declined = report.notMeasured.filter((row) => row.reason === "env/target-outside-page");
    assert.ok(declined.some((row) => row.ruleId === "layout/unbreakable-block-too-tall" && row.count >= 1), JSON.stringify(report.notMeasured));
    assert.equal(report.coverage["layout/unbreakable-block-too-tall"]?.ok, false);
    assert.equal(report.verdict, "insufficient-coverage");
  });

  it("records the paint the print witness reads: an ancestor's opacity, a hidden wrapper's visible ink", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = paint?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const record = (id: string) => {
      const found = snapshot.blocks.filter((block) => block.authorId === id);
      assert.equal(found.length, 1, `#${id}: ${found.length} records`);
      return found[0]!;
    };
    assert.ok(snapshot.blocks.every((block) => typeof block.painted === "boolean"), "a record without `painted`: paint unknown");
    assert.equal(record("shown").painted, true);
    assert.equal(blockEvidence(snapshot, record("shown")).paint, "painted");
    // The opacity is the wrapper's: only checkVisibility with checkOpacity sees it on the paragraph.
    assert.equal(record("faded").painted, false);
    assert.equal(blockEvidence(snapshot, record("faded")).paint, "unpainted");
    const wrapper = record("hidden-wrap");
    assert.equal(wrapper.painted, false);
    assert.equal(wrapper.paint?.inkElements, 1, "the visible SVG is the wrapper's ink");
    assert.equal(blockEvidence(snapshot, wrapper).paint, "painted");
    const table = record("faded-table");
    assert.equal(table.painted, false);
    assert.equal(blockEvidence(snapshot, table).paint, "unpainted");
    const fragments = snapshot.tableIndex?.tables.find((item) => item.sid === table.sid)?.fragments ?? [];
    assert.equal(fragments.length, 1);
    assert.equal(tableFragmentEvidence(fragments[0]!).paint, "unpainted", "a cell of a table at opacity 0 counted as painted");
  });

  it("does not take text moved off the screen to the left for a part lost beside the page", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = offscreen?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const record = (id: string) => {
      const found = snapshot.blocks.filter((block) => block.authorId === id);
      assert.equal(found.length, 1, `#${id}: ${found.length} records`);
      return found[0]!;
    };
    const pageBox = snapshot.pages[0]?.pageBox;
    assert.ok(pageBox, "page 1 recorded no page box");
    assert.equal(snapshot.pages.length, 1);
    // Premise: the heading and the paragraph each record a visible line entirely LEFT of the page box.
    for (const id of ["logo", "labelled"]) {
      const lines = snapshot.textLines.filter((line) => line.blockKey === record(id).nodeKey && line.visible);
      assert.ok(lines.some((line) => line.box.x + line.box.width < pageBox.x),
        `#${id}: no visible line left of the page box — the fixture no longer moves text off the screen: ${JSON.stringify(lines.map((line) => line.box))}`);
    }
    const placement = pagePlacement(snapshot);
    for (const id of ["logo", "labelled", "clipped", "plain"]) assert.equal(placement.of(record(id)), "page", `#${id}`);
    assert.deepEqual(placement.offPage.map((block) => block.nodeKey), []);

    const report = judge(offscreen!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page"), []);
    assert.deepEqual(report.findings.map((finding) => `${finding.ruleId}@${finding.target.nodeKey}`), []);
    assert.equal(report.verdict, "clean");
  });
  it("finds the overflow column to the left of an rtl page: a list item Paged.js stopped in printed nowhere", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = rtlStraddle?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    assert.deepEqual(snapshot.pages.map((p) => p.direction), ["rtl"], "the collector no longer records the page's direction");
    const pageBox = snapshot.pages[0]!.pageBox!;
    const item = snapshot.blocks.find((block) => block.authorId === "item");
    assert.ok(item, "no record of the list item");
    // Premise: the item has a visible line on its page and one entirely LEFT of the page box.
    const lines = snapshot.textLines.filter((line) => line.blockKey === item.nodeKey && line.visible);
    assert.ok(lines.some((line) => line.box.x + line.box.width < pageBox.x) && lines.some((line) => line.box.x > pageBox.x),
      `the fixture no longer straddles its page to the left: ${JSON.stringify(lines.map((line) => line.box))}`);
    const placement = pagePlacement(snapshot);
    assert.equal(placement.of(item), "outside-page");
    assert.ok(placement.lost.some((entry) => entry.block.nodeKey === item.nodeKey));
    const report = judge(rtlStraddle!);
    assert.equal(report.verdict, "insufficient-coverage");
    assert.equal(report.exitReason, "env/content-not-printed");
  });

  it("ends an rtl document whose paragraphs Paged.js left beside the page with exit 4, whatever the floors absorb", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = rtlLost?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    // Premise: Paged.js made one page and left paragraphs to the left of it.
    assert.equal(snapshot.pages.length, 1, "Paged.js now paginates the fixture; it no longer loses content");
    const lostParagraphs = placement.lost.filter((entry) => entry.block.tag === "p");
    assert.ok(lostParagraphs.length >= 4, `only ${lostParagraphs.length} lost paragraphs`);
    assert.deepEqual([...new Set(lostParagraphs.map((entry) => entry.where))], ["overflow-column"]);
    const report = judge(rtlLost!);
    assert.equal(report.coverage["type/short-last-line"]?.ok, true, "the premise: the coverage floor absorbs the per-rule declines");
    assert.equal(report.verdict, "insufficient-coverage");
    assert.equal(report.exitReason, "env/content-not-printed");
    const row = report.notMeasured.find((n) => n.reason === "env/content-not-printed");
    assert.deepEqual([row?.scope, row?.ruleId, row?.count], ["document", null, placement.lost.length]);
  });

  it("does not take text moved off the screen to the right of an rtl page for a part lost beside it", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = rtlOffscreen?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const pageBox = snapshot.pages[0]?.pageBox;
    assert.ok(pageBox, "page 1 recorded no page box");
    assert.equal(snapshot.pages.length, 1);
    const record = (id: string) => {
      const found = snapshot.blocks.filter((block) => block.authorId === id);
      assert.equal(found.length, 1, `#${id}: ${found.length} records`);
      return found[0]!;
    };
    // Premise: the logo and the paragraph each record a visible line entirely RIGHT of the page box.
    for (const id of ["logo", "p2"]) {
      const lines = snapshot.textLines.filter((line) => line.blockKey === record(id).nodeKey && line.visible);
      assert.ok(lines.some((line) => line.box.x > pageBox.x + pageBox.width),
        `#${id}: no visible line right of the page box — the fixture no longer moves text off the screen: ${JSON.stringify(lines.map((line) => line.box))}`);
    }
    const placement = pagePlacement(snapshot);
    for (const id of ["logo", "p1", "p2", "p3"]) assert.equal(placement.of(record(id)), "page", `#${id}`);
    assert.deepEqual(placement.lost, []);
    const report = judge(rtlOffscreen!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.equal(report.verdict, "clean");
  });

  it("measures a table whose right-hand columns are clipped at the page edge, and reports the clipping on its own", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = wideTable?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const table = snapshot.tableIndex?.tables.find((item) => item.fragments.length === 3);
    assert.ok(table, `no table over three pages: ${JSON.stringify(snapshot.tableIndex?.tables.map((item) => item.fragments.length))}`);
    // Premise: every fragment has a painted cell beyond the page box's right edge.
    for (const fragment of table.fragments) {
      const pageBox = snapshot.pages.find((p) => p.pageNumber === fragment.page)!.pageBox!;
      assert.ok(fragment.rows.some((row) => row.cells.some((cell) => cell.visible && cell.box.x > pageBox.x + pageBox.width)),
        `page ${fragment.page}: no clipped cell — the table now fits the page`);
      assert.equal(judgeTableFragment(snapshot, fragment).partlyOff, false, `page ${fragment.page}`);
    }
    const report = judge(wideTable!);
    const tableFindings = report.findings.filter((finding) => finding.ruleId.startsWith("layout/table-")).map((finding) => `${finding.ruleId}@${finding.page}`).sort();
    assert.deepEqual(tableFindings, [
      "layout/table-column-drift@2", "layout/table-column-drift@3",
      "layout/table-header-not-repeated@2", "layout/table-header-not-repeated@3",
    ]);
    const placement = pagePlacement(snapshot);
    assert.ok(placement.lost.length > 0 && placement.lost.every((entry) => entry.where === "clipped"), JSON.stringify(placement.lost.map((entry) => entry.where)));
    assert.equal(report.verdict, "insufficient-coverage");
    assert.equal(report.exitReason, "env/content-not-printed");
  });

  it("does not place a wrapper outside its page for the copy of an inline SVG chart it holds", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = svgWrapper?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    // Premise: Paged.js left SVG copies beside the page, and a section record has a visible line in one.
    const offSvg = snapshot.svg.filter((svg) => placement.target("svg-text", svg.nodeKey)?.placement === "overflow-residue");
    assert.ok(offSvg.length >= 1, "no SVG copy beside a page: the fixture no longer leaves residue");
    const sections = snapshot.blocks.filter((block) => block.tag === "section");
    const besideLine = sections.some((section) => {
      const pageBox = snapshot.pages.find((p) => p.pageNumber === section.page)!.pageBox!;
      return snapshot.textLines.some((line) => line.blockKey === section.nodeKey && line.visible && line.box.x > pageBox.x + pageBox.width);
    });
    assert.ok(besideLine, "no section line lies beside its page: no record of the copy's text left to excuse");
    assert.deepEqual(sections.map((section) => placement.of(section)).filter((where) => where !== "page"), []);
    assert.deepEqual(placement.lost, []);
    const report = judge(svgWrapper!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    for (const id of ["layout/widow", "layout/orphan", "layout/hyphen-across-page"]) {
      const coverage = report.coverage[id]!;
      assert.equal(coverage.measured, coverage.candidates, id);
    }
    assert.equal(report.verdict, "clean");
    // Without the section's later records — no later witness of its own — the copy's label is
    // still no part of it: the label lies inside an SVG copy beside the page, whose twin printed
    // later. Red before (fifth review round): the section was placed outside the page and lost.
    const section = sections.find((record) => {
      const pageBox = snapshot.pages.find((p) => p.pageNumber === record.page)!.pageBox!;
      return snapshot.textLines.some((line) => line.blockKey === record.nodeKey && line.visible && line.box.x > pageBox.x + pageBox.width);
    })!;
    const alone = { ...snapshot, blocks: snapshot.blocks.filter((block) => !(block.sid === section.sid && block.page > section.page)) };
    assert.equal(pagePlacement(alone).of(section), "page");
    assert.deepEqual(pagePlacement(alone).lost, []);
  });

  it("keeps a tail left beside the page on the printed head's baseline a line of its own, and ends with exit 4", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = baseline?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    assert.equal(snapshot.pages.length, 1, "Paged.js now paginates the fixture; it no longer loses the tail");
    const pageBox = snapshot.pages[0]!.pageBox!;
    const item = snapshot.blocks.find((block) => block.authorId === "item");
    assert.ok(item, "no record of the list item");
    // Premise: a visible line on the page and one entirely left of it, level with each other.
    const lines = snapshot.textLines.filter((line) => line.blockKey === item.nodeKey && line.visible);
    const head = lines.find((line) => line.box.x > pageBox.x);
    const tail = lines.find((line) => line.box.x + line.box.width < pageBox.x);
    assert.ok(head && tail, `head and tail are not separate lines: ${JSON.stringify(lines.map((line) => line.box))}`);
    assert.ok(Math.abs(head.box.y - tail.box.y) <= 0.5, `the tail no longer shares the head's baseline: ${head.box.y} / ${tail.box.y}`);
    const placement = pagePlacement(snapshot);
    assert.equal(placement.of(item), "outside-page");
    assert.ok(placement.lost.some((entry) => entry.block.nodeKey === item.nodeKey && entry.where === "overflow-column"));
    const report = judge(baseline!);
    assert.equal(report.verdict, "insufficient-coverage");
    assert.equal(report.exitReason, "env/content-not-printed");
  });

  it("does not claim records under a visually-hidden wrapper or an off-canvas panel beside an ltr page lost", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = blockChild?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const record = (id: string) => {
      const found = snapshot.blocks.filter((block) => block.authorId === id);
      assert.equal(found.length, 1, `#${id}: ${found.length} records`);
      return found[0]!;
    };
    const placement = pagePlacement(snapshot);
    for (const id of ["skip-p", "panel-p"]) {
      const child = record(id);
      const pageBox = snapshot.pages.find((p) => p.pageNumber === child.page)!.pageBox!;
      // Premise: the paragraph is in the flow of its ancestor and lies right of the page box, where
      // the overflow column lies in ltr; the collector records its positioned ancestor.
      assert.equal(child.position, "static", `#${id}`);
      assert.ok(child.box.x > pageBox.x + pageBox.width, `#${id} no longer lies beside the page: ${JSON.stringify(child.box)}`);
      assert.equal(child.outOfFlowAncestor, true, `#${id}: the collector did not record the positioned ancestor`);
      assert.equal(placement.of(child), "outside-page", `#${id} is still declined rule by rule`);
    }
    for (const id of ["title", "p1", "p2"]) assert.equal(record(id).outOfFlowAncestor, undefined, `#${id}`);
    assert.deepEqual(placement.lost, []);
    const report = judge(blockChild!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/content-not-printed"), []);
    assert.notEqual(report.exitReason, "env/content-not-printed");
  });

  it("keeps a wide table measured when right-aligned amounts are clipped in cells that straddle the page edge", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = straddleTable?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const table = snapshot.tableIndex?.tables.find((item) => item.fragments.length === 3);
    assert.ok(table, `no table over three pages: ${JSON.stringify(snapshot.tableIndex?.tables.map((item) => item.fragments.length))}`);
    // Premise: on every page, an amount cell straddles the page edge and its text lies entirely past it.
    for (const fragment of table.fragments) {
      const pageBox = snapshot.pages.find((p) => p.pageNumber === fragment.page)!.pageBox!;
      const edge = pageBox.x + pageBox.width;
      const straddling = snapshot.blocks.filter((block) => block.page === fragment.page && block.tag === "td" && block.box.x < edge && block.box.x + block.box.width > edge);
      assert.ok(straddling.length > 0, `page ${fragment.page}: no amount cell straddles the page edge`);
      assert.ok(straddling.every((cell) => snapshot.textLines.some((line) => line.blockKey === cell.nodeKey && line.visible && line.box.x > edge)),
        `page ${fragment.page}: an amount is no longer past the page edge`);
    }
    const placement = pagePlacement(snapshot);
    for (const block of snapshot.blocks.filter((item) => ["table", "thead", "tbody", "tr"].includes(item.tag))) {
      assert.equal(placement.of(block), "page", `${block.tag} ${block.nodeKey} on page ${block.page}`);
    }
    const report = judge(straddleTable!);
    const tableFindings = report.findings.filter((finding) => finding.ruleId.startsWith("layout/table-")).map((finding) => `${finding.ruleId}@${finding.page}`).sort();
    assert.deepEqual(tableFindings, [
      "layout/table-column-drift@2", "layout/table-column-drift@3",
      "layout/table-header-not-repeated@2", "layout/table-header-not-repeated@3",
    ]);
    assert.ok(placement.lost.length > 0 && placement.lost.every((entry) => ["td", "th"].includes(entry.block.tag) && entry.where === "clipped"),
      JSON.stringify(placement.lost.map((entry) => `${entry.block.tag}:${entry.where}`)));
    assert.equal(report.exitReason, "env/content-not-printed");
  });

  it("does not take a margin note positioned beside an ltr page, on the inline-end side, for a part lost there", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = noteEnd?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    assert.equal(snapshot.pages.length, 1);
    assert.deepEqual(snapshot.pages.map((p) => p.direction ?? "ltr"), ["ltr"]);
    const pageBox = snapshot.pages[0]?.pageBox;
    assert.ok(pageBox, "page 1 recorded no page box");
    const noted = snapshot.blocks.filter((block) => block.authorId === "noted");
    assert.equal(noted.length, 1, `#noted: ${noted.length} records`);
    // Premise: the paragraph records a visible line entirely RIGHT of the page box, where the overflow
    // column lies in ltr, and the collector marks exactly that line out of flow.
    const lines = snapshot.textLines.filter((line) => line.blockKey === noted[0]!.nodeKey && line.visible);
    const beside = lines.filter((line) => line.box.x > pageBox.x + pageBox.width);
    assert.ok(beside.length > 0,
      `no visible line right of the page box — the fixture no longer moves the note beside the page: ${JSON.stringify(lines.map((line) => line.box))}`);
    assert.ok(beside.every((line) => line.outOfFlow === true), "the collector did not mark the margin note's line out of flow");
    assert.ok(lines.some((line) => line.outOfFlow !== true && line.box.x < pageBox.x + pageBox.width), "the paragraph's own lines are gone");
    const placement = pagePlacement(snapshot);
    for (const block of snapshot.blocks) assert.equal(placement.of(block), "page", `${block.tag}#${block.authorId ?? block.nodeKey}`);
    assert.deepEqual(placement.lost, []);
    const report = judge(noteEnd!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.notEqual(report.exitReason, "env/content-not-printed");
    assert.equal(report.verdict, "clean");
  });
  it("keeps the error of a too-tall avoid box that Paged.js moved, left a copy of, and split over two printed pages", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = movedSplit?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const records = snapshot.blocks.filter((block) => block.authorId === "box");
    const placement = pagePlacement(snapshot);
    // Premise: a copy beside an earlier page and exactly two printed fragments after it, whose sum
    // exceeds the content box while the first alone does not.
    const copies = records.filter((block) => placement.of(block) === "overflow-residue");
    const printed = records.filter((block) => placement.of(block) === "page").sort((a, b) => a.page - b.page);
    assert.equal(copies.length, 1, `copies: ${JSON.stringify(records.map((block) => [block.page, placement.of(block)]))}`);
    assert.equal(printed.length, 2, "the box no longer prints in two fragments after its copy");
    assert.ok(copies[0]!.page < printed[0]!.page, "the copy no longer lies beside an earlier page");
    const content = snapshot.pages.find((p) => p.pageNumber === printed[0]!.page)!.contentBox.height;
    const sum = printed[0]!.box.height + printed[1]!.box.height;
    assert.ok(printed[0]!.box.height <= content && sum > content, `${printed[0]!.box.height} / ${sum} against ${content}`);
    const report = judge(movedSplit!);
    const tall = report.findings.filter((finding) => finding.ruleId === "layout/unbreakable-block-too-tall");
    assert.deepEqual(tall.map((finding) => `${finding.target.nodeKey}@${finding.page}`), [`${printed[0]!.nodeKey}@${printed[0]!.page}`]);
    assert.ok(Math.abs((tall[0]!.measurement.value as number) - sum) < 0.01, `reported ${tall[0]!.measurement.value}, printed ${sum}`);
    assert.equal(report.verdict, "findings");
  });
  it("does not take an rtl image-replacement heading's line beside an ltr page, outside its own box, for lost content", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = rtlIr?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    assert.deepEqual(snapshot.pages.map((p) => p.direction ?? "ltr"), ["ltr"]);
    const pageBox = snapshot.pages[0]!.pageBox!;
    const logo = snapshot.blocks.filter((block) => block.authorId === "logo");
    assert.equal(logo.length, 1, `#logo: ${logo.length} records`);
    // Premise: the heading's line lies entirely right of the page box (the overflow column's side in
    // ltr), in flow, and entirely right of the heading's own box.
    const lines = snapshot.textLines.filter((line) => line.blockKey === logo[0]!.nodeKey && line.visible);
    assert.ok(lines.some((line) => line.outOfFlow !== true && line.box.x > pageBox.x + pageBox.width && line.box.x > logo[0]!.box.x + logo[0]!.box.width),
      `the heading's line no longer lies beside the page outside its box: ${JSON.stringify(lines.map((line) => line.box))} / ${JSON.stringify(logo[0]!.box)}`);
    const placement = pagePlacement(snapshot);
    for (const block of snapshot.blocks) assert.equal(placement.of(block), "page", `${block.tag}#${block.authorId ?? block.nodeKey}`);
    assert.deepEqual(placement.lost, []);
    const report = judge(rtlIr!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.equal(report.verdict, "clean");
  });
  it("excludes screen-reader tables and a screen-only chart its author positioned off the page, and the run is clean", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = positioned?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    // Premise: the tables lie entirely left of the page box, positioned out of the flow, and an SVG
    // viewport lies there too.
    const tables = snapshot.blocks.filter((block) => block.tag === "table");
    assert.ok(tables.length >= 2, `${tables.length} tables`);
    for (const table of tables) {
      const pageBox = snapshot.pages.find((p) => p.pageNumber === table.page)!.pageBox!;
      assert.equal(table.position, "absolute");
      assert.ok(table.box.x + table.box.width < pageBox.x, `table ${table.nodeKey} no longer lies left of its page: ${JSON.stringify(table.box)}`);
      assert.equal(placement.of(table), "outside-page");
      assert.equal(placement.target("block", table.nodeKey)?.positioned, true, table.nodeKey);
    }
    const offSvg = snapshot.svg.filter((svg) => placement.target("svg-text", svg.nodeKey)?.placement === "outside-page");
    assert.ok(offSvg.length >= 1, "the screen-only chart no longer lies off the page");
    for (const svg of offSvg) assert.equal(placement.target("svg-text", svg.nodeKey)?.positioned, true, svg.nodeKey);
    assert.deepEqual(placement.lost, []);
    const report = judge(positioned!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    const excluded = report.evaluations.filter((row) => row.reason === "rule/target-positioned-off-page");
    assert.ok(excluded.some((row) => row.ruleId === "layout/unbreakable-block-too-tall") && excluded.some((row) => row.ruleId === "svg/text-overflows-viewport"),
      [...new Set(excluded.map((row) => row.ruleId))].join(", "));
    assert.ok(excluded.every((row) => row.status === "excluded" && row.countsTowardCoverage === false));
    assert.equal(report.verdict, "clean");
  });
  it("reports a blank page that holds only a 0 px fragment renumbered first after its element's copy", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = emptyFragment?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const records = snapshot.blocks.filter((block) => block.authorId === "fig");
    // Premise: a copy beside an earlier page, then a 0 px printed fragment alone on its page, which
    // the printed chain numbers first.
    const copy = records.find((block) => placement.of(block) === "overflow-residue");
    const empty = records.find((block) => placement.of(block) === "page" && block.box.height === 0);
    assert.ok(copy && empty && copy.page < empty.page, `the figure no longer leaves a copy and a 0 px fragment: ${JSON.stringify(records.map((block) => [block.page, placement.of(block), block.box.height]))}`);
    assert.equal(placement.chain(empty).index, 0);
    assert.ok(empty.fragmentIndex > 0);
    const page = snapshot.pages.find((p) => p.pageNumber === empty.page)!;
    assert.ok(page.fill.net < 0.5, `page ${page.pageNumber} is not blank: net fill ${page.fill.net}`);
    const report = judge(emptyFragment!);
    assert.ok(report.findings.some((finding) => finding.ruleId === "layout/orphaned-continuation-page" && finding.page === empty.page),
      report.findings.map((finding) => `${finding.ruleId}@${finding.page}`).join(", "));
  });

  it("reports a blank trailing page that holds only the continuation of an element positioned off the page", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = trailing?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const last = snapshot.pages.at(-1)!;
    // Premise: the last page holds records of the positioned element only, off the page, none of
    // them its first fragment.
    const here = snapshot.blocks.filter((block) => block.page === last.pageNumber);
    assert.ok(here.length > 0 && here.every((block) => placement.of(block) !== "page" && block.fragmentIndex > 0),
      `page ${last.pageNumber}: ${JSON.stringify(here.map((block) => [block.tag, block.authorId, placement.of(block), block.fragmentIndex]))}`);
    assert.ok(last.fill.net < 0.5, `page ${last.pageNumber} is not blank: net fill ${last.fill.net}`);
    const report = judge(trailing!);
    assert.deepEqual(report.findings.filter((finding) => finding.ruleId === "layout/orphaned-continuation-page").map((finding) => finding.page), [last.pageNumber]);
  });

  it("never claims carousel cards their author clipped beyond the page's edge lost, and excludes them (re-audit six)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = clipped?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const record = (id: string) => {
      const found = snapshot.blocks.find((block) => block.authorId === id);
      assert.ok(found, `no record for #${id}`);
      return found;
    };
    // Premise: the clipped cards lie entirely right of the page box, in the flow, with a visible line.
    for (const id of ["hidden", "hidden-p", "hidden2", "hidden2-p"]) {
      const card = record(id);
      const pageBox = snapshot.pages.find((p) => p.pageNumber === card.page)!.pageBox!;
      assert.ok(card.box.x > pageBox.x + pageBox.width, `#${id} no longer lies right of its page: ${JSON.stringify(card.box)}`);
      assert.equal(card.position, "static");
      assert.equal(card.clipped, true, `#${id}: the collector did not record the author's clipping`);
      assert.equal(placement.target("block", card.nodeKey)?.positioned, true, id);
    }
    for (const id of ["title", "p1", "track", "shown", "shown-p", "track2", "shown2-p", "p2"]) assert.equal(record(id).clipped, undefined, `#${id}`);
    const chartTarget = placement.target("svg-text", snapshot.svg[0]!.nodeKey);
    assert.deepEqual([chartTarget?.placement, chartTarget?.positioned, chartTarget?.clipped], ["outside-page", true, true]);
    assert.deepEqual(placement.lost, []);
    const report = judge(clipped!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.ok(report.evaluations.some((row) => row.reason === "rule/target-positioned-off-page" && row.ruleId === "svg/text-overflows-viewport"));
    assert.equal(report.verdict, "clean");
  });

  it("excludes screen-only charts in 1 px positioned wrappers by the SVG's own positioned ancestor (re-audit six)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = svgSr?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    // Premise: two charts entirely left of the page, each wider than its 1 px wrapper's box.
    assert.equal(snapshot.svg.length, 2);
    for (const svg of snapshot.svg) {
      const pageBox = snapshot.pages.find((p) => p.pageNumber === svg.page)!.pageBox!;
      const wrapper = snapshot.blocks.find((block) => block.page === svg.page && block.position === "absolute" && block.box.x === svg.viewportScreen.x)!;
      assert.ok(svg.viewportScreen.x + svg.viewportScreen.width < pageBox.x, `${svg.nodeKey} no longer lies left of the page`);
      assert.ok(wrapper && wrapper.box.width === 1 && svg.viewportScreen.width > 1, `${svg.nodeKey}: the wrapper holds the viewport`);
      assert.equal(svg.outOfFlowAncestor, true, `${svg.nodeKey}: the collector did not record the positioned ancestor`);
      assert.equal(placement.target("svg-text", svg.nodeKey)?.positioned, true, svg.nodeKey);
    }
    const report = judge(svgSr!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.equal(report.verdict, "clean");
  });

  it("never claims cards outside a clip-path inset() window lost, though they lie inside the track's box (re-audit seven)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = inset?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const record = (id: string) => {
      const found = snapshot.blocks.find((block) => block.authorId === id);
      assert.ok(found, `no record for #${id}`);
      return found;
    };
    // Premise: each hidden card lies right of the page, in the flow, INSIDE its track's box.
    for (const [id, trackId] of [["hidden", "track"], ["hidden-p", "track"], ["hidden2", "track2"], ["hidden2-p", "track2"]] as const) {
      const card = record(id);
      const track = record(trackId).box;
      const pageBox = snapshot.pages.find((p) => p.pageNumber === card.page)!.pageBox!;
      assert.ok(card.box.x > pageBox.x + pageBox.width && card.box.x + card.box.width <= track.x + track.width, `#${id}: ${JSON.stringify([card.box, track])}`);
      assert.equal(card.position, "static");
      assert.equal(card.clipped, true, `#${id}: the collector took the track's box for its clip region`);
    }
    for (const id of ["title", "p1", "track", "shown", "shown-p", "track2", "shown2", "shown2-p", "p2"]) assert.equal(record(id).clipped, undefined, `#${id}`);
    assert.deepEqual(pagePlacement(snapshot).lost, []);
    const report = judge(inset!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.notEqual(report.exitReason, "env/content-not-printed");
    assert.ok(["clean", "findings"].includes(report.verdict), report.verdict);
  });

  it("clips one axis for overflow-y: clip or overflow-x: clip, and ends with exit 4 for the paragraph the sheet cut (re-audit seven)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = axis?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const record = (id: string) => {
      const found = snapshot.blocks.find((block) => block.authorId === id);
      assert.ok(found, `no record for #${id}`);
      return found;
    };
    const lost = record("lost-p");
    const section = record("ysec");
    const pageBox = snapshot.pages.find((p) => p.pageNumber === lost.page)!.pageBox!;
    // Premise: the paragraph lies right of the page and of its section's box, level with the section.
    assert.ok(lost.box.x > pageBox.x + pageBox.width && lost.box.x > section.box.x + section.box.width, JSON.stringify([lost.box, section.box]));
    assert.ok(lost.box.y >= section.box.y && lost.box.y + lost.box.height <= section.box.y + section.box.height, JSON.stringify([lost.box, section.box]));
    assert.equal(lost.clipped, undefined, "overflow-y: clip clipped the x axis");
    assert.ok(pagePlacement(snapshot).lost.some((item) => item.block.nodeKey === lost.nodeKey), JSON.stringify(pagePlacement(snapshot).lost.map((item) => item.block.authorId)));
    // Premise: #tall runs on below #xsec's box; overflow-x: clip leaves those lines visible.
    const xsec = record("xsec").box;
    const tall = snapshot.textLines.filter((line) => line.blockKey === record("tall").nodeKey);
    assert.ok(tall.some((line) => line.box.y >= xsec.y + xsec.height), JSON.stringify(tall.map((line) => line.box)));
    assert.deepEqual(tall.map((line) => line.clipped === true), tall.map(() => false), "overflow-x: clip clipped the lines below the section");
    const report = judge(axis!);
    assert.equal(report.exitReason, "env/content-not-printed");
  });

  it("lets an absolute note escape the overflow of a static box: excluded as positioned beside its printed box, not as clipped (re-audit seven, hunt nine)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = escape?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const record = (id: string) => {
      const found = snapshot.blocks.find((block) => block.authorId === id);
      assert.ok(found, `no record for #${id}`);
      return found;
    };
    // Premise: both notes lie right of the page, outside their overflow: hidden box.
    for (const id of ["escaped", "held"]) {
      const note = record(id);
      const pageBox = snapshot.pages.find((p) => p.pageNumber === note.page)!.pageBox!;
      assert.ok(note.box.x > pageBox.x + pageBox.width, `#${id}: ${JSON.stringify(note.box)}`);
      assert.equal(note.position, "absolute");
    }
    assert.equal(placement.of(record("static-box")), "page", "the premise: the static box printed whole");
    for (const id of ["escaped", "escaped-p"]) {
      assert.equal(record(id).clipped, undefined, `#${id}: a static box's overflow clipped a note it does not contain`);
      assert.equal(record(id).inFlowAnchor, record("static-box").nodeKey, `#${id}: the collector did not record the box it hangs from`);
      const target = placement.target("block", record(id).nodeKey);
      assert.deepEqual([target?.positioned, target?.clipped], [true, undefined], id);
    }
    for (const id of ["held", "held-p"]) {
      assert.equal(record(id).clipped, true, `#${id}: the positioned box contains and clips it`);
      assert.equal(placement.target("block", record(id).nodeKey)?.clipped, true, id);
    }
    assert.deepEqual(placement.lost, []);
    for (const id of ["title", "p1", "static-box", "in-static", "positioned-box", "in-positioned", "p2"]) assert.equal(record(id).inFlowAnchor, undefined, `#${id}`);
    const report = judge(escape!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.ok(report.evaluations.some((row) => row.targetRef.nodeKey === record("escaped-p").nodeKey && row.reason === "rule/target-positioned-off-page"));
  });

  it("excludes a screen-only chart positioned off the canvas to the right of the page, and the run is clean (re-audit seven)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = svgEnd?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    // Premise: two charts, one on the page and one entirely right of it under a positioned panel.
    assert.equal(snapshot.svg.length, 2);
    const copy = snapshot.svg.find((svg) => svg.outOfFlowAncestor === true);
    assert.ok(copy, "the collector did not record the copy's positioned ancestor");
    const pageBox = snapshot.pages.find((p) => p.pageNumber === copy.page)!.pageBox!;
    assert.ok(copy.viewportScreen.x > pageBox.x + pageBox.width, JSON.stringify(copy.viewportScreen));
    assert.equal(pagePlacement(snapshot).target("svg-text", copy.nodeKey)?.positioned, true);
    const report = judge(svgEnd!);
    assert.deepEqual(report.notMeasured.filter((row) => row.ruleId === "svg/text-overflows-viewport"), []);
    assert.ok(report.evaluations.some((row) => row.ruleId === "svg/text-overflows-viewport" && row.reason === "rule/target-positioned-off-page"));
    assert.equal(report.verdict, "clean");
  });

  it("takes content-visibility: auto for the containing block and clip of a popover, and the run is clean (hunt nine)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = cvPopover?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const record = (id: string) => {
      const found = snapshot.blocks.find((block) => block.authorId === id);
      assert.ok(found, `no record for #${id}`);
      return found;
    };
    // Premise: both popovers lie right of the page, absolutely positioned, avoid blocks.
    for (const id of ["pop-clip", "pop-only"]) {
      const pop = record(id);
      const pageBox = snapshot.pages.find((p) => p.pageNumber === pop.page)!.pageBox!;
      assert.ok(pop.box.x > pageBox.x + pageBox.width, `#${id}: ${JSON.stringify(pop.box)}`);
      assert.equal(pop.position, "absolute");
      assert.equal(pop.effectiveStyle.breakInside, "avoid");
      // Red before: no ancestor contained the popover, so neither card's clip applied.
      assert.equal(pop.clipped, true, `#${id}: content-visibility: auto did not contain and clip the popover`);
      assert.equal(placement.target("block", pop.nodeKey)?.clipped, true, id);
    }
    for (const id of ["title", "p1", "cv-clip", "in-clip", "cv-only", "in-only", "p2"]) assert.equal(record(id).clipped, undefined, `#${id}`);
    assert.deepEqual(placement.lost, []);
    const report = judge(cvPopover!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.ok(report.evaluations.some((row) => row.ruleId === "layout/unbreakable-block-too-tall" && row.reason === "rule/target-positioned-off-page"));
    assert.equal(report.verdict, "clean");
  });

  it("excludes break-inside: avoid popovers beside the page whose cards printed whole, and the run is clean (hunt nine)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = popover?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const record = (id: string) => {
      const found = snapshot.blocks.find((block) => block.authorId === id);
      assert.ok(found, `no record for #${id}`);
      return found;
    };
    // Premise: each popover lies right of the page, unclipped, and its card printed whole.
    for (const [id, cardId] of [["pop-clip", "static-clip"], ["pop-plain", "plain"]] as const) {
      const pop = record(id);
      const pageBox = snapshot.pages.find((p) => p.pageNumber === pop.page)!.pageBox!;
      assert.ok(pop.box.x > pageBox.x + pageBox.width, `#${id}: ${JSON.stringify(pop.box)}`);
      assert.equal(pop.position, "absolute");
      assert.equal(pop.clipped, undefined, `#${id}`);
      assert.equal(placement.of(record(cardId)), "page", `#${cardId} did not print whole`);
      assert.equal(pop.inFlowAnchor, record(cardId).nodeKey, `#${id}: the collector did not record the card it hangs from`);
      assert.deepEqual(placement.target("block", pop.nodeKey), { placement: "outside-page", printed: 0, positioned: true }, id);
    }
    assert.deepEqual(placement.lost, []);
    const report = judge(popover!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.ok(report.evaluations.some((row) => row.ruleId === "layout/unbreakable-block-too-tall" && row.reason === "rule/target-positioned-off-page"));
    assert.equal(report.verdict, "clean");
  });

  it("excludes screen-only chart containers off the canvas to the right, split over a page break, and the run is clean (hunt nine)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = screenCopy?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const right = snapshot.blocks.filter((block) => block.classList.includes("screen-copy") && block.classList.includes("right"));
    // Premise: the right-hand containers lie beside their pages on the inline-end side, one of them
    // split over a page break, and hang from the content area itself.
    assert.ok(right.length >= 3, JSON.stringify(right.map((block) => block.nodeKey)));
    assert.ok(right.some((block) => block.fragmentCount > 1), "no container split over a page break");
    for (const block of right) {
      const pageBox = snapshot.pages.find((p) => p.pageNumber === block.page)!.pageBox!;
      assert.ok(block.box.x > pageBox.x + pageBox.width, `${block.nodeKey}: ${JSON.stringify(block.box)}`);
      assert.equal(block.position, "absolute");
      assert.equal(block.inFlowAnchor, null, block.nodeKey);
      assert.equal(placement.target("block", block.nodeKey)?.positioned, true, block.nodeKey);
    }
    assert.deepEqual(placement.lost, []);
    const report = judge(screenCopy!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.ok(report.evaluations.some((row) => row.ruleId === "layout/widow" && row.reason === "rule/target-positioned-off-page"));
    assert.equal(report.verdict, "clean");
  });

  it("excludes a popover whose figure is the copy Paged.js left of one printed on a later page, and the run is clean", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = residueAnchor?.snapshot;
    assert.ok(snapshot, "no snapshot; the first case reports why");
    const placement = pagePlacement(snapshot);
    const byKey = new Map(snapshot.blocks.map((block) => [block.nodeKey, block]));
    const onCopy = snapshot.blocks.filter((block) => block.classList.includes("pop") &&
      placement.of(byKey.get(block.inFlowAnchor ?? "") ?? block) === "overflow-residue");
    // Premise: at least one popover hangs from a figure's copy beside the page.
    assert.ok(onCopy.length > 0, "no popover hangs from an overflow-column copy");
    // Red before: declined, layout/unbreakable-block-too-tall below its floor, exit 4 (0.11.1: clean).
    for (const pop of onCopy) assert.equal(placement.target("block", pop.nodeKey)?.positioned, true, pop.nodeKey);
    assert.deepEqual(placement.lost, []);
    const report = judge(residueAnchor!);
    assert.deepEqual(report.notMeasured.filter((row) => row.reason === "env/target-outside-page" || row.reason === "env/content-not-printed"), []);
    assert.equal(report.verdict, "clean");
  });
});
