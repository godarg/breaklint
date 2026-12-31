/**
 * The engine: rules over a snapshot, coverage, verdict.
 *
 * Two decisions live here and both are the reason this tool has a fourth exit code.
 *
 * A rule that could not look at a document is not the same as a rule that looked and found
 * nothing, and before coverage accounting the two were indistinguishable from outside. Measured
 * on a multi-column document with the widow rule active: 6 pages analysed, 1 rule run,
 * 5 candidates, 0 measured, 0 findings — and exit 0. The single-column control produced 5
 * measured, coverage 1.0, and also exit 0. Both runs looked identical to a build script.
 *
 * The other decision is that `failOn` does not touch coverage. `--fail-on never` says "report,
 * do not gate on findings". It does not say "hide that nothing was measured". A tool that
 * stays quiet about its own blindness in reporting mode is the green blind run again, one
 * level up.
 *
 * A third decision was added in 0.2.3 and it is the boundary of the first: coverage answers for
 * the DOCUMENT, and two kinds of decline are not answers about the document. One names a
 * capability this build does not have (`TOOL_CAPABILITY_ENV_IDS`) — charging it to coverage made
 * every document with an inline SVG exit 4, which says "your document could not be judged" and
 * means "this tool cannot do that at all". The other names a target the question does not apply to
 * (`NON_APPLICABLE_ENV_IDS`). Both leave the coverage base and both stay in `notMeasured`, which
 * is where a reader looks for what was not judged and why.
 */

import { BLOCK_DECORATIONS, COVERAGE_FLOOR_BY_SEVERITY, DOCUMENT_DECLINE_ENV_IDS, EXIT_CODE_BY_VERDICT, IS, READABLE_SNAPSHOT_SCHEMA_VERSIONS, SNAPSHOT_SCHEMA_VERSION, VERDICT_PRECEDENCE } from "./enums.ts";
import type { DocumentDeclineEnvId, FailOn, RunVerdict, Severity } from "./enums.ts";

/** Whether this event alone makes the run exit 3. See `NON_FATAL_INFRA_EVENT_KINDS`. */
const isFatalInfra = (event: InfraEvent): boolean => !IS.nonFatalInfraEventKind.has(event.kind);
import { fingerprint } from "./fingerprint.ts";
import { isLayoutSource } from "./layout-source.ts";
import { LOCALE_AUTO, resolveDocumentLocale } from "./locale.ts";
import type { Rule, RuleOptions } from "./rule.ts";
import { aggregateNotMeasured } from "./rule.ts";
import { textComparisonIssue } from "./text-comparison.ts";
import { pagePlacement, settlePlacement } from "../rules/placement.ts";
import type { LostContent, PagePlacement } from "../rules/placement.ts";
import type {
  DocumentReport,
  DocumentRenderArtifact,
  DocumentEvidenceCoverage,
  Evidence,
  Finding,
  InfraEvent,
  InputIdentity,
  NotMeasured,
  ResourceRecord,
  RuleCoverage,
  Snapshot,
  TargetEvaluation,
  StableTargetIdentity,
  TargetInventory,
  DocumentRevision,
} from "./types.ts";

export interface DocumentInput {
  /**
   * The root `<html lang>` of the checked source as authored: null when the element has none,
   * undefined when the input was not observed (a stored snapshot). Read only under locale `auto`.
   */
  htmlLang?: string | null;
  fontIdentity?: DocumentReport["fontIdentity"];
  sourceIdentity?: { bySid: Record<string, StableTargetIdentity>; inventory: TargetInventory };
  revision?: DocumentRevision;
  comparisonScope?: DocumentReport["comparisonScope"];
  path: string;
  renderArtifact?: DocumentRenderArtifact;
  evidenceRequirement?: { required: boolean; expectedPages: number };
  snapshot: Snapshot | null;
  /** Infrastructure events collected before or during measurement. Fail-closed: never dropped. */
  infrastructure: InfraEvent[];
  /** PDF-raster evidence produced from the same paginated page before the rules run. */
  evidence?: Evidence[];
  /** Source ids whose overlay marks were refound and bound in the delivered PDF. */
  boundSids?: readonly string[];
  /** Document-level measurement declines emitted by acquisition/evidence apparatus. */
  notMeasured?: readonly NotMeasured[];
  /** Acquisition identity survives withdrawal of an invalid measured snapshot. */
  acquisition?: { inputIdentity: InputIdentity; resources: readonly ResourceRecord[] };
}

export interface EngineConfig {
  failOn: FailOn;
  activeRules: readonly Rule[];
  optionsByRule: Readonly<Record<string, RuleOptions>>;
  coverageFloors: Readonly<Record<string, number>>;
  /** Rules the user asked for by name (`ResolvedConfig.requestedRuleIds`). */
  requestedRuleIds?: readonly string[];
  /**
   * The effective configuration locale (`auto` or a language tag). When given, each document
   * report carries `locale`, the language its text was checked in. Rule options that still say
   * `auto` are resolved per document either way (src/core/locale.ts).
   */
  locale?: string;
}

export interface DocumentOutcome {
  report: DocumentReport;
  /** Rules that produced at least one measured candidate. Feeds `measuredRules`. */
  measuredRuleIds: string[];
}

export function runDocument(input: DocumentInput, config: EngineConfig): DocumentOutcome {
  const evidenceCoverage = evidenceCoverageFor(input);
  const findings: Finding[] = [];
  const evaluations: TargetEvaluation[] = [];
  const coverage: Record<string, RuleCoverage> = {};
  const documentNotMeasured: NotMeasured[] = [...(input.notMeasured ?? [])];
  const infrastructure: InfraEvent[] = [...input.infrastructure];
  const measuredRuleIds: string[] = [];

  // No snapshot means nothing was measured. Which verdict that earns depends on *why*, and the
  // caller has already recorded the reason as an infrastructure event — an empty document is
  // exit 4, an aborted pagination is exit 3, and the two must not be collapsed.
  if (!input.snapshot) {
    const declined = documentDeclines(documentNotMeasured)[0];
    return {
      report: {
        path: input.path,
        ...(input.renderArtifact ? { renderArtifact: input.renderArtifact } : {}),
        ...(evidenceCoverage ? { evidenceCoverage } : {}),
        inputIdentity: input.acquisition?.inputIdentity ?? null,
        ...(input.acquisition ? { resources: [...input.acquisition.resources] } : {}),
        sourceBinding: {
          input: { identityStatus: "unknown", rawBytesSha256: null, byteLength: null, encoding: null, complete: false },
          provenance: {
            binding: "unavailable", copyIntegrity: "unavailable", sourceRole: "unknown",
            producerId: null, receiptHash: null,
            diagnostics: ["snapshot was unavailable because document setup failed"],
          },
          files: [],
        },
        verdict: infrastructure.some((e) => isFatalInfra(e)) ? "infrastructure" : "insufficient-coverage",
        // The reason has to be the event that DECIDED the verdict, not whichever arrived first.
        // Taking `infrastructure[0]` let a run exit 3 while naming a kind this file explicitly
        // classifies as non-fatal: `[mark-raster-diff, checker-crashed]` reported the raster diff
        // as the reason for an exit it cannot cause. `exitReasonFor` below already searched for
        // the first fatal event; the two paths disagreed and only one of them was covered. Without a
        // fatal event a document decline decides, here as in a document that has a snapshot.
        exitReason: infrastructure.find((e) => isFatalInfra(e))?.kind ?? declined?.reason ?? infrastructure[0]?.kind ?? "empty-input",
        pages: 0,
        coverage: {},
        findings: [],
        notMeasured: aggregateNotMeasured(documentNotMeasured),
        infrastructure,
        evidence: input.evidence ?? [],
        evaluations: [],
      },
      measuredRuleIds: [],
    };
  }

  const snapshot = input.snapshot;
  // Read before validation: a malformed entry is refused below, never dereferenced here.
  const svgs = Array.isArray(snapshot.svg) ? snapshot.svg.filter((svg) => Array.isArray(svg?.texts)) : [];
  const source: Partial<Snapshot["source"]> = snapshot.source ?? {};
  if (input.sourceIdentity && (!source.complete || svgs.some(svg => svg.textTargetsCapped))) {
    input.sourceIdentity = { bySid: {}, inventory: { complete: false, omittedCount: svgs.reduce((n, svg) => n + (svg.textTargetsCapped ? Math.max(1, svg.textTargetCount - svg.texts.length) : 0), 0), reason: "identity/target-enumeration-incomplete" } };
  }

  // The rules read fields the snapshot stamp names (Snapshot 5: `BlockRecord.display`,
  // `marginCopies`, `float`, `position`, `boundaryHyphen` and `TextLine.ownText`). Readable legacy snapshots retain these required fields. A rule reading an absent
  // field does not fail, it misjudges: an undefined `display` is not "contents", so every box-less
  // block would pass as unrendered. Such a snapshot is refused, not judged.
  const stampMatches = READABLE_SNAPSHOT_SCHEMA_VERSIONS.includes(snapshot.schemaVersion);
  if (!stampMatches) {
    infrastructure.push({
      kind: "checker-crashed",
      detail: `the measurement snapshot is schema ${String(snapshot.schemaVersion)}; this build reads schemas ${READABLE_SNAPSHOT_SCHEMA_VERSIONS.join(", ")}`,
      measured: { stage: "snapshot-schema", schemaVersion: snapshot.schemaVersion ?? null, expected: SNAPSHOT_SCHEMA_VERSION },
    });
  }
  // The stamp alone is not the shape. Snapshot 5 grew required fields before its release (the
  // flow facts, the boundary-hyphen mark, a line's own-text flag), and a stamp-5 snapshot written
  // before them would be read as "float undefined, no own text": every wrapper silent, every
  // hyphen missed. A snapshot that lacks a field its stamp requires is refused, not judged.
  const missingFields = stampMatches ? missingSnapshotFields(snapshot) : [];
  if (missingFields.length > 0) {
    infrastructure.push({
      kind: "checker-crashed",
      detail: `the measurement snapshot is schema ${String(snapshot.schemaVersion)} but lacks required fields: ${missingFields.join(", ")}`,
      measured: { stage: "snapshot-schema", schemaVersion: snapshot.schemaVersion ?? null, expected: SNAPSHOT_SCHEMA_VERSION },
    });
  }
  // Locale `auto` is resolved here, once per document, and handed to every rule that reads a
  // locale as the concrete language — the rules never see `auto` from this path.
  const documentLocale = resolveDocumentLocale({
    setting: config.locale ?? LOCALE_AUTO,
    htmlLang: input.htmlLang,
    runLanguages: Array.isArray(snapshot.textRuns) ? snapshot.textRuns.map((run) => typeof run?.lang === "string" ? run.lang : "") : [],
  });
  const optionsFor = (rule: Rule): RuleOptions => {
    const options = config.optionsByRule[rule.id] ?? rule.defaultOptions;
    return options.locale === LOCALE_AUTO ? { ...options, locale: documentLocale.resolved } : options;
  };
  // Placement is computed once, before any rule, and only over a snapshot that passed validation.
  // Every rule's result is settled against it and several rules read it, so a failure in it is
  // one failure of the checker (exit 3, one event, a structured report): no rule is run, none
  // crashes on it again, and none is judged unsettled.
  const valid = stampMatches && missingFields.length === 0;
  let placement: PagePlacement | null = null;
  if (valid) {
    try {
      placement = pagePlacement(snapshot);
    } catch (error) {
      infrastructure.push({
        kind: "checker-crashed",
        detail: `placing the snapshot's records on their pages: ${error instanceof Error ? error.message : String(error)}`,
        measured: { stage: "placement" },
      });
    }
  }
  for (const rule of placement !== null ? config.activeRules : []) {
    let result;
    try {
      result = rule.run(snapshot, {
        documentPath: input.path,
        options: optionsFor(rule),
        documentLocale,
        fingerprint,
      });
      // Nothing is judged that did not print on a page: a copy Paged.js left beside the page leaves
      // the candidate set, and a target nothing of which printed is declined (`settlePlacement`).
      result = settlePlacement(rule, result, snapshot);
    } catch (error) {
      // A crashed checker may have swallowed findings, so the document cannot be called clean.
      // This is exit 3, not "0 findings" — the difference is the whole point.
      infrastructure.push({
        kind: "checker-crashed",
        detail: `${rule.id}: ${error instanceof Error ? error.message : String(error)}`,
        measured: { ruleId: rule.id },
      });
      continue;
    }

    const notMeasured = aggregateNotMeasured(result.notMeasured);
    const notMeasuredCount = notMeasured.reduce((sum, n) => sum + n.count, 0);
    const floor = config.coverageFloors[rule.id] ?? COVERAGE_FLOOR_BY_SEVERITY[rule.severity];
    // Two kinds of decline leave the coverage base: one because THIS BUILD cannot take the
    // measurement (`TOOL_CAPABILITY_ENV_IDS`), one because the question does not arise for that
    // target at all (`NON_APPLICABLE_ENV_IDS`). Neither is hidden — both stay in `notMeasured`
    // below with rule, reason and count. What changes is only that coverage stops answering a
    // question about the document with a fact about the tool, or with a question nobody asked.
    //
    // The subtraction is derived here, once, rather than left to each rule to remember, and it
    // happens AFTER `defineRule` has checked that measured plus declined equals candidates. The
    // rule's own books stay straight; only the ratio changes.
    const outsideCoverage = notMeasured
      .filter((n) => IS.toolCapabilityEnvId.has(n.reason) || IS.nonApplicableEnvId.has(n.reason))
      .reduce((sum, n) => sum + n.count, 0);
    const candidates = Math.max(0, result.candidates - outsideCoverage);
    const ratio = candidates === 0 ? null : result.measured / candidates;

    const row: RuleCoverage = {
      candidates,
      measured: result.measured,
      notMeasured,
      notMeasuredCount,
      coverage: ratio,
      floor,
      // A rule with no candidates has nothing to be short of. Treating `null` as a failure
      // would flag every document that simply contains no SVG.
      ok: ratio === null ? true : ratio >= floor,
      ...(config.requestedRuleIds?.includes(rule.id) ? { requested: true as const } : {}),
    };
    // No floor covers this case: three rules start at 0, and a ratio of 0 meets it.
    if (requestedButUnmeasured(row)) row.ok = false;
    coverage[rule.id] = row;
    documentNotMeasured.push(...notMeasured);
    if (rule.remediation) {
      for (const finding of result.findings) {
        if (!finding.remediation) {
          finding.remediation = { advice: rule.remediation.advice, tested: rule.remediation.tested };
        }
      }
    }
    findings.push(...result.findings);
    evaluations.push(...(result.evaluations ?? []));
    if (result.measured > 0) measuredRuleIds.push(rule.id);
  }

  // Content that printed nowhere is a fact about the document, not about one rule: its records are
  // declined rule by rule (`env/target-outside-page`), and a coverage floor of 0.5 absorbed eight
  // paragraphs missing from a one-page PDF. It ends the run with exit 4 on its own.
  const lost = placement?.lost ?? [];
  if (lost.length > 0) documentNotMeasured.push(contentNotPrinted(lost));
  const declines = documentDeclines(documentNotMeasured);

  const verdict = documentVerdict({
    infrastructure,
    documentDeclined: declines.length > 0,
    coverage,
    measuredRuleCount: measuredRuleIds.length,
    findings,
    failOn: config.failOn,
    ...(evidenceCoverage ? { evidenceCoverage } : {}),
  });

  // Evidence is produced before rule evaluation because it marks every source block. Rules remain
  // pure and invent no file path; this is the one projection point from page/SID binding onto the
  // findings they produced. A page finding binds to its page. A block finding additionally needs
  // its exact SID in the conformance set, so one good mark cannot lend evidence to another block.
  const boundSids = new Set(input.boundSids ?? []);
  // Indexed only over a snapshot that passed validation: a malformed one (no `blocks` at all) has
  // no evaluations to bind and must still come back as a structured report.
  const blockByKey = new Map(valid ? snapshot.blocks.map(b => [b.nodeKey, b]) : []);
  for (const evaluation of evaluations) {
    const sid = evaluation.targetRef.sid;
    evaluation.stableIdentity = sid ? input.sourceIdentity?.bySid[sid] ?? { status: "unavailable", value: null, candidates: [] } : { status: "unavailable", value: null, candidates: [] };
    // A block target binds on the page of the record it names. Its (sid, fragmentIndex) can name
    // another record of the same element: a table fragment without a record is addressed by its
    // position, which may equal the index of a record on another page. Such a target names no
    // record and binds nowhere; nor does a generated target with a node key of its own (a table's
    // column edge), whose sid and implicit index 0 would take the page of the table's first record,
    // a copy beside the page included. Other targets keep the (sid, fragmentIndex) lookup.
    const named = evaluation.targetRef.nodeKey ? blockByKey.get(evaluation.targetRef.nodeKey) : undefined;
    const block = named ?? ((evaluation.targetRef.keyType === "block" || evaluation.targetRef.keyType === "generated") && evaluation.targetRef.nodeKey
      ? undefined
      : snapshot.blocks.find(b => b.sid === sid && b.fragmentIndex === evaluation.targetRef.fragmentIndex));
    // An SVG binds only an SVG target: a block target that names no record binds nowhere. An
    // `svg-text` target binds on the page of the SVG its node key names: a copy beside another page
    // carries the same text source ids and is recorded first, and binding by the id took the copy's
    // page. Only a target whose node key names no SVG falls back to the id, and then never to an SVG
    // beside its page (overflow residue or outside the page): nothing printed there.
    const namedSvg = evaluation.targetRef.keyType === "svg-text" ? snapshot.svg.find(s => s.nodeKey === evaluation.targetRef.nodeKey) : undefined;
    // A generated target with a node key of its own names no SVG either.
    const ownKey = evaluation.targetRef.keyType === "block" || (evaluation.targetRef.keyType === "generated" && !!evaluation.targetRef.nodeKey);
    const svg = ownKey ? undefined : namedSvg ?? snapshot.svg.find(s =>
      placement?.target("svg-text", s.nodeKey)?.placement === "page" && s.texts.some(t => t.sourceAddressKey === sid));
    // Text of an inline footnote names the block that calls the note, and lies where that part of it is printed.
    const box = evaluation.targetRef.boxScreen;
    const note = box === null ? undefined : snapshot.footnotes?.find((part) => part.blockKey === evaluation.targetRef.nodeKey && part.box === box);
    const page = note?.page ?? namedSvg?.page ?? block?.page ?? svg?.page;
    evaluation.evidenceBound = sid !== null && boundSids.has(sid) && page !== undefined &&
      (input.evidence ?? []).some(e => e.page === page && e.bindsFinding);
  }
  for (const finding of findings) {
    const pageBox = snapshot.pages.find(p => p.pageNumber === finding.page)?.pageBox;
    const screenBox = finding.target.boxScreen;
    if (pageBox && screenBox && pageBox.width > 0 && pageBox.height > 0) finding.target.renderBox = {
      x: screenBox.x - pageBox.x, y: screenBox.y - pageBox.y, width: screenBox.width, height: screenBox.height,
      pageWidth: pageBox.width, pageHeight: pageBox.height, coordinateSystem: "css-page-top-left",
    };
    finding.stableIdentity = finding.target.sid ? input.sourceIdentity?.bySid[finding.target.sid] ?? { status: "unavailable", value: null, candidates: [] } : { status: "unavailable", value: null, candidates: [] };
    finding.recheck = { status: "required", reason: "repair-requires-compatible-positive-measurement", identityContract: "logical-source-value-v1" };
    const pageEvidence = input.evidence?.find((e) => e.page === finding.page) ?? null;
    if (pageEvidence) {
      const targetBound =
        finding.target.keyType === "page" ||
        (finding.target.sid !== null && boundSids.has(finding.target.sid));
      finding.evidence = {
        ref: pageEvidence.path,
        bindsFinding: pageEvidence.bindsFinding && targetBound,
      };
    }
    const provenance = snapshot.source.provenance;
    const sourceAddress = finding.target.sid;
    const original = sourceAddress ? snapshot.source.originalMap?.[sourceAddress] ?? null : null;
    const ambiguous = sourceAddress ? snapshot.source.originalAmbiguity?.[sourceAddress] ?? [] : [];
    const declaredRole = provenance?.sourceRole ?? "unknown";
    const inventory = original
      ? snapshot.source.files?.find((entry) => entry.file === original.file) ?? null
      : null;
    // An exact range without an inventory-bound original file is a locator, not a verified
    // original. Do not turn producer metadata into an uncheckable positive assertion.
    // Producer mappings to dependencies/assets are provenance, not an authoring edit location.
    // Only an inventory-bound authoring leaf can make a finding source-resolved or actionable.
    const originalAuthoringLeaf = inventory?.role === "authoring";
    const verified = provenance?.binding === "producer-bound" &&
      provenance.copyIntegrity === "verified" && originalAuthoringLeaf;
    const declared = provenance?.binding === "declared" && originalAuthoringLeaf;
    const status = original && verified
      ? "verified"
      : original && declared
      ? "declared"
      : ambiguous.length > 0
      ? "ambiguous"
      : "unavailable";
    const resolved = status === "verified" || status === "declared";
    finding.originalSource = {
      status,
      // A source role describes a resolved original range only. An omitted original leaf must
      // stay unknown even when another leaf in the same producer record is exact.
      role: status === "verified" ? "exact-original-range" : resolved ? declaredRole : "unknown",
      location: resolved ? original : null,
      integrity: resolved && inventory
        ? { sha256: inventory.sha256, byteLength: inventory.byteLength, role: inventory.role }
        : null,
      candidates: resolved ? [original!] : ambiguous,
    };
    finding.actionability = status === "verified" && finding.evidence.bindsFinding
      ? "actionable"
      : original || ambiguous.length > 0 || finding.source ? "recheck-required" : "unknown-source";
  }

  return {
    report: {
      path: input.path,
      ...(input.fontIdentity ? { fontIdentity: input.fontIdentity } : {}),
      ...(input.revision ? { revision: input.revision } : {}),
      ...(input.comparisonScope ? { comparisonScope: input.comparisonScope } : {}),
      ...(input.sourceIdentity ? { targetInventory: input.sourceIdentity.inventory } : {}),
      ...(input.renderArtifact ? { renderArtifact: input.renderArtifact } : {}),
      ...(evidenceCoverage ? { evidenceCoverage } : {}),
      inputIdentity: snapshot.meta?.inputIdentity ?? null,
      ...(config.locale !== undefined ? { locale: documentLocale } : {}),
      sourceBinding: {
        input: source.input ?? {
          identityStatus: "unknown", rawBytesSha256: null, byteLength: null, encoding: null, complete: false,
        },
        provenance: source.provenance ?? {
          binding: "unavailable", copyIntegrity: "unavailable", sourceRole: "unknown",
          producerId: null, receiptHash: null,
          diagnostics: ["snapshot did not carry source provenance"],
        },
        files: Array.isArray(source.files) ? source.files.filter((file) => !!file && typeof file === "object") : [],
      },
      verdict,
      exitReason: declines.length > 0 && verdict === "insufficient-coverage" ? declines[0]!.reason
        : exitReasonFor(verdict, infrastructure, coverage, measuredRuleIds.length, evidenceCoverage),
      pages: Array.isArray(snapshot.pages) ? snapshot.pages.length : 0,
      coverage,
      findings,
      notMeasured: aggregateNotMeasured(documentNotMeasured),
      infrastructure,
      evidence: input.evidence ?? [],
      evaluations,
    },
    measuredRuleIds,
  };
}

function evidenceCoverageFor(input: DocumentInput): DocumentEvidenceCoverage | undefined {
  const requirement = input.evidenceRequirement;
  if (!requirement) return undefined;
  const expectedPages = requirement.expectedPages;
  const pages = input.evidence ?? [];
  const present = new Set<number>();
  const bound = new Set<number>();
  for (let page = 1; page <= expectedPages; page++) {
    const matches = pages.filter(item => item.page === page);
    if (matches.length === 1) {
      present.add(page);
      if (matches[0]!.bindsFinding) bound.add(page);
    }
  }
  const complete = expectedPages > 0 && bound.size === expectedPages;
  return {
    required: requirement.required, expectedPages, writtenPages: present.size, boundPages: bound.size,
    status: !requirement.required ? "not-requested" : complete ? "complete" : bound.size > 0 ? "partial" : "unavailable",
    reason: requirement.required && !complete ? "evidence/required-page-binding-incomplete" : null,
  };
}

/**
 * The declines that end a run with exit 4 on their own, one entry per reason in the order of
 * `DOCUMENT_DECLINE_ENV_IDS`. Only rows about the whole document that no rule wrote: a rule that
 * could not look answers through its own coverage.
 */
export function documentDeclines(rows: readonly NotMeasured[]): { reason: DocumentDeclineEnvId; rows: NotMeasured[] }[] {
  return DOCUMENT_DECLINE_ENV_IDS
    .map((reason) => ({ reason, rows: rows.filter((row) => row.scope === "document" && row.ruleId === null && row.reason === reason) }))
    .filter((decline) => decline.rows.length > 0);
}

/**
 * Where a rule's question arises: its candidates, and the places this build cannot measure. They
 * are outside the coverage base, but a user who asked for the rule by name was told nothing about them.
 */
function applicablePlaces(row: Pick<RuleCoverage, "candidates" | "notMeasured">): number {
  return row.candidates + row.notMeasured.filter((n) => IS.toolCapabilityEnvId.has(n.reason)).reduce((sum, n) => sum + n.count, 0);
}

/** The user asked for this rule by name, the document has places for it, and none was measured. */
export function requestedButUnmeasured(row: RuleCoverage): boolean {
  return row.requested === true && row.measured === 0 && applicablePlaces(row) > 0;
}

/** That case in words, for the document's exit reason and for `summary.exitReasons`. */
export function requestedRuleGap(ruleId: string, row: RuleCoverage): { places: number; detail: string } {
  const places = applicablePlaces(row);
  return { places, detail: `${ruleId} was requested, ${places} place${places === 1 ? " applies" : "s apply"}, none could be measured` };
}

/** The document-level decline for content that printed nowhere, with where it lies and on which pages. */
function contentNotPrinted(lost: readonly LostContent[]): NotMeasured {
  const pages = [...new Set(lost.map((item) => item.block.page))].sort((a, b) => a - b);
  const shown = pages.length > 8 ? `${pages.slice(0, 8).join(", ")} and ${pages.length - 8} more` : pages.join(", ");
  const column = lost.filter((item) => item.where === "overflow-column").length;
  const clipped = lost.length - column;
  const parts = [
    column > 0 ? `${column} left in the paginator's overflow column (Paged.js could not place them)` : null,
    clipped > 0 ? `${clipped} beyond the page's inline-end edge, clipped (wider than the page)` : null,
  ].filter((part): part is string => part !== null);
  return {
    scope: "document", ruleId: null, reason: "env/content-not-printed", target: null, count: lost.length,
    detail: `${lost.length} block${lost.length === 1 ? "" : "s"} printed on no page: ${parts.join("; ")}; page${pages.length === 1 ? "" : "s"} ${shown}`,
  };
}

function documentVerdict(input: {
  infrastructure: InfraEvent[];
  documentDeclined: boolean;
  coverage: Record<string, RuleCoverage>;
  measuredRuleCount: number;
  findings: Finding[];
  failOn: FailOn;
  evidenceCoverage?: DocumentEvidenceCoverage;
}): RunVerdict {
  // Not every infrastructure event means exit 3. `NON_FATAL_INFRA_EVENT_KINDS` names the narrow
  // that do not, each for a reason the contract states; everything else does.
  if (input.infrastructure.some((e) => isFatalInfra(e))) return "infrastructure";
  if (input.documentDeclined) return "insufficient-coverage";
  if (input.evidenceCoverage?.required && input.evidenceCoverage.status !== "complete") return "insufficient-coverage";
  if (input.measuredRuleCount === 0) return "insufficient-coverage";
  if (Object.values(input.coverage).some((c) => !c.ok)) return "insufficient-coverage";
  return gateTriggeredBy(input.findings, input.failOn) ? "findings" : "clean";
}

function exitReasonFor(
  verdict: RunVerdict,
  infrastructure: InfraEvent[],
  coverage: Record<string, RuleCoverage>,
  measuredRuleCount: number,
  evidenceCoverage?: DocumentEvidenceCoverage,
): string | null {
  if (verdict === "infrastructure") {
    return infrastructure.find((e) => isFatalInfra(e))?.kind ?? null;
  }
  if (verdict === "insufficient-coverage") {
    if (evidenceCoverage?.reason) return evidenceCoverage.reason;
    if (infrastructure.some((e) => e.kind === "empty-input")) return "empty-input";
    const requested = Object.entries(coverage).find(([, row]) => requestedButUnmeasured(row));
    if (requested) return requestedRuleGap(...requested).detail;
    if (measuredRuleCount === 0) return "no rule measured a single candidate";
    const short = Object.entries(coverage).find(([, c]) => !c.ok);
    return short ? `${short[0]} below its coverage floor` : null;
  }
  return null;
}

/**
 * What the finding gate says. Returns the severity that tripped it, or null.
 *
 * Experimental findings never count. `layout/half-empty-page` has a threshold that full text
 * pages straddle — they read 0.58–0.72 at line-height 1.5 against 0.60; breaking a build on that
 * is a defect in the tool, not in the document. `--fail-on warn` does not change this — it makes
 * the *other* warn-level heuristics gate, deliberately and on request.
 */
export function gateTriggeredBy(findings: readonly Finding[], failOn: FailOn): "error" | "warn" | null {
  if (failOn === "never") return null;
  const counts = tally(findings);
  if (counts.error > 0) return "error";
  if (failOn === "warn" && counts.warn > 0) return "warn";
  return null;
}

/**
 * Whether this one finding reaches the configured gate: non-experimental, and of a severity the
 * `failOn` level gates. The predicate `gateTriggeredBy` applies to a whole list.
 */
export function isGatingFinding(finding: Pick<Finding, "experimental" | "severity">, failOn: FailOn): boolean {
  if (finding.experimental || failOn === "never") return false;
  return finding.severity === "error" || (failOn === "warn" && finding.severity === "warn");
}

/** What the gate *would* have said. Reported next to the verdict when something else decided. */
export function gateCandidate(findings: readonly Finding[]): "error" | "warn" | null {
  const counts = tally(findings);
  if (counts.error > 0) return "error";
  if (counts.warn > 0) return "warn";
  return null;
}

function tally(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { error: 0, warn: 0, info: 0 };
  for (const f of findings) {
    if (f.experimental) continue;
    counts[f.severity] += 1;
  }
  return counts;
}

/** The run verdict is the strongest document verdict. Order comes from one place, not from ifs. */
export function aggregateVerdict(documentVerdicts: readonly RunVerdict[], inputsFound: number): RunVerdict {
  // Nothing to check is not a usage error — a glob that matched nothing is a legitimate call
  // that judged nothing. It is exit 4 for the same reason a blind run is.
  if (inputsFound === 0) return "insufficient-coverage";
  for (const candidate of VERDICT_PRECEDENCE) {
    if (documentVerdicts.includes(candidate)) return candidate;
  }
  return "clean";
}

export function exitCodeFor(verdict: RunVerdict): 0 | 1 | 2 | 3 | 4 {
  return EXIT_CODE_BY_VERDICT[verdict];
}

/**
 * The fields without which a rule would misjudge rather than fail, named once each: since Snapshot 5
 * `BlockRecord.display`, `marginCopies`, `float`, `position`, `boundaryHyphen` and
 * `TextLine.ownText`, since Snapshot 9 `meta.layoutSource`. Optional fields that are present and
 * malformed are named too. The full invariants are `validateSnapshotInvariants` on the live path; this is
 * the check every snapshot the engine judges passes, stored ones included.
 */
export function missingSnapshotFields(snapshot: Snapshot): string[] {
  const missing = new Set<string>();
  // The inventories every rule and the placement walk: a snapshot without one is not judged.
  for (const inventory of ["pages", "blocks", "textLines", "svg"] as const) {
    if (!Array.isArray((snapshot as unknown as Record<string, unknown>)[inventory])) missing.add(`Snapshot.${inventory}`);
  }
  if (missing.size > 0) return [...missing];
  // Every entry of an inventory is an object: `[null]` passed the array check and threw outside
  // the rules' try/catch, an uncaught TypeError where a structured report belongs (re-audit seven).
  const entry = (value: unknown): boolean => !!value && typeof value === "object" && !Array.isArray(value);
  for (const inventory of ["pages", "blocks", "textLines", "svg"] as const) {
    if (!(snapshot[inventory] as unknown[]).every(entry)) missing.add(`Snapshot.${inventory}[]`);
  }
  if (missing.size > 0) return [...missing];
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  const box = (value: unknown): boolean => record(value) && ["x", "y", "width", "height"].every(key => typeof value[key] === "number" && Number.isFinite(value[key])) && Number(value.width) >= 0 && Number(value.height) >= 0;
  // Required since Snapshot 9: without it nobody can say which engine's pages were judged. An
  // earlier stamp names Paged.js in `pagedjsVersion`, which `layoutSourceOf` reads.
  const meta = snapshot.meta as unknown;
  // Every stamp has `meta`; one that lost it is damaged, whatever its stamp demands inside.
  if (!record(meta)) missing.add("Snapshot.meta");
  if (!record(snapshot.source)) missing.add("Snapshot.source");
  const layoutSource = record(meta) ? meta.layoutSource : undefined;
  if ((snapshot.schemaVersion >= 9 || layoutSource !== undefined) && !isLayoutSource(layoutSource)) missing.add("SnapshotMeta.layoutSource");
  // Optional (Snapshot 9): absent is "not compared" and claims nothing; present, its numbers add up.
  if (snapshot.textComparison !== undefined && textComparisonIssue(snapshot.textComparison) !== null) missing.add("Snapshot.textComparison");
  // A record on a page that is not listed was measured on a page nobody accounts for: the page rules
  // never see it, and a snapshot that lost its pages passed as clean. Lines and text runs name their
  // page through their block.
  if (snapshot.pages.length === 0) missing.add("Snapshot.pages");
  const blockKeys = new Set<unknown>(snapshot.blocks.map((block) => block.nodeKey));
  // Read before the rules run, for the document's language.
  if (!Array.isArray(snapshot.textRuns) || !snapshot.textRuns.every(record)) missing.add("Snapshot.textRuns");
  else for (const run of snapshot.textRuns) {
    if (!blockKeys.has(run.blockKey)) missing.add("TextRun.blockKey");
    if (typeof run.lang !== "string") missing.add("TextRun.lang");
    // Optional (Snapshot 9): a part that is not listed would put a finding on a page nobody named.
    if (run.footnote !== undefined && !(Array.isArray(run.footnote) && run.footnote.length > 0
      && run.footnote.every((item) => record(item) && snapshot.footnotes?.[item.part] !== undefined && Number.isSafeInteger(item.from)))) missing.add("TextRun.footnote");
  }
  // Optional: absent, no original file is known.
  const files = record(snapshot.source) ? snapshot.source.files as unknown : undefined;
  if (files !== undefined && (!Array.isArray(files) || !files.every(record))) missing.add("Snapshot.source.files");
  const pageNumbers = new Set<unknown>(snapshot.pages.map((page) => page.pageNumber));
  if (pageNumbers.size !== snapshot.pages.length || ![...pageNumbers].every((n) => Number.isSafeInteger(n) && Number(n) >= 1)) missing.add("PageRecord.pageNumber");
  if (snapshot.footnotes !== undefined && !(Array.isArray(snapshot.footnotes) && snapshot.footnotes.every((part) =>
    record(part) && Number.isSafeInteger(part.note) && blockKeys.has(part.blockKey) && pageNumbers.has(part.page) && box(part.box)))) missing.add("Snapshot.footnotes");
  // A block names its lines by index. One that lost them was measured, and showed nothing to find.
  const lineKeys = new Set(snapshot.textLines.map((line) => JSON.stringify([line.blockKey, line.index])));
  for (const block of snapshot.blocks ?? []) {
    const b = block as unknown as Record<string, unknown>;
    if (!pageNumbers.has(b.page)) missing.add("BlockRecord.page");
    if (b.lines !== null && (!Array.isArray(b.lines) || !b.lines.every((index) => lineKeys.has(JSON.stringify([b.nodeKey, index]))))) missing.add("BlockRecord.lines");
    // A side that is missing compares as "not too large", and the target counts as measured.
    if (!box(b.box)) missing.add("BlockRecord.box");
    if (typeof b.display !== "string" || b.display === "") missing.add("BlockRecord.display");
    if (!Number.isSafeInteger(b.marginCopies) || Number(b.marginCopies) < 0) missing.add("BlockRecord.marginCopies");
    if (typeof b.float !== "string" || b.float === "") missing.add("BlockRecord.float");
    if (typeof b.position !== "string" || b.position === "") missing.add("BlockRecord.position");
    if (typeof b.boundaryHyphen !== "boolean") missing.add("BlockRecord.boundaryHyphen");
    // Optional (Snapshot 8): absent is unknown and declined by the rules that read it; present
    // must be well-formed, or an empty decoration list would read as "paints nothing".
    if (b.paint !== undefined) {
      const paint = b.paint as Record<string, unknown> | null;
      const decoration = paint?.decoration;
      if (paint === null || typeof paint !== "object" || !Array.isArray(decoration)
        || !decoration.every((part) => (BLOCK_DECORATIONS as readonly unknown[]).includes(part))
        || !Number.isSafeInteger(paint.inkElements) || Number(paint.inkElements) < 0) missing.add("BlockRecord.paint");
    }
    // Optional (Snapshot 8) as well: absent is unknown to the print witness; present, it must be a
    // boolean — a writer that records anything else cannot be trusted with the other paint facts.
    if (b.painted !== undefined && typeof b.painted !== "boolean") missing.add("BlockRecord.painted");
    if (b.outOfFlowAncestor !== undefined && typeof b.outOfFlowAncestor !== "boolean") missing.add("BlockRecord.outOfFlowAncestor");
    if (b.inFlowAnchor !== undefined && b.inFlowAnchor !== null && typeof b.inFlowAnchor !== "string") missing.add("BlockRecord.inFlowAnchor");
    if (b.clipped !== undefined && typeof b.clipped !== "boolean") missing.add("BlockRecord.clipped");
    if (b.clippedAway !== undefined && typeof b.clippedAway !== "boolean") missing.add("BlockRecord.clippedAway");
    if (b.footnote !== undefined && typeof b.footnote !== "boolean") missing.add("BlockRecord.footnote");
  }
  for (const line of snapshot.textLines ?? []) {
    const l = line as unknown as Record<string, unknown>;
    if (!blockKeys.has(l.blockKey)) missing.add("TextLine.blockKey");
    if (!box(l.box)) missing.add("TextLine.box");
    if (typeof l.ownText !== "boolean") missing.add("TextLine.ownText");
    // Optional (Snapshot 8): absent is in flow; present, a boolean.
    if (l.outOfFlow !== undefined && typeof l.outOfFlow !== "boolean") missing.add("TextLine.outOfFlow");
    if (l.clipped !== undefined && typeof l.clipped !== "boolean") missing.add("TextLine.clipped");
  }
  for (const svg of Array.isArray(snapshot.svg) ? snapshot.svg : []) {
    const v = svg as unknown as Record<string, unknown>;
    if (!pageNumbers.has(v.page)) missing.add("SvgRecord.page");
    if (!Array.isArray(v.texts) || !v.texts.every(record)) missing.add("SvgRecord.texts");
    // Every text of a measurable SVG is listed or counted as one that could not be measured.
    else if (svg.measurable && svg.textTargetCount > svg.texts.length + svg.unreadableTargets + svg.unsupportedTargets + svg.notRenderedTargets) missing.add("SvgRecord.texts");
    if (!box(v.viewportScreen)) missing.add("SvgRecord.viewportScreen");
    // Optional (Snapshot 8): absent is none; present, a boolean.
    if (v.outOfFlowAncestor !== undefined && typeof v.outOfFlowAncestor !== "boolean") missing.add("SvgRecord.outOfFlowAncestor");
    if (v.clipped !== undefined && typeof v.clipped !== "boolean") missing.add("SvgRecord.clipped");
    // Optional (Snapshot 9): absent is unknown; null says that nothing clips the SVG.
    if (v.clipScreen !== undefined && v.clipScreen !== null && !box(v.clipScreen)) missing.add("SvgRecord.clipScreen");
    for (const text of Array.isArray(v.texts) ? v.texts : []) {
      if (record(text) && !box(text.boxScreen)) missing.add("SvgTextTarget.boxScreen");
      if (record(text) && text.inkScreen !== undefined && !box(text.inkScreen)) missing.add("SvgTextTarget.inkScreen");
      if (record(text) && text.clipped !== undefined && typeof text.clipped !== "boolean") missing.add("SvgTextTarget.clipped");
    }
  }
  // Optional (Snapshot 8): absent is ltr, what every earlier build assumed; present, one of the two.
  for (const page of snapshot.pages ?? []) {
    const p = page as unknown as Record<string, unknown>;
    if (p.direction !== undefined && p.direction !== "ltr" && p.direction !== "rtl") missing.add("PageRecord.direction");
    if (p.footnoteArea !== undefined && !box(p.footnoteArea)) missing.add("PageRecord.footnoteArea");
    // Optional (Snapshot 9): absent, `net` decides; a break cause says only that its origin does not print.
    // `occupied` is `net` with some gaps closed, so it lies between `net` and the whole page. Shares are
    // rounded to 0.01, and one such step is allowed; the rest keeps the sum from failing on binary fractions.
    const fill = record(p.fill) ? p.fill : {};
    const step = 0.01 + 1e-9;
    if (fill.occupied !== undefined && !(typeof fill.occupied === "number" && typeof fill.net === "number"
      && fill.occupied >= 0 && fill.occupied >= fill.net - step && fill.occupied <= 1 + step)) missing.add("PageFill.occupied");
    for (const cause of [p.incomingBreakCause, p.outgoingBreakCause]) {
      if (record(cause) && cause.originRendered !== undefined && cause.originRendered !== false) missing.add("BreakCause.originRendered");
    }
  }
  // Optional in Snapshot 6 so old inventories remain honest. Present data must nevertheless
  // satisfy its numeric/identity contract; malformed ID counts must not look like healthy links.
  if (snapshot.figureIndex !== undefined) {
    const index = snapshot.figureIndex;
    const sid = (value: unknown): value is string => typeof value === "string" && value.length > 0;
    if (!record(index) || typeof index.complete !== "boolean" || !record(index.ids)
      || !Object.values(index.ids).every(count => Number.isSafeInteger(count) && count > 0)
      || (index.namedAnchors !== undefined && (!record(index.namedAnchors)
        || !Object.values(index.namedAnchors).every(count => Number.isSafeInteger(count) && count > 0)))
      || !Array.isArray(index.figures) || !Array.isArray(index.referenceBlocks)) missing.add("FigureIndex.inventory");
    else {
      const bodyCandidate = (value: unknown): boolean => record(value)
        && ["img", "svg", "table"].includes(String(value.tag)) && sid(value.identity)
        && (value.tag !== "table" || sid(value.tableSid));
      for (const figure of index.figures) {
        if (!record(figure) || !sid(figure.sid) || !Array.isArray(figure.captionSids) || !figure.captionSids.every(sid)
          || (figure.captionPosition !== undefined && ![null, "before", "after"].includes(figure.captionPosition))
          || (figure.body !== null && !bodyCandidate(figure.body))
          || (figure.bodyCandidates !== undefined && (figure.body !== null || !Array.isArray(figure.bodyCandidates)
            || figure.bodyCandidates.length < 2 || !figure.bodyCandidates.every(bodyCandidate)))
          || !Array.isArray(figure.bodyFragments)) { missing.add("FigureIndex.figure"); continue; }
        for (const body of figure.bodyFragments) if (!record(body) || !Number.isSafeInteger(body.page) || Number(body.page) < 1
          || !snapshot.pages.some(page => page.pageNumber === body.page) || !box(body.box) || typeof body.visible !== "boolean"
          || (body.nonRendered !== undefined && typeof body.nonRendered !== "boolean")
          || !sid(body.identity)) missing.add("FigureIndex.bodyFragment");
      }
      for (const group of index.referenceBlocks) if (!record(group) || !sid(group.sid) || !Array.isArray(group.references)
        || !group.references.every(ref => record(ref) && typeof ref.href === "string" && ref.href.startsWith("#") && (ref.targetId === null || sid(ref.targetId)))) missing.add("FigureIndex.referenceBlock");
    }
  }
  if (snapshot.tableIndex !== undefined) {
    const index = snapshot.tableIndex;
    const address = (value: unknown): boolean => value === null || (typeof value === "string" && value.length > 0);
    const cell = (value: unknown): boolean => record(value) && address(value.sid) && ["th", "td"].includes(String(value.tag))
      && typeof value.text === "string" && Number.isSafeInteger(value.colSpan) && Number(value.colSpan) >= 1
      && Number.isSafeInteger(value.rowSpan) && Number(value.rowSpan) >= 1;
    const row = (value: unknown, rendered: boolean): boolean => record(value) && address(value.sid) && Array.isArray(value.cells)
      && value.cells.every(value => cell(value) && (!rendered || (record(value) && box(value.box) && typeof value.visible === "boolean")));
    if (!record(index) || typeof index.complete !== "boolean" || !Array.isArray(index.tables)) missing.add("TableIndex.inventory");
    else for (const table of index.tables) {
      if (!record(table) || typeof table.sid !== "string" || !table.sid || !Array.isArray(table.headerRowSids)
        || !table.headerRowSids.every(sid => typeof sid === "string" && sid.length > 0)
        || !Array.isArray(table.rows) || !table.rows.every(value => row(value, false)) || !Array.isArray(table.fragments)) {
        missing.add("TableIndex.table"); continue;
      }
      // A table marked as unrepresentable carries no rows: rows beside the mark would be judged.
      if (table.unsupportedSpans !== undefined
        && (table.unsupportedSpans !== true || table.rows.length > 0 || table.fragments.length > 0)) missing.add("TableIndex.unsupportedSpans");
      for (const fragment of table.fragments) if (!record(fragment) || !Number.isSafeInteger(fragment.page)
        || !snapshot.pages.some(page => page.pageNumber === fragment.page) || !box(fragment.box)
        || ![null, "env/multicolumn", "env/vertical-writing"].includes(fragment.flowReason)
        || typeof fragment.visible !== "boolean"
        || (fragment.nonRendered !== undefined && typeof fragment.nonRendered !== "boolean")
        || !Array.isArray(fragment.rows) || !fragment.rows.every(value => row(value, true)))
        missing.add("TableIndex.fragment");
    }
  }
  return [...missing].sort();
}
