import { requestedButUnmeasured } from "../core/engine.ts";
import { layoutSourceLabel, layoutSourceOf } from "../core/layout-source.ts";
import type { Finding, Report } from "../core/types.ts";
import { summaryLine } from "./mandatory.ts";
import { emptyStateSentence, infraLines } from "./infra.ts";
import { VALIDATION_RULES_BY_ID } from "../rules/index.ts";
import { COVERAGE_COUNT_NOTICE, coverageAccounting, coverageAccountingText, coverageRequirement, projectDecisions, unmeasurablePlaces } from "./decisions.ts";
import { blindRulesText, firstIssueLine, whyExitLine } from "./exit.ts";

const ESC = "\u001b[";
const RESET = `${ESC}0m`;

/**
 * Defensible ordering of findings:
 * 1. Document path (alphabetical)
 * 2. Page number (reading order)
 * 3. Severity (error > warn > info)
 * 4. Rule ID (alphabetical)
 * 5. Screen box Y position (top-to-bottom on page)
 */
function compareFindings(a: Finding, b: Finding): number {
  if (a.document !== b.document) return a.document.localeCompare(b.document);
  if (a.page !== b.page) return a.page - b.page;
  const rank: Record<string, number> = { error: 0, warn: 1, info: 2 };
  const rDiff = (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3);
  if (rDiff !== 0) return rDiff;
  if (a.ruleId !== b.ruleId) return a.ruleId.localeCompare(b.ruleId);
  const ay = a.target.boxScreen?.y ?? 0;
  const by = b.target.boxScreen?.y ?? 0;
  return ay - by;
}

/**
 * The terminal format.
 *
 * A finding reports a measurement about a document. It does not address the author and it does
 * not talk about them. Fixed slot order, and an unknown slot is printed as `unknown` rather
 * than left out — a missing slot looks like an inapplicable one, and the tool has to be able to
 * say what it does not know.
 *
 * The severity is a word, never only a colour. In a pipe without a TTY the escapes are dropped,
 * and someone reading a CI log still has to be able to sort by severity. Only the eight basic
 * colours are used; a 256-colour hex survives no terminal theme.
 */
export function renderConsole(report: Report, opts: { colour?: boolean } = {}): string {
  const colour = opts.colour ?? false;
  const paint = (code: string, text: string) => (colour ? `${ESC}${code}m${text}${RESET}` : text);
  const out: string[] = [];

  // 1. Collect and defensively sort all findings
  const allFindings: Finding[] = [];
  for (const doc of report.documents) {
    for (const finding of doc.findings) allFindings.push(finding);
  }
  allFindings.sort(compareFindings);

  // 2. Top 5-line summary banner
  if (report.runVerdict === "clean") {
    out.push(`${paint("32", "PASS")} clean run · exit ${report.exitCode}`);
  } else if (report.runVerdict === "findings") {
    out.push(`${paint("31", "FAIL")} findings block this run · exit ${report.exitCode}`);
  } else if (report.runVerdict === "insufficient-coverage") {
    out.push(`${paint("33", "INCOMPLETE")} coverage did not meet contract · exit ${report.exitCode}`);
  } else if (report.runVerdict === "infrastructure") {
    out.push(`${paint("31", "ERROR")} checker failed · exit ${report.exitCode}`);
  } else {
    out.push(`${paint("31", "FAIL")} command could not start · exit ${report.exitCode}`);
  }

  const pCount = report.pagesAnalysed;
  const dCount = report.inputsFound;
  out.push(
    `checked ${pCount} page${pCount === 1 ? "" : "s"} in ${dCount} document${dCount === 1 ? "" : "s"} · ` +
      `error ${report.summary.error} · warn ${report.summary.warn} · info ${report.summary.info}`,
  );
  out.push(
    `gate: fail-on ${report.config.effective.failOn} · triggered by: ${report.summary.gateTriggeredBy ?? "none"}`,
  );

  // Names the first finding that GATES, else the most severe one. Reading order
  // alone named a warning on page 1 while an error on page 2 decided the exit.
  const firstLine = firstIssueLine(report);
  if (report.runVerdict === "clean") {
    const blind = blindRulesText(report);
    out.push(report.findings.length > 0 ? "all requested checks ran; no finding reached the gate"
      : blind === null ? "all requested checks ran and passed" : `the checks that could measure passed; ${blind}, see below`);
  } else if (report.runVerdict === "findings") {
    out.push(firstLine ?? "findings triggered the gate (see below)");
  } else if (report.runVerdict === "insufficient-coverage") {
    out.push("coverage failure: inspect coverage shortfalls below before treating results as clean");
    if (firstLine) out.push(firstLine);
  } else if (report.runVerdict === "infrastructure") {
    const firstInfra = infraLines(report).find((line) => line.fatal) ?? infraLines(report)[0];
    out.push(`checker stopped: ${firstInfra?.kind ?? "checker failure"} (see diagnostic below)`);
    if (firstLine) out.push(firstLine);
  } else {
    out.push("action: check command arguments and configuration");
  }
  out.push(whyExitLine(report));
  out.push("");

  const decisions = projectDecisions(report);
  out.push(`Coverage counts: ${coverageAccountingText(coverageAccounting(report.documents.flatMap(doc => Object.values(doc.coverage))))}.`,
    COVERAGE_COUNT_NOTICE, "");
  if (decisions.nextChecks.length > 0) {
    out.push("Next checks (navigation, not tested fixes)");
    for (const [index, check] of decisions.nextChecks.entries()) {
      out.push(`  ${index + 1}. ${check.title}`, `     ${check.detail}`);
    }
    out.push("");
  }
  if (decisions.groups.length > 1 || decisions.groups.some((group) => group.findingIds.length > 1)) {
    out.push("Findings by rule (non-experimental findings are listed below; experimental ones are counted)");
    for (const group of decisions.groups) out.push(`  ${group.ruleId}: ${group.findingIds.length} finding${group.findingIds.length === 1 ? "" : "s"}`);
    out.push("");
  }
  if (decisions.declines.length > 0) {
    out.push("Declined candidates (including when coverage meets its floor)");
    for (const decline of decisions.declines) {
      out.push(`  ${decline.document} · ${decline.ruleId ?? "no rule"} · ${decline.scope} · ${decline.reason}: ${decline.count}` +
        (decline.detail ? ` (observed: ${decline.detail})` : ""));
    }
    out.push("");
  }

  // 3. Render findings. Experimental findings are counted per rule here; their detail stays in
  // the JSON and HTML reports. On ten real products they were 61% of all findings and buried the
  // ones that gate.
  for (const finding of allFindings) {
    if (!finding.experimental) out.push(renderFinding(finding, paint));
  }
  const experimental = experimentalCounts(allFindings);
  if (experimental.length > 0) {
    out.push("", "Experimental findings (never gate; detail in the JSON and HTML reports)");
    for (const entry of experimental) out.push(`  ${entry.ruleId}: ${entry.count} finding${entry.count === 1 ? "" : "s"} on ${entry.pages} page${entry.pages === 1 ? "" : "s"}`);
  }
  // Remediation is a property of the rule, so it is printed once per rule rather than per finding.
  const hinted = [...new Set(allFindings.filter((finding) => !finding.experimental).map((finding) => finding.ruleId))].sort();
  const hints = hinted.flatMap((ruleId) => {
    const remediation = VALIDATION_RULES_BY_ID.get(ruleId)?.remediation;
    return remediation ? [{ ruleId, remediation }] : [];
  });
  if (hints.length > 0) {
    out.push("", "Fix hints (one per rule; rerun after a change)");
    for (const { ruleId, remediation } of hints) {
      out.push(`  ${ruleId}${remediation.tested ? "" : " (untested)"}`, `     ${remediation.advice}`);
    }
    if (hints.some(({ remediation }) => !remediation.tested)) {
      out.push("  untested: no trigger/remedied pair in this package shows this advice removing its finding");
    }
    out.push("");
  }

  /*
   * The apparatus speaking about itself, and it has to come BEFORE the empty state.
   *
   * Measured on this build before these lines existed: a run that exited 3 because the PDF did
   * not reproduce the page the rules measured printed `checked 0 pages in 1 document, no
   * findings` and nothing else. The reason travelled in an infrastructure event that no reporter
   * projected, so the one word explaining the exit — `dom-pdf-divergence` — reached the JSON and
   * never a human. The comment below has warned against exactly this since the file was written:
   * the empty state was guarded and the ERROR state was not.
   *
   * The banner above now names the verdict and the first infrastructure kind, so the reason does
   * reach a human on line 1 and line 4. That does not retire this comment: the banner is a second
   * projection, and the ordering it depends on is the one recorded here.
   */
  for (const line of infraLines(report)) {
    const label = line.level === "error" ? "checker" : line.level === "warning" ? "diagnostic" : "evidence";
    const colourCode = line.level === "error" ? "31" : line.level === "warning" ? "33" : "36";
    out.push(
      `${paint(colourCode, label)} ${line.kind}  ${line.document}\n` +
        `  detail     ${line.detail}` +
        line.residue.map((r) => `\n  unplaced   ${r}`).join("") +
        (line.hint ? `\n  hint       ${line.hint}` : "") +
        // One `key=value` per line. The first version printed `JSON.stringify(measured)` raw and
        // a divergence over fifty pages produced a single 7 488-character line.
        line.measured.map((m) => `\n  measured   ${m}`).join(""),
    );
  }

  // 5. Coverage shortfall block on exit 4
  if (report.runVerdict === "insufficient-coverage") {
    out.push(paint("33", "coverage shortfall (exit 4):"));
    out.push("  A rule without enough measurement cannot establish absence of a defect.");
    let shortfallFound = false;
    for (const doc of report.documents) {
      for (const [ruleId, cov] of Object.entries(doc.coverage)) {
        if (!cov.ok) {
          shortfallFound = true;
          const reasons = [
            ...new Set(
              doc.notMeasured
                .filter((n) => n.ruleId === ruleId)
                .map((n) => n.reason),
            ),
          ];
          const reasonStr = reasons.length > 0 ? reasons.join(", ") : "no reason declared";
          const ratio = cov.coverage !== null ? `coverage ${(cov.coverage * 100).toFixed(0)}%`
            : requestedButUnmeasured(cov) ? `coverage: ${unmeasurablePlaces(cov)}` : "coverage not applicable";
          const floorPct = `${(cov.floor * 100).toFixed(0)}%`;
          out.push(`  rule       ${ruleId} in ${doc.path}`);
          out.push(`  measured   ${coverageAccountingText(coverageAccounting([cov]))}; ${ratio}; ${coverageRequirement(cov, floorPct)}`);
          out.push(`  reason     ${reasonStr}`);
          out.push(`  options    - Inspect the document for unsupported constructs or environment limits`);
          out.push(`             - If this document intentionally uses unsupported elements, disable the check with:`);
          out.push(`               --disable ${ruleId}`);
          out.push("");
        }
      }
    }
    if (!shortfallFound) {
      out.push("  detail     The run declared insufficient coverage without a per-rule shortfall. Inspect the canonical JSON report.");
      out.push("");
    }
  }

  // The empty state has to say what was checked. A tool that prints nothing when it passed
  // and nothing when it did nothing reports its own idleness as success — and that is a
  // silent failure wearing the costume of a clean run. `emptyStateSentence` also refuses the
  // clean-run wording for an infrastructure verdict, identically in all six reporters.
  if (report.findings.length === 0) {
    out.push(emptyStateSentence(report));
  }

  out.push("");
  out.push(summaryLine(report));
  const layout = layoutSourceOf(report.environment);
  out.push(
    `breaklint ${report.tool.version} · ${report.environment.browserVersion || "no browser"} · ` +
      `layout: ${layout ? layoutSourceLabel(layout) : "not resolved"}`,
  );
  const s = report.summary;
  out.push(
    `error ${s.error} · warn ${s.warn} · info ${s.info} · experimental ${s.experimental} (never gates)`,
  );
  return out.join("\n") + "\n";
}

function renderFinding(f: Finding, paint: (code: string, text: string) => string): string {
  const code = f.severity === "error" ? "31" : f.severity === "warn" ? "33" : "36";
  const m = f.measurement;
  const lines = [
    `${paint(code, f.severity.padEnd(5))} ${f.ruleId}  page ${f.page}`,
    `  measured   ${m.value} ${m.unit}; threshold ${m.threshold} ${m.unit}` +
      `${m.calibrated ? "" : " (uncalibrated)"}`,
    `  detail     ${f.message}`,
  ];

  if (f.ruleId === "layout/half-empty-page") {
    lines.push(`  note       heuristic warning: fires on most documents because line leading and block margins are not in net fill`);
  }

  lines.push(`  source     ${f.source ? `${f.source.file}:${f.source.line}` : "unknown (node produced by the paginator)"}`);
  lines.push(
    `  render     ${f.evidence.ref ?? "unknown (no evidence produced)"}` +
      `${f.evidence.ref && !f.evidence.bindsFinding ? " — evidence shows the PDF, not this finding" : ""}`,
  );

  if (f.ambiguity) {
    lines.push(
      `  ambiguity  ${f.ambiguity.groupSize} findings share this fingerprint and cannot be told apart`,
    );
  }
  return lines.join("\n");
}

/** Experimental findings per rule: count and distinct pages, in rule-id order. */
export function experimentalCounts(findings: readonly Finding[]): { ruleId: string; count: number; pages: number }[] {
  const byRule = new Map<string, { count: number; pages: Set<string> }>();
  for (const finding of findings) {
    if (!finding.experimental) continue;
    const entry = byRule.get(finding.ruleId) ?? { count: 0, pages: new Set<string>() };
    entry.count += 1;
    entry.pages.add(`${finding.document}\u0000${finding.page}`);
    byRule.set(finding.ruleId, entry);
  }
  return [...byRule].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([ruleId, entry]) => ({ ruleId, count: entry.count, pages: entry.pages.size }));
}
