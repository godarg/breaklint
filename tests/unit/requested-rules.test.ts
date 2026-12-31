/**
 * A rule the user asks for by name must have measured something wherever it applies. Before 0.13.0 a
 * request for a rule that declined every place ended with exit 0 as soon as another rule measured,
 * and three rules carry a floor of 0, so nothing else stopped the run either.
 */
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import { runDocument } from "../../src/core/engine.ts";
import { computeExitReasons } from "../../src/core/exit-reasons.ts";
import type { DocumentReport, ExitReason, Report, Snapshot } from "../../src/core/types.ts";
import { OUTPUT_FORMATS } from "../../src/core/enums.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { formatReport } from "../../src/index.ts";
import { cli, demoReport } from "../fixtures/exit-reason-reports.ts";

const DRIFT = "layout/table-column-drift";
const OFF = "layout/half-empty-page";
const EMPTY_BOX = "layout/empty-box-fragment";
const OVERFLOW = "svg/text-overflows-viewport";
/** A rule that measures its one text run in the corpus document used below. */
const MEASURES = "type/spaced-hyphen";
const CODE = "coverage/requested-rule-not-measured";

type Input = { file?: unknown; cli?: Parameters<typeof resolveConfig>[0]["cli"] };
const resolve = (input: Input) => resolveConfig({ file: input.file, cli: input.cli ?? {} });

function judge(snapshot: Snapshot, input: Input): { report: DocumentReport; reasons: ExitReason[] } {
  const config = resolve(input);
  const report = runDocument({ path: "doc.html", snapshot: structuredClone(snapshot), infrastructure: [] },
    { failOn: "never", activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config), requestedRuleIds: config.requestedRuleIds }).report;
  return { report, reasons: computeExitReasons({ inputsFound: 1, failOn: "never", documents: [report] }) };
}

const corpus = (name: string): Snapshot => loadCorpus().find((item) => item.name === name)!.snapshot;
/** One table whose rows the collector could not follow: one place that applies and is declined. */
function declinedTable(): Snapshot {
  const snapshot = structuredClone(corpus("spaced-hyphen-clean-formula"));
  delete snapshot.tableIndex;
  return snapshot;
}

describe("which rules count as requested", () => {
  it("--only, true, and an options object that turns a rule on; a disabled rule never is", () => {
    const cases: [label: string, input: Input, requested: string[]][] = [
      ["nothing said", {}, []],
      ["--only", { cli: { only: [DRIFT, MEASURES] } }, [DRIFT, MEASURES]],
      ["true", { file: { rules: { [DRIFT]: true } } }, [DRIFT]],
      ["false", { file: { rules: { [DRIFT]: false } } }, []],
      ["options for a rule that is on", { file: { rules: { [DRIFT]: { maxColumnDriftPx: 2 } } } }, []],
      ["options for a rule that is off", { file: { rules: { [OFF]: {} } } }, [OFF]],
      ["the same under strict, where it is on", { file: { profile: "strict", rules: { [OFF]: {} } } }, []],
      ["true under strict", { file: { profile: "strict", rules: { [OFF]: true } } }, [OFF]],
      ["true, then --disable", { file: { rules: { [DRIFT]: true } }, cli: { disable: [DRIFT] } }, []],
      ["true for one, --only another", { file: { rules: { [DRIFT]: true } }, cli: { only: [MEASURES] } }, [MEASURES]],
      ["--only and --disable the same rule", { cli: { only: [DRIFT, MEASURES], disable: [DRIFT] } }, [MEASURES]],
      ["a floor alone", { file: { coverageFloors: { [DRIFT]: 0.5 } } }, []],
    ];
    for (const [label, input, requested] of cases) {
      const config = resolve(input);
      assert.deepEqual([...config.requestedRuleIds].sort(), [...requested].sort(), label);
      const marked = Object.entries(config.effective.rules).filter(([, rule]) => rule.requested).map(([id]) => id);
      assert.deepEqual(marked.sort(), [...requested].sort(), `${label}: the report shows it`);
    }
  });

  it("is part of the fingerprint: `true` and no entry can end with different verdicts", () => {
    const none = resolve({}).fingerprint;
    assert.notEqual(resolve({ file: { rules: { [DRIFT]: true } } }).fingerprint, none);
    assert.notEqual(resolve({ file: { rules: { [DRIFT]: true } } }).fingerprint, resolve({ file: { rules: { [DRIFT]: {} } } }).fingerprint);
    assert.equal(resolve({ file: { rules: { [DRIFT]: {} } } }).fingerprint, none);
  });
});

describe("a requested rule that applies and measured nothing ends the run with exit 4", () => {
  it("premise: by default the same document is clean, with the decline listed", () => {
    const { report, reasons } = judge(declinedTable(), {});
    assert.deepEqual([report.verdict, reasons], ["clean", []]);
    assert.deepEqual([report.coverage[DRIFT]!.candidates, report.coverage[DRIFT]!.measured, "requested" in report.coverage[DRIFT]!], [1, 0, false]);
  });

  it("beside a rule that measures, and alone; the request is named first", () => {
    for (const only of [[DRIFT, MEASURES], [DRIFT]]) {
      const { report, reasons } = judge(declinedTable(), { cli: { only } });
      assert.equal(report.verdict, "insufficient-coverage", only.join());
      assert.equal(report.coverage[DRIFT]!.requested, true);
      assert.equal(report.coverage[DRIFT]!.ok, false);
      assert.equal(report.exitReason, `${DRIFT} was requested, 1 place applies, none could be measured`);
      assert.deepEqual(reasons.map((reason) => [reason.code, reason.ruleId, reason.count, reason.exitCode]), [[CODE, DRIFT, 1, 4]], only.join());
      assert.equal(reasons[0]!.detail, report.exitReason);
      assert.match(reasons[0]!.hint, /documents\[\]\.notMeasured/u);
    }
    assert.equal(judge(declinedTable(), { cli: { only: [DRIFT, MEASURES] } }).report.coverage[MEASURES]!.ok, true, "a requested rule that measured passes");
  });

  it("no floor cancels the request, an explicit 0 included", () => {
    const { report, reasons } = judge(declinedTable(), { file: { rules: { [DRIFT]: true }, coverageFloors: { [DRIFT]: 0 } } });
    assert.deepEqual([report.verdict, report.coverage[DRIFT]!.floor, reasons.map((reason) => reason.code)], ["insufficient-coverage", 0, [CODE]]);
    // Above 0 the rule is below its floor as well; it is one cause, named once.
    const raised = judge(declinedTable(), { file: { rules: { [DRIFT]: true }, coverageFloors: { [DRIFT]: 0.5 } } });
    assert.deepEqual(raised.reasons.map((reason) => reason.code), [CODE]);
    assert.deepEqual(judge(declinedTable(), { file: { coverageFloors: { [DRIFT]: 0.5 } } }).reasons.map((reason) => reason.code), ["coverage/below-floor"]);
  });

  it("a rule without a place in the document is not touched, nor one that does not apply to its places", () => {
    const plain = judge(corpus("spaced-hyphen-clean-formula"), { cli: { only: [OVERFLOW, MEASURES] } });
    assert.deepEqual([plain.report.verdict, plain.report.coverage[OVERFLOW]!.requested, plain.report.coverage[OVERFLOW]!.ok, plain.reasons], ["clean", true, true, []]);
    // `overflow: visible`: the SVG is there, and the question does not arise for its text.
    const shown = judge(corpus("svg-overflow-clean-visible"), { cli: { only: [OVERFLOW] } });
    assert.equal(shown.report.coverage[OVERFLOW]!.notMeasured[0]!.reason, "env/svg-overflow-visible", "premise");
    assert.equal(shown.report.coverage[OVERFLOW]!.ok, true);
    assert.deepEqual(shown.reasons.map((reason) => reason.code), ["coverage/no-rule-measured"]);
  });

  it("a measurement this build cannot take counts as a place: the rule was asked for and looked at nothing", () => {
    const snapshot = corpus("table-column-drift-trigger"); // split boxes, and no paint facts in the snapshot
    const byDefault = judge(snapshot, {});
    assert.deepEqual([byDefault.report.coverage[EMPTY_BOX]!.candidates, byDefault.report.coverage[EMPTY_BOX]!.notMeasured[0]!.reason], [0, "env/block-paint-unavailable"], "premise");
    assert.equal(byDefault.report.coverage[EMPTY_BOX]!.ok, true);
    const { report, reasons } = judge(snapshot, { file: { rules: { [EMPTY_BOX]: true } } });
    assert.equal(report.verdict, "insufficient-coverage");
    assert.equal(report.coverage[EMPTY_BOX]!.candidates, 0, "the published base keeps its meaning");
    assert.deepEqual([reasons[0]!.code, reasons[0]!.count], [CODE, 2]);
    assert.match(reasons[0]!.detail, /was requested, 2 places apply, none could be measured/u);
  });
});

describe("the same through the command line", () => {
  // The demo is a stored Snapshot 6: it has no table inventory, so the table rule declines it.
  it("--only and a config file with true end with exit 4, and the formats that state causes say why", () => {
    const report = JSON.parse(cli(["--demo", "--only", `${DRIFT},layout/widow`, "--fail-on", "never", "--format", "json"]).stdout) as Report;
    assert.equal(report.exitCode, 4);
    assert.deepEqual(report.summary.exitReasons!.map((reason) => reason.code), [CODE]);
    assert.equal(report.config.effective.rules[DRIFT]!.requested, true);
    assert.equal(cli(["--demo", "--only", "layout/widow", "--fail-on", "never"]).code, 0, "premise: the other rule alone passes");
    assert.equal(cli(["--demo", "--fail-on", "never"]).code, 0, "premise: by default nothing was asked for");

    const dir = mkdtempSync(join(tmpdir(), "breaklint-requested-"));
    try {
      const config = join(dir, "breaklint.config.json");
      writeFileSync(config, JSON.stringify({ failOn: "never", rules: { [DRIFT]: true } }));
      assert.equal(cli(["--demo", "--config", config]).code, 4);
      writeFileSync(config, JSON.stringify({ failOn: "never", rules: { [DRIFT]: { maxColumnDriftPx: 2 } } }));
      assert.equal(cli(["--demo", "--config", config]).code, 0, "options for a rule that runs anyway are no request");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // SARIF names no coverage cause of any kind.
    for (const format of OUTPUT_FORMATS.filter((item) => item !== "json" && item !== "sarif")) {
      const { code, stdout } = cli(["--demo", "--only", `${DRIFT},layout/widow`, "--fail-on", "never", "--format", format]);
      assert.equal(code, 4, format);
      assert.match(stdout, /requested/u, format);
      // The floor of this rule is 0 and 0 is not below it.
      assert.doesNotMatch(stdout, /below floor 0|required floor 0%|below the configured floor|Below (?:required )?floor|required coverage floor/u, format);
    }
  });

  it("places this build cannot measure are not called inapplicable", () => {
    const base = demoReport();
    const { report: document } = judge(corpus("table-column-drift-trigger"), { cli: { only: [EMPTY_BOX] } });
    const report = { ...base, documents: [document], findings: [], runVerdict: "insufficient-coverage", exitCode: 4,
      summary: { ...base.summary, exitReasons: computeExitReasons({ inputsFound: 1, failOn: "never", documents: [document] }) } } as Report;
    const text = formatReport(report, "console");
    assert.match(text, /was requested, 2 places apply/u, "premise");
    assert.match(text, /coverage: this build cannot measure these places \(2\)/u);
    assert.doesNotMatch(text, /coverage not applicable/u);
    const html = formatReport(report, "html");
    assert.match(html, /<abbr title="This build cannot measure these places \(2\)">n\/a<\/abbr>/u);
    assert.match(html, /this build cannot measure these places \(2\)/u);
    assert.doesNotMatch(html, /Not applicable: no candidates/u);
  });

  it("JUnit says of a rule that met its floor without a measurement that it did, not that it fell below it", () => {
    const { stdout } = cli(["--demo", "--format", "junit"]);
    assert.match(stdout, /<skipped message="no candidate measured; floor 0 is met; 1 candidate\(s\) not measured"\/>/u);
    assert.doesNotMatch(stdout, /below floor 0/u);
  });
});
