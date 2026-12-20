/**
 * A screen report as a test assertion.
 *
 * Every Playwright consumer gating on `checkPage()` wrote the same four assertions by hand —
 * no findings, capture not drifted, nothing left unmeasured, verdict `clean` — and a failing one
 * printed `expected 3 to be 0`, which says nothing about which element overflowed or why a target
 * was not measured. These two functions state the same gate once and, when it fails, list what
 * failed in the words of the report: each finding with its rule, element and measurement, each
 * drift with its field, each not-measured target with its reason, each infrastructure event.
 *
 * The gate is deliberately stricter than the verdict: a warning below `failOn` keeps the verdict
 * `clean` but still fails here, because a test that asserts "clean page" means no findings at all.
 * Nothing is re-measured and the report is not changed.
 */
import { assertReadableReport } from "../cli/report-input.ts";
import type { PublicScreenReport, ReadableScreenReport, ScreenCheckResult } from "../web/types.ts";

/** At most this many entries per list; the rest is counted, so a 5000-target page stays readable. */
const MAX_LISTED = 20;

function screenReportOf(input: unknown, caller: string): ReadableScreenReport {
  const candidate = input !== null && typeof input === "object" && !Array.isArray(input) && "report" in input && "ok" in input
    ? (input as { report: unknown }).report
    : input;
  let report;
  try {
    report = assertReadableReport(candidate, "document-or-screen");
  } catch (error) {
    throw new TypeError(`${caller}: expected checkPage()'s result or its screen report: ${error instanceof Error ? error.message : String(error)}.`);
  }
  if (report.profileKind !== "screen") {
    throw new TypeError(`${caller}: expected a screen report (profileKind "screen"), got a document report; this helper is for checkPage().`);
  }
  return report;
}

function value(raw: unknown): string {
  if (raw === null || raw === undefined) return "n/a";
  return typeof raw === "string" ? JSON.stringify(raw) : String(raw);
}

function unit(raw: string | null | undefined): string {
  return raw === "css-px" ? " px" : "";
}

function listed<T>(items: readonly T[], line: (item: T) => string): string[] {
  const lines = items.slice(0, MAX_LISTED).map((item) => `    - ${line(item)}`);
  if (items.length > MAX_LISTED) lines.push(`    … and ${items.length - MAX_LISTED} more (see the report)`);
  return lines;
}

/**
 * Null when the screen check is clean in every sense a test gates on; otherwise a readable,
 * multi-line explanation of each failed condition. Accepts `checkPage()`'s `{ ok, report }` or the
 * report alone (Screen 1 and 2). The conditions are: verdict `clean`, no finding of any severity,
 * capture not drifted, `coverage.notMeasured` 0. An incomplete inventory and infrastructure events
 * are listed as context when a condition failed. Throws a `TypeError` for any other input.
 */
export function formatScreenFailure(result: ScreenCheckResult | ReadableScreenReport): string | null {
  const report = screenReportOf(result, "formatScreenFailure");
  const sections: string[] = [];
  if (report.runVerdict !== "clean") {
    sections.push(`  verdict is "${report.runVerdict}" (exit ${report.exitCode}), not "clean"`);
  }
  if (report.findings.length > 0) {
    sections.push(`  ${report.findings.length} finding${report.findings.length === 1 ? "" : "s"}:`, ...listed(report.findings, (finding) => {
      const m = finding.measurement;
      const comparison = m.threshold === null || m.threshold === undefined ? "" : ` (threshold ${m.operator ?? ""}${m.operator ? " " : ""}${value(m.threshold)}${unit(m.unit)})`;
      const evidence = finding.evidence.screenshot ? `; evidence ${finding.evidence.screenshot}` : "";
      return `${finding.ruleId} [${finding.severity}] at ${finding.target.selector}: ${m.name} = ${value(m.value)}${unit(m.unit)}${comparison}${evidence}`;
    }));
  }
  if (report.capture.drifted) {
    const details = (report as PublicScreenReport).capture.driftDetails ?? [];
    sections.push(`  the page changed while it was captured (capture.drifted)${details.length === 0 ? "" : ":"}`, ...listed(details, (drift) =>
      `${drift.phase} ${drift.field}${drift.selector ? ` of ${drift.selector}` : ""}: ${value(drift.before)} → ${value(drift.after)}`));
  }
  if (report.coverage.notMeasured > 0) {
    const notMeasured = report.evaluations.filter((evaluation) => evaluation.status === "not-measured");
    sections.push(`  ${report.coverage.notMeasured} target${report.coverage.notMeasured === 1 ? " was" : "s were"} not measured:`, ...listed(notMeasured, (evaluation) =>
      `${evaluation.ruleId} at ${evaluation.target?.selector ?? "unknown target"}: ${evaluation.reason ?? "no reason recorded"}`));
  }
  if (sections.length === 0) return null;
  // Context for a failure, never a condition of its own: these explain why a verdict is not clean.
  if (!report.targetInventory.complete) {
    sections.push(`  the target inventory is incomplete: ${report.targetInventory.omittedCount} element(s) omitted${report.targetInventory.reason ? ` (${report.targetInventory.reason})` : ""}`);
  }
  if (report.infrastructure.length > 0) {
    sections.push("  infrastructure:", ...listed(report.infrastructure, (event) => `${event.kind}${event.fatal ? " (fatal)" : ""}: ${event.detail}`));
  }
  const { scenario, url, viewport } = report.scope;
  return `breaklint: screen check "${scenario}" is not clean (${url}, ${viewport.width}×${viewport.height}):\n${sections.join("\n")}\n`;
}

/**
 * Throws an `Error` whose message is `formatScreenFailure()`'s text when the screen check is not
 * clean: a verdict other than `clean`, a finding of any severity, a drifted capture or a target
 * that was not measured. Returns nothing otherwise.
 */
export function assertCleanPage(result: ScreenCheckResult | ReadableScreenReport): void {
  const failure = formatScreenFailure(result);
  if (failure === null) return;
  const error = new Error(failure.trimEnd());
  error.name = "BreaklintScreenAssertionError";
  throw error;
}
