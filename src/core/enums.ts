/**
 * The normative enumerations. This file is the single source; nothing else declares these
 * values. Types are derived from the arrays, never written twice.
 *
 * Why arrays and not TypeScript unions: a union exists only at compile time. Several of these
 * sets have to be *iterated* at run time — the report validator walks them, and the rule
 * registry is checked against them. A set that can only be checked by the compiler cannot be
 * checked by a test.
 */

/** Reasons a measurement did not happen. They appear only in `NotMeasured.reason`. */
export const ENV_IDS = [
  "env/multicolumn",
  "env/vertical-writing",
  "env/forced-break",
  "env/forced-break-inert",
  "env/parity-blank-page",
  "env/svg-not-inline",
  "env/svg-no-text",
  "env/svg-overflow-visible",
  "env/svg-too-many-text-targets",
  "env/svg-ctm-unavailable",
  "env/svg-viewport-geometry-unsupported",
  "env/svg-painted-bounds-unsupported",
  "env/canvas-content-lost",
  "env/pixel-oracle-unavailable",
  "env/ink-passes-unstable",
  "env/page-area-static",
  "env/evidence-overlay-removed",
  "env/evidence-fragment-outside-page",
  /**
   * The target lies entirely outside its page and nothing of its element printed on a page: what
   * Paged.js leaves in an overflow column when it fails to move it on. Applied by the engine
   * (`settlePlacement`) to every rule with block or SVG text targets, each of which declares it;
   * counted against coverage.
   */
  "env/target-outside-page",
  /**
   * Document-level (scope `document`, no rule): content of the document printed nowhere — a record
   * in the flow that Paged.js left in an overflow column or that lies beyond the page's inline-end
   * edge, clipped (`PagePlacement.lost`, src/rules/placement.ts). The run ends with exit 4 whatever
   * the per-rule coverage floors say: a document whose content went missing must not come back clean.
   */
  "env/content-not-printed",
  /** Document-level: an image named in CSS or SVG did not load, so its place in the PDF is empty. */
  "env/image-not-loaded",
  /** Document-level: the document asked for a local file at run time that breaklint does not serve. */
  "env/local-data-blocked",
  /** The PDF's text was not compared with the source, or too little of it: missing text is possible. */
  "env/text-comparison-unavailable",
  /** A collector projection supplied unusable geometry; never report it as a clean measurement. */
  "env/invalid-measurement",
  "env/figure-index-unavailable",
  "env/figure-body-unsupported",
  "env/figure-reference-ambiguous",
  "env/table-index-unavailable",
  "env/table-structure-unsupported",
  /** The snapshot carries no `BlockRecord.paint` for the block (Snapshot 5–7, a hand-built one). */
  "env/block-paint-unavailable",
  /** The footnotes of the page decide the answer: it holds nothing else, or they took the room the block needed. */
  "env/footnote-area",
] as const;
export type EnvId = (typeof ENV_IDS)[number];

/**
 * The reasons that end a run with exit 4 on their own, whatever the per-rule floors say, when they
 * stand in a document-level row that no rule wrote (`documentDeclines`, src/core/engine.ts): the
 * document's content is missing from the PDF, or nobody could tell. In order: the first one
 * present is `documents[].exitReason`.
 */
export const DOCUMENT_DECLINE_ENV_IDS = [
  "env/content-not-printed",
  "env/image-not-loaded",
  "env/canvas-content-lost",
  "env/local-data-blocked",
  "env/text-comparison-unavailable",
] as const satisfies readonly EnvId[];
export type DocumentDeclineEnvId = (typeof DOCUMENT_DECLINE_ENV_IDS)[number];

/** The parts of a box's own decoration that paint, as recorded in `BlockPaint.decoration` (Snapshot 8). */
export const BLOCK_DECORATIONS = [
  "background-color", "background-image", "border-bottom", "border-left", "border-right", "border-top",
  "box-shadow", "outline",
] as const;
export type BlockDecoration = (typeof BLOCK_DECORATIONS)[number];

/**
 * The subset of `ENV_IDS` that describes a missing capability of THIS BUILD rather than a
 * property of the document under test — and the reason the distinction is drawn in code.
 *
 * Exit 4 exists because a rule that could not look at a document must not be indistinguishable
 * from a rule that looked and found nothing. That argument is about the document: the
 * multi-column case that produced it had candidates the rule could not reach *in that document*,
 * and a different document would have been measured. Coverage is the right instrument, and exit
 * 4 the right signal.
 *
 * A capability the tool does not have is a different statement. The SVG ink passes are not
 * implemented in production. The research-only `svg/text-clipped` and
 * `svg/text-ink-collision` definitions use this reason in M3 validation projections; they are not
 * in the released rule registry. Keeping the distinction prevents a future integration from
 * charging a build capability gap to a user's document coverage.
 *
 * The list is deliberately short and enumerated here rather than derived from a naming pattern:
 * a new `env/` id must be argued into this set, not fall into it because of what it is called.
 *
 * `env/block-paint-unavailable` (0.12.0) is argued in: a snapshot written before Snapshot 8 has no
 * `BlockRecord.paint` because the build that measured it could not collect it. Whether a split
 * box's empty fragment is drawn is a fact the document has; that it is unknown is a fact about the
 * measuring build. Charged to coverage, every re-judged stored snapshot with one split empty
 * fragment would end in exit 4 under `--profile strict`.
 *
 * `env/text-comparison-unavailable` (0.13.0) is argued in for the rules that read the comparison: a
 * snapshot before Snapshot 9 has none because its build made none, and re-judging it must not put
 * a rule below its floor. On a live run the same reason still ends with exit 4, through the
 * document-level row of `DOCUMENT_DECLINE_ENV_IDS` and not through coverage.
 */
export const TOOL_CAPABILITY_ENV_IDS = [
  "env/pixel-oracle-unavailable", "env/block-paint-unavailable", "env/text-comparison-unavailable",
] as const;

/**
 * The subset of `ENV_IDS` that says the question does not arise for this target at all.
 *
 * `overflow: visible` on an SVG means its text is painted whether or not it leaves the viewport,
 * so `svg/text-overflows-viewport` has nothing to decide. That is not a measurement it failed to
 * take; it is a target that was never in its remit, like an SVG holding no text. Charging it to
 * coverage would make one such figure anywhere in a document drive an error rule below its floor
 * of 1 and end the run in `insufficient-coverage` — a verdict that reads as "your document could
 * not be fully judged" and would mean "one figure does not clip".
 *
 * Kept apart from `TOOL_CAPABILITY_ENV_IDS` on purpose. Both leave the coverage base and the two
 * reasons are not the same: one is a limit of this build, the other a property of the target. A
 * single list would let the first hide inside the second.
 */
export const NON_APPLICABLE_ENV_IDS = ["env/svg-overflow-visible"] as const;

/**
 * States of the measuring infrastructure. They appear only in `documents[].infrastructure[]`
 * and never carry an `env/` prefix — three of them were written with one by mistake once, and
 * a report that did so would not match its own schema.
 */
export const INFRA_EVENT_KINDS = [
  "empty-input",
  "renderer-missing",
  "font-load-failed",
  "pagination-aborted",
  "after-rendered-missing",
  "checker-crashed",
  "render-unstable",
  "document-not-quiescent",
  "injection-interference",
  "source-id-namespace-collision",
  "limit-exceeded",
  "mark-style-overridden",
  "mark-raster-diff",
  "renderer-not-terminated",
  "break-cause-undetermined",
  "pagedjs-version-unsupported",
  /**
   * An image resource could not be decoded, but its authored width/height attributes are positive
   * and exactly equal the rendered box.
   * The missing pixels are named because visual fidelity is reduced; layout measurement can
   * continue because the absent content cannot change the occupied box. Missing dimensions,
   * zero-size geometry or authored CSS that changes the box remain fatal.
   */
  "image-content-unavailable",
  /** The independent CDP layout-tree oracle matched; measured sample cardinality is retained. */
  "geometry-cross-check-passed",
  /**
   * The in-page probe and the browser's own layout tree disagree about where something is.
   *
   * Fatal, and it has to be: every number in the snapshot comes from the probe, so a probe whose
   * geometry does not match what CDP reads out of process is describing a document that does not
   * exist. No partial report is worth writing from that.
   */
  "geometry-cross-check-failed",
  "source-input-invalid",
  /** Authored print CSS is in a class where Paged.js may silently omit source text. */
  "source-layout-unsupported",
  "source-acquisition-failed",
  "source-producer-record-mismatch",
  /** The run stopped at an earlier document, so this input was never opened. */
  "document-not-attempted",
] as const;
export type InfraEventKind = (typeof INFRA_EVENT_KINDS)[number];

/**
 * The infrastructure kinds that do NOT make a run exit 3.
 *
 * Everything else about the measuring apparatus failing means the report cannot be trusted. These
 * entries mean something narrower and the contract says so in as many words: for the two mark
 * kinds, "the document is in order, only the binding is not" (§11.4.1). Losing the evidence for a
 * finding is not the same as being unable to measure the document. `break-cause-undetermined`
 * preserves the visible unknown cause but must not suppress the report (§9: uncertainty costs
 * nothing). A tool that exits 3
 * because a hostile stylesheet reached its own overlay would be unusable on exactly the documents
 * it exists for. `empty-input` is here because an empty document is a coverage question. A
 * fixed-size failed image is explicit too: its pixels are unavailable, but its box equals the
 * authored dimensions and the released rules inspect layout rather than the raster content of
 * `<img>`. The positive geometry event is evidence that a distinct CDP layout-tree oracle agreed;
 * it cannot make a finding disappear or turn a fatal neighbour non-fatal.
 *
 * The list is deliberately small and deliberately explicit: an infrastructure kind added later is
 * fatal unless someone decides otherwise, which is the safe default direction.
 */
export const NON_FATAL_INFRA_EVENT_KINDS = [
  "empty-input",
  "mark-style-overridden",
  "mark-raster-diff",
  "break-cause-undetermined",
  "image-content-unavailable",
  "geometry-cross-check-passed",
] as const satisfies readonly InfraEventKind[];

/** What laid the document out. Every report and snapshot names it in `layoutSource`. */
export const LAYOUT_ENGINES = ["pagedjs"] as const;
export type LayoutEngine = (typeof LAYOUT_ENGINES)[number];

/** Why a document has no text comparison (`TextComparison.reason`). */
export const TEXT_UNAVAILABLE_REASONS = [
  "no-pdf-reader",
  "reference-print-failed",
  "reference-geometry",
  "reference-incomplete",
  "text-changed",
  "resources-changed",
  "limit-exceeded",
  "reader-failed",
] as const;
export type TextUnavailableReason = (typeof TEXT_UNAVAILABLE_REASONS)[number];

/** Why text is left out of the comparison although the source has it (`TextComparison.excluded`). */
export const TEXT_EXCLUDED_REASONS = [
  "author-moved",
  "author-clipped",
  "author-ellipsis",
  "hidden-in-pages",
  "generated",
] as const;
export type TextExcludedReason = (typeof TEXT_EXCLUDED_REASONS)[number];

/** Fingerprint key types. */
export const KEY_TYPES = ["block", "page", "resource", "generated", "svg-text"] as const;
export type KeyType = (typeof KEY_TYPES)[number];

/** What an unmeasured item refers to. */
export const NOT_MEASURED_SCOPES = [
  "document",
  "page",
  "block",
  "svg",
  "svgText",
  "textRun",
  "resource",
] as const;
export type NotMeasuredScope = (typeof NOT_MEASURED_SCOPES)[number];

/**
 * What did the rasterising. One value only: the evidence path rasterises the produced PDF in
 * the browser that Paged.js needs anyway. `browser-screenshot` and `external` were removed
 * when the evidence binding moved into the print medium.
 */
export const RASTERIZERS = ["pdfjs-dist"] as const;
export type Rasterizer = (typeof RASTERIZERS)[number];

/** How the run was invoked. */
export const REPORT_MODES = ["live", "demo"] as const;
export type ReportMode = (typeof REPORT_MODES)[number];

/**
 * Where the measurements came from. `recorded snapshot fixture` is only permitted once a
 * snapshot has actually been recorded from a render — a report must not flatter its own
 * provenance.
 */
export const REPORT_SOURCES = [
  "rendered",
  "recorded snapshot fixture",
  "handwritten snapshot fixture",
] as const;
export type ReportSource = (typeof REPORT_SOURCES)[number];

/** Network mode. Separate from `Report.mode`; two fields named `mode` mean two enumerations. */
export const NETWORK_MODES = ["offline", "allowlist"] as const;
export type NetworkMode = (typeof NETWORK_MODES)[number];

/** What was rasterised. Always the produced PDF in v1. */
export const EVIDENCE_ORIGINS = ["pdf-raster"] as const;
export type EvidenceOrigin = (typeof EVIDENCE_ORIGINS)[number];

/**
 * From what the break cause was determined. Deliberately not called `source`: `Report.source`
 * means something else, and two fields of the same name with different meanings is the
 * collision this project punishes elsewhere.
 */
export const BREAK_CAUSE_DETERMINED_BY = [
  "pagedjs-break-attributes",
  "page-blank",
  "break-token",
  "document-boundary",
  "undetermined",
] as const;
export type BreakCauseDeterminedBy = (typeof BREAK_CAUSE_DETERMINED_BY)[number];

/** The cause of a page boundary. */
export const BREAK_CAUSE_KINDS = [
  "forced",
  "overflow",
  "parity",
  "document-start",
  "document-end",
  "unknown",
] as const;
export type BreakCauseKind = (typeof BREAK_CAUSE_KINDS)[number];

/** Where a break declaration won in the browser cascade. A hint, never normative. */
export const BREAK_CAUSE_CASCADE_HINTS = ["stylesheet", "inline", "none"] as const;
export type BreakCauseCascadeHint = (typeof BREAK_CAUSE_CASCADE_HINTS)[number];

/** Verdicts, one per document and one per run. */
export const RUN_VERDICTS = [
  "clean",
  "findings",
  "insufficient-coverage",
  "infrastructure",
  "usage",
] as const;
export type RunVerdict = (typeof RUN_VERDICTS)[number];

/** Severity. `info` is off by default. */
export const SEVERITIES = ["error", "warn", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];

/**
 * The gate threshold. `error` is the default: only two of the registered rules carry a named
 * proof source, and a tool that breaks a build on the other, self-declared uncalibrated
 * heuristics contradicts its own burden-of-proof rule.
 */
export const FAIL_ON_VALUES = ["error", "warn", "never"] as const;
export type FailOn = (typeof FAIL_ON_VALUES)[number];

/** Output formats. `json` is the truth; every other format is a lossy projection of it. */
export const OUTPUT_FORMATS = ["json", "sarif", "console", "html", "junit", "markdown", "agent", "github"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

/** Proof classes for `error`. `C` is defined but claimed by no v1 rule — no spike supports it. */
export const PROOF_SOURCES = ["A", "B", "C"] as const;
export type ProofSource = (typeof PROOF_SOURCES)[number];

/** Rule namespaces. `env/` is deliberately absent: those are diagnoses, not rules. */
export const RULE_NAMESPACES = ["layout", "svg", "type", "artifact", "figure"] as const;
export type RuleNamespace = (typeof RULE_NAMESPACES)[number];

/** Exit codes, paired with their verdicts. */
export const EXIT_CODE_BY_VERDICT: Readonly<Record<RunVerdict, 0 | 1 | 2 | 3 | 4>> = {
  clean: 0,
  findings: 1,
  usage: 2,
  infrastructure: 3,
  "insufficient-coverage": 4,
};

/**
 * Verdict precedence, strongest first. A run takes the strongest verdict of any document.
 *
 * `usage` first because an invalid invocation means the run was never validly configured.
 * `infrastructure` before `insufficient-coverage` because a broken renderer *causes* coverage
 * gaps — reporting 4 would send the reader into the document while the renderer is at fault.
 * `insufficient-coverage` before `findings` because otherwise the reader fixes the findings,
 * gets 0, and part of the corpus is still unjudged.
 */
export const VERDICT_PRECEDENCE: readonly RunVerdict[] = [
  "usage",
  "infrastructure",
  "insufficient-coverage",
  "findings",
  "clean",
];

/** Coverage floors by severity. `error` demands full coverage; see `maintainers/burden-of-proof.md`. */
export const COVERAGE_FLOOR_BY_SEVERITY: Readonly<Record<Severity, number>> = {
  error: 1.0,
  warn: 0.5,
  info: 0,
};

/**
 * The granularity of every geometry number in the snapshot: the collector stores box coordinates
 * rounded to two decimals. A single value therefore carries up to 0.005 px of rounding and a
 * difference of two up to 0.01 — which is what this constant is. It is read off the collector,
 * not chosen, and it is the resolution of the stored data rather than a tolerance: a rule may
 * refuse to call 0.01 px an overshoot without weakening a structural threshold, because 0.01 px
 * is not something these numbers can distinguish from zero.
 */
export const SNAPSHOT_ROUNDING_PX = 0.01;

/**
 * How far the glyph box of an SVG text (`SvgTextTarget.inkScreen`) can lie from the pixels it paints: the
 * resolution of the canvas measurement behind it. It is the largest deviation over the labels of the live
 * pixel test on macOS and Linux, rounded up to half a pixel, not a tolerance, and no option changes it.
 */
export const SVG_INK_RESOLUTION_PX = 0.5;

/** The one Paged.js version this release is measured against. Not a range — see `docs/`. */
export const SUPPORTED_PAGEDJS_VERSION = "0.4.3";
export const SUPPORTED_PDFJS_VERSION = "6.2.108";

/**
 * Report and snapshot evolve independently; a version stamp must not claim an unperformed
 * migration — and, in the other direction, a structure change must not travel under an unchanged
 * stamp. 5 adds the optional `Finding.remediation`. 6 adds `summary.exitReasons` and the optional
 * `evidence[].overlayCheck.unattributedDiffPx` and `baselineSelfDiffPx`, sets
 * `summary.gateTriggeredBy` whatever verdict decided, and drops the root `evaluations`, which was a
 * byte-identical copy of `documents[].evaluations`. 7 replaces `environment.pagedjsVersion` by
 * `environment.layoutSource` and adds the optional `documents[].textComparison`,
 * `coverage[].requested`, `config.effective.rules[].requested`, `config.documentRoot` and
 * `evaluations[].targetPainted`. Readers accept 4 to 7.
 */
export const REPORT_SCHEMA_VERSION = 7;
/**
 * Document report shapes this build can read. A 4 carries no `remediation`; a 4 or 5 carries the
 * root `evaluations` copy and no `exitReasons`, which readers derive from its documents.
 */
export const READABLE_REPORT_SCHEMA_VERSIONS: readonly number[] = [4, 5, 6, 7];
/**
 * Elements whose text is part of the source but never printed: the contents of a script, a style
 * sheet, a `<noscript>` (raw text while scripting is on, which it is under Paged.js), a
 * `<template>` (parse5 keeps it outside the tree, listed for completeness), a `<title>` and SVG
 * metadata (`<desc>`, `<metadata>`; an SVG `<title>` is the same tag). A text run inside one is
 * recorded as `excluded` with `excludeReason` `not-rendered:<tag>` (Snapshot 8), and the text rules
 * also exclude a run with such a tag among its `ancestorTags` themselves, so that a Snapshot 5–7
 * written before the exclusion existed gets it too (src/rules/type/shared-type.ts).
 * Measured before: an inline `<script>` in a chapter section made `type/straight-quotes` report
 * 33, 198 and 39 "occurrences" of JavaScript string quotes on three real chapters.
 */
export const NON_RENDERED_TEXT_TAGS: ReadonlySet<string> = new Set([
  "script", "style", "noscript", "template", "title", "desc", "metadata",
]);

/**
 * The measurement snapshot's own shape. 5 adds the required `BlockRecord.display`,
 * `BlockRecord.marginCopies`, `BlockRecord.float`, `BlockRecord.position`,
 * `BlockRecord.boundaryHyphen` and `TextLine.ownText`. 6 adds the optional authored figure
 * inventory and separately measured body fragments. 7 adds the table inventory. 8 adds the
 * optional `BlockRecord.paint` (decoration and ink elements per fragment); a block without it is
 * declined by the rules that need it. 8 also adds the optional `BlockRecord.painted` (the browser's
 * checkVisibility, opacity included); absent, a record's paint is unknown to the print witness
 * (src/rules/placement.ts), which then makes no copy of its element. 8 also adds the optional
 * `PageRecord.direction` (absent: `ltr`), `TextLine.outOfFlow` (absent: in flow) and
 * `BlockRecord.outOfFlowAncestor` (absent: none) with `BlockRecord.inFlowAnchor` (absent: unknown), which tell the print witness on which side of a
 * page its overflow column lies and which text and records are positioned where their author put
 * them; and the optional `TextLine.clipped`, `BlockRecord.clipped`, `SvgRecord.outOfFlowAncestor`
 * and `SvgRecord.clipped` (absent: none), which say what the author placed out of the flow or clipped
 * with an ancestor's overflow or clip-path. 8 also changes what `TextRun.excluded` covers: a run the page
 * did not print (inside a tag of NON_RENDERED_TEXT_TAGS, `excludeReason` `not-rendered:<tag>`, or
 * placed on hidden text, `not-rendered:not-printed`) is excluded; a 5–7 marks neither, and the text
 * rules apply the tag test to its `ancestorTags` themselves. 9 replaces `meta.pagedjsVersion` by the
 * required `meta.layoutSource` and adds the optional `Snapshot.textComparison`,
 * `SvgTextTarget.inkScreen`, `SvgRecord.clipScreen`, `PageFill.occupied`, `BreakCause.originRendered`
 * `TableIndex.tables[].unsupportedSpans`, `BlockRecord.clippedAway` and `SvgTextTarget.clipped`; absent, each is unknown. Readers retain 5: absent figure data stays unknown and
 * enabled figure rules decline it. Schemas before 5 are refused.
 */
export const SNAPSHOT_SCHEMA_VERSION = 9;
/** Old snapshots retain their old inventory limits; new rules decline absent figure data. */
export const READABLE_SNAPSHOT_SCHEMA_VERSIONS: readonly number[] = [5, 6, 7, 8, 9];

const asSet = <T extends string>(values: readonly T[]): ReadonlySet<string> => new Set(values);

/** Membership tests, used by the report validator and by the registry check. */
export const IS = {
  envId: asSet(ENV_IDS),
  layoutEngine: asSet(LAYOUT_ENGINES),
  textUnavailableReason: asSet(TEXT_UNAVAILABLE_REASONS),
  textExcludedReason: asSet(TEXT_EXCLUDED_REASONS),
  toolCapabilityEnvId: asSet(TOOL_CAPABILITY_ENV_IDS),
  nonApplicableEnvId: asSet(NON_APPLICABLE_ENV_IDS),
  infraEventKind: asSet(INFRA_EVENT_KINDS),
  nonFatalInfraEventKind: asSet(NON_FATAL_INFRA_EVENT_KINDS),
  keyType: asSet(KEY_TYPES),
  notMeasuredScope: asSet(NOT_MEASURED_SCOPES),
  rasterizer: asSet(RASTERIZERS),
  reportMode: asSet(REPORT_MODES),
  reportSource: asSet(REPORT_SOURCES),
  networkMode: asSet(NETWORK_MODES),
  evidenceOrigin: asSet(EVIDENCE_ORIGINS),
  breakCauseDeterminedBy: asSet(BREAK_CAUSE_DETERMINED_BY),
  breakCauseKind: asSet(BREAK_CAUSE_KINDS),
  breakCauseCascadeHint: asSet(BREAK_CAUSE_CASCADE_HINTS),
  runVerdict: asSet(RUN_VERDICTS),
  severity: asSet(SEVERITIES),
  failOn: asSet(FAIL_ON_VALUES),
  outputFormat: asSet(OUTPUT_FORMATS),
  proofSource: asSet(PROOF_SOURCES),
  ruleNamespace: asSet(RULE_NAMESPACES),
} as const;
