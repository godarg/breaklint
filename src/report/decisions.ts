import { mergeDeclineDetail } from "../core/rule.ts";
import type { Finding, NotMeasured, Report, RuleCoverage } from "../core/types.ts";
import { IS } from "../core/enums.ts";
import { isGatingFinding, requestedButUnmeasured } from "../core/engine.ts";

/** Coverage counts are rule evaluations, not a census of unique document objects. */
export function coverageAccounting(rows: readonly RuleCoverage[]) {
  const counts = { candidates: 0, measured: 0, applicableUnmeasured: 0, notApplicable: 0, toolUnavailable: 0 };
  for (const row of rows) {
    counts.candidates += row.candidates;
    counts.measured += row.measured;
    for (const decline of row.notMeasured) {
      if (IS.nonApplicableEnvId.has(decline.reason)) counts.notApplicable += decline.count;
      else if (IS.toolCapabilityEnvId.has(decline.reason)) counts.toolUnavailable += decline.count;
      else counts.applicableUnmeasured += decline.count;
    }
  }
  return counts;
}

export function coverageAccountingText(counts: ReturnType<typeof coverageAccounting>): string {
  const unmeasuredUnit = counts.applicableUnmeasured === 1 ? "evaluation" : "evaluations";
  return `${counts.measured} of ${counts.candidates} applicable rule-candidate evaluations measured; ` +
    `${counts.applicableUnmeasured} applicable ${unmeasuredUnit} not measured; ` +
    `outside coverage base: ${counts.notApplicable} not applicable, ${counts.toolUnavailable} unavailable tool capability`;
}

/** What a rule that fell short was held to. A rule asked for by name can fail with a floor of 0. */
export function coverageRequirement(row: RuleCoverage, floor: string): string {
  return requestedButUnmeasured(row) ? "requested by name, so at least one place must be measured" : `required floor ${floor}`;
}

/** In place of a ratio, for a rule asked for by name whose places all need a measurement this build cannot take. */
export function unmeasurablePlaces(row: RuleCoverage): string {
  return `this build cannot measure these places (${coverageAccounting([row]).toolUnavailable})`;
}

export const COVERAGE_COUNT_NOTICE = "Counts are rule-candidate evaluations, not unique document objects.";

export type DeclineBaseCategory =
  | "in coverage base"
  | "outside base: not applicable"
  | "outside base: tool unavailable"
  | "outside rule base";

export interface DeclineReason {
  document: string;
  ruleId: string | null;
  scope: NotMeasured["scope"];
  reason: NotMeasured["reason"];
  count: number;
  baseCategory: DeclineBaseCategory;
  /** Observed sub-cause(s) from the JSON decline rows, when any were recorded. */
  detail?: string;
}

function classifyDeclineBase(entry: Pick<NotMeasured, "ruleId" | "reason">): DeclineBaseCategory {
  if (entry.ruleId === null) return "outside rule base";
  if (IS.nonApplicableEnvId.has(entry.reason)) return "outside base: not applicable";
  if (IS.toolCapabilityEnvId.has(entry.reason)) return "outside base: tool unavailable";
  return "in coverage base";
}

export interface FindingGroup {
  ruleId: string;
  findingIds: string[];
  /** Index in the canonical report, for links to existing HTML finding articles. */
  firstIndex: number;
  pages: number[];
  priority: number;
  /** At least one finding of this rule reaches the configured gate. */
  gating: boolean;
}

export interface NextCheck {
  kind: "measurement" | "coverage" | "findings";
  title: string;
  detail: string;
  findingIndex: number | null;
  /** A finding group that reaches the configured gate. One slot is always kept for it. */
  gating?: boolean;
}

export interface ReportDecisions {
  declines: DeclineReason[];
  groups: FindingGroup[];
  nextChecks: NextCheck[];
}

// Code-point order avoids depending on the host's collation locale.
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function priority(finding: Finding): number {
  if (finding.experimental) return 3;
  return { error: 0, warn: 1, info: 2 }[finding.severity];
}

/**
 * Presentation only: existing counts and findings select a reading order. A shared rule id
 * is not a shared cause, and a next check is not a diagnosis or a tested repair.
 * Nothing in this projection is added to the canonical JSON report.
 */
export function projectDecisions(report: Report): ReportDecisions {
  const declinesByKey = new Map<string, DeclineReason>();
  for (const document of report.documents) {
    for (const entry of document.notMeasured) {
      const key = JSON.stringify([document.path, entry.ruleId, entry.scope, entry.reason]);
      const existing = declinesByKey.get(key);
      if (existing) {
        existing.count += entry.count;
        const detail = mergeDeclineDetail(existing.detail, entry.detail);
        if (detail) existing.detail = detail;
      } else declinesByKey.set(key, {
        document: document.path, ruleId: entry.ruleId, scope: entry.scope,
        reason: entry.reason, count: entry.count, baseCategory: classifyDeclineBase(entry),
        ...(entry.detail ? { detail: entry.detail } : {}),
      });
    }
  }
  const declines = [...declinesByKey.values()].sort((a, b) =>
    compareText(a.document, b.document) || compareText(a.ruleId ?? "", b.ruleId ?? "") ||
    compareText(a.scope, b.scope) || compareText(a.reason, b.reason));

  const groupsByRule = new Map<string, FindingGroup>();
  for (const [index, finding] of report.findings.entries()) {
    const existing = groupsByRule.get(finding.ruleId);
    const gating = isGatingFinding(finding, report.config.failOn);
    if (existing) {
      existing.findingIds.push(finding.runFindingId);
      existing.pages.push(finding.page);
      existing.priority = Math.min(existing.priority, priority(finding));
      existing.gating ||= gating;
    } else {
      groupsByRule.set(finding.ruleId, {
        ruleId: finding.ruleId, findingIds: [finding.runFindingId], firstIndex: index,
        pages: [finding.page], priority: priority(finding), gating,
      });
    }
  }
  const groups = [...groupsByRule.values()].sort((a, b) => compareText(a.ruleId, b.ruleId));
  for (const group of groups) {
    group.findingIds.sort(compareText);
    group.pages = [...new Set(group.pages)].sort((a, b) => a - b);
  }

  const nextChecks: NextCheck[] = [];
  const partial = report.runVerdict === "infrastructure" || report.runVerdict === "insufficient-coverage";
  if (partial) {
    nextChecks.push({
      kind: "measurement", title: "Restore measurement before interpreting partial findings",
      detail: `Run verdict: ${report.runVerdict}; exit ${report.exitCode}. ` +
        (report.runVerdict === "infrastructure" ? "Read the checker failure first, then the coverage details." : "Read the why-exit line first, then the coverage details."),
      findingIndex: null,
    });
  }
  const shortfalls = report.documents.flatMap((document) => Object.entries(document.coverage)
    .filter(([, coverage]) => !coverage.ok)
    .map(([ruleId, coverage]) => ({ document: document.path, ruleId, coverage })))
    .sort((a, b) => compareText(a.document, b.document) || compareText(a.ruleId, b.ruleId));
  for (const shortfall of shortfalls) {
    nextChecks.push({
      kind: "coverage", title: `Inspect coverage for ${shortfall.ruleId}`,
      detail: `${shortfall.document}: ${coverageAccountingText(coverageAccounting([shortfall.coverage]))}; ` +
        `${coverageRequirement(shortfall.coverage, `${shortfall.coverage.floor * 100}%`)}.`,
      findingIndex: null,
    });
  }
  for (const group of [...groups].sort((a, b) => Number(b.gating) - Number(a.gating) || a.priority - b.priority || compareText(a.ruleId, b.ruleId))) {
    nextChecks.push({
      kind: "findings", title: `Inspect findings for ${group.ruleId}`,
      detail: `${group.findingIds.length} finding${group.findingIds.length === 1 ? "" : "s"}` +
        (group.gating ? `, reaching fail-on ${report.config.failOn}${partial ? " behind this partial run" : ""}` : "") + ". " +
        "Read each message, source and evidence before choosing a repair.",
      findingIndex: group.firstIndex,
      gating: group.gating,
    });
  }
  // Measurement and coverage notes come first, but they may not crowd out the finding that gates:
  // on a 228-page run three coverage notes took every slot and two error findings went unnamed.
  const selected = nextChecks.slice(0, 3);
  const firstGating = nextChecks.find((check) => check.gating);
  if (firstGating && !selected.includes(firstGating)) selected[selected.length - 1] = firstGating;
  return { declines, groups, nextChecks: selected };
}
