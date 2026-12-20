import type { Report } from "../core/types.ts";
import { LABELS, mandatoryFacts } from "./mandatory.ts";
import { emptyStateSentence, infraLines } from "./infra.ts";
import { COVERAGE_COUNT_NOTICE, coverageAccounting, coverageAccountingText, projectDecisions } from "./decisions.ts";
import { VALIDATION_RULES_BY_ID } from "../rules/index.ts";
import { experimentalCounts } from "./console.ts";
import { byPriority, firstIssueLine, whyExitLine } from "./exit.ts";

/**
 * Hard ceiling for the Markdown projection. GitHub refuses a job summary above 1 MiB and a comment
 * above 65 536 characters; a 228-page book produced several times that. Beyond the cap the finding
 * detail is cut at a line, the coverage table is kept, and a note points at the JSON report.
 */
export const MARKDOWN_MAX_CHARS = 60_000;

function text(value: string): string {
  return value.replace(/[\u0000-\u0020]+/gu, " ").replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;").replace(/>/gu, "&gt;")
    .replace(/[\\`\[\]*_!]/gu, (character) => `&#${character.charCodeAt(0)};`)
    .replace(/\|/gu, "\\|");
}

export interface MarkdownOptions {
  /**
   * No `MARKDOWN_MAX_CHARS` cap: the complete projection. Public through
   * `formatReport(report, "markdown", { uncapped: true })`; the GitHub Action's `markdown-file`
   * output uses it too, while its step summary and anything posted as a comment stay capped.
   */
  uncapped?: boolean;
}

export function renderMarkdown(report: Report, options: MarkdownOptions = {}): string {
  const f = mandatoryFacts(report);
  const out: string[] = [];
  const middle: string[] = [];
  out.push(`# breaklint — ${f.runVerdict}`, "");
  out.push("| | |", "|---|---|");
  out.push(`| ${LABELS.inputsFound} | ${f.inputsFound} |`);
  out.push(`| ${LABELS.pagesAnalysed} | ${f.pagesAnalysed} |`);
  out.push(`| ${LABELS.rulesRun} | ${f.rulesRun} |`);
  out.push(`| ${LABELS.measuredRules} | ${f.measuredRules} |`);
  out.push(`| ${LABELS.notMeasuredTotal} | ${f.notMeasuredTotal} |`);
  out.push(`| ${LABELS.runVerdict} | ${f.runVerdict} |`);
  out.push(`| ${LABELS.mode} | ${f.mode} |`);
  out.push(`| ${LABELS.failOn} | ${f.failOn} |`);
  out.push(`| ${LABELS.gateTriggeredBy} | ${f.gateTriggeredBy} |`, "");
  out.push(`**${text(whyExitLine(report))}**`, "");
  const firstLine = firstIssueLine(report);
  if (firstLine) out.push(text(firstLine), "");
  out.push(`Coverage counts: ${coverageAccountingText(coverageAccounting(report.documents.flatMap(doc => Object.values(doc.coverage))))}.`,
    "", COVERAGE_COUNT_NOTICE, "");

  const decisions = projectDecisions(report);
  if (decisions.nextChecks.length > 0) {
    out.push("## Next checks", "", "Navigation only; these are not tested fixes.", "");
    for (const [index, check] of decisions.nextChecks.entries()) out.push(`${index + 1}. ${text(check.title)}. ${text(check.detail)}`);
    out.push("");
  }
  if (decisions.groups.length > 1 || decisions.groups.some((group) => group.findingIds.length > 1)) {
    out.push("## Findings by rule", "", "Non-experimental findings are listed below, gating ones first; experimental ones are counted.", "",
      "| rule | findings |", "|---|---:|");
    for (const group of decisions.groups) out.push(`| ${text(group.ruleId)} | ${group.findingIds.length} |`);
    out.push("");
  }
  if (decisions.declines.length > 0) {
    out.push("## Declined candidates", "", "Counted reasons remain visible even when coverage meets its floor.", "",
      "| document | rule | scope | reason | count |", "|---|---|---|---|---:|");
    for (const decline of decisions.declines) out.push(`| ${text(decline.document)} | ${text(decline.ruleId ?? "no rule")} | ${decline.scope} | ${decline.reason} | ${decline.count} |`);
    out.push("");
  }

  // The apparatus before the findings: a run that could not measure has to say so here, not
  // only in the verdict cell above. This reporter printed the clean-run sentence on an exit-3
  // run until an audit measured it.
  const infra = infraLines(report);
  if (infra.length > 0) {
    out.push("## Measurement apparatus", "");
    out.push("| level | kind | document | detail | measured |", "|---|---|---|---|---|");
    for (const line of infra) {
      out.push(
        `| ${line.level} | \`${line.kind}\` | ${text(line.document)} | ${text(line.detail)} | ` +
          `${[...line.residue.map((entry) => `unplaced: ${text(entry)}`), ...(line.hint ? [`hint: ${text(line.hint)}`] : []),
            ...line.measured.map((entry) => text(entry))].join("; ") || "—"} |`,
      );
    }
    out.push("");
  }

  // Gating first, then severity, then reading order: the cap cuts from the end, so the findings
  // that decide the exit are the last ones it may reach. In report order a 1 475-finding book kept
  // 0 of its 2 gating errors.
  const shown = byPriority(report.findings.filter((finding) => !finding.experimental), report.config.failOn);
  const experimental = experimentalCounts(report.findings);
  if (report.findings.length === 0) {
    out.push(emptyStateSentence(report), "");
  } else {
    if (experimental.length > 0) {
      out.push("## Experimental findings", "", "Counted per rule; they never gate. Each one is in the JSON and HTML reports.", "",
        "| rule | findings | pages |", "|---|---:|---:|");
      for (const entry of experimental) out.push(`| ${text(entry.ruleId)} | ${entry.count} | ${entry.pages} |`);
      out.push("");
    }
    if (shown.length > 0) {
      middle.push("| severity | rule | page | measured | threshold | source |", "|---|---|---|---|---|---|");
      for (const finding of shown) {
        const m = finding.measurement;
        middle.push(
          `| ${finding.severity} | \`${finding.ruleId}\` | ` +
            `${finding.page} | ${m.value} ${m.unit} | ${m.threshold} ${m.unit} | ` +
            `${finding.source ? `${text(finding.source.file)}:${finding.source.line}` : "unknown"} |`,
        );
      }
      middle.push("");
      // Remediation belongs to the rule: once per rule, before the per-finding detail, so a cut
      // for size removes finding detail and never the advice.
      const hinted = [...new Set(shown.map((finding) => finding.ruleId))].sort();
      const hints = hinted.flatMap((ruleId) => {
        const remediation = VALIDATION_RULES_BY_ID.get(ruleId)?.remediation;
        return remediation ? [{ ruleId, remediation }] : [];
      });
      if (hints.length > 0) {
        out.push("## Fix hints", "", "One per rule. Advice, not a tested repair.", "");
        for (const { ruleId, remediation } of hints) {
          out.push(`### ${text(ruleId)}`, "", `Remediation: ${text(remediation.advice)}`, "",
            `Remediation tested: ${remediation.tested ? "yes" : "no (untested)"}`, "");
        }
      }
      for (const finding of shown) {
        middle.push(`### ${text(finding.runFindingId)} — ${text(finding.ruleId)}, page ${finding.page}`, "",
          `Message: ${text(finding.message)}`, "");
      }
    }
  }

  // Coverage is printed even when it is complete. A reader who only sees it when it is short
  // cannot tell "complete" from "not reported".
  const tail: string[] = [];
  tail.push("## Coverage", "");
  tail.push("The coverage base contains applicable evaluations. Outside-base declines remain in the counted reasons above.", "");
  tail.push("| rule | applicable base | measured | applicable not measured | floor | ok |", "|---|---|---|---|---|---|");
  for (const doc of report.documents) {
    for (const [ruleId, c] of Object.entries(doc.coverage)) {
      tail.push(
        `| \`${ruleId}\` | ${c.candidates} | ${c.measured} | ${coverageAccounting([c]).applicableUnmeasured} | ` +
          `${c.floor * 100}% | ${c.ok ? "yes" : "**no**"} |`,
      );
    }
  }
  return fitMarkdown(out.join("\n") + "\n", middle, tail.join("\n") + "\n", options.uncapped ? Infinity : MARKDOWN_MAX_CHARS);
}

/**
 * Head, finding detail and coverage, within `MARKDOWN_MAX_CHARS`. The detail is cut at a line
 * boundary first; only a head and coverage table that alone exceed the cap are cut themselves.
 */
function fitMarkdown(head: string, middle: readonly string[], tail: string, cap: number): string {
  const full = head + (middle.length > 0 ? middle.join("\n") + "\n" : "") + tail;
  if (full.length <= cap) return full;
  const note = (shown: number) => `\n> **Truncated:** this Markdown is capped at ${cap} characters and shows ` +
    `${shown} of ${full.length}. The JSON report (\`--format json\`) is the complete record.\n\n`;
  const reserve = note(full.length).length;
  let budget = cap - head.length - tail.length - reserve;
  if (budget >= 0) {
    const kept: string[] = [];
    for (const line of middle) {
      if (line.length + 1 > budget) break;
      kept.push(line);
      budget -= line.length + 1;
    }
    const body = kept.length > 0 ? kept.join("\n") + "\n" : "";
    return head + body + note(head.length + body.length + tail.length) + tail;
  }
  const both = head + tail;
  const cut = both.lastIndexOf("\n", cap - reserve);
  const kept = both.slice(0, Math.max(0, cut + 1));
  return kept + note(kept.length);
}
