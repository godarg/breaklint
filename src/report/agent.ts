import type { Finding, Report } from "../core/types.ts";
import { isGatingFinding } from "../core/engine.ts";
import { VALIDATION_RULES_BY_ID } from "../rules/index.ts";
import { summaryLine } from "./mandatory.ts";
import { emptyStateSentence, infraLines } from "./infra.ts";
import { projectDecisions } from "./decisions.ts";
import { experimentalCounts } from "./console.ts";
import { compareFindingPosition, firstIssueLine, whyExitLine } from "./exit.ts";

/**
 * `--format agent`: a compact plain-text projection for a coding agent's context window.
 *
 * The JSON report of a 228-page book is 6–37 MB and its context pack 171 KB, 30 of 40 cards
 * experimental. An agent needs the verdict, why the exit code is what it is, the findings that
 * gate, where to edit, and one hint per rule. This prints exactly that, gating findings first, one
 * line per finding (or per group sharing rule and source location), experimental findings as
 * counts only, and stops at `AGENT_MAX_BYTES` with an explicit omission count. Like every
 * projection it is lossy; the JSON report stays the record.
 */
export const AGENT_MAX_BYTES = 9_500;
const MAX_HINT_CHARS = 220;
const MAX_APPARATUS_LINES = 12;
const SEVERITY_RANK: Record<string, number> = { error: 0, warn: 1, info: 2 };

const bytes = (text: string): number => Buffer.byteLength(text, "utf8");
const flat = (text: string): string => text.replace(/[\u0000-\u001F\u007F]+/gu, " ").trim();

function cut(text: string, limit: number): string {
  const one = flat(text);
  if (one.length <= limit) return one;
  const space = one.lastIndexOf(" ", limit - 1);
  return `${one.slice(0, space > limit / 2 ? space : limit - 1)}…`;
}

const IMPERATIVE = /^(?:For [^,]{1,40}, |If [^,]{1,80}, |Where [^,]{1,80}, )?(?:Make|Replace|Enlarge|Keep|Shorten|Split|Reduce|Adjust|Move|Allow|Set|Add|Embed|Force|Constrain|Use|Give|Avoid|Insert|Change|Declare|Reword|Rewrite|Put|Place|Wrap|Increase|Decrease|Lower|Raise|Load|Install|Remove|Disable|Check|Provide|Ensure|Let|Mark|Apply)\b/iu;

/**
 * The repair sentences of a rule's advice. The advice opens by describing the problem, so a plain
 * cut kept the description and dropped the lever; the imperative sentences are the lever. One that
 * says "Use that only …" is a reservation about the sentence before it, which is not here.
 */
export function fixHint(advice: string, limit = MAX_HINT_CHARS): string {
  const sentences = flat(advice).split(/(?<=[.!?])\s+(?=[A-Z'"(])/u).map((sentence) => sentence.trim()).filter(Boolean);
  const levers = sentences.filter((sentence) => IMPERATIVE.test(sentence) && !/^Use that\b/u.test(sentence));
  return cut(levers.length > 0 ? levers.join(" ") : advice, limit);
}

function number(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

function measurement(finding: Finding): string {
  const { value, threshold, unit } = finding.measurement;
  if (typeof value !== "number" || typeof threshold !== "number") return `${String(value)} vs ${String(threshold)} ${unit}`;
  const op = value > threshold ? ">" : value < threshold ? "<" : "=";
  return `${number(value)}${op}${number(threshold)}${unit === "px" || unit === "%" ? unit : ` ${unit}`}`;
}

/** The location an author edits: a verified original range first, else the input artifact's. */
function location(finding: Finding): string {
  const original = finding.originalSource?.status === "verified" ? finding.originalSource.location : null;
  const ref = original ?? finding.source;
  return ref ? `${ref.file}:${ref.line}` : "unknown";
}

interface Group { key: string; findings: Finding[]; gating: boolean }

function groupLine(group: Group): string {
  const first = group.findings[0]!;
  const severity = first.severity === "error" ? "E" : first.severity === "warn" ? "W" : "I";
  const pages = [...new Set(group.findings.map((finding) => finding.page))].sort((a, b) => a - b);
  const pageText = pages.length > 6 ? `p${pages.slice(0, 6).join(",")}+${pages.length - 6}` : `p${pages.join(",")}`;
  const evidence = first.evidence?.ref ? ` evidence=${first.evidence.ref}${first.evidence.bindsFinding ? "" : "(unbound)"}` : "";
  const count = group.findings.length > 1 ? ` x${group.findings.length}` : "";
  return `${severity} ${pageText} ${first.ruleId}${count} ${measurement(first)} src=${location(first)}${evidence}`;
}

function groups(findings: readonly Finding[], failOn: Report["config"]["failOn"]): Group[] {
  const byKey = new Map<string, Group>();
  for (const finding of [...findings].sort(compareFindingPosition)) {
    const loc = location(finding);
    // Findings without a location are never merged: "unknown" is not a shared place.
    const key = loc === "unknown" ? `${finding.runFindingId}` : `${finding.document}\u0000${finding.ruleId}\u0000${finding.severity}\u0000${loc}`;
    const group = byKey.get(key) ?? { key, findings: [], gating: isGatingFinding(finding, failOn) };
    group.findings.push(finding);
    byKey.set(key, group);
  }
  return [...byKey.values()];
}

export function renderAgent(report: Report): string {
  const failOn = report.config.failOn;
  const head: string[] = [
    `breaklint ${report.tool.version} verdict=${report.runVerdict} exit=${report.exitCode} pages=${report.pagesAnalysed} documents=${report.inputsFound} fail-on=${failOn}`,
    whyExitLine(report),
    ...(firstIssueLine(report) ? [firstIssueLine(report)!] : []),
    summaryLine(report),
  ];
  const apparatus = infraLines(report);
  if (apparatus.length > 0) {
    head.push("apparatus:");
    const lines: string[] = [];
    for (const line of apparatus) {
      lines.push(`${line.level === "error" ? "!" : line.level === "warning" ? "?" : "+"} ${line.kind} ${line.document}: ${line.detail}`);
      for (const residue of line.residue) lines.push(`  unplaced ${residue}`);
      if (line.hint) lines.push(`  hint ${line.hint}`);
      if (line.measured.length > 0) lines.push(`  measured ${line.measured.join(" ")}`);
    }
    head.push(...lines.slice(0, MAX_APPARATUS_LINES));
    if (lines.length > MAX_APPARATUS_LINES) head.push(`  … ${lines.length - MAX_APPARATUS_LINES} more apparatus lines in the JSON report`);
  }

  const visible = report.findings.filter((finding) => !finding.experimental);
  const grouped = groups(visible, failOn);
  // Errors before warnings in BOTH lists, then reading order. Under fail-on warn the gating list in
  // page order spent the budget on page-1 warnings and dropped the errors on pages 201 and 214.
  const bySeverity = (a: Group, b: Group) => (SEVERITY_RANK[a.findings[0]!.severity] ?? 3) - (SEVERITY_RANK[b.findings[0]!.severity] ?? 3) ||
    compareFindingPosition(a.findings[0]!, b.findings[0]!);
  const gating = grouped.filter((group) => group.gating).sort(bySeverity);
  const other = grouped.filter((group) => !group.gating).sort(bySeverity);

  const tail: string[] = [];
  const experimental = experimentalCounts(report.findings);
  if (experimental.length > 0) {
    tail.push(`experimental (never gate, counts only): ${experimental.map((entry) => `${entry.ruleId} ${entry.count} on ${entry.pages}p`).join("; ")}`);
  }
  const hinted = [...new Set(visible.map((finding) => finding.ruleId))].sort();
  const hints = hinted.flatMap((ruleId) => {
    const remediation = VALIDATION_RULES_BY_ID.get(ruleId)?.remediation;
    return remediation ? [`${ruleId}${remediation.tested ? "" : " (untested)"}: ${fixHint(remediation.advice)}`] : [];
  });
  if (hints.length > 0) tail.push("fix hints:", ...hints);
  const checks = projectDecisions(report).nextChecks;
  tail.push(checks.length > 0
    ? `next: ${checks.map((check, index) => `${index + 1}) ${check.title}`).join(" ")}; rerun breaklint after any change`
    : report.runVerdict === "clean" ? "next: nothing to do; exit 0 is the only success" : `next: read the JSON report; ${emptyStateSentence(report)}`);

  // Findings fill what the fixed parts leave, gating first; whatever does not fit is counted.
  let budget = AGENT_MAX_BYTES - bytes(head.join("\n")) - bytes(tail.join("\n")) - 200;
  const body: string[] = [];
  let omittedGroups = 0, omittedFindings = 0;
  let full = false;
  const section = (title: string, list: Group[], minimum: number) => {
    if (list.length === 0) return;
    const heading = `${title} (${list.reduce((sum, group) => sum + group.findings.length, 0)}):`;
    budget -= bytes(heading) + 1;
    body.push(heading);
    for (const [index, group] of list.entries()) {
      const line = groupLine(group);
      // Order is the point of this format, so the first line that does not fit ends the listing;
      // the first few gating lines are printed whatever the budget says.
      if (full || (index >= minimum && budget - bytes(line) - 1 < 0)) { full = true; omittedGroups += 1; omittedFindings += group.findings.length; continue; }
      budget -= bytes(line) + 1;
      body.push(line);
    }
  };
  section("gating", gating, 5);
  section("other findings", other, 0);
  if (omittedGroups > 0) body.push(`omitted: ${omittedFindings} findings in ${omittedGroups} lines over the ${AGENT_MAX_BYTES}-byte budget; the JSON report has every finding`);
  if (report.findings.length === 0) body.push(emptyStateSentence(report));
  // One entry is one line: a file name may hold a line break, and a line starting with `::` is a
  // workflow command on a GitHub runner.
  return [...head, ...body, ...tail].map((line) => line.replace(/[\u0000-\u001F\u007F]+/gu, " ")).join("\n") + "\n";
}
