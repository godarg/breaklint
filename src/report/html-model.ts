import { requestedButUnmeasured } from "../core/engine.ts";
import type { Finding, Report, RuleCoverage } from "../core/types.ts";
import type { RunVerdict, Severity } from "../core/enums.ts";
import { mandatoryFacts } from "./mandatory.ts";
import { infraLines } from "./infra.ts";
import { VALIDATION_RULES_BY_ID } from "../rules/index.ts";
import { COVERAGE_COUNT_NOTICE, coverageAccounting, coverageAccountingText, coverageRequirement, unmeasurablePlaces } from "./decisions.ts";

/** The two rules whose severity is `error`: disabling one removes the only default gate this tool has. */
const GATING_RULE_IDS = new Set(["svg/text-overflows-viewport", "layout/unbreakable-block-too-tall"]);

export interface HtmlStatus {
  key: RunVerdict;
  marker: string;
  title: string;
  sentence: string;
  gate: string;
  partial: boolean;
}

export interface HtmlFinding {
  id: string;
  severity: Severity;
  severityLabel: string;
  experimental: boolean;
  ruleId: string;
  page: number;
  document: string;
  source: string | null;
  measured: string;
  threshold: string;
  calibration: string;
  proofSource: string | null;
  message: string;
  evidence: {
    state: "bound" | "unbound" | "none";
    label: string;
    ref: string | null;
    href: string | null;
  };
  ambiguity: string | null;
  remediation: string | null;
  /** null when there is no advice at all. false means no proof pair substantiates it. */
  remediationTested: boolean | null;
  frequencyNote: string | null;
}

export interface HtmlCoverageRow {
  id: string;
  ruleId: string;
  candidates: number;
  measured: number;
  notMeasured: number;
  ratio: string;
  floor: string;
  /** What the rule was held to, in words: its floor, or the user's request for it. */
  requirement: string;
  /** Asked for by name, and no place of it could be measured (`requestedButUnmeasured`). */
  requestedOnly: boolean;
  ok: boolean;
  reasons: string[];
  /**
   * What the reader can do, each as prose around at most one command. The command is kept apart so
   * the HTML can render it as one unbreakable `<code>` unit: a flag split across a line
   * ("--" / "disable layout/widow") is a broken command when copied from the page or the PDF.
   */
  options: HtmlOption[];
}

export interface HtmlOption {
  before: string;
  command: string | null;
  after: string;
}

export interface HtmlCoverageDocument {
  id: string;
  path: string;
  verdict: RunVerdict;
  rows: HtmlCoverageRow[];
}

export interface HtmlReportModel {
  status: HtmlStatus;
  facts: ReturnType<typeof mandatoryFacts>;
  severity: Record<Severity, number>;
  coverageTrust: {
    label: string;
    detail: string;
    shortfallCount: number;
    measured: number;
    candidates: number;
  };
  findingsLead: string;
  /**
   * How many findings carry remediation advice, and how many of those no trigger/remedied pair in
   * this package substantiates. The report states the caveat once, from these counts, instead of
   * repeating it inside every finding.
   */
  remediationSummary: { withAdvice: number; untested: number };
  findings: HtmlFinding[];
  infrastructure: ReturnType<typeof infraLines>;
  coverage: HtmlCoverageDocument[];
}

const STATUS: Record<RunVerdict, Omit<HtmlStatus, "key">> = {
  clean: {
    marker: "PASS",
    title: "Clean run",
    sentence: "Coverage met. The requested checks ran and no finding reached the configured gate.",
    gate: "Build passes (exit 0).",
    partial: false,
  },
  findings: {
    marker: "FAIL",
    title: "Findings block this run",
    sentence: "The finding gate was triggered. Review the measured failures below.",
    gate: "Build fails (exit 1).",
    partial: false,
  },
  infrastructure: {
    marker: "ERROR",
    title: "Checker failed",
    sentence: "This is not a clean run. The checker stopped before it could establish a trustworthy result.",
    gate: "Build fails (exit 3).",
    partial: true,
  },
  "insufficient-coverage": {
    marker: "INCOMPLETE",
    title: "Not enough was measured",
    sentence: "This is not a clean run. Too little was measured to say that nothing is wrong. The cause is named below.",
    gate: "Build fails (exit 4).",
    partial: true,
  },
  usage: {
    marker: "USAGE",
    title: "Command could not start",
    sentence: "This is not a clean run. Correct the command or configuration, then run breaklint again.",
    gate: "Build fails (exit 2).",
    partial: true,
  },
};

const SEVERITY_LABELS: Record<Severity, string> = {
  error: "Error",
  warn: "Warning",
  info: "Information",
};

function findingCount(count: number): string {
  return `${count} finding${count === 1 ? "" : "s"}`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

/** Count units read in the singular for exactly one: "1 line", "1 occurrence", not "1 lines". */
const SINGULAR_UNITS: Readonly<Record<string, string>> = Object.freeze({ lines: "line", occurrences: "occurrence", pages: "page" });

function formatMeasurement(value: number, unit: string): string {
  return `${formatNumber(value)} ${value === 1 ? SINGULAR_UNITS[unit] ?? unit : unit}`;
}

/**
 * Only evidence artifacts minted by breaklint are navigable. Report data is otherwise treated as
 * text: a hostile `https:`, `file:`, absolute path or traversal can never become an active link.
 */
export function safeEvidenceHref(ref: string | null): string | null {
  if (!ref || /[\u0000-\u001f\u007f\\]/u.test(ref)) return null;
  if (!/^(?:\.\/)?(?:evidence\/)?[A-Za-z0-9._-]+-page-[0-9]{3}\.png$/u.test(ref)) return null;
  return ref
    .split("/")
    .map((part) => (part === "." ? part : encodeURIComponent(part)))
    .join("/");
}

function findingModel(finding: Finding, index: number, allFindings: readonly Finding[]): HtmlFinding {
  const href = safeEvidenceHref(finding.evidence.ref);
  const state = finding.evidence.ref === null ? "none" : finding.evidence.bindsFinding ? "bound" : "unbound";
  const labels = {
    bound: "Bound evidence",
    unbound: "Evidence exists but does not bind this finding",
    none: "No evidence artifact",
  } as const;
  const ruleMeta = VALIDATION_RULES_BY_ID.get(finding.ruleId);
  const remediation = ruleMeta?.remediation?.advice ?? null;
  const remediationTested = ruleMeta?.remediation ? ruleMeta.remediation.tested : null;
  const frequencyNote = finding.ruleId === "layout/half-empty-page"
    ? "High-frequency heuristic: this rule fires on most documents because line leading and block margins are not included in net fill."
    : null;
  let ambiguity: string | null = null;
  if (finding.ambiguity) {
    // A partner is a finding of the SAME document with the same fingerprint: the fingerprint has no
    // document path, so a match in another document is a different target. Every finding of the
    // report is rendered, so a partner that exists is always one of these cards. Without one, no
    // group size is stated: the page rules set `groupSize: 2` for every position-only key, and
    // "2 findings share …" then pointed readers at a partner that was in neither the HTML nor the JSON.
    const partners = allFindings
      .map((other, otherIndex) => (otherIndex !== index && other.document === finding.document && other.fingerprint === finding.fingerprint ? otherIndex : -1))
      .filter((otherIndex) => otherIndex >= 0);
    ambiguity = partners.length > 0
      ? `${partners.length + 1} findings in this document share this unresolved fingerprint (with ${partners.map((p) => `Finding ${String(p + 1).padStart(2, "0")}`).join(", ")}).`
      : "Unresolved fingerprint: the target identity is ambiguous, and no other finding in this document carries this fingerprint.";
  }
  return {
    id: `finding-${index + 1}`,
    severity: finding.severity,
    severityLabel: SEVERITY_LABELS[finding.severity],
    experimental: finding.experimental,
    ruleId: finding.ruleId,
    page: finding.page,
    document: finding.document,
    source: finding.source ? `${finding.source.file}:${finding.source.line}:${finding.source.column}` : null,
    measured: formatMeasurement(finding.measurement.value, finding.measurement.unit),
    threshold: formatMeasurement(finding.measurement.threshold, finding.measurement.unit),
    calibration: finding.measurement.calibrated ? "Calibrated threshold" : "Uncalibrated threshold",
    proofSource: finding.measurement.proofSource,
    message: finding.message,
    evidence: { state, label: labels[state], ref: finding.evidence.ref, href },
    ambiguity,
    remediation,
    remediationTested,
    frequencyNote,
  };
}

function coverageRow(
  ruleId: string,
  coverage: RuleCoverage,
  documentIndex: number,
  rowIndex: number,
  document: Report["documents"][number],
): HtmlCoverageRow {
  const reasons = [
    ...new Set(
      document.notMeasured
        .filter((n) => n.ruleId === ruleId)
        .map((n) => n.reason),
    ),
  ];
  return {
    id: `coverage-${documentIndex + 1}-${rowIndex + 1}`,
    ruleId,
    candidates: coverage.candidates,
    measured: coverage.measured,
    notMeasured: coverageAccounting([coverage]).applicableUnmeasured,
    ratio: requestedButUnmeasured(coverage) && coverage.coverage === null ? unmeasurablePlaces(coverage) : coverage.coverage === null ? "Not applicable" : `${formatNumber(coverage.coverage * 100)}%`,
    floor: `${formatNumber(coverage.floor * 100)}%`,
    requirement: coverageRequirement(coverage, `${formatNumber(coverage.floor * 100)}%`),
    requestedOnly: requestedButUnmeasured(coverage),
    ok: coverage.ok,
    reasons,
    options: [
      { before: "Inspect the document for unsupported constructs or environment limits.", command: null, after: "" },
      GATING_RULE_IDS.has(ruleId)
        ? { before: "This rule gates by default. ", command: `--disable ${ruleId}`, after: " removes the gate, not the defect — use it only if this document intentionally uses constructs this version cannot measure." }
        : { before: "If this document intentionally uses constructs this version cannot measure, ", command: `--disable ${ruleId}`, after: " stops the check." },
    ],
  };
}

export function buildHtmlReportModel(report: Report): HtmlReportModel {
  const coverage = report.documents.map((document, documentIndex) => ({
    id: `coverage-document-${documentIndex + 1}`,
    path: document.path,
    verdict: document.verdict,
    rows: Object.entries(document.coverage).map(([ruleId, row], rowIndex) =>
      coverageRow(ruleId, row, documentIndex, rowIndex, document),
    ),
  }));
  const flatCoverage = coverage.flatMap((document) => document.rows);
  const shortfalls = flatCoverage.filter((row) => !row.ok);
  const shortfallCount = shortfalls.length;
  const shortfallLabel = shortfallCount > 0 && shortfalls.every((row) => row.requestedOnly) ? "Requested rule not measured" : "Below required floor";
  const shortfallSentence = `${shortfallCount} rule check${shortfallCount === 1 ? "" : "s"} ` +
    (shortfalls.some((row) => row.requestedOnly) ? "that did not measure what was required." : "below the configured floor.");
  const candidates = flatCoverage.reduce((sum, row) => sum + row.candidates, 0);
  const measured = flatCoverage.reduce((sum, row) => sum + row.measured, 0);
  const accounting = coverageAccounting(report.documents.flatMap(document => Object.values(document.coverage)));
  const accountingDetail = `${coverageAccountingText(accounting)}. ${COVERAGE_COUNT_NOTICE}`;
  const coverageTrust = report.runVerdict === "infrastructure"
    ? {
        label: "Not trustworthy",
        detail: candidates === 0
          ? `No trusted candidate coverage; the checker failed before trust could be established. ${accountingDetail}`
          : `Partial measurement only, before the checker failed: ${accountingDetail}`,
        shortfallCount,
        candidates,
        measured,
      }
    : report.runVerdict === "insufficient-coverage"
    ? {
        label: shortfallCount > 0 ? shortfallLabel : "Not established",
        detail: shortfallCount > 0
          ? `${shortfallSentence} ${accountingDetail}`
          : candidates === 0
            ? `No candidate coverage was established; no rule measured a candidate. ${accountingDetail}`
            : `Coverage was not established. ${accountingDetail}`,
        shortfallCount,
        candidates,
        measured,
      }
    : shortfallCount > 0
    ? {
        label: shortfallLabel,
        detail: `${shortfallSentence} ${accountingDetail}`,
        shortfallCount,
        candidates,
        measured,
      }
    : candidates === 0
      ? {
          label: "Coverage met",
          detail: `No applicable candidates. ${accountingDetail}`,
          shortfallCount,
          candidates,
          measured,
        }
      : {
          label: "Coverage met",
          detail: accountingDetail,
          shortfallCount,
          candidates,
          measured,
        };

  const findings = report.findings.map(findingModel);
  return {
    status: { key: report.runVerdict, ...STATUS[report.runVerdict] },
    facts: mandatoryFacts(report),
    severity: {
      error: report.summary.error,
      warn: report.summary.warn,
      info: report.summary.info,
    },
    coverageTrust,
    // Every lead states the count, so a printed report — clean ones included — says "0 findings"
    // in words rather than leaving the reader to infer it from an absent list.
    findingsLead: STATUS[report.runVerdict].partial
      ? `Partial findings only: ${findingCount(report.findings.length)}. The run did not establish enough trust for these findings to describe the whole document.`
      : report.findings.length === 0
        ? "0 findings. The requested checks completed without a gate-triggering finding."
        : `${report.findings.length} measured finding${report.findings.length === 1 ? "" : "s"}, ordered as produced by the checker.`,
    findings,
    remediationSummary: {
      withAdvice: findings.filter((finding) => finding.remediation !== null).length,
      untested: findings.filter((finding) => finding.remediation !== null && finding.remediationTested === false).length,
    },
    // Non-fatal apparatus diagnostics and positive second-opinion evidence remain visible too.
    // Presence is not equivalent to failure; `InfraLine.fatal` carries that engine decision.
    infrastructure: infraLines(report),
    coverage,
  };
}
