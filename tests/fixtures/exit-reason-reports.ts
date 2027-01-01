import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildReport } from "../../src/core/build-report.ts";
import { gateTriggeredBy, runDocument } from "../../src/core/engine.ts";
import { computeExitReasons } from "../../src/core/exit-reasons.ts";
import type { Finding, Report, Snapshot } from "../../src/core/types.ts";
import { resolveConfig, toReportConfig } from "../../src/config/resolve.ts";

const CLI = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));

/** The real CLI in a child process: exit code and stdout, as a consumer sees them. */
export function cli(args: readonly string[]): { code: number; stdout: string } {
  try {
    return { code: 0, stdout: execFileSync(process.execPath, ["--experimental-strip-types", CLI, ...args], { encoding: "utf8", timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }) };
  } catch (error) {
    const e = error as { status: number | null; stdout?: string };
    return { code: e.status ?? -1, stdout: e.stdout ?? "" };
  }
}

/**
 * The demo with one coverage floor raised: `layout/orphaned-continuation-page` declines one of its
 * five candidates, so a floor of 1 makes the run exit 4 — while the demo's two error findings stand
 * behind it. That is the shape of the 228-page book this change was measured on.
 */
export function withRaisedFloor<T>(body: (config: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "breaklint-exit-reasons-"));
  try {
    const config = join(dir, "floor.json");
    writeFileSync(config, JSON.stringify({ coverageFloors: { "layout/orphaned-continuation-page": 1 } }));
    return body(config);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function demoReport(): Report {
  const parsed = JSON.parse(readFileSync(new URL("../../examples/demo-snapshot.json", import.meta.url), "utf8")) as { snapshot: Snapshot };
  const resolved = resolveConfig({ file: { coverageFloors: { "layout/orphaned-continuation-page": 1 } }, cli: {} });
  const outcome = runDocument({ path: "examples/demo.html", snapshot: parsed.snapshot, infrastructure: [] },
    { failOn: "error", activeRules: resolved.activeRules, optionsByRule: resolved.optionsByRule, coverageFloors: resolved.coverageFloorsByRule });
  return buildReport({
    outcomes: [outcome], mode: "demo", source: "handwritten snapshot fixture", toolVersion: "0.0.0-test", commit: null,
    startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: resolved.activeRules.length, failOn: "error", runId: "exit-reasons",
    environment: { browserVersion: "", platform: "test", rendererPath: null, rendererPresent: false, layoutSource: { engine: "pagedjs", version: "0.4.3" }, rasterizer: null,
      rasterizerVersion: null, textPositionExtractor: null, fontFamiliesResolved: [], locale: "de-DE" },
    config: toReportConfig(resolved, { interventions: [], networkBlocked: 0 }),
  });
}

/**
 * A book-sized report: 228 pages, 579 findings, 61% experimental, two errors on late pages.
 * `warnings` raises the non-experimental warning count (the reviewer's probe used 1 120 for 1 475
 * findings); `failOn: "warn"` makes every one of them gate, so the two errors compete with them.
 */
export function bookSizedReport(options: { warnings?: number; failOn?: Report["config"]["failOn"] } = {}): Report {
  const warnings = options.warnings ?? 224;
  const failOn = options.failOn ?? "error";
  const report = demoReport();
  report.config = { ...report.config, failOn, effective: { ...report.config.effective, failOn } };
  const document = report.documents[0]!;
  const seed = report.findings.find((finding) => finding.ruleId === "layout/unbreakable-block-too-tall")!;
  const make = (index: number, ruleId: string, severity: Finding["severity"], experimental: boolean, page: number, file: string, line: number): Finding => {
    const finding = structuredClone(seed);
    Object.assign(finding, { ruleId, severity, experimental, page, runFindingId: `book:${index}`, fingerprint: `f${index}`.padEnd(64, "0"),
      message: `Measured finding ${index} of ${ruleId}.` });
    finding.measurement = { ...finding.measurement, value: 848 + index, threshold: 606, unit: "px" };
    finding.source = { file: `build/${file}.html`, line, column: 1, endLine: line, endColumn: 9, offset: line * 10, endOffset: line * 10 + 8, coordinateSystem: "utf8-bytes-unicode-codepoints-v1" };
    finding.evidence = { ref: `breaklint-report/0d3f9a1c2b7e-0001-08-de-pflichten-kompakt-472f73b732bb5453-page-${String(page).padStart(3, "0")}.png`, bindsFinding: true };
    return finding;
  };
  const findings: Finding[] = [];
  let index = 0;
  for (let i = 0; i < 353; i += 1) findings.push(make(index++, "layout/half-empty-page", "warn", true, 1 + (i % 228), "07-anhang", 10));
  for (let i = 0; i < warnings; i += 1) {
    const rule = ["layout/widow", "layout/orphan", "type/spaced-hyphen", "type/straight-quotes"][i % 4]!;
    // Many findings share a rule and a source line (a repeated template), so they group.
    findings.push(make(index++, rule, "warn", false, 1 + ((i * 7) % 228), `${String(1 + (i % 12)).padStart(2, "0")}-kapitel-verfahrensdokumentation`, 40 + (i % 9)));
  }
  findings.push(make(index++, "layout/unbreakable-block-too-tall", "error", false, 201, "06-tabellen", 90));
  findings.push(make(index++, "svg/text-overflows-viewport", "error", false, 214, "09-diagramme", 12));
  document.findings = findings;
  report.findings = findings;
  report.pagesAnalysed = 228;
  document.pages = 228;
  report.summary = { ...report.summary, error: 2, warn: 353 + warnings, experimental: 353, gateTriggeredBy: gateTriggeredBy(findings, failOn),
    exitReasons: computeExitReasons({ inputsFound: 1, failOn, documents: report.documents }) };
  return report;
}
