/**
 * Documents that ended with exit 0 although a file they name, a drawing or whole pages are not in
 * the PDF, or although a requested rule judged nothing, each run with the real CLI beside the same
 * document in order.
 *
 * Every row states its exit code, the first entry of `summary.exitReasons` and what must be named.
 * The complication is the second run of each row: it differs from the first only by the cause, so a
 * row cannot pass because the document is refused for another reason.
 *
 * Row 7 (an input outside `--root`) needs no browser: tests/unit/cli-root-option.test.ts. Rows 29 to
 * 31 are about comparing two reports: tests/unit/revision-comparison.test.ts,
 * tests/unit/cli-subcommand-contract.test.ts and tests/live/cli-compare-repository.test.ts.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "src/cli/index.ts");
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  ...["pagedjs", "pdfjs-dist", "puppeteer-core"].map((name) => (resolvePackageRoot(name, REPO) ? null : name)),
].filter((value): value is string => value !== null);

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#246"/></svg>';
const CSS = "p { color: #123 }";
const REFUSED = "infrastructure/source-acquisition-failed";
const IMAGE = "coverage/image-not-loaded";
const DATA = "coverage/local-data-blocked";
const CANVAS = "coverage/canvas-content-lost";
const PAGES = "infrastructure/render-unstable";
const REQUESTED = "coverage/requested-rule-not-measured";
const OWN_FOLDER = /The document's own folder is the server root; .* pass --root <folder of the website>/u;

/** `body` stands between a heading and a paragraph; with `alone`, it is the whole body. */
interface Doc { head?: string; body?: string; alone?: true }
interface Case extends Doc {
  row: string;
  /** Beside the document (`docs/x.html` with `root`), in both runs. */
  always?: Record<string, string>;
  /** In the second run only. */
  repair?: { files?: Record<string, string>; doc?: Doc; root?: true };
  root?: true;
  /** Instead of `--no-evidence-binding`, in both runs. */
  args?: string[];
  exit: 3 | 4;
  code: string;
  names: RegExp[];
}

const background = (url: string): string => `<style>.b { width: 80px; height: 40px; background: url("${url}") }</style>`;
const box = '<div class="b"></div>';
const script = (code: string): string => `<script>${code}</script>`;
const canvas = (draw: string): string => `<div class="diagramm"><canvas id="c" width="80" height="40"></canvas></div>${script(`const c = document.getElementById("c"); ${draw}`)}`;
const BAR = 'const g = c.getContext("2d"); g.fillStyle = "#246"; g.fillRect(0, 0, 80, 40);';
const TEXT = "Die Seite zeigt einen ruhigen Absatz mit mehreren kurzen Worten und einem klaren Ende der Zeile. ".repeat(4);
const LONG = `<p>${TEXT}</p>`.repeat(24);
/** Sixty rows, and one cell over eight of them that lies on a page break in the first run. */
const table = (rowspan: boolean): string => `<table><thead><tr><th>Regal</th><th>Bestand</th><th>Stand</th></tr></thead><tbody>${Array.from({ length: 60 }, (_, i) =>
  `<tr>${rowspan && i >= 5 && i < 45 && i % 8 !== 5 ? "" : `<td${rowspan && i >= 5 && i < 45 ? ' rowspan="8"' : ""}>Regal ${i + 1}</td>`}<td>${i * 3} Kisten</td><td>geprüft</td></tr>`).join("")}</tbody></table>`;
const DRIFT = "layout/table-column-drift";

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
  { row: "17: a canvas with a drawing", body: canvas(BAR),
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not in the PDF: canvas 1 \(in the <div> of line 1\)$/u], repair: { doc: { body: SVG } } },
  { row: "18: a page that holds only a canvas", body: canvas(BAR), alone: true,
    // The same drawing as an image, and the canvas not shown.
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not/u], repair: { doc: { body: `<h1>Titel</h1><p>${TEXT}</p>${canvas(`${BAR} const b = new Image(80, 40); b.src = c.toDataURL(); c.replaceWith(b);`)}`, alone: true } } },
  // Chrome without a graphics card may offer no WebGL; a bitmap renderer cannot be read back either.
  { row: "19: a canvas whose drawing cannot be read, beside one that nobody drew on", body: `<canvas width="80" height="40"></canvas>${canvas('const g = c.getContext("webgl"); if (g) { g.clearColor(1, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT); } else c.getContext("bitmaprenderer");')}`,
    exit: 4, code: CANVAS, names: [/: canvas 2 \(in the <div> of line 1, cannot be read\)$/u], repair: { doc: { body: SVG } } },
  { row: "22: five pages measured and one printed", head: "<style>html, body { height: 100%; overflow: hidden }</style>", body: LONG,
    exit: 3, code: PAGES, names: [/^the PDF has 1 page, but \d+ were measured$/u], repair: { doc: { body: LONG } } },
  { row: "23: the same with evidence marks", args: [], head: "<style>html, body { height: 100%; overflow: hidden }</style>", body: LONG,
    exit: 3, code: PAGES, names: [/^the PDF has 1 page, but \d+ were measured$/u], repair: { doc: { body: LONG } } },
  { row: "25: a requested rule that could judge none of its places", args: ["--no-evidence-binding", "--only", DRIFT], body: table(true),
    exit: 4, code: REQUESTED, names: [/^layout\/table-column-drift was requested, \d+ places? appl(?:y|ies), none could be measured/u], repair: { doc: { body: table(false) } } },
  { row: "26: the same beside a requested rule that judges", args: ["--no-evidence-binding", "--only", `${DRIFT},layout/widow`], body: table(true),
    exit: 4, code: REQUESTED, names: [/^layout\/table-column-drift was requested/u], repair: { doc: { body: table(false) } } },
];

interface LiveReport {
  exitCode: number;
  summary: { exitReasons: { code: string; detail: string; count: number }[] };
  config: { documentRoot?: string };
  inputsFound: number;
  documents: { path: string; coverage: Record<string, { measured: number; candidates: number }>; pages: number; infrastructure: { kind: string; detail: string; measured: unknown }[]; notMeasured: { scope: string; reason: string }[] }[];
}

describe("what is missing in the PDF is no clean run, live", { skip: optional && missing.length > 0 && `missing: ${missing.join(", ")}` }, () => {
  let root = "";
  let folders = 0;

  before(() => {
    if (missing.length > 0) assert.fail(`the false-clean cases require ${missing.join(", ")}`);
    root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-false-clean-")));
    symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"));
  });
  after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

  const page = (doc: Doc): string => '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Fall</title>' +
    `<style>@page { size: A5; margin: 15mm } body { margin: 0; font: 12px/1.5 Georgia, serif }</style>${doc.head ?? ""}</head>` +
    `<body>${doc.alone ? doc.body : `<h1>Titel</h1>${doc.body ?? ""}<p>${TEXT}</p>`}</body></html>`;

  function run(doc: Doc, files: Record<string, string>, site: boolean, args: readonly string[] = ["--no-evidence-binding"]): { status: number | null; shown: string; report: LiveReport } {
    const folder = join(root, `site ${folders += 1}`, "docs");
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), content);
    }
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "x.html"), page(doc));
    const child = spawnSync(process.execPath, ["--experimental-strip-types", CLI, ...args, "--format", "json",
      ...(site ? ["--root", dirname(folder)] : []), join(folder, "x.html")], { cwd: root, encoding: "utf8", timeout: 300_000 });
    const shown = `${child.stdout}${child.stderr}`;
    assert.ok(child.stdout.startsWith("{"), `no report: ${shown}`);
    return { status: child.status, shown, report: JSON.parse(child.stdout) as LiveReport };
  }

  for (const item of CASES) {
    it(`row ${item.row}`, () => {
      const broken = run(item, item.always ?? {}, item.root === true, item.args);
      const first = broken.report.summary.exitReasons[0];
      assert.equal(broken.status, item.exit, broken.shown);
      assert.equal(first?.code, item.code, broken.shown);
      for (const name of item.names) assert.match(first!.detail, name);
      const repaired = run(item.repair?.doc ?? item, { ...item.always, ...item.repair?.files }, item.root === true || item.repair?.root === true, item.args);
      assert.equal(repaired.status, 0, repaired.shown);
      assert.deepEqual(repaired.report.summary.exitReasons, []);
      assert.ok(repaired.report.documents[0]!.pages > 0);
    });
  }

  it("row 5: rows 1 to 3 with --root and the files there", () => {
    const { status, shown, report } = run({ head: '<link rel="stylesheet" href="/assets/app.css">',
      body: '<script src="/assets/app.js"></script><script type="module" src="/assets/modul.js"></script>' },
      { "../assets/app.css": CSS, "../assets/app.js": "", "../assets/modul.js": "export {};" }, true);
    assert.equal(status, 0, shown);
    assert.equal(report.config.documentRoot, "site-root");
  });

  it("rows 21 and 21b: a canvas nobody drew on, one without a bitmap, and drawings that are not shown", () => {
    const { status, shown, report } = run({ body: '<canvas width="80" height="40"></canvas><canvas width="0" height="40" style="width: 80px; height: 40px"></canvas>' +
      '<canvas class="h" width="80" height="40" style="position: absolute; left: -9999px"></canvas><canvas class="h" width="80" height="40" style="opacity: 0"></canvas>' +
      script(`for (const c of document.querySelectorAll(".h")) { ${BAR} }`) }, {}, false);
    assert.equal(status, 0, shown);
    assert.deepEqual(report.summary.exitReasons, []);
  });

  it("row 27: a requested rule without a place in the document does not end the run", () => {
    const { status, shown, report } = run({ body: LONG }, {}, false, ["--no-evidence-binding", "--only", "layout/widow,figure/caption-separated"]);
    assert.equal(status, 0, shown);
    assert.equal(report.documents[0]!.coverage["figure/caption-separated"]!.candidates, 0);
    assert.ok(report.documents[0]!.coverage["layout/widow"]!.measured > 0);
  });

  it("row 28: three inputs, and the second never ends", () => {
    const folder = join(root, "three");
    mkdirSync(folder);
    const late = "p { color: #123 }\n";
    writeFileSync(join(folder, "late.css"), late);
    writeFileSync(join(folder, "a.html"), page({}));
    writeFileSync(join(folder, "c.html"), page({ head: '<link rel="stylesheet" href="late.css">' }));
    const all = (...args: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", "--document-timeout-ms", "30000", "--format", "json", ...args,
      ...["a", "b", "c"].map((name) => join(folder, `${name}.html`))], { cwd: root, encoding: "utf8", timeout: 300_000 });
    writeFileSync(join(folder, "b.html"), page({ body: script("for (;;);") }));
    const stopped = all();
    assert.equal(stopped.status, 3, stopped.stderr);
    const report = JSON.parse(stopped.stdout) as LiveReport;
    assert.equal(report.inputsFound, 3);
    assert.deepEqual(report.documents.map(({ path }) => path.slice(-6)), ["a.html", "b.html", "c.html"]);
    assert.deepEqual(report.summary.exitReasons.map(({ code }) => code), ["infrastructure/checker-crashed", "infrastructure/document-not-attempted"]);
    assert.match(report.summary.exitReasons[1]!.detail, /^not checked: the run stopped at .*b\.html, which exceeded its time limit$/u);
    // The stylesheet of the document nobody opened is a file of the user all the same.
    const refused = all("--out", join(folder, "late.css"));
    assert.equal(readFileSync(join(folder, "late.css"), "utf8"), late);
    assert.equal(refused.status, 2, refused.stderr);
    writeFileSync(join(folder, "b.html"), page({}));
    const repaired = all();
    assert.equal(repaired.status, 0, repaired.stderr);
    assert.deepEqual((JSON.parse(repaired.stdout) as LiveReport).documents.map(({ pages }) => pages > 0), [true, true, true]);
  });

  it("states an <img> of a fixed size as an event without its address, and keeps exit 0", () => {
    const { status, shown, report } = run({ body: '<img src="/assets/geheim.png" alt="" width="80" height="40">' }, {}, false);
    assert.equal(status, 0, shown);
    assert.equal(report.config.documentRoot, "document-folder");
    const event = report.documents[0]!.infrastructure.find(({ kind }) => kind === "image-content-unavailable");
    assert.deepEqual(event?.measured, { images: [{ resourceIndex: 1, widthPx: 80, heightPx: 40, declaredWidthPx: 80, declaredHeightPx: 40 }] });
    assert.doesNotMatch(JSON.stringify(event), /file:|\/assets\/|geheim/u);
  });

  it("keeps the missing image beside a failure that comes later", () => {
    const later = {
      "after the measurement": 'const wait = setInterval(() => { if (!document.querySelector(".pagedjs_page")) return; clearInterval(wait); setTimeout(() => document.querySelector(".pagedjs_page_content").append("spät"), 600); }, 10);',
      "in the print": 'addEventListener("beforeprint", () => document.querySelector(".pagedjs_page_content")?.append(document.createElement("span"), "Druck"));',
    };
    for (const [when, code] of Object.entries(later)) {
      const { status, shown, report } = run({ head: background("bild.svg"), body: box + script(code) }, {}, false);
      assert.equal(status, 3, `${when}: ${shown}`);
      assert.deepEqual(report.summary.exitReasons.filter(({ code }) => code === IMAGE).map(({ detail }) => detail), ["/bild.svg (403)"], `${when}: ${shown}`);
    }
  });

  it("names every cause: a missing stylesheet hides neither the images nor the data", () => {
    const { status, shown, report } = run({ head: `<link rel="stylesheet" href="/assets/app.css"><style>${[1, 2, 3, 4, 5].map((n) => `.b${n} { height: 9px; background: url(b${n}.svg) }`).join(" ")}</style>`,
      body: [1, 2, 3, 4, 5].map((n) => `<div class="b${n}"></div>`).join("") + script('fetch("daten.json").catch(() => {});') }, {}, false);
    assert.equal(status, 3, shown);
    assert.deepEqual(report.summary.exitReasons.map(({ code, count }) => [code, count]), [[REFUSED, 1], [IMAGE, 5], [DATA, 1]]);
    assert.match(report.summary.exitReasons[1]!.detail, /^\/b1\.svg \(403\), \/b2\.svg \(403\), \/b3\.svg \(403\), \/b4\.svg \(403\) and 1 more$/u);
    assert.deepEqual(report.documents[0]!.notMeasured.map(({ scope, reason }) => [scope, reason]), [["document", "env/image-not-loaded"], ["document", "env/local-data-blocked"]]);
  });
});
