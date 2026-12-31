/**
 * Ordinary documents that ended with exit 3 for a reason that was not theirs, and one that is refused
 * rightly and has to say why. Found on public and authored documents outside this repository; the
 * ones here are written for the test. Each run is the real CLI.
 *
 * The complication: every document hits a behaviour of Paged.js 0.4.3 or of Chrome that no document
 * of `tests/fixtures/` hits, although each of them is common.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

const TEXT = "Die Seite zeigt einen ruhigen Absatz mit mehreren kurzen Worten und einem klaren Ende der Zeile. ".repeat(4);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#246"/></svg>';
const document_ = (style: string, body: string): string =>
  `<!doctype html>\n<html lang="de">\n<head><meta charset="utf-8"><title>Fall</title><style>${style}</style></head>\n<body>\n${body}\n</body></html>\n`;
const PLAIN = "@page { size: A5; margin: 15mm } body { margin: 0; font: 12px/1.5 Georgia, serif }";

interface LiveReport {
  pagesAnalysed: number;
  summary: { exitReasons: { code: string; detail: string }[] };
  documents: { infrastructure: { kind: string; measured: Record<string, unknown> | null }[]; inputIdentity: { resources: { resolvedUri: string; outcome: string }[] } }[];
}

describe("ordinary documents are not refused for a fault of the tools, live", { skip: optional && missing.length > 0 && `missing: ${missing.join(", ")}` }, () => {
  let root = "";
  before(() => {
    if (missing.length > 0) assert.fail(`these documents require ${missing.join(", ")}`);
    root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-unneeded-")));
    symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"));
    for (let i = 0; i < 8; i += 1) writeFileSync(join(root, `bild-${i}.svg`), SVG);
  });
  after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

  function run(html: string, ...args: string[]): { status: number | null; shown: string; report: LiveReport } {
    writeFileSync(join(root, "x.html"), html);
    const child = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--format", "json", "--document-timeout-ms", "60000", ...args, "x.html"], { cwd: root, encoding: "utf8", timeout: 300_000 });
    const shown = `${child.stdout}${child.stderr}`;
    assert.ok(child.stdout.startsWith("{"), `no report: ${shown}`);
    return { status: child.status, shown, report: JSON.parse(child.stdout) as LiveReport };
  }

  const lazy = (images: number, extra: string): string => document_(PLAIN, Array.from({ length: images }, (_, i) =>
    `${`<p>${TEXT}</p>`.repeat(6)}<p><img loading="lazy" src="bild-${i}.svg" alt=""></p>`).join("\n") + extra);

  it("lazy images far below the window are loaded, also those that a figure holds", () => {
    // With a script on the page a requested figure rule judges only what no script changed; asking for
    // the images is no such change.
    const { status, shown, report } = run(lazy(8, `<figure><img loading="lazy" src="bild-0.svg" alt=""><figcaption>Bild 1: Ein Rechteck.</figcaption></figure><script>window.geladen = true;</script>`), "--only", "figure/caption-separated,layout/widow");
    assert.equal(status, 0, shown);
    assert.ok(report.pagesAnalysed >= 6);
    const loaded = report.documents[0]!.inputIdentity.resources.filter(({ resolvedUri, outcome }) => outcome === "loaded" && /bild-\d\.svg$/u.test(resolvedUri));
    assert.equal(loaded.length, 8, shown);
  });

  it("the attribute loading stays the author's, for styles and scripts", () => {
    // Three images of 150 mm stand on a page each. Read as `eager` they would not be displayed at all.
    const { status, shown, report } = run(document_(`${PLAIN} img { width: 20mm } img[loading="lazy"] { display: block; width: 50mm; height: 150mm } img[loading="eager"] { display: none }`,
      `${[0, 1, 2].map((i) => `<img loading="lazy" src="bild-${i}.svg" alt="">`).join("\n")}\n<p>${TEXT}</p>`), "--no-evidence-binding");
    assert.equal(status, 0, shown);
    assert.equal(report.pagesAnalysed, 3);
  });

  it("a lazy image and a lazy frame whose files are missing are named, and end no run with a time limit", () => {
    // The browser keeps no failed image, so each clone on a page has to be asked for again.
    const { status, shown, report } = run(document_(PLAIN, `${`<p>${TEXT}</p>`.repeat(30)}
      <p><img loading="lazy" src="fehlt.svg" width="200" height="120" alt=""></p><p>${TEXT}</p><p><iframe loading="lazy" src="fehlt.html" width="200" height="60"></iframe></p>`));
    assert.equal(status, 4, shown);
    assert.ok(report.pagesAnalysed >= 4);
    assert.ok(report.documents[0]!.infrastructure.some(({ kind }) => kind === "image-content-unavailable"), shown);
    assert.ok(report.summary.exitReasons.some(({ detail }) => /fehlt\.html \(403\)/u.test(detail)), shown);
  });

  it("frames that Paged.js moves to the next page while their file is on the way", () => {
    writeFileSync(join(root, "teil.html"), "<!doctype html><title>Teil</title><p>Teil</p>");
    const { status, shown, report } = run(document_(PLAIN, Array.from({ length: 12 }, (_, i) =>
      `<p><iframe src="teil.html" width="200" height="60"></iframe></p>${`<p>${TEXT}</p>`.repeat(1 + (i % 3))}`).join("\n")), "--no-evidence-binding");
    assert.equal(status, 0, shown);
    assert.ok(report.pagesAnalysed >= 4);
  });

  it("a footer that stands on every page by position: absolute, on coloured pages", () => {
    // After its print layout Chrome reports the footer and all it holds without the offset of their page.
    const page = (n: number): string => `<section class="page"><h2>Seite ${n}</h2><p>${TEXT}</p><footer><span>Guia</span><b>0${n}</b></footer></section>`;
    const { status, shown, report } = run(document_(`@page { size: 148mm 210mm; margin: 15mm } body { margin: 0; font: 12px/1.5 Arial; -webkit-print-color-adjust: exact; print-color-adjust: exact }
      .page { height: 170mm; position: relative; break-inside: avoid }
      footer { position: absolute; left: 0; right: 0; bottom: 0; height: 13mm }`, [1, 2, 3, 4].map(page).join("\n")));
    assert.equal(status, 0, shown);
    assert.equal(report.pagesAnalysed, 4);
    assert.deepEqual(report.documents[0]!.infrastructure.map(({ kind }) => kind), ["geometry-cross-check-passed"]);
  });

  it("Paged.js stops before the end at a table in a table in a table: refused, with the place", () => {
    const row = (left: string, right: string): string => `<table><tbody><tr><td>${left}</td><td>${right}</td></tr></tbody></table>`;
    // Thirty times the text: with 12 to 15 it depended on the font whether the page ended inside.
    const html = document_(PLAIN, `${row("<p>1.</p>", row("<p>a)</p>", row("<p>i)</p>", `<p>${TEXT.repeat(30)}</p>`)))}\n<p>Der erste Absatz danach.</p>\n<p>Der zweite.</p>`);
    const { status, shown, report } = run(html);
    assert.equal(status, 3, shown);
    assert.deepEqual(report.summary.exitReasons.map(({ code, detail }) => [code, detail]), [["infrastructure/pagination-aborted",
      "Paged.js stopped before the end of the document: 2 of 21 blocks are on no page, the first in line 6"]]);
    // Without source ids the place is not known, and the way to it is said.
    const blind = run(html, "--no-source-map");
    assert.equal(blind.status, 3, blind.shown);
    assert.deepEqual(blind.report.summary.exitReasons.map(({ detail }) => detail),
      ["a block on the pages could not be matched to the source by its text; run without --no-source-map, which finds the place"]);
  });
});
