/**
 * Paged.js footnotes through the production chain: source injector, paired control run, Paged.js,
 * collector, evidence marks in a real PDF, rules.
 *
 * Every document with a footnote used to end with exit 3, because Paged.js names each note anew in
 * every run and the paired control read that as a changed resource. The first half shows that notes
 * are now judged and bound to evidence like the text around them; the second that the comparison has
 * lost nothing: a script that changes an address from run to run is refused as before, also when the
 * address looks like one of Paged.js. The oracle is each document's own source, never the output tested.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { renderDocuments } from "../../src/acquire/render-run.ts";
import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";
import { runDocument, type DocumentInput } from "../../src/core/engine.ts";
import type { DocumentReport } from "../../src/core/types.ts";
import { ALL_RULES } from "../../src/rules/index.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  resolvePackageRoot("pagedjs", REPO) ? null : "pagedjs",
  resolvePackageRoot("pdfjs-dist", REPO) ? null : "pdfjs-dist",
].filter((value): value is string => value !== null);

const SENTENCE = "The yard lay quiet under the rain and nobody came up the long road until the wind had gone. ";
const text = (times: number, end = "") => `<p>${SENTENCE.repeat(times)}${end}</p>`;
const inline = (words: string, attributes = "") => `<span class="fn"${attributes}>${words}</span>`;
const linked = text(2, inline("First note.")) + text(1, '<a id="mine" href="https://example.org/a">link</a>') + text(1, inline("Second note."));
const script = (code: string) => `<script>const id = () => crypto.randomUUID(); const ready = (run) => addEventListener("DOMContentLoaded", run); const once = (selector, run) => { const seen = new WeakSet(); new MutationObserver(() => { for (const el of document.querySelectorAll(selector)) if (!seen.has(el)) { seen.add(el); run(el); } }).observe(document, { childList: true, subtree: true }); }; ${code}</script>`;
/** Runs in the measured run only: just that one has the source ids of breaklint. */
const measuredRun = (code: string) => script(`ready(() => { if ([...document.querySelectorAll("p")].some((el) => el.attributes.length > 0)) { ${code} } });`);
const css = (rules: string) => `<style>${rules}</style>`;
const ADDRESS = "https://www.bundesgerichtshof.de/SharedDocs/Downloads/DE/Publikationen/Geschaeftsverteilung/geschaeftsverteilungsplan2024.pdf?__blob=publicationFile";
const BACK = '<a class="back" href="#mine">back</a>';

const DOCUMENTS: Record<string, string> = {
  inline: text(1, inline("A note.")) + `<table><tr><th>Head${inline("In a head cell.")}</th></tr><tr><td>Cell${inline("In a cell.")}</td></tr></table>` +
    `<ul><li>Item${inline("In an item.")}</li><li><p>Item ${inline("In a paragraph.")} goes on ${inline("Two in one.")}</p></li></ul>` + text(3),
  block: text(1) + '<aside class="fn">A block note.</aside>' + text(2) + '<div class="fn"><p>First paragraph.</p><p>Second paragraph.</p></div>' + text(3),
  split: text(8) + `<aside class="fn" id="long">${SENTENCE.repeat(9)}</aside>` + text(6) + text(4) + text(3),
  // 658 px of page less 29 px for the note: below the heading is room for one line of text, and two must stay together.
  heading: '<div style="height:565px"></div><aside class="fn">A block note.</aside><h2 id="alone" style="break-after:auto">At the foot of the page</h2>' + text(8),
  "fixed-link": linked + script('ready(() => { mine.href = "https://example.org/b"; });'),
  "random-link": linked + script('ready(() => { mine.href = "#note-" + id(); });'),
  "random-reference": linked + script('ready(() => { for (const el of document.querySelectorAll(".fn")) el.dataset.ref = id(); });'),
  "forged-pair": linked + script('ready(() => { const ref = id(), note = document.createElement("p"); mine.dataset.footnoteCall = mine.dataset.ref = ref; mine.href = "#note-" + ref; note.id = "note-" + ref; note.dataset.note = "footnote"; note.dataset.footnoteMarker = note.dataset.ref = ref; note.textContent = "Forged."; document.body.append(note); });'),
  "changed-call": linked + script('once("a[data-footnote-call]", (el) => { el.href = "#note-" + id(); });'),
  "changed-pair": linked + script('once(".pagedjs_footnote_area [data-footnote-marker]", (el) => { const call = document.querySelector(\'a[data-footnote-call="\' + el.dataset.ref + \'"]\'); if (!call) return; const ref = id(); call.dataset.ref = call.dataset.footnoteCall = ref; call.href = "#note-" + ref; el.dataset.ref = el.dataset.footnoteMarker = ref; el.id = "note-" + ref; });'),
  nested: text(2, `<span class="fn">Outer ${inline("inner")} end.</span>`),
  "long-address": text(2, inline(`See ${ADDRESS}.`)) + text(2),
  "wide-image": text(2, inline('Plan <svg width="560" height="20"><rect width="560" height="20"/></svg>')) + text(2),
  "cut-inside": css(".pagedjs_footnote_area .part { display: inline-block; width: 1px; white-space: nowrap; overflow: hidden; }") + text(2, inline('Short. <b class="part">A qualification</b>')) + text(2),
  "hidden-inside": css(".pagedjs_footnote_area .part { display: none; }") + text(2, inline('Short. <b class="part">A qualification</b>')) + text(2),
  "hidden-area": css(".pagedjs_footnote_content { display: none !important; }") + text(2, inline("A note.")) + text(2),
  "lost-generated": css('p a[href^="https"]::after { content: " (" attr(href) ")"; }') + text(2, inline('See <a href="https://example.org/">source</a>.')) + text(2),
  "hidden-by-author": css(".back { display: none; } .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }") +
    text(2, inline(`<span class="sr">Note: </span>Short. ${BACK}`)) + `<aside class="fn"><p>A block note. ${BACK}</p></aside>` + text(2),
  "same-reference": text(1, inline("First note.", ' data-ref="x"') + " and " + inline("Second note.", ' data-ref="x"')) + text(1, inline("Third note.")),
  "swapped-in-notes": text(2, inline('See <a href="https://example.org/a">source</a>.')) + text(2, inline('See <a href="https://example.org/b">source</a>.')) +
    measuredRun('const [a, b] = document.querySelectorAll(".fn"), kept = a.innerHTML; a.innerHTML = b.innerHTML; b.innerHTML = kept;'),
  "swapped-links": text(2, inline("A note.")) + '<p><a href="#aa">Alpha</a> and <a href="#bb">Bravo</a></p><h2 id="aa">Alpha</h2><h2 id="bb">Bravo</h2>' +
    measuredRun('const [a, b] = document.querySelectorAll(\'a[href^="#"]\'); a.href = "#bb"; b.href = "#aa";'),
  "random-id": text(2, inline("A note.")) + '<p><a href="#goal">Goal</a></p><h2 id="goal">Goal</h2>' + script('ready(() => { document.getElementById("goal").id = "note-" + id(); });'),
  "broken-in-control": text(2, inline("First note.", ' data-ref="fixed"')) + text(2, inline("Second note.")) +
    script('ready(() => { if ([...document.querySelectorAll("p")].every((el) => el.attributes.length === 0)) once(\'[data-footnote-marker="fixed"]\', (el) => el.removeAttribute("data-note")); });'),
  "runs-on": text(8) + text(1, inline(`${SENTENCE.repeat(45)}He said "so" there.`)) + text(5) + text(4),
  "lost-text": linked + script('once(".pagedjs_footnote_area [data-footnote-marker]", (el) => { if (el.textContent.includes("Second")) el.textContent = ""; });'),
};

describe("footnotes of Paged.js, live", () => {
  let root = "";
  const inputs = new Map<string, DocumentInput>();
  const reports = new Map<string, DocumentReport>();

  before(async () => {
    if (missing.length > 0) {
      if (optional) return;
      assert.fail(`this suite cannot run without: ${missing.join(", ")}. Set BREAKLINT_LIVE_OPTIONAL=1 to skip.`);
    }
    root = mkdtempSync(join(tmpdir(), "breaklint-footnotes-"));
    const names = Object.keys(DOCUMENTS);
    for (const name of names) writeFileSync(join(root, `${name}.html`), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title><style>@page { size: A5; margin: 18mm; @footnote { border-top: .5pt solid #333; padding-top: 2mm; margin-top: 2mm; } } body { margin: 0; font: 10pt/1.4 Georgia, serif; } p { margin: 0 0 6px; } h2 { margin: 6px 0; font-size: 14pt; } .fn { float: footnote; font-size: 8pt; line-height: 1.3; }</style></head><body>${DOCUMENTS[name]}</body></html>`);
    const result = await renderDocuments(names.map((name) => join(root, `${name}.html`)), {
      outDir: join(root, "evidence"), evidenceBinding: true, sourceMapInjection: true, network: { mode: "offline", allowed: [] }, locale: "en-US",
    });
    assert.equal(result.fatal ?? null, null);
    names.forEach((name, index) => {
      const input = result.documents[index]!;
      inputs.set(name, input);
      reports.set(name, runDocument(input, { failOn: "never", activeRules: ALL_RULES.filter((rule) => !rule.experimental), optionsByRule: {}, coverageFloors: {} }).report);
    });
  }, { timeout: 420_000 });
  after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

  const events = (name: string) => reports.get(name)!.infrastructure.filter((event) => event.kind !== "geometry-cross-check-passed" && event.kind !== "break-cause-undetermined");
  const bound = (name: string) => {
    assert.deepEqual(events(name), [], name);
    const evidence = inputs.get(name)!.evidence!;
    assert.ok(evidence.length > 0 && evidence.every((page) => page.bindsFinding), `${name}: every page binds`);
  };
  const skip = (t: { skip(message: string): void }): boolean => { if (missing.length > 0 && optional) { t.skip(`missing: ${missing.join(", ")}`); return true; } return false; };

  it("judges notes in text, cells and lists, several on one page, and binds every page", (t) => {
    if (skip(t)) return;
    bound("inline");
    assert.ok(inputs.get("inline")!.snapshot!.pages[0]!.footnoteArea!.height > 0);
  });

  it("measures block notes and the blocks inside them, and binds them in the footnote area", (t) => {
    if (skip(t)) return;
    bound("block");
    const { snapshot, boundSids } = inputs.get("block")!;
    const notes = snapshot!.blocks.filter((block) => block.footnote);
    assert.deepEqual([...new Set(notes.map((block) => block.sid))].map((sid) => notes.find((block) => block.sid === sid)!.tag), ["aside", "div", "p", "p"]);
    assert.ok(notes.every((block) => boundSids!.includes(block.sid!)));
  });

  it("follows a note that runs on to the next page, and reports no page break inside it", (t) => {
    if (skip(t)) return;
    bound("split");
    const parts = inputs.get("split")!.snapshot!.blocks.filter((block) => block.authorId === "long");
    assert.deepEqual(parts.map((block) => [block.fragmentIndex, block.fragmentCount, block.footnote]), [[0, 2, true], [1, 2, true]]);
    const report = reports.get("split")!;
    assert.deepEqual(report.findings.filter((finding) => finding.target.sid === parts[0]!.sid), []);
    assert.ok(report.evaluations!.some((row) => row.ruleId === "layout/orphan" && row.reason === "rule/target-in-footnote"), "and says so");
  });

  it("reports a heading left alone above a footnote", (t) => {
    if (skip(t)) return;
    bound("heading");
    const { blocks } = inputs.get("heading")!.snapshot!;
    const heading = blocks.find((block) => block.authorId === "alone")!;
    assert.deepEqual([heading.page, blocks.find((block) => block.footnote)!.page, blocks.at(-1)!.page], [1, 1, 2], "premise: the note stands below the heading, the text on the next page");
    assert.deepEqual(reports.get("heading")!.findings.filter((finding) => finding.ruleId === "layout/heading-at-page-bottom").map((finding) => finding.target.sid), [heading.sid]);
  });

  it("accepts a script that writes the same address in every run", (t) => { if (!skip(t)) bound("fixed-link"); });

  it("refuses an address that a script changes from run to run, whatever it looks like", (t) => {
    if (skip(t)) return;
    for (const name of ["random-link", "random-reference", "forged-pair", "changed-call", "changed-pair"]) {
      assert.equal(reports.get(name)!.verdict, "infrastructure", name);
      assert.ok(events(name).some((event) => event.kind === "injection-interference" && /resources/u.test(event.detail)), name);
    }
  });

  it("refuses a script that exchanges addresses between the runs, or changes an id", (t) => {
    if (skip(t)) return;
    for (const name of ["swapped-in-notes", "swapped-links", "random-id"]) {
      assert.equal(reports.get(name)!.verdict, "infrastructure", name);
      assert.ok(events(name).some((event) => event.kind === "injection-interference" && /: resources$/u.test(event.detail)), name);
    }
  });

  it("refuses a footnote that is whole in the measured run only", (t) => {
    if (skip(t)) return;
    assert.ok(events("broken-in-control").some((event) => event.kind === "injection-interference" && /footnotes/u.test(event.detail)));
  });

  it("refuses a note that shows less than it did in the text", (t) => {
    if (skip(t)) return;
    for (const [name, fault] of [["long-address", "cut off"], ["wide-image", "cut off"], ["cut-inside", "cut off"], ["hidden-inside", "shows in the text"],
      ["hidden-area", "shows in the text"], ["lost-generated", "shows in the text"], ["same-reference", "do not belong together"]] as const) {
      assert.equal(reports.get(name)!.verdict, "infrastructure", name);
      assert.ok(events(name).some((event) => event.kind === "source-layout-unsupported" && event.detail.includes(fault)), name);
    }
  });

  it("accepts what the author hides in the text and in the note alike", (t) => { if (!skip(t)) bound("hidden-by-author"); });

  it("places a finding of an inline note on the page and the part of the note that holds it", (t) => {
    if (skip(t)) return;
    bound("runs-on");
    const { snapshot } = inputs.get("runs-on")!, report = reports.get("runs-on")!;
    const last = snapshot!.footnotes!.at(-1)!;
    assert.ok(last.page > snapshot!.footnotes![0]!.page, "premise: the note runs over a page");
    const quotes = report.findings.filter((finding) => finding.ruleId === "type/straight-quotes");
    assert.deepEqual(quotes.map((finding) => [finding.page, finding.target.boxScreen, finding.evidence.bindsFinding]), [[last.page, last.box, true]]);
    const area = snapshot!.pages[last.page - 1]!.footnoteArea!;
    assert.ok(last.box.y >= area.y - 1 && last.box.y + last.box.height <= area.y + area.height + 2, "in the footnote area");
    for (const ruleId of ["layout/widow", "layout/orphan", "type/short-last-line", "type/excessive-word-spacing"]) {
      assert.ok(report.evaluations!.some((row) => row.ruleId === ruleId && row.reason === "rule/target-in-footnote"), ruleId);
    }
  });

  it("refuses a note whose text is not on the page", (t) => {
    if (skip(t)) return;
    // Emptied by a script, and left out by Paged.js itself: the text of a note inside a note.
    for (const name of ["lost-text", "nested"]) {
      assert.equal(reports.get(name)!.verdict, "infrastructure", name);
      assert.ok(events(name).some((event) => event.kind === "source-layout-unsupported" && /1 time Paged\.js left out its text/u.test(event.detail)), name);
    }
  });
});
