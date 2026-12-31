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

  it("refuses a note whose text is not on the page", (t) => {
    if (skip(t)) return;
    // Emptied by a script, and left out by Paged.js itself: the text of a note inside a note.
    for (const name of ["lost-text", "nested"]) {
      assert.equal(reports.get(name)!.verdict, "infrastructure", name);
      assert.ok(events(name).some((event) => event.kind === "source-layout-unsupported" && /1 time Paged\.js left out its text/u.test(event.detail)), name);
    }
  });
});
