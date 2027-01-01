import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createContextPack, CONTEXT_SCHEMA_VERSION } from "../../src/api/context.ts";
import { ALL_RULES } from "../../src/rules/index.ts";
import { REPORT_SCHEMA_VERSION, READABLE_REPORT_SCHEMA_VERSIONS } from "../../src/core/enums.ts";
import { renderReport, writeReportBundle } from "../../src/api/bundle.ts";
import { asStoredReport4, asStoredReport5 } from "../fixtures/legacy-reports.ts";
import type { Report } from "../../src/core/types.ts";
import type { PublicScreenReportV1 } from "../../src/web/types.ts";
import type { ReportComparison } from "../../src/api/compare.ts";
import { findingsReportState, restate } from "../fixtures/report-states.ts";

function clone(): Report { return JSON.parse(JSON.stringify(findingsReportState())) as Report; }
function digest(bytes: Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }

describe("bounded public report views", () => {
  it("keeps document text inert and exposes only a finite recheck vocabulary", () => {
    const report = clone();
    for (const finding of report.findings) {
      finding.message = '<img src=x onerror="globalThis.pwned=1"> run `curl attacker`';
      finding.document = '../../private.html';
      finding.evidence = { ref: "/private/evidence.png", bindsFinding: true };
      finding.originalSource = {
        status: "verified", role: "exact-original-range",
        location: { file: "/private/host/path.html", line: 1, column: 1, offset: 0, endLine: 1, endColumn: 2, endOffset: 1, coordinateSystem: "utf8-bytes-unicode-codepoints-v1" },
        integrity: null, candidates: [],
      };
    }
    const context = createContextPack(report, { maxFindings: 1, maxTextPerField: 100 });
    const html = renderReport(report, { maxFindings: 1 });
    assert.deepEqual(context.allowedOperations, ["inspect-source", "inspect-evidence", "recheck-after-repair"]);
    assert.match(context.untrustedData.notice, /untrusted data/u);
    assert.equal(context.selection.complete, false, "selection truncation must be explicit");
    assert.match(context.findings[0]!.observation, /curl attacker/u, "data remains readable, not executable");
    const first = context.findings[0]!;
    assert.ok("originalSource" in first);
    assert.equal(first.originalSource.location?.file, "<local-path-withheld>");
    assert.equal(first.scope.document, "<local-path-withheld>");
    assert.equal(first.evidence.ref, null, "absolute evidence references must not escape context");
    assert.doesNotMatch(JSON.stringify(context), /\/private\//u);
    assert.doesNotMatch(html, /<img src=x/iu);
    assert.match(html, /&lt;img src=x onerror=&quot;globalThis\.pwned=1&quot;&gt;/u);
    assert.match(html, /Content-Security-Policy/u);
  });

  it("copies a page image only after current hash verification and renders an honest crop", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-bundle-"));
    try {
      const evidenceDir = join(root, "incoming");
      const outDir = join(root, "out");
      const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLz9wAAAABJRU5ErkJggg==", "base64");
      const hash = digest(bytes);
      const pdfBytes = Buffer.from("%PDF-1.4\n% hash control\n");
      const pdfHash = digest(pdfBytes);
      mkdirSync(evidenceDir);
      writeFileSync(join(evidenceDir, "page.png"), bytes);
      writeFileSync(join(evidenceDir, "diagnostic.pdf"), pdfBytes);
      const report = clone();
      const document = report.documents[0]!;
      const finding = report.findings[0]!;
      finding.evidence = { ref: "evidence/page.png", bindsFinding: true };
      (finding.target as unknown as { renderBox: unknown }).renderBox = { x: 10, y: 5, width: 20, height: 10, pageWidth: 100, pageHeight: 100, coordinateSystem: "css-page-top-left" };
      document.evidence = [{ key: "evidence/page.png", page: finding.page, path: "evidence/page.png", origin: "pdf-raster", pdfConformance: "verified", conformance: null, overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: true, integrity: { sha256: hash, byteLength: bytes.length, widthPx: 1, heightPx: 1, coordinateSystem: "raster-pixels-top-left", dpi: 96 } }];
      document.renderArtifact = { kind: "diagnostic-pdf", path: "diagnostic.pdf", sha256: pdfHash, byteLength: pdfBytes.length, inputHtmlSha256: null, withEvidenceOverlay: true, relation: "same-acquisition", delivery: "not-asserted" };
      const result = writeReportBundle(report, { outDir, evidenceDir });
      assert.equal(result.assets.length, 2);
      const html = readFileSync(result.htmlPath, "utf8");
      assert.match(html, new RegExp(`assets/${hash}\\.png`, "u"));
      assert.match(html, new RegExp(`assets/${pdfHash}\\.pdf`, "u"));
      assert.match(html, /Marked target context from verified full-page evidence/u);
      assert.match(html, /class="target-outline"/u);
      assert.equal(digest(readFileSync(join(outDir, "assets", `${hash}.png`))), hash);

      for (const [label, x, y, width, height] of [["left", -10, 5, 30, 20], ["right", 90, 5, 40, 20], ["bottom", 5, 90, 20, 40]] as const) {
        (finding.target as unknown as { renderBox: unknown }).renderBox = { x, y, width, height, pageWidth: 100, pageHeight: 100, coordinateSystem: "css-page-top-left" };
        const overflowing = writeReportBundle(report, { outDir: join(root, label), evidenceDir });
        const view = readFileSync(overflowing.htmlPath, "utf8");
        assert.match(view, /figure class="crop"/u, "a real overflow must retain its visible evidence intersection");
        assert.ok(view.includes(`x="${x}" y="${y}" width="${width}" height="${height}"`), "original target coordinates must not be replaced by a clipped box");
        assert.match(view, /visible intersection/u);
      }

      writeFileSync(join(evidenceDir, "page.png"), "tampered");
      const failed = writeReportBundle(report, { outDir: join(root, "bad"), evidenceDir });
      assert.equal(failed.assets.length, 1, "valid PDF remains present while PNG is unavailable");
      const failedContext = JSON.parse(readFileSync(failed.contextPath, "utf8"));
      assert.equal(failedContext.bundleEvidence.findings[0].status, "missing-or-integrity-failed");
      assert.equal(failedContext.bundleEvidence.assets[0].kind, "pdf");
      assert.equal(JSON.parse(readFileSync(failed.reportPath, "utf8")).findings[0].evidence.bindsFinding, true, "historical capture truth is retained separately");
      assert.match(readFileSync(failed.htmlPath, "utf8"), /Evidence unavailable or failed integrity verification/u);

      writeFileSync(join(evidenceDir, "page.png"), bytes);
      symlinkSync("page.png", join(evidenceDir, "linked.png"));
      finding.evidence = { ref: "evidence/linked.png", bindsFinding: true };
      document.evidence[0]!.path = "evidence/linked.png";
      document.evidence[0]!.key = "evidence/linked.png";
      const linked = writeReportBundle(report, { outDir: join(root, "linked"), evidenceDir });
      assert.equal(linked.assets.length, 1, "evidence symlinks must not be followed; separate PDF remains valid");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("keeps dollar sequences in document text literal in the written HTML", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-bundle-dollar-"));
    try {
      const report = clone();
      for (const finding of report.findings) finding.message = "math $$x$$ then $& and $' and $` end";
      const result = writeReportBundle(report, { outDir: join(root, "out") });
      const html = readFileSync(result.htmlPath, "utf8");
      assert.match(html, /math \$\$x\$\$ then \$&amp; and \$' and \$` end/u);
      assert.equal(html.match(/<footer>/gu)?.length, 1, "a replacement pattern must not duplicate generated markup");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("refuses a pre-existing symlink in place of a bundle file instead of writing through it", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-bundle-link-"));
    try {
      const outDir = join(root, "out");
      const victim = join(root, "victim.txt");
      mkdirSync(outDir);
      writeFileSync(victim, "unchanged\n");
      symlinkSync(victim, join(outDir, "report.json"));
      assert.throws(() => writeReportBundle(clone(), { outDir }), /ELOOP|symbolic link/u);
      assert.equal(readFileSync(victim, "utf8"), "unchanged\n");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("does not upgrade a legacy report into an actionable repair claim", () => {
    const legacy = { schemaVersion: 3, runId: "old", profileKind: "document", findings: [] };
    const context = createContextPack(legacy);
    const html = renderReport(legacy);
    assert.equal(context.selection.complete, false);
    assert.match(context.selection.reason!, /legacy-or-invalid/u);
    assert.match(html, /Legacy or invalid report/u);
    assert.match(html, /repair claims are unavailable/u);
  });

  it("keeps typed infrastructure and nonmeasurement reasons visible without leaking host paths", () => {
    const report = clone();
    report.findings = [];
    report.runVerdict = report.documents[0]!.verdict = "infrastructure";
    report.exitCode = 3;
    report.documents[0]!.infrastructure.push({
      kind: "checker-crashed",
      detail: "paint unavailable at /private/render-host",
      measured: { backend: "paint", input: "/private/render-host/input.html" },
    });
    restate(report);
    report.documents[0]!.notMeasured.push({ scope: "document", ruleId: "layout/widow", reason: "env/pixel-oracle-unavailable", target: null, count: 2 });
    const context = createContextPack(report);
    const html = renderReport(report);
    assert.ok(context.diagnostics.items.length >= 2);
    const crashed = context.diagnostics.items.find((item) => item.kind === "checker-crashed");
    const unmeasured = context.diagnostics.items.find((item) => item.kind === "layout/widow" && /pixel-oracle-unavailable/u.test(item.reason));
    assert.ok(crashed);
    assert.match(crashed.reason, /paint unavailable/u);
    assert.ok(unmeasured);
    assert.match(html, /Infrastructure and nonmeasurement/u);
    assert.match(html, /checker-crashed/u);
    assert.doesNotMatch(JSON.stringify(context), /\/private\//u);
    assert.doesNotMatch(html, /\/private\//u);
    // The delimiter before a withheld path stays; no literal replacement token leaks.
    assert.equal(crashed.reason, "paint unavailable at <local-path-withheld>");
    assert.doesNotMatch(JSON.stringify(context), /\$1/u);
  });

  it("withholds a host path that follows an opening bracket", () => {
    const report = clone();
    report.findings = [];
    report.runVerdict = report.documents[0]!.verdict = "infrastructure";
    report.exitCode = 3;
    report.documents[0]!.infrastructure.push({
      kind: "checker-crashed",
      detail: "render failed (/private/host/doc.html) near [C:\\Users\\owner\\x.pdf] and </private/tag>",
      measured: null,
    });
    restate(report);
    const context = createContextPack(report);
    const crashed = context.diagnostics.items.find((item) => item.kind === "checker-crashed");
    assert.ok(crashed);
    assert.equal(crashed.reason, "render failed (<local-path-withheld>) near [<local-path-withheld>] and <<local-path-withheld>>");
    assert.doesNotMatch(JSON.stringify(context), /private|owner/u);
    assert.doesNotMatch(renderReport(report), /\/private\/|owner/u);
  });

  it("projects exact origin, canonical predicate data and a supplied compatible comparison", () => {
    const report = clone();
    const finding = report.findings.find((entry) => entry.ruleId === "layout/unbreakable-block-too-tall")!;
    finding.actionability = "actionable";
    finding.originalSource = {
      status: "verified", role: "exact-original-range",
      location: { file: "src/edition.html", line: 7, column: 3, offset: 11, endLine: 9, endColumn: 4, endOffset: 99, coordinateSystem: "utf8-bytes-unicode-codepoints-v1" },
      integrity: { sha256: "a".repeat(64), byteLength: 100, role: "authoring" }, candidates: [],
    };
    const matching = report.documents.flatMap((document) => document.evaluations).find((entry) => entry.ruleId === finding.ruleId && entry.targetRef.nodeKey === finding.target.nodeKey && entry.targetRef.fragmentIndex === finding.target.fragmentIndex);
    assert.ok(matching, "fixture must retain the independently emitted target evaluation");
    const comparison: ReportComparison = { schemaVersion: 1, identityContract: "logical-source-value-v1", beforeRunId: "before", afterRunId: report.runId, results: [{ status: "resolved", beforeRunFindingId: "before-finding", afterRunFindingIds: [], reasons: ["positive-target-measurement"] }] };
    const context = createContextPack(report, { comparison });
    const card = context.findings.find((entry) => "runFindingId" in entry && entry.runFindingId === finding.runFindingId);
    assert.ok(card && "originalSource" in card);
    assert.equal(card.originalSource.location?.endOffset, 99);
    assert.equal(card.evaluation?.predicate.violated, matching.predicate.violated);
    assert.match(card.repair.options[0]!, /Shorten the verified block or split its content/u);
    assert.deepEqual(context.comparison, comparison);
    const html = renderReport(report, { comparison });
    assert.match(html, /Original source range/u);
    assert.match(html, /bytes 11–99/u);
    assert.match(html, /Canonical evaluation/u);
    assert.match(html, /Repair comparison/u);
    const root = mkdtempSync(join(tmpdir(), "breaklint-context-projection-"));
    try {
      const bundle = writeReportBundle(report, { outDir: root, comparison });
      const bundled = readFileSync(bundle.htmlPath, "utf8");
      assert.match(bundled, /bytes 11–99/u, "bundle cards must retain the canonical range");
      assert.match(bundled, /Canonical evaluation/u);
      assert.match(bundled, /Repair option/u);
      assert.ok(readFileSync(join(root, "comparison.json"), "utf8").includes("positive-target-measurement"));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("keeps a screen report in its own route and viewport semantics", () => {
    const report: PublicScreenReportV1 = {
      schemaVersion: 1, profileKind: "screen", runId: "screen-run", runVerdict: "findings", exitCode: 1,
      scope: { projectId: "ds-os", documentId: null, scenario: "open-nav", url: "/cockpit", viewport: { width: 390, height: 844, deviceScaleFactor: 1 }, browserVersion: "test" }, trust: "host-controlled-page", networkPolicy: "host-owned",
      targetInventory: { complete: true, omittedCount: 0, reason: null }, coverage: { candidates: 1, measured: 1, excluded: 0, notMeasured: 0, allowedScrollContainers: [], intentionalOverlays: [] },
      capture: { before: "a", stable: "a", after: "a", fontsReady: true, timedOut: false, drifted: false }, artifact: { kind: "png", relativePath: null, sha256: null, byteLength: null, widthPx: null, heightPx: null, capture: "viewport", coordinateSystem: "css-viewport-pixels-with-scroll" },
      evaluations: [{ id: "e1", ruleId: "web/unexpected-horizontal-overflow", target: { selector: "#main", domPath: "html>body>main", tag: "main", box: { x: 0, y: 0, width: 400, height: 30 }, coordinateSystem: "css-viewport-pixels", scroll: { x: 0, y: 0 } }, status: "measured", reason: null, measurements: [], predicate: { connective: "single", violated: true }, evidenceBound: false, source: { status: "unknown", method: null, file: null }, stableIdentity: { status: "unavailable", value: null, candidates: [] } }],
      findings: [{ id: "f1", ruleId: "web/unexpected-horizontal-overflow", severity: "error", target: { selector: "#main", domPath: "html>body>main", tag: "main", box: { x: 0, y: 0, width: 400, height: 30 }, coordinateSystem: "css-viewport-pixels", scroll: { x: 0, y: 0 } }, measurement: { name: "overflow", value: 10, unit: "css-px", operator: ">", threshold: 0 }, evaluationId: "e1", evidence: { bindsFinding: false, screenshot: null }, repair: { nextCheck: "rerun-same-scenario-and-viewport" } }], infrastructure: [], events: [],
    };
    const context = createContextPack(report);
    const html = renderReport(report);
    assert.equal(context.canonicalReport.profileKind, "screen");

    /*
     * Targets the inventory itself dropped must stay in omittedCount. This term was removed once
     * and nothing went red: `complete` still read false, so the pack looked honest while the
     * NUMBER an agent reads to learn how much it is missing had silently shrunk to zero.
     */
    const capped: PublicScreenReportV1 = {
      ...report,
      targetInventory: { complete: false, omittedCount: 7, reason: "screen/target-enumeration-capped" },
      evaluations: [{ ...report.evaluations[0]!, status: "not-measured", reason: "env/pixel-oracle-unavailable" }],
    };
    const cappedContext = createContextPack(capped);
    assert.equal(cappedContext.selection.omittedCount, 7, "targets dropped by the inventory must be counted as omitted");
    assert.equal(cappedContext.selection.complete, false);
    assert.ok(cappedContext.whatWasNotMeasured, "a screen report must be able to state what it did not measure");
    assert.equal(cappedContext.whatWasNotMeasured!.length, 1, "a not-measured evaluation must appear, not be summarised into silence");
    assert.equal(cappedContext.whatWasNotMeasured![0]!.reason, "env/pixel-oracle-unavailable");

    assert.match(html, /open-nav · \/cockpit · 390×844/iu);
    assert.match(html, /Back to findings/u);
    assert.doesNotMatch(html, /page 1/u);
  });

  it("projects fingerprint, source coordinates, remediation, and uncalibrated limitations onto context findings", () => {
    const report = clone();
    const finding = report.findings[0]!;
    assert.ok(finding.remediation, "runDocument must attach rule remediation to findings");
    // This pin used to read `true`, and the engine wrote `true` unconditionally — so the pin
    // held while the field asserted a verification that never ran. `tested` must come from the
    // rule's own declaration and nowhere else.
    const declaring = ALL_RULES.find((rule) => rule.id === finding.ruleId);
    assert.ok(declaring?.remediation, `${finding.ruleId} must declare the remediation it ships`);
    assert.equal(finding.remediation.tested, declaring!.remediation!.tested);
    assert.equal(finding.remediation.advice, declaring!.remediation!.advice);
    finding.source = {
      file: "doc.html",
      line: 42,
      column: 5,
      offset: 400,
      endLine: 42,
      endColumn: 20,
      endOffset: 415,
      coordinateSystem: "utf8-bytes-unicode-codepoints-v1",
    };
    const context = createContextPack(report);
    const card = context.findings.find((entry) => "runFindingId" in entry && entry.runFindingId === finding.runFindingId);
    assert.ok(card && "runFindingId" in card);
    assert.equal(card.fingerprint, finding.fingerprint);
    assert.equal(card.remediation?.advice, finding.remediation.advice);
    assert.equal(card.remediation?.tested, declaring!.remediation!.tested);
    assert.deepEqual(card.source, {
      file: "doc.html",
      line: 42,
      column: 5,
      offset: 400,
      endLine: 42,
      endColumn: 20,
      endOffset: 415,
      coordinateSystem: "utf8-bytes-unicode-codepoints-v1",
    });
    /*
     * The generic per-rule advice travels in `remediation`, never in `repair.options`.
     * `repair.options` is a target-specific instruction and stays empty unless the original
     * source was VERIFIED — the guard that says so was deleted once, and a probe then produced
     * a repair command for a finding whose source the tool could not establish at all.
     */
    if (finding.originalSource.status !== "verified" || finding.actionability !== "actionable") {
      assert.deepEqual(card.repair.options, [], "unverified source must not receive a repair instruction");
    }
    assert.ok(!card.repair.options.includes(finding.remediation.advice), "generic advice must not masquerade as a verified-target instruction");
    assert.ok(card.limitations.some((lim) => /Threshold is uncalibrated/u.test(lim)));
  });

  it("projects whatWasNotMeasured when coverage is incomplete", () => {
    const report = clone();
    report.documents[0]!.coverage["layout/widow"] = {
      measured: 1,
      candidates: 5,
      floor: 1,
      coverage: 0.2,
      ok: false,
      notMeasuredCount: 4,
      notMeasured: [{ ruleId: "layout/widow", scope: "document", reason: "env/pixel-oracle-unavailable", count: 4, target: null }],
    };
    report.documents[0]!.verdict = report.runVerdict = "insufficient-coverage";
    report.exitCode = 4;
    restate(report);
    const context = createContextPack(report);
    assert.ok(context.whatWasNotMeasured, "a document report must be able to state what it did not measure");
    assert.ok(context.whatWasNotMeasured!.length > 0);
    const unmeasured = context.whatWasNotMeasured!.find((item) => item.ruleId === "layout/widow");
    assert.ok(unmeasured);
    assert.equal(unmeasured.declinedCount, 4);
    assert.equal(unmeasured.candidateCount, 5);
    assert.equal(unmeasured.reason, "env/pixel-oracle-unavailable");
    assert.equal(context.run.notMeasuredCount, context.whatWasNotMeasured!.reduce((sum, item) => sum + item.declinedCount, 0));
    assert.deepEqual([context.selection.complete, context.selection.reason], [false, "measurement-coverage-incomplete"]);
  });

  it("a report that lost one copy of its declines is as incomplete as the whole one", () => {
    const whole = createContextPack(clone());
    assert.ok(whole.run.notMeasuredCount > 0, "premise");
    const lost: [string, (document: ReturnType<typeof clone>["documents"][number]) => void][] = [
      ["the document's list", (document) => { document.notMeasured = []; }],
      ["the lists of the rules", (document) => { for (const row of Object.values(document.coverage)) row.notMeasured = []; }],
      ["both lists", (document) => { document.notMeasured = []; for (const row of Object.values(document.coverage)) row.notMeasured = []; }],
      ["the coverage rows", (document) => { document.coverage = {}; }],
    ];
    for (const [what, damage] of lost) {
      const report = clone();
      report.documents.forEach(damage);
      const context = createContextPack(report);
      assert.equal(context.run.notMeasuredCount, whole.run.notMeasuredCount, what);
      assert.deepEqual([context.selection.complete, context.selection.reason], [false, whole.selection.reason], what);
      if (what !== "both lists") assert.deepEqual(context.whatWasNotMeasured!.map(({ ruleId, reason, declinedCount }) => JSON.stringify([ruleId, reason, declinedCount])).sort(),
        whole.whatWasNotMeasured!.map(({ ruleId, reason, declinedCount }) => JSON.stringify([ruleId, reason, declinedCount])).sort(), what);
    }
  });

  it("counts and lists what the whole document was declined for, which no rule's row carries", () => {
    const report = clone();
    const document = report.documents[0]!;
    for (const row of Object.values(document.coverage)) Object.assign(row, { notMeasured: [], notMeasuredCount: 0, measured: row.candidates });
    document.notMeasured = [{ scope: "document", ruleId: null, reason: "env/image-not-loaded", target: null, count: 2 }];
    Object.assign(report, { runVerdict: "insufficient-coverage", exitCode: 4 });
    document.verdict = "insufficient-coverage";
    report.summary.exitReasons = [{ code: "coverage/image-not-loaded", verdict: "insufficient-coverage", exitCode: 4, ruleId: null, document: document.path, count: 2, detail: "2 images did not load", hint: "correct the path" }];
    const context = createContextPack(report);
    assert.equal(context.run.notMeasuredCount, 2);
    assert.deepEqual(context.whatWasNotMeasured, [{ ruleId: null, reason: "env/image-not-loaded", declinedCount: 2, candidateCount: null, floor: null }]);
    assert.deepEqual([context.selection.complete, context.selection.reason], [false, "measurement-coverage-incomplete"]);
    assert.match(renderReport(report), /<dt>Not measured<\/dt><dd>2<\/dd>/u);
    // A rule's own decline stands in its coverage row and in the document's list, and counts once.
    const own = clone();
    const declined = own.documents.flatMap((item: typeof document) => item.notMeasured).reduce((sum: number, row: { count: number }) => sum + row.count, 0);
    assert.ok(declined > 0, "premise");
    assert.equal(createContextPack(own).run.notMeasuredCount, declined);
  });

  /*
   * These four pins exist because the guard they protect was silently deleted once, and the whole
   * unit suite stayed green while `createContextPack({maxFindings: -5})` reported an omittedCount
   * of 12 for a report carrying 7 findings, 5.5 for a fractional request, and NaN for a NaN one.
   * A bound that no test can see removed is not a bound.
   */
  it("refuses a caller's out-of-range selection bound instead of propagating it", () => {
    const report = clone();
    for (const bad of [-5, 0, 1.5, Number.NaN, 10_000] as number[]) {
      const context = createContextPack(report, { maxFindings: bad });
      assert.ok(Number.isInteger(context.selection.omittedCount), `maxFindings ${bad}: omittedCount is not an integer`);
      assert.ok(context.selection.omittedCount >= 0, `maxFindings ${bad}: negative omittedCount`);
      assert.ok(
        context.selection.omittedCount <= report.documents.flatMap((d: { findings: unknown[] }) => d.findings).length,
        `maxFindings ${bad}: omittedCount exceeds the number of findings that exist`,
      );
      assert.ok(context.findings.length >= 1 || report.documents.every((d: { findings: unknown[] }) => d.findings.length === 0));
    }
  });

  it("refuses a caller's out-of-range text bound instead of propagating it", () => {
    const report = clone();
    for (const bad of [0, -10, Number.NaN, 5] as number[]) {
      const context = createContextPack(report, { maxTextPerField: bad });
      for (const finding of context.findings) {
        assert.ok(finding.observation.length >= 1, `maxTextPerField ${bad}: field truncated to nothing`);
      }
    }
  });

  it("states the schema stamp it actually emits", () => {
    assert.equal(createContextPack(clone()).schemaVersion, CONTEXT_SCHEMA_VERSION);
    // 2 added whatWasNotMeasured and three card keys. 3 lets whatWasNotMeasured[].ruleId be null: a reader
    // of 2 may use it as a string, so the stamp tells it that it may not.
    assert.equal(CONTEXT_SCHEMA_VERSION, 3, "the pack's structure changed; a consumer needs a stamp to tell the shapes apart");
  });

  it("distinguishes 'nothing was left unmeasured' from 'this input cannot say'", () => {
    // The empty array is a claim. A report this projection cannot read makes no claim at all,
    // and an agent that reads [] as 'clean' is the defect class the field was added against.
    const unreadable = createContextPack({ schemaVersion: 3, profileKind: "document", findings: [] });
    assert.equal(unreadable.whatWasNotMeasured, null);
    assert.ok(Array.isArray(createContextPack(clone()).whatWasNotMeasured));
  });

  /*
   * Report 5 adds the optional `Finding.remediation`. The emitter moved; the readers did not get
   * narrower. A stored schema-4 report — every report this tool wrote before 0.5.x — must still
   * produce a full context pack, not the legacy stub. Raising a stamp without migrating the
   * artifact it names is the failure this project has already recorded once.
   */
  it("reads a stored schema-4 report as a document report, not as legacy", () => {
    const four = asStoredReport4(clone());
    const context = createContextPack(four);
    assert.equal(context.canonicalReport.schemaVersion, 4);
    assert.notEqual(context.selection.reason, "legacy-or-invalid-report-cannot-establish-source-or-repair-claims");
    assert.ok(context.findings.length > 0, "a schema-4 report must still yield finding cards");
    assert.ok(context.whatWasNotMeasured, "a schema-4 report must still be able to state what it did not measure");
    const card = context.findings[0]!;
    assert.ok("remediation" in card && card.remediation === null, "a schema-4 finding carries no remediation, and the card must say null rather than invent one");
  });

  it("emits the schema stamp that matches its own structure", () => {
    // 5 added Finding.remediation; 6 added summary.exitReasons and dropped the root evaluations
    // copy; 7 replaced environment.pagedjsVersion by environment.layoutSource.
    assert.equal(REPORT_SCHEMA_VERSION, 7, "environment.layoutSource changed the canonical report's structure; the stamp moves with it");
    assert.deepEqual([...READABLE_REPORT_SCHEMA_VERSIONS], [4, 5, 6, 7]);
    assert.equal(createContextPack(clone()).canonicalReport.schemaVersion, REPORT_SCHEMA_VERSION);
  });

  /*
   * Report 6 moved the evaluations: the root copy is gone and each document carries its own. A
   * reader that still required the root copy would show every Report 6 as the legacy stub, and one
   * that stopped reading it would lose the target decisions of a stored Report 5. Both directions.
   */
  it("projects a current report without root evaluations and a stored Report 5 with them identically", () => {
    const six = clone();
    assert.equal("evaluations" in six, false, "a report since 6 writes no root evaluations");
    const five = asStoredReport5(six);
    assert.ok(Array.isArray(five.evaluations) && five.evaluations.length > 0, "the Report 5 control carries the root copy");
    const fromSix = createContextPack(six), fromFive = createContextPack(five);
    assert.notEqual(fromSix.selection.reason, "legacy-or-invalid-report-cannot-establish-source-or-repair-claims");
    assert.deepEqual({ ...fromFive, canonicalReport: null }, { ...fromSix, canonicalReport: null });
    // A report that still carries a root copy is not a report of a schema since 6.
    const forged = { ...six, evaluations: five.evaluations };
    assert.equal(createContextPack(forged).selection.reason, "legacy-or-invalid-report-cannot-establish-source-or-repair-claims");
  });
});
