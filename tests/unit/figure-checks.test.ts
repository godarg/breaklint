import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { assembleSnapshot, buildSourceModel, inputIdentity, type AssembleSnapshotInput } from "../../src/measure/snapshot.ts";
import { injectSourceIds } from "../../src/source/inject.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { exitCodeFor, runDocument } from "../../src/core/engine.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import type { Snapshot } from "../../src/core/types.ts";
import { resolveConfig } from "../../src/config/resolve.ts";
import { findingsReportState } from "../fixtures/report-states.ts";
import { figureBodyIdentity } from "../../src/source/figure-index.ts";

it("indexes source captions, inline duplicate IDs and local reference groups", () => {
  const html = readFileSync(new URL("../fixtures/figures/references.html", import.meta.url), "utf8");
  const model = buildSourceModel(injectSourceIds(html, "references.html").html, "references.html");
  assert.ok(Object.hasOwn(model, "figureIndex"), "source semantic inventory is not collected");
  assert.equal(model.figureIndex.ids.repeated, 2);
  assert.equal(model.figureIndex.referenceBlocks.length, 3);
  assert.deepEqual(model.figureIndex.referenceBlocks.flatMap(g => g.references.map(r => r.targetId)), ["plot", "missing-a", "missing-b", "repeated"]);
});

it("inventories named anchors and table references with ID precedence and honest legacy coverage", () => {
  const html = '<a name="old"></a><a id="both" name="both"></a><a name="both"></a><p><a href="#old">Abbildung 1</a> <a href="#both">Table 2</a> <a href="#absent">Tab. 3</a></p>';
  const index = buildSourceModel(injectSourceIds(html, "legacy-anchors.html").html, "legacy-anchors.html").figureIndex;
  assert.deepEqual({ ...index.ids }, { both: 1 });
  assert.deepEqual({ ...index.namedAnchors }, { old: 1, both: 2 });
  assert.deepEqual(index.referenceBlocks.flatMap(g => g.references.map(r => r.targetId)), ["old", "both", "absent"]);
  const snapshot = sample("figure-reference-trigger");
  snapshot.figureIndex!.ids = index.ids; snapshot.figureIndex!.namedAnchors = index.namedAnchors!;
  snapshot.figureIndex!.referenceBlocks[0]!.references = index.referenceBlocks[0]!.references;
  const result = judge(snapshot, "figure/dangling-reference");
  assert.equal(result.findings.length, 1); assert.equal(result.findings[0]!.measurement.value, 1);
  assert.match(result.findings[0]!.message, /"absent"/u); assert.doesNotMatch(result.findings[0]!.message, /"old"|"both"/u);
  snapshot.schemaVersion = 6; delete snapshot.figureIndex!.namedAnchors;
  const legacy = judge(snapshot, "figure/dangling-reference");
  assert.deepEqual(legacy.findings, []); assert.equal(legacy.coverage["figure/dangling-reference"]!.measured, 0);
});

it("registers useful figure checks as warning and default-off", () => {
  const config = resolveConfig({ file: {}, cli: {} });
  for (const id of ["figure/caption-separated", "figure/dangling-reference"]) {
    const rule = RULES_BY_ID.get(id);
    assert.ok(rule, `missing requested rule ${id}`);
    assert.equal(rule.severity, "warn");
    assert.equal(rule.calibrated, false);
    assert.ok(!config.activeRules.some(r => r.id === id));
  }
});

const corpus = loadCorpus();
function sample(name: string): Snapshot { return structuredClone(corpus.find(entry => entry.name === name)!.snapshot); }
function judge(snapshot: Snapshot, id: string) {
  const rule = RULES_BY_ID.get(id)!;
  return runDocument({ path: "authored.html", snapshot, infrastructure: [] }, { activeRules: [rule], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
}

// This oracle is authored source text, not the figure index returned by the assembler. Each
// prose paragraph contains a pair of straight quotes; the code pair must remain excluded.
const INVENTORY_SOURCE = '<html lang="de"><body><figure id="plot"><svg width="80" height="40"><text>BODY</text></svg><figcaption id="caption">Figure 1</figcaption></figure><p id="first">Er sagte "alpha".</p><p id="second">Sie sagte "beta". <a href="#missing">Figure 2</a></p><p id="code"><code>code "quote"</code></p></body></html>';
const INVENTORY_TEXT = ['Er sagte "alpha".', 'Sie sagte "beta". Figure 2', 'code "quote"'];
function inventoryInput(mapped: boolean): AssembleSnapshotInput {
  const injected = injectSourceIds(INVENTORY_SOURCE, "inventory.html");
  const html = mapped ? injected.html : INVENTORY_SOURCE;
  const model = buildSourceModel(html, "inventory.html");
  const base = sample("straight-quotes-trigger");
  const rawBlocks = INVENTORY_TEXT.map((plainText, index) => {
    const { authorId: _authorId, blockSignature: _signature, fragmentIndex: _fragmentIndex, fragmentCount: _fragmentCount, ...block } = base.blocks[0]!;
    const authorId = ["first", "second", "code"][index];
    const sid = Object.values(model.blocks).find(item => item.authorId === authorId)?.sid ?? null;
    return { ...block, nodeKey: `paragraph-${index}`, sid, lines: [], sourceOrder: index, sourceIdentity: `authored-paragraph-${index}`, plainText };
  });
  return {
    raw: { pages: base.pages, blocks: rawBlocks, textLines: [], svg: [], figureBodies: [], requestedUrls: [], fontFamilies: [], control: { pages: 1, geometry: "", text: "", style: "", resources: "" } },
    collector: { pages: [{ index: 0, reconciled: true, hasBreakToken: false, decisionAtLayout: null, decisionAfterRender: null, firstSid: null, lastSid: null, startSid: null, blank: false, epoch: 0 }], hooks: {}, discardedRecords: 0, unreconciledPages: 0, attributeDrift: [], epochCount: 1 },
    sourceModel: model, sourceMap: mapped ? injected.map : {}, sourceMapInjection: mapped,
    renderer: "unit", browserVersion: "unit", layoutSource: { engine: "pagedjs", version: "0.4.3" }, platform: "test", locale: "de-DE", freezeSignature: "unit", freezeRetries: 0,
    inputIdentity: inputIdentity({ html, browserVersion: "unit", platform: "test", fontFamilies: [], resources: [] }), evidenceOverlayApplied: false, resources: [],
  };
}

it("keeps legacy checks measurable without a complete source-bound figure inventory", () => {
  for (const condition of ["no-map", "incomplete", "missing-figure-ref", "missing-caption-ref", "missing-reference-block-ref"]) {
    const input = inventoryInput(condition !== "no-map");
    if (condition === "incomplete") {
      const sid = input.sourceModel.figureIndex.figures[0]!.sid;
      const injected = injectSourceIds(INVENTORY_SOURCE, "inventory.html").html;
      input.sourceModel = buildSourceModel(injected.replace(` data-bl-sid="${sid}"`, ""), "inventory.html");
      assert.equal(input.sourceModel.figureIndex.complete, false, "control must actually lack authored figure identity");
    }
    if (condition === "missing-figure-ref") delete input.sourceMap[input.sourceModel.figureIndex.figures[0]!.sid];
    if (condition === "missing-caption-ref") delete input.sourceMap[input.sourceModel.figureIndex.figures[0]!.captionSids[0]!];
    if (condition === "missing-reference-block-ref") {
      const referenceSid = input.sourceModel.figureIndex.referenceBlocks[0]!.sid;
      delete input.sourceMap[referenceSid];
      // The missing reference owner is not a collected paragraph in this control. Other mapped
      // blocks retain their genuine SourceRefs, so the existing invariant is not bypassed.
      input.raw.blocks = input.raw.blocks.filter(block => block.sid !== referenceSid);
    }
    const snapshot = assembleSnapshot(input);
    const legacy = judge(snapshot, "type/straight-quotes");
    assert.equal(legacy.findings.length, condition === "missing-reference-block-ref" ? 1 : 2, condition);
    assert.equal(legacy.infrastructure.length, 0, condition);
    assert.equal(snapshot.figureIndex, undefined, condition);
    if (condition === "no-map") assert.ok(legacy.findings.every(finding => finding.source === null));
    for (const id of ["figure/caption-separated", "figure/dangling-reference"]) {
      const result = judge(snapshot, id);
      assert.equal(result.verdict, "insufficient-coverage", `${condition}: ${id}`);
      assert.equal(exitCodeFor(result.verdict), 4, `${condition}: ${id}`);
      assert.equal(result.notMeasured[0]?.reason, "env/figure-index-unavailable", `${condition}: ${id}`);
    }
  }
});

it("retains complete mapped figure inventories and rejects malformed supplied empty SIDs", () => {
  const snapshot = assembleSnapshot(inventoryInput(true));
  assert.equal(snapshot.figureIndex?.complete, true);
  assert.equal(snapshot.figureIndex?.figures.length, 1);
  assert.equal(judge(snapshot, "type/straight-quotes").findings.length, 2);
  snapshot.figureIndex!.figures[0]!.sid = "";
  const malformed = judge(snapshot, "type/straight-quotes");
  assert.equal(malformed.verdict, "infrastructure");
  assert.equal(exitCodeFor(malformed.verdict), 3);
  assert.deepEqual(malformed.findings, []);
});
it("reports the caption's real source target and measured page pair", () => {
  const snapshot = sample("caption-separated-trigger");
  const result = judge(snapshot, "figure/caption-separated");
  assert.deepEqual(result.findings.map(f => [f.ruleId, f.target.sid, f.page, f.measurement.value]), [["figure/caption-separated", "s-caption", 2, 1]]);
  assert.deepEqual([result.coverage["figure/caption-separated"]?.candidates, result.coverage["figure/caption-separated"]?.measured], [1, 1]);
});
it("declines missing, duplicate, invisible, mismatched and outside-page body witnesses instead of using the wrapper", () => {
  for (const change of ["missing", "duplicate", "hidden", "identity", "outside", "multiple-captions"]) {
    const snapshot = sample("caption-separated-trigger"); const f = snapshot.figureIndex!.figures[0]!;
    if (change === "missing") f.bodyFragments = [];
    if (change === "duplicate") f.bodyFragments.push({ ...f.bodyFragments[0]!, page: 2 });
    if (change === "hidden") f.bodyFragments[0]!.visible = false;
    if (change === "identity") f.bodyFragments[0]!.identity = "another-body";
    if (change === "outside") f.bodyFragments[0]!.box.y = -200;
    if (change === "multiple-captions") f.captionSids.push("s-second");
    const result = judge(snapshot, "figure/caption-separated");
    assert.deepEqual(result.findings, [], change); assert.equal(result.coverage["figure/caption-separated"]?.measured, 0, change);
    assert.ok(result.notMeasured.every(n => n.reason === "env/figure-body-unsupported"), change);
  }
});
it("reports one source block for several missing hrefs and declines duplicate targets", () => {
  const snapshot = sample("figure-reference-trigger");
  const group = snapshot.figureIndex!.referenceBlocks[0]!;
  group.references.push({ href: "#other", targetId: "other" });
  let result = judge(snapshot, "figure/dangling-reference");
  assert.deepEqual(result.findings.map(f => [f.ruleId, f.target.sid, f.measurement.value]), [["figure/dangling-reference", "s-reference", 2]]);
  assert.equal(result.evaluations.length, 1);
  snapshot.figureIndex!.ids.plot = 2;
  result = judge(snapshot, "figure/dangling-reference");
  assert.deepEqual(result.findings, []); assert.equal(result.coverage["figure/dangling-reference"]?.measured, 0);
  assert.equal(result.notMeasured[0]?.reason, "env/figure-reference-ambiguous");
});
it("never fabricates a complete inventory for a legacy snapshot", () => {
  const snapshot = sample("widow-trigger"); snapshot.schemaVersion = 5; delete snapshot.figureIndex;
  assert.ok(judge(snapshot, "layout/widow").findings.length > 0);
  for (const id of ["figure/caption-separated", "figure/dangling-reference"]) {
    const result = judge(snapshot, id); assert.equal(result.verdict, "insufficient-coverage");
    assert.equal(result.notMeasured[0]?.reason, "env/figure-index-unavailable");
  }
});
it("keeps nested figures separate, counts every ID and declines script-bearing source", () => {
  const html = '<figure id="outer"><figure id="inner"><svg id="image"><text id="svg-child">X</text></svg><figcaption id="cap">Figure 1</figcaption></figure></figure><script>void 0</script>';
  const model = buildSourceModel(injectSourceIds(html, "nested.html").html, "nested.html");
  assert.equal(model.figureIndex.complete, false); assert.equal(model.figureIndex.ids["svg-child"], 1);
  assert.equal(model.figureIndex.figures[0]?.body, null); assert.equal(model.figureIndex.figures[0]?.captionSids.length, 0);
  assert.equal(model.figureIndex.figures[1]?.captionSids.length, 1);
});
it("malformed fragment encoding stays explicitly unmeasurable", () => {
  const snapshot = sample("figure-reference-trigger"); snapshot.figureIndex!.referenceBlocks[0]!.references[0]!.targetId = null;
  const result = judge(snapshot, "figure/dangling-reference"); assert.equal(result.verdict, "insufficient-coverage");
  assert.deepEqual(result.findings, []);
});

it("integer allowance constraints reject fractions, overflow and unknown keys through the real CLI", () => {
  const root = mkdtempSync(join(tmpdir(), "breaklint-figure-config-"));
  try {
    for (const [id, key] of [["figure/caption-separated", "maxPageDistance"], ["figure/dangling-reference", "maxMissingTargets"]]) {
      for (const options of [{ [key!]: 0.5 }, { [key!]: -1 }, { [key!]: Number.MAX_SAFE_INTEGER + 1 }, { unknown: 0 }]) {
        const path = join(root, "bad.json"); writeFileSync(path, JSON.stringify({ rules: { [id!]: options } }));
        const result = spawnSync(process.execPath, ["--import", "tsx", "src/cli/index.ts", "--config", path, "--demo"], { encoding: "utf8" });
        const nativeCode = result.status;
        assert.equal(nativeCode, 2, `${id}: ${JSON.stringify(options)}\n${result.stdout}${result.stderr}`);
      }
      const config = resolveConfig({ file: { rules: { [id!]: { [key!]: 1 } } }, cli: {} });
      assert.equal(config.optionsByRule[id!]![key!], 1);
      assert.ok(Object.entries(config.sources).some(([path, source]) => path.includes(key!) && source === "config"));
      const rule = RULES_BY_ID.get(id!)!;
      const snapshot = sample(id === "figure/caption-separated" ? "caption-separated-trigger" : "figure-reference-trigger");
      const report = runDocument({ path: "authored.html", snapshot, infrastructure: [] }, { activeRules: [rule], optionsByRule: { [id!]: { [key!]: 1 } }, coverageFloors: {}, failOn: "warn" }).report;
      assert.deepEqual(report.findings, [], "a registry option must actually affect the predicate");
      assert.equal(report.evaluations[0]?.measurements.at(-1)?.threshold, 1);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("malformed optional inventory cannot silently classify links or image placement", () => {
  for (const mutate of [
    (s: Snapshot) => { s.figureIndex!.ids.plot = -1; },
    (s: Snapshot) => { s.figureIndex!.figures[0]!.bodyFragments[0]!.box.width = Number.NaN; },
    (s: Snapshot) => { s.figureIndex!.figures[0]!.bodyFragments[0]!.page = 999; },
  ]) {
    const snapshot = sample("caption-separated-trigger"); mutate(snapshot);
    const report = judge(snapshot, "figure/caption-separated");
    assert.equal(report.verdict, "infrastructure"); assert.deepEqual(report.findings, []);
    assert.ok(report.infrastructure.some(event => event.kind === "checker-crashed"));
  }
});

it("normalizes only proven paginator break metadata while preserving authored SVG content", () => {
  const svg = '<svg width="240" height="120"><text>BODY</text></svg>';
  const original = figureBodyIdentity("svg", null, svg);
  assert.equal(figureBodyIdentity("svg", null, svg.replace("<svg ", '<svg data-next-break-before="page" ')), original);
  assert.equal(figureBodyIdentity("svg", null, svg.replace("<svg ", '<svg data-undisplayed="undisplayed" ')), original);
  for (const changed of [svg.replace("BODY", "OTHER"), svg.replace("240", "120"), svg.replace("<svg ", '<svg class="other" '), svg.replace("<svg ", '<svg style="display:none" ')]) {
    assert.notEqual(figureBodyIdentity("svg", null, changed), original);
  }
  const html = '<figure><svg data-next-break-before="page"><text>BODY</text></svg><figcaption>Figure 1</figcaption></figure>';
  assert.equal(buildSourceModel(injectSourceIds(html, "authored-metadata.html").html, "authored-metadata.html").figureIndex.complete, false);
  const undisplayed = '<figure><svg data-undisplayed="undisplayed"><text>BODY</text></svg><figcaption>Figure 1</figcaption></figure>';
  assert.equal(buildSourceModel(injectSourceIds(undisplayed, "authored-undisplayed.html").html, "authored-undisplayed.html").figureIndex.complete, false);
});
it("declines authored ownership of paginator data-ref instead of discarding source semantics", () => {
  const authored = '<figure><svg data-ref="author"><style>svg[data-ref="author"] text { fill: red }</style><text>BODY</text></svg><figcaption>Figure 1</figcaption></figure>';
  const model = buildSourceModel(injectSourceIds(authored, "owned-metadata.html").html, "owned-metadata.html");
  assert.equal(model.figureIndex.complete, false);
  const ordinary = buildSourceModel(injectSourceIds(authored.replace(' data-ref="author"', ''), "ordinary.html").html, "ordinary.html");
  assert.equal(ordinary.figureIndex.complete, true);
});

it("matches proven Paged SVG formatting changes without weakening the drawing witness", () => {
  // Independently authored source/live strings model the observed Parser transformations.
  const source = '<svg height="80" width="160">\n<!-- editing note -->\n<defs><marker id="arrow"><path d="M0 0 L4 2 L0 4"/></marker></defs>\n<text xml:space="preserve">A  B<tspan> </tspan>C</text>\n</svg>';
  const paged = '<svg data-ref="nonce" width="160" height="80"><defs><marker data-id="arrow" id="arrow"><path d="M0 0 L4 2 L0 4"></path></marker></defs><text xml:space="preserve">A  B<tspan> </tspan>C</text></svg>';
  const expected = figureBodyIdentity("svg", null, source);
  assert.equal(figureBodyIdentity("svg", null, paged), expected);
  for (const changed of [
    paged.replace("A  B", "A B"), paged.replace("<tspan> </tspan>", "<tspan></tspan>"),
    paged.replace("M0 0 L4 2 L0 4", "M0 0 L5 2 L0 4"),
    paged.replace('data-id="arrow"', 'data-id="other"'),
  ]) assert.notEqual(figureBodyIdentity("svg", null, changed), expected);
});

it("declines multicolumn figure flow even when the caption's own computed columns are auto", () => {
  const snapshot = sample("caption-separated-trigger"); const caption = snapshot.blocks[0]!;
  snapshot.blocks.push({ ...caption, nodeKey: "figure-owner", sid: snapshot.figureIndex!.figures[0]!.sid, tag: "figure", effectiveStyle: { ...caption.effectiveStyle, columns: "2" } });
  const report = judge(snapshot, "figure/caption-separated");
  assert.deepEqual(report.findings, []); assert.equal(report.coverage["figure/caption-separated"]?.measured, 0);
  assert.equal(report.notMeasured[0]?.reason, "env/multicolumn");
});

it("keeps the source-less presentation fixture scoped to its declared baseline", () => {
  const report = findingsReportState();
  assert.equal(report.exitCode, 1);
  assert.equal(report.rulesRun, 13);
  assert.ok(Object.keys(report.documents[0]!.coverage).every(id => !id.startsWith("figure/")));
});

it("measures responsive dual-body figures when exactly one authored variant renders and fails closed otherwise", () => {
  const html = '<figure id="dual"><svg class="wide" width="200" height="80"><rect width="200" height="80"/></svg><svg class="narrow" width="100" height="160"><rect width="100" height="160"/></svg><figcaption>Figure 1</figcaption></figure>';
  const model = buildSourceModel(injectSourceIds(html, "responsive.html").html, "responsive.html");
  assert.equal(model.figureIndex.complete, true);
  assert.equal(model.figureIndex.figures[0]!.body, null);
  assert.equal(model.figureIndex.figures[0]!.bodyCandidates?.length, 2);
  assert.equal(model.figureIndex.figures[0]!.captionPosition, "after");
  const [wide, narrow] = model.figureIndex.figures[0]!.bodyCandidates!;

  // Positive control: wide visible on page 1, narrow display:none (nonRendered), caption on page 2 -> finding
  const separated = sample("caption-separated-trigger");
  const fig = separated.figureIndex!.figures[0]!;
  fig.body = null;
  fig.bodyCandidates = [wide!, narrow!];
  fig.bodyFragments = [
    { page: 1, box: { x: 48, y: 48, width: 100, height: 60 }, visible: true, identity: wide!.identity },
    { page: 1, box: { x: 0, y: 0, width: 0, height: 0 }, visible: false, nonRendered: true, identity: narrow!.identity },
  ];
  const separatedResult = judge(separated, "figure/caption-separated");
  assert.equal(separatedResult.coverage["figure/caption-separated"]?.measured, 1);
  assert.equal(separatedResult.findings.length, 1);
  assert.equal(separatedResult.findings[0]!.measurement.value, 1);

  // Positive clean control: wide visible on page 2 (same page as caption) -> measured, 0 findings
  const samePage = structuredClone(separated);
  samePage.figureIndex!.figures[0]!.bodyFragments[0]!.page = 2;
  const samePageResult = judge(samePage, "figure/caption-separated");
  assert.equal(samePageResult.coverage["figure/caption-separated"]?.measured, 1);
  assert.deepEqual(samePageResult.findings, []);

  // Fail-closed controls: 0 visible, 2 visible, hidden-not-display-none, dropped candidate, extra/duplicate nonRendered copies, identity mismatch, contradictory nonRendered+visible
  for (const mode of [
    "none-visible", "both-visible", "opacity-hidden", "dropped-candidate",
    "extra-active-nonrendered", "extra-hidden-nonrendered",
    "unknown-identity", "contradictory-nonrendered",
  ] as const) {
    const snap = structuredClone(separated);
    const f = snap.figureIndex!.figures[0]!;
    if (mode === "none-visible") {
      f.bodyFragments[0]!.visible = false;
      f.bodyFragments[0]!.nonRendered = true;
    } else if (mode === "both-visible") {
      f.bodyFragments[1] = { page: 1, box: { x: 48, y: 120, width: 80, height: 40 }, visible: true, identity: narrow!.identity };
    } else if (mode === "opacity-hidden") {
      delete f.bodyFragments[1]!.nonRendered;
    } else if (mode === "dropped-candidate") {
      f.bodyFragments = [f.bodyFragments[0]!];
    } else if (mode === "extra-active-nonrendered") {
      f.bodyFragments.push({ page: 2, box: { x: 0, y: 0, width: 0, height: 0 }, visible: false, nonRendered: true, identity: wide!.identity });
    } else if (mode === "extra-hidden-nonrendered") {
      f.bodyFragments.push({ page: 2, box: { x: 0, y: 0, width: 0, height: 0 }, visible: false, nonRendered: true, identity: narrow!.identity });
    } else if (mode === "unknown-identity") {
      f.bodyFragments[1]!.identity = "svgbody:tampered";
    } else if (mode === "contradictory-nonrendered") {
      f.bodyFragments[1]!.visible = true;
    }
    const res = judge(snap, "figure/caption-separated");
    assert.deepEqual(res.findings, [], mode);
    assert.equal(res.coverage["figure/caption-separated"]?.measured, 0, mode);
    assert.ok(res.notMeasured.every(n => n.reason === "env/figure-body-unsupported"), mode);
  }

  // Single-body contradictory nonRendered+visible declines cleanly
  const singleContradiction = sample("caption-separated-trigger");
  singleContradiction.figureIndex!.figures[0]!.bodyFragments[0]!.nonRendered = true;
  const singleRes = judge(singleContradiction, "figure/caption-separated");
  assert.deepEqual(singleRes.findings, []);
  assert.equal(singleRes.coverage["figure/caption-separated"]?.measured, 0);
  assert.ok(singleRes.notMeasured.every(n => n.reason === "env/figure-body-unsupported"));

  // Table + nonRendered SVG candidate: contradictory visible+nonRendered or mixed fragments decline cleanly
  const tableBase = sample("caption-separated-trigger");
  const tf = tableBase.figureIndex!.figures[0]!;
  tf.body = null;
  tf.bodyCandidates = [{ tag: "table", identity: "table:t1", tableSid: "t1" }, narrow!];
  tf.captionPosition = "after";
  tf.bodyFragments = [{ page: 1, box: { x: 0, y: 0, width: 0, height: 0 }, visible: false, nonRendered: true, identity: narrow!.identity }];
  tableBase.tableIndex = {
    complete: true,
    tables: [{
      sid: "t1",
      headerRowSids: ["r1"],
      rows: [
        { sid: "r1", cells: [{ sid: "c1", tag: "th", text: "H", colSpan: 1, rowSpan: 1 }] },
        { sid: "r2", cells: [{ sid: "c2", tag: "td", text: "V", colSpan: 1, rowSpan: 1 }] },
      ],
      fragments: [{
        page: 1,
        box: { x: 48, y: 48, width: 100, height: 60 },
        visible: true,
        flowReason: null,
        rows: [
          { sid: "r1", cells: [{ sid: "c1", tag: "th", text: "H", colSpan: 1, rowSpan: 1, box: { x: 48, y: 48, width: 100, height: 30 }, visible: true }] },
          { sid: "r2", cells: [{ sid: "c2", tag: "td", text: "V", colSpan: 1, rowSpan: 1, box: { x: 48, y: 78, width: 100, height: 30 }, visible: true }] },
        ],
      }],
    }],
  };
  assert.equal(judge(tableBase, "figure/caption-separated").coverage["figure/caption-separated"]?.measured, 1);
  for (const mode of ["table-contradictory-nonrendered", "table-mixed-nonrendered"] as const) {
    const snap = structuredClone(tableBase);
    if (mode === "table-contradictory-nonrendered") {
      snap.tableIndex!.tables[0]!.fragments[0]!.nonRendered = true;
    } else {
      snap.tableIndex!.tables[0]!.fragments = [
        {
          page: 1, box: { x: 48, y: 48, width: 100, height: 30 }, visible: true, flowReason: null,
          rows: [{ sid: "r1", cells: [{ sid: "c1", tag: "th", text: "H", colSpan: 1, rowSpan: 1, box: { x: 48, y: 48, width: 100, height: 30 }, visible: true }] }],
        },
        {
          page: 2, box: { x: 0, y: 0, width: 0, height: 0 }, visible: false, nonRendered: true, flowReason: null,
          rows: [{ sid: "r2", cells: [{ sid: "c2", tag: "td", text: "V", colSpan: 1, rowSpan: 1, box: { x: 0, y: 0, width: 0, height: 0 }, visible: false }] }],
        },
      ];
    }
    const res = judge(snap, "figure/caption-separated");
    assert.deepEqual(res.findings, [], mode);
    assert.equal(res.coverage["figure/caption-separated"]?.measured, 0, mode);
    assert.ok(res.notMeasured.every(n => n.reason === "env/figure-body-unsupported"), mode);
  }

  // Malformed bodyCandidates / nonRendered rejected by snapshot validator (exit 3 / checker-crashed)
  for (const mutate of [
    (s: Snapshot) => { s.figureIndex!.figures[0]!.body = wide!; },
    (s: Snapshot) => { s.figureIndex!.figures[0]!.bodyCandidates = [wide!]; },
    (s: Snapshot) => { (s.figureIndex!.figures[0]!.bodyFragments[1] as unknown as Record<string, unknown>).nonRendered = "yes"; },
  ]) {
    const bad = structuredClone(separated);
    mutate(bad);
    const res = judge(bad, "figure/caption-separated");
    assert.equal(res.verdict, "infrastructure");
    assert.ok(res.infrastructure.some(e => e.kind === "checker-crashed"));
  }
});
