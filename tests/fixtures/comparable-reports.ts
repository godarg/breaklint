import { createHash } from "node:crypto";

import { targetEvaluation } from "../../src/rules/shared.ts";
import type { DocumentReport, Finding, Report, StableTargetIdentity, TargetEvaluation } from "../../src/core/types.ts";
import { demoReport } from "./exit-reason-reports.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const RULE = "layout/unbreakable-block-too-tall";

/** `id`: a unique identity, the value of which it decides. `text`: what the fingerprint is made of; without `id` the finding is a page's. */
export type FindingSpec = { id?: string; text: string; ambiguous?: true };

export function identityOf(id: string): StableTargetIdentity {
  return { status: "unique", value: hash(id), candidates: [hash(id)], identityContract: "logical-source-value-v1", canonicalization: "canonical-node-v1",
    authorAnchorSha256: hash(`anchor ${id}`), semanticSha256: hash(`semantic ${id}`) };
}

/**
 * A report with everything `compare` needs to match its findings (scope, revision, fonts, resources,
 * inventory, geometry check), without a browser. Two of them differ only in run id and findings.
 */
export function comparableReport(runId: string, findings: readonly FindingSpec[], browserVersion = "Chrome/152.0.0.0"): Report {
  const report = demoReport();
  const seed = report.findings.find((finding) => finding.ruleId === RULE)!;
  const font = hash("font");
  const files = [{ file: "fixture.ttf", sha256: font, byteLength: 1, role: "asset" as const }, { file: "source.html", sha256: hash("source"), byteLength: 1, role: "authoring" as const }];
  const made = findings.map((spec, index): Finding => ({
    ...structuredClone(seed), runFindingId: `${runId}:${index}`, ruleId: spec.id === undefined && !spec.ambiguous ? "layout/half-empty-page" : RULE,
    fingerprint: hash(spec.text), target: { ...structuredClone(seed.target), keyType: spec.id === undefined && !spec.ambiguous ? "page" : "block" },
    stableIdentity: spec.id !== undefined ? identityOf(spec.id) : { status: spec.ambiguous ? "ambiguous" : "unavailable", value: null, candidates: [] },
  }));
  const gating = made.some((finding) => finding.severity === "error");
  const document: DocumentReport = {
    ...report.documents[0]!, path: "print.html", verdict: gating ? "findings" : "clean", exitReason: null, findings: made, evaluations: [], notMeasured: [],
    coverage: Object.fromEntries(Object.entries(report.documents[0]!.coverage).map(([id, row]) => [id, { ...row, ok: true }])),
    infrastructure: [{ kind: "geometry-cross-check-passed", detail: "fixture", measured: null }],
    comparisonScope: { projectId: hash("project"), documentId: hash("document"), scenario: "document-print" },
    targetInventory: { complete: true, omittedCount: 0, reason: null },
    evidenceCoverage: { required: false, expectedPages: 1, writtenPages: 0, boundPages: 0, status: "not-requested", reason: null },
    fontIdentity: { status: "verified", complete: true, fonts: [{ resource: `inline-font:${font}`, sha256: font }], actualFamilies: ["Fixture"], method: "captured-css-fonts-and-cdp-custom-glyphs-v1", reason: null },
    inputIdentity: { html: hash("html"), resources: [], resourcesHash: hash("none"), browserVersion, platform: "test", fontFamilies: ["Fixture"], systemFontIds: [], redirects: [] },
    revision: { status: "verified", adapter: "host-local-git-v1", repositoryId: hash("repository"), projectId: hash("project"), head: "a".repeat(40), tree: "b".repeat(40),
      workingTreeSha256: hash("tree"), capturedSourcesSha256: hash(JSON.stringify(files)), codeSha256: hash("code"), optionsSha256: hash("options"), observedAt: new Date(0).toISOString() },
    sourceBinding: { files, input: { identityStatus: "verified", rawBytesSha256: hash("html"), byteLength: 1, encoding: "utf-8", complete: true },
      provenance: { binding: "producer-bound", copyIntegrity: "verified", producerId: "fixture", receiptHash: hash("receipt"), codeSha256: hash("code"), optionsSha256: hash("options"), diagnostics: [] } },
  };
  return {
    ...report, runId, documents: [document], findings: made, environment: { ...report.environment, browserVersion },
    runVerdict: gating ? "findings" : "clean", exitCode: gating ? 1 : 0,
    summary: { ...report.summary, gateTriggeredBy: gating ? "error" : null, exitReasons: gating ? report.summary.exitReasons!.filter((reason) => reason.verdict === "findings") : [] },
  };
}

/** The evaluation of a target `comparableReport` can carry a finding for: a block 100 px tall on its page unless told otherwise. */
export function evaluationOf(id: string, over: Partial<TargetEvaluation> = {}, height = 100): TargetEvaluation {
  return {
    ...targetEvaluation({ ruleId: RULE, keyType: "block", nodeKey: "bl:target", sid: "s1", boxScreen: { x: 40, y: 40, width: 700, height }, status: "measured",
      measurements: [{ name: "block-height", value: height, unit: "px", operator: ">", threshold: 1000 }], violated: height > 1000 }),
    stableIdentity: identityOf(id), ...over,
  };
}
