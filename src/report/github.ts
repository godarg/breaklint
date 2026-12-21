import type { Finding, Report } from "../core/types.ts";
import { summaryLine } from "./mandatory.ts";
import { emptyStateSentence, infraLines } from "./infra.ts";
import { whyExitLine } from "./exit.ts";

/**
 * `--format github`: GitHub Actions workflow commands, one annotation per non-experimental finding
 * and one per apparatus event, preceded by a `::notice` with the totals.
 *
 * GitHub renders at most 10 error and 10 warning annotations per step and drops the rest from the
 * summary view, so every annotation is still emitted (the log keeps them all) and the totals come
 * first, where the cap cannot hide them. Experimental findings are counted in that notice only.
 */

/** Message escaping of `@actions/core` (`escapeData`). */
export function escapeGithubData(value: string): string {
  return value.replace(/%/gu, "%25").replace(/\r/gu, "%0D").replace(/\n/gu, "%0A");
}

/** Property escaping of `@actions/core` (`escapeProperty`): additionally `:` and `,`. */
export function escapeGithubProperty(value: string): string {
  return escapeGithubData(value).replace(/:/gu, "%3A").replace(/,/gu, "%2C");
}

type Level = "error" | "warning" | "notice";

function command(level: Level, properties: Record<string, string | number | undefined>, message: string): string {
  const props = Object.entries(properties)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => `${key}=${escapeGithubProperty(String(value))}`)
    .join(",");
  return `::${level}${props ? ` ${props}` : ""}::${escapeGithubData(message)}`;
}

function location(finding: Finding) {
  const original = finding.originalSource?.status === "verified" ? finding.originalSource.location : null;
  return original ?? finding.source ?? null;
}

export function renderGithub(report: Report): string {
  const out: string[] = [];
  const visible = report.findings.filter((finding) => !finding.experimental);
  const s = report.summary;
  out.push(command("notice", { title: `breaklint ${report.runVerdict} (exit ${report.exitCode})` },
    `${whyExitLine(report)}\nerror ${s.error} · warn ${s.warn} · info ${s.info} · experimental ${s.experimental} (counted only, never gates). ` +
    `${visible.length} finding annotation(s) follow; GitHub shows at most 10 errors and 10 warnings per step, the JSON report has all.\n` +
    `${summaryLine(report)}${report.findings.length === 0 ? `\n${emptyStateSentence(report)}` : ""}`));
  for (const line of infraLines(report)) {
    out.push(command(line.level === "error" ? "error" : line.level === "warning" ? "warning" : "notice",
      { title: `breaklint apparatus: ${line.kind}` },
      [`${line.document}: ${line.detail}`, ...line.residue.map((entry) => `unplaced ${entry}`), ...(line.hint ? [`hint ${line.hint}`] : []),
        ...line.measured.map((entry) => `measured ${entry}`)].join("\n")));
  }
  for (const finding of visible) {
    const where = location(finding);
    const m = finding.measurement;
    out.push(command(finding.severity === "error" ? "error" : finding.severity === "warn" ? "warning" : "notice", {
      file: where?.file,
      line: where?.line,
      col: where?.column,
      endLine: where?.endLine,
      endColumn: where?.endLine === where?.line ? where?.endColumn : undefined,
      title: `${finding.ruleId} (page ${finding.page})`,
    }, `${finding.message} Measured ${m.value} ${m.unit}; threshold ${m.threshold} ${m.unit}${m.calibrated ? "" : " (uncalibrated)"}.` +
      `${where ? "" : " Source unknown (node produced by the paginator)."} ${finding.document}`));
  }
  return out.join("\n") + "\n";
}
