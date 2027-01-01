import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { buildReport } from "../../src/core/build-report.ts";
import { runDocument } from "../../src/core/engine.ts";
import { CROSS_CHECK_RESIDUE_HINT, RESIDUE_HINT } from "../../src/core/exit-reasons.ts";
import { crossCheckEvent } from "../../src/measure/cross-check.ts";
import { render } from "../../src/report/index.ts";
import { MARKDOWN_MAX_CHARS } from "../../src/report/markdown.ts";
import { pdfReconciliationDetail } from "../../src/acquire/render-run.ts";
import { bookSizedReport, cli, demoReport, withRaisedFloor } from "../fixtures/exit-reason-reports.ts";

describe("console, Markdown and HTML name what decides the exit", () => {
  it("prints why the exit is 4 and the first gating finding on the console", () => {
    const run = withRaisedFloor((config) => cli(["--demo", "--config", config]));
    assert.equal(run.code, 4);
    assert.match(run.stdout, /^why exit 4: layout\/orphaned-continuation-page below its coverage floor in examples\/demo\.html \(1 not measured\); behind it: 2 gating error findings \(exit 1\)$/mu);
    assert.match(run.stdout, /^first gating finding: error layout\/unbreakable-block-too-tall on page 2 of examples\/demo\.html · reaches fail-on error$/mu);
    assert.match(run.stdout, /^gate: fail-on error · triggered by: error$/mu);
    const checks = /Next checks[^\n]*\n([\s\S]*?)\n\n/u.exec(run.stdout)?.[1] ?? "";
    assert.match(checks, /3\. Inspect findings for layout\/unbreakable-block-too-tall\n {5}1 finding, reaching fail-on error behind this partial run/u);
  });

  it("names the gating error, not a warning earlier in reading order, as the first gating finding", () => {
    // Measured before: `first issue: warn artifact/local-uri on page 1` while two errors gated.
    const run = cli(["--demo"]);
    assert.equal(run.code, 1);
    assert.match(run.stdout, /^first gating finding: error layout\/unbreakable-block-too-tall on page 2 of examples\/demo\.html · reaches fail-on error$/mu);
    assert.match(run.stdout, /^why exit 1: 1 error finding of layout\/unbreakable-block-too-tall in examples\/demo\.html; 1 error finding of svg\/text-overflows-viewport in examples\/demo\.html$/mu);
    // fail-on never: nothing gates, so the most severe finding is named and nothing claims the gate.
    const never = cli(["--demo", "--fail-on", "never"]);
    assert.equal(never.code, 0);
    assert.match(never.stdout, /^why exit 0: every requested check ran, coverage met its floors and no finding reached fail-on never; 2 rules could judge none of their places$/mu);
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

describe("the first gating finding on every human surface", () => {
  it("names the first gating finding in Markdown, HTML and agent, as on the console", () => {
    const expected = "first gating finding: error layout/unbreakable-block-too-tall on page 2 of examples/demo.html · reaches fail-on error";
    const report = demoReport();
    assert.ok(render(report, "markdown").split("\n").includes(expected), "markdown");
    const html = render(report, "html");
    const line = /<p class="first-issue">(.*)<\/p>/u.exec(html)?.[1] ?? "";
    assert.equal(line.replace(/<[^>]+>/gu, ""), `${expected} · Finding 02`, "html");
    assert.ok(line.includes('<a href="#finding-2-title">Finding 02</a>'), "html: the line leads to the finding it names, which is not number 01");
    // On a phone the rule id broke after an inner hyphen; as a rule id it may break after its slash only.
    assert.ok(line.includes('<code class="rule-id"><span>layout/</span><wbr><span>unbreakable-block-too-tall</span></code>'), "html: rule id");
    assert.ok(line.includes(' of <span class="path-id"><span>examples/</span><wbr><span>demo.html</span></span>'), "html: path");
    assert.ok(render(report, "agent").split("\n").includes(expected), "agent");
    assert.ok(render(report, "console").split("\n").includes(expected), "console");
  });

  it("keeps the why-exit line out of the HTML header, which may not break in print", () => {
    const html = render(demoReport(), "html");
    const header = /<header class="report-header[\s\S]*?<\/header>/u.exec(html)?.[0] ?? "";
    assert.ok(header.length > 0);
    assert.doesNotMatch(header, /why exit|first gating finding/u);
    assert.match(html, /<main id="report">\n<div class="exit-explanation">\n<p class="exit-reason">why exit 4: /u);
  });
});

describe("Markdown never drops the findings that gate", () => {
  const errorRows = (md: string) => md.split("\n").filter((line) => line.startsWith("| error |"));

  it("keeps both errors of a 1 475-finding book whose errors sit on the last pages", () => {
    const report = bookSizedReport({ warnings: 1120 });
    assert.equal(report.findings.filter((finding) => !finding.experimental).length, 1122, "premise: more than 1 000 non-experimental findings");
    const md = render(report, "markdown");
    assert.ok(md.length <= MARKDOWN_MAX_CHARS, `${md.length} characters`);
    assert.match(md, /^> \*\*Truncated:\*\*/mu, "premise: the cap cut this Markdown");
    // Measured before the fix: 0 error rows, the two errors cut from the end of the table.
    assert.equal(errorRows(md).length, 2);
    const table = md.split("\n").filter((line) => /^\| (?:error|warn|info) \|/u.test(line));
    assert.match(table[0]!, /^\| error \| `layout\/unbreakable-block-too-tall` \| 201 \|/u);
    assert.match(table[1]!, /^\| error \| `svg\/text-overflows-viewport` \| 214 \|/u);
  });

  it("orders table and detail gating first, then severity, then reading order", () => {
    // The demo's report order opens with a page-1 warning; its two errors gate.
    const md = render(demoReport(), "markdown");
    const rows = md.split("\n").filter((line) => /^\| (?:error|warn|info) \|/u.test(line)).map((line) => line.split(" | ").slice(0, 3).join(" | "));
    assert.deepEqual(rows.slice(0, 2), ["| error | `layout/unbreakable-block-too-tall` | 2", "| error | `svg/text-overflows-viewport` | 5"]);
    const details = [...md.matchAll(/^### \S+ — (\S+), page (\d+)$/gmu)].map((match) => `${match[1]} p${match[2]}`);
    assert.deepEqual(details.slice(0, 2), ["layout/unbreakable-block-too-tall p2", "svg/text-overflows-viewport p5"]);
  });

  it("keeps the errors first under fail-on warn, where every warning gates too", () => {
    const report = bookSizedReport({ warnings: 1120, failOn: "warn" });
    const md = render(report, "markdown");
    assert.ok(md.length <= MARKDOWN_MAX_CHARS);
    assert.equal(errorRows(md).length, 2);
    const table = md.split("\n").filter((line) => /^\| (?:error|warn|info) \|/u.test(line));
    assert.deepEqual(table.slice(0, 2).map((line) => line.split(" | ")[2]), ["201", "214"]);
    assert.match(table[2]!, /^\| warn \| /u);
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
    // The residue sentence is replaced; the producer's closing sentence after it stays, uncut.
    assert.match(text, /^ {2}detail {5}the PDF does not reproduce the state the rules measured: freeze component\(s\) boxes changed across final PDF production\. Unplaced content is listed below\. The PDF is rendered in print media, where Paged\.js re-sizes the fragmentainer, so that content is laid out somewhere else than where it was measured\.$/mu);
    assert.doesNotMatch(text, /detail .*… \(\d+ chars\)/u);
    assert.match(text, /^ {2}unplaced {3}14 elements left in an overflow column on pages 3, 7; 4 unsplittable table boxes$/mu);
    assert.match(text, /^ {2}unplaced {3}page 3 <tr> display=table-row sourceId=s-12 "Zeile 0 der Tabelle mit sehr langem Inhalt"$/mu);
    assert.equal((text.match(/^ {2}unplaced {3}page /gmu) ?? []).length, 6);
    assert.match(text, /^ {2}unplaced {3}8 more elements; the JSON report keeps the sample of 8$/mu);
    assert.match(text, /^ {2}hint {7}content could not be placed: allow breaks inside \/ shrink the element$/mu);
    assert.doesNotMatch(text, /fragmentainerResidue=\{/u);
    assert.match(text, /^why exit 3: render-unstable in book\.html$/mu);
  });

  it("keeps a failed cross-check's closing sentence and words its hint for a probe disagreement", () => {
    const residue = { pages: [4], count: 2, atomicCount: 0, pitchPx: 1816,
      sample: [{ page: 4, column: 1, tag: "P", display: "block", sourceId: "s-4", text: "Absatz" }] };
    const event = crossCheckEvent({ checked: 8, required: 8, candidates: 8, eligible: 8, excludedSvgDescendants: 0,
      excludedInlineBlockContainers: 0, maxDelta: 1816, ok: false,
      disagreements: [{ key: "s-4", field: "x", inPage: 0, outOfProcess: 1816, delta: 1816 }] }, residue);
    assert.match(event.detail, /so the report is not written\.$/u, "premise: the producer closes with what the event did");
    const outcome = runDocument({ path: "book.html", snapshot: null, infrastructure: [event] },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} });
    const base = demoReport();
    const report = buildReport({ outcomes: [outcome], mode: "live", source: "rendered", toolVersion: "0.0.0-test", commit: null,
      startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: 0, failOn: "error", environment: base.environment, config: base.config });
    const text = render(report, "console");
    assert.match(text, /^ {2}detail {5}the in-page probe and the browser's layout tree disagree about 1 measurement of 8 elements sampled, by up to 1816\.0000 px against a tolerance of [\d.]+ px\. Unplaced content is listed below\. Every number in the report comes from the probe, so the report is not written\.$/mu);
    assert.match(text, new RegExp(`^ {2}hint {7}${CROSS_CHECK_RESIDUE_HINT.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`, "mu"));
    assert.ok(!text.includes(RESIDUE_HINT), "the placement hint belongs to render-unstable");
    assert.equal(report.summary.exitReasons![0]!.hint, CROSS_CHECK_RESIDUE_HINT);
  });
});

describe("console wording", () => {
  it("does not promise that experimental findings are listed below", () => {
    const report = bookSizedReport();
    const text = render(report, "console");
    assert.match(text, /^Findings by rule \(non-experimental findings are listed below; experimental ones are counted\)$/mu);
    assert.doesNotMatch(text, /every finding remains below/u);
    assert.doesNotMatch(render(report, "markdown"), /Every individual finding remains below/u);
  });
});
