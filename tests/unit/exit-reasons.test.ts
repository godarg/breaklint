import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { compareReports, createContextPack, renderReport } from "../../src/index.ts";
import { runDocument } from "../../src/core/engine.ts";
import { computeExitReasons, exitReasonsOf } from "../../src/core/exit-reasons.ts";
import { READABLE_REPORT_SCHEMA_VERSIONS, REPORT_SCHEMA_VERSION } from "../../src/core/enums.ts";
import type { Report } from "../../src/core/types.ts";
import { render } from "../../src/report/index.ts";
import { asStoredReport5 } from "../fixtures/legacy-reports.ts";
import { cli, demoReport, withRaisedFloor } from "../fixtures/exit-reason-reports.ts";

describe("stated exit reasons (Report 6)", () => {
  it("names the errors behind an exit 4 in the JSON, ordered by verdict precedence", () => {
    const run = withRaisedFloor((config) => cli(["--demo", "--config", config, "--format", "json"]));
    assert.equal(run.code, 4);
    const report = JSON.parse(run.stdout) as Report;
    assert.equal(report.schemaVersion, 6);
    assert.equal(report.runVerdict, "insufficient-coverage");
    // Until Report 5 this was null under exit 4, and the two errors were named on no surface.
    assert.equal(report.summary.gateTriggeredBy, "error");
    const reasons = report.summary.exitReasons!;
    assert.deepEqual(reasons.map((reason) => [reason.code, reason.verdict, reason.exitCode, reason.ruleId, reason.count]), [
      ["coverage/below-floor", "insufficient-coverage", 4, "layout/orphaned-continuation-page", 1],
      ["gate/error", "findings", 1, "layout/unbreakable-block-too-tall", 1],
      ["gate/error", "findings", 1, "svg/text-overflows-viewport", 1],
    ]);
    for (const reason of reasons) {
      assert.equal(reason.document, "examples/demo.html");
      assert.ok(reason.detail.length > 0 && reason.hint.length > 0);
    }
    assert.match(reasons[0]!.detail, /^4 of 5 applicable candidates measured \(80%\); floor 100%$/u);
  });

  it("derives the same reasons for a stored Report 5 and states none for a clean run", () => {
    const report = demoReport();
    const five = asStoredReport5(report);
    assert.equal(five.summary.exitReasons, undefined);
    assert.equal(five.summary.gateTriggeredBy, null, "a Report 5 wrote null under exit 4");
    assert.deepEqual(exitReasonsOf(five), report.summary.exitReasons);
    assert.match(render(five, "html"), /class="exit-reason">why exit 4: layout\/orphaned-continuation-page below its coverage floor/u);
    const clean = computeExitReasons({ inputsFound: 1, failOn: "error", documents: [{ ...report.documents[0]!, verdict: "clean", findings: [],
      coverage: { "layout/widow": { ...report.documents[0]!.coverage["layout/widow"]!, ok: true } } }] });
    assert.deepEqual(clean, []);
    assert.deepEqual(computeExitReasons({ inputsFound: 0, failOn: "error", documents: [] }).map((reason) => reason.code), ["coverage/no-input"]);
  });

  it("attributes a document that never measured to its infrastructure failure, not to coverage", () => {
    const outcome = runDocument({ path: "broken.html", snapshot: null, infrastructure: [{ kind: "pagination-aborted", detail: "Paged.js threw", measured: null }] },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} });
    const reasons = computeExitReasons({ inputsFound: 1, failOn: "error", documents: [outcome.report] });
    assert.deepEqual(reasons.map((reason) => [reason.code, reason.exitCode]), [["infrastructure/pagination-aborted", 3]]);
  });

  it("states content that printed nowhere as its own exit-4 cause, before any coverage floor", () => {
    const report = demoReport();
    const document = { ...report.documents[0]!, verdict: "insufficient-coverage" as const, findings: [], exitReason: "env/content-not-printed",
      coverage: Object.fromEntries(Object.entries(report.documents[0]!.coverage).map(([id, c]) => [id, { ...c, ok: true }])),
      notMeasured: [{ scope: "document" as const, ruleId: null, reason: "env/content-not-printed" as const, target: null, count: 8,
        detail: "8 blocks printed on no page: 8 left in the paginator's overflow column (Paged.js could not place them); page 1" }] };
    const reasons = computeExitReasons({ inputsFound: 1, failOn: "error", documents: [document] });
    assert.deepEqual(reasons.map((reason) => [reason.code, reason.exitCode, reason.count]), [["coverage/content-not-printed", 4, 8]]);
    assert.match(reasons[0]!.detail, /^8 blocks printed on no page/u);
    const stated = { ...report, runVerdict: "insufficient-coverage" as const, exitCode: 4 as const, documents: [document], summary: { ...report.summary, exitReasons: reasons } };
    assert.match(render(stated, "console"), /why exit 4: 8 blocks printed on no page in examples\/demo\.html/u);
  });

  it("keeps stating content that printed nowhere beside an infrastructure reason; precedence decides the exit", () => {
    // Red before: a fatal infrastructure event dropped the established content-not-printed reason.
    const report = demoReport();
    const document = { ...report.documents[0]!, verdict: "infrastructure" as const, findings: [], exitReason: "checker-crashed",
      infrastructure: [{ kind: "checker-crashed" as const, detail: "layout/widow: boom", measured: { ruleId: "layout/widow" } }],
      coverage: Object.fromEntries(Object.entries(report.documents[0]!.coverage).map(([id, c]) => [id, { ...c, ok: true }])),
      notMeasured: [{ scope: "document" as const, ruleId: null, reason: "env/content-not-printed" as const, target: null, count: 2,
        detail: "2 blocks printed on no page: 2 left in the paginator's overflow column (Paged.js could not place them); page 1" }] };
    const reasons = computeExitReasons({ inputsFound: 1, failOn: "error", documents: [document] });
    assert.deepEqual(reasons.map((reason) => [reason.code, reason.exitCode]),
      [["infrastructure/checker-crashed", 3], ["coverage/content-not-printed", 4]]);
  });

  it("groups 80 000 gating findings in linear time", () => {
    // Measured before: one array copy per finding made this quadratic, 9.6 s for 80 000 findings,
    // on every buildReport and every why-exit line of a stored report.
    const seed = demoReport().findings.find((finding) => finding.severity === "error")!;
    const findings = Array.from({ length: 80_000 }, (_, index) => ({ ...seed, page: 1 + (index % 500), runFindingId: `f:${index}` }));
    const document = { ...demoReport().documents[0]!, findings };
    const started = performance.now();
    const reasons = computeExitReasons({ inputsFound: 1, failOn: "warn", documents: [document] });
    const elapsed = performance.now() - started;
    assert.equal(reasons.find((reason) => reason.code === "gate/error")?.count, 80_000);
    assert.ok(elapsed < 1_000, `computeExitReasons took ${Math.round(elapsed)} ms for 80 000 gating findings`);
  });
});

describe("Report 6 migration", () => {
  it("drops the root evaluations copy, which the old emitters wrote byte-identical to documents[].evaluations", () => {
    const six = demoReport();
    assert.equal(REPORT_SCHEMA_VERSION, 6);
    assert.deepEqual([...READABLE_REPORT_SCHEMA_VERSIONS], [4, 5, 6]);
    assert.equal("evaluations" in six, false);
    // The oracle is what released versions WROTE: stored emissions of 0.5.0 (Report 4) and 0.10.0
    // (Report 5), not a copy this test builds itself.
    for (const name of ["report4-v0.5.0-demo.json", "report5-v0.10.0-demo.json"]) {
      const stored = JSON.parse(readFileSync(new URL(`../fixtures/reports/${name}`, import.meta.url), "utf8")) as Report;
      assert.ok(Array.isArray(stored.evaluations) && stored.evaluations.length > 0, `${name}: premise, a root copy exists`);
      assert.equal(JSON.stringify(stored.evaluations), JSON.stringify(stored.documents.flatMap((document) => document.evaluations)), name);
    }
    assert.ok(JSON.stringify(six).length < JSON.stringify(asStoredReport5(six)).length);
  });

  it("reads a stored Report 5 exactly like the Report 6 it was written from", async () => {
    const six = demoReport();
    const five = asStoredReport5(six);
    assert.deepEqual((await compareReports(five, six)).results, (await compareReports(six, six)).results);
    const { canonicalReport: a, ...fromFive } = createContextPack(five);
    const { canonicalReport: b, ...fromSix } = createContextPack(six);
    assert.deepEqual([a.schemaVersion, b.schemaVersion], [5, 6]);
    assert.deepEqual(fromFive, fromSix);
    assert.equal(renderReport(five), renderReport(six), "the public HTML view reads both shapes alike");
    assert.match(render(five, "html"), /class="exit-reason">why exit 4: layout\/orphaned-continuation-page below its coverage floor/u);
  });

  it("the CLI subcommands accept Report 5 and Report 6 and refuse a Report 6 with a root copy", () => {
    const dir = mkdtempSync(join(tmpdir(), "breaklint-report6-"));
    try {
      const six = demoReport();
      const files = { five: asStoredReport5(six), six, forged: { ...six, evaluations: asStoredReport5(six).evaluations } };
      for (const [name, report] of Object.entries(files)) writeFileSync(join(dir, `${name}.json`), JSON.stringify(report));
      for (const name of ["five", "six"]) {
        assert.equal(cli(["context", join(dir, `${name}.json`), "--out", join(dir, `${name}-context.json`)]).code, 0, name);
        assert.equal(cli(["compare", join(dir, `${name}.json`), join(dir, "six.json"), "--out", join(dir, `${name}-cmp.json`)]).code, 4, name);
      }
      const forged = cli(["context", join(dir, "forged.json"), "--out", join(dir, "forged-context.json")]);
      assert.equal(forged.code, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
