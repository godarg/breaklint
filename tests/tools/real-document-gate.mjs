#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const MANIFEST_PATH = resolve(argument("--manifest") ?? join(ROOT, "corpus/public/robustness-v1/manifest.json"));
const MANIFEST_ROOT = dirname(MANIFEST_PATH);
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
assert.equal(manifest.contractVersion, "robustness-corpus-v1");
assert.equal(manifest.calibrationEvidenceEligible, false, "robustness evidence is not calibration evidence");
assert.equal(manifest.externalTrustRootClaimed, false, "the robustness corpus is not an external trust root");
assert.equal(manifest.documents?.length, 3, "the robustness manifest must bind all three corpus documents");
assert.deepEqual(
  new Set(manifest.documents.map((item) => item.sourceClass)),
  new Set(["public-domain-third-party", "public-first-party", "first-party-written-for-this-gate"]),
  "the gate needs a third-party breadth artifact, an incomplete first-party page and a complete one with its files",
);
const CASES = manifest.documents.map((item) => ({
  ...item,
  document: resolve(MANIFEST_ROOT, item.artifact),
  evidence: resolve(MANIFEST_ROOT, item.sourceEvidence),
}));

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

const cli = resolve(argument("--cli") ?? join(ROOT, "dist/cli/index.js"));
const cwdArgument = argument("--cwd");
assert.ok(process.argv.includes("--cwd"), "--cwd is required; the CLI must not inherit this gate's checkout");
assert.ok(cwdArgument && !cwdArgument.startsWith("--"), "--cwd requires an explicit directory");
const cliCwd = resolve(cwdArgument);
assert.ok(existsSync(cliCwd) && statSync(cliCwd).isDirectory(), `CLI cwd is not a directory: ${cliCwd}`);
// Bind the admitted bytes and their rights/privacy review before Chrome starts. The external
// case is the actual breadth gate; one first-party case is a page saved without the stylesheet and
// scripts of its website, which must be refused; the other has all its files and is judged.
for (const corpusCase of CASES) {
  const evidence = JSON.parse(readFileSync(corpusCase.evidence, "utf8"));
  assert.equal(sha256(corpusCase.document), corpusCase.sha256, `${corpusCase.id}: admitted bytes drifted`);
  for (const file of corpusCase.files ?? []) {
    const path = resolve(MANIFEST_ROOT, corpusCase.root, file.path);
    assert.ok(existsSync(path), `${corpusCase.id}: ${file.path} is missing`);
    assert.equal(sha256(path), file.sha256, `${corpusCase.id}: ${file.path} drifted`);
  }
  assert.equal(evidence.frozenArtifact.sha256, corpusCase.sha256);
  assert.equal(evidence.frozenArtifact.mediaType, "text/html");
  assert.equal(evidence.sourceClass, corpusCase.sourceClass);
  assert.equal(evidence.rightsBasis, corpusCase.rightsBasis);
  assert.equal(evidence.privacyReview.decision, "eligible");
  assert.equal(evidence.calibrationEvidenceEligible, false, "robustness evidence is not calibration evidence");
  // Not a failure of the document, and not to be overlooked either.
  if (evidence.openConfirmation) process.stdout.write(`real-document gate: ${corpusCase.id}; OPEN: ${evidence.openConfirmation}\n`);
}

const temporary = mkdtempSync(join(tmpdir(), "breaklint-real-document-gate-"));
try {
  for (const corpusCase of CASES) {
    const reportPath = join(temporary, `${corpusCase.id}.json`);
    const run = spawnSync(process.execPath, [
      cli,
      "--format",
      "json",
      "--out",
      reportPath,
      ...(corpusCase.root === undefined ? [] : ["--root", resolve(MANIFEST_ROOT, corpusCase.root)]),
      corpusCase.document,
    ], {
      // A packed consumer resolves optional peers from its own project, not from this checkout.
      // The v0.3.0 release gate was genuinely red on both supported Node versions because ROOT
      // silently replaced that consumer boundary here; mandatory --cwd preserves the boundary.
      cwd: cliCwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
    });
    assert.equal(run.signal, null, `${corpusCase.id}: process was terminated by ${run.signal}`);
    assert.equal(
      run.status,
      corpusCase.expected.exitCode,
      `${corpusCase.id}: CLI exited ${run.status}, expected ${corpusCase.expected.exitCode}.\n` +
        `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`,
    );

    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    // Literal on purpose: this gate runs against the INSTALLED package and must notice a stamp
    // change rather than follow it. Source of truth: REPORT_SCHEMA_VERSION in src/core/enums.ts.
    assert.equal(report.schemaVersion, 7);
    assert.equal(report.mode, "live");
    assert.equal(report.source, "rendered");
    assert.equal(report.inputsFound, 1);
    assert.equal(report.pagesAnalysed, corpusCase.expected.pagesAnalysed, `${corpusCase.id}: documented page count drifted`);
    assert.equal(report.rulesRun, corpusCase.expected.rulesRun, "real-document gate and public rule contract diverged");
    assert.equal(
      report.measuredRules,
      corpusCase.expected.measuredRules,
      `${corpusCase.id}: documented measured-rule count drifted`,
    );
    assert.equal(report.exitCode, corpusCase.expected.exitCode);
    assert.equal(report.documents.length, 1);
    const [document] = report.documents;
    assert.equal(document.inputIdentity.html, corpusCase.sha256);
    assert.equal(document.pages, corpusCase.expected.pagesAnalysed);
    assert.deepEqual(
      document.infrastructure.map((event) => event.kind),
      corpusCase.expected.infrastructureKinds,
      `${corpusCase.id}: infrastructure contract drifted`,
    );
    assert.equal(document.coverage["svg/text-clipped"], undefined);
    assert.equal(document.coverage["svg/text-ink-collision"], undefined);
    if (corpusCase.expected.exitCode === 0) {
      assert.ok(
        Object.values(document.coverage).some((coverage) => coverage.measured > 0),
        `${corpusCase.id}: coverage map contains no real measurement`,
      );
      const geometryEvent = document.infrastructure.find((event) => event.kind === "geometry-cross-check-passed");
      assert.ok(geometryEvent, `${corpusCase.id}: no positive geometry-oracle evidence was reported`);
      if (corpusCase.expected.geometryCrossCheck) assert.deepEqual(
        geometryEvent.measured,
        corpusCase.expected.geometryCrossCheck,
        `${corpusCase.id}: positive geometry-oracle evidence drifted`,
      );
      if (corpusCase.files) {
        const { resources } = document.inputIdentity;
        assert.deepEqual(resources.filter((resource) => resource.outcome !== "loaded"), [], `${corpusCase.id}: a file of the complete document did not load`);
        const loaded = new Set(resources.map((resource) => resource.sha256));
        for (const file of corpusCase.files) assert.ok(loaded.has(file.sha256), `${corpusCase.id}: ${file.path} was not loaded`);
      }
    } else {
      // An incomplete document: refused, with the files it lacks named, and nothing said about its layout.
      assert.equal(corpusCase.expected.geometryCrossCheck, undefined, `${corpusCase.id}: a refused document has no geometry to expect`);
      assert.deepEqual(document.findings, []);
      assert.deepEqual(
        report.summary.exitReasons.map(({ code, detail }) => ({ code, detail })),
        corpusCase.expected.exitReasons,
        `${corpusCase.id}: stated reasons drifted`,
      );
    }
    process.stdout.write(
      `real-document gate: ${corpusCase.id}; exit ${run.status}; ${report.pagesAnalysed} page(s); ` +
        `${report.measuredRules}/${report.rulesRun} rules measured; ` +
        `${document.infrastructure.map((event) => event.kind).join(", ")}; artifact ${corpusCase.sha256}\n`,
    );
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
