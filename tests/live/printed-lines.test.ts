/**
 * What the rules count as printed, asked of the browser through the production chain.
 *
 * Three defects a blind three-model panel measured on our own products (breaklint 0.11.1, 340
 * judged findings), each reproduced here before it was fixed:
 *
 *   - type/straight-quotes counted text the page never prints: 3 of 3 findings were JavaScript
 *     string quotes from an inline <script> in a chapter section (33, 198 and 39 "occurrences").
 *     tests/fixtures/non-rendered-text.html puts script, style, noscript, template, a class-hidden
 *     paragraph, a hidden span and a visibility: hidden paragraph next to one printed positive
 *     control;
 *   - type/short-last-line judged an inline-block badge or key cap as the paragraph's closing line:
 *     5 of 28 findings. tests/fixtures/inline-badges.html holds a mid-line "(5)", a round "4a"
 *     legend badge, an "Esc" key cap, an inline-flex badge, a block-level span and one real runt;
 *   - a decorated box that breaks at a page end leaves an empty bar and background behind, and a
 *     heading followed only by such a stub was not reported. tests/fixtures/empty-box-fragment.html
 *     produces the stub the way the products did (a label and stamp chained to the first paragraph
 *     with break-after: avoid) and next to it the cases that must stay silent.
 *
 * Then the findings of an independent review of those fixes, each with its own case: a visible
 * span inside a hidden paragraph, opacity: 0 text, an image and a hidden box's paint, two identical
 * runs of which one is hidden, running elements without a source id (a span in a heading, and every
 * running element under --no-source-map, tests/fixtures/running-text.html), a closing line holding
 * only an inline-flex badge, a badge alone on a solid-set line, a badge in justified text, and a
 * box whose first fragment holds a painted bar or a ::before label.
 *
 * And one of the 0.12.0 review: a footnote marker set position: absolute at the end of a line, and
 * a visually-hidden label at a paragraph's end, counted as lines of the paragraph by layout/widow
 * and type/short-last-line (tests/fixtures/positioned-markers.html).
 *
 * The chain is the production one: `renderDocuments` with the real source injector, loopback
 * server, primitives, Paged.js bundle and collector, then the real rules through `runDocument`.
 * The oracle is each fixture's authored structure: which element ids print, which are hidden, which
 * box the paginator split — never the rule output being tested. Prerequisites FAIL rather than skip,
 * as everywhere in the live suite.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { renderDocuments, type RenderResult } from "../../src/acquire/render-run.ts";
import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";
import type { DocumentInput } from "../../src/core/engine.ts";
import { runDocument } from "../../src/core/engine.ts";
import type { Snapshot } from "../../src/core/types.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = ["tests/fixtures/non-rendered-text.html", "tests/fixtures/inline-badges.html", "tests/fixtures/empty-box-fragment.html"];
const RUNNING = "tests/fixtures/running-text.html";
const MARKERS = "tests/fixtures/positioned-markers.html";
const ICON = "tests/fixtures/ir-icon-end.html";
const ATOM_OVERFLOW = "tests/fixtures/atomic-visible-overflow.html";
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  resolvePackageRoot("pagedjs", REPO) ? null : "pagedjs",
  resolvePackageRoot("pdfjs-dist", REPO) ? null : "pdfjs-dist",
].filter((value): value is string => value !== null);

function judge(document: DocumentInput | null, ids: string[]) {
  assert.ok(document?.snapshot, "no snapshot; the first case reports why");
  return runDocument(document, {
    failOn: "never", activeRules: ids.map((id) => RULES_BY_ID.get(id)!), optionsByRule: {}, coverageFloors: {},
  }).report;
}

function authorIdOf(snapshot: Snapshot, nodeKey: string): string | null {
  return snapshot.blocks.find((block) => block.nodeKey === nodeKey)?.authorId ?? null;
}

describe("printed text and empty fragments, live", () => {
  let root = "";
  let result: RenderResult | null = null;
  let text: DocumentInput | null = null;
  let badges: DocumentInput | null = null;
  let boxes: DocumentInput | null = null;
  let running: DocumentInput | null = null;
  let markers: DocumentInput | null = null;
  let icon: DocumentInput | null = null;
  let atomOverflow: DocumentInput | null = null;
  let runningUnmapped: DocumentInput | null = null;
  let unmapped: RenderResult | null = null;

  before(async () => {
    if (missing.length > 0) {
      if (optional) return;
      assert.fail(`this suite cannot run without: ${missing.join(", ")}. Set BREAKLINT_LIVE_OPTIONAL=1 to skip.`);
    }
    root = mkdtempSync(join(tmpdir(), "breaklint-printed-"));
    result = await renderDocuments([...FIXTURES, RUNNING, MARKERS, ICON, ATOM_OVERFLOW].map((file) => join(REPO, file)), {
      outDir: join(root, "evidence"),
      // The questions are text, lines and fragments; evidence binding changes none of them.
      evidenceBinding: false,
      sourceMapInjection: true,
      network: { mode: "offline", allowed: [] },
      locale: "en-US",
    });
    text = result.documents[0] ?? null;
    badges = result.documents[1] ?? null;
    boxes = result.documents[2] ?? null;
    running = result.documents[3] ?? null;
    markers = result.documents[4] ?? null;
    icon = result.documents[5] ?? null;
    atomOverflow = result.documents[6] ?? null;
    // Without source ids: only Paged.js's data-ref ties a running element to its margin copies.
    unmapped = await renderDocuments([join(REPO, RUNNING)], {
      outDir: join(root, "evidence-unmapped"), evidenceBinding: false, sourceMapInjection: false,
      network: { mode: "offline", allowed: [] }, locale: "en-US",
    });
    runningUnmapped = unmapped.documents[0] ?? null;
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("renders the seven fixtures through the production chain on Paged.js 0.4.3, one also without source ids", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    assert.equal(result?.fatal, null, `render failed: ${JSON.stringify(result?.fatal)}`);
    assert.equal(unmapped?.fatal, null, `render without source ids failed: ${JSON.stringify(unmapped?.fatal)}`);
    assert.deepEqual(result?.environment?.layoutSource, { engine: "pagedjs", version: "0.4.3" });
    for (const document of [text, badges, boxes, running, markers, icon, atomOverflow, runningUnmapped]) {
      assert.ok(document?.snapshot,
        `${document?.path}: no snapshot — ${JSON.stringify(document?.infrastructure.map((event) => event.kind))}`);
    }
    t.diagnostic(`browser: ${result?.environment?.browserVersion ?? "unknown"}`);
  });

  it("reports straight quotes and spaced hyphens only in printed text", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const report = judge(text, ["type/straight-quotes", "type/spaced-hyphen"]);
    const snapshot = text!.snapshot!;
    for (const id of ["type/straight-quotes", "type/spaced-hyphen"]) {
      const flagged = report.findings.filter((finding) => finding.ruleId === id)
        .map((finding) => authorIdOf(snapshot, finding.target.nodeKey));
      // The visible span in the hidden paragraph, the printed one of the two identical spans, the
      // running span in the heading, and the control.
      assert.deepEqual(flagged, ["shown-in-hidden", "dupe", "runhead", "real"], `${id} reported ${JSON.stringify(flagged)}`);
      // script, style and noscript in the chapter; the class-hidden paragraph, the hidden span, the
      // visibility: hidden paragraph, the hidden text around the visible span, the opacity: 0
      // paragraph and the hidden one of the two identical spans. The template never becomes a run.
      const notRendered = report.evaluations.filter((row) => row.ruleId === id && row.reason === "text-not-rendered");
      assert.equal(notRendered.length, 9, `${id}: ${notRendered.length} runs excluded as not rendered`);
      assert.equal(report.coverage[id]!.candidates, report.coverage[id]!.measured);
    }
    const state = (authorId: string) => snapshot.textRuns
      .filter((run) => authorIdOf(snapshot, run.blockKey) === authorId && /["-]/u.test(run.text))
      .map((run) => (run.excluded ? run.excludeReason : "measured"));
    assert.deepEqual(state("dupe"), ["not-rendered:not-printed", "measured"], "the hidden duplicate first, then the printed one");
    assert.deepEqual(state("shown-in-hidden"), ["measured"]);
    assert.deepEqual(state("faded"), ["not-rendered:not-printed"]);
    const reasons = snapshot.textRuns.filter((run) => run.excluded).map((run) => run.excludeReason).sort();
    assert.deepEqual(reasons, ["not-rendered:noscript", ...Array(6).fill("not-rendered:not-printed"), "not-rendered:script", "not-rendered:style"]);
  });

  it("judges the text of a running element, which prints in the margins, with and without source ids", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    for (const [label, document] of [["with source ids", running], ["without source ids", runningUnmapped]] as const) {
      const snapshot = document!.snapshot!;
      // Premise: Paged.js hid the running paragraph's in-flow original.
      assert.equal(snapshot.blocks.find((block) => block.authorId === "running")?.display, "none", `${label}: premise`);
      const report = judge(document, ["type/straight-quotes"]);
      assert.deepEqual(report.findings.map((finding) => authorIdOf(snapshot, finding.target.nodeKey)), ["running", "runhead", "real"], label);
      assert.deepEqual(snapshot.textRuns.filter((run) => run.excluded), [], `${label}: a running text was excluded`);
    }
  });

  it("groups an atomic inline's text into the line it sits on, and reports only the real runts", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = badges!.snapshot!;
    const linesOf = (authorId: string) => {
      const block = snapshot.blocks.find((candidate) => candidate.authorId === authorId);
      assert.ok(block, `no record for #${authorId}`);
      return snapshot.textLines.filter((line) => line.blockKey === block.nodeKey && line.visible);
    };
    // The authored line count of each paragraph: two set lines, one caption line, two lines; the
    // badge-only closing lines after a <br> are lines of their own, also under tight leading.
    assert.deepEqual(Object.fromEntries(["mid", "legend", "key", "flex", "flex-runt", "tight"].map((id) => [id, linesOf(id).length])),
      { mid: 2, legend: 1, key: 2, flex: 2, "flex-runt": 3, tight: 3 });
    // A blockified flex item's text is the paragraph's own: its line is the closing line.
    assert.equal(linesOf("flex-runt").at(-1)!.ownText, true, "the inline-flex badge's line is nobody's own");
    // The badge widens its line instead of ending it: the key cap's line reaches the cap's right edge.
    const key = linesOf("key");
    assert.ok(key[1]!.box.x + key[1]!.box.width > key[0]!.box.x + 0.9 * key[0]!.box.width,
      "the Esc key cap is not part of the full closing line");
    const report = judge(badges, ["type/short-last-line"]);
    assert.deepEqual(report.findings.map((finding) => authorIdOf(snapshot, finding.target.nodeKey)), ["runt", "flex-runt", "tight"]);
  });

  it("measures an atomic inline in justified text as one word box on its line", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = badges!.snapshot!;
    const block = snapshot.blocks.find((candidate) => candidate.authorId === "justified")!;
    const host = snapshot.textLines.find((line) => line.blockKey === block.nodeKey && (line.wordBoxes ?? []).some((word) => word.text === "count"))!;
    const words = host.wordBoxes!.map((word) => word.text);
    assert.ok(words.includes("(12)"), `the badge is missing from its line's word boxes: ${words.join(" ")}`);
    assert.equal(words.indexOf("(12)"), words.indexOf("count") + 1, "the badge's box stands between its neighbours");
    const report = judge(badges, ["type/excessive-word-spacing"]);
    assert.deepEqual(report.findings.filter((finding) => finding.target.nodeKey === block.nodeKey), [],
      "the gap across the badge read as one wide space");
  });

  it("counts a positioned marker and a visually-hidden label as no line of the paragraph", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = markers!.snapshot!;
    const fragments = (authorId: string) => snapshot.blocks.filter((block) => block.authorId === authorId);
    const linesOf = (block: Snapshot["blocks"][number]) => snapshot.textLines.filter((line) => line.blockKey === block.nodeKey && line.visible);
    // Premise, from the authored geometry: each widow case is split 8 + 1, its last line on the
    // continuation page, and the visually-hidden label wraps into lines of its own beside the page.
    for (const id of ["widow-mark", "widow-sr"]) {
      assert.deepEqual(fragments(id).map((block) => linesOf(block).filter((line) => line.outOfFlow !== true).length), [8, 1], id);
    }
    assert.ok(linesOf(fragments("widow-sr")[1]!).some((line) => line.outOfFlow === true), "the hidden label lies on the line, not off it");
    // The marker widens the closing line it ends; it is no line of its own.
    for (const id of ["widow-mark", "full-mark", "runt-mark"]) {
      const block = fragments(id).at(-1)!;
      assert.equal(linesOf(block).some((line) => line.outOfFlow === true), false, `${id}: the marker is a line of its own`);
    }
    const report = judge(markers, ["layout/widow", "layout/orphan", "type/short-last-line"]);
    assert.deepEqual(report.findings.map((finding) => `${finding.ruleId} ${authorIdOf(snapshot, finding.target.nodeKey)}`).sort(), [
      "layout/widow widow-mark", "layout/widow widow-sr", "type/short-last-line runt-mark",
    ]);
  });

  it("keeps an image-replacement icon at a paragraph's end on its line, by the icon's own box (re-audit six)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = icon!.snapshot!;
    const block = snapshot.blocks.find((candidate) => candidate.authorId === "p1");
    assert.ok(block, "no record for #p1");
    const lines = snapshot.textLines.filter((line) => line.blockKey === block.nodeKey && line.visible);
    // Premise: the icon's glyphs lie ten thousand pixels from its box (the run's text is "PDF").
    assert.equal(lines.length, 1, `the icon's displaced glyphs made a line of their own: ${JSON.stringify(lines.map((line) => line.box))}`);
    assert.ok(lines[0]!.box.width < 1000, `the line took in the displaced glyphs: ${JSON.stringify(lines[0]!.box)}`);
    const report = judge(icon, ["type/short-last-line", "layout/widow", "layout/orphan"]);
    assert.deepEqual(report.findings.map((finding) => `${finding.ruleId}@${authorIdOf(snapshot, finding.target.nodeKey)}`), []);
  });

  it("measures the painted text an atomic inline lets overflow, not its narrower box (re-audit seven)", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = atomOverflow!.snapshot!;
    const block = snapshot.blocks.find((candidate) => candidate.authorId === "p1");
    assert.ok(block, "no record for #p1");
    const lines = snapshot.textLines.filter((line) => line.blockKey === block.nodeKey && line.visible);
    const last = lines[lines.length - 1]!;
    // Premise: the closing line holds only the 8 px inline-block, its text starting past the box.
    const ownWords = lines.slice(0, -1).every((line) => line.box.x < last.box.x);
    assert.ok(lines.length >= 2 && ownWords, JSON.stringify(lines.map((line) => line.box)));
    assert.ok(last.box.width > 100, `the closing line took the inline-block's box for its text: ${JSON.stringify(last.box)}`);
    const report = judge(atomOverflow, ["type/short-last-line"]);
    assert.ok(report.evaluations.some((row) => row.targetRef.nodeKey === block.nodeKey && row.status === "measured"), "#p1 was not measured");
    assert.deepEqual(report.findings.map((finding) => `${finding.ruleId}@${authorIdOf(snapshot, finding.target.nodeKey)}`), []);
  });

  it("reports the empty stub a decorated box leaves, and not a normal split, an image or the remedy", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = boxes!.snapshot!;
    const report = judge(boxes, ["layout/empty-box-fragment"]);
    const flagged = report.findings.map((finding) => [authorIdOf(snapshot, finding.target.nodeKey), finding.target.fragmentIndex]);
    // ghost: its only image is opacity: 0 and prints nothing.
    assert.deepEqual(flagged, [["stub", 0], ["heading-stub", 0], ["ghost", 0]]);
    for (const finding of report.findings) assert.match(finding.message, /at the bottom of page \d+/u);
    // The premises the silent cases rest on, read from the measured fragments themselves.
    const fragments = (id: string) => snapshot.blocks.filter((block) => block.authorId === id);
    assert.equal(fragments("kept").length, 2, "premise: the kept box breaks after its first lines");
    assert.equal(fragments("figure-box").length, 2, "premise: the figure box breaks after its image");
    assert.equal(fragments("figure-box")[0]!.paint?.inkElements, 1);
    assert.equal(fragments("remedied").length, 1, "break-inside: avoid moves the box whole");
    assert.deepEqual(fragments("stub")[0]!.paint?.decoration, ["background-color", "border-left"]);
    assert.equal(fragments("ghost").length, 2, "premise: the ghost box breaks after its image");
    assert.equal(fragments("ghost")[0]!.paint?.inkElements, 0, "an opacity: 0 image is no ink");
    // A painted bar and a ::before label print in the first fragment: content.
    for (const id of ["bar-box", "labelled"]) {
      assert.equal(fragments(id).length, 2, `premise: ${id} breaks with its first fragment at a page end`);
      assert.equal(fragments(id)[0]!.paint?.inkElements, 1, `${id}: what its first fragment prints`);
    }
    // A box with visibility: hidden paints no bar and no background, whatever its children do.
    assert.deepEqual(fragments("hidden-frame").map((fragment) => fragment.paint?.decoration), [[]]);
  });

  it("reports a heading followed only by an empty stub, although room remains below it", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = boxes!.snapshot!;
    const report = judge(boxes, ["layout/heading-at-page-bottom"]);
    assert.deepEqual(report.findings.map((finding) => authorIdOf(snapshot, finding.target.nodeKey)), ["stranded"]);
    const row = report.evaluations.find((entry) => entry.ruleId === "layout/heading-at-page-bottom" && entry.predicate.violated === true)!;
    const remaining = row.measurements.find((m) => m.name === "remaining-line-heights")!.value as number;
    assert.ok(remaining > 2, `premise: the threshold alone would not report it (${remaining} line heights remain)`);
  });
});
