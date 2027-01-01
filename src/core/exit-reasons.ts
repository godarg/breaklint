/**
 * Why the run has its exit code, as data (Report 6 `summary.exitReasons`).
 *
 * The verdict precedence picks ONE exit code from several causes, and before Report 6 only the
 * winning one was named, as a free-text `documents[].exitReason`. Measured on a 228-page book: the
 * run ended exit 4 on coverage, `gateTriggeredBy` was null, and two error findings — the only two
 * findings with a proof source — were invisible on every human surface. A reader fixed the coverage
 * shortfall, expected 0, and got 1. Every contributing cause is listed here instead, strongest
 * verdict first, so the cause behind the decision is visible before it decides.
 *
 * Derived only from fields Reports 4 and 5 already carry, so a reader can compute the same list
 * for a legacy report (`exitReasonsOf`) and no projection needs a second rule for old input.
 */

import { EXIT_CODE_BY_VERDICT, IS, SUPPORTED_PDFJS_VERSION, VERDICT_PRECEDENCE } from "./enums.ts";
import type { DocumentDeclineEnvId, FailOn, RunVerdict, TextUnavailableReason } from "./enums.ts";
import { aggregateVerdict, documentDeclines, isGatingFinding, requestedButUnmeasured, requestedRuleGap } from "./engine.ts";
import type { DocumentReport, ExitReason, Finding, InfraEvent, Report, TargetEvaluation } from "./types.ts";

/** The subset of a report this derivation reads. */
export interface ExitReasonInput {
  inputsFound: number;
  documents: readonly (Pick<DocumentReport, "path" | "verdict" | "exitReason" | "pages" | "coverage" | "infrastructure" | "evidenceCoverage" | "findings"> &
    Partial<Pick<DocumentReport, "notMeasured" | "textComparison">>)[];
  failOn: FailOn;
}


function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Residue Paged.js left in an overflow column, when the event carries a non-empty probe result. */
export function eventResidueCount(event: Pick<InfraEvent, "measured">): number {
  const residue = event.measured?.fragmentainerResidue as { count?: unknown } | undefined;
  return typeof residue?.count === "number" && residue.count > 0 ? residue.count : 0;
}

/** The hint printed beside a render-unstable event's unplaceable-content residue, in every projection. */
export const RESIDUE_HINT = "content could not be placed: allow breaks inside / shrink the element";

/**
 * The same residue behind a failed geometry cross-check. The event is a disagreement between the
 * probe and the layout tree first; the residue explains it, so the hint says both.
 */
export const CROSS_CHECK_RESIDUE_HINT =
  "the probe and the layout tree disagree because Paged.js left content unplaced; make the listed elements fit a page, then rerun";

/** The residue hint for an event of this kind, or null when the kind has none. */
export function residueHint(event: Pick<InfraEvent, "kind" | "measured">): string | null {
  if (eventResidueCount(event) === 0) return null;
  if (event.kind === "render-unstable") return RESIDUE_HINT;
  if (event.kind === "geometry-cross-check-failed") return CROSS_CHECK_RESIDUE_HINT;
  return null;
}

function infraHint(event: InfraEvent): string {
  const residue = residueHint(event);
  if (residue) return residue;
  switch (event.kind) {
    case "render-unstable":
      if (event.measured?.stage === "pdf-page-count") return "the PDF and the measured pages differ; a fixed height or overflow on html or body is a common cause";
      return "the PDF did not reproduce the measured layout; read the event's drift sample before changing the document";
    case "font-load-failed":
      return "a font did not load; check its @font-face URL and the network policy";
    case "pagination-aborted":
      if (event.measured?.missingBlocks) return "Paged.js could not place what stands there; a table inside a table that runs over a page end is a common cause";
      return "Paged.js did not finish; check the document's scripts and CSS for errors";
    case "after-rendered-missing":
      return "Paged.js did not finish; check the document's scripts and CSS for errors";
    case "checker-crashed":
      return "a check crashed, which is a breaklint defect; keep the JSON report for the issue";
    case "limit-exceeded":
      return "the document exceeds a measurement limit; split it or check fewer pages per run";
    case "source-layout-unsupported":
      if (event.measured?.stage !== "footnotes") break;
      if (event.measured["number-clipped"] !== undefined) return "give the notes room for their number (.note { margin-left: 2em }) or leave out list-style-position: outside, then rerun";
      if (event.measured["number-unmeasured"] !== undefined) return "set list-style-position: inside on the notes, then rerun";
      if (event.measured["text-twice"] !== undefined) return "a footnote is printed twice; move its call away from the end of the page, or shorten the note, then rerun";
      if (event.measured.clipped !== undefined) return "let long words and addresses in footnotes wrap (overflow-wrap: anywhere) and make images and tables fit, then rerun";
      if (event.measured["not-visible"] !== undefined) return "a style rule changes when Paged.js moves the note out of its paragraph; write it without the paragraph (.note a, not p a), then rerun";
      return "look for a footnote inside a footnote, a very long one, or a script that changes footnotes; simplify it, then rerun";
    case "injection-interference":
      if (!Array.isArray(event.measured?.changed) || !event.measured.changed.includes("ids")) break;
      return "a script gives an element another id in every run, so a link to it can lead nowhere; give it the same id in every run, then rerun";
    case "document-not-attempted":
      return "check this document in a new run; the document named in the detail stopped this one";
  }
  return "the run could not measure; the document may be fine. Read documents[].infrastructure";
}

const DECLINE_HINTS: Readonly<Record<DocumentDeclineEnvId, string>> = {
  "env/content-not-printed": "content was left beside or clipped at a page edge; let it break across pages or fit the page width, then rerun",
  "env/image-not-loaded": "correct the path of the image, name it in the HTML or a stylesheet if only a script does, or pass --root for a website with absolute paths",
  "env/canvas-content-lost": "Paged.js does not keep canvas drawings; insert the drawing as an image or SVG before printing",
  "env/local-data-blocked": "the document loads a local file that breaklint does not serve; write the data into the document, or leave the request out when printing",
  "env/text-comparison-unavailable": "too little of the text could be compared with the PDF, so missing text could go unnoticed; read documents[].notMeasured for the cause",
};

/** For a row that brings no detail of its own. */
const DECLINE_DETAILS: Readonly<Record<DocumentDeclineEnvId, string>> = {
  "env/content-not-printed": "content of the document printed on no page",
  "env/image-not-loaded": "an image of the document did not load",
  "env/canvas-content-lost": "a canvas drawing is not in the PDF",
  "env/local-data-blocked": "a local file the document asked for was not served",
  "env/text-comparison-unavailable": "too little of the document's text was compared with the PDF",
};

const LOST_TEXT_HINT = "compare the named passage with the PDF; with Paged.js 0.4.3, hyphens: manual avoided losses at page breaks in our tests";

/** The comparison prints the source a second time, on one large page. */
const TEXT_UNAVAILABLE_HINTS: Readonly<Record<TextUnavailableReason, string>> = {
  "no-pdf-reader": `the PDF reader is not installed: npm i -D pdfjs-dist@${SUPPORTED_PDFJS_VERSION}`,
  "reference-print-failed": "the second print that the comparison needs failed; if a stylesheet comes from another origin, put it beside the document, then rerun",
  "reference-geometry": "Chrome printed the comparison page at another size than asked; look for content far wider than the page and make it fit, then rerun",
  "reference-incomplete": "most of the visible text is missing from the comparison print; a CSS filter over the whole page, for example, prints text as an image",
  "text-changed": "the document's text differs between two loads; take out clocks, random values and scripts that rewrite text, then rerun",
  "resources-changed": "a file the document loads differs between two loads; make it stable, then rerun",
  "limit-exceeded": "the document exceeds a limit of the text comparison; split it and check the parts",
  "reader-failed": "the PDF reader stopped on this document; rerun, and if it stops again keep the JSON report for the issue",
};

function declineHint(reason: DocumentDeclineEnvId, document: Partial<Pick<DocumentReport, "textComparison">>): string {
  const comparison = document.textComparison;
  if (reason === "env/content-not-printed" && (comparison?.lostTotal ?? 0) > 0) return LOST_TEXT_HINT;
  if (reason === "env/text-comparison-unavailable" && comparison?.reason) return TEXT_UNAVAILABLE_HINTS[comparison.reason] ?? DECLINE_HINTS[reason];
  return DECLINE_HINTS[reason];
}

const FINDINGS_HINT = "read each finding's message, source and evidence; findings[].remediation says whether its advice was tested";

function reason(verdict: ExitReason["verdict"], fields: Omit<ExitReason, "verdict" | "exitCode">): ExitReason {
  return { code: fields.code, verdict, exitCode: EXIT_CODE_BY_VERDICT[verdict] as ExitReason["exitCode"], ruleId: fields.ruleId,
    document: fields.document, count: fields.count, detail: fields.detail, hint: fields.hint };
}

/** Every contributing cause of the exit code, ordered by verdict precedence. Empty when clean. */
export function computeExitReasons(input: ExitReasonInput): ExitReason[] {
  const out: ExitReason[] = [];
  if (input.inputsFound === 0) {
    out.push(reason("insufficient-coverage", { code: "coverage/no-input", ruleId: null, document: null, count: 0,
      detail: "no input document was found, so nothing was judged", hint: "check the input paths; the shell expands globs, breaklint does not" }));
  }
  for (const document of input.documents) {
    const infrastructure = Array.isArray(document.infrastructure) ? document.infrastructure : [];
    const fatal = infrastructure.filter((event) => !IS.nonFatalInfraEventKind.has(event.kind));
    const byKind = new Map<string, InfraEvent[]>();
    for (const event of fatal) {
      const group = byKind.get(event.kind);
      if (group) group.push(event);
      else byKind.set(event.kind, [event]);
    }
    let infraReasons = 0;
    for (const [kind, events] of byKind) {
      const first = events[0]!;
      const ruleId = typeof first.measured?.ruleId === "string" ? first.measured.ruleId : null;
      out.push(reason("infrastructure", { code: `infrastructure/${kind}`, ruleId, document: document.path, count: events.length,
        // Copied verbatim: flattening here broke the home-directory redaction, which runs later on the
        // report — a home path with a newline no longer matched, and the account name reached the
        // JSON. Projections flatten after redaction.
        detail: String(first.detail ?? kind), hint: infraHint(first) }));
      infraReasons += 1;
    }
    if (document.verdict === "infrastructure" && infraReasons === 0) {
      out.push(reason("infrastructure", { code: "infrastructure/unexplained", ruleId: null, document: document.path, count: 1,
        detail: document.exitReason ?? "the document verdict is infrastructure", hint: infraHint({ kind: "renderer-missing", detail: "", measured: null }) }));
    }

    const coverageReasonsBefore = out.length;
    // Stated beside an infrastructure reason too, with a snapshot or without: content that printed
    // nowhere or an image that did not load is established whatever else failed, and precedence
    // decides the exit code.
    for (const decline of documentDeclines(Array.isArray(document.notMeasured) ? document.notMeasured : [])) {
      const name = decline.reason.slice("env/".length);
      out.push(reason("insufficient-coverage", { code: `coverage/${name}`, ruleId: null, document: document.path,
        count: decline.rows.reduce((sum, row) => sum + row.count, 0),
        detail: decline.rows.flatMap((row) => row.detail ?? []).join("; ") || DECLINE_DETAILS[decline.reason],
        hint: declineHint(decline.reason, document) }));
    }
    // A document that never produced a snapshot has no coverage of its own; its gaps are the
    // infrastructure failure's consequence and are stated by it.
    const unmeasuredBecauseBroken = fatal.length > 0 && document.pages === 0;
    if (!unmeasuredBecauseBroken) {
      const evidence = document.evidenceCoverage;
      if (evidence?.required && evidence.status !== "complete") {
        out.push(reason("insufficient-coverage", { code: "coverage/evidence-incomplete", ruleId: null, document: document.path,
          count: Math.max(0, evidence.expectedPages - evidence.boundPages),
          detail: `${evidence.boundPages} of ${plural(evidence.expectedPages, "page")} carry bound evidence (${evidence.status})`,
          hint: "page evidence must bind on every page; read documents[].evidence for the unbound pages" }));
      }
      if (infrastructure.some((event) => event.kind === "empty-input")) {
        out.push(reason("insufficient-coverage", { code: "coverage/empty-input", ruleId: null, document: document.path, count: 0,
          detail: "the document produced no content to check", hint: "check that the input is the generated document, not an empty shell" }));
      }
      const rows = Object.entries(document.coverage ?? {}).sort(([a], [b]) => compareText(a, b));
      if (fatal.length === 0 && !infrastructure.some((event) => event.kind === "empty-input") &&
        !rows.some(([, coverage]) => coverage.measured > 0 || requestedButUnmeasured(coverage))) {
        out.push(reason("insufficient-coverage", { code: "coverage/no-rule-measured", ruleId: null, document: document.path, count: 0,
          detail: "no rule measured a single candidate", hint: "check --only/--disable and that the input is the paginated document" }));
      }
      for (const [ruleId, coverage] of rows) {
        if (coverage.ok) continue;
        if (requestedButUnmeasured(coverage)) {
          const { places, detail } = requestedRuleGap(ruleId, coverage);
          out.push(reason("insufficient-coverage", { code: "coverage/requested-rule-not-measured", ruleId, document: document.path, count: places, detail,
            hint: "read documents[].notMeasured for this rule; it was asked for and could not judge any place" }));
          continue;
        }
        const ratio = coverage.coverage === null ? "no applicable base" : `${Math.floor(coverage.coverage * 1000) / 10}%`;
        out.push(reason("insufficient-coverage", { code: "coverage/below-floor", ruleId, document: document.path,
          count: Math.max(0, coverage.candidates - coverage.measured),
          detail: `${coverage.measured} of ${plural(coverage.candidates, "applicable candidate")} measured (${ratio}); floor ${Math.round(coverage.floor * 1000) / 10}%`,
          hint: "read documents[].notMeasured for this rule: a declined candidate was not measured, which is not a pass" }));
      }
    }
    if (document.verdict === "insufficient-coverage" && out.length === coverageReasonsBefore) {
      out.push(reason("insufficient-coverage", { code: "coverage/unexplained", ruleId: null, document: document.path, count: 0,
        detail: document.exitReason ?? "the document verdict is insufficient-coverage", hint: "read documents[].coverage and documents[].notMeasured" }));
    }

    const gating = new Map<string, Finding[]>();
    for (const finding of Array.isArray(document.findings) ? document.findings : []) {
      if (!isGatingFinding(finding, input.failOn)) continue;
      const key = `${finding.severity}\u0000${finding.ruleId}`;
      // Push into the existing group: copying the array per finding made this quadratic (80 000
      // gating findings took 9.6 s on every buildReport).
      const group = gating.get(key);
      if (group) group.push(finding);
      else gating.set(key, [finding]);
    }
    for (const findings of gating.values()) {
      const first = findings[0]!;
      const pages = [...new Set(findings.map((finding) => finding.page))].sort((a, b) => a - b);
      const shown = pages.length > 8 ? `${pages.slice(0, 8).join(", ")} and ${pages.length - 8} more` : pages.join(", ");
      out.push(reason("findings", { code: `gate/${first.severity}`, ruleId: first.ruleId, document: document.path, count: findings.length,
        detail: `${plural(findings.length, `${first.severity} finding`)} ${findings.length === 1 ? "reaches" : "reach"} fail-on ${input.failOn}; page${pages.length === 1 ? "" : "s"} ${shown}`,
        hint: FINDINGS_HINT }));
    }
  }
  const rank = (verdict: RunVerdict) => VERDICT_PRECEDENCE.indexOf(verdict);
  return out.sort((a, b) => rank(a.verdict) - rank(b.verdict) ||
    compareText(a.document ?? "", b.document ?? "") || compareText(a.ruleId ?? "", b.ruleId ?? "") || compareText(a.code, b.code));
}

/** The stated reasons of a report; derived from its documents for Reports 4 and 5. */
export function exitReasonsOf(report: Pick<Report, "summary" | "inputsFound" | "documents" | "config">): ExitReason[] {
  const stated = report.summary?.exitReasons;
  if (Array.isArray(stated)) return stated;
  return computeExitReasons({ inputsFound: report.inputsFound, documents: report.documents ?? [], failOn: report.config?.failOn ?? "error" });
}

/**
 * What a document lists that settles its verdict whatever else it holds, strongest first, or null: the
 * same conditions as the engine's own. A finding counts only when the report says what its run failed on.
 */
function strongestListed(document: DocumentReport, failOn: FailOn | undefined): { verdict: RunVerdict; what: string } | null {
  const event = document.infrastructure.find(({ kind }) => !IS.nonFatalInfraEventKind.has(kind));
  if (event) return { verdict: "infrastructure", what: `the infrastructure event ${JSON.stringify(event.kind)}` };
  // Not fatal, and still no pass: an empty document has nothing that could have been judged.
  if (document.infrastructure.some(({ kind }) => kind === "empty-input")) return { verdict: "insufficient-coverage", what: 'the infrastructure event "empty-input"' };
  const decline = documentDeclines(document.notMeasured)[0];
  if (decline) return { verdict: "insufficient-coverage", what: `the decline ${JSON.stringify(decline.reason)}` };
  if (document.evidenceCoverage?.required === true && document.evidenceCoverage.status !== "complete") return { verdict: "insufficient-coverage", what: "page evidence that is not complete" };
  const short = Object.entries(document.coverage).find(([, row]) => row.ok === false);
  if (short) return { verdict: "insufficient-coverage", what: `${short[0]} below its coverage floor` };
  const finding = failOn === undefined ? undefined : document.findings.find((item) => isGatingFinding(item, failOn));
  return finding ? { verdict: "findings", what: `a finding of ${finding.ruleId} that its run fails on` } : null;
}

/**
 * What a report says about its verdict that cannot all be true, or null. In every report breaklint has
 * written, the exit code belongs to the verdict, the verdict is the strongest of its documents, and
 * (since Report 6) the causes named are those of that verdict, and no document lists something that rules
 * its verdict out. One that was changed or cut since can read as a pass, so neither the command line nor
 * the context pack reads it.
 */
export function verdictContradiction(report: Pick<Report, "schemaVersion" | "runVerdict" | "exitCode" | "documents" | "summary"> & Partial<Pick<Report, "config">>): string | null {
  const { runVerdict } = report, stated = JSON.stringify(runVerdict);
  if (report.exitCode !== EXIT_CODE_BY_VERDICT[runVerdict]) return `exitCode ${String(report.exitCode)} does not belong to the verdict ${stated}`;
  const strongest = aggregateVerdict(report.documents.map((document) => document.verdict), report.documents.length);
  if (strongest !== runVerdict) return `runVerdict ${stated} is not the verdict of its documents, ${JSON.stringify(strongest)}`;
  if (report.schemaVersion >= 6) {
    const reasons = report.summary.exitReasons!;
    if (reasons.length === 0 && runVerdict !== "clean") return `summary.exitReasons names no cause for the verdict ${stated}`;
    if (reasons.length > 0) {
      if (runVerdict === "clean") return `summary.exitReasons names a cause for exit code ${String(reasons[0]!.exitCode)} beside the verdict "clean"`;
      if (aggregateVerdict(reasons.map((item) => item.verdict), 1) !== runVerdict) return `summary.exitReasons names its strongest cause for another verdict than ${stated}`;
      const wrong = reasons.findIndex((item) => item.exitCode !== EXIT_CODE_BY_VERDICT[item.verdict]);
      if (wrong >= 0) return `summary.exitReasons[${wrong}].exitCode does not belong to its verdict`;
    }
  }
  // The gate stands twice in a report and decides which findings fail it: one copy changed or taken out alone is an
  // edit. Reports have held both since schema 3, which is older than any that is still read.
  const gate = report.config?.effective?.failOn;
  if (gate === undefined) return "config.effective.failOn, the gate the run had, is missing";
  if (report.config!.failOn !== gate) return `config.failOn ${JSON.stringify(report.config!.failOn)} is not the gate the run had, ${JSON.stringify(gate)}`;
  for (const [index, document] of report.documents.entries()) {
    const known = strongestListed(document, report.config?.failOn);
    if (known !== null && VERDICT_PRECEDENCE.indexOf(known.verdict) < VERDICT_PRECEDENCE.indexOf(document.verdict)) {
      return `documents[${index}] has the verdict ${JSON.stringify(document.verdict)} and lists ${known.what}`;
    }
  }
  const triggered = report.summary?.gateTriggeredBy ?? null;
  if (triggered !== null && runVerdict === "clean") return `summary.gateTriggeredBy ${JSON.stringify(triggered)} does not belong to the verdict "clean"`;
  return null;
}

/** Target decisions of a document report: `documents[].evaluations`, or the legacy root copy. */
export function reportEvaluations(report: Pick<Report, "documents" | "evaluations">): TargetEvaluation[] {
  return Array.isArray(report.evaluations) ? report.evaluations : (report.documents ?? []).flatMap((document) => document.evaluations ?? []);
}
