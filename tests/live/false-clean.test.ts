/**
 * Documents that ended with exit 0 although a file they name is not in the PDF, each run with the
 * built CLI beside the same document in order. The false-clean table is in four files, so that each
 * ends well within the limit of one live file; they share tests/fixtures/false-clean.ts:
 * false-clean.test.ts (rows 1 to 8, stylesheets and scripts), false-clean-images.test.ts (rows 9 to 14),
 * false-clean-data.test.ts (rows 15 and 16) and false-clean-print.test.ts (rows 17 to 28).
 *
 * Every row states its exit code, the first entry of `summary.exitReasons` and what must be named.
 *
 * Row 7 (an input outside `--root`) needs no browser: tests/unit/cli-root-option.test.ts. Rows 29 to
 * 31 are about comparing two reports: tests/unit/revision-comparison.test.ts,
 * tests/unit/cli-subcommand-contract.test.ts and tests/live/cli-compare-repository.test.ts.
 */

import { strict as assert } from "node:assert";
import { it } from "node:test";

import { MARK_FONT_BASE64, MARK_FONT_CHARS } from "../../src/render/mark-font.ts";
import { falseCleanSuite, paperOf, script, type Case } from "../fixtures/false-clean.ts";

const REFUSED = "infrastructure/source-acquisition-failed";
const OWN_FOLDER = /The document's own folder is the server root; .* pass --root <folder of the website>/u;
const CSS = "p { color: #123 }";
const fontFace = (url: string): string => `<style>@font-face { font-family: Eigen; src: url("${url}") } .e { font-family: Eigen }</style>`;

const CASES: Case[] = [
  { row: "1: a stylesheet with an absolute path", head: '<link rel="stylesheet" href="/assets/app.css">',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.css \(403\)/u, OWN_FOLDER], repair: { files: { "assets/app.css": CSS } } },
  { row: "1b: a stylesheet and a script whose names hold a space and an umlaut", head: '<link rel="stylesheet" href="/mein stil.css">', body: '<script src="/übersicht.js"></script>',
    exit: 3, code: REFUSED, names: [/\/mein stil\.css \(403\)/u, /\/übersicht\.js \(403\)/u], repair: { files: { "mein stil.css": CSS, "übersicht.js": "" } } },
  { row: "2: a script with an absolute path", body: '<script src="/assets/app.js"></script>',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.js \(403\)/u, OWN_FOLDER], repair: { files: { "assets/app.js": "" } } },
  { row: "2b: a missing script whose file an <img> of a fixed size names in another spelling", body: `<script src="/assets/app.js"></script>${script('addEventListener("load", () => { for (const name of ["/assets//app.js", "/x/..%2fassets/app.js"]) { const i = new Image(80, 40); i.width = 80; i.height = 40; i.src = location.origin + name; document.body.append(i); } });')}`,
    exit: 3, code: REFUSED, names: [/\/assets\/app\.js \(403\)/u], repair: { doc: { body: script("1;") } } },
  { row: "3: a module script with an absolute path", body: '<script type="module" src="/assets/app.js"></script>',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.js \(403\)/u, OWN_FOLDER], repair: { files: { "assets/app.js": "export {};" } } },
  { row: "4: a relative stylesheet", head: '<link rel="stylesheet" href="app.css">',
    exit: 3, code: REFUSED, names: [/: required document resource is missing: app\.css$/u], repair: { files: { "app.css": CSS } } },
  { row: "4b: a relative stylesheet whose folder is missing too", head: '<link rel="stylesheet" href="css/site.css">',
    exit: 3, code: REFUSED, names: [/: required document resource is missing: css\/site\.css$/u], repair: { files: { "css/site.css": CSS } } },
  { row: "6: a stylesheet that --root does not hold either", root: true, head: '<link rel="stylesheet" href="/assets/app.css">',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.css \(403\)\. Not found below the --root folder$/u], repair: { files: { "../assets/app.css": CSS } } },
  { row: "6b: names that start from <base href>", root: true, head: '<base href="/"><link rel="stylesheet" href="css/site.css">', body: '<script src="js/app.js"></script>', always: { "../js/app.js": "" },
    exit: 3, code: REFUSED, names: [/: required document resource is missing: \/css\/site\.css\. Not found below the --root folder$/u], repair: { files: { "../css/site.css": CSS } } },
  // Loaded before the pages are made, and gone from the stylesheet that Paged.js writes; images with such names are row 10e.
  { row: "6c: a font whose name holds brackets", head: fontFace("Eigen (1).ttf"), body: `<p class="e">${MARK_FONT_CHARS}</p>`, always: { "Eigen (1).ttf": Buffer.from(MARK_FONT_BASE64, "base64") },
    exit: 3, code: "infrastructure/font-load-failed", names: [/^Paged\.js drops a url\(\) with brackets in the name, so the pages are set in another font: \/Eigen \(1\)\.ttf; write %28 and %29$/u],
    repair: { doc: { head: fontFace("Eigen%20%281%29.ttf"), body: `<p class="e">${MARK_FONT_CHARS}</p>` } } },
  { row: "8: a stylesheet above the document's folder", head: '<link rel="stylesheet" href="../app.css">', always: { "../app.css": CSS },
    exit: 3, code: REFUSED, names: [/\.\.\/app\.css\. The document/u, OWN_FOLDER], repair: { root: true } },
  { row: "8b: a script above the document's folder", body: '<script src="../app.js"></script>', always: { "../app.js": "" },
    exit: 3, code: REFUSED, names: [/\/app\.js \(403\)/u, OWN_FOLDER], repair: { root: true } },
];

falseCleanSuite("what a document names and does not get is no clean run, live", CASES, ({ run, root }) => {
  it("row 5: rows 1 to 3 with --root and the files there, also named .mjs and .htm", async () => {
    const { status, shown, report } = run({ head: '<link rel="stylesheet" href="/assets/app.css">',
      body: '<p id="summe">Die Summe folgt.</p><script src="/assets/app.js"></script><script type="module" src="/assets/modul.js"></script><script type="module" src="/assets/summe.mjs"></script><iframe src="teil.htm" width="200" height="60"></iframe>' },
      { "../assets/app.css": CSS, "../assets/app.js": "", "../assets/modul.js": "export {};", "../assets/summe.mjs": 'document.getElementById("summe").textContent = "Summe1200";', "teil.htm": "<!doctype html><p>Teil</p>" }, true);
    assert.equal(status, 0, shown);
    assert.match((await paperOf(report, root())).text, /Summe1200/u);
    assert.equal(report.config.documentRoot, "site-root");
  });
});
