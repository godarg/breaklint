/**
 * The public report API at its two remaining edges: what it writes into an output directory it
 * did not create (C2/C3), and how it reads a report that carries a readable schema stamp but not
 * the parts its projections consume (C1).
 *
 * `writeReportBundle()` is public. The CLI refuses a used `--out-dir`; the API does so only when
 * the caller asks with `overwrite: false`, because updating a bundle in place is a legitimate use
 * and stays the default. A file in that directory can be a hard link to a
 * file elsewhere, and opening it with O_TRUNC wrote through the link into that other file. The
 * oracle is the byte content of the outside file, which the bundle has no business changing.
 *
 * `renderReport()` and `createContextPack()` keep their legacy fallback: a value they cannot read
 * is marked "legacy or invalid", never thrown at and never shown as an empty clean-looking report.
 */

import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { renderReport, writeReportBundle } from "../../src/api/bundle.ts";
import { createContextPack } from "../../src/api/context.ts";
import { comparableReport } from "../fixtures/comparable-reports.ts";
import { demoReport } from "../fixtures/exit-reason-reports.ts";
import { asStoredReport4, asStoredReport5, asStoredReport6 } from "../fixtures/legacy-reports.ts";

const FIXTURES = fileURLToPath(new URL("../fixtures/reports/", import.meta.url));
const LEGACY = "legacy-or-invalid-report-cannot-establish-source-or-repair-claims";

function documentFixture(): Record<string, any> {
  return JSON.parse(readFileSync(join(FIXTURES, "report5-v0.10.0-demo.json"), "utf8")) as Record<string, any>;
}

let work = "";
before(() => { work = mkdtempSync(join(tmpdir(), "breaklint-api-boundary-")); });
after(() => { if (work) rmSync(work, { recursive: true, force: true }); });

describe("C2/C3: writeReportBundle() replaces its own files and never writes through a link", () => {
  it("a hard-linked file in a used bundle directory keeps the other name's bytes", () => {
    const dir = join(work, "hardlink");
    const outDir = join(dir, "bundle");
    mkdirSync(join(outDir, "assets"), { recursive: true });
    const outside = join(dir, "keep.json");
    const kept = "a file outside the bundle that must not change\n";
    writeFileSync(outside, kept);
    for (const name of ["report.json", "report.html", "context.json", "bundle.json"]) {
      linkSync(outside, join(outDir, name));
    }
    const result = writeReportBundle(documentFixture() as never, { outDir });
    assert.equal(readFileSync(outside, "utf8"), kept, "the bundle wrote through a hard link into a file outside it");
    assert.match(readFileSync(result.reportPath, "utf8"), /"profileKind": "document"/u, "the bundle's own report.json was not written");
    assert.match(readFileSync(result.htmlPath, "utf8"), /^<!doctype html>/u);
  });

  it("a symlink in place of a bundle file is refused, and its target is unchanged", () => {
    const dir = join(work, "symlink");
    const outDir = join(dir, "bundle");
    mkdirSync(outDir, { recursive: true });
    const outside = join(dir, "keep.json");
    writeFileSync(outside, "kept\n");
    symlinkSync(outside, join(outDir, "report.json"));
    assert.throws(() => writeReportBundle(documentFixture() as never, { outDir }));
    assert.equal(readFileSync(outside, "utf8"), "kept\n");
  });

  it("outDir through a symlinked directory and .. is the directory the file system resolves", () => {
    const dir = join(work, "dotdot");
    mkdirSync(join(dir, "elsewhere/inner"), { recursive: true });
    symlinkSync(join(dir, "elsewhere/inner"), join(dir, "link"));
    const result = writeReportBundle(documentFixture() as never, { outDir: `${dir}/link/../fresh` });
    assert.equal(existsSync(join(dir, "elsewhere/fresh/report.json")), true);
    assert.equal(existsSync(join(dir, "fresh")), false, "the bundle went to the lexically normalised directory");
    assert.equal(result.reportPath, join(realpathSync.native(join(dir, "elsewhere")), "fresh/report.json"), "the result names the directory written");
    // Without a `..` after a symlink the result keeps the caller's spelling.
    const plain = writeReportBundle(documentFixture() as never, { outDir: join(dir, "plain") });
    assert.equal(plain.outDir, join(dir, "plain"));
  });
});

describe("writeReportBundle({ overwrite: false }) writes only into a new or empty directory", () => {
  const own = "<!doctype html><title>My page</title>\n";

  it("throws a TypeError for a used directory or a file, and changes nothing", () => {
    const dir = join(work, "used");
    const outDir = join(dir, "site");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "report.html"), own);
    symlinkSync(outDir, join(dir, "link"));
    // The last one names the directory through one that does not exist yet.
    for (const target of [outDir, join(dir, "link"), join(outDir, "report.html"), `${dir}/absent/../site`]) {
      assert.throws(() => writeReportBundle(documentFixture() as never, { outDir: target, overwrite: false }), (error: unknown) => {
        assert.ok(error instanceof TypeError, String(error));
        assert.match(error.message, /overwrite is false, but .* (?:is not empty|is not a directory)/u);
        return true;
      });
      assert.deepEqual(readdirSync(outDir), ["report.html"], "the refused call left files behind");
      assert.equal(readFileSync(join(outDir, "report.html"), "utf8"), own);
    }
  });

  it("throws for a path through a dangling link or a file, with and without the option", () => {
    const dir = join(work, "dangling");
    mkdirSync(join(dir, "site"), { recursive: true });
    writeFileSync(join(dir, "site/report.html"), own);
    symlinkSync("nonexistent", join(dir, "link"));
    for (const outDir of [`${dir}/link/../site`, `${dir}/absent/../link/../site`, `${dir}/site/report.html/../../site`]) {
      for (const options of [{ outDir }, { outDir, overwrite: true }, { outDir, overwrite: false }]) {
        assert.throws(() => writeReportBundle(documentFixture() as never, options), /ENOENT|ENOTDIR/u, outDir);
        assert.deepEqual(readdirSync(join(dir, "site")), ["report.html"], `${outDir} led into the used directory`);
        assert.equal(readFileSync(join(dir, "site/report.html"), "utf8"), own);
      }
    }
  });

  it("writes into an absent and into an empty directory", () => {
    const dir = join(work, "fresh");
    mkdirSync(join(dir, "empty"), { recursive: true });
    for (const name of ["absent", "empty"]) {
      const result = writeReportBundle(documentFixture() as never, { outDir: join(dir, name), overwrite: false });
      assert.equal(existsSync(result.htmlPath), true, name);
    }
  });

  it("without the option, or with true, a used directory is updated in place as before", () => {
    const outDir = join(work, "update");
    for (const options of [{ outDir }, { outDir }, { outDir, overwrite: true }]) {
      if (existsSync(outDir)) writeFileSync(join(outDir, "report.html"), "stale");
      const result = writeReportBundle(documentFixture() as never, options);
      assert.match(readFileSync(result.htmlPath, "utf8"), /^<!doctype html>/u);
    }
  });

  it("refuses a value that is not a boolean instead of overwriting", () => {
    const outDir = join(work, "text-value");
    for (const overwrite of ["false", 0, null]) {
      assert.throws(() => writeReportBundle(documentFixture() as never, { outDir, overwrite: overwrite as never }), /overwrite must be true or false/u);
    }
    assert.equal(existsSync(outDir), false);
  });
});

describe("C1: a stamped report without the parts a projection reads is legacy or invalid", () => {
  const stamped: [string, Record<string, unknown>][] = [
    ["no documents", { schemaVersion: 5, profileKind: "document", runId: "r", findings: [] }],
    ["no verdict", { schemaVersion: 5, profileKind: "document", runId: "r", findings: [], documents: [] }],
    ["document without coverage", { schemaVersion: 5, profileKind: "document", runId: "r", runVerdict: "clean", exitCode: 0, findings: [], documents: [{ path: "a.html", findings: [], evaluations: [], infrastructure: [], notMeasured: [] }] }],
  ];
  for (const [name, report] of stamped) {
    it(`createContextPack() and renderReport() mark it instead of projecting or throwing (${name})`, () => {
      assert.equal(createContextPack(report).selection.reason, LEGACY);
      assert.match(renderReport(report), /Legacy or invalid report/u);
    });
  }

  it("a damaged coverage decline list ([null]) is legacy or invalid, not a TypeError", () => {
    const report = documentFixture();
    const first = Object.keys(report.documents[0].coverage)[0]!;
    report.documents[0].coverage[first].notMeasured = [null];
    report.documents[0].coverage[first].notMeasuredCount = 1;
    assert.equal(createContextPack(report).selection.reason, LEGACY);
    assert.match(renderReport(report), /Legacy or invalid report/u);
  });

  it("a Report 7 that does not name its layout source is legacy or invalid in the pack, the page and the bundle", () => {
    const current = demoReport();
    assert.notEqual(createContextPack(current).selection.reason, LEGACY, "premise: the complete report is projected");
    const { layoutSource: _, ...rest } = current.environment;
    for (const [index, environment] of [rest, { ...rest, pagedjsVersion: "0.4.3" }, { ...rest, layoutSource: { engine: "prince", version: "16" } },
      { ...rest, layoutSource: { engine: "pagedjs", version: " " } }, undefined].entries()) {
      const report = { ...current, environment };
      const pack = createContextPack(report);
      assert.deepEqual([pack.selection.reason, pack.run.verdict, pack.findings.length], [LEGACY, null, 0], JSON.stringify(environment));
      assert.match(renderReport(report), /Legacy or invalid report/u);
      const bundle = writeReportBundle(report as never, { outDir: join(work, `no-layout-${index}`) });
      assert.equal((JSON.parse(readFileSync(bundle.contextPath, "utf8")) as { selection: { reason: string } }).selection.reason, LEGACY);
      assert.match(readFileSync(bundle.htmlPath, "utf8"), /Legacy or invalid report/u);
    }
    // Earlier reports are not held to it: their environment was never part of this projection.
    const six = asStoredReport6(current) as unknown as { environment?: unknown };
    for (const environment of [six.environment, undefined]) assert.notEqual(createContextPack({ ...six, environment }).selection.reason, LEGACY);
  });

  it("a report whose verdict, exit code and causes contradict each other is legacy or invalid", () => {
    const current = demoReport();
    const summary = (exitReasons: unknown) => ({ ...current.summary, exitReasons });
    for (const [label, change] of [
      ["no cause for a verdict other than clean", { summary: summary([]) }],
      ["causes that are no list", { summary: summary(undefined) }],
      ["clean with exit code 4", { runVerdict: "clean", exitCode: 4, summary: summary([]) }],
      ["a verdict with exit code 0", { exitCode: 0 }],
      ["clean above a failed document", { runVerdict: "clean", exitCode: 0, summary: summary([]) }],
      ["clean above its causes", { runVerdict: "clean", exitCode: 0, documents: current.documents.map((document) => ({ ...document, verdict: "clean" })) }],
    ] as const) {
      const report = { ...current, ...change };
      assert.equal(createContextPack(report).selection.reason, LEGACY, label);
      assert.match(renderReport(report), /Legacy or invalid report/u, label);
    }
    const said = { ...current, runVerdict: "clean" as const, exitCode: 0 as const, summary: summary([]), documents: current.documents.map((document) => ({ ...document, verdict: "clean" as const })) };
    assert.equal(createContextPack(said).selection.reason, LEGACY, "clean above a finding that its run fails on");
    // This demo runs with a raised coverage floor, which a clean one would have met.
    const met = said.documents.map((document) => ({ ...document, coverage: Object.fromEntries(Object.entries(document.coverage).map(([id, row]) => [id, { ...row, ok: true }])) }));
    const passed = { ...said, documents: met, summary: { ...said.summary, gateTriggeredBy: null },
      config: { ...current.config, failOn: "never" as const, effective: { ...current.config.effective, failOn: "never" as const } } };
    assert.notEqual(createContextPack(passed).selection.reason, LEGACY, "a clean report names no cause");
    // Reports 4 and 5 have no exitReasons, and are held to the rest.
    for (const stored of [asStoredReport5, asStoredReport4]) {
      const five = stored(current);
      assert.notEqual(createContextPack(five).selection.reason, LEGACY);
      for (const change of [{ exitCode: 0 }, { runVerdict: "clean", exitCode: 4 }, { runVerdict: "clean", exitCode: 0 }]) assert.equal(createContextPack({ ...five, ...change }).selection.reason, LEGACY, JSON.stringify(change));
    }
  });

  it("the page of a report that cannot be read shows no comparison either", () => {
    const report = comparableReport("after", []);
    const comparison = { schemaVersion: 1, identityContract: "logical-source-value-v1", beforeRunId: "before", afterRunId: "after",
      results: [{ status: "resolved", beforeRunFindingId: "before:0", afterRunFindingIds: [], reasons: ["positive-target-measurement"] }] } as const;
    assert.match(renderReport(report, { comparison: comparison as never }), /positive-target-measurement/u, "premise: a readable report shows it");
    const { layoutSource: _, ...environment } = report.environment;
    const page = renderReport({ ...report, environment }, { comparison: comparison as never });
    assert.match(page, /Legacy or invalid report/u);
    assert.doesNotMatch(page, /Repair comparison|positive-target-measurement/u);
  });

  it("a complete real report is still projected", () => {
    assert.notEqual(createContextPack(documentFixture()).selection.reason, LEGACY);
    assert.doesNotMatch(renderReport(documentFixture()), /Legacy or invalid report/u);
  });
});
