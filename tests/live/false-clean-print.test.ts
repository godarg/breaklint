/**
 * Rows 17 to 28 of the false-clean table (see false-clean.test.ts): a drawing, whole pages, a
 * requested check or a document behind a stop that is missing, although the run ended with exit 0 or
 * did not say so.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";

import { falseCleanSuite, script, SVG, TEXT, type Case, type LiveReport } from "../fixtures/false-clean.ts";

const CANVAS = "coverage/canvas-content-lost";
const PAGES = "infrastructure/render-unstable";
const REQUESTED = "coverage/requested-rule-not-measured";
const canvas = (draw: string): string => `<div class="diagramm"><canvas id="c" width="80" height="40"></canvas></div>${script(`const c = document.getElementById("c"); ${draw}`)}`;
const BAR = 'const g = c.getContext("2d"); g.fillStyle = "#246"; g.fillRect(0, 0, 80, 40);';
const LONG = `<p>${TEXT}</p>`.repeat(24);
/** Sixty rows, and one cell over eight of them that lies on a page break in the first run. */
const table = (rowspan: boolean): string => `<table><thead><tr><th>Regal</th><th>Bestand</th><th>Stand</th></tr></thead><tbody>${Array.from({ length: 60 }, (_, i) =>
  `<tr>${rowspan && i >= 5 && i < 45 && i % 8 !== 5 ? "" : `<td${rowspan && i >= 5 && i < 45 ? ' rowspan="8"' : ""}>Regal ${i + 1}</td>`}<td>${i * 3} Kisten</td><td>geprüft</td></tr>`).join("")}</tbody></table>`;
const DRIFT = "layout/table-column-drift";

const CASES: Case[] = [
  { row: "17: a canvas with a drawing", body: canvas(BAR),
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not in the PDF: canvas 1 \(in the <div> of line 1\)$/u], repair: { doc: { body: SVG } } },
  { row: "18: a page that holds only a canvas", body: canvas(BAR), alone: true,
    // The same drawing as an image, and the canvas not shown.
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not/u], repair: { doc: { body: `<h1>Titel</h1><p>${TEXT}</p>${canvas(`${BAR} const b = new Image(80, 40); b.src = c.toDataURL(); c.replaceWith(b);`)}`, alone: true } } },
  // Chrome without a graphics card may offer no WebGL; a bitmap renderer cannot be read back either.
  { row: "19: a canvas whose drawing cannot be read, beside one that nobody drew on", body: `<canvas width="80" height="40"></canvas>${canvas('const g = c.getContext("webgl"); if (g) { g.clearColor(1, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT); } else c.getContext("bitmaprenderer");')}`,
    exit: 4, code: CANVAS, names: [/: canvas 2 \(in the <div> of line 1, cannot be read\)$/u], repair: { doc: { body: SVG } } },
  // Late: once Paged.js has built its pages, and only for the print. The chart draws on its own canvas, not on the clone.
  { row: "17b: a canvas that a script draws on after the pages are made", body: canvas(`const wait = setInterval(() => { if (!document.querySelector(".pagedjs_page canvas")) return; clearInterval(wait); ${BAR} }, 1);`),
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not in the PDF: canvas 1 \(in the <div> of line 1\)$/u], repair: { doc: { body: SVG } } },
  { row: "17c: a canvas that is drawn for the print", body: canvas(`addEventListener("beforeprint", () => { ${BAR} });`),
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not in the PDF: canvas 1 /u], repair: { doc: { body: SVG } } },
  { row: "17d: a drawing that reaches the page hides none that does not", body: `${canvas(BAR)}<div><canvas id="e" width="80" height="40"></canvas></div>${script(`const wait = setInterval(() => { const all = document.querySelectorAll(".pagedjs_page canvas"); if (all.length < 2) return; clearInterval(wait); { const c = all[1]; ${BAR} } }, 1);`)}`,
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not in the PDF: canvas 1 \(/u], repair: { doc: { body: SVG } } },
  { row: "19b: a canvas that gets its WebGL context late", body: canvas('addEventListener("beforeprint", () => { if (!c.getContext("webgl")) c.getContext("bitmaprenderer"); });'),
    exit: 4, code: CANVAS, names: [/^1 canvas drawing is not in the PDF: canvas 1 \(in the <div> of line 1, cannot be read\)$/u], repair: { doc: { body: SVG } } },
  { row: "22: five pages measured and one printed", head: "<style>html, body { height: 100%; overflow: hidden }</style>", body: LONG,
    exit: 3, code: PAGES, names: [/^the PDF has 1 page, but \d+ were measured$/u], repair: { doc: { body: LONG } } },
  { row: "23: the same with evidence marks", args: [], head: "<style>html, body { height: 100%; overflow: hidden }</style>", body: LONG,
    exit: 3, code: PAGES, names: [/^the PDF has 1 page, but \d+ were measured$/u], repair: { doc: { body: LONG } } },
  { row: "25: a requested rule that could judge none of its places", args: ["--no-evidence-binding", "--only", DRIFT], body: table(true),
    exit: 4, code: REQUESTED, names: [/^layout\/table-column-drift was requested, \d+ places? appl(?:y|ies), none could be measured/u], repair: { doc: { body: table(false) } } },
  { row: "26: the same beside a requested rule that judges", args: ["--no-evidence-binding", "--only", `${DRIFT},layout/widow`], body: table(true),
    exit: 4, code: REQUESTED, names: [/^layout\/table-column-drift was requested/u], repair: { doc: { body: table(false) } } },
];

falseCleanSuite("what is missing in the PDF is no clean run, live", CASES, ({ root, cli, page, run }) => {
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
    const folder = join(root(), "three");
    mkdirSync(folder);
    const late = "p { color: #123 }\n";
    writeFileSync(join(folder, "late.css"), late);
    writeFileSync(join(folder, "a.html"), page({}));
    writeFileSync(join(folder, "c.html"), page({ head: '<link rel="stylesheet" href="late.css">' }));
    const all = (...args: string[]) => spawnSync(process.execPath, [cli(), "--no-evidence-binding", "--document-timeout-ms", "30000", "--format", "json", ...args,
      ...["a", "b", "c"].map((name) => join(folder, `${name}.html`))], { cwd: root(), encoding: "utf8", timeout: 300_000 });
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
});
