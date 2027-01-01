/**
 * Paged.js footnotes: what may differ between the two runs of a document, and what the rules say of
 * a note. The page trees reproduce what Paged.js 0.4.3 builds (src/paginate/footnotes.ts); the live
 * suite runs the same code against the paginator itself (tests/live/footnotes.test.ts).
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { footnoteMarkerFaults } from "../../src/acquire/render-run.ts";
import { runDocument } from "../../src/core/engine.ts";
import { computeExitReasons } from "../../src/core/exit-reasons.ts";
import type { BlockRecord, Snapshot } from "../../src/core/types.ts";
import { buildSourceModel, compareControlSignatures, CONTROL_SIGNATURE_SOURCE, controlDifference, SNAPSHOT_SOURCE, type ControlSignature, type RawSnapshot } from "../../src/measure/snapshot.ts";
import { COLLECTOR_SOURCE, type CollectorResult } from "../../src/paginate/collector.ts";
import { footnoteEvent, footnoteRecorderSource, markerFaults, type FootnoteRecord, type NoteMarker } from "../../src/paginate/footnotes.ts";
import { OVERLAY_SOURCE, type OverlayInstallation } from "../../src/render/overlay.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { listingItsLines, loadCorpus } from "../fixtures/corpus.ts";
import { evaluatePayload, fakeDocument, fakePrimitives, matches, overlayController, pagedDocument, pagedPage, runCollector, type FakeNode } from "../fixtures/paged-dom.ts";

const BOX = '56 56 450 18', NOTE_BOX = '56 300 450 12';
interface NoteState { ref: string; call?: string; notes?: string[]; body?: string; record?: Partial<FootnoteRecord> | null; also?: FootnoteRecord[] }

const call = (ref: string, over: { href?: string; ref?: string; tag?: string } = {}) =>
  `<${over.tag ?? "a"} data-footnote-call="${ref}" data-ref="${over.ref ?? ref}" href="${over.href ?? `#note-${ref}`}"></${over.tag ?? "a"}>`;
const note = (ref: string, text: string, over: { id?: string; split?: boolean; box?: string; marker?: string } = {}) =>
  `<span data-note="footnote" data-footnote-marker="${over.marker ?? ref}" data-ref="${ref}" id="${over.id ?? `note-${ref}`}"${over.split ? ` data-split-from="${ref}"` : ""} data-test-box="${over.box ?? NOTE_BOX}">${text}</span>`;

/** One run: a note recorded with the text "Note text.", its call on page 1 and its parts on the pages given. */
function signature({ ref, call: written, notes, body = "", record, also = [] }: NoteState): ControlSignature {
  const parts = notes ?? [note(ref, "Note text.")];
  const pages = [0, 1].map((index) => pagedPage({
    pageBox: [0, index * 700, 560, 400], contentBox: [56, 56 + index * 700, 450, 240],
    content: `<p data-test-box="56 ${56 + index * 700} 450 18">Body ${index}${index === 0 ? written ?? call(ref) : ""}</p>${index === 0 ? body : ""}`,
    footnotes: (parts[index] ?? "").replace(NOTE_BOX, `56 ${300 + index * 700} 450 12`), footnoteBox: [56, 296 + index * 700, 450, 40],
  }));
  return evaluatePayload<ControlSignature>(CONTROL_SIGNATURE_SOURCE, pagedDocument(pages),
    record === null ? [] : [{ ref, text: "Notetext.", unique: true, drawn: true, ...record }, ...also]);
}
/** Two runs of a document whose source is `source`. */
const compared = (one: NoteState, two: NoteState, source = "") => compareControlSignatures(signature(one), signature(two), buildSourceModel(source, "note.html"));

describe("the link of a footnote between two runs", () => {
  it("is no difference when call and note belong together, whole or split over two pages", () => {
    assert.deepEqual(signature({ ref: "r1" }).footnotes, []);
    assert.equal(compared({ ref: "r1" }, { ref: "r2" }).equal, true);
    const split = (ref: string): NoteState => ({ ref, notes: [note(ref, "Note "), note(ref, "text.", { split: true })] });
    assert.deepEqual(signature(split("r1")).footnotes, []);
    assert.equal(compared(split("r1"), split("r2")).equal, true);
    assert.equal(compared({ ref: "r1" }, split("r2")).equal, false, "a note that splits in one run only is a difference");
  });

  it("is a difference whenever the paginator did not draw the reference", () => {
    for (const [label, record] of [["not recorded at all", null], ["brought along by the document", { drawn: false }]] as const) {
      assert.deepEqual(compared({ ref: "r1", record }, { ref: "r2", record }).changed, ["resources", "ids"], label);
      assert.equal(compared({ ref: "r1", record }, { ref: "r1", record }).equal, true, `${label}: the same address twice is no difference`);
    }
  });

  it("does not cover a link of the author or of a script, however much it looks like one", () => {
    const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
    for (const [label, link, more] of [
      ["a random address", (id: string) => `<a href="#note-${id}">x</a>`, []],
      ["with the attributes of a call", (id: string) => call(id), []],
      ["with a note of its own in the text", (id: string) => call(id) + note(id, "Forged.", { box: BOX }), ["ids"]],
    ] as const) {
      const body = (id: string): string => link(id);
      assert.deepEqual(compared({ ref: "r1", body: body(uuid) }, { ref: "r2", body: body(uuid.replace("0f", "1f")) }).changed, ["resources", ...more], label);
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
      ["its first part is marked as a continuation", { ref: "r1", notes: [note("r1", text, { split: true })] }, "not-recognised"],
      ["a second part stands before the call", { ref: "r1", call: "", notes: [note("r1", "Note "), note("r1", `text.${call("r1")}`, { split: true })] }, "not-recognised"],
      ["a copy of it has no marker", { ref: "r1", notes: [note("r1", text) + '<i data-note="footnote" data-ref="r1">Note text.</i>'] }, "not-recognised"],
      ["another element has the same reference", { ref: "r1", record: { unique: false, drawn: false } }, "not-recognised"],
      ["the note stands inside another one", { ref: "r1", notes: [], body: '<i data-note="footnote" data-ref="r1">Note text.</i>' }, "not-recognised"],
      ["the note is gone", { ref: "r1", notes: [] }, "text-lost"],
      ["a part of its text is gone", { ref: "r1", notes: [note("r1", "Note")] }, "text-lost"],
      ["it stands there twice", { ref: "r1", notes: [note("r1", "Note text.Note text.")] }, "text-twice"],
      ["a part of it stands there twice", { ref: "r1", notes: [note("r1", "Note text."), note("r1", "text.", { split: true })] }, "text-twice"],
      ["other words stand beside its own", { ref: "r1", notes: [note("r1", "Note text. More.")] }, "text-lost"],
      ["it stands below the area", { ref: "r1", notes: [note("r1", text, { box: "56 340 450 12" })] }, "clipped"],
    ];
    for (const [label, state, fault] of cases) {
      const found = signature(state);
      assert.deepEqual(found.footnotes, [fault], label);
      assert.equal(footnoteEvent(found.footnotes!)?.kind, "source-layout-unsupported", label);
      assert.ok(found.resources.includes("note-r1") || !state.call?.includes("note-r1") && state.call !== undefined, `${label}: its link stays in the comparison`);
    }
    assert.equal(footnoteEvent([]), null);
    // The hint speaks of the footnotes, not of a document that may be fine, and of what is wrong with them.
    for (const [fault, hint] of [["text-lost", /a footnote inside a footnote/u], ["text-twice", /printed twice/u], ["number-clipped", /margin-left/u], ["number-unmeasured", /list-style-position: inside/u], ["number-wrong", /counter\(footnote-marker\) instead of counter\(footnote\)/u], ["not-recognised", /a script that changes footnotes/u], ["clipped", /overflow-wrap: anywhere/u], ["not-visible", /not p a/u]] as const) {
      const report = runDocument({ path: "note.html", snapshot: null, infrastructure: [footnoteEvent([fault])!] }, { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} }).report;
      const [cause] = computeExitReasons({ inputsFound: 1, documents: [report], failOn: "error" });
      assert.equal(cause!.exitCode, 3);
      assert.match(cause!.hint, hint);
    }
    assert.match(footnoteEvent(["text-lost", "text-lost", "clipped"])!.detail, /2 times Paged\.js left out its text or part of it; 1 time its content does not fit/u);
  });
});

describe("an address or id of the author beside a footnote", () => {
  // Both runs hold the same set of addresses, so only their place tells the difference.
  const link = (href: string) => `<a href="${href}">x</a>`, image = (src: string) => `<img src="${src}">`;
  const cases: [string, string, string][] = [
    ["two links are exchanged", link("#a") + link("#b"), link("#b") + link("#a")],
    ["two images are exchanged", image("a.png") + image("b.png"), image("b.png") + image("a.png")],
    ["an address moves to another element", `${link("#a")}<a>x</a>`, `<a>x</a>${link("#a")}`],
    ["two backgrounds are exchanged", '<b style="background:url(a.png)"></b><b style="background:url(b.png)"></b>', '<b style="background:url(b.png)"></b><b style="background:url(a.png)"></b>'],
  ];

  it("is a difference when it changes from run to run", () => {
    for (const [label, one, two] of cases) {
      assert.deepEqual(compared({ ref: "r1", body: one }, { ref: "r2", body: two }).changed, ["resources"], label);
      assert.equal(compared({ ref: "r1", body: one }, { ref: "r2", body: one }).equal, true, `${label}: premise`);
    }
    // The links of two notes are told apart in the notes as well.
    const notes = (ref: string, one: string, two: string): NoteState => ({ ref, notes: [note(ref, "Note text.") + `<p>${link(one)}${link(two)}</p>`] });
    assert.deepEqual(compared(notes("r1", "#a", "#b"), notes("r2", "#b", "#a")).changed, ["resources"]);
  });

  it("is a difference where the note is the link itself: only the address of its call belongs to Paged.js", () => {
    // `also`: an attribute of the document that looks like the mark of a call does not hide it either.
    for (const also of ["", ' data-footnote-call="x"']) {
      const linked = (ref: string, href: string): NoteState => ({ ref, notes: [note(ref, "Note text.").replace("<span", `<a href="${href}"${also}`).replace("</span>", "</a>")] });
      assert.deepEqual(signature(linked("r1", "https://example.org/a")).footnotes, [], "premise");
      assert.equal(compared(linked("r1", "https://example.org/a"), linked("r2", "https://example.org/a")).equal, true);
      assert.deepEqual(compared(linked("r1", "https://example.org/a"), linked("r2", "https://example.org/b")).changed, ["resources"]);
      // It leads somewhere like any other link.
      const goal = (ref: string, id: string): NoteState => ({ ...linked(ref, "#goal"), body: `<b id="${id}"></b>` });
      assert.deepEqual(compared(goal("r1", "goal"), goal("r2", "x1")).changed, ["ids"]);
    }
  });

  it("is a difference in a document without a footnote as well", () => {
    for (const [label, one, two] of cases) assert.deepEqual(compared({ ref: "r1", record: null, body: one }, { ref: "r1", record: null, body: two }).changed, ["resources"], label);
  });

  it("is held once, however often it stands on the pages: a logo in the running header can be large", () => {
    const logo = `data:image/png;base64,${"A".repeat(5000)}`;
    assert.ok(signature({ ref: "r1", record: null, body: image(logo).repeat(50) }).resources.length < 10_000);
  });

  it("is a difference when a footnote is whole in one run only, or stands on other pages", () => {
    const whole: NoteState = { ref: "r1", record: { drawn: false } }, broken: NoteState = { ...whole, call: call("r1", { tag: "a" }) + call("r1") };
    assert.deepEqual(compareControlSignatures({ ...signature(whole), footnotes: ["clipped"] }, signature(whole), buildSourceModel("", "note.html")).changed, ["footnotes"]);
    assert.ok(compared(whole, broken).changed.includes("footnotes"));
    // Same pages, boxes, words and styles; only the pair says which page holds the note.
    const one = signature({ ref: "r1" }), two = signature({ ref: "r2", notes: ["", note("r2", "Note text.")] });
    assert.notEqual(one.resources, two.resources);
    // Two calls that are exchanged each lead to the note of the other.
    const pair = (a: string, b: string, calls: string): NoteState => ({ ref: a, call: calls, notes: [note(a, "Note text.") + note(b, "Note text.")], also: [{ ref: b, text: "Notetext.", unique: true, drawn: true }] });
    assert.deepEqual(signature(pair("r1", "s1", call("r1") + call("s1"))).footnotes, [], "premise");
    assert.equal(compared(pair("r1", "s1", call("r1") + call("s1")), pair("r2", "s2", call("r2") + call("s2"))).equal, true, "premise");
    assert.deepEqual(compared(pair("r1", "s1", call("r1") + call("s1")), pair("r2", "s2", call("s2") + call("r2"))).changed, ["resources"]);
  });
});

describe("an id that a script sets", () => {
  // `record: null`: a document without footnotes; with one, the rule is the same.
  const differs = (one: string, two: string, source = "") => {
    const states = [{ ref: "r1", record: null }, { ref: "r1" }].map((state) => compared({ ...state, body: one }, { ...state, body: two }, source));
    assert.deepEqual(states[0]!.changed, states[1]!.changed);
    return states[0]!;
  };

  it("is no difference where nobody can have meant it: the parts of a chart, the targets of aria", () => {
    const chart = (id: string) => `<svg><defs><clipPath id="clip-${id}"></clipPath></defs><rect clip-path="url(#clip-${id})"></rect></svg>`;
    assert.equal(differs(chart("17"), chart("94"), '<div id="chart"></div>').equal, true);
    const section = (id: string) => `<section data-bl-sid="s0001" aria-labelledby="${id}"><h2 data-bl-sid="s0002" id="${id}">Goal</h2></section>`;
    assert.equal(differs(section("u1"), section("u2"), '<section data-bl-sid="s0001"><h2 data-bl-sid="s0002">Goal</h2></section>').equal, true);
  });

  it("is a difference where it stands in the source, a link leads to it, or it took the place of one of the source", () => {
    const heading = (id: string, sid = "") => `<h2${sid} id="${id}">Goal</h2>`, link = '<a href="#goal">Goal</a>', sid = ' data-bl-sid="s0001"';
    const cases: [string, string, string, string][] = [
      ["one run has the id of the source", heading("goal"), heading("x1"), heading("goal")],
      ["a link leads to it in one run", link + heading("goal"), link + heading("x1"), ""],
      ["the block had an id in the source", heading("x1", sid), heading("x2", sid), heading("goal", sid)],
      ["a link leads to an id that only the source still has", `${link}<a id="x1"></a>`, `${link}<a id="x2"></a>`, '<a id="goal"></a>'],
      ["it is the one Paged.js kept", '<b data-id="goal"></b>', '<b data-id="x1"></b>', '<b id="goal"></b>'],
    ];
    for (const [label, one, two, source] of cases) {
      assert.deepEqual(differs(one, two, source).changed, ["ids"], label);
      assert.equal(differs(one, one, source).equal, true, `${label}: premise`);
    }
    // A script may give a block another id, the same in every run.
    assert.equal(differs(heading("x1", sid), heading("x1", sid), heading("goal", sid)).equal, true);
  });

  it("is not blamed on a link to a footnote, whose id Paged.js replaces", () => {
    const body = (id: string) => `<a href="#mine">note 1</a><i id="${id}"></i>`, source = '<i id="mine">Note text.</i>';
    assert.equal(compared({ ref: "r1", body: body("x1"), record: { id: "mine" } }, { ref: "r2", body: body("x2"), record: { id: "mine" } }, source).equal, true);
  });

  it("is not blamed on a link to something that is not on the pages, or that a script removed", () => {
    // <html> and <body> lie outside the pages, a template is not laid out: the link is the same dead end in both runs.
    const body = (id: string, href = "#top") => `<a href="${href}">Back to top</a><svg><clipPath id="${id}"></clipPath></svg>`;
    for (const source of ['<body id="top"></body>', '<html id="top"></html>', '<template id="top"></template>', '<p>An <i id="top">old</i> word.</p>']) assert.equal(differs(body("c1"), body("c2"), source).equal, true, source);
    // An element of the same kind may be the one that lost it, unless it came from the source without an id.
    const anchor = (id: string, sid = "") => `<a href="#top">Back to top</a><a id="${id}"${sid}></a>`, source = '<a id="top"></a><p data-bl-sid="s0009"></p>';
    assert.deepEqual(differs(anchor("c1"), anchor("c2"), source).changed, ["ids"]);
    assert.equal(differs(anchor("c1", ' data-bl-sid="s0009"'), anchor("c2", ' data-bl-sid="s0009"'), source).equal, true);
  });

  it("is a difference where a link names it in the control run only, or percent-encoded", () => {
    const at = (id: string, href: string) => `<a href="${href}">x</a><b id="${id}"></b>`;
    assert.ok(differs(at("x1", "#other"), at("x2", "#x2")).changed.includes("ids"));
    assert.deepEqual(differs(at("\u00fcber", "#%C3%BCber"), at("x2", "#%C3%BCber")).changed, ["ids"]);
  });

  it("is not named beside a footnote that is refused on its own, nor where the boxes differ", () => {
    const broken = (ref: string): NoteState => ({ ref, notes: [note(ref, "Note")] });
    assert.deepEqual(compared(broken("r1"), broken("r2")).changed, ["resources"]);
    assert.deepEqual(compared({ ref: "r1", body: '<b id="goal"></b>' }, { ref: "r1", body: '<b></b><b id="goal"></b>' }, '<b id="goal"></b>').changed, ["geometry", "style", "resources"]);
  });

  it("is named as the cause, with both values and what to do", () => {
    const found = differs('<h2 id="goal">Goal</h2>', '<h2 id="x1">Goal</h2>', '<h2 id="goal">Goal</h2>');
    const event = controlDifference(found)!;
    assert.match(event.detail, /quantities: ids; the id of an element is "goal" in one run and "x1" in the other/u);
    assert.equal(controlDifference(differs("", "")), null);
    assert.match(controlDifference(compared({ ref: "r1", body: '<a href="#a">x</a>' }, { ref: "r1", body: '<a href="#b">x</a>' }))!.detail, /quantities: resources$/u);
    const report = runDocument({ path: "note.html", snapshot: null, infrastructure: [event] }, { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} }).report;
    assert.match(computeExitReasons({ inputsFound: 1, documents: [report], failOn: "error" })[0]!.hint, /give it the same id in every run/u);
  });
});

describe("what a footnote shows", () => {
  const LONG = "abcdefghij".repeat(15); // 4 px per character: 600 px in an area of 450 px
  const at = (box: string, text: string, style = "") => `<i style="${style}" data-test-box="${box}">${text}</i>`;
  const faults = (inner: string, text: string, record: Partial<FootnoteRecord> = {}, over = {}) => signature({ ref: "r1", notes: [note("r1", inner)], record: { text, ...record }, ...over }).footnotes;
  const picture = (box: string, style = "") => `<img data-ref="im" style="${style}" data-test-box="${box}">`;

  it("must lie inside the footnote area on every side, not only with its middle", () => {
    const cases: [string, string, string, string[]][] = [
      ["a word too long for the line", at("56 300 600 12", LONG), LONG, ["clipped"]],
      ["one that begins before the area", at("40 300 40 12", "abcdefghij"), "abcdefghij", ["clipped"]],
      ["the last letter alone", at("400 300 112 12", LONG.slice(0, 28)), LONG.slice(0, 28), ["clipped"]],
      ["one pixel of rounding", at("399 300 108 12", LONG.slice(0, 27)), LONG.slice(0, 27), []],
      ["blanks that hang over the end of the line", at("456 300 70 12", "abcdefghij     ") + at("56 312 12 12", "klm"), "abcdefghijklm", []],
      ["the lower half of the last line", at("56 328 40 16", "abcdefghij", "font-size:16px"), "abcdefghij", ["clipped"]],
      ["the upper half of the first line", at("56 286 40 16", "abcdefghij", "font-size:16px"), "abcdefghij", ["clipped"]],
      ["two pixels, which Paged.js loses in rounding", at("56 326 40 12", "abcdefghij", "font-size:12px"), "abcdefghij", []],
      ["the empty rim of a tall font", at("56 300 40 40", "abcdefghij", "font-size:16px"), "abcdefghij", []],
      ["an element in the note that cuts it off", `<b style="overflow-x:hidden" data-test-box="56 300 9 12">${at("56 300 40 12", "abcdefghij")}</b>`, "abcdefghij", ["clipped"]],
      ["an element in the note that holds all of it", `<b style="overflow-x:hidden" data-test-box="56 300 40 12">${at("56 300 40 12", "abcdefghij")}</b>`, "abcdefghij", []],
      ["a clip-path, which nobody measures here", at("56 300 40 12", "abcdefghij", "clip-path:circle(5px)"), "abcdefghij", ["clipped"]],
    ];
    for (const [label, inner, text, expected] of cases) assert.deepEqual(faults(inner, text), expected, label);
    assert.match(footnoteEvent(["clipped"])!.detail, /cut off/u);
  });

  it("must hold the images and table cells it had in the text, whole and visible", () => {
    const boxes = "im IMG";
    assert.deepEqual(faults(`Note text.${picture("56 300 200 12")}`, "Notetext.", { boxes }), []);
    assert.deepEqual(faults(`Note text.${picture("400 300 200 12")}`, "Notetext.", { boxes }), ["clipped"]);
    assert.deepEqual(faults(`Note text.${picture("56 300 200 12", "display:none")}`, "Notetext.", { boxes }), ["not-visible"]);
    assert.deepEqual(faults("Note text.", "Notetext.", { boxes }), ["not-visible"], "it is gone");
    assert.deepEqual(faults(`Note text.${picture("400 300 200 12", "visibility:hidden")}`, "Notetext."), [], "it did not show in the text either");
    assert.deepEqual(faults('<table data-test-box="56 300 600 12"><tr><td data-ref="c1" data-test-box="400 300 200 12"></td></tr></table>Note text.', "Notetext.", { boxes: "c1 TD" }), ["clipped"]);
  });

  it("gets no allowance for the height of a font where the text is turned, scaled or set upright", () => {
    const tall = (style: string, box = "56 290 20 50") => faults(at(box, "abcde", `font-size:16px;${style}`), "abcde"); // 50 px high, 17 of them allowed on either side
    for (const style of ["", "transform:none", "transform:matrix(1, 0, 0, 1, 5, 0)", "transform:matrix(-1, 0, 0, -1, 0, 0)", "rotate:180deg", "scale:1"]) assert.deepEqual(tall(style), [], style);
    for (const style of ["transform:matrix(0, -1, 1, 0, 0, 0)", "transform:matrix(0.99, -0.14, 0.14, 0.99, 0, 0)", "transform:matrix(2.4, 0, 0, 2.4, 0, 0)", "rotate:90deg", "scale:2.4", "offset-path:path('M0 0L9 9')", "writing-mode:vertical-rl"]) assert.deepEqual(tall(style), ["clipped"], style);
    // Across the line the allowance is the same in upright text; an ancestor turns the text as well.
    assert.deepEqual(tall("writing-mode:vertical-rl", "40 300 50 20"), []);
    assert.deepEqual(faults(`<b style="rotate:90deg">${at("56 290 20 50", "abcde", "font-size:16px")}</b>`, "abcde"), ["clipped"]);
    // Zoomed text is as large as it looks, not as its font size says.
    assert.deepEqual(faults(`<b style="zoom:3">${at("56 290 20 50", "abcde", "font-size:16px")}</b>`, "abcde"), ["clipped"]);
  });

  it("must lie on the page and inside everything between the page and the note", () => {
    const placed = (area: string, style = "", box = "300 300 250 12") => {
      const page = pagedPage({ pageBox: [0, 0, 560, 400], contentBox: [56, 56, 450, 240], content: `<p data-test-box="56 56 450 18">${call("r1")}</p>`, footnotes: note("r1", at(box, "abcdefghij")), footnoteBox: [56, 296, 600, 40] })
        .replace('class="pagedjs_footnote_area"', `class="pagedjs_footnote_area" style="${area}"`).replace('class="pagedjs_footnote_content"', `class="pagedjs_footnote_content" data-test-box="56 296 600 40" style="${style}"`);
      return evaluatePayload<ControlSignature>(CONTROL_SIGNATURE_SOURCE, pagedDocument([page]), [{ ref: "r1", text: "abcdefghij", unique: true, drawn: true }]).footnotes;
    };
    assert.deepEqual(placed(""), [], "premise");
    assert.deepEqual(placed("", "", "540 300 40 12"), ["clipped"], "inside the area and beyond the page");
    for (const style of ["clip-path:inset(0 50% 0 0)", "clip-path:circle(5px)"]) { assert.deepEqual(placed(style), ["clipped"], style); assert.deepEqual(placed("", style), ["clipped"], style); }
    for (const style of ["opacity:0", "filter:opacity(0)"]) { assert.deepEqual(placed(style), ["not-visible"], style); assert.deepEqual(placed("", style), ["not-visible"], style); }
    for (const style of ["opacity:0.8", "filter:grayscale(1)"]) { assert.deepEqual(placed(style), [], style); assert.deepEqual(placed("", style), [], style); }
  });

  it("is not cut off, whatever showed of it in the text", () => {
    assert.deepEqual(faults(at("56 300 600 12", LONG), LONG, { visible: "0".repeat(LONG.length) }), ["clipped"], "cut short");
    assert.deepEqual(faults(at("600 300 40 12", "abcdefghij"), "abcdefghij", { visible: "0".repeat(10) }), ["clipped"], "gone beyond the edge, and nothing in the text says that its author meant it");
    assert.deepEqual(faults(at("56 300 40 12", "abcdefghij"), "abcdefghij", { visible: "0".repeat(10) }), [], "whole");
    assert.deepEqual(faults(`Note ${picture("400 300 200 12")}`, "Note", { visible: "0000" }), ["clipped"], "a picture");
    // Shown in part of the text, hidden in the rest: that rest is for screen readers, here as there.
    const reader = `<b style="overflow-x:hidden" data-test-box="56 300 1 1">${at("56 300 40 12", "abcde")}</b>`;
    assert.deepEqual(faults(`Note${reader}`, "Noteabcde", { visible: "111100000" }), []);
    assert.deepEqual(faults(`Note${reader}`, "Noteabcde"), ["clipped"], "it showed in the text");
    // A picture in a frame is the crop of its author; what the frame shows has to lie in the area.
    const crop = (frame: string) => `Note<b style="overflow-x:hidden" data-test-box="${frame}">${picture("40 300 900 12")}</b>`;
    assert.deepEqual(faults(crop("56 300 30 12"), "Note", { boxes: "" }), []);
    assert.deepEqual(faults(crop("56 300 30 12"), "Note", { boxes: "im IMG" }), ["clipped"], "the frame is there in the area only");
    assert.deepEqual(faults(crop("400 300 200 12"), "Note", { boxes: "" }), ["clipped"]);
  });

  it("does not take the colour of what lies below it", () => {
    const word = (style: string) => at(NOTE_BOX, "text.", style);
    const white = "color:rgb(255, 255, 255)";
    for (const style of [white, "color:rgba(0, 0, 0, 0)", "-webkit-text-fill-color:rgb(255, 255, 255)", "color:rgb(9, 9, 9);background-color:rgb(9, 9, 9)"]) {
      assert.deepEqual(faults(`Note ${word(style)}`, "Notetext."), ["not-visible"], style);
      assert.deepEqual(faults(`Note ${word(style)}`, "Notetext.", { visible: "111100000" }), [], `${style}: in the text as well`);
    }
    for (const style of ["color:rgb(90, 90, 90)", `${white};background-color:rgb(0, 90, 200)`, `${white};background-image:url(a.png)`, `${white};background-color:rgba(0, 0, 0, 0.5)`, "color:rgba(0, 0, 0, 0);background-clip:text"]) {
      assert.deepEqual(faults(`Note ${word(style)}`, "Notetext."), [], style);
    }
    assert.deepEqual(faults(`<b style="background-color:rgb(0, 0, 0)">${word(white)}</b>`, "text."), [], "on the ground of its parent");
  });

  it("must show its number, and those of a list in it", () => {
    const item = (style = "") => `<b style="display:list-item;${style}" data-test-box="76 300 90 12">abc</b>`;
    const markers = (inner: string, text: string) => signature({ ref: "r1", notes: [note("r1", inner)], record: { text } }).markers;
    assert.deepEqual(markers(item(), "abc"), [{ note: 0, at: 1, edge: { x: 56, y: 296, right: 506, bottom: 336 }, em: 13.33, vertical: false, symbol: false }]);
    assert.deepEqual(markers(item("overflow-x:hidden"), "abc")![0]!.edge.x, 76, "what cuts off the item cuts off its number");
    const hidden = signature({ ref: "r1", notes: [note("r1", `Note${item("visibility:hidden")}`)], record: { text: "Noteabc", visible: "1111000" } });
    assert.deepEqual([hidden.footnotes, hidden.markers], [[], []], "what is not seen has none");
    assert.deepEqual(markers(`${item()}<i>lost</i>`, "abc"), [], "a note with another fault has been refused");
    const [marker] = markers(item(), "abc")!, box = (x: number, width: number, y = 300, height = 12) => ({ x, y, width, height });
    const cases: [string, Parameters<typeof markerFaults>[1], string[]][] = [
      ["it stands beside the text", [box(60, 15)], []],
      ["a pixel of rounding", [box(55, 15)], []],
      ["two pixels", [box(54, 15)], ["number-clipped"]],
      ["it stands outside the area", [box(40, 15)], ["number-clipped"]],
      ["half of it does", [box(50, 15)], ["number-clipped"]],
      ["on the other side, in right-to-left text", [box(500, 15)], ["number-clipped"]],
      ["below the area", [box(60, 15, 330)], ["number-clipped"]],
      ["the empty rim of a tall font", [box(60, 15, 290, 30)], []],
      ["its author took it away", [null], []],
      ["the browser does not say", [undefined], ["number-unmeasured"]],
    ];
    for (const [label, boxes, expected] of cases) assert.deepEqual(markerFaults([marker!], boxes), expected, label);
    // Chrome leaves an empty pixel on either side of a filled bullet; a number, a circle, or a text in place of the bullet fills its box.
    for (const type of ["disc", "square"]) assert.equal(markers(item(`list-style-type:${type}`), "abc")![0]!.symbol, true, type);
    for (const style of ["list-style-type:decimal", "list-style-type:circle", "list-style-type:'\u2013'", "list-style-type:disc;list-style-image:url(a.png)"]) assert.equal(markers(item(style), "abc")![0]!.symbol, false, style);
    assert.equal(markers(item("list-style-type:disc").replace("<b ", "<b data-test-marker='\"*\"' "), "abc")![0]!.symbol, false, "its author wrote another one");
    const bullet = { ...marker!, symbol: true };
    assert.deepEqual([54, 53].map((x) => markerFaults([bullet], [box(x, 5)]).length), [0, 1], "the left edge lies at 56");
    assert.deepEqual([503, 504].map((x) => markerFaults([bullet], [box(x, 5)]).length), [0, 1], "the right edge lies at 506");
    assert.deepEqual([293, 292].map((y) => markerFaults([{ ...bullet, em: 0, vertical: true }], [box(60, 5, y, 5)]).length), [0, 1], "along the line of upright text");
    assert.deepEqual(markerFaults([marker!, { ...marker!, at: 2 }, { ...marker!, note: 1 }], [box(40, 15), box(40, 15), box(40, 15)]), ["number-clipped", "number-clipped"], "one fault for each note");
    assert.deepEqual(markerFaults([marker!, { ...marker!, at: 2 }], [box(40, 15), undefined]), ["number-clipped"], "what is known comes first");
    assert.deepEqual(markerFaults([{ ...marker!, em: 0 }], [box(60, 15, 290, 30)]), ["number-clipped"], "a turned number gets no allowance");
  });

  it("asks the browser where every number stands, and takes no answer for a fault", async () => {
    // One element for each answer: a number that is cut off, one that has room, none, and two ways to fail.
    const marker = (at: number): NoteMarker => ({ note: at, at, edge: { x: 56, y: 296, right: 506, bottom: 336 }, em: 0, vertical: false, symbol: false });
    const quad = (x: number) => [x, 300, x + 15, 300, x + 15, 312, x, 312];
    const ask = async (answers: readonly ("cut" | "room" | "none" | "no node" | "no box")[]) => {
      const calls: string[] = [];
      const send = async (method: string, { nodeId = 0, backendNodeId = 0 }: { nodeId?: number; backendNodeId?: number } = {}) => {
        calls.push(method);
        if (method === "DOM.getDocument") return { root: { nodeId: 99 } };
        if (method === "DOM.querySelectorAll") return { nodeIds: answers.map((_, at) => at + 10) };
        const answer = answers[(nodeId || backendNodeId) - 10];
        if (method === "DOM.describeNode") { if (answer === "no node") throw new Error("gone"); return { node: { pseudoElements: answer === "none" ? [{ pseudoType: "before", backendNodeId: nodeId }] : [{ pseudoType: "marker", backendNodeId: nodeId }] } }; }
        if (method === "DOM.getBoxModel") { if (answer === "no box") throw new Error("no box"); return { model: { border: quad(answer === "cut" ? 20 : 60) } }; }
        return {};
      };
      const page = { createCDPSession: async () => ({ send, detach: async () => { calls.push("detach"); } }) } as unknown as Parameters<typeof footnoteMarkerFaults>[0];
      return { faults: await footnoteMarkerFaults(page, answers.map((_, at) => marker(at))), calls };
    };
    assert.deepEqual((await ask(["room", "none"])).faults, []);
    assert.deepEqual((await ask(["room", "cut", "none"])).faults, ["number-clipped"]);
    assert.deepEqual((await ask(["no node", "room", "no box"])).faults, ["number-unmeasured", "number-unmeasured"]);
    assert.equal((await ask(["cut"])).calls.at(-1), "detach");
    assert.deepEqual((await ask([])).calls, [], "no number, no question");
    await assert.rejects(footnoteMarkerFaults({} as Parameters<typeof footnoteMarkerFaults>[0], [marker(0)]), /no CDP session/u);
  });

  it("must be visible where it was visible in the text", () => {
    for (const style of ["display:none", "visibility:hidden", "opacity:0", "content-visibility:hidden"]) {
      const inner = `Note <b style="${style}">${at(NOTE_BOX, "text.", style.startsWith("visibility") ? style : "")}</b>`; // it inherits
      assert.deepEqual(faults(inner, "Notetext."), ["not-visible"], style);
      assert.deepEqual(faults(inner, "Notetext.", { visible: "111100000" }), [], `${style}: hidden in the text as well`);
    }
    assert.deepEqual(faults(`Note ${at(NOTE_BOX, "text.", "content-visibility:hidden")}`, "Notetext."), ["not-visible"], "its own text is skipped as well");
    assert.match(footnoteEvent(["not-visible"])!.detail, /shows in the text and not in the footnote area/u);
  });

  it("must keep the generated text it had in the text", () => {
    const link = (attribute: string) => `Note text.<a data-ref="g1" ${attribute} data-test-box="56 312 40 12"></a>`;
    const boxes = 'g1 ::after " (example.org)"';
    assert.deepEqual(faults(link(`data-test-after='" (example.org)"'`), "Notetext.", { boxes }), []);
    assert.deepEqual(faults(link(""), "Notetext.", { boxes }), ["not-visible"]);
    assert.deepEqual(faults(link(`data-test-after='"other"'`), "Notetext.", { boxes }), ["not-visible"]);
    assert.deepEqual(faults(link(`data-test-after='" (example.org)"'`).replace("56 312 40", "56 312 600"), "Notetext.", { boxes }), ["clipped"]);
  });
});

describe("what is recorded before the layout", () => {
  const find = (node: FakeNode): FakeNode | undefined => matches(node, "p") ? node : node.childNodes.map(find).find(Boolean);
  /** Runs the members of the handler over the two trees, then renders `placed` as Paged.js does: every note still in its place in the text. */
  const record = (before: string, after: string, placed?: string, source?: FakeNode): { notes: FootnoteRecord[]; order: string[] } => {
    let recorded: FootnoteRecord[] = [];
    const order: string[] = [];
    const primitives = { ...fakePrimitives(fakeDocument("")), recordFootnotes: (capability: string, notes: FootnoteRecord[]) => { assert.equal(capability, "cap"); recorded = notes; } };
    const chunker = { hooks: { renderNode: { hooks: [() => order.push(`moved, ${recorded.filter((item) => item.visible !== undefined).length} seen`)] } } };
    class Handler { constructor(_chunker: unknown) {} }
    const handler = new Function("P", "Handler", "chunker", `return new (class extends Handler { ${footnoteRecorderSource("cap")} })(chunker);`)(primitives, Handler, chunker) as Record<"beforeParsed" | "afterParsed", (tree: unknown) => void>;
    handler.beforeParsed(fakeDocument(before));
    handler.afterParsed(fakeDocument(after));
    if (placed) for (const hook of chunker.hooks.renderNode.hooks as ((node: unknown, source: unknown) => void)[]) hook(find(fakeDocument(placed)), source);
    return { notes: recorded, order };
  };

  it("names every note with its own text, and says which references Paged.js drew", () => {
    const parsed = (first: string, second: string) => `<p data-ref="p1">Text <i data-note="footnote" data-ref="${first}">One <b data-ref="b1">note</b><i data-note="footnote" data-ref="${second}">in\u00ad ner</i>.</i></p>`;
    assert.deepEqual(record("<p>Text</p>", parsed("r1", "r2")).notes, [
      { ref: "r1", text: "Onenote.", unique: true, drawn: true, id: null }, { ref: "r2", text: "inner", unique: true, drawn: true, id: null },
    ]);
    assert.deepEqual(record('<p>Text <i data-ref="r1">One</i></p>', parsed("r1", "p1")).notes, [
      { ref: "r1", text: "Onenote.", unique: true, drawn: false, id: null }, { ref: "p1", text: "inner", unique: false, drawn: false, id: null },
    ]);
    assert.equal(record("<p>Text</p>", '<p data-ref="p1">Text <i data-note="footnote" data-ref="r1" id="mine">One</i></p>').notes[0]!.id, "mine", "Paged.js replaces it");
    assert.deepEqual(record("<p>Text</p>", '<p data-ref="p1">Text</p>').notes, []);
  });

  it("says what of a note shows in its place in the text, before Paged.js moves it", () => {
    const inner = 'One<b style="display:none">two</b><s style="overflow-x:hidden;overflow-y:hidden" data-test-box="56 56 1 1"><u data-test-box="56 56 40 12">six</u></s>'
      + '<img data-ref="im" data-test-box="400 56 900 12"><img data-ref="no" style="visibility:hidden" data-test-box="56 56 9 12"><a data-ref="g1" data-test-box="56 56 9 9" data-test-after=\'"x"\'></a><a data-ref="g2" data-test-after=\'""\'></a>';
    const tree = `<p data-ref="p1">Text <i data-note="footnote" data-ref="r1" data-test-box="56 56 900 12">${inner}</i></p>`;
    const { notes, order } = record("<p>Text</p>", tree, tree);
    assert.deepEqual(notes, [{ ref: "r1", text: "Onetwosix", unique: true, drawn: true, id: null, visible: "111000000", boxes: 'im IMG\u0000g1 ::after "x"' }]);
    assert.deepEqual(order, ["moved, 1 seen"], "the hook of Paged.js that moves the note runs after this one");
  });

  it("takes text for screen readers only as hidden in the text, however it is hidden", () => {
    const box = 'data-test-box="56 56 1 1"', cut = "overflow-x:hidden;overflow-y:hidden";
    const seen = (style: string) => {
      const tree = `<p data-ref="p1">Text <i data-note="footnote" data-ref="r1" data-test-box="56 56 90 12">One<b style="${style}" ${box}><u data-test-box="56 56 40 12">two</u></b></i></p>`;
      return record("<p>Text</p>", tree, tree).notes[0]!.visible;
    };
    for (const style of [`position:absolute;clip:rect(0px, 0px, 0px, 0px);${cut}`, "position:absolute;clip:rect(1px, 1px, 1px, 1px)", `clip-path:inset(50%);${cut}`, "clip-path:inset(50%)", "clip-path:inset(100%)"]) assert.equal(seen(style), "111000", style);
    // Far outside the page, where many style sheets put such a text.
    const page = (left: number) => { const tree = `<div class="pagedjs_page" data-test-box="0 0 560 400"><p data-ref="p1">Text <i data-note="footnote" data-ref="r1" data-test-box="56 56 90 12">One<b style="position:absolute" data-test-box="${left} 56 40 12">two</b></i></p></div>`; return record("<p>Text</p>", tree, tree).notes[0]!.visible; };
    assert.deepEqual([page(-9999), page(60), page(9999)], ["111000", "111111", "111111"], "beyond the right edge it damages the page");
    for (const style of ["", "clip-path:inset(10%)", "position:absolute;clip:rect(0px, 90px, 90px, 0px)"]) assert.equal(seen(style), "111111", `${style}: what is left of it is not known, so it counts`);
  });

  it("looks at a whole copy of a note that Paged.js places empty, and asks for no file again", () => {
    // Paged.js fills a block in the footnote area only, so in its place there is nothing to see.
    const block = (inner: string) => `<p data-note="footnote" data-ref="r1" data-test-box="56 56 900 12">${inner}</p>`, inner = 'One<b style="display:none">two</b><img data-ref="im" src="a.png" data-test-box="56 56 9 12">';
    const copies: FakeNode[] = [];
    const source = { cloneNode: () => {
      const copy = find(fakeDocument(block(inner)))!, image = copy.childNodes.at(-1)!;
      copies.push(copy);
      Object.assign(image, { removeAttribute: (name: string) => image.attributes.delete(name) });
      return Object.assign(copy, { parentNode: null });
    }, childNodes: [{}] } as unknown as FakeNode;
    const { notes } = record("<p>Text</p>", block(inner), `<div>${block("")}</div>`, source);
    assert.deepEqual([notes[0]!.visible, notes[0]!.boxes], ["111000", "im IMG"]);
    assert.deepEqual(copies.map((copy) => [copy.parentNode, copy.childNodes.at(-1)!.attributes.has("src")]), [[null, false]], "the copy is gone again");
  });
});

const corpus = (name: string): Snapshot => listingItsLines(structuredClone(loadCorpus().find((item) => item.name === name)!.snapshot));
const judge = (snapshot: Snapshot, ruleId: string) => runDocument({ path: "note.html", snapshot, infrastructure: [] },
  { failOn: "never", activeRules: [RULES_BY_ID.get(ruleId)!], optionsByRule: {}, coverageFloors: {} }).report;
const asNote = (block: BlockRecord): BlockRecord => ({ ...block, footnote: true });

describe("the rules and the footnotes of a page", () => {
  it("say nothing about a page break inside a note, and name why", () => {
    for (const [name, ruleId] of [["widow-trigger", "layout/widow"], ["orphan-trigger", "layout/orphan"], ["heading-bottom-trigger", "layout/heading-at-page-bottom"], ["empty-box-fragment-trigger", "layout/empty-box-fragment"], ["hyphen-trigger", "layout/hyphen-across-page"]] as const) {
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

  it("name every inline note whose lines they do not see", () => {
    const base = corpus("widow-trigger"), box = { x: 1, y: 2, width: 3, height: 4 };
    const part = (note: number, page: number) => ({ note, blockKey: base.blocks[0]!.nodeKey, page, box });
    const snapshot: Snapshot = { ...base, footnotes: [part(0, 1), part(1, 1), part(1, 2)] };
    const named = (ruleId: string) => judge(snapshot, ruleId).evaluations.filter((row) => row.reason === "rule/target-in-footnote")
      .map((row) => { assert.deepEqual([row.status, row.countsTowardCoverage, row.targetRef.sid, row.targetRef.boxScreen], ["excluded", false, null, box]); return row.targetRef.nodeKey; });
    for (const ruleId of ["type/short-last-line", "type/excessive-word-spacing"]) assert.deepEqual(named(ruleId), ["footnote:0", "footnote:1"], ruleId);
    // Only the second one runs over a page.
    for (const ruleId of ["layout/widow", "layout/orphan", "layout/hyphen-across-page"]) assert.deepEqual(named(ruleId), ["footnote:1"], ruleId);
  });

  it("do not take the small lines of a footnote for lines of the page", () => {
    const ruleId = "layout/half-empty-page", snapshot = corpus("half-empty-trigger");
    const [finding] = judge(snapshot, ruleId).findings;
    const on = snapshot.blocks.find((block) => block.page === finding!.page)!;
    const page = snapshot.pages.find((item) => item.pageNumber === finding!.page)!;
    const small: BlockRecord = { ...structuredClone(on), nodeKey: "bl:note", sid: "s-note", lines: [], lineHeight: 1 };
    // The room left is less than a line of the text and more than one of the note.
    const pages = snapshot.pages.map((item) => item !== page ? item : { ...page, fill: { ...page.fill, vertical: 1 - (on.lineHeight - 1) / page.contentBox.height } });
    const count = (extra: BlockRecord[]) => judge({ ...snapshot, pages, blocks: [...snapshot.blocks, ...extra] }, ruleId).findings.length;
    assert.notEqual(count([small]), count([]), "premise: the line height of a block of the text decides");
    assert.equal(count([asNote(small)]), count([]));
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
    // In a footnote it is no question at all: Paged.js cuts a note where the room for notes ends.
    const noted = judge({ ...snapshot, pages: snapshot.pages.map((item) => item !== page ? item
      : { ...page, contentBox: { ...page.contentBox, height: height - 50 }, footnoteArea: { ...page.contentBox, y: page.contentBox.y + height - 50, height: 100 } }),
      blocks: snapshot.blocks.map((block) => block.sid === finding!.target.sid ? asNote(block) : block) }, ruleId);
    assert.deepEqual([noted.findings, noted.coverage[ruleId]!.notMeasured], [[], []]);
    assert.ok(noted.evaluations!.some((row) => row.ruleId === ruleId && row.reason === "rule/target-in-footnote"));
    // A hundredth of a pixel is rounding, beside the footnotes as well as with their room.
    const level = (content: number) => Number((height - content).toFixed(2));
    assert.equal(beside(level(0.01), 100).verdict, "clean");
    assert.equal(beside(level(100.01), 100).findings.length, 0, "the page with the room of its notes is as tall as the block");
    assert.equal(beside(level(101), 100).findings.length, 1);
  });

  it("refuse a snapshot whose footnote facts have the wrong type", () => {
    const snapshot = corpus("straight-quotes-trigger");
    assert.ok(snapshot.textRuns.length > 0 && judge(snapshot, "layout/widow").verdict !== "infrastructure", "premise");
    for (const broken of [
      { ...snapshot, blocks: [{ ...snapshot.blocks[0]!, footnote: "yes" }, ...snapshot.blocks.slice(1)] },
      { ...snapshot, footnotes: [{ note: 0, blockKey: "none", page: 1, box: { x: 0, y: 0, width: 1, height: 1 } }] },
      { ...snapshot, footnotes: [{ note: 0, blockKey: snapshot.blocks[0]!.nodeKey, page: 99, box: { x: 0, y: 0, width: 1, height: 1 } }] },
      { ...snapshot, textRuns: [{ ...snapshot.textRuns[0]!, footnote: [{ part: 0, from: 0 }] }, ...snapshot.textRuns.slice(1)] },
      { ...snapshot, pages: [{ ...snapshot.pages[0]!, footnoteArea: { x: 0, y: 0, width: 1 } }, ...snapshot.pages.slice(1)] },
    ]) assert.equal(judge(broken as unknown as Snapshot, "layout/widow").verdict, "infrastructure");
  });
});

describe("an inline note on the pages", () => {
  const runsOn = () => pagedDocument([
    pagedPage({ pageBox: [0, 0, 560, 400], contentBox: [56, 56, 450, 240], footnoteBox: [56, 330, 450, 24], content: `<p data-bl-sid="s1" data-ref="p1" data-test-box="${BOX}">Text${call("r1")} goes on.</p>`, footnotes: note("r1", "Note ", { box: "56 330 450 12" }) }),
    pagedPage({ pageBox: [0, 700, 560, 400], contentBox: [56, 756, 450, 240], footnoteBox: [56, 1030, 450, 24], content: "", footnotes: note("r1", "text.", { split: true, box: "56 1030 450 12" }) }),
  ]);

  it("fills its page for the collector as it does for the snapshot", () => {
    const collected = runCollector<CollectorResult>(COLLECTOR_SOURCE, runsOn());
    const raw = evaluatePayload<RawSnapshot>(SNAPSHOT_SOURCE, runsOn());
    assert.deepEqual(collected.pages.map((page) => page.blank), [false, false]);
    assert.deepEqual(raw.pages.map((page) => page.blank), [false, false]);
  });

  it("is recorded by part, and its text stands where its call is", () => {
    const raw = evaluatePayload<RawSnapshot>(SNAPSHOT_SOURCE, runsOn());
    assert.deepEqual(raw.footnotes, [
      { note: 0, blockKey: "bl:s1:0", page: 1, box: { x: 56, y: 330, width: 450, height: 12 } },
      { note: 0, blockKey: "bl:s1:0", page: 2, box: { x: 56, y: 1030, width: 450, height: 12 } },
    ]);
    assert.deepEqual(raw.blocks[0]!.printSegments, [
      { text: "Text", printed: true }, { text: "Note ", printed: true, footnote: 0 }, { text: "text.", printed: true, footnote: 1 }, { text: " goes on.", printed: true },
    ]);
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

  it("stand on the area itself for an inline note, which has no source id of its own", () => {
    const placed = install(note("r1", "Note", { box: "56 330 450 24" }));
    assert.deepEqual(placed.unplacedMarks, []);
    assert.deepEqual(placed.marks.filter((mark) => mark.sid === "footnote-area:1").map(({ side, xPx, yPx }) => [side, xPx, yPx]), [["start", 56, 330], ["end", 56, 353]]);
    assert.ok(!install(block("56 330 450 24", NOTE)).marks.some((mark) => mark.sid.includes("area")), "a block note has marks of its own");
  });

  it("are refused outside it, and in a footnote area that Paged.js did not fill", () => {
    assert.equal(install(block("56 330 450 60", NOTE)).unplacedMarks.length, 1, "the end is cut off");
    assert.equal(install(block("40 330 450 24", NOTE)).unplacedMarks.length, 2, "beside the area");
    assert.equal(install(block("56 330 450 24")).unplacedMarks.length, 2, "no note of Paged.js");
  });
});
