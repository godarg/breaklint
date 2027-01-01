import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, it } from "node:test";

import { collisionSources, discoverLocalAssets } from "../../src/acquire/render-run.ts";
import { PRIMITIVES_SOURCE } from "../../src/measure/primitives.ts";
import {
  buildSourceModel,
  compareControlSignatures,
  CONTROL_SIGNATURE_SOURCE,
  inputIdentity,
  validateInjectedProvenance,
  validateSnapshotInvariants,
} from "../../src/measure/snapshot.ts";
import { injectSourceIds } from "../../src/source/inject.ts";
import { detectCollision } from "../../src/source/collision.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { runDocument } from "../../src/core/engine.ts";
import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import { SNAPSHOT_SCHEMA_VERSION, READABLE_SNAPSHOT_SCHEMA_VERSIONS } from "../../src/core/enums.ts";
import type { Snapshot } from "../../src/core/types.ts";

describe("the live snapshot seam", () => {
  it("takes author identity and the whole signature from source text", () => {
    const source = '<!doctype html><section id="chapter"><p>whole <em>source</em> block</p></section>';
    const injected = injectSourceIds(source, "book.html");
    const model = buildSourceModel(injected.html, "book.html");
    const chapter = Object.values(model.blocks).find((block) => block.authorId === "chapter");
    assert.ok(chapter);
    assert.equal(chapter.blockSignature, "whole source block");
    assert.ok(model.runs.some((run) => run.text.includes("source") && run.ancestorTags.includes("em")));
  });

  it("binds blocked/loaded outcomes and redirect hops into input identity", () => {
    const base = {
      html: "<p>x</p>", browserVersion: "Browser/1", platform: "test", fontFamilies: [],
      resources: [{
        requestedUri: "https://example.invalid/a", resolvedUri: "https://example.invalid/b",
        scheme: "https", origin: "https://example.invalid", status: 200, bytes: 3, sha256: "abc",
        outcome: "loaded" as const,
      }],
      redirects: [{ from: "https://example.invalid/a", to: "https://example.invalid/b", status: 302 }],
    };
    const loaded = inputIdentity(base);
    const blocked = inputIdentity({ ...base, resources: [{ ...base.resources[0]!, status: null, bytes: 0, sha256: null, outcome: "blocked" as const }] });
    assert.notEqual(loaded.resourcesHash, blocked.resourcesHash);
    assert.equal(loaded.resources[0]!.outcome, "loaded");
    assert.deepEqual(loaded.redirects, base.redirects);
  });

  it("rejects a source-map offset that no longer points to the source opening tag", () => {
    const source = '<!doctype html><p id="target">text</p>';
    const injected = injectSourceIds(source, "book.html");
    injected.map.s0000!.offset += 1;
    const validation = validateInjectedProvenance(source, injected);
    assert.equal(validation.ok, false);
    assert.match(validation.issues.join("\n"), /does not point to a source opening tag/u);
  });

  it("treats HTML handlers and SVG scripts as script surfaces for the paired control", () => {
    for (const source of [
      '<!doctype html><img onerror="window.x=1">',
      '<!doctype html><svg><script>window.x=1</script></svg>',
    ]) {
      const injected = injectSourceIds(source, "active.html");
      assert.equal(buildSourceModel(injected.html, "active.html").scriptBearing, true);
    }
  });

  it("a style-only difference is a §10.5 failure even when every other quantity is equal", () => {
    const base = { pages: 1, geometry: "p:0,0,10,10", text: "same", style: "color:black", resources: "" };
    const changed = compareControlSignatures({ ...base, style: "color:red" }, base, { ids: new Map(), blocks: {} });
    assert.equal(changed.equal, false);
    assert.deepEqual(changed.changed, ["style"]);
  });

  it("the in-browser control payload reads every contract-required style field", () => {
    // This pins the production payload, not just compareControlSignatures(). Removing one read
    // must make the mutation red before a browser fixture has a chance to mask it.
    for (const field of ["s.color", "s.backgroundColor", "s.fontWeight", "s.textDecorationLine"]) {
      assert.ok(CONTROL_SIGNATURE_SOURCE.includes(field), `the control payload stopped reading ${field}`);
    }
  });

  it("the in-browser control payload reads DOM, inline and CSSOM resource URIs", () => {
    for (const seam of ["P.styleSheets()", "P.sheetRules(sheet)", '"srcset"', "addCssResources"]) {
      assert.ok(CONTROL_SIGNATURE_SOURCE.includes(seam), `the resource control stopped reading ${seam}`);
    }
  });

  it("the paired control signs the whole page, including generated margin boxes", () => {
    assert.equal(CONTROL_SIGNATURE_SOURCE.includes(".pagedjs_page_content"), false);
    assert.ok(CONTROL_SIGNATURE_SOURCE.includes('P.all(page, "*")'));
    assert.ok(CONTROL_SIGNATURE_SOURCE.includes("P.text(page)"));
  });

  it("captures the font/image barrier and CSSOM resource getters before author scripts", () => {
    for (const seam of [
      "fontsReady", "fontFaces", "fontStatus", "fontFamily", "imageUri",
      "styleSheets", "sheetHref", "sheetRules", "ruleCssText", "nestedRules",
    ]) {
      assert.ok(PRIMITIVES_SOURCE.includes(`${seam}:`), `${seam} is absent from the pristine boundary`);
    }
    for (const call of ["P.styleSheets()", "P.sheetHref(sheet)", "P.sheetRules(sheet)", "P.ruleCssText(rule)"]) {
      assert.ok(CONTROL_SIGNATURE_SOURCE.includes(call), `${call} is not used by the control signature`);
    }
    assert.equal(CONTROL_SIGNATURE_SOURCE.includes("document.styleSheets"), false);
    for (const getter of ["mutationTypeGet", "mutationAttributeNameGet", "mutationType:", "mutationAttributeName:"]) {
      assert.ok(PRIMITIVES_SOURCE.includes(getter), `runtime SID mutation reads an author-poisonable getter: ${getter}`);
    }
  });

  it("fails closed on mutated §9 cause, epoch, line, SVG, justify and blank invariants", () => {
    const corpus = loadCorpus();
    const base = structuredClone(corpus.find((item) => item.name === "widow-trigger")!.snapshot);
    const mutations: Array<{ name: string; snapshot: typeof base }> = [];

    const cause = structuredClone(base);
    cause.pages[0]!.incomingBreakCause = { kind: "unknown", determinedBy: "break-token", cascadeHint: null };
    mutations.push({ name: "cause", snapshot: cause });

    const invalidCauseEnum = structuredClone(base);
    (invalidCauseEnum.pages[0]!.incomingBreakCause as { kind: string }).kind = "invented";
    mutations.push({ name: "cause-enum", snapshot: invalidCauseEnum });

    const boundary = structuredClone(base);
    assert.ok(boundary.pages.length > 1);
    boundary.pages[0]!.outgoingBreakCause = {
      kind: "unknown", determinedBy: "undetermined", cascadeHint: null,
    };
    mutations.push({ name: "boundary-reconciliation", snapshot: boundary });

    const epoch = structuredClone(base);
    epoch.pages.push({ ...structuredClone(epoch.pages[0]!), epoch: epoch.pages[0]!.epoch + 1 });
    mutations.push({ name: "epoch", snapshot: epoch });

    const line = structuredClone(base);
    line.blocks[0]!.lines = null;
    delete line.blocks[0]!.notMeasuredReason;
    mutations.push({ name: "line", snapshot: line });

    const referencedLine = structuredClone(base);
    referencedLine.blocks[0]!.lines = [987_654];
    mutations.push({ name: "referenced-line", snapshot: referencedLine });

    const svg = structuredClone(corpus.find((item) => item.name === "svg-overflow-trigger")!.snapshot);
    svg.svg[0]!.measurable = false;
    delete svg.svg[0]!.reason;
    mutations.push({ name: "svg", snapshot: svg });

    const justify = structuredClone(corpus.find((item) => item.name === "word-spacing-trigger")!.snapshot);
    const justifiedBlock = justify.blocks.find((block) => block.effectiveStyle.textAlign === "justify")!;
    justify.textLines.find((item) => item.blockKey === justifiedBlock.nodeKey)!.wordBoxes = null;
    mutations.push({ name: "justify", snapshot: justify });

    // Snapshot 5: a block the rules cannot classify — no computed display, or a margin-copy count
    // that is not a count, or margin copies of an element without a source id.
    const noDisplay = structuredClone(base);
    (noDisplay.blocks[0] as { display?: string }).display = "";
    mutations.push({ name: "display-absent", snapshot: noDisplay });
    const missingDisplay = structuredClone(base);
    delete (missingDisplay.blocks[0] as { display?: string }).display;
    mutations.push({ name: "display-missing", snapshot: missingDisplay });
    const badCopies = structuredClone(base);
    badCopies.blocks[0]!.marginCopies = -1;
    mutations.push({ name: "margin-copies-negative", snapshot: badCopies });
    const fractionalCopies = structuredClone(base);
    fractionalCopies.blocks[0]!.marginCopies = 1.5;
    mutations.push({ name: "margin-copies-fractional", snapshot: fractionalCopies });
    const sidlessCopies = structuredClone(base);
    Object.assign(sidlessCopies.blocks[0]!, { sid: null, marginCopies: 2 });
    mutations.push({ name: "margin-copies-without-sid", snapshot: sidlessCopies });
    // Also Snapshot 5: the flow facts (`float`, `position`) that tell a nested block in the flow from
    // one beside it, and the boundary-hyphen mark.
    const noFloat = structuredClone(base);
    delete (noFloat.blocks[0] as { float?: string }).float;
    mutations.push({ name: "float-missing", snapshot: noFloat });
    const noPosition = structuredClone(base);
    (noPosition.blocks[0] as { position?: string }).position = "";
    mutations.push({ name: "position-absent", snapshot: noPosition });
    const badHyphen = structuredClone(base);
    (badHyphen.blocks[0] as unknown as { boundaryHyphen: unknown }).boundaryHyphen = "yes";
    mutations.push({ name: "boundary-hyphen-not-boolean", snapshot: badHyphen });
    const noOwnText = structuredClone(base);
    delete (noOwnText.textLines[0] as { ownText?: boolean }).ownText;
    mutations.push({ name: "own-text-missing", snapshot: noOwnText });

    // The corpus snapshot is not free of issues itself, so "not ok" alone would not show that
    // these checks exist: each Snapshot 5 mutation must produce its own issue.
    for (const [snapshot, issue] of [
      [noDisplay, "computed display is absent"], [missingDisplay, "computed display is absent"],
      [badCopies, "marginCopies is not a count"], [fractionalCopies, "marginCopies is not a count"],
      [sidlessCopies, "margin copies without a source id"], [noFloat, "computed float is absent"],
      [noPosition, "computed position is absent"], [badHyphen, "boundaryHyphen is not a boolean"],
      [noOwnText, "ownText is not a boolean"],
    ] as const) {
      const issues = validateSnapshotInvariants(snapshot, { sourceMapInjection: true }).issues;
      assert.ok(issues.some((item) => item.endsWith(issue)), `the invariant gate does not name "${issue}": ${JSON.stringify(issues.slice(0, 3))}`);
    }

    const blank = structuredClone(base);
    blank.pages[0]!.blank = true;
    blank.pages[0]!.fill.net = 0.5;
    mutations.push({ name: "blank", snapshot: blank });

    for (const mutation of mutations) {
      const result = validateSnapshotInvariants(mutation.snapshot, { sourceMapInjection: true });
      assert.equal(result.ok, false, `${mutation.name} mutation escaped the runtime invariant gate`);
    }
  });

  it("distinguishes measured zero lines from an unmeasured null without a reason (V-M2-J)", () => {
    const base = structuredClone(loadCorpus().find((item) => item.name === "widow-trigger")!.snapshot);
    const baselineIssues = validateSnapshotInvariants(base, { sourceMapInjection: true }).issues;
    const measuredEmpty = structuredClone(base);
    measuredEmpty.blocks[0]!.lines = [];
    assert.deepEqual(validateSnapshotInvariants(measuredEmpty, { sourceMapInjection: true }).issues, baselineIssues);

    const silentlyAbsent = structuredClone(base);
    silentlyAbsent.blocks[0]!.lines = null;
    delete silentlyAbsent.blocks[0]!.notMeasuredReason;
    const absentIssues = validateSnapshotInvariants(silentlyAbsent, { sourceMapInjection: true }).issues;
    assert.ok(absentIssues.length > baselineIssues.length);
    assert.ok(absentIssues.some((issue) => issue.includes("lines absent without reason")));
  });

  it("requires a complete inspected-input map even for producer-bound output", () => {
    const normal = structuredClone(loadCorpus().find((item) => item.name === "widow-trigger")!.snapshot);
    const sid = normal.blocks.find((block) => block.sid !== null)!.sid!;
    delete normal.source.map[sid];
    assert.ok(
      validateSnapshotInvariants(normal, { sourceMapInjection: true }).issues.some((issue) => issue.includes(`sid ${sid} has no SourceRef`)),
      "ordinary injection must remain complete",
    );

    const producerBound = structuredClone(normal);
    producerBound.source.provenance = {
      binding: "producer-bound",
      copyIntegrity: "verified",
      sourceRole: "exact-original-range",
      producerId: "test-producer",
      receiptHash: null,
      diagnostics: [],
    };
    assert.ok(
      validateSnapshotInvariants(producerBound, { sourceMapInjection: true }).issues.some((issue) => issue.includes(`sid ${sid} has no SourceRef`)),
      "producer provenance must not erase the inspected input artefact location",
    );
  });

  it("serves only referenced local assets and rejects sibling and symlink escapes", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-assets-"));
    const outside = mkdtempSync(join(tmpdir(), "breaklint-outside-"));
    try {
      mkdirSync(join(root, "images"));
      writeFileSync(join(root, "doc.html"), "fixture");
      writeFileSync(join(root, "images", "allowed.png"), "allowed");
      writeFileSync(join(root, "secret.txt"), "must not be served");
      writeFileSync(join(outside, "outside.txt"), "outside");
      symlinkSync(join(outside, "outside.txt"), join(root, "escape.txt"));

      const assets = discoverLocalAssets(
        '<!doctype html><img src="images/allowed.png"><a href="escape.txt">x</a>',
        join(root, "doc.html"),
      );
      assert.equal(assets.has("/images/allowed.png"), true);
      assert.equal(assets.has("/secret.txt"), false, "an unreferenced sibling became loopback-readable");
      assert.equal(assets.has("/escape.txt"), false, "a symlink escaped the real input root");
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("discovers every local CSS syntax and resolves distribution-root membership semantically", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-css-assets-"));
    const outside = mkdtempSync(join(tmpdir(), "breaklint-css-outside-"));
    try {
      mkdirSync(join(root, "css"));
      mkdirSync(join(root, "img"));
      writeFileSync(join(root, "doc.html"), "fixture");
      writeFileSync(join(root, "img", "safe.png"), "safe");
      writeFileSync(join(root, "img", "inline.png"), "inline");
      writeFileSync(join(root, "img", "attribute.png"), "attribute");
      writeFileSync(join(outside, "outside.png"), "outside");
      symlinkSync(join(outside, "outside.png"), join(root, "img", "escape.png"));
      writeFileSync(join(root, "css", "nested.css"), ".nested{background:url(../img/safe.png)}");
      writeFileSync(join(root, "css", "quoted.css"), ".quoted{color:black}");
      const css =
        `@import url(nested.css); @import 'quoted.css'; ` +
        `.safe{background:url(../img/safe.png)} ` +
        `.escape{background:url(../img/escape.png)} ` +
        `.outside{background:url(../../${basename(outside)}/outside.png)}`;
      writeFileSync(join(root, "css", "main.css"), css);
      const html =
        `<link href=css/main.css rel=stylesheet>` +
        `<style>.inline{background:url("img/inline.png")}</style>` +
        `<div style="background:url(img/attribute.png)"></div>`;

      const assets = discoverLocalAssets(html, join(root, "doc.html"));
      for (const route of [
        "/css/main.css", "/css/nested.css", "/css/quoted.css", "/img/safe.png",
        "/img/inline.png", "/img/attribute.png",
      ]) {
        assert.equal(assets.has(route), true, `${route} was a legitimate referenced asset but was denied`);
      }
      assert.equal(assets.has("/img/escape.png"), false);

      const model = buildSourceModel(html, join(root, "doc.html"), [{ origin: join(root, "css", "main.css"), text: css }]);
      const safe = model.uriRefs.find((ref) => ref.rawValue === "../img/safe.png");
      const lexicalEscape = model.uriRefs.find((ref) => ref.rawValue.includes(basename(outside)));
      const symlinkEscape = model.uriRefs.find((ref) => ref.rawValue === "../img/escape.png");
      assert.equal(safe?.insideDistributionRoot, true);
      assert.match(safe?.resolvedUri ?? "", /\/img\/safe\.png$/u);
      assert.equal(lexicalEscape?.insideDistributionRoot, false);
      assert.equal(symlinkEscape?.insideDistributionRoot, false);
      assert.ok(model.uriRefs.some((ref) => ref.rawValue === "img/inline.png"));
      assert.ok(model.uriRefs.some((ref) => ref.rawValue === "img/attribute.png"));
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("counts a name that begins or ends with two dots as inside the folder", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-dot-names-"));
    try {
      const names = ["..stil.css", "..bilder/a.png", "alt../b.png"];
      for (const folder of ["..bilder", "alt.."]) mkdirSync(join(root, folder));
      for (const name of names) writeFileSync(join(root, name), "");
      const html = '<link rel="stylesheet" href="..stil.css"><img src="..bilder/a.png"><img src="alt../b.png"><img src="../c.png">';
      assert.deepEqual([...discoverLocalAssets(html, join(root, "doc.html")).keys()].sort(), names.map((name) => `/${name}`).sort());
      const inside = Object.fromEntries(buildSourceModel(html, join(root, "doc.html")).uriRefs.map((ref) => [ref.rawValue, ref.insideDistributionRoot]));
      assert.deepEqual(inside, { "..stil.css": true, "..bilder/a.png": true, "alt../b.png": true, "../c.png": false });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("scans root-relative stylesheets through the same canonical resolver that serves them", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-root-css-"));
    try {
      mkdirSync(join(root, "css"));
      writeFileSync(join(root, "doc.html"), "fixture");
      writeFileSync(join(root, "css", "book.css"), 'p[data-bl-sid]{color:red}');
      const html = '<link rel="stylesheet" href="/css/book.css"><p>x</p>';
      assert.equal(discoverLocalAssets(html, join(root, "doc.html")).has("/css/book.css"), true);
      const collision = detectCollision(collisionSources(html, join(root, "doc.html")));
      assert.equal(collision.collided, true);
      assert.ok(collision.occurrences.some((item) => item.origin.endsWith("/css/book.css")));
      const ref = buildSourceModel(html, join(root, "doc.html")).uriRefs.find((item) => item.rawValue === "/css/book.css");
      assert.equal(ref?.insideDistributionRoot, true);
      assert.match(ref?.resolvedUri ?? "", /\/css\/book\.css$/u);
      assert.equal(ref?.resolvedUri.startsWith("file:///css/"), false, "root-relative URI escaped the document root");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a reserved selector imported from an inline style", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-inline-import-"));
    try {
      writeFileSync(join(root, "doc.html"), "fixture");
      writeFileSync(join(root, "theme.css"), "p[data-bl-sid]{color:red}");
      const html = '<style>@import "theme.css";</style><p>x</p>';
      const collision = detectCollision(collisionSources(html, join(root, "doc.html")));
      assert.equal(collision.collided, true, "an inline @import must enter the fail-closed collision scan");
      assert.ok(collision.occurrences.some((item) => item.origin.endsWith("/theme.css")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the engine honors its explicit snapshot reader contract", () => {
  /**
   * Snapshot 5 grew required fields before its release. A stamp-5 snapshot written before them —
   * without `float`, `position`, `boundaryHyphen` or a line's `ownText` — carries the right stamp and
   * the wrong shape, and read as it is it misjudges: no own text anywhere, so no widow or orphan is
   * ever measured on it. It is refused (exit 3), naming the fields.
   */
  it("refuses a stamp-5 snapshot that lacks a field stamp 5 requires, and names it", () => {
    const config = resolveConfig({ file: {}, cli: {} });
    const engine = { failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config) };
    const current = structuredClone(loadCorpus().find((item) => item.name === "widow-trigger")!.snapshot);
    const judged = runDocument({ path: "doc.html", snapshot: current, infrastructure: [] }, engine).report;
    assert.ok(judged.findings.some((finding) => finding.ruleId === "layout/widow"), "premise: the complete snapshot is judged");
    const strip: [string, (snapshot: Snapshot) => void][] = [
      ["BlockRecord.float", (snapshot) => { delete (snapshot.blocks[0] as { float?: string }).float; }],
      ["BlockRecord.position", (snapshot) => { delete (snapshot.blocks[1] as { position?: string }).position; }],
      ["BlockRecord.boundaryHyphen", (snapshot) => { delete (snapshot.blocks[0] as { boundaryHyphen?: boolean }).boundaryHyphen; }],
      ["TextLine.ownText", (snapshot) => { for (const line of snapshot.textLines) delete (line as { ownText?: boolean }).ownText; }],
      ["BlockRecord.display", (snapshot) => { delete (snapshot.blocks[0] as { display?: string }).display; }],
    ];
    for (const [field, remove] of strip) {
      const old = structuredClone(current);
      old.schemaVersion = 5;
      remove(old);
      const report = runDocument({ path: "doc.html", snapshot: old, infrastructure: [] }, engine).report;
      assert.equal(report.verdict, "infrastructure", `a snapshot without ${field} was judged`);
      assert.deepEqual(report.findings, []);
      assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && event.detail.includes(field)), field);
    }
  });

  /**
   * The rules read fields Snapshot 5 added (`BlockRecord.display`, `marginCopies`). A snapshot
   * predating those required fields lacks them, and a rule reading an absent field misjudges
   * rather than fails: an undefined `display` is not "contents", so every box-less block would pass as unrendered. The
   * engine accepts only its explicit reader set and refuses malformed required fields (exit 3).
   */
  it("refuses an unsupported stamp; stamps without the later inventories keep the existing rules and invent none", () => {
    const config = resolveConfig({ file: {}, cli: {} });
    const engine = { failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config) };
    const current = structuredClone(loadCorpus().find((item) => item.name === "too-tall-trigger")!.snapshot);
    assert.equal(current.schemaVersion, SNAPSHOT_SCHEMA_VERSION);
    assert.equal(SNAPSHOT_SCHEMA_VERSION, 9);
    assert.deepEqual(READABLE_SNAPSHOT_SCHEMA_VERSIONS, [5, 6, 7, 8, 9]);
    const judged = runDocument({ path: "doc.html", snapshot: current, infrastructure: [] }, engine).report;
    assert.ok(judged.findings.length > 0, "premise: the current-stamp snapshot is judged");
    for (const stamp of [5, 6]) {
      const legacy = { ...structuredClone(current), schemaVersion: stamp };
      delete legacy.figureIndex;
      delete legacy.tableIndex;
      const report = runDocument({ path: "doc.html", snapshot: legacy, infrastructure: [] }, engine).report;
      assert.equal(report.verdict, judged.verdict, `supported schema ${stamp} lost the existing rules`);
      assert.deepEqual(report.findings.map(finding => finding.ruleId), judged.findings.map(finding => finding.ruleId));
      const requested = resolveConfig({ file: {}, cli: { only: ["layout/table-header-not-repeated"] } });
      const missingInventory = runDocument({ path: "doc.html", snapshot: legacy, infrastructure: [] }, {
        failOn: requested.failOn, activeRules: requested.activeRules, optionsByRule: requested.optionsByRule,
        coverageFloors: coverageFloorMap(requested),
      }).report;
      assert.equal(missingInventory.verdict, "insufficient-coverage", `schema ${stamp} invented a table inventory`);
      assert.deepEqual(missingInventory.findings, []);
      assert.equal(missingInventory.notMeasured[0]?.reason, "env/table-index-unavailable");
    }
    for (const stamp of [4, 10]) {
      const old = { ...structuredClone(current), schemaVersion: stamp };
      const report = runDocument({ path: "doc.html", snapshot: old, infrastructure: [] }, engine).report;
      assert.equal(report.verdict, "infrastructure", `a schema ${stamp} snapshot was judged`);
      assert.deepEqual(report.findings, []);
      assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && /snapshot is schema/u.test(event.detail)));
    }
    // Snapshot 8's paint facts are optional, but present ones must be well-formed: an unknown
    // decoration or a negative ink count would read as "paints nothing" or "holds nothing".
    for (const paint of [{ decoration: ["border"], inkElements: 0 }, { decoration: [], inkElements: -1 }, { decoration: "none", inkElements: 0 }]) {
      const malformed = structuredClone(current);
      (malformed.blocks[0] as unknown as { paint: unknown }).paint = paint;
      const report = runDocument({ path: "doc.html", snapshot: malformed, infrastructure: [] }, engine).report;
      assert.equal(report.verdict, "infrastructure", `malformed paint ${JSON.stringify(paint)} was judged`);
      assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && event.detail.includes("BlockRecord.paint")));
    }
    // So is `painted`: absent is unknown, a boolean is the browser's answer, anything else is refused.
    for (const painted of ["true", 1, null]) {
      const malformed = structuredClone(current);
      (malformed.blocks[0] as unknown as { painted: unknown }).painted = painted;
      const report = runDocument({ path: "doc.html", snapshot: malformed, infrastructure: [] }, engine).report;
      assert.equal(report.verdict, "infrastructure", `malformed painted ${JSON.stringify(painted)} was judged`);
      assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && event.detail.includes("BlockRecord.painted")));
    }
    for (const painted of [true, false, undefined]) {
      const valid = structuredClone(current);
      if (painted === undefined) delete (valid.blocks[0] as { painted?: boolean }).painted;
      else valid.blocks[0]!.painted = painted;
      const report = runDocument({ path: "doc.html", snapshot: valid, infrastructure: [] }, engine).report;
      assert.notEqual(report.verdict, "infrastructure", `painted ${String(painted)} was refused`);
    }
  });

  it("refuses a snapshot whose inventories contradict each other or miss a part the engine walks: exit 3, never clean and never a throw", () => {
    // Read before the rules run and outside their try/catch, so a gap here threw, or was judged as if nothing were there.
    const config = resolveConfig({ file: {}, cli: {} });
    const engine = { failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config) };
    const find = (test: (snapshot: Snapshot) => boolean) => loadCorpus().find((item) => test(item.snapshot))!.snapshot;
    const plain = find((snapshot) => snapshot.pages.length > 1 && snapshot.blocks.length > 0);
    const drawn = find((snapshot) => snapshot.svg.some((svg) => svg.texts.length > 0));
    const worded = find((snapshot) => snapshot.textRuns.length > 0);
    const lined = find((snapshot) => snapshot.textLines.length > 0);
    const judge = (snapshot: Snapshot, extra: Partial<Parameters<typeof runDocument>[0]> = {}) => runDocument({ path: "doc.html", snapshot, infrastructure: [], ...extra }, engine).report;
    for (const complete of [plain, drawn, worded, lined]) assert.equal(judge(structuredClone(complete)).infrastructure.length, 0, "premise: the complete snapshot is judged");
    const damaged: [field: string, from: Snapshot, damage: (snapshot: any) => void][] = [
      ["BlockRecord.page", plain, (s) => { s.pages = []; }],
      ["BlockRecord.page", plain, (s) => { s.blocks[0].page = 99; }],
      ["BlockRecord.page", plain, (s) => { delete s.blocks[0].page; }],
      ["PageRecord.pageNumber", plain, (s) => { s.pages[1].pageNumber = s.pages[0].pageNumber; }],
      ["PageRecord.pageNumber", plain, (s) => { delete s.pages[0].pageNumber; }],
      ["SvgRecord.page", drawn, (s) => { s.svg[0].page = 0; }],
      ["Snapshot.source", plain, (s) => { delete s.source; }],
      ["Snapshot.source", plain, (s) => { s.source = null; }],
      ["Snapshot.source", plain, (s) => { s.source = []; }],
      ["SvgRecord.texts", drawn, (s) => { s.svg = [{ texts: null }]; }],
      ["SvgRecord.texts", drawn, (s) => { s.svg[0].texts = null; s.svg[0].textTargetsCapped = true; }],
      ["SvgRecord.texts", drawn, (s) => { s.svg[0].texts = [null]; }],
      ["SvgRecord.texts", drawn, (s) => { delete s.svg[0].texts; }],
      ["BlockRecord.marginCopies", plain, (s) => { s.blocks[0].marginCopies = -1; }],
      // Text whose block is gone lies on no page either; the type rules judged it, and the run was clean.
      ["Snapshot.pages", worded, (s) => { s.pages = []; s.blocks = []; s.textLines = []; s.textRuns = []; s.svg = []; }],
      ["TextRun.blockKey", worded, (s) => { s.pages = []; s.blocks = []; s.svg = []; }],
      ["TextRun.blockKey", worded, (s) => { s.textRuns[0].blockKey = "bl:gone:0"; }],
      ["TextLine.blockKey", lined, (s) => { s.textLines[0].blockKey = "bl:gone:0"; }],
      ["TextLine.blockKey", lined, (s) => { delete s.textLines[0].blockKey; }],
      // The other way round: a block or an SVG whose measurement is gone was judged as one without a fault.
      ["BlockRecord.lines", lined, (s) => { s.textLines = []; }],
      ["BlockRecord.lines", lined, (s) => { s.textLines.pop(); }],
      ["BlockRecord.lines", lined, (s) => { delete s.blocks[0].lines; }],
      ["BlockRecord.box", plain, (s) => { delete s.blocks[0].box.height; }],
      ["TextLine.box", lined, (s) => { s.textLines[0].box = null; }],
      ["SvgRecord.viewportScreen", drawn, (s) => { s.svg[0].viewportScreen.x = null; }],
      ["SvgTextTarget.boxScreen", drawn, (s) => { delete s.svg.find((svg: any) => svg.texts.length > 0).texts[0].boxScreen.width; }],
      ["SvgRecord.texts", drawn, (s) => { s.svg.find((svg: any) => svg.measurable && svg.texts.length > 0).texts = []; }],
      ["Snapshot.textRuns", worded, (s) => { s.textRuns = [null]; }],
      ["Snapshot.textRuns", worded, (s) => { s.textRuns = {}; }],
      ["TextRun.lang", worded, (s) => { s.textRuns[0].lang = 4; }],
      ["Snapshot.source.files", plain, (s) => { s.source.files = [null]; }],
      ["Snapshot.source.files", plain, (s) => { s.source.files = {}; }],
      ["BlockRecord.clippedAway", plain, (s) => { s.blocks[0].clippedAway = "yes"; }],
      ["SvgTextTarget.clipped", drawn, (s) => { s.svg.find((svg: any) => svg.texts.length > 0).texts[0].clipped = 1; }],
    ];
    for (const [index, [field, from, damage]] of damaged.entries()) {
      for (const extra of [{}, { sourceIdentity: { bySid: {}, inventory: { complete: true, omittedCount: 0, reason: null } } }]) {
        const snapshot = structuredClone(from);
        damage(snapshot);
        const report = judge(snapshot, extra);
        assert.deepEqual([report.verdict, report.findings], ["infrastructure", []], `case ${index}: ${field}`);
        assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && event.detail.includes(field)), `case ${index}: ${field}: ${JSON.stringify(report.infrastructure)}`);
      }
    }
  });
});
