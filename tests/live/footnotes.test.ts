/**
 * Paged.js footnotes through the production chain: source injector, paired control run, Paged.js,
 * collector, evidence marks in a real PDF, rules.
 *
 * Every document with a footnote used to end with exit 3, because Paged.js names each note anew in
 * every run and the paired control read that as a changed resource. The first half shows that notes
 * are now judged and bound to evidence like the text around them; the second that the comparison has
 * lost nothing: a script that changes an address from run to run is refused as before, also when the
 * address looks like one of Paged.js. Addresses and ids are compared in documents without a footnote as
 * well. The oracle is each document's own source, never the output tested.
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

/** What chart scripts do: a clip path with a new random id in every load, used by the chart alone. */
const chart = '<div class="chart"></div>' + script('ready(() => { const name = "clip-" + id(); document.querySelector(".chart").innerHTML = `<svg width="200" height="60"><defs><clipPath id="${name}"><rect width="150" height="60"/></clipPath></defs><rect width="200" height="60" fill="teal" clip-path="url(#${name})"/></svg>`; });');
const SWAP_LINKS = '<p><a href="#aa">Alpha</a> and <a href="#bb">Bravo</a></p><h2 id="aa">Alpha</h2><h2 id="bb">Bravo</h2>' +
  measuredRun('const [a, b] = document.querySelectorAll(\'a[href^="#"]\'); a.href = "#bb"; b.href = "#aa";');
const RANDOM_ID = '<p><a href="#goal">Goal</a></p><h2 id="goal">Goal</h2>' + script('ready(() => { document.getElementById("goal").id = "note-" + id(); });');
const picture = (shape: string) => `<img alt="" width="20" height="20" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'%3E${shape}%3C/svg%3E">`;
const outside = (rules: string) => css(`.fn { list-style-position: outside; ${rules} }`) + text(2, inline(`<em>Meier</em>, ${SENTENCE}`)) + text(2, inline("Ibid."));

const TOP = '<a href="#top">Back to top</a>';
const bullet = (room: string) => css(`.fn ul { margin: 0; padding-left: ${room}; }`) + text(2) + '<aside class="fn"><p>Sources:</p><ul><li>The harbour ledger</li></ul></aside>' + text(2);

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
  "swapped-note-links": text(2, '<a class="fn" href="https://example.org/a">The source.</a>') + text(2, '<a class="fn" href="https://example.org/b">The source.</a>') +
    measuredRun('const [a, b] = document.querySelectorAll(".fn"), kept = a.href; a.href = b.href; b.href = kept;'),
  "note-links": text(2, '<a class="fn" href="https://example.org/a">The source.</a>') + text(2, '<a class="fn" href="#top">The source.</a>'),
  "swapped-links": text(2, inline("A note.")) + SWAP_LINKS,
  "random-id": text(2, inline("A note.")) + RANDOM_ID,
  "chart": text(2, inline("See the chart.")) + chart + text(2),
  // The same without a footnote.
  "swapped-links-alone": text(2) + SWAP_LINKS,
  "swapped-images-alone": text(2) + `<p>${picture("%3Crect width='20' height='20'/%3E")} ${picture("%3Ccircle r='20'/%3E")}</p>` +
    measuredRun('const [a, b] = document.querySelectorAll("img"), kept = a.src; a.src = b.src; b.src = kept;'),
  "random-id-alone": text(2) + RANDOM_ID,
  "chart-alone": text(2) + chart + text(2),
  "chart-and-top": text(2, inline("See the chart.")) + chart + text(2, TOP),
  "chart-and-top-alone": text(2) + chart + text(2, TOP),
  "sections-alone": text(2) + "<section><h2>Goal</h2><p>Text.</p></section>" + script('ready(() => { const name = id(); document.querySelector("section").setAttribute("aria-labelledby", name); document.querySelector("h2").id = name; });'),
  "number-outside": outside("padding-left: 1.5em;"),
  "number-with-room": outside("margin-left: 2.5em;"),
  "number-with-half-room": outside("margin-left: .6em;"),
  // At 8pt the box of a bullet is 1.31em left of its text, what Chrome draws in it 1.22em.
  "bullet-with-room": bullet("1.2em"),
  "bullet-cut": bullet("1em"),
  // Chrome shrinks and shifts a page with content beyond its right edge: the words of the text leave the paper.
  "beyond-right-edge": css("html { direction: rtl; } .sr { position: absolute; right: -9999px; }") + text(2, inline('<span class="sr">Note: </span>Short.')) + text(2),
  "turned": text(2, inline('Short. <b style="display: inline-block; transform: rotate(-90deg)">A qualification of the rule</b> End.')) + text(2),
  "scaled": text(2, inline('<b style="display: inline-block; transform: scale(2.4); transform-origin: left center">A qualification</b> End.')) + text(2),
  "area-beyond-page": css(".pagedjs_footnote_area { width: 160%; }") + text(2, inline(SENTENCE.repeat(3))) + text(2),
  "area-clipped": css(".pagedjs_footnote_area { clip-path: inset(0 50% 0 0); }") + text(2, inline(SENTENCE)) + text(2),
  "area-transparent": css(".pagedjs_footnote_content { opacity: 0; }") + text(2, inline(SENTENCE)) + text(2),
  "hidden-in-text": css("p .fn { display: none; } .pagedjs_footnote_area .fn { display: list-item; }") + text(2, inline(`See ${ADDRESS}`)) + text(2),
  "white-in-area": css("a { color: #fff; } p a { color: #00f; }") + text(2, inline('Short. <a href="https://example.org/">Source</a>.')) + text(2),
  "broken-in-control": text(2, inline("First note.", ' data-ref="fixed"')) + text(2, inline("Second note.")) +
    script('ready(() => { if ([...document.querySelectorAll("p")].every((el) => el.attributes.length === 0)) once(\'[data-footnote-marker="fixed"]\', (el) => el.removeAttribute("data-note")); });'),
  "runs-on": text(8) + text(1, inline(`${SENTENCE.repeat(60)}He said "so" there.`)) + text(5) + text(4),
  // The number of a call is that of its note; counter(footnote) has run on to the last call of the page.
  // The selector is what Paged.js makes of .fn::footnote-marker in the head; it does not read a <style> in the body.
  "number-of-call": css('.fn[data-footnote-marker]::marker { content: counter(footnote) ". "; }') + text(2, inline("First note.")) + text(2, inline("Second note.")),
  "number-of-call-alone": css('.fn[data-footnote-marker]::marker { content: counter(footnote) ". "; }') + text(2, inline("First note.")) + text(2),
  "number-of-note": css('.fn[data-footnote-marker]::marker { content: counter(footnote-marker) ". "; }') + text(2, inline("First note.")) + text(2, inline("Second note.")),
  // One line each, so that no font moves a piece to the edge of its line.
  justified: css("p { text-align: justify; } a[href^=http]::after { content: \" (\" attr(href) \")\"; }") + [
    `The yard${inline("A note.")} lay quiet.`, `See ${picture("%3Crect width='20' height='20'/%3E")} the yard.`,
    'See <svg width="30" height="10"><rect width="30" height="10"/></svg> the yard.', 'See <a href="https://example.org/yard">it</a> again.'].map((line) => `<p>${line}</p>`).join(""),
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
    for (const name of names) writeFileSync(join(root, `${name}.html`), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title><style>@page { size: A5; margin: 18mm; @footnote { border-top: .5pt solid #333; padding-top: 2mm; margin-top: 2mm; } } body { margin: 0; font: 10pt/1.4 Georgia, serif; } p { margin: 0 0 6px; } h2 { margin: 6px 0; font-size: 14pt; } .fn { float: footnote; font-size: 8pt; line-height: 1.3; }</style></head><body id="top">${DOCUMENTS[name]}</body></html>`);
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

  it("accepts a script that writes the same address in every run, and a note that is a link", (t) => { if (!skip(t)) for (const name of ["fixed-link", "note-links"]) bound(name); });

  it("refuses an address that a script changes from run to run, whatever it looks like", (t) => {
    if (skip(t)) return;
    for (const name of ["random-link", "random-reference", "forged-pair", "changed-call", "changed-pair"]) {
      assert.equal(reports.get(name)!.verdict, "infrastructure", name);
      assert.ok(events(name).some((event) => event.kind === "injection-interference" && /resources/u.test(event.detail)), name);
    }
  });

  it("refuses a script that exchanges addresses between the runs, or changes an id", (t) => {
    if (skip(t)) return;
    for (const name of ["swapped-in-notes", "swapped-note-links", "swapped-links", "random-id", "swapped-links-alone", "swapped-images-alone", "random-id-alone"]) {
      assert.equal(reports.get(name)!.verdict, "infrastructure", name);
      const cause = name.startsWith("random-id") ? /: ids; the id of an element is "note-[^"]+" in one run and "note-[^"]+" in the other$/u : /: resources$/u;
      assert.ok(events(name).some((event) => event.kind === "injection-interference" && cause.test(event.detail)), name);
    }
  });

  it("accepts the random ids that charts and accessibility scripts give their own parts", (t) => {
    if (skip(t)) return;
    // Also where a link leads to <body>, which lies outside the pages.
    for (const name of ["chart", "chart-alone", "chart-and-top", "chart-and-top-alone", "sections-alone"]) bound(name);
  });

  it("refuses a note whose number the area cuts off, and accepts one that has room", (t) => {
    if (skip(t)) return;
    bound("number-with-room");
    for (const name of ["number-outside", "number-with-half-room"]) {
      assert.ok(events(name).some((event) => event.kind === "source-layout-unsupported" && /whole: 2 times its number, .+ is cut off$/u.test(event.detail)), name);
    }
  });

  it("refuses notes that carry the number of the last one on the page, and accepts the right counter", (t) => {
    if (skip(t)) return;
    for (const name of ["number-of-call-alone", "number-of-note"]) bound(name);
    assert.deepEqual(events("number-of-call").map((event) => event.detail), ["the PDF does not carry every footnote whole: 1 time its number is that of the last footnote called on the page"]);
  });

  it("takes the number of a note, a picture and generated text between two words for no gap", (t) => {
    if (skip(t)) return;
    bound("justified");
    const { snapshot } = inputs.get("justified")!, report = reports.get("justified")!;
    const between = snapshot!.blocks.filter((item) => item.tag === "p").map((block) =>
      snapshot!.textLines.filter((line) => line.blockKey === block.nodeKey).flatMap((line) => line.wordBoxes ?? []).filter((word) => word.text === "").length);
    assert.deepEqual(between, [1, 1, 1, 1], "premise: in each paragraph something that is no text stands between two words");
    assert.deepEqual(report.findings.filter((finding) => finding.ruleId === "type/excessive-word-spacing").map((finding) => finding.message), []);
  });

  it("accepts a bullet that just has room, and refuses one that is cut off", (t) => {
    if (skip(t)) return;
    bound("bullet-with-room");
    assert.ok(events("bullet-cut").some((event) => event.kind === "source-layout-unsupported" && /its number, .+ is cut off$/u.test(event.detail)));
  });

  it("refuses a footnote that is whole in the measured run only", (t) => {
    if (skip(t)) return;
    assert.ok(events("broken-in-control").some((event) => event.kind === "injection-interference" && /footnotes/u.test(event.detail)));
  });

  it("refuses a note that shows less than it did in the text", (t) => {
    if (skip(t)) return;
    for (const [name, fault] of [["long-address", "cut off"], ["wide-image", "cut off"], ["cut-inside", "cut off"], ["hidden-inside", "shows in the text"],
      ["turned", "cut off"], ["scaled", "cut off"], ["area-beyond-page", "cut off"], ["area-clipped", "cut off"], ["hidden-in-text", "cut off"], ["beyond-right-edge", "cut off"],
      ["area-transparent", "shows in the text"], ["white-in-area", "shows in the text"], ["hidden-area", "shows in the text"], ["lost-generated", "shows in the text"], ["same-reference", "do not belong together"]] as const) {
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
