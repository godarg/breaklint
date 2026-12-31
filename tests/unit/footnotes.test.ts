/**
 * Paged.js footnotes: what may differ between the two runs of a document, and what the rules say of
 * a note. The page trees reproduce what Paged.js 0.4.3 builds (src/paginate/footnotes.ts); the live
 * suite runs the same code against the paginator itself (tests/live/footnotes.test.ts).
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { runDocument } from "../../src/core/engine.ts";
import { computeExitReasons } from "../../src/core/exit-reasons.ts";
import type { BlockRecord, Snapshot } from "../../src/core/types.ts";
import { compareControlSignatures, CONTROL_SIGNATURE_SOURCE, type ControlSignature } from "../../src/measure/snapshot.ts";
import { footnoteEvent, footnoteRecorderSource } from "../../src/paginate/footnotes.ts";
import { OVERLAY_SOURCE, type OverlayInstallation } from "../../src/render/overlay.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { listingItsLines, loadCorpus } from "../fixtures/corpus.ts";
import { evaluatePayload, fakeDocument, fakePrimitives, overlayController, pagedDocument, pagedPage } from "../fixtures/paged-dom.ts";

const BOX = '56 56 450 18', NOTE_BOX = '56 300 450 12';
interface NoteState { ref: string; call?: string; notes?: string[]; body?: string; record?: Partial<{ text: string; unique: boolean; drawn: boolean }> | null }

const call = (ref: string, over: { href?: string; ref?: string; tag?: string } = {}) =>
  `<${over.tag ?? "a"} data-footnote-call="${ref}" data-ref="${over.ref ?? ref}" href="${over.href ?? `#note-${ref}`}"></${over.tag ?? "a"}>`;
const note = (ref: string, text: string, over: { id?: string; split?: boolean; box?: string; marker?: string } = {}) =>
  `<span data-note="footnote" data-footnote-marker="${over.marker ?? ref}" data-ref="${ref}" id="${over.id ?? `note-${ref}`}"${over.split ? ` data-split-from="${ref}"` : ""} data-test-box="${over.box ?? NOTE_BOX}">${text}</span>`;

/** One run: a note recorded with the text "Note text.", its call on page 1 and its parts on the pages given. */
function signature({ ref, call: written, notes, body = "", record }: NoteState): ControlSignature {
  const parts = notes ?? [note(ref, "Note text.")];
  const pages = [0, 1].map((index) => pagedPage({
    pageBox: [0, index * 700, 560, 400], contentBox: [56, 56 + index * 700, 450, 240],
    content: `<p data-test-box="56 ${56 + index * 700} 450 18">Body ${index}${index === 0 ? written ?? call(ref) : ""}</p>${index === 0 ? body : ""}`,
    footnotes: (parts[index] ?? "").replace(NOTE_BOX, `56 ${300 + index * 700} 450 12`), footnoteBox: [56, 296 + index * 700, 450, 40],
  }));
  return evaluatePayload<ControlSignature>(CONTROL_SIGNATURE_SOURCE, pagedDocument(pages),
    record === null ? [] : [{ ref, text: "Notetext.", unique: true, drawn: true, ...record }]);
}
const compared = (one: NoteState, two: NoteState) => compareControlSignatures(signature(one), signature(two));

describe("the link of a footnote between two runs", () => {
  it("is no difference when call and note belong together, whole or split over two pages", () => {
    assert.deepEqual(signature({ ref: "r1" }).footnoteFaults, []);
    assert.equal(compared({ ref: "r1" }, { ref: "r2" }).equal, true);
    const split = (ref: string): NoteState => ({ ref, notes: [note(ref, "Note "), note(ref, "text.", { split: true })] });
    assert.deepEqual(signature(split("r1")).footnoteFaults, []);
    assert.equal(compared(split("r1"), split("r2")).equal, true);
    assert.equal(compared({ ref: "r1" }, split("r2")).equal, false, "a note that splits in one run only is a difference");
  });

  it("is a difference whenever the paginator did not draw the reference", () => {
    for (const [label, record] of [["not recorded at all", null], ["brought along by the document", { drawn: false }], ["used twice", { drawn: false, unique: false }]] as const) {
      assert.deepEqual(compared({ ref: "r1", record }, { ref: "r2", record }).changed, ["resources"], label);
      assert.equal(compared({ ref: "r1", record }, { ref: "r1", record }).equal, true, `${label}: the same address twice is no difference`);
    }
  });

  it("does not cover a link of the author or of a script, however much it looks like one", () => {
    const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
    for (const [label, link] of [
      ["a random address", (id: string) => `<a href="#note-${id}">x</a>`],
      ["with the attributes of a call", (id: string) => call(id)],
      ["with a note of its own in the text", (id: string) => call(id) + note(id, "Forged.", { box: BOX })],
    ] as const) {
      const body = (id: string): string => link(id);
      assert.deepEqual(compared({ ref: "r1", body: body(uuid) }, { ref: "r2", body: body(uuid.replace("0f", "1f")) }).changed, ["resources"], label);
    }
    // One that names the note of the paginator is not the call: it differs in every run and is refused.
    assert.deepEqual(compared({ ref: "r1", body: '<a href="#note-r1">x</a>' }, { ref: "r2", body: '<a href="#note-r2">x</a>' }).changed, ["resources"]);
  });

  it("is refused when call and note do not belong together", () => {
    const text = "Note text.";
    const cases: [string, NoteState, string][] = [
      ["the call names another place", { ref: "r1", call: call("r1", { href: "#elsewhere" }) }, "not-recognised"],
      ["the call has another reference", { ref: "r1", call: call("r1", { ref: "r9" }) }, "not-recognised"],
      ["the call is no link", { ref: "r1", call: call("r1", { tag: "b" }) }, "not-recognised"],
      ["the call is gone", { ref: "r1", call: "" }, "not-recognised"],
      ["the call stands twice", { ref: "r1", call: call("r1") + call("r1") }, "not-recognised"],
      ["the note has another id", { ref: "r1", notes: [note("r1", text, { id: "note-r9" })] }, "not-recognised"],
      ["another element has the id the call names", { ref: "r1", notes: [note("r1", text, { id: "note-r9" })], body: '<b id="note-r1"></b>' }, "not-recognised"],
      ["its id stands twice", { ref: "r1", body: '<b id="note-r1"></b>' }, "not-recognised"],
      ["the note stands in the text", { ref: "r1", notes: [], body: note("r1", text, { box: BOX }) }, "not-recognised"],
      ["the second part is not marked as one", { ref: "r1", notes: [note("r1", "Note "), note("r1", "text.")] }, "not-recognised"],
      ["the note stands inside another one", { ref: "r1", notes: [], body: '<i data-note="footnote" data-ref="r1">Note text.</i>' }, "not-recognised"],
      ["the note is gone", { ref: "r1", notes: [] }, "text-lost"],
      ["a part of its text is gone", { ref: "r1", notes: [note("r1", "Note")] }, "text-lost"],
      ["it stands below the area", { ref: "r1", notes: [note("r1", text, { box: "56 340 450 12" })] }, "clipped"],
    ];
    for (const [label, state, fault] of cases) {
      const found = signature(state);
      assert.deepEqual(found.footnoteFaults, [fault], label);
      assert.equal(footnoteEvent(found.footnoteFaults!)?.kind, "source-layout-unsupported", label);
      assert.ok(found.resources.includes("note-r1") || !state.call?.includes("note-r1") && state.call !== undefined, `${label}: its link stays in the comparison`);
    }
    assert.equal(footnoteEvent([]), null);
    const report = runDocument({ path: "note.html", snapshot: null, infrastructure: [footnoteEvent(["text-lost"])!] }, { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} }).report;
    const [cause] = computeExitReasons({ inputsFound: 1, documents: [report], failOn: "error" });
    assert.equal(cause!.exitCode, 3);
    assert.match(cause!.hint, /footnote/u, "the hint speaks of the footnotes, not of a document that may be fine");
    assert.match(footnoteEvent(["text-lost", "text-lost", "clipped"])!.detail, /2 times Paged\.js left out its text or part of it; 1 time its text does not fit/u);
  });
});

describe("what is recorded before the layout", () => {
  const record = (before: string, after: string): unknown => {
    let recorded: unknown;
    const primitives = { ...fakePrimitives(fakeDocument("")), recordFootnotes: (capability: string, notes: unknown) => { assert.equal(capability, "cap"); recorded = notes; } };
    const handler = new Function("P", `return new (class { ${footnoteRecorderSource("cap")} })();`)(primitives) as Record<"beforeParsed" | "afterParsed", (tree: unknown) => void>;
    handler.beforeParsed(fakeDocument(before));
    handler.afterParsed(fakeDocument(after));
    return recorded;
  };

  it("names every note with its own text, and says which references Paged.js drew", () => {
    const parsed = (first: string, second: string) => `<p data-ref="p1">Text <i data-note="footnote" data-ref="${first}">One <b data-ref="b1">note</b><i data-note="footnote" data-ref="${second}">in\u00ad ner</i>.</i></p>`;
    assert.deepEqual(record("<p>Text</p>", parsed("r1", "r2")), [
      { ref: "r1", text: "Onenote.", unique: true, drawn: true }, { ref: "r2", text: "inner", unique: true, drawn: true },
    ]);
    assert.deepEqual(record('<p>Text <i data-ref="r1">One</i></p>', parsed("r1", "p1")), [
      { ref: "r1", text: "Onenote.", unique: true, drawn: false }, { ref: "p1", text: "inner", unique: false, drawn: false },
    ]);
    assert.deepEqual(record("<p>Text</p>", '<p data-ref="p1">Text</p>'), []);
  });
});

const corpus = (name: string): Snapshot => listingItsLines(structuredClone(loadCorpus().find((item) => item.name === name)!.snapshot));
const judge = (snapshot: Snapshot, ruleId: string) => runDocument({ path: "note.html", snapshot, infrastructure: [] },
  { failOn: "never", activeRules: [RULES_BY_ID.get(ruleId)!], optionsByRule: {}, coverageFloors: {} }).report;
const asNote = (block: BlockRecord): BlockRecord => ({ ...block, footnote: true });

describe("the rules and the footnotes of a page", () => {
  it("say nothing about a page break inside a note, and name why", () => {
    for (const [name, ruleId] of [["widow-trigger", "layout/widow"], ["orphan-trigger", "layout/orphan"], ["heading-bottom-trigger", "layout/heading-at-page-bottom"], ["empty-box-fragment-trigger", "layout/empty-box-fragment"]] as const) {
      const snapshot = corpus(name);
      const found = judge(snapshot, ruleId).findings;
      assert.ok(found.length > 0, `premise: ${name} fires`);
      const target = found[0]!.target.sid;
      const report = judge({ ...snapshot, blocks: snapshot.blocks.map((block) => block.sid === target ? asNote(block) : block) }, ruleId);
      assert.deepEqual(report.findings, [], name);
      const rows = report.evaluations.filter((row) => row.targetRef.sid === target);
      assert.ok(rows.length > 0 && rows.every((row) => row.status === "excluded" && row.reason === "rule/target-in-footnote" && row.countsTowardCoverage === false), name);
    }
  });

  it("report a heading at the foot of the text although a footnote lies below it", () => {
    const snapshot = corpus("heading-bottom-trigger");
    const [heading] = judge(snapshot, "layout/heading-at-page-bottom").findings;
    const on = snapshot.blocks.find((block) => block.nodeKey === heading!.target.nodeKey)!;
    const below: BlockRecord = { ...structuredClone(on), nodeKey: "bl:note", sid: "s-note", tag: "aside", lines: [], box: { ...on.box, y: on.box.y + on.box.height + 5, height: 12 } };
    assert.deepEqual(judge({ ...snapshot, blocks: [...snapshot.blocks, below] }, heading!.ruleId).findings, [], "premise: a block of the text there follows the heading");
    assert.equal(judge({ ...snapshot, blocks: [...snapshot.blocks, asNote(below)] }, heading!.ruleId).findings.length, 1);
  });

  it("do not call a page that holds only footnotes empty or a leftover, and count it as not judged", () => {
    for (const [name, ruleId] of [["half-empty-trigger", "layout/half-empty-page"], ["orphaned-continuation-trigger", "layout/orphaned-continuation-page"]] as const) {
      const snapshot = corpus(name);
      const [finding] = judge(snapshot, ruleId).findings;
      assert.ok(finding, `premise: ${name} fires`);
      const pages = (footnoteArea: object) => snapshot.pages.map((page) => page.pageNumber === finding.page ? { ...page, ...footnoteArea, fill: { vertical: 0, topGap: 0, net: 0, area: 0 } } : page);
      assert.equal(judge({ ...snapshot, pages: pages({}) }, ruleId).findings.length, 1, "premise: without footnotes it is reported");
      const report = judge({ ...snapshot, pages: pages({ footnoteArea: { x: 0, y: 500, width: 400, height: 300 } }) }, ruleId);
      assert.deepEqual(report.findings, [], name);
      assert.deepEqual(report.coverage[ruleId]!.notMeasured.filter((row) => row.reason === "env/footnote-area").map((row) => row.count), [1], name);
    }
  });

  it("measure a kept block against the page with the room of its footnotes, and decline between the two heights", () => {
    const ruleId = "layout/unbreakable-block-too-tall";
    const snapshot = corpus("too-tall-trigger");
    const [finding] = judge(snapshot, ruleId).findings;
    const page = snapshot.pages.find((item) => item.pageNumber === finding!.page)!;
    const height = finding!.measurement.value as number;
    const beside = (content: number, notes: number) => judge({ ...snapshot, pages: snapshot.pages.map((item) => item !== page ? item
      : { ...page, contentBox: { ...page.contentBox, height: content }, footnoteArea: { ...page.contentBox, y: page.contentBox.y + content, height: notes } }) }, ruleId);
    const taller = beside(height - 200, 100);
    assert.match(taller.findings[0]!.message, /with the room of its footnotes/u);
    assert.equal(taller.findings[0]!.measurement.threshold, height - 100);
    const between = beside(height - 50, 100);
    assert.deepEqual(between.findings, []);
    assert.equal(between.verdict, "insufficient-coverage", "nobody can say whether it fits: not clean");
    assert.deepEqual(between.coverage[ruleId]!.notMeasured.map((row) => row.reason), ["env/footnote-area"]);
    assert.equal(beside(height + 1, 100).verdict, "clean");
  });

  it("refuse a snapshot whose footnote facts have the wrong type", () => {
    const snapshot = corpus("widow-trigger");
    for (const broken of [
      { ...snapshot, blocks: [{ ...snapshot.blocks[0]!, footnote: "yes" }, ...snapshot.blocks.slice(1)] },
      { ...snapshot, pages: [{ ...snapshot.pages[0]!, footnoteArea: { x: 0, y: 0, width: 1 } }, ...snapshot.pages.slice(1)] },
    ]) assert.equal(judge(broken as unknown as Snapshot, "layout/widow").verdict, "infrastructure");
  });
});

describe("the evidence marks of a footnote", () => {
  const install = (footnotes: string) => {
    const document = pagedDocument([pagedPage({
      pageBox: [0, 0, 560, 400], contentBox: [56, 56, 450, 240], footnoteBox: [56, 330, 450, 24], footnotes,
      content: '<p data-bl-sid="s1" data-ref="r1" data-test-box="56 56 450 18">Text</p>',
    })]);
    const overlay = overlayController(OVERLAY_SOURCE, document);
    return overlay.control(overlay.capability, "install").value as OverlayInstallation;
  };
  const block = (box: string, attributes = "") => `<aside ${attributes} data-bl-sid="s2" data-ref="r2" data-test-box="${box}">Note</aside>`;
  const NOTE = 'data-note="footnote"';

  it("lie in the footnote area, the end mark on the last pixel the area shows", () => {
    const placed = install(block("56 330 450 24", NOTE));
    assert.deepEqual(placed.unplacedMarks, []);
    assert.deepEqual(placed.marks.filter((mark) => mark.sid === "s2").map(({ side, xPx, yPx }) => [side, xPx, yPx]), [["start", 56, 330], ["end", 56, 353]]);
  });

  it("stand on the last visible pixel when the area is up to two pixels shorter than its notes", () => {
    const placed = install(block("56 330 450 25.1", NOTE));
    assert.deepEqual(placed.unplacedMarks, []);
    assert.equal(placed.marks.at(-1)!.yPx, 353);
  });

  it("are refused outside it, and in a footnote area that Paged.js did not fill", () => {
    assert.equal(install(block("56 330 450 60", NOTE)).unplacedMarks.length, 1, "the end is cut off");
    assert.equal(install(block("40 330 450 24", NOTE)).unplacedMarks.length, 2, "beside the area");
    assert.equal(install(block("56 330 450 24")).unplacedMarks.length, 2, "no note of Paged.js");
  });
});
