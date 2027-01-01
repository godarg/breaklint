/**
 * The exit code, explained in one line, and the finding a reader should open first.
 *
 * Shared by every human and agent projection so the answers cannot drift between formats. The
 * measured defect these exist for: a 228-page run ended exit 4, the console's `first issue` named a
 * warning while two error findings gated, and `Next checks` filled its three slots with coverage
 * notes, so the errors appeared on no surface a person reads first.
 */

import { applicablePlaces, isGatingFinding } from "../core/engine.ts";
import { exitReasonsOf } from "../core/exit-reasons.ts";
import type { ExitReason, Finding, Report } from "../core/types.ts";

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Reading order inside one priority: document, page, severity, rule, then vertical position. */
export function compareFindingPosition(a: Finding, b: Finding): number {
  if (a.document !== b.document) return compareText(a.document, b.document);
  if (a.page !== b.page) return a.page - b.page;
  const rank: Record<string, number> = { error: 0, warn: 1, info: 2 };
  const severity = (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3);
  if (severity !== 0) return severity;
  if (a.ruleId !== b.ruleId) return compareText(a.ruleId, b.ruleId);
  return (a.target?.boxScreen?.y ?? 0) - (b.target?.boxScreen?.y ?? 0);
}

/** 0 gating, then 1 error, 2 warn, 3 info, 4 experimental. */
export function findingRank(finding: Finding, failOn: Report["config"]["failOn"]): number {
  if (isGatingFinding(finding, failOn)) return 0;
  if (finding.experimental) return 4;
  return ({ error: 1, warn: 2, info: 3 } as Record<string, number>)[finding.severity] ?? 3;
}

export function gatingFindings(report: Report): Finding[] {
  return report.findings.filter((finding) => isGatingFinding(finding, report.config.failOn));
}

const SEVERITY_RANK: Record<string, number> = { error: 0, warn: 1, info: 2 };

/**
 * Gating first, then severity, experimental last, then reading order. A new array. Severity counts
 * INSIDE the gating group too: under fail-on warn every warning gates, and page order alone put a
 * thousand warnings before the two errors.
 */
export function byPriority(findings: readonly Finding[], failOn: Report["config"]["failOn"]): Finding[] {
  const gate = (finding: Finding) => (isGatingFinding(finding, failOn) ? 0 : 1);
  return [...findings].sort((a, b) => gate(a) - gate(b) || (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3) ||
    findingRank(a, failOn) - findingRank(b, failOn) || compareFindingPosition(a, b));
}

/** The most severe gating finding in reading order, else the most severe one, else null. */
export function firstIssue(report: Report): Finding | null {
  return byPriority(report.findings, report.config.failOn)[0] ?? null;
}

/**
 * `first gating finding: <severity> <rule> on page N of <document> · reaches fail-on X`, or
 * `most severe finding: …` when nothing gates, or null without findings. "First issue" read as
 * finding 01, which is the first in checker order. One wording for console, Markdown, HTML and
 * agent, so the line cannot drift between them.
 */
export function firstIssueLine(report: Report): string | null {
  const first = firstIssue(report);
  if (!first) return null;
  const gating = isGatingFinding(first, report.config.failOn);
  return (`${gating ? "first gating" : "most severe"} finding: ${first.severity}${first.experimental ? " (experimental)" : ""} ${first.ruleId} on page ${first.page} of ${first.document}` +
    (gating ? ` · reaches fail-on ${report.config.failOn}` : ""))
    .replace(/[\u0000-\u001F\u007F]+/gu, " ");
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function phrase(reason: ExitReason): string {
  const where = reason.document ? ` in ${reason.document}` : "";
  switch (reason.code) {
    case "coverage/below-floor": return `${reason.ruleId} below its coverage floor${where} (${reason.count} not measured)`;
    case "coverage/no-rule-measured": return `no rule measured a candidate${where}`;
    case "coverage/evidence-incomplete": return `evidence unbound on ${plural(reason.count, "page")}${where}`;
    case "coverage/empty-input": return `empty document${where}`;
    case "coverage/content-not-printed": return `${plural(reason.count, "block")} printed on no page${where}`;
    case "coverage/image-not-loaded": return `${plural(reason.count, "image")} did not load${where}`;
    case "coverage/canvas-content-lost": return `${plural(reason.count, "canvas drawing")} not in the PDF${where}`;
    case "coverage/local-data-blocked": return `${plural(reason.count, "local file")} not served to the document${where}`;
    case "coverage/no-input": return "no input document";
    default:
      if (reason.code.startsWith("gate/")) return `${plural(reason.count, `${reason.code.slice(5)} finding`)} of ${reason.ruleId}${where}`;
      if (reason.code.startsWith("infrastructure/") && reason.code !== "infrastructure/unexplained") {
        return `${reason.code.slice("infrastructure/".length)}${reason.count > 1 ? ` x${reason.count}` : ""}${where}`;
      }
      return `${reason.detail}${where}`;
  }
}

/**
 * "2 rules could judge none of their places", or null: a floor of 0 lets such a rule end clean, and a
 * line that says every check ran and passed would hide it.
 */
export function blindRulesText(report: Report): string | null {
  const blind = new Set(report.documents.flatMap((document) => Object.entries(document.coverage)
    .filter(([, row]) => row.measured === 0 && applicablePlaces(row) > 0).map(([ruleId]) => ruleId)));
  return blind.size === 0 ? null : `${plural(blind.size, "rule")} could judge none of ${blind.size === 1 ? "its" : "their"} places${report.documents.length > 1 ? " in a document" : ""}`;
}

/** `why exit N: ...`, derived from `summary.exitReasons` (or, for Reports 4 and 5, from the documents). */
export function whyExitLine(report: Report): string {
  const reasons = exitReasonsOf(report);
  if (reasons.length === 0) {
    const blind = blindRulesText(report);
    return report.runVerdict === "clean"
      ? `why exit ${report.exitCode}: every requested check ran, coverage met its floors and no finding reached fail-on ${report.config.failOn}${blind === null ? "" : `; ${blind}`}`
      : `why exit ${report.exitCode}: verdict ${report.runVerdict}; the report states no cause`;
  }
  const deciding = reasons.filter((reason) => reason.verdict === report.runVerdict);
  const decidingText = deciding.length === 0
    ? `verdict ${report.runVerdict}`
    : deciding.slice(0, 2).map((reason) => phrase(reason)).join("; ") + (deciding.length > 2 ? `; +${deciding.length - 2} more` : "");
  const behind = reasons.filter((reason) => reason.verdict !== report.runVerdict);
  const parts: string[] = [];
  for (const verdict of ["infrastructure", "insufficient-coverage", "findings"] as const) {
    const group = behind.filter((reason) => reason.verdict === verdict);
    if (group.length === 0) continue;
    const exit = group[0]!.exitCode;
    if (verdict === "findings") {
      const bySeverity = new Map<string, number>();
      for (const reason of group) bySeverity.set(reason.code.slice(5), (bySeverity.get(reason.code.slice(5)) ?? 0) + reason.count);
      parts.push(`${[...bySeverity].map(([severity, count]) => plural(count, `gating ${severity} finding`)).join(" and ")} (exit ${exit})`);
    } else {
      parts.push(`${plural(group.length, verdict === "infrastructure" ? "infrastructure cause" : "coverage cause")} (exit ${exit})`);
    }
  }
  return `why exit ${report.exitCode}: ${decidingText}${parts.length > 0 ? `; behind it: ${parts.join(", ")}` : ""}`
    .replace(/[\u0000-\u001F\u007F]+/gu, " ");
}
