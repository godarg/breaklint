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

  before(async () => {
    if (missing.length > 0) {
      if (optional) return;
      assert.fail(`this suite cannot run without: ${missing.join(", ")}. Set BREAKLINT_LIVE_OPTIONAL=1 to skip.`);
    }
    root = mkdtempSync(join(tmpdir(), "breaklint-printed-"));
    result = await renderDocuments(FIXTURES.map((file) => join(REPO, file)), {
      outDir: join(root, "evidence"),
      // The questions are text, lines and fragments; evidence binding changes none of them.
      evidenceBinding: false,
      sourceMapInjection: true,
      network: { mode: "offline", allowed: [] },
      locale: "en-US",
    });
    [text, badges, boxes] = [result.documents[0] ?? null, result.documents[1] ?? null, result.documents[2] ?? null];
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("renders the three fixtures through the production chain on Paged.js 0.4.3", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    assert.equal(result?.fatal, null, `render failed: ${JSON.stringify(result?.fatal)}`);
    assert.equal(result?.environment?.pagedjsVersion, "0.4.3");
    for (const document of [text, badges, boxes]) {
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
      assert.deepEqual(flagged, ["real"], `${id} reported ${JSON.stringify(flagged)}`);
      // script, style and noscript in the chapter; the class-hidden paragraph, the hidden span and
      // the visibility: hidden paragraph. The template never becomes a run.
      const notRendered = report.evaluations.filter((row) => row.ruleId === id && row.reason === "text-not-rendered");
      assert.equal(notRendered.length, 6, `${id}: ${notRendered.length} runs excluded as not rendered`);
      assert.equal(report.coverage[id]!.candidates, report.coverage[id]!.measured);
    }
    const reasons = snapshot.textRuns.filter((run) => run.excluded).map((run) => run.excludeReason).sort();
    assert.deepEqual(reasons, ["not-rendered:noscript", "not-rendered:not-printed", "not-rendered:not-printed",
      "not-rendered:not-printed", "not-rendered:script", "not-rendered:style"]);
  });

  it("groups an atomic inline's text into the line it sits on, and reports only the real runt", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = badges!.snapshot!;
    const linesOf = (authorId: string) => {
      const block = snapshot.blocks.find((candidate) => candidate.authorId === authorId);
      assert.ok(block, `no record for #${authorId}`);
      return snapshot.textLines.filter((line) => line.blockKey === block.nodeKey && line.visible);
    };
    // The authored line count of each paragraph: two set lines, one caption line, two lines.
    assert.deepEqual(Object.fromEntries(["mid", "legend", "key", "flex"].map((id) => [id, linesOf(id).length])),
      { mid: 2, legend: 1, key: 2, flex: 2 });
    // The badge widens its line instead of ending it: the key cap's line reaches the cap's right edge.
    const key = linesOf("key");
    assert.ok(key[1]!.box.x + key[1]!.box.width > key[0]!.box.x + 0.9 * key[0]!.box.width,
      "the Esc key cap is not part of the full closing line");
    const report = judge(badges, ["type/short-last-line"]);
    assert.deepEqual(report.findings.map((finding) => authorIdOf(snapshot, finding.target.nodeKey)), ["runt"]);
  });

  it("reports the empty stub a decorated box leaves, and not a normal split, an image or the remedy", (t) => {
    if (missing.length > 0 && optional) return t.skip(`missing: ${missing.join(", ")}`);
    const snapshot = boxes!.snapshot!;
    const report = judge(boxes, ["layout/empty-box-fragment"]);
    const flagged = report.findings.map((finding) => [authorIdOf(snapshot, finding.target.nodeKey), finding.target.fragmentIndex]);
    assert.deepEqual(flagged, [["stub", 0], ["heading-stub", 0]]);
    for (const finding of report.findings) assert.match(finding.message, /at the bottom of page \d+/u);
    // The premises the silent cases rest on, read from the measured fragments themselves.
    const fragments = (id: string) => snapshot.blocks.filter((block) => block.authorId === id);
    assert.equal(fragments("kept").length, 2, "premise: the kept box breaks after its first lines");
    assert.equal(fragments("figure-box").length, 2, "premise: the figure box breaks after its image");
    assert.equal(fragments("figure-box")[0]!.paint?.inkElements, 1);
    assert.equal(fragments("remedied").length, 1, "break-inside: avoid moves the box whole");
    assert.deepEqual(fragments("stub")[0]!.paint?.decoration, ["background-color", "border-left"]);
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
