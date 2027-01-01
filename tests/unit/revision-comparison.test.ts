import { asStoredReport4, asStoredReport5, asStoredReport6 } from "../fixtures/legacy-reports.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it } from "node:test";
import { checkProducedDocuments, compareReports } from "../../src/index.ts";
import { identitiesForProducedOutput } from "../../src/source/identity.ts";
import { acquireProducedDocuments } from "../../src/source/producer.ts";
import type { Report } from "../../src/core/types.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const fixture = `const fs=require('node:fs'),crypto=require('node:crypto');
const args=process.argv, root=args[args.indexOf('--run-root')+1], runId=args[args.indexOf('--run-id')+1];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const body=fs.readFileSync(args[2]),font=fs.readFileSync(args[3]),css=fs.readFileSync(args[4]),code=fs.readFileSync(__filename);
for(const bytes of [body,font,css])fs.writeFileSync(root+'/blobs/'+sha(bytes),bytes);
const files=[{id:'@fixture/producer',sha256:sha(code),bytes:code.length}];
const read={path:'source.html',sha256:sha(body),bytes:body.length,role:'authoring'};
const fontRead={path:'fixture.ttf',sha256:sha(font),bytes:font.length,role:'asset'};
const cssRead={path:'styles.css',sha256:sha(css),bytes:css.length,role:'dependency'};
fs.writeSync(3,JSON.stringify({protocol:'studio-producer-record-v1',runId,producerId:'repair-fixture',complete:true,
expected:[read,fontRead,cssRead],reads:[read,fontRead,cssRead],outputs:[{path:'print.html',sha256:sha(body),bytes:body.length,pieces:[{kind:'copy',inputPath:'source.html',inputStart:0,inputEnd:body.length,outputStart:0,outputEnd:body.length}]}],options:{},code:{sha256:sha(Buffer.from(JSON.stringify(files))),files,dependencies:[]}}));`;
const fontBytes = readFileSync(new URL("../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf", import.meta.url));
const body = (height: number, anchor = 'id="repair-target"', text = "Label") => `<!doctype html><html><head><link rel="icon" href="data:,blank"><link rel="stylesheet" href="styles.css"><style>@font-face{font-family:BoundFixture;src:url(data:font/ttf;base64,${fontBytes.toString("base64")})}*{font-family:BoundFixture}@page{size:A4;margin:10mm}body{margin:0}</style></head><body><p>Geometry reference.</p><svg width="200" height="100" style="overflow:hidden"><text ${anchor} x="${height > 1000 ? -20 : 20}" y="50" font-size="20">${text}</text></svg></body></html>`;
const cssBody = (value: string) => `svg { color: ${value}; }\n`;

it("logical identity ignores only the closed layout attributes, retains text and rejects duplicate anchors", () => {
  const identity = (text: string) => identitiesForProducedOutput({ outputPath: "print.html", output: Buffer.from(text), inputs: new Map([["source.html", Buffer.from(text)]]), inputRoles: new Map([["source.html", "authoring"]]), sourceOrigin: (_path, start, end) => ({ status: "exact-original-range", path: "source.html", start, end }) });
  const a = identity('<svg><text id="label" x="-10">A</text></svg>').bySid.bt000!;
  const b = identity('<svg><text id="label" x="20" style="font-size:10px">A</text></svg>').bySid.bt000!;
  assert.equal(a.status, "unique"); assert.equal(a.value, b.value);
  assert.notEqual(a.value, identity('<svg><text id="label" x="20">B</text></svg>').bySid.bt000!.value);
  assert.equal(identity('<p id="same">A</p><p id="same">B</p>').bySid.s0000!.status, "ambiguous");
  assert.equal(identity('<p id="same" data-source-id="first">A</p><p id="same">B</p>').bySid.s0000!.status, "ambiguous");
  assert.equal(identity('<!-- new leading line -->\n<svg><text id="label" x="20">A</text></svg>').bySid.bt000!.value, a.value);
  assert.equal(identity('<p>A</p>').bySid.s0000!.status, "unavailable");
});

it("the real host producer + renderer + Git revisions confirm a preserved target and fail closed on missing/hidden/reduced measurements", async () => {
  const root = mkdtempSync(join(tmpdir(), "breaklint-repair-git-"));
  try {
    mkdirSync(join(root, "source")); const source = join(root, "source", "source.html"); const program = join(root, "producer.cjs");
    const font = join(root, "source", "fixture.ttf"); const css = join(root, "source", "styles.css"); writeFileSync(font, fontBytes); writeFileSync(css, cssBody("black"));
    writeFileSync(program, fixture); writeFileSync(source, body(1300));
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("init", "-q"); git("add", "source", "producer.cjs"); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "baseline");
    const foreignSource = join(root, "foreign-source.html"); writeFileSync(foreignSource, body(100));
    const mismatched = await acquireProducedDocuments({ producer: { trust: "host-controlled-producer", id: "repair-fixture", executable: process.execPath, argv: [program, foreignSource, font], codeFiles: [{ id: "@fixture/producer", path: program }], producerOptions: {} }, options: { revision: { repositoryRoot: root, sourcePrefix: "source" } } });
    assert.equal(mismatched.ok, false, "a producer source copied from a different host path must not acquire the local revision");
    let run = 0;
    const check = async (): Promise<Report> => {
      const result = await checkProducedDocuments({ producer: { trust: "host-controlled-producer", id: "repair-fixture", executable: process.execPath, argv: [program, source, font, css], codeFiles: [{ id: "@fixture/producer", path: program }], producerOptions: {} },
        options: { outputPaths: ["print.html"], only: ["svg/text-overflows-viewport"], outDir: join(root, `report-${run++}`), evidenceBinding: false, revision: { repositoryRoot: root, sourcePrefix: "source" } } });
      if (!result.ok) throw new Error(result.detail); return result.report;
    };
    const before = await check(); assert.equal(before.findings.length, 1, JSON.stringify({ verdict: before.runVerdict, infra: before.documents[0]!.infrastructure, evaluations: before.evaluations })); assert.equal(before.findings[0]!.stableIdentity.status, "unique");
    const incompatibleObserved = structuredClone(before); incompatibleObserved.config.fingerprint = hash("foreign config");
    assert.equal((await compareReports(before, incompatibleObserved)).results[0]!.status, "not-sufficiently-measured", "two observations alone do not establish compatible persistence");
    const incompatibleRows = (await compareReports(before, incompatibleObserved)).results;
    assert.equal(incompatibleRows.length, 1, "an observed incompatible finding must not also become new");
    const duplicates = structuredClone(before);
    duplicates.documents[0]!.findings.push({ ...structuredClone(duplicates.documents[0]!.findings[0]!), runFindingId: "duplicate" });
    assert.equal((await compareReports(before, duplicates)).results[0]!.status, "unmatchable");
    const reducedScope = structuredClone(before); reducedScope.documents = [];
    assert.equal((await compareReports(before, reducedScope)).results[0]!.status, "not-sufficiently-measured");
    // The accepted set is READABLE_REPORT_SCHEMA_VERSIONS, so the message names it. A schema-4
    // report must still be accepted here: this rejection is about schema 1 and the screen profile,
    // not about narrowing the reader.
    await assert.rejects(compareReports({ schemaVersion: 1, profileKind: "screen" } as unknown as Report, before), /requires a document Report of schema 4 or 5 or 6 or 7/u);
    // A stored schema-4 artefact is a schema-5 one without `remediation`; strip it rather than
    // only restamping the version, or the assertion says nothing about the older shape. The
    // comparison must produce the SAME rows as the schema-5 original: accepting the old shape is
    // the claim, not merely not throwing on it. Both sides are old: since Report 7 the environment
    // has another shape, and a comparison across it is never confirmed.
    const storedSchema4 = asStoredReport4(before);
    assert.ok(before.findings.some(finding => finding.remediation), "the schema-5 fixture must carry remediation, or the schema-4 control is vacuous");
    assert.ok(storedSchema4.findings.every(finding => !("remediation" in finding)), "the schema-4 control still carries a schema-5 property");
    assert.deepEqual(
      (await compareReports(storedSchema4, asStoredReport5(before))).results.map(row => row.status),
      (await compareReports(before, before)).results.map(row => row.status),
      "a stored schema-4 report must compare exactly like the schema-5 report it was written from",
    );
    // The paginator is part of the environment: an unchanged one confirms, any other does not, and
    // neither does the same one named in the older shape.
    const relaid = structuredClone(before); relaid.environment.layoutSource.version = "0.5.0";
    const unnamed = structuredClone(before); delete (unnamed.environment as { layoutSource?: unknown }).layoutSource;
    for (const [label, other] of [["another version", relaid], ["no paginator", unnamed], ["a stored Report 6", asStoredReport6(before)]] as const) {
      const [row] = (await compareReports(before, other)).results;
      assert.equal(row!.status, "not-sufficiently-measured", label);
      assert.ok(row!.reasons.includes("environment-incompatible-or-unknown"), `${label}: ${JSON.stringify(row)}`);
    }
    assert.notEqual((await compareReports(unnamed, unnamed)).results[0]!.status, "persisting", "two reports that name no paginator are not the same environment");
    assert.equal((await compareReports(asStoredReport6(before), asStoredReport6(before))).results[0]!.status, "persisting", "two stored Reports 6 of one version still compare");
    writeFileSync(source, body(100)); writeFileSync(css, cssBody("navy")); const after = await check();
    assert.equal(after.findings.length, 0); assert.ok(after.documents.flatMap((document) => document.evaluations).some(e => e.stableIdentity?.status === "unique" && e.predicate.violated === false));
    // The old field is Reports 4 to 6 only: under stamp 7 it names nothing, whatever the other side is.
    const restamped = (report: Report): Report => ({ ...asStoredReport6(report), schemaVersion: 7 });
    const [stored] = (await compareReports(asStoredReport6(before), asStoredReport6(after))).results;
    assert.deepEqual([stored!.status, stored!.reasons], ["not-sufficiently-measured", ["target-not-positively-measured"]], "premise: two stored Reports 6 name the same environment; only that the target is shown, they cannot say");
    for (const [label, old, next] of [["6 against 7", asStoredReport6(before), restamped(after)], ["7 against 7", restamped(before), restamped(after)],
      ["7 against 6", restamped(before), asStoredReport6(after)]] as const) {
      const [row] = (await compareReports(old, next)).results;
      assert.equal(row!.status, "not-sufficiently-measured", `a Report 7 with the old field confirmed a repair (${label})`);
      assert.ok(row!.reasons.includes("environment-incompatible-or-unknown"), `${label}: ${JSON.stringify(row)}`);
    }
    const repaired = await compareReports(before, after); assert.equal(repaired.results[0]!.status, "resolved", JSON.stringify({ repaired, fontBefore: before.documents[0]!.fontIdentity, fontAfter: after.documents[0]!.fontIdentity, resources: after.documents[0]!.inputIdentity, infra: after.documents[0]!.infrastructure, notMeasured: after.documents[0]!.notMeasured, coverage: after.documents[0]!.coverage }));
    // Locale `auto` can judge the same document in another language once its <html lang> changes.
    // When both reports record the resolved locale per document, it must agree — in either direction.
    assert.ok(before.documents[0]!.locale && after.documents[0]!.locale, "both reports must carry documents[].locale, or the locale cases are vacuous");
    assert.equal(before.documents[0]!.locale!.resolved, after.documents[0]!.locale!.resolved);
    for (const side of ["before", "after"] as const) {
      const pair = { before: structuredClone(before), after: structuredClone(after) };
      pair[side].documents[0]!.locale!.resolved = pair[side].documents[0]!.locale!.resolved === "en" ? "de" : "en";
      const row = (await compareReports(pair.before, pair.after)).results[0]!;
      assert.equal(row.status, "not-sufficiently-measured", `a different resolved locale in ${side} must not confirm a repair: ${JSON.stringify(row)}`);
      assert.ok(row.reasons.includes("environment-incompatible-or-unknown"), JSON.stringify(row));
      const recorded = structuredClone(pair[side]); delete recorded.documents[0]!.locale;
      const other = side === "before" ? after : before;
      const oneSided = side === "before" ? await compareReports(recorded, other) : await compareReports(other, recorded);
      assert.equal(oneSided.results[0]!.status, "resolved", `a report without documents[].locale (<= 0.11) is not judged on it (${side})`);
    }
    const missingScenarioBefore = structuredClone(before), missingScenarioAfter = structuredClone(after);
    delete (missingScenarioBefore.documents[0]!.comparisonScope as { scenario?: unknown }).scenario;
    delete (missingScenarioAfter.documents[0]!.comparisonScope as { scenario?: unknown }).scenario;
    assert.equal((await compareReports(missingScenarioBefore, missingScenarioAfter)).results[0]!.status, "not-sufficiently-measured", "a missing scenario cannot establish comparison scope");
    const reorderedScope = structuredClone(after), scope = reorderedScope.documents[0]!.comparisonScope!;
    reorderedScope.documents[0]!.comparisonScope = { scenario: scope.scenario, documentId: scope.documentId, projectId: scope.projectId };
    assert.equal((await compareReports(before, reorderedScope)).results[0]!.status, "resolved", "comparison scope equality is independent of object property order");
    const resourceRole = (report: Report, role: unknown): Report => {
      const copy = structuredClone(report);
      const document = copy.documents[0]!;
      document.sourceBinding.files = document.sourceBinding.files.map(file => file.file === "styles.css" ? { ...file, role: role as never } : file);
      document.revision!.capturedSourcesSha256 = hash(JSON.stringify([...document.sourceBinding.files].sort((a, b) => a.file.localeCompare(b.file, "en"))));
      return copy;
    };
    for (const role of ["authoring", "unknown", undefined]) {
      const incompatibleResourceRole = await compareReports(before, resourceRole(after, role));
      assert.equal(incompatibleResourceRole.results[0]!.status, "not-sufficiently-measured", `changed CSS must require an asset/dependency witness, got ${String(role)}`);
      assert.ok(incompatibleResourceRole.results[0]!.reasons.includes("resource-identity-incomplete-or-incompatible"));
    }
    const nowNew = await compareReports(after, before);
    assert.equal(nowNew.results.length, 1); assert.equal(nowNew.results[0]!.status, "new");
    const afterOnlyMismatch = structuredClone(before); afterOnlyMismatch.config.fingerprint = hash("incompatible-new");
    const afterOnlyIncompatible = await compareReports(after, afterOnlyMismatch);
    assert.equal(afterOnlyIncompatible.results[0]!.status, "not-sufficiently-measured");
    assert.ok(afterOnlyIncompatible.results[0]!.reasons.includes("configuration-incompatible"));
    const missing = structuredClone(after); missing.documents[0]!.evaluations = [];
    assert.equal((await compareReports(before, missing)).results[0]!.status, "unmatchable");
    for (const mutation of [
      (r: Report) => { r.documents[0]!.evaluations.forEach(e => { e.status = "excluded"; e.reason = "rule/target-not-visible"; e.predicate.violated = null; }); },
      (r: Report) => { r.documents[0]!.targetInventory!.complete = false; r.documents[0]!.targetInventory!.omittedCount = 1; },
      (r: Report) => { r.config.activeRules = []; },
      (r: Report) => { r.documents[0]!.evaluations.forEach(e => { e.status = "not-measured"; e.predicate.violated = null; }); },
      (r: Report) => { delete r.documents[0]!.revision; },
      (r: Report) => { delete r.documents[0]!.fontIdentity; },
      (r: Report) => { r.documents[0]!.infrastructure = []; },
      (r: Report) => { delete r.documents[0]!.evidenceCoverage; },
    ]) {
      const copy = structuredClone(after); mutation(copy);
      assert.equal((await compareReports(before, copy)).results[0]!.status, "not-sufficiently-measured");
    }
    // The baseline is held to the same infrastructure and evidence standard as the recheck.
    for (const mutation of [
      (r: Report) => { r.documents[0]!.infrastructure.push({ kind: "geometry-cross-check-failed", detail: "fixture baseline", measured: null } as never); },
      (r: Report) => { r.documents[0]!.infrastructure = []; },
      (r: Report) => { delete r.documents[0]!.evidenceCoverage; },
    ]) {
      const baseline = structuredClone(before); mutation(baseline);
      const row = (await compareReports(baseline, after)).results[0]!;
      assert.equal(row.status, "not-sufficiently-measured", JSON.stringify(row));
      assert.ok(row.reasons.includes("infrastructure-or-coverage-incomplete"), JSON.stringify(row));
    }
    // A committed descendant needs an actual ancestry readback; matching opaque labels suffice only on the same measured base.
    git("add", "source"); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "geometry repair");
    const descendant = await check();
    assert.equal((await compareReports(before, descendant)).results[0]!.status, "not-sufficiently-measured");
    assert.equal((await compareReports(before, descendant, { revision: { repositoryRoot: root } })).results[0]!.status, "resolved");
    writeFileSync(source, body(100, 'id="repair-target"', "replacement authored text")); const replaced = await check();
    assert.equal((await compareReports(before, replaced, { revision: { repositoryRoot: root } })).results[0]!.status, "unmatchable");
    const foreign = structuredClone(after); foreign.documents[0]!.comparisonScope!.projectId = hash("foreign");
    assert.equal((await compareReports(before, foreign)).results[0]!.status, "not-sufficiently-measured");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

/** A producer project in a Git repository of its own; only its stylesheet changes between two runs. */
async function inProject(markup: string, body: (project: { write(markup: string): void; style(css: string): void; commit(): void; check(only: string[], settings?: object): Promise<Report> }) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "breaklint-project-"));
  try {
    mkdirSync(join(root, "source"));
    const [source, font, css] = ["source.html", "fixture.ttf", "styles.css"].map((name) => join(root, "source", name)) as [string, string, string];
    const program = join(root, "producer.cjs");
    writeFileSync(font, fontBytes); writeFileSync(program, fixture);
    const write = (content: string) => writeFileSync(source, `<!doctype html><html><head><link rel="icon" href="data:,blank"><link rel="stylesheet" href="styles.css"><style>@font-face{font-family:BoundFixture;src:url(data:font/ttf;base64,${fontBytes.toString("base64")})}*{font-family:BoundFixture}@page{size:A4;margin:10mm}body{margin:0}</style></head><body>\n${content}\n</body></html>`);
    write(markup);
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    let run = 0;
    await body({
      write,
      style: (text) => writeFileSync(css, text),
      commit: () => { git("init", "-q"); git("add", "source", "producer.cjs"); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "baseline"); },
      check: async (only, settings = {}) => {
        const result = await checkProducedDocuments({ producer: { trust: "host-controlled-producer", id: "repair-fixture", executable: process.execPath, argv: [program, source, font, css], codeFiles: [{ id: "@fixture/producer", path: program }], producerOptions: {} },
          options: { outputPaths: ["print.html"], only, outDir: join(root, `report-${run++}`), evidenceBinding: false, revision: { repositoryRoot: root, sourcePrefix: "source" }, ...settings } });
        if (!result.ok) throw new Error(result.detail);
        return result.report;
      },
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

/** What `compare` says of each finding of the earlier report, by the line its target stands on: `resolved`, or the reasons. */
async function outcomes(before: Report, after: Report): Promise<Map<number, string>> {
  const lines = new Map(before.documents[0]!.findings.map((finding) => [finding.runFindingId, finding.source!.line]));
  return new Map((await compareReports(before, after)).results.map((row) => [lines.get(row.beforeRunFindingId!)!, row.status === "resolved" ? "resolved" : row.reasons.join()]));
}

it("a block is not repaired by any way of hiding that the measurements show", async () => {
  const states: [css: string, resolved: boolean][] = [
    ["height: 90px", true], ["height: 90px; overflow: hidden; border: 2px solid", true], ["height: 90px; clip-path: inset(5px)", true],
    // The recipe for text meant for screen readers only, whole and without its clip.
    ["position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0)", false],
    ["position: absolute; width: 1px; height: 1px; overflow: hidden; white-space: nowrap", false],
    ["height: 90px; clip-path: inset(100%)", false], ["height: 90px; clip-path: inset(50%); border: 2px solid; background: silver", false],
    ["height: 90px; clip-path: circle(0)", false], ["height: 90px; content-visibility: hidden", false],
    ["height: 90px; overflow: hidden; text-indent: -9999px", false], ["height: 90px; font-size: 0", false],
  ];
  await inProject(states.map((_, i) => `<div class="target" id="target-${i}">Total: ${i}</div>`).join("\n"), async ({ style, commit, check }) => {
    style(".target { break-inside: avoid; height: 1300px; overflow: auto }\n"); commit();
    const before = await check(["layout/unbreakable-block-too-tall"]);
    assert.equal(before.findings.length, states.length, JSON.stringify(before.documents[0]!.infrastructure));
    for (const keep of ["break-inside: avoid; ", ""]) {
      style(states.map(([css], i) => `#target-${i} { ${keep}${css} }`).join("\n"));
      const after = await check(["layout/unbreakable-block-too-tall"]);
      assert.deepEqual(after.findings, []);
      const said = await outcomes(before, after);
      assert.deepEqual(states.map(([css], i) => [css, said.get(i + 2)]), states.map(([css, resolved]) => [css, resolved ? "resolved" : "target-not-positively-measured"]), keep);
    }
  });
});

it("a target that now lies in a closed details is not repaired; in an open one it is", async () => {
  const target = (i: number) => `<div class="target" id="target-${i}">Total: ${i}</div>`;
  await inProject([0, 1].map(target).join("\n"), async ({ write, style, commit, check }) => {
    style(".target { break-inside: avoid; height: 1300px; overflow: auto }\n"); commit();
    const before = await check(["layout/unbreakable-block-too-tall"]);
    assert.equal(before.findings.length, 2, JSON.stringify(before.documents[0]!.infrastructure));
    write(["", "open"].map((open, i) => `<details ${open}><summary>More</summary>${target(i)}</details>`).join("\n"));
    for (const keep of ["break-inside: avoid; ", ""]) {
      style(`.target { ${keep}height: 200px; overflow: auto }\n`);
      const after = await check(["layout/unbreakable-block-too-tall"]);
      assert.deepEqual(after.findings, []);
      assert.deepEqual([...await outcomes(before, after)].sort(), [[2, "target-not-positively-measured"], [3, "resolved"]], keep);
    }
  });
});

it("an SVG text is repaired only when all of it is shown, wherever its SVG lies", async () => {
  // Each label is moved inside its SVG, which stays where it is.
  const visible: [shift: number, frame: string, resolved: boolean][] = [
    // Inside its SVG; left of it and still on the paper, whose margin is 10 mm wide.
    [20, "", true], [-20, "", true],
    // Cut by the edge of the paper, and off it on either side.
    [-60, "", false], [-400, "", false], [9000, "", false],
    // Cut by an element around the SVG, and not.
    [-20, "overflow: hidden", false], [20, "overflow: hidden", true],
  ];
  const hidden: typeof visible = visible.map((_, i) => i === 0 ? [20, "width: 40px; overflow: hidden", false] : [20, "", true]);
  await inProject(visible.map((_, i) => `<div id="frame-${i}"><svg width="200" height="100"><g id="shift-${i}"><text id="label-${i}" x="0" y="50" font-size="20">Label ${i}</text></g></svg></div>`).join("\n"), async ({ style, commit, check }) => {
    const css = (overflow: string, states: typeof visible) => [`svg { overflow: ${overflow}; display: block }`, ...states.map(([shift, frame], i) => `#shift-${i} { transform: translateX(${shift}px) } #frame-${i} { ${frame} }`)].join("\n");
    // The second rule measures something where the first has no question.
    const rules = ["svg/text-overflows-viewport", "layout/unbreakable-block-too-tall"];
    style(css("hidden", visible.map(() => [-60, "", false]))); commit();
    const before = await check(rules);
    assert.deepEqual(before.findings.map((finding) => finding.ruleId), visible.map(() => "svg/text-overflows-viewport"), JSON.stringify(before.documents[0]!.infrastructure));
    for (const [overflow, states] of [["visible", visible], ["hidden", hidden]] as const) {
      style(css(overflow, states));
      const after = await check(rules);
      assert.deepEqual(after.findings, [], overflow);
      const said = await outcomes(before, after);
      assert.deepEqual(states.map(([shift, frame], i) => [shift, frame, said.get(i + 2)]), states.map(([shift, frame, resolved]) => [shift, frame, resolved ? "resolved" : "target-not-positively-measured"]), overflow);
    }
  });
});

it("an SVG that no longer clips is a repair only if none around it clips", async () => {
  // A legend at x = 50 of a chart; its text moves left, out of the legend and then out of the chart as well.
  const svg = (i: number) => `<svg class="chart" width="200" height="60"><svg id="legend-${i}" x="50" width="100" height="60"><g id="shift-${i}"><text id="label-${i}" x="0" y="30" font-size="20">Label ${i}</text></g></svg></svg>`;
  await inProject(svg(0) + "\n" + svg(1), async ({ style, commit, check }) => {
    const css = (chart: string, legend: string, shifts: number[]) => [`svg { display: block } .chart { overflow: ${chart} }`, ...shifts.map((shift, i) => `#legend-${i} { overflow: ${legend} } #shift-${i} { transform: translateX(${shift}px) }`)].join("\n");
    const rules = ["svg/text-overflows-viewport", "layout/unbreakable-block-too-tall"];
    style(css("hidden", "hidden", [-20, -70])); commit();
    const before = await check(rules);
    assert.equal(before.findings.length, 2, JSON.stringify(before.documents[0]!.infrastructure));
    // The legend opened, the chart not: the first label prints, the second is cut at the chart's edge.
    style(css("hidden", "visible", [-20, -70]));
    const half = await check(rules);
    assert.equal(half.findings.length, 1);
    assert.deepEqual([...await outcomes(before, half)], [[2, "resolved"], [3, "finding-observed"]]);
    style(css("visible", "visible", [-20, -70]));
    const open = await check(rules);
    assert.deepEqual([...await outcomes(before, open)], [[2, "resolved"], [3, "resolved"]]);
  });
});

it("checkProducedDocuments passes on which rules were asked for: one that measured nothing ends with exit 4", async () => {
  // The drift rule cannot follow a table whose cells span rows; the widow rule measures the paragraph.
  const rows = Array.from({ length: 60 }, (_, i) => `<tr><td>Row ${i}</td><td>${i}</td></tr>`).join("");
  await inProject(`<p>${"Prose that fills more than one line of the page. ".repeat(120)}</p><table><tbody><tr><td rowspan="2">Both</td><td>A</td></tr><tr><td>B</td></tr>${rows}</tbody></table>`, async ({ style, check }) => {
    style("td { padding: 2px }\n");
    const report = await check(["layout/table-column-drift", "layout/widow"], { failOn: "never", revision: undefined });
    const { coverage } = report.documents[0]!;
    assert.ok(coverage["layout/widow"]!.measured > 0, "premise: the other rule measures");
    assert.ok(coverage["layout/table-column-drift"]!.candidates > 0 && coverage["layout/table-column-drift"]!.measured === 0, "premise: the rule applies and cannot measure");
    assert.equal(report.exitCode, 4);
    assert.deepEqual(report.summary.exitReasons!.map((reason) => reason.code), ["coverage/requested-rule-not-measured"]);
  });
});

it("a target that was hidden is not repaired, whether break-inside: avoid was kept or removed; a shorter one is", async () => {
  const root = mkdtempSync(join(tmpdir(), "breaklint-hidden-git-"));
  try {
    mkdirSync(join(root, "source"));
    const [source, font, css] = ["source.html", "fixture.ttf", "styles.css"].map((name) => join(root, "source", name)) as [string, string, string];
    const program = join(root, "producer.cjs");
    writeFileSync(font, fontBytes); writeFileSync(program, fixture);
    writeFileSync(source, `<!doctype html><html><head><link rel="icon" href="data:,blank"><link rel="stylesheet" href="styles.css"><style>@font-face{font-family:BoundFixture;src:url(data:font/ttf;base64,${fontBytes.toString("base64")})}*{font-family:BoundFixture}@page{size:A4;margin:10mm}body{margin:0}</style></head><body><p>Geometry reference.</p><div id="frame"><div id="repair-target">Total: 42</div></div></body></html>`);
    const style = (target: string, frame = "") => writeFileSync(css, `#repair-target { ${target} }\n#frame { ${frame} }\n`);
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    style("break-inside: avoid; height: 1300px; overflow: auto"); git("init", "-q"); git("add", "source", "producer.cjs");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "baseline");
    let run = 0;
    const check = async (): Promise<Report> => {
      const result = await checkProducedDocuments({ producer: { trust: "host-controlled-producer", id: "repair-fixture", executable: process.execPath, argv: [program, source, font, css], codeFiles: [{ id: "@fixture/producer", path: program }], producerOptions: {} },
        options: { outputPaths: ["print.html"], only: ["layout/unbreakable-block-too-tall"], outDir: join(root, `report-${run++}`), evidenceBinding: false, revision: { repositoryRoot: root, sourcePrefix: "source" } } });
      if (!result.ok) throw new Error(result.detail);
      return result.report;
    };
    const before = await check();
    assert.deepEqual(before.findings.map((finding) => [finding.ruleId, finding.stableIdentity.status]), [["layout/unbreakable-block-too-tall", "unique"]], JSON.stringify(before.documents[0]!.infrastructure));
    const kept = "break-inside: avoid; overflow: auto; height: 200px; ", removed = "overflow: auto; height: 200px; ";
    const states: [target: string, frame: string, resolved: boolean][] = [
      [kept, "", true], [removed, "", true],
      [`${kept}display: none`, "", false], [`${removed}visibility: hidden`, "", false],
      [`${kept}opacity: 0`, "", false], [`${removed}opacity: 0`, "", false], [removed, "opacity: 0", false],
      [`${kept}position: absolute; left: -9999px`, "", false], [`${removed}position: absolute; left: -9999px`, "", false],
      [`${removed}margin-top: 50px`, "height: 20px; overflow: hidden", false],
      // The text of a skipped block still answers with boxes.
      [kept, "content-visibility: hidden; height: 200px", false], [removed, "content-visibility: hidden; height: 200px", false],
      [removed, "content-visibility: auto", true],
    ];
    for (const [target, frame, resolved] of states) {
      style(target, frame);
      const after = await check();
      const name = `target { ${target} } around it { ${frame} }`;
      const { results } = await compareReports(before, after);
      const evaluations = JSON.stringify(after.documents[0]!.evaluations.filter((e) => e.stableIdentity?.status === "unique"));
      assert.equal(results.length, 1, name);
      assert.equal(results[0]!.status, resolved ? "resolved" : "not-sufficiently-measured", `${name}: ${JSON.stringify(results)} ${evaluations}`);
      assert.ok(results[0]!.reasons.includes(resolved ? "positive-target-measurement" : "target-not-positively-measured"), `${name}: ${JSON.stringify(results)} ${evaluations}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
