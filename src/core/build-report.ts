/**
 * Assembles the report from document outcomes.
 *
 * `summary.gateTriggeredBy` names the severity of the findings that reach the configured gate.
 * Until Report 5 it was `null` whenever coverage or infrastructure decided the verdict, so that a
 * reader would not see `"error"` next to exit 4 and conclude the error caused it. That precision
 * hid the errors themselves: on a 228-page book two error findings stood behind an exit 4 and no
 * human surface named them. Since Report 6 the gate severity is always stated, and
 * `summary.exitReasons` says which cause decided and which stand behind it — so the reader is told
 * both facts instead of one of them.
 *
 * Report 6 also stops writing the root `evaluations`: it was `documents.flatMap(d => d.evaluations)`
 * — the same objects in the same order — and on large documents it doubled the file.
 */

import { aggregateVerdict, exitCodeFor, gateCandidate, gateTriggeredBy } from "./engine.ts";
import { computeExitReasons } from "./exit-reasons.ts";
import type { DocumentOutcome } from "./engine.ts";
import type { FailOn, ReportMode, ReportSource } from "./enums.ts";
import { REPORT_SCHEMA_VERSION } from "./enums.ts";
import type { Report, ReportConfig, ReportEnvironment } from "./types.ts";

export function buildReport(input: {
  outcomes: DocumentOutcome[];
  mode: ReportMode;
  source: ReportSource;
  toolVersion: string;
  commit: string | null;
  startedAt: string;
  durationMs: number;
  rulesRun: number;
  environment: ReportEnvironment;
  config: ReportConfig;
  failOn: FailOn;
  runId?: string;
}): Report {
  const documents = input.outcomes.map((o) => o.report);
  const findings = documents.flatMap((d) => d.findings);
  const runId = input.runId ?? "unbound-legacy-run";
  for (const [index, finding] of findings.entries()) {
    finding.runFindingId = `${runId}:${index}:${finding.fingerprint}`;
  }
  const verdict = aggregateVerdict(
    documents.map((d) => d.verdict),
    documents.length,
  );

  const measuredRules = new Set(input.outcomes.flatMap((o) => o.measuredRuleIds)).size;
  const ambiguousGroups = new Set(findings.filter((f) => f.ambiguity).map((f) => f.fingerprint)).size;

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    profileKind: "document",
    runId,
    mode: input.mode,
    source: input.source,
    chain: "v1-rule-and-reporter-chain",
    tool: { name: "breaklint", version: input.toolVersion, commit: input.commit },
    runVerdict: verdict,
    exitCode: exitCodeFor(verdict),
    startedAt: input.startedAt,
    durationMs: input.durationMs,
    inputsFound: documents.length,
    pagesAnalysed: documents.reduce((sum, d) => sum + d.pages, 0),
    rulesRun: input.rulesRun,
    measuredRules,
    environment: input.environment,
    config: input.config,
    documents,
    findings,
    summary: {
      error: findings.filter((f) => f.severity === "error").length,
      warn: findings.filter((f) => f.severity === "warn").length,
      info: findings.filter((f) => f.severity === "info").length,
      experimental: findings.filter((f) => f.experimental).length,
      suppressed: 0,
      ambiguousGroups,
      gateTriggeredBy: gateTriggeredBy(findings, input.failOn),
      gateCandidate: gateCandidate(findings),
      exitReasons: computeExitReasons({ inputsFound: documents.length, documents, failOn: input.failOn }),
    },
  };
}
