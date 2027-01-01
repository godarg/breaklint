/**
 * Documents on which a rule used to say the wrong thing, checked as a user checks them: through the
 * command line, by exit code and by the findings in the JSON report.
 *
 * Each fixture in tests/fixtures/ holds the case and its control side by side, and its header says
 * what makes it hard. A finding is matched to its case by the `id` on the source line it names, never
 * by its position in the report. Prerequisites FAIL rather than skip, as everywhere in the live suite.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";
import type { Report } from "../../src/core/types.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "src/cli/index.ts");
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  resolvePackageRoot("pagedjs", REPO) ? null : "pagedjs",
  resolvePackageRoot("pdfjs-dist", REPO) ? null : "pdfjs-dist",
  resolvePackageRoot("puppeteer-core", REPO) ? null : "puppeteer-core",
].filter((value): value is string => value !== null);

const fixture = (name: string): string => readFileSync(join(REPO, "tests/fixtures", name), "utf8");

describe("refined rules on rendered documents, live", { skip: optional && missing.length > 0 && `missing: ${missing.join(", ")}` }, () => {
  let root = "";

  before(() => {
    if (missing.length > 0) assert.fail(`this suite cannot run without: ${missing.join(", ")}`);
    root = mkdtempSync(join(tmpdir(), "breaklint-refined-"));
    symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"));
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /**
   * Runs one rule over a document (null: every rule on by default), warnings included in the gate;
   * `found` names the ids of the reported lines.
   */
  function check(ruleId: string | null, html: string): { code: number | null; document: Report["documents"][number]; found: (string | null)[] } {
    writeFileSync(join(root, "doc.html"), html);
    const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", ...(ruleId === null ? [] : ["--only", ruleId]),
      "--fail-on", "warn", "--format", "json", "doc.html"], { cwd: root, encoding: "utf8", timeout: 300_000, maxBuffer: 1 << 28 });
    assert.ok(run.status === 0 || run.status === 1, `the run ended ${run.status}, not a measured 0 or 1:\n${run.stdout.slice(0, 2000)}${run.stderr}`);
    const document = (JSON.parse(run.stdout) as Report).documents[0]!;
    const lines = html.split("\n");
    return { code: run.status, document,
      found: document.findings.map((finding) => /<(?:h2|p)[^>]* id="([^"]+)"/u.exec(lines[(finding.source?.line ?? 0) - 1] ?? "")?.[1] ?? null) };
  }

  it("a block that asks only not to be split between columns may split between pages", () => {
    // With every rule: asked for alone, this one has nothing to judge here, and that is exit 4.
    const html = fixture("avoid-column.html");
    const columns = check(null, html);
    assert.deepEqual([columns.code, columns.document.findings.length], [0, 0]);
    assert.ok(columns.document.evaluations.some((row) => row.ruleId === "layout/unbreakable-block-too-tall" && row.reason === "rule/non-initial-fragment"),
      "premise: the block is split over pages");
    // The same block with a promise about pages is still the error it was.
    const pages = check(null, html.replace('style="break-inside: avoid-column"', 'style="break-inside: avoid-page"'));
    assert.deepEqual([pages.code, pages.document.findings.map((finding) => finding.severity)], [1, ["error"]]);
  });

  it("paths on a Windows drive or network share are local, a path from the root of a site is not", () => {
    const { code, document } = check("artifact/local-uri", fixture("windows-paths.html"));
    assert.equal(code, 1);
    assert.deepEqual(document.findings.map((finding) => /href="([^"]+)"/u.exec(finding.message)?.[1]),
      ["C:\\build\\out\\drive.pdf", "d:/build/out/drive.pdf", "\\\\fileserver\\share\\network.pdf", "file:///build/out/file.pdf", "file://fileserver/share/uri.pdf"]);
  });

  it("word gaps are measured in right-to-left text, and not across words where the direction changes", () => {
    const { code, found } = check("type/excessive-word-spacing", fixture("rtl-word-gaps.html"));
    assert.deepEqual([code, found], [1, ["rtl-wide", "ltr-wide", "boundary"]]);
  });

  it("an empty anchor or a hidden element after a heading is no content, an image or a shadow tree is", () => {
    const { code, found, document } = check("layout/heading-at-page-bottom", fixture("heading-empty-anchor.html"));
    assert.deepEqual([code, found], [1, ["anchor", "hidden", "control", "tight", "held"]]);
    const measured = document.evaluations.filter((row) => row.status === "measured");
    assert.equal(measured.length, 9);
    const room = measured.map((row) => row.measurements.find((m) => m.name === "remaining-line-heights")!.value as number);
    // The last heading moved to its text, so it has the whole page below it.
    assert.ok(room.slice(0, -1).every((value) => value < 2), `premise: every heading has less than two lines of room: ${room.join(", ")}`);
    assert.ok(room.at(-1)! > 2, "'break-after: avoid' on the empty element too moves the heading, as the message says");
    assert.deepEqual(document.evaluations.filter((row) => row.status === "excluded").map((row) => row.reason), ["rule/target-not-visible"], "the hidden heading");
  });

  it("text beside a heading is not the text that follows it", () => {
    const { code, found, document } = check("layout/heading-at-page-bottom", fixture("heading-beside-text.html"));
    assert.deepEqual([code, found], [1, ["grid", "right", "table", "float", "note"]]);
    const rows = document.evaluations.filter((row) => row.status === "measured");
    const values = (name: string) => rows.map((row) => row.measurements.find((m) => m.name === name)!.value);
    assert.deepEqual(values("following-block-count").at(-1), 0, "premise: no block follows the last heading, only text");
    assert.deepEqual(values("following-line-count"), [0, 0, 0, 0, 0, 2]);
  });

  it("two lines of text after a heading are enough, one is not, whatever the heading's box covers", () => {
    const { code, found, document } = check("layout/heading-at-page-bottom", fixture("heading-overlapping-box.html"));
    assert.deepEqual([code, found], [1, ["one-line"]]);
    const values = (name: string) => document.evaluations.filter((row) => row.status === "measured")
      .map((row) => row.measurements.find((m) => m.name === name)!.value);
    assert.deepEqual(values("following-block-count"), [0, 0], "premise: by its box, no block follows either heading");
    assert.deepEqual(values("following-line-count"), [2, 1]);
  });

  it("a one-line widow with raised or smaller text on its line is reported", () => {
    const html = fixture("widow-superscript.html");
    const inlines = {
      "sup": "<sup>2</sup>", "sup of normalize.css": '<span style="font-size: 75%; line-height: 0; position: relative; top: -0.5em">2</span>',
      "sub": "<sub>2</sub>", "code": '<code style="font-family: monospace; font-size: 10px">m2</code>',
    };
    for (const [name, inline] of Object.entries(inlines)) {
      const { code, found, document } = check("layout/widow", html.replace("<sup>2</sup>", inline));
      assert.deepEqual([code, found], [1, ["superscript", "plain"]], name);
      assert.deepEqual(document.findings.map((finding) => finding.measurement.value), [1, 1], `${name}: one line on the next page`);
    }
  });

  it("the space between two columns is no word gap, a wide gap inside a column is", () => {
    const html = fixture("inner-columns.html");
    const clean = check("type/excessive-word-spacing", html);
    assert.deepEqual([clean.code, clean.found], [0, []]);
    const gaps = clean.document.evaluations.filter((row) => row.status === "measured").map((row) => row.measurements[0]!.value as number);
    assert.ok(gaps.length >= 2 && Math.max(...gaps) > 1, `premise: both paragraphs were measured: ${gaps.join(", ")}`);
    // "going on" stands alone on its line, because the long word does not fit beside it.
    const wide = check("type/excessive-word-spacing", html.replace(/(<p id="in-columns">)[^<]*/u, "$1going on incomprehensibilities going on incomprehensibilities going on"));
    assert.deepEqual([wide.code, wide.found], [1, ["in-columns"]]);
  });

  it("a page with wide line spacing is not nearly empty, one line and a footer are", () => {
    const html = fixture("line-spacing-pages.html");
    const rule = "layout/orphaned-continuation-page";
    const full = check(rule, html);
    const [second] = full.document.evaluations.filter((row) => row.targetRef.nodeKey === "page:2");
    const value = (name: string) => second!.measurements.find((m) => m.name === name)!.value as number;
    assert.ok(value("net-fill") < 0.5 && value("occupied-height") >= 0.5, `${value("net-fill")} and ${value("occupied-height")}`);
    assert.deepEqual([value("continuation-only"), value("ends-on-page")], [true, true], "premise: only the fill decides");
    assert.deepEqual([full.code, full.document.findings.length], [0, 0]);
    // Seven lines leave one for the second page; the footer stands at its foot and belongs to the paragraph.
    const sparse = check(rule, html.replace(/<br>line 8 of 11.*?<\/p>/u, '<span style="position: absolute; bottom: 0; left: 0; line-height: 14px">footer</span></p>'));
    assert.deepEqual([sparse.code, sparse.document.findings.map((finding) => finding.page)], [1, [2]]);
    // The same with a small chart for the line, whose units are a fiftieth of a pixel.
    const chart = check(rule, html.replace(/<br>line 8 of 11.*?<\/p>/u, '<br><svg width="100" height="20" viewBox="0 0 5000 1000"><text x="200" y="800" style="font-size: 800px; line-height: 1.2">A chart</text></svg><span style="position: absolute; bottom: 0; left: 0; line-height: 14px">footer</span></p>'));
    assert.deepEqual([chart.code, chart.document.findings.map((finding) => finding.page)], [1, [2]]);
  });

  it("an outer viewport cuts the text of an inner SVG that does not clip", () => {
    const html = fixture("nested-svg.html");
    const cut = check("svg/text-overflows-viewport", html);
    assert.equal(cut.code, 1);
    assert.deepEqual(cut.document.findings.map((finding) => finding.severity), ["error"]);
    assert.match(cut.document.findings[0]!.message, /^This text extends \d+\.\d\d px beyond the viewport of an SVG around its own and is not drawn/u);
    // The same legend in a chart that is wide enough, and in one that does not clip either.
    const wide = check("svg/text-overflows-viewport", html.replace('width="200" height="60" viewBox="0 0 200 60"', 'width="300" height="60" viewBox="0 0 300 60"'));
    assert.deepEqual([wide.code, wide.document.coverage["svg/text-overflows-viewport"]?.measured], [0, 2]);
    const open = check("svg/text-overflows-viewport", html.replace("overflow: hidden", "overflow: visible").replace("<p>", '<svg width="99" height="20"><text x="2" y="14" font-size="10">measured</text></svg><p>'));
    assert.deepEqual([open.code, open.document.coverage["svg/text-overflows-viewport"]?.measured], [0, 1]);
  });

  it("an inner viewport cuts its own text", () => {
    const html = fixture("nested-svg-inner-clips.html");
    const cut = check("svg/text-overflows-viewport", html);
    assert.deepEqual([cut.code, cut.document.findings.length], [1, 1]);
    assert.match(cut.document.findings[0]!.message, /beyond the SVG viewport/u);
    const wide = check("svg/text-overflows-viewport", html.replace('x="60" y="30" width="40"', 'x="60" y="30" width="130"'));
    assert.deepEqual([wide.code, wide.document.coverage["svg/text-overflows-viewport"]?.measured], [0, 2]);
  });

  it("an SVG text at the edge of its viewport is an error when letters are cut, not when only the font's space is", () => {
    const rule = "svg/text-overflows-viewport";
    const html = fixture("svg-ink-edge.html");
    const edge = check(rule, html);
    const ids = edge.document.findings.map((finding) => /<svg id="([^"]+)"/u.exec(html.split("\n")[(finding.source?.line ?? 0) - 1] ?? "")?.[1]);
    assert.deepEqual([edge.code, ids, edge.document.coverage[rule]], [1, ["gypsy", "tspan", "spaced"], { ...edge.document.coverage[rule], candidates: 5, measured: 5 }]);
    const [gypsy] = edge.document.findings;
    assert.ok(gypsy!.measurement.value > 0.5 && gypsy!.measurement.value < 3, `the descenders end ${gypsy!.measurement.value} px below the edge`);
    const decided = edge.document.evaluations.find((row) => row.predicate.violated);
    assert.deepEqual(decided!.measurements.map((item) => item.name), ["viewport-overshoot", "ink-overshoot"]);
    // Without the three, nothing is left: every letter prints, and the exit says so.
    const whole = check(rule, html.split("\n").filter((line) => !/id="(?:gypsy|tspan|spaced)"/u.test(line)).join("\n"));
    assert.deepEqual([whole.code, whole.document.coverage[rule]?.measured], [0, 2]);
  });

  it("a label in a tspan or at an angle that is cut at its own end is an error", () => {
    const svg = (id: string, width: number, height: number, text: string) => `<svg id="${id}" width="${width}" height="${height}" style="display: block; overflow: hidden">${text}</svg>`;
    const cut = check("svg/text-overflows-viewport", `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cut labels</title><style>@page { size: 400px 400px; margin: 40px; } body { margin: 0; font-family: serif; }</style></head><body>
${svg("end", 100, 30, '<text x="30" y="20" font-size="14"><tspan>Revenue 2026</tspan></text>')}
${svg("angle", 60, 60, '<text transform="translate(20 20) rotate(45)" font-size="20">Revenue 2026</text>')}
${svg("upright", 30, 60, '<text transform="translate(20 50) rotate(-90)" font-size="14"><tspan>Revenue 2026</tspan></text>')}
${svg("fits", 30, 90, '<text transform="translate(20 85) rotate(-90)" font-size="14"><tspan>Revenue 2026</tspan></text>')}
</body></html>`);
    assert.deepEqual([cut.code, cut.document.findings.length, cut.document.coverage["svg/text-overflows-viewport"]?.measured], [1, 3, 4]);
  });

  it("labels with tight or unkerned letters, in groups and at angles are judged by what is cut", () => {
    const label = (id: string, width: number, height: number, text: string, attrs = "") => `<svg id="${id}" width="${width}" height="${height}" ${attrs} style="display: block; overflow: hidden">${text}</svg>`;
    const judge = (labels: string[]) => {
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Labels</title><style>@page { size: 600px 600px; margin: 40px; } body { margin: 0; font-family: serif; }</style></head><body>\n${labels.join("\n")}\n</body></html>`;
      writeFileSync(join(root, "doc.html"), html);
      const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", "--only", "svg/text-overflows-viewport", "--format", "json", "doc.html"],
        { cwd: root, encoding: "utf8", timeout: 300_000, maxBuffer: 1 << 28 });
      const document = (JSON.parse(run.stdout) as Report).documents[0]!;
      return [run.status, document.findings.map((finding) => /<svg id="([^"]+)"/u.exec(html.split("\n")[(finding.source?.line ?? 0) - 1] ?? "")?.[1]), document.notMeasured.map((item) => item.reason)];
    };
    const icon = '<g transform="translate(40,20)"><svg width="16" height="16" overflow="visible"><circle cx="8" cy="8" r="6"/></svg></g>';
    // Whole: a label and an icon in a shifted group, a turned label whose font box, not its F, leaves at the left,
    // and a turned L with only the empty corner of its box outside.
    assert.deepEqual(judge([
      label("group", 300, 120, `<text x="5" y="15" font-size="12">Title</text>${icon}<g transform="translate(40,60)"><svg width="160" height="40" overflow="visible"><text x="8" y="18" font-size="12">Label</text></svg></g>`),
      label("turned", 80, 60, '<text transform="translate(4.7 50) rotate(-30)" font-size="12">February</text>'),
      label("corner", 40, 80, '<text transform="translate(10 30) rotate(45)" font-size="40">L</text>'),
      label("turned-tspan", 80, 60, '<text transform="translate(4.7 50) rotate(-30)" font-size="12"><tspan>February</tspan></text>'),
    ]), [0, [], []]);
    // Cut, each at its last letter. Negative spacing leaves no space after it; the
    // canvas kerns a long label that the SVG does not, and ends it earlier.
    assert.deepEqual(judge([
      label("tight", 100, 30, '<text x="101" y="20" text-anchor="end" font-size="20" letter-spacing="-4">Total</text>'),
      label("tight-tspan", 100, 30, '<text x="101" y="20" text-anchor="end" font-size="20"><tspan letter-spacing="-4">Total</tspan></text>'),
      label("unkerned", 480, 30, '<text x="483" y="20" text-anchor="end" font-size="14" style="font-kerning: none">Total greenhouse gas emissions of the transport sector, AVERAGE</text>'),
      label("turned", 40, 60, '<text transform="translate(12 50) rotate(-30)" font-size="12">February</text>'),
      label("turned-tspan", 40, 60, '<text transform="translate(12 50) rotate(-30)" font-size="12"><tspan>February</tspan></text>'),
      label("group", 80, 120, '<g transform="translate(40,20) scale(2)"><svg width="160" height="60" overflow="visible"><text x="8" y="18" font-size="12">A long label</text></svg></g>'),
    ]), [1, ["tight", "tight-tspan", "unkerned", "turned", "turned-tspan", "group"], []]);
    // Letters of two sizes at an angle are not drawn, and only a corner of their box lies outside: nobody can tell.
    assert.deepEqual(judge([label("sizes", 120, 60, '<text transform="translate(4.7 50) rotate(-30)" font-size="12">February<tspan dy="-4" font-size="8">2</tspan></text>')]), [4, [], ["env/svg-painted-bounds-unsupported"]]);
    // A viewport that is itself turned has no box on the screen.
    assert.deepEqual(judge([label("angle", 300, 120, '<g transform="translate(80,20) rotate(30)"><svg width="60" height="20"><text x="2" y="14" font-size="12">Label</text></svg></g>')]), [4, [], ["env/svg-viewport-geometry-unsupported"]]);
  });
});
