import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { compareReports, createContextPack, renderReport } from "../../src/index.ts";
import { runDocument } from "../../src/core/engine.ts";
import { computeExitReasons, exitReasonsOf } from "../../src/core/exit-reasons.ts";
import { REPORT_SCHEMA_VERSION, TEXT_UNAVAILABLE_REASONS } from "../../src/core/enums.ts";
import type { EnvId } from "../../src/core/enums.ts";
import { buildReport } from "../../src/core/build-report.ts";
import { resolveConfig } from "../../src/config/resolve.ts";
import type { DocumentTextComparison, InfraEvent, NotMeasured, Report } from "../../src/core/types.ts";
import { render } from "../../src/report/index.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { asStoredReport5 } from "../fixtures/legacy-reports.ts";
import { cli, demoReport, withRaisedFloor } from "../fixtures/exit-reason-reports.ts";

describe("stated exit reasons (since Report 6)", () => {
  it("names the errors behind an exit 4 in the JSON, ordered by verdict precedence", () => {
    const run = withRaisedFloor((config) => cli(["--demo", "--config", config, "--format", "json"]));
    assert.equal(run.code, 4);
    const report = JSON.parse(run.stdout) as Report;
    assert.equal(report.schemaVersion, REPORT_SCHEMA_VERSION);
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
    assert.match(render(five, "html").replace(/<[^>]+>/gu, ""), /^why exit 4: layout\/orphaned-continuation-page below its coverage floor/mu);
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
    assert.match(reasons[0]!.hint, /did not finish/u);
    const stopped = runDocument({ path: "broken.html", snapshot: null, infrastructure: [{ kind: "pagination-aborted", detail: "stopped", measured: { missingBlocks: 2, blocks: 9 } }] },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} });
    assert.match(computeExitReasons({ inputsFound: 1, failOn: "error", documents: [stopped.report] })[0]!.hint, /could not place .* a table inside a table/u);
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

  /*
   * The ids are written out here, not read from `DOCUMENT_DECLINE_ENV_IDS`: an id that leaves the
   * list would otherwise leave this test with it, and its document would pass as clean.
   */
  describe("a document-level decline ends the run with exit 4 on its own and is named", () => {
    const DECLINES: [EnvId, RegExp, RegExp][] = [
      ["env/content-not-printed", /fit the page width/u, /why exit 4: 2 blocks printed on no page in doc\.html/u],
      ["env/image-not-loaded", /correct the path of the image/u, /why exit 4: 2 images did not load in doc\.html/u],
      ["env/canvas-content-lost", /insert the drawing as an image or SVG/u, /why exit 4: 2 canvas drawings not in the PDF in doc\.html/u],
      ["env/local-data-blocked", /write the data into the document/u, /why exit 4: 2 local files not served to the document in doc\.html/u],
      ["env/text-comparison-unavailable", /missing text could go unnoticed/u, /why exit 4: too little text compared with the PDF in doc\.html/u],
    ];
    const row = (reason: EnvId, over: Partial<NotMeasured> = {}): NotMeasured =>
      ({ scope: "document", ruleId: null, reason, target: null, count: 2, detail: `seen: ${reason}`, ...over });
    // Built inside the cases: a throw while a suite is being described does not fail the run.
    const run = (notMeasured: NotMeasured[], infrastructure: InfraEvent[] = []): Report => {
      const snapshot = loadCorpus().find((item) => item.name === "spaced-hyphen-clean-formula")!.snapshot;
      const config = resolveConfig({ file: {}, cli: { only: ["type/spaced-hyphen"] } });
      const outcome = runDocument({ path: "doc.html", snapshot, infrastructure, notMeasured },
        { failOn: "error", activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: config.coverageFloorsByRule });
      const { documents: _, findings: __, summary: ___, ...shell } = demoReport();
      return buildReport({ ...shell, commit: null, toolVersion: "0.0.0-test", outcomes: [outcome], failOn: "error" });
    };

    it("premise: the same document without a decline is clean", () => {
      assert.deepEqual([run([]).exitCode, run([]).summary.exitReasons], [0, []]);
    });

    for (const [id, hint, why] of DECLINES) {
      it(id, () => {
        const report = run([row(id)]);
        assert.equal(report.exitCode, 4);
        assert.equal(report.documents[0]!.exitReason, id);
        const [stated, ...others] = report.summary.exitReasons!;
        assert.deepEqual(others, []);
        assert.deepEqual([stated!.code, stated!.exitCode, stated!.count, stated!.detail], [id.replace("env/", "coverage/"), 4, 2, `seen: ${id}`]);
        assert.match(stated!.hint, hint);
        assert.match(render(report, "console"), why);
        // A broken measurement still decides, and the decline stays named behind it.
        const broken = run([row(id)], [{ kind: "render-unstable", detail: "moved", measured: null }]);
        assert.equal(broken.exitCode, 3);
        assert.deepEqual(broken.summary.exitReasons!.map((reason) => reason.code), ["infrastructure/render-unstable", id.replace("env/", "coverage/")]);
        const { detail: _detail, ...bare } = row(id);
        assert.notEqual(run([bare]).summary.exitReasons![0]!.detail, "", "a row without a detail still says what happened");
      });
    }

    it("several: each is named, and the first of the fixed order is the document's exit reason", () => {
      const report = run([...DECLINES].reverse().map(([id]) => row(id)));
      assert.equal(report.documents[0]!.exitReason, "env/content-not-printed");
      assert.equal(run([row("env/text-comparison-unavailable"), row("env/image-not-loaded")]).documents[0]!.exitReason, "env/image-not-loaded");
      assert.deepEqual(report.summary.exitReasons!.map((reason) => reason.code).sort(), DECLINES.map(([id]) => id.replace("env/", "coverage/")).sort());
      for (let i = 1; i < DECLINES.length; i += 1) {
        const [earlier, later] = [DECLINES[i - 1]![0], DECLINES[i]![0]];
        assert.equal(run([row(later), row(earlier)]).documents[0]!.exitReason, earlier, `${earlier} goes before ${later}`);
      }
    });

    it("a document without a snapshot names its decline too; a fatal event still goes first", () => {
      const outcome = (infrastructure: InfraEvent[], notMeasured: NotMeasured[]) => runDocument({ path: "doc.html", snapshot: null, infrastructure, notMeasured },
        { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} }).report;
      const rows = [row("env/canvas-content-lost"), row("env/image-not-loaded")];
      const empty: InfraEvent = { kind: "empty-input", detail: "no content", measured: null };
      const crashed: InfraEvent = { kind: "checker-crashed", detail: "boom", measured: null };
      for (const events of [[], [empty]]) {
        const report = outcome(events, rows);
        assert.deepEqual([report.verdict, report.exitReason], ["insufficient-coverage", "env/image-not-loaded"], JSON.stringify(events));
      }
      assert.deepEqual([outcome([empty, crashed], rows).verdict, outcome([empty, crashed], rows).exitReason], ["infrastructure", "checker-crashed"]);
      assert.equal(outcome([], []).exitReason, "empty-input");
      assert.equal(outcome([empty], []).exitReason, "empty-input");
    });

    it("several rows of one reason are one cause: their counts add up and every detail is kept", () => {
      const rows = [row("env/image-not-loaded", { count: 2, detail: "/a.png (404)" }), row("env/image-not-loaded", { count: 3, detail: "/b.png (403)" })];
      const report = run(rows);
      // The engine merges such rows; a document that lists them one by one must say the same.
      const unmerged = computeExitReasons({ inputsFound: 1, failOn: "error", documents: [{ ...report.documents[0]!, notMeasured: rows }] });
      for (const reasons of [report.summary.exitReasons!, unmerged]) {
        assert.deepEqual(reasons.map((reason) => [reason.code, reason.count, reason.detail]), [["coverage/image-not-loaded", 5, "/a.png (404); /b.png (403)"]]);
      }
    });

    it("a rule's own row, and a reason outside the list, decide nothing here", () => {
      assert.equal(run([row("env/text-comparison-unavailable", { ruleId: "layout/widow" })]).exitCode, 0);
      assert.equal(run([row("env/evidence-overlay-removed")]).exitCode, 0);
      for (const scope of ["page", "block"] as const) assert.equal(run([row("env/image-not-loaded", { scope })]).exitCode, 0, `scope ${scope}`);
    });

    it("lost text and a missing comparison say what to do about that cause", () => {
      const report = run([row("env/content-not-printed"), row("env/text-comparison-unavailable")]);
      const hints = (comparison: Partial<DocumentTextComparison>) => computeExitReasons({ inputsFound: 1, failOn: "error",
        documents: [{ ...report.documents[0]!, textComparison: comparison as DocumentTextComparison }] }).map((reason) => reason.hint);
      assert.match(hints({ lostTotal: 1 })[0]!, /compare the named passage with the PDF/u);
      assert.match(hints({ lostTotal: 0, reason: "no-pdf-reader" })[1]!, /npm i -D pdfjs-dist@6\.2\.108/u);
      // Written out here, so that a reason added without advice of its own fails.
      const reasons = ["no-pdf-reader", "reference-print-failed", "reference-geometry", "reference-incomplete", "text-changed", "resources-changed", "limit-exceeded", "reader-failed"] as const;
      assert.deepEqual([...TEXT_UNAVAILABLE_REASONS], reasons);
      const general = hints({ lostTotal: 0 })[1]!;
      assert.match(general, /missing text could go unnoticed/u);
      const own = reasons.map((reason) => hints({ lostTotal: 0, reason })[1]!);
      assert.equal(new Set([general, ...own]).size, reasons.length + 1, "each reason has advice of its own");
      assert.match(own[3]!, /CSS filter/u);
      const lost = structuredClone(report);
      lost.documents[0]!.textComparison = { lostTotal: 1 } as DocumentTextComparison;
      assert.match(render(lost, "console"), /why exit 4: 2 passages or blocks printed on no page/u);
    });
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

describe("Report 5 to 6: the root evaluations copy", () => {
  it("drops the root evaluations copy, which the old emitters wrote byte-identical to documents[].evaluations", () => {
    const six = demoReport();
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

  it("reads a stored Report 5 exactly like the current report it was written from", async () => {
    const six = demoReport();
    const five = asStoredReport5(six);
    assert.deepEqual((await compareReports(five, six)).results, (await compareReports(six, six)).results);
    const { canonicalReport: a, ...fromFive } = createContextPack(five);
    const { canonicalReport: b, ...fromSix } = createContextPack(six);
    assert.deepEqual([a.schemaVersion, b.schemaVersion], [5, REPORT_SCHEMA_VERSION]);
    assert.deepEqual(fromFive, fromSix);
    assert.equal(renderReport(five), renderReport(six), "the public HTML view reads both shapes alike");
    assert.match(render(five, "html").replace(/<[^>]+>/gu, ""), /^why exit 4: layout\/orphaned-continuation-page below its coverage floor/mu);
  });

  it("the CLI subcommands accept a Report 5 and a current report and refuse a current one with a root copy", () => {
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
