import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { buildReport } from "../../src/core/build-report.ts";
import { runDocument } from "../../src/core/engine.ts";
import { RESIDUE_HINT } from "../../src/core/exit-reasons.ts";
import { render } from "../../src/report/index.ts";
import { MARKDOWN_MAX_CHARS } from "../../src/report/markdown.ts";
import { pdfReconciliationDetail } from "../../src/acquire/render-run.ts";
import { bookSizedReport, cli, demoReport, withRaisedFloor } from "../fixtures/exit-reason-reports.ts";

describe("console, Markdown and HTML name what decides the exit", () => {
  it("prints why the exit is 4 and the first gating finding on the console", () => {
    const run = withRaisedFloor((config) => cli(["--demo", "--config", config]));
    assert.equal(run.code, 4);
    assert.match(run.stdout, /^why exit 4: layout\/orphaned-continuation-page below its coverage floor in examples\/demo\.html \(1 not measured\); behind it: 2 gating error findings \(exit 1\)$/mu);
    assert.match(run.stdout, /^first issue: error layout\/unbreakable-block-too-tall on page 2 \(examples\/demo\.html\) · reaches fail-on error$/mu);
    assert.match(run.stdout, /^gate: fail-on error · triggered by: error$/mu);
    const checks = /Next checks[^\n]*\n([\s\S]*?)\n\n/u.exec(run.stdout)?.[1] ?? "";
    assert.match(checks, /3\. Inspect findings for layout\/unbreakable-block-too-tall\n {5}1 finding, reaching fail-on error behind this partial run/u);
  });

  it("names the gating error, not a warning earlier in reading order, as the first issue", () => {
    // Measured before: `first issue: warn artifact/local-uri on page 1` while two errors gated.
    const run = cli(["--demo"]);
    assert.equal(run.code, 1);
    assert.match(run.stdout, /^first issue: error layout\/unbreakable-block-too-tall on page 2 \(examples\/demo\.html\) · reaches fail-on error$/mu);
    assert.match(run.stdout, /^why exit 1: 1 error finding of layout\/unbreakable-block-too-tall in examples\/demo\.html; 1 error finding of svg\/text-overflows-viewport in examples\/demo\.html$/mu);
    // fail-on never: nothing gates, so the most severe finding is named and nothing claims the gate.
    const never = cli(["--demo", "--fail-on", "never"]);
    assert.equal(never.code, 0);
    assert.match(never.stdout, /^why exit 0: every requested check ran, coverage met its floors and no finding reached fail-on never$/mu);
  });

  it("keeps one Next checks slot for a gating finding when coverage notes would fill all three", () => {
    const report = demoReport();
    const document = report.documents[0]!;
    // Two more shortfalls: with the partial-run note they would take all three slots.
    for (const ruleId of ["layout/widow", "layout/orphan"]) document.coverage[ruleId] = { ...document.coverage[ruleId]!, ok: false };
    for (const format of ["console", "markdown", "html"] as const) {
      const text = render(report, format);
      assert.equal((text.match(/Restore measurement|Inspect coverage for|Inspect findings for/gu) ?? []).length, 3, format);
      assert.match(text, /Inspect findings for (?:<a [^>]*>)?(?:<code[^>]*>)?[^\n]*unbreakable/u, `${format}: the gating finding lost its slot`);
    }
  });
});

describe("markdown size cap", () => {
  it("cuts finding detail at the cap, keeps counters and coverage, and points at the JSON", () => {
    const report = bookSizedReport();
    for (const finding of report.findings) finding.message = `${finding.message} ${"long measured explanation ".repeat(12)}`;
    const md = render(report, "markdown");
    assert.ok(md.length <= MARKDOWN_MAX_CHARS, `${md.length} characters`);
    assert.match(md, /^> \*\*Truncated:\*\* this Markdown is capped at 60000 characters and shows \d+ of \d+\. The JSON report \(`--format json`\) is the complete record\.$/mu);
    assert.match(md, /^## Coverage$/mu);
    assert.match(md, /^\| verdict \| insufficient-coverage \|$/mu);
    assert.match(md, /^## Fix hints$/mu);
    assert.ok(!render(demoReport(), "markdown").includes("Truncated"));
  });
});

describe("unplaced-content residue on the console", () => {
  it("lists the elements Paged.js could not place instead of a cut sentence", () => {
    const residue = {
      pages: [3, 7], count: 14, atomicCount: 4, pitchPx: 1816,
      sample: Array.from({ length: 8 }, (_, i) => ({ page: i < 4 ? 3 : 7, column: 1, tag: i < 4 ? "TR" : "P", display: i < 4 ? "table-row" : "block",
        sourceId: `s-${12 + i}`, text: `Zeile ${i} der Tabelle mit sehr langem Inhalt` })),
    };
    const detail = pdfReconciliationDetail("final", ["boxes"], residue);
    assert.ok(detail.length > 220, "premise: the producer's sentence exceeds the detail cap");
    const outcome = runDocument({ path: "book.html", snapshot: null, infrastructure: [{ kind: "render-unstable", detail,
      measured: { stage: "final", driftedComponents: ["boxes"], fragmentainerResidue: residue } }] },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} });
    const base = demoReport();
    const report = buildReport({ outcomes: [outcome], mode: "live", source: "rendered", toolVersion: "0.0.0-test", commit: null,
      startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: 0, failOn: "error", environment: base.environment, config: base.config });
    assert.equal(report.exitCode, 3);
    assert.equal(report.summary.exitReasons![0]!.hint, RESIDUE_HINT);
    const text = render(report, "console");
    assert.match(text, /^ {2}detail {5}the PDF does not reproduce the state the rules measured: freeze component\(s\) boxes changed across final PDF production\. Unplaced content is listed below\.$/mu);
    assert.doesNotMatch(text, /detail .*… \(\d+ chars\)/u);
    assert.match(text, /^ {2}unplaced {3}14 element\(s\) left in an overflow column on page\(s\) 3, 7; 4 unsplittable table box\(es\)$/mu);
    assert.match(text, /^ {2}unplaced {3}page 3 <tr> display=table-row sourceId=s-12 "Zeile 0 der Tabelle mit sehr langem Inhalt"$/mu);
    assert.equal((text.match(/^ {2}unplaced {3}page /gmu) ?? []).length, 6);
    assert.match(text, /^ {2}unplaced {3}8 more element\(s\); the JSON report keeps the sample of 8$/mu);
    assert.match(text, /^ {2}hint {7}content could not be placed: allow breaks inside \/ shrink the element$/mu);
    assert.doesNotMatch(text, /fragmentainerResidue=\{/u);
    assert.match(text, /^why exit 3: render-unstable in book\.html$/mu);
  });
});
