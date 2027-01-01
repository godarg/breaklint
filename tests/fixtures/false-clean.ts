/**
 * What the live files of the false-clean table share: a document and its files in a folder of their
 * own, the CLI as it is installed (built from this source for the run), and the loop over the rows.
 *
 * The complication is the second run of each row: it differs from the first only by the cause, so a
 * row cannot pass because the document is refused for another reason.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  ...["pagedjs", "pdfjs-dist", "puppeteer-core"].map((name) => (resolvePackageRoot(name, REPO) ? null : name)),
].filter((value): value is string => value !== null);

export const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#246"/></svg>';

/** What `SVG` is filled with: in `Paper.colours` when it is on paper. */
export const SVG_COLOUR = "#224466";

/** What the PDF of a run holds, read by pdf.js: its text, and the colours that something is filled with. */
export interface Paper { text: string; colours: string[] }

export async function paperOf(report: LiveReport, cwd: string): Promise<Paper> {
  const path = report.documents[0]!.renderArtifact?.path;
  assert.ok(path, "the run wrote no PDF");
  const pdfjs = await import(pathToFileURL(join(resolvePackageRoot("pdfjs-dist", REPO)!, "legacy/build/pdf.mjs")).href) as {
    OPS: Record<string, number>;
    getDocument(input: object): { destroy(): Promise<void>; promise: Promise<{ numPages: number; getPage(n: number): Promise<{
      getTextContent(): Promise<{ items: { str?: string }[] }>; getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
    }> }> };
  };
  const task = pdfjs.getDocument({ data: new Uint8Array(readFileSync(join(cwd, "breaklint-report", path))), verbosity: 0 });
  const document = await task.promise;
  const paper: Paper = { text: "", colours: [] };
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    paper.text += `${(await page.getTextContent()).items.map(({ str }) => str ?? "").join("")}\n`;
    const { fnArray, argsArray } = await page.getOperatorList();
    fnArray.forEach((operation, index) => { if (operation === pdfjs.OPS.setFillRGBColor) paper.colours.push(String(argsArray[index]![0])); });
  }
  await task.destroy();
  return paper;
}

/** `body` stands between a heading and a paragraph; with `alone`, it is the whole body. */
export interface Doc { head?: string; body?: string; alone?: true }
export interface Case extends Doc {
  row: string;
  /** Beside the document (`docs/x.html` with `root`), in both runs. */
  always?: Record<string, string | Buffer>;
  /** In the second run only. */
  repair?: { files?: Record<string, string | Buffer>; doc?: Doc; root?: true };
  root?: true;
  /** Instead of `--no-evidence-binding`, in both runs. */
  args?: string[];
  exit: 3 | 4;
  code: string;
  names: RegExp[];
  /** `SVG` is an image of this row: on paper in the second run, and not in the first where that wrote a PDF. */
  printed?: true;
}

export const script = (code: string): string => `<script>${code}</script>`;
export const TEXT = "Die Seite zeigt einen ruhigen Absatz mit mehreren kurzen Worten und einem klaren Ende der Zeile. ".repeat(4);

export interface LiveReport {
  exitCode: number;
  summary: { exitReasons: { code: string; detail: string; count: number }[] };
  config: { documentRoot?: string };
  inputsFound: number;
  documents: { path: string; coverage: Record<string, { measured: number; candidates: number }>; pages: number; renderArtifact?: { path: string }; infrastructure: { kind: string; detail: string; measured: unknown }[]; notMeasured: { scope: string; reason: string }[] }[];
}

export interface Table {
  root(): string;
  /** The built CLI; a program argument for `process.execPath`. */
  cli(): string;
  page(doc: Doc): string;
  run(doc: Doc, files: Record<string, string | Buffer>, site: boolean, args?: readonly string[]): { status: number | null; shown: string; report: LiveReport };
}

/** Declares the suite: one test per row, and what `more` adds. */
export function falseCleanSuite(name: string, rows: readonly Case[], more: (table: Table) => void): void {
  describe(name, { skip: optional && missing.length > 0 && `missing: ${missing.join(", ")}` }, () => {
    let root = "";
    let folders = 0;

    before(() => {
      if (missing.length > 0) assert.fail(`the false-clean cases require ${missing.join(", ")}`);
      root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-false-clean-")));
      symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"));
      // Not `dist/` of the repository, which may be of another day.
      const build = spawnSync(process.execPath, [join(REPO, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.build.json", "--outDir", join(root, "dist")], { cwd: REPO, encoding: "utf8" });
      assert.equal(build.status, 0, `${build.stdout}${build.stderr}`);
      copyFileSync(join(REPO, "package.json"), join(root, "package.json"));
    });
    after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

    const page = (doc: Doc): string => '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Fall</title>' +
      `<style>@page { size: A5; margin: 15mm } body { margin: 0; font: 12px/1.5 Georgia, serif }</style>${doc.head ?? ""}</head>` +
      `<body>${doc.alone ? doc.body : `<h1>Titel</h1>${doc.body ?? ""}<p>${TEXT}</p>`}</body></html>`;

    const cli = (): string => join(root, "dist/cli/index.js");
    function run(doc: Doc, files: Record<string, string | Buffer>, site: boolean, args: readonly string[] = ["--no-evidence-binding"]): { status: number | null; shown: string; report: LiveReport } {
      const folder = join(root, `site ${folders += 1}`, "docs");
      for (const [name, content] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, name)), { recursive: true });
        writeFileSync(join(folder, name), content);
      }
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "x.html"), page(doc));
      const child = spawnSync(process.execPath, [cli(), ...args, "--format", "json",
        ...(site ? ["--root", dirname(folder)] : []), join(folder, "x.html")], { cwd: root, encoding: "utf8", timeout: 300_000, maxBuffer: 1 << 26 });
      const shown = `${child.stdout}${child.stderr}`;
      assert.ok(child.stdout.startsWith("{"), `no report: ${shown}`);
      return { status: child.status, shown, report: JSON.parse(child.stdout) as LiveReport };
    }

    for (const item of rows) {
      it(`row ${item.row}`, async () => {
        const broken = run(item, item.always ?? {}, item.root === true, item.args);
        const first = broken.report.summary.exitReasons[0];
        assert.equal(broken.status, item.exit, broken.shown);
        assert.equal(first?.code, item.code, broken.shown);
        for (const name of item.names) assert.match(first!.detail, name);
        const repaired = run(item.repair?.doc ?? item, { ...item.always, ...item.repair?.files }, item.root === true || item.repair?.root === true, item.args);
        assert.equal(repaired.status, 0, repaired.shown);
        assert.deepEqual(repaired.report.summary.exitReasons, []);
        assert.ok(repaired.report.documents[0]!.pages > 0);
        if (item.printed) {
          assert.equal((await paperOf(broken.report, root)).colours.includes(SVG_COLOUR), false, "the image is on paper, so nothing is missing");
          assert.ok((await paperOf(repaired.report, root)).colours.includes(SVG_COLOUR), "the way out does not bring the image on paper");
        }
      });
    }

    more({ root: () => root, cli, page, run });
  });
}
