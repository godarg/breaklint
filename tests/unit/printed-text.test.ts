/**
 * The text rules judge printed text only.
 *
 * `type/straight-quotes` and `type/spaced-hyphen` read source text runs, and a run used to be every
 * text node inside a source block — including an inline `<script>` in a chapter section. On our own
 * products that made `type/straight-quotes` report 33, 198 and 39 "occurrences" on whole chapter
 * blocks, every one of them a JavaScript string quote (3 of 3 findings false in a blind three-model
 * panel). Two exclusions now apply, both recorded on the run (`excluded`, `excludeReason`) and both
 * reported as `text-not-rendered` evaluations outside the candidate count:
 *
 *   - by source: text inside script, style, noscript, template, title and SVG metadata
 *     (`not-rendered:<tag>`);
 *   - by the page: a run whose text the source block never printed on any of its fragments
 *     (`not-rendered:not-printed`) — a span or paragraph the stylesheet hides.
 *
 * The oracle is the authored HTML below and the printed text the collector would report for it,
 * written out by hand — never the assembler's own output. The live counterpart runs the same
 * classes through Chromium and Paged.js (tests/live/printed-lines.test.ts).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { runDocument } from "../../src/core/engine.ts";
import type { Snapshot } from "../../src/core/types.ts";
import { assembleSnapshot, buildSourceModel, inputIdentity, type AssembleSnapshotInput } from "../../src/measure/snapshot.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { injectSourceIds } from "../../src/source/inject.ts";
import { loadCorpus } from "../fixtures/corpus.ts";

const SOURCE = [
  '<html lang="de"><body>',
  '<section id="chapter"><p id="chapter-text">Gedruckter Absatz.</p>',
  '<script>var ids = ["cc-in", "cc-out"]; void document.getElementById("sa-out");</script>',
  '<style>.x::before { content: "Hinweis - "; }</style>',
  '<noscript><p>Bitte "JavaScript" aktivieren - danke.</p></noscript>',
  '<template><p>Vorlage "nie" gedruckt - nirgends.</p></template>',
  '<svg width="20" height="20"><title>Titel "nie" - gedruckt</title><desc>Beschreibung "nie" - gedruckt</desc><text>Ja</text></svg>',
  "</section>",
  '<p id="gone">Versteckt "per Klasse" - nie gedruckt.</p>',
  '<p id="mixed">Gedruckter Text <span class="gone">mit "verstecktem" - Teil</span> endet hier.</p>',
  '<p id="split">Ein "geteiltes" Silben&shy;trennungs - Beispiel.</p>',
  '<p id="running">Kopf "läuft" - am Rand.</p>',
  '<p id="real">Ein "echtes" Zitat - gedruckt.</p>',
  "</body></html>",
].join("");

/**
 * What the collector reports per fragment, by authored id: the printed text where it differs from
 * the source, or null when everything printed. `split` prints on two pages, and Paged.js cut its
 * word at the soft hyphen and appended U+2011; `running` is the in-flow original of a running
 * header, hidden in the flow and printed in the margin boxes.
 */
const FRAGMENTS: { authorId: string; plainText: string; printedText: string | null; page: number; marginCopies?: number }[] = [
  { authorId: "chapter", plainText: "Gedruckter Absatz. var ids … Ja", printedText: "Gedruckter Absatz.Ja", page: 1 },
  { authorId: "chapter-text", plainText: "Gedruckter Absatz.", printedText: null, page: 1 },
  { authorId: "gone", plainText: 'Versteckt "per Klasse" - nie gedruckt.', printedText: "", page: 1 },
  { authorId: "mixed", plainText: 'Gedruckter Text mit "verstecktem" - Teil endet hier.', printedText: "Gedruckter Text  endet hier.", page: 1 },
  { authorId: "split", plainText: 'Ein "geteiltes" Silben\u2011', printedText: null, page: 1 },
  { authorId: "split", plainText: "trennungs - Beispiel.", printedText: null, page: 2 },
  { authorId: "running", plainText: 'Kopf "läuft" - am Rand.', printedText: "", page: 1, marginCopies: 2 },
  { authorId: "real", plainText: 'Ein "echtes" Zitat - gedruckt.', printedText: null, page: 2 },
];

const corpus = loadCorpus();

function input(fragments = FRAGMENTS): AssembleSnapshotInput {
  const injected = injectSourceIds(SOURCE, "printed.html");
  const model = buildSourceModel(injected.html, "printed.html");
  const base = structuredClone(corpus.find((entry) => entry.name === "straight-quotes-trigger")!.snapshot);
  const sidOf = (authorId: string) => Object.values(model.blocks).find((block) => block.authorId === authorId)?.sid ?? null;
  const fragmentOrdinal = new Map<string, number>();
  const rawBlocks = fragments.map((fragment, index) => {
    const { authorId: _authorId, blockSignature: _signature, fragmentIndex: _fragmentIndex, fragmentCount: _fragmentCount, ...block } = base.blocks[0]!;
    const sid = sidOf(fragment.authorId);
    assert.ok(sid, `${fragment.authorId}: the source model carries no sid`);
    const ordinal = fragmentOrdinal.get(sid) ?? 0;
    fragmentOrdinal.set(sid, ordinal + 1);
    return {
      ...block, nodeKey: `bl:${sid}:${ordinal}`, sid, page: fragment.page, lines: [], sourceOrder: index,
      sourceIdentity: sid, plainText: fragment.plainText, printedText: fragment.printedText,
      marginCopies: fragment.marginCopies ?? 0, display: fragment.marginCopies ? "none" : "block",
    };
  });
  return {
    raw: {
      pages: [base.pages[0]!, { ...base.pages[0]!, pageNumber: 2, nodeKey: "page:2" }], blocks: rawBlocks, textLines: [], svg: [],
      figureBodies: [], requestedUrls: [], fontFamilies: [], control: { pages: 2, geometry: "", text: "", style: "", resources: "" },
    },
    collector: {
      pages: [0, 1].map((index) => ({ index, reconciled: true, hasBreakToken: false, decisionAtLayout: null, decisionAfterRender: null, firstSid: null, lastSid: null, startSid: null, blank: false, epoch: 0 })),
      hooks: {}, discardedRecords: 0, unreconciledPages: 0, attributeDrift: [], epochCount: 1,
    },
    sourceModel: model, sourceMap: injected.map, sourceMapInjection: true,
    renderer: "unit", browserVersion: "unit", pagedjsVersion: "0.4.3", platform: "test", locale: "de-DE",
    freezeSignature: "unit", freezeRetries: 0,
    inputIdentity: inputIdentity({ html: injected.html, browserVersion: "unit", platform: "test", fontFamilies: [], resources: [] }),
    evidenceOverlayApplied: false, resources: [],
  };
}

function judge(snapshot: Snapshot, id: string) {
  return runDocument({ path: "printed.html", snapshot, infrastructure: [] },
    { activeRules: [RULES_BY_ID.get(id)!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report;
}

describe("text rules judge printed text only", () => {
  it("records source text inside non-rendered elements as excluded, with the element named", () => {
    const model = buildSourceModel(injectSourceIds(SOURCE, "printed.html").html, "printed.html");
    const reasons = model.runs.filter((run) => run.excluded).map((run) => run.excludeReason).sort();
    assert.deepEqual(reasons, [
      "not-rendered:desc", "not-rendered:noscript", "not-rendered:script", "not-rendered:style", "not-rendered:title",
    ]);
    // parse5 keeps template content outside the tree: it never becomes a run at all.
    assert.ok(!model.runs.some((run) => run.text.includes("Vorlage")), "template content became a text run");
    // Printed text is untouched: the SVG label and every paragraph stay candidates.
    assert.ok(model.runs.some((run) => run.text === "Ja" && !run.excluded));
    assert.ok(model.runs.some((run) => run.text.startsWith('Ein "echtes"') && !run.excluded));
  });

  it("excludes a run its block never printed, and keeps split, soft-hyphenated and running text", () => {
    const snapshot = assembleSnapshot(input());
    const state = (text: string) => {
      const run = snapshot.textRuns.find((candidate) => candidate.text.startsWith(text));
      assert.ok(run, `no run starts with ${text}`);
      return run.excluded ? run.excludeReason : "measured";
    };
    assert.equal(state('Versteckt "per Klasse"'), "not-rendered:not-printed");
    assert.equal(state('mit "verstecktem"'), "not-rendered:not-printed");
    assert.equal(state("Gedruckter Text"), "measured");
    assert.equal(state(" endet hier."), "measured");
    assert.equal(state('Ein "geteiltes"'), "measured", "a run split over two fragments at a soft hyphen was dropped");
    assert.equal(state('Kopf "läuft"'), "measured", "a running header prints in the margin boxes");
    assert.equal(state('Ein "echtes"'), "measured");
    assert.equal(state("var ids"), "not-rendered:script");
  });

  for (const id of ["type/straight-quotes", "type/spaced-hyphen"]) {
    it(`${id}: no finding on unprinted text, and the exclusions stay outside coverage`, () => {
      const report = judge(assembleSnapshot(input()), id);
      const flagged = report.findings.map((finding) => finding.target.nodeKey).sort();
      // Printed marks remain findings: split, running and real. Nothing from the script, style,
      // noscript, SVG metadata, the hidden paragraph or the hidden span.
      const sidOf = (authorId: string) => Object.values(buildSourceModel(injectSourceIds(SOURCE, "printed.html").html, "printed.html").blocks)
        .find((block) => block.authorId === authorId)!.sid;
      assert.deepEqual(flagged, ["split", "running", "real"].map((authorId) => `bl:${sidOf(authorId)}:0`).sort());
      assert.equal(report.findings.length, 3);
      assert.ok(report.findings.every((finding) => finding.ruleId === id));
      const notRendered = report.evaluations.filter((row) => row.ruleId === id && row.reason === "text-not-rendered");
      assert.equal(notRendered.length, 7, "script, style, noscript, title, desc, hidden paragraph, hidden span");
      assert.ok(notRendered.every((row) => row.status === "excluded"));
      const coverage = report.coverage[id]!;
      assert.equal(coverage.candidates, coverage.measured);
      assert.equal(coverage.candidates, 7, "chapter-text, SVG label, mixed ×2, split, running, real");
    });
  }

  it("a raw snapshot without printed text counts all of its text as printed, as before", () => {
    const legacy = input(FRAGMENTS.map(({ printedText: _printedText, ...fragment }) => ({ ...fragment, printedText: null })));
    for (const block of legacy.raw.blocks) delete (block as { printedText?: string | null }).printedText;
    const snapshot = assembleSnapshot(legacy);
    assert.ok(!snapshot.textRuns.some((run) => run.excludeReason === "not-rendered:not-printed"));
    // The source-side exclusion does not depend on the collector and still applies.
    assert.equal(snapshot.textRuns.find((run) => run.text.startsWith('Versteckt "per Klasse"'))?.excluded, false);
    assert.equal(snapshot.textRuns.find((run) => run.text.startsWith("var ids"))?.excludeReason, "not-rendered:script");
  });
});
