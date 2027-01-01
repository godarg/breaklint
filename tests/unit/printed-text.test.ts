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
 *   - by the page: a run placed, in document order, on text its source block did not print
 *     (`not-rendered:not-printed`) — a span or paragraph the stylesheet hides. Of two identical
 *     runs only the hidden one is excluded; a run whose text the page does not hold at all (a
 *     moved footnote, text a script replaced) is measured, as before.
 *
 * Snapshots 5–7 carry neither exclusion, so the text rules also apply the tag test to a run's
 * `ancestorTags` themselves; a stored Snapshot 7 is re-judged below.
 *
 * The oracle is the authored HTML below and the printed pieces the collector would report for it,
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
  '<h2 id="runhead">Kapitel <span class="run">"Eins" - laufend</span></h2>',
  '<p id="dupe-hidden-first"><span class="gone">"Doppelt" - gleich</span> <span>"Doppelt" - gleich</span></p>',
  '<p id="dupe-printed-first"><span>"Zweifach" - gleich</span> <span class="gone">"Zweifach" - gleich</span></p>',
  '<p id="moved">Text <span class="gone">weg</span> mit Fußnote<span class="note">Die "Fußnote" - verschoben.</span> davor.</p>',
  '<p id="real">Ein "echtes" Zitat - gedruckt.</p>',
  "</body></html>",
].join("");

type Piece = [text: string, printed: boolean, footnote?: number];

/**
 * What the collector reports per fragment, by authored id: the block's OWN text (a nested source
 * block's is that block's) in document order, in pieces marked printed or not. `split` prints on
 * two pages, and Paged.js cut its word at the soft hyphen and appended U+2011. `running` is the
 * in-flow original of a running header with a source id (`marginCopies`); `runhead` holds a running
 * span without one, which the collector marks printed by its margin copy's data-ref. In `moved` the
 * paginator carried the footnote span out of the paragraph into the footnote area: the page holds
 * the paragraph without it.
 */
const FRAGMENTS: { authorId: string; plainText: string; pieces: Piece[]; page: number; marginCopies?: number }[] = [
  { authorId: "chapter", plainText: "Gedruckter Absatz. var ids … Ja", page: 1, pieces: [
    ['<p>Bitte "JavaScript" aktivieren - danke.</p>Titel "nie" - gedrucktBeschreibung "nie" - gedruckt', false], ["Ja", true]] },
  { authorId: "chapter-text", plainText: "Gedruckter Absatz.", page: 1, pieces: [["Gedruckter Absatz.", true]] },
  { authorId: "gone", plainText: 'Versteckt "per Klasse" - nie gedruckt.', page: 1, pieces: [['Versteckt "per Klasse" - nie gedruckt.', false]] },
  { authorId: "mixed", plainText: 'Gedruckter Text mit "verstecktem" - Teil endet hier.', page: 1,
    pieces: [["Gedruckter Text ", true], ['mit "verstecktem" - Teil', false], [" endet hier.", true]] },
  { authorId: "split", plainText: 'Ein "geteiltes" Silben\u2011', page: 1, pieces: [['Ein "geteiltes" Silben\u2011', true]] },
  { authorId: "split", plainText: "trennungs - Beispiel.", page: 2, pieces: [["trennungs - Beispiel.", true]] },
  { authorId: "running", plainText: 'Kopf "läuft" - am Rand.', page: 1, marginCopies: 2, pieces: [['Kopf "läuft" - am Rand.', false]] },
  { authorId: "runhead", plainText: 'Kapitel "Eins" - laufend', page: 1, pieces: [["Kapitel ", true], ['"Eins" - laufend', true]] },
  { authorId: "dupe-hidden-first", plainText: '"Doppelt" - gleich "Doppelt" - gleich', page: 2,
    pieces: [['"Doppelt" - gleich', false], [' "Doppelt" - gleich', true]] },
  { authorId: "dupe-printed-first", plainText: '"Zweifach" - gleich "Zweifach" - gleich', page: 2,
    pieces: [['"Zweifach" - gleich ', true], ['"Zweifach" - gleich', false]] },
  { authorId: "moved", plainText: "Text weg mit Fußnote davor.", page: 2,
    pieces: [["Text ", true], ["weg", false], [" mit Fußnote", true], [" davor.", true]] },
  { authorId: "real", plainText: 'Ein "echtes" Zitat - gedruckt.', page: 2, pieces: [['Ein "echtes" Zitat - gedruckt.', true]] },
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
      sourceIdentity: sid, plainText: fragment.plainText,
      printSegments: fragment.pieces.map(([text, printed, footnote]) => ({ text, printed, ...(footnote === undefined ? {} : { footnote }) })),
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
    renderer: "unit", browserVersion: "unit", layoutSource: { engine: "pagedjs", version: "0.4.3" }, platform: "test", locale: "de-DE",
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

  it("excludes a run placed on unprinted text, and keeps split, soft-hyphenated, running and moved text", () => {
    const snapshot = assembleSnapshot(input());
    const states = (text: string) => snapshot.textRuns.filter((candidate) => candidate.text.startsWith(text))
      .map((run) => (run.excluded ? run.excludeReason : "measured"));
    const state = (text: string) => {
      const found = states(text);
      assert.equal(found.length, 1, `runs starting with ${text}`);
      return found[0];
    };
    assert.equal(state('Versteckt "per Klasse"'), "not-rendered:not-printed");
    assert.equal(state('mit "verstecktem"'), "not-rendered:not-printed");
    assert.equal(state("Gedruckter Text"), "measured");
    assert.equal(state(" endet hier."), "measured");
    assert.equal(state('Ein "geteiltes"'), "measured", "a run split over two fragments at a soft hyphen was dropped");
    assert.equal(state('Kopf "läuft"'), "measured", "a running header prints in the margin boxes");
    assert.equal(state('"Eins" - laufend'), "measured", "a running span without a source id prints in the margin boxes");
    assert.equal(state('Ein "echtes"'), "measured");
    assert.equal(state("var ids"), "not-rendered:script");
    // Two identical runs, one hidden: the hidden one is excluded, wherever it stands.
    assert.deepEqual(states('"Doppelt" - gleich'), ["not-rendered:not-printed", "measured"]);
    assert.deepEqual(states('"Zweifach" - gleich'), ["measured", "not-rendered:not-printed"]);
    // A run the page does not hold at all is no evidence of hidden text: measured, as before.
    assert.equal(state('Die "Fußnote"'), "measured", "a footnote the paginator moved out of its paragraph");
    assert.equal(state("weg"), "not-rendered:not-printed");
    assert.equal(state(" davor."), "measured", "the run after a moved one keeps its place");
  });

  for (const id of ["type/straight-quotes", "type/spaced-hyphen"]) {
    it(`${id}: no finding on unprinted text, and the exclusions stay outside coverage`, () => {
      const report = judge(assembleSnapshot(input()), id);
      const sidOf = (authorId: string) => Object.values(buildSourceModel(injectSourceIds(SOURCE, "printed.html").html, "printed.html").blocks)
        .find((block) => block.authorId === authorId)!.sid;
      // Printed marks remain findings: split, running, the running span, the printed duplicate of
      // each pair, the moved footnote and real. Nothing from the script, style, noscript, SVG
      // metadata, the hidden paragraph, the hidden span or the hidden duplicates.
      const expected = ["split", "running", "runhead", "dupe-hidden-first", "dupe-printed-first", "moved", "real"];
      const flagged = [...new Set(report.findings.map((finding) => finding.target.nodeKey))].sort();
      assert.deepEqual(flagged, expected.map((authorId) => `bl:${sidOf(authorId)}:0`).sort());
      assert.ok(report.findings.every((finding) => finding.ruleId === id));
      const notRendered = report.evaluations.filter((row) => row.ruleId === id && row.reason === "text-not-rendered");
      assert.equal(notRendered.length, 10,
        "script, style, noscript, title, desc, hidden paragraph, hidden span, two hidden duplicates, hidden word");
      assert.ok(notRendered.every((row) => row.status === "excluded"));
      const coverage = report.coverage[id]!;
      assert.equal(coverage.candidates, coverage.measured);
      assert.equal(coverage.candidates, 15,
        "chapter-text, SVG label, mixed ×2, split, running, Kapitel, running span, two printed duplicates, moved ×3, real");
    });
  }

  it("places a finding in an inline footnote where that part of the note is printed, not on the paragraph", () => {
    const moved = FRAGMENTS.map((fragment) => fragment.authorId !== "moved" ? fragment : { ...fragment, pieces: [
      ["Text ", true], ["weg", false], [" mit Fußnote", true], ['Die "Fu', true, 0], ['ßnote" - verschoben.', true, 1], [" davor.", true]] as Piece[] });
    const acquired = input(moved);
    const blockKey = acquired.raw.blocks.find((block) => block.plainText.startsWith("Text weg"))!.nodeKey;
    const parts = [1, 2].map((page) => ({ note: 0, blockKey, page, box: { x: 10, y: 700 * page, width: 300, height: 12 } }));
    const snapshot = assembleSnapshot({ ...acquired, raw: { ...acquired.raw, footnotes: parts } });
    const run = snapshot.textRuns.find((item) => item.text.startsWith('Die "Fußnote"'))!;
    assert.deepEqual(run.footnote, [{ part: 0, from: 0 }, { part: 1, from: 6 }]);
    assert.deepEqual(snapshot.textRuns.filter((item) => item.footnote).length, 1, "the text around the call stays on the paragraph");
    // The first quote stands in the first part, the hyphen in the second.
    for (const [id, part] of [["type/straight-quotes", parts[0]!], ["type/spaced-hyphen", parts[1]!]] as const) {
      const report = judge(snapshot, id);
      const finding = report.findings.find((item) => item.target.nodeKey === blockKey)!;
      assert.deepEqual([finding.page, finding.target.boxScreen], [part.page, part.box], id);
      assert.ok(report.evaluations.some((row) => row.targetRef.nodeKey === blockKey && row.predicate.violated === true && row.targetRef.boxScreen?.y === part.box.y), id);
    }
    // An evaluation binds on the page of the part it names, not on that of the paragraph (page 2).
    const evidence = [{ page: 2, path: "p2.png", bindsFinding: true }] as never;
    const sid = snapshot.blocks.find((block) => block.nodeKey === blockKey)!.sid!;
    const rows = runDocument({ path: "printed.html", snapshot, infrastructure: [], evidence, boundSids: [sid] }, { activeRules: [RULES_BY_ID.get("type/straight-quotes")!], optionsByRule: {}, coverageFloors: {}, failOn: "warn" }).report
      .evaluations.filter((row) => row.targetRef.nodeKey === blockKey && row.status === "measured");
    assert.deepEqual(rows.map((row) => [row.targetRef.boxScreen?.y === 700, row.evidenceBound]).sort(), [[false, true], [false, true], [false, true], [true, false]]);
  });

  it("a raw snapshot without print segments counts all of its text as printed, as before", () => {
    const legacy = input();
    for (const block of legacy.raw.blocks) delete (block as { printSegments?: unknown }).printSegments;
    const snapshot = assembleSnapshot(legacy);
    assert.ok(!snapshot.textRuns.some((run) => run.excludeReason === "not-rendered:not-printed"));
    // The source-side exclusion does not depend on the collector and still applies.
    assert.equal(snapshot.textRuns.find((run) => run.text.startsWith('Versteckt "per Klasse"'))?.excluded, false);
    assert.equal(snapshot.textRuns.find((run) => run.text.startsWith("var ids"))?.excludeReason, "not-rendered:script");
  });

  for (const id of ["type/straight-quotes", "type/spaced-hyphen"]) {
    it(`${id}: a stored Snapshot 7, which marks no run excluded, is judged without script, style or metadata text`, () => {
      // The shape a 0.11 build wrote to disk: schema 7, every run excluded: false, no paint. Read
      // back from JSON, as a stored snapshot is.
      const stored = JSON.parse(JSON.stringify(assembleSnapshot(input()))) as Snapshot;
      stored.schemaVersion = 7;
      for (const run of stored.textRuns) {
        run.excluded = false;
        delete (run as { excludeReason?: string }).excludeReason;
      }
      for (const block of stored.blocks) delete block.paint;
      const report = judge(stored, id);
      assert.notEqual(report.verdict, "infrastructure", "the stored Snapshot 7 was refused");
      const notRendered = report.evaluations.filter((row) => row.ruleId === id && row.reason === "text-not-rendered");
      assert.equal(notRendered.length, 5, "script, style, noscript, title, desc");
      const chapter = `bl:${Object.values(buildSourceModel(injectSourceIds(SOURCE, "printed.html").html, "printed.html").blocks)
        .find((block) => block.authorId === "chapter")!.sid}:0`;
      assert.deepEqual(report.findings.filter((finding) => finding.target.nodeKey === chapter), [],
        "a finding on the chapter is a finding on its script, style or metadata text");
    });
  }
});
