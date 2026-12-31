/**
 * Documents that ended with exit 0 although a file they name is not in the PDF, each run with the
 * real CLI beside the same document in order: rows 1 to 16 of the false-clean table. Rows 17 to 28
 * are in false-clean-print.test.ts; both files share tests/fixtures/false-clean.ts.
 *
 * Every row states its exit code, the first entry of `summary.exitReasons` and what must be named.
 *
 * Row 7 (an input outside `--root`) needs no browser: tests/unit/cli-root-option.test.ts. Rows 29 to
 * 31 are about comparing two reports: tests/unit/revision-comparison.test.ts,
 * tests/unit/cli-subcommand-contract.test.ts and tests/live/cli-compare-repository.test.ts.
 */

import { strict as assert } from "node:assert";
import { it } from "node:test";

import { falseCleanSuite, script, SVG, type Case } from "../fixtures/false-clean.ts";

const REFUSED = "infrastructure/source-acquisition-failed";
const IMAGE = "coverage/image-not-loaded";
const DATA = "coverage/local-data-blocked";
const OWN_FOLDER = /The document's own folder is the server root; .* pass --root <folder of the website>/u;
const CSS = "p { color: #123 }";
const background = (url: string): string => `<style>.b { width: 80px; height: 40px; background: url("${url}") }</style>`;
const box = '<div class="b"></div>';

const CASES: Case[] = [
  { row: "1: a stylesheet with an absolute path", head: '<link rel="stylesheet" href="/assets/app.css">',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.css \(403\)/u, OWN_FOLDER], repair: { files: { "assets/app.css": CSS } } },
  { row: "1b: a stylesheet and a script whose names hold a space and an umlaut", head: '<link rel="stylesheet" href="/mein stil.css">', body: '<script src="/übersicht.js"></script>',
    exit: 3, code: REFUSED, names: [/\/mein stil\.css \(403\)/u, /\/übersicht\.js \(403\)/u], repair: { files: { "mein stil.css": CSS, "übersicht.js": "" } } },
  { row: "2: a script with an absolute path", body: '<script src="/assets/app.js"></script>',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.js \(403\)/u, OWN_FOLDER], repair: { files: { "assets/app.js": "" } } },
  { row: "3: a module script with an absolute path", body: '<script type="module" src="/assets/app.js"></script>',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.js \(403\)/u, OWN_FOLDER], repair: { files: { "assets/app.js": "export {};" } } },
  { row: "4: a relative stylesheet", head: '<link rel="stylesheet" href="app.css">',
    exit: 3, code: REFUSED, names: [/app\.css/u], repair: { files: { "app.css": CSS } } },
  { row: "6: a stylesheet that --root does not hold either", root: true, head: '<link rel="stylesheet" href="/assets/app.css">',
    exit: 3, code: REFUSED, names: [/\/assets\/app\.css \(403\)\. Not found below the --root folder$/u], repair: { files: { "../assets/app.css": CSS } } },
  { row: "8: a stylesheet above the document's folder", head: '<link rel="stylesheet" href="../app.css">', always: { "../app.css": CSS },
    exit: 3, code: REFUSED, names: [/\.\.\/app\.css\. The document/u, OWN_FOLDER], repair: { root: true } },
  { row: "8b: a script above the document's folder", body: '<script src="../app.js"></script>', always: { "../app.js": "" },
    exit: 3, code: REFUSED, names: [/\/app\.js \(403\)/u, OWN_FOLDER], repair: { root: true } },
  { row: "9: a CSS background", head: background("bild.svg"), body: box,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { files: { "bild.svg": SVG } } },
  { row: "9b: a background whose name holds a space, an umlaut and a per cent sign", head: background("Bild größe 50%25.svg"), body: box,
    exit: 4, code: IMAGE, names: [/^\/Bild größe 50%\.svg \(403\)$/u], repair: { files: { "Bild größe 50%.svg": SVG } } },
  { row: "10: a background in a linked stylesheet", head: '<link rel="stylesheet" href="css/site.css">', body: box,
    always: { "css/site.css": '.b { width: 80px; height: 40px; background: url("../bilder/bild.svg") }' },
    exit: 4, code: IMAGE, names: [/^\/bilder\/bild\.svg \(403\)$/u], repair: { files: { "bilder/bild.svg": SVG } } },
  { row: "11: a mask image", head: '<style>.b { width: 80px; height: 40px; background: #246; mask-image: url("maske.svg") }</style>', body: box,
    exit: 4, code: IMAGE, names: [/^\/maske\.svg \(403\)$/u], repair: { files: { "maske.svg": SVG } } },
  { row: "12: content: url()", head: '<style>h1::before { content: url("logo.svg") }</style>',
    exit: 4, code: IMAGE, names: [/^\/logo\.svg \(403\)$/u], repair: { files: { "logo.svg": SVG } } },
  { row: "13: an SVG <image>", body: '<svg width="80" height="40"><image href="bild.svg" width="80" height="40"/></svg>',
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { files: { "bild.svg": SVG } } },
  { row: "14: the same file as a sized <img> and as a background", head: background("bild.svg"), body: `${box}<img src="bild.svg" alt="" width="80" height="40">`,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { doc: { body: '<img src="bild.svg" alt="" width="80" height="40">' } } },
  { row: "14b: the same above the document's folder", head: background("../bild.svg"), body: `${box}<img src="../bild.svg" alt="" width="80" height="40">`, always: { "../bild.svg": SVG },
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { root: true } },
  { row: "14c: a background that only a script names, although the file exists", body: `${box}${script('const b = document.querySelector(".b"); b.style.cssText = "width:80px;height:40px;background:url(bild.svg)";')}`, always: { "bild.svg": SVG },
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403, the file exists but is not served\)$/u], repair: { doc: { head: background("bild.svg"), body: box } } },
  { row: "13b: an image that a filter draws, and one in image-set()", head: '<style>.b { height: 40px; background-image: image-set("bild.svg" 1x) }</style>',
    body: `${box}<svg width="80" height="40"><filter id="f"><feImage href="filter.svg"/></filter><rect width="80" height="40" filter="url(#f)"/></svg>`,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\), \/filter\.svg \(403\)$/u], repair: { files: { "bild.svg": SVG, "filter.svg": SVG } } },
  { row: "15: fetch() of a file that exists", body: `<p id="d">leer</p>${script('fetch("daten.json").then((r) => r.ok ? r.text() : "blockiert").then((t) => { d.textContent = t; });')}`, always: { "daten.json": '"Umsatz 12"' },
    exit: 4, code: DATA, names: [/^\/daten\.json \(403, the file exists but is not served\)$/u], repair: { doc: { body: `<p id="d">leer</p>${script('d.textContent = "Umsatz 12";')}` } } },
  { row: "15b: fetch() with an escaped name, and an EventSource", body: script('fetch("daten%20q4.json").catch(() => {}); new EventSource("/strom");'),
    exit: 4, code: DATA, names: [/^\/daten q4\.json \(403\), \/strom \(403\)$/u], repair: { doc: { body: script("1;") } } },
  { row: "15e: a request under a name that differs in each run", body: script('fetch("/z" + Math.random()).catch(() => {});'),
    exit: 4, code: DATA, names: [/^\/z0\.\d+ \(403\)$/u], repair: { doc: { body: script("1;") } } },
  { row: "15c: the page of an <iframe>", body: '<iframe src="teil.html" width="200" height="60"></iframe>',
    exit: 4, code: DATA, names: [/^\/teil\.html \(403\)$/u], repair: { files: { "teil.html": "<!doctype html><title>Teil</title><p>Teil" } } },
  { row: "15d: data that a preload asked for", head: '<link rel="preload" as="fetch" crossorigin href="daten.json">', body: script('fetch("daten.json").catch(() => {});'),
    exit: 4, code: DATA, names: [/^\/daten\.json \(403\)$/u], repair: { files: { "daten.json": "[]" } } },
  { row: "16: XMLHttpRequest, and the way out for a request that nothing depends on", body: script('const r = new XMLHttpRequest(); r.open("GET", "zaehler.json"); r.send();'),
    exit: 4, code: DATA, names: [/^\/zaehler\.json \(403\)$/u], repair: { doc: { body: script('if (!navigator.webdriver) { const r = new XMLHttpRequest(); r.open("GET", "zaehler.json"); r.send(); }') } } },
  { row: "16b: a request whose role the browser does not tell", body: script('new WebSocket("ws://" + location.host + "/live");'),
    exit: 3, code: REFUSED, names: [/\/live \(403\)$/u], repair: { doc: { body: script("1;") } } },
];

falseCleanSuite("what a document names and does not get is no clean run, live", CASES, ({ run }) => {
  it("row 5: rows 1 to 3 with --root and the files there", async () => {
    const { status, shown, report } = await run({ head: '<link rel="stylesheet" href="/assets/app.css">',
      body: '<script src="/assets/app.js"></script><script type="module" src="/assets/modul.js"></script>' },
      { "../assets/app.css": CSS, "../assets/app.js": "", "../assets/modul.js": "export {};" }, true);
    assert.equal(status, 0, shown);
    assert.equal(report.config.documentRoot, "site-root");
  });

  it("states an <img> of a fixed size as an event without its address, and keeps exit 0", async () => {
    const { status, shown, report } = await run({ body: '<img src="/assets/geheim.png" alt="" width="80" height="40">' }, {}, false);
    assert.equal(status, 0, shown);
    assert.equal(report.config.documentRoot, "document-folder");
    const event = report.documents[0]!.infrastructure.find(({ kind }) => kind === "image-content-unavailable");
    assert.deepEqual(event?.measured, { images: [{ resourceIndex: 1, widthPx: 80, heightPx: 40, declaredWidthPx: 80, declaredHeightPx: 40 }] });
    assert.doesNotMatch(JSON.stringify(event), /file:|\/assets\/|geheim/u);
  });

  it("keeps the missing image beside a failure that comes later", async () => {
    const later = {
      "after the measurement": 'const wait = setInterval(() => { if (!document.querySelector(".pagedjs_page")) return; clearInterval(wait); setTimeout(() => document.querySelector(".pagedjs_page_content").append("spät"), 600); }, 10);',
      "in the print": 'addEventListener("beforeprint", () => document.querySelector(".pagedjs_page_content")?.append(document.createElement("span"), "Druck"));',
    };
    for (const [when, code] of Object.entries(later)) {
      const { status, shown, report } = await run({ head: background("bild.svg"), body: box + script(code) }, {}, false);
      assert.equal(status, 3, `${when}: ${shown}`);
      assert.deepEqual(report.summary.exitReasons.filter(({ code }) => code === IMAGE).map(({ detail }) => detail), ["/bild.svg (403)"], `${when}: ${shown}`);
    }
  });

  it("names every cause: a missing stylesheet hides neither the images nor the data", async () => {
    const { status, shown, report } = await run({ head: `<link rel="stylesheet" href="/assets/app.css"><style>${[1, 2, 3, 4, 5].map((n) => `.b${n} { height: 9px; background: url(b${n}.svg) }`).join(" ")}</style>`,
      body: [1, 2, 3, 4, 5].map((n) => `<div class="b${n}"></div>`).join("") + script('fetch("daten.json").catch(() => {});') }, {}, false);
    assert.equal(status, 3, shown);
    assert.deepEqual(report.summary.exitReasons.map(({ code, count }) => [code, count]), [[REFUSED, 1], [IMAGE, 5], [DATA, 1]]);
    assert.match(report.summary.exitReasons[1]!.detail, /^\/b1\.svg \(403\), \/b2\.svg \(403\), \/b3\.svg \(403\), \/b4\.svg \(403\) and 1 more$/u);
    assert.deepEqual(report.documents[0]!.notMeasured.map(({ scope, reason }) => [scope, reason]), [["document", "env/image-not-loaded"], ["document", "env/local-data-blocked"]]);
  });
});
