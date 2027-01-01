import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { launchBrowser, resolveBrowser, type BrowserLike, type PageLike } from "../../src/acquire/browser.ts";
import { cleanupBrowserProfile, closeBrowserBounded } from "../../src/acquire/render-run.ts";
import { checkPage, parseCssColorAlpha, samplePage } from "../../src/api/check-page.ts";
import { formatScreenFailure } from "../../src/api/screen-assert.ts";
import type { StructuralPage } from "../../src/web/types.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missingBrowser = resolveBrowser().path === null;

describe("screen checkPage host-page adapter, live", { skip: optional && missingBrowser && "missing browser" }, () => {
  let browser: BrowserLike | null = null;
  let profile: string | null = null;
  const output = mkdtempSync(join(tmpdir(), "breaklint-screen-check-"));

  before(async () => {
    if (missingBrowser) {
      assert.fail("screen adapter regression requires browser");
    }
    const launched = await launchBrowser(REPO);
    assert.ok(launched.browser, launched.detail);
    browser = launched.browser;
    profile = launched.userDataDir ?? null;
  });
  after(async () => {
    const error = browser ? await closeBrowserBounded(browser) : null;
    assert.equal(error, null);
    assert.equal(cleanupBrowserProfile(profile), null);
  });

  async function open(html: string, width = 640): Promise<PageLike> {
    const page = await browser!.newPage();
    await page.setViewport({ width, height: 400 });
    await page.setContent(`<!doctype html><style>body{margin:0;font:16px sans-serif}</style>${html}`, { waitUntil: "load" });
    return page;
  }
  function hostPage(page: PageLike, width: number, beforeScreenshot?: (page: PageLike) => Promise<void>): StructuralPage {
    // Puppeteer is only the local live harness. This facade is intentionally the smaller
    // published Playwright-compatible structural contract and never gives checkPage lifecycle
    // methods such as goto, setContent, close, or viewport mutation.
    const raw = page as unknown as { screenshot(options?: { fullPage?: boolean }): Promise<Uint8Array>; url(): string };
    return {
      evaluate: page.evaluate.bind(page) as StructuralPage["evaluate"],
      screenshot: async (options) => { if (beforeScreenshot) await beforeScreenshot(page); return raw.screenshot(options); }, url: raw.url.bind(raw), viewportSize: () => ({ width, height: 400 }),
      context: () => ({ browser: () => ({ version: () => "local-live-host" }) }),
    };
  }
  async function inspect(html: string, scenario: string, geometry: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    const page = await open(html);
    try {
      return await checkPage(hostPage(page, 640), {
        trust: "host-controlled-page", networkPolicy: "host-owned", scenario,
        output: { dir: output, screenshot: "viewport" }, geometry, ...extra,
      });
    } finally { await page.close(); }
  }

  it("reports real unexpected horizontal overflow and writes a hashed viewport PNG", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const result = await inspect('<div id="overflow" style="width:1000px;height:30px">wide</div>', "overflow");
    assert.equal(result.ok, true);
    assert.equal(result.report.profileKind, "screen");
    assert.equal(result.report.runVerdict, "findings");
    assert.ok(result.report.findings.some((finding) => finding.ruleId === "web/unexpected-horizontal-overflow"));
    assert.ok(result.report.artifact.relativePath && existsSync(join(output, result.report.artifact.relativePath)));
    assert.ok(result.report.artifact.sha256);
    assert.equal(result.report.scope.url.includes("?"), false);
  });

  it("counts a named horizontal scroll container as an exclusion instead of a finding", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const result = await inspect('<div id="allowed" style="width:300px;overflow-x:auto"><div style="width:1000px">wide but intended</div></div>', "allowed-scroll", { allowedScrollContainers: [{ selector: "#allowed", reason: "data grid" }] });
    assert.equal(result.ok, true);
    assert.equal(result.report.runVerdict, "clean");
    assert.equal(result.report.coverage.allowedScrollContainers[0]?.count, 1);
    assert.ok(result.report.evaluations.some((entry) => entry.reason === "target/allowed-scroll-container"));
  });

  it("excludes only an allowed scroll container's own overflow and its clipping, keeps measuring descendants, and fails closed on html/body", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    // Negative control: an allowed scroll container on body would exempt every paragraph.
    const paragraphs = '<p id="p1">First paragraph.</p><p id="p2">Second paragraph.</p><p id="p3">Third paragraph.</p>';
    for (const [field, selector] of [["allowedScrollContainers", "body"], ["allowedScrollContainers", "html"], ["intentionalOverlays", "body"]] as const) {
      const broad = await inspect(paragraphs, `broad-${field}-${selector}`, { [field]: [{ selector, reason: "too broad" }] });
      assert.equal(broad.ok, false, `${field} ${selector}`);
      assert.equal(broad.report.runVerdict, "insufficient-coverage", `${field} ${selector}`);
      assert.ok(broad.report.events.some((e) => e.kind === "screen-exception-too-broad" && e.detail.includes(selector)), `${field} ${selector}: ${JSON.stringify(broad.report.events)}`);
    }

    // Positive control: inside an allowed <main> scroller, a child that overflows itself and a
    // grandchild cut by a non-allowed clipping box are still defects.
    const scroller = await inspect(
      '<main id="main" style="display:block;width:300px;overflow-x:auto">' +
      '<div id="kid" style="width:200px"><div style="width:500px;height:20px">wide inner content</div></div>' +
      '<div id="clipbox" style="width:150px;overflow:hidden;white-space:nowrap"><div id="cut" style="width:400px">clipped by a non-allowed box</div></div>' +
      "</main>",
      "allowed-main-scroller",
      { allowedScrollContainers: [{ selector: "#main", reason: "page scroller" }] },
    );
    assert.equal(scroller.report.runVerdict, "findings", JSON.stringify(scroller.report.evaluations.filter((e) => e.target.selector.startsWith("#")).map((e) => [e.target.selector, e.ruleId, e.status, e.reason])));
    assert.ok(scroller.report.findings.some((f) => f.ruleId === "web/unexpected-horizontal-overflow" && f.target.selector === "#kid"));
    assert.ok(scroller.report.findings.some((f) => f.ruleId === "web/content-clipped" && f.target.selector === "#cut"));
    // The container's own horizontal overflow stays exempt.
    assert.ok(scroller.report.evaluations.some((e) => e.target.selector === "#main" && e.ruleId === "web/unexpected-horizontal-overflow" && e.status === "excluded" && e.reason === "target/allowed-scroll-container"));
    assert.equal(scroller.report.events.some((e) => e.kind === "screen-exception-too-broad"), false);

    // A legitimate horizontal scroll list stays clean; its items are measured.
    const items = [1, 2, 3, 4, 5, 6].map((n) => `<li id="item-${n}" style="flex:0 0 120px">Item ${n}</li>`).join("");
    const list = await inspect(
      `<ul id="list" style="display:flex;overflow-x:auto;width:300px;margin:0;padding:0;list-style:none">${items}</ul>`,
      "legit-scroll-list",
      { allowedScrollContainers: [{ selector: "#list", reason: "carousel" }] },
    );
    assert.equal(list.report.runVerdict, "clean", JSON.stringify(list.report.evaluations.filter((e) => e.status !== "measured" && e.target.selector.startsWith("#")).map((e) => [e.target.selector, e.ruleId, e.status, e.reason])));
    assert.ok(list.report.evaluations.some((e) => e.target.selector === "#item-1" && e.ruleId === "web/unexpected-horizontal-overflow" && e.status === "measured"));
    // A clipping strip (overflow:hidden carousel): items it cuts or hides are exempt as clipped by it.
    const strip = await inspect(
      `<ul id="list" style="display:flex;overflow:hidden;width:300px;margin:0;padding:0;list-style:none">${items}</ul>`,
      "legit-clipping-strip",
      { allowedScrollContainers: [{ selector: "#list", reason: "carousel" }] },
    );
    assert.equal(strip.report.runVerdict, "clean", JSON.stringify(strip.report.evaluations.filter((e) => e.status !== "measured" && e.target.selector.startsWith("#")).map((e) => [e.target.selector, e.ruleId, e.status, e.reason])));
    for (const id of ["#item-3", "#item-4"]) {
      assert.ok(strip.report.evaluations.some((e) => e.target.selector === id && e.ruleId === "web/content-clipped" && e.status === "excluded" && e.reason === "target/allowed-scroll-container"), id);
      assert.ok(strip.report.evaluations.some((e) => e.target.selector === id && e.ruleId === "web/unexpected-horizontal-overflow" && e.status === "measured"), id);
    }
  });

  it("rejects a selector the browser cannot parse before the first sample, with the option field path, regardless of scope", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const binding = (overrides: Record<string, unknown>) => ({
      sourceBinding: { kind: "host-build-container", root: output, receiptPath: "receipt.json", compiledBuildSelector: 'meta[name="build"]', compiledBuildAttribute: "content", containers: [{ selector: "main", file: "src/Main.tsx" }], ...overrides },
    });
    // Chrome auto-closes "[role=dialog" (valid, matches nothing); these selectors throw a SyntaxError.
    const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
      [{ intentionalOverlays: [{ selector: "[", reason: "modal", scope: "suite" }] }, {}, "geometry.intentionalOverlays[0].selector"],
      [{ allowedScrollContainers: [{ selector: ".grid", reason: "grid" }, { selector: "div:has(", reason: "typo", scope: "suite" }] }, {}, "geometry.allowedScrollContainers[1].selector"],
      [{ intentionalOverlays: [{ selector: "a:nope", reason: "modal" }] }, {}, "geometry.intentionalOverlays[0].selector"],
      [{}, binding({ containers: [{ selector: "main", file: "a.tsx" }, { selector: "section[", file: "b.tsx" }] }), "sourceBinding.containers[1].selector"],
      [{}, binding({ compiledBuildSelector: "meta >" }), "sourceBinding.compiledBuildSelector"],
    ];
    for (const [geometry, extra, field] of cases) {
      const page = await open('<main><p id="only">content</p></main>');
      const calls: string[] = [];
      const host = hostPage(page, 640);
      const counted: StructuralPage = { ...host, evaluate: ((fn: (...args: unknown[]) => unknown, ...args: unknown[]) => { calls.push(String(fn).slice(0, 40)); return host.evaluate(fn, ...args); }) as StructuralPage["evaluate"], screenshot: async () => { calls.push("screenshot"); return host.screenshot(); } };
      try {
        await assert.rejects(
          checkPage(counted, { trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "invalid-selector", output: { dir: output, screenshot: "viewport" }, geometry, ...extra }),
          (error: unknown) => error instanceof TypeError && error.message.includes(field) && /selector/u.test(error.message),
          field,
        );
        // Exactly one browser call (the preflight); no sample and no screenshot were taken.
        assert.equal(calls.length, 1, `${field}: ${JSON.stringify(calls)}`);
      } finally { await page.close(); }
    }
  });

  it("parses the same color table identically in the exported parser and in the in-page sampler, with channels validated per function", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    // [color, expected alpha]: null = unrecognized, fail closed.
    const table: [string, number | null][] = [
      ["transparent", 0], ["rgb(10, 20, 30)", 1], ["rgba(10, 20, 30, 0.4)", 0.4], ["rgb(10 20 30 / 50%)", 0.5], ["rgb(none 20 30)", 1],
      ["rgb(10% 20% 30% / none)", 0], ["hsl(120 40% 50% / 0.25)", 0.25], ["hsl(120deg 40% 50%)", 1], ["hsl(0.5turn, 40%, 50%)", 1],
      ["hwb(200 10% 20%)", 1], ["hwb(3rad 10% 20% / .5)", 0.5], ["lab(55% 20 -30 / 80%)", 0.8], ["lch(55% 40 240deg)", 1],
      ["oklab(0.6 0.1 -0.1 / 0)", 0], ["oklch(0.7 0.15 1turn / 0.75)", 0.75], ["color(srgb 0.2 0.4 0.6)", 1], ["color(display-p3 1 50% 0 / 50%)", 0.5],
      // Angles are hues: never an RGB, Lab, color() or saturation/lightness channel.
      ["rgb(10deg 20 30)", null], ["rgb(10, 20deg, 30)", null], ["rgba(10 20 30turn / 1)", null], ["hsl(120 40deg 50%)", null],
      ["hwb(200 10% 20rad)", null], ["lab(50% 20deg 0)", null], ["oklab(0.5 0.1 1grad)", null], ["lch(55deg 40 240)", null],
      ["oklch(0.7 1turn 180)", null], ["color(srgb 1deg 0 0)", null],
      // Legacy comma syntax has no `none`; legacy hsl needs percentages.
      ["rgb(none, 20, 30)", null], ["hsl(120, 40, 50)", null],
      ["url(#grad)", null], ["rgb(foo bar baz)", null], ["oklch(0.7 0.15 180 / 1.5)", null], ["rgb(255, 0, 0, )", null],
    ];
    const page = await open("<p>colors</p>");
    try {
      const sampled = await samplePage(hostPage(page, 640), { maxTargets: 10, allowed: [], overlays: [], containers: [], fullPage: false, siblingOverlap: false, colorProbe: table.map(([color]) => color) });
      const inPage = sampled.colorProbe ?? [];
      const exported = table.map(([color]) => parseCssColorAlpha(color));
      assert.deepEqual(inPage, exported, "in-page and exported parser disagree");
      assert.deepEqual(exported, table.map(([, expected]) => expected), JSON.stringify(table.map(([color], i) => [color, exported[i]])));
    } finally { await page.close(); }
  });

  it("measures small text in a display:contents wrapper by its text and exempts only links inside running text from small-touch-target", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const res = await inspect(
      '<p>Normal text <span id="contents" style="display:contents;font-size:8px">tiny text without a box of its own</span> continues.</p>' +
      '<nav><ul style="margin:0"><li><a id="nav-link" href="#home" style="font-size:12px">Home</a></li><li><a id="nav-link-2" href="#about" style="font-size:12px">About</a></li></ul></nav>' +
      '<div>Running text in a div with <a id="div-link" href="#more" style="font-size:14px">an inline link</a> inside it.</div>' +
      '<p>Running prose with <a id="prose-link" href="#a" style="font-size:14px">inline link</a> inside paragraph.</p>',
      "small-rules-context",
      { rules: { smallText: { minFontSizePx: 12 }, smallTouchTarget: { minSizePx: 24 } } },
    );
    const marked = JSON.stringify(res.report.evaluations.filter((e) => e.target.selector.startsWith("#") && (e.ruleId === "web/small-text" || e.ruleId === "web/small-touch-target")).map((e) => [e.target.selector, e.ruleId, e.status, e.reason, e.measurements[0]?.value]));
    assert.ok(res.report.findings.some((f) => f.ruleId === "web/small-text" && f.target.selector === "#contents" && f.measurement.value === 8), marked);
    // A link that is the only text of its list item is navigation, not running text: measured.
    assert.ok(res.report.findings.some((f) => f.ruleId === "web/small-touch-target" && f.target.selector === "#nav-link"), marked);
    // Inline links surrounded by running text are exempt whatever the container tag.
    for (const id of ["#div-link", "#prose-link"]) assert.equal(res.report.findings.some((f) => f.ruleId === "web/small-touch-target" && f.target.selector === id), false, `${id} ${marked}`);

    // A row of inline links without list items is navigation too: the other links' text is not
    // running text, so every link in it is measured (as in 0.11.0).
    const nav = await inspect(
      '<nav><a id="row-1" href="#a" style="font-size:10px">Home</a> <a id="row-2" href="#b" style="font-size:10px">About</a></nav>' +
      '<div><a id="bar-1" href="#c" style="font-size:10px">Home</a><a id="bar-2" href="#d" style="font-size:10px">About</a><a id="bar-3" href="#e" style="font-size:10px">Blog</a></div>' +
      '<div><button id="row-btn" style="font-size:10px;padding:0">Menu</button> <a id="btn-link" href="#f" style="font-size:10px">Help</a></div>',
      "small-touch-inline-nav",
      { rules: { smallTouchTarget: { minSizePx: 24 } } },
    );
    const navMarked = JSON.stringify(nav.report.evaluations.filter((e) => e.target.selector.startsWith("#") && e.ruleId === "web/small-touch-target").map((e) => [e.target.selector, e.status, e.measurements[0]?.value]));
    for (const id of ["#row-1", "#row-2", "#bar-1", "#bar-2", "#bar-3", "#btn-link"]) assert.ok(nav.report.findings.some((f) => f.ruleId === "web/small-touch-target" && f.target.selector === id), `${id} ${navMarked}`);

    // Separators between links (|, ›, ·) are not running text: a pipe row, a breadcrumb (whose
    // plain current-page item sits in a navigation landmark) and a footer link row are measured;
    // two links inside a sentence stay exempt.
    const rows = await inspect(
      '<nav><a id="pipe-1" href="#a" style="font-size:10px">Home</a> | <a id="pipe-2" href="#b" style="font-size:10px">About</a></nav>' +
      '<nav><a id="crumb-1" href="#c" style="font-size:10px">Home</a> \u203a <a id="crumb-2" href="#d" style="font-size:10px">Docs</a> \u203a <span>Page</span></nav>' +
      '<footer><a id="foot-1" href="#e" style="font-size:10px">Impressum</a> \u00b7 <a id="foot-2" href="#f" style="font-size:10px">Datenschutz</a></footer>' +
      '<p>See <a id="sent-1" href="#g" style="font-size:10px">docs</a> and <a id="sent-2" href="#h" style="font-size:10px">faq</a>.</p>',
      "small-touch-separator-rows",
      { rules: { smallTouchTarget: true } },
    );
    const rowsMarked = JSON.stringify(rows.report.evaluations.filter((e) => e.target.selector.startsWith("#") && e.ruleId === "web/small-touch-target").map((e) => [e.target.selector, e.status, e.measurements[0]?.value]));
    for (const id of ["#pipe-1", "#pipe-2", "#crumb-1", "#crumb-2", "#foot-1", "#foot-2"]) assert.ok(rows.report.findings.some((f) => f.ruleId === "web/small-touch-target" && f.severity === "warn" && f.target.selector === id), `${id} ${rowsMarked}`);
    for (const id of ["#sent-1", "#sent-2"]) assert.equal(rows.report.evaluations.some((e) => e.ruleId === "web/small-touch-target" && e.target.selector === id), false, `${id} ${rowsMarked}`);
  });

  it("binds verified-container-only only to the output id the opened page renders, before and after capture", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const digest = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");
    const canonical = (files: Record<string, { sha256: string; byteLength: number; role: string }>): string =>
      JSON.stringify(Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([file, entry]) => [file, entry.sha256, entry.byteLength, entry.role]));
    const root = mkdtempSync(join(tmpdir(), "breaklint-output-binding-"));
    for (const dir of ["src", "dist", ".breaklint"]) mkdirSync(join(root, dir), { recursive: true });
    const write = (path: string, text: string): { sha256: string; byteLength: number } => { const bytes = Buffer.from(text); writeFileSync(join(root, path), bytes); return { sha256: digest(bytes), byteLength: bytes.length }; };
    const sources = { "src/Main.tsx": { ...write("src/Main.tsx", "export const Main = () => null;\n"), role: "source" } };
    const sourceId = digest(canonical(sources));
    writeFileSync(join(root, ".breaklint/source.json"), JSON.stringify({ schemaVersion: 1, buildId: sourceId, files: sources, filesSha256: sourceId }));
    const outputs = {
      "dist/BUILD_MARKER": { ...write("dist/BUILD_MARKER", "out-A\n"), role: "build-output" },
      "dist/index.html": { ...write("dist/index.html", "<!doctype html><main></main>"), role: "build-output" },
    };
    writeFileSync(join(root, ".breaklint/output.json"), JSON.stringify({ schemaVersion: 2, sourceBuildId: sourceId, buildId: "out-A", buildMarkerPath: "dist/BUILD_MARKER", files: outputs, filesSha256: digest(canonical(outputs)) }));
    const sourceBinding = (extra: Record<string, unknown>) => ({ sourceBinding: {
      kind: "host-build-container", root, receiptPath: ".breaklint/source.json", buildOutputReceiptPath: ".breaklint/output.json",
      compiledBuildSelector: 'meta[name="build"]', compiledBuildAttribute: "content", containers: [{ selector: "main", file: "src/Main.tsx" }], ...extra,
    } });
    const pageFor = (outputId: string) => `<meta name="build" content="${sourceId}" data-output="${outputId}"><main><p id="bound">bound content</p></main>`;
    const sourceOf = (result: Awaited<ReturnType<typeof checkPage>>) => result.report.evaluations.filter((e) => e.target.selector === "#bound");

    // Positive: the page renders the output id of the verified output receipt.
    const bound = await inspect(pageFor("out-A"), "output-bound", {}, sourceBinding({ compiledOutputAttribute: "data-output" }));
    assert.equal(bound.report.runVerdict, "clean", JSON.stringify(bound.report.events));
    assert.ok(sourceOf(bound).length > 0 && sourceOf(bound).every((e) => e.source.status === "verified-container-only" && e.source.file === "src/Main.tsx" && e.evidenceBound === true), JSON.stringify(sourceOf(bound).map((e) => [e.source, e.evidenceBound])));

    // Counterproof: same source id, but the opened page is another output.
    const other = await inspect(pageFor("out-B"), "output-mismatch", {}, sourceBinding({ compiledOutputAttribute: "data-output" }));
    assert.ok(sourceOf(other).every((e) => e.source.status === "declared" && e.source.file === null && e.evidenceBound === false), JSON.stringify(sourceOf(other).map((e) => [e.source, e.evidenceBound])));
    assert.ok(other.report.events.some((e) => e.kind === "source-binding-unavailable" && /output id/u.test(e.detail)), JSON.stringify(other.report.events));

    // Without a rendered output id there is nothing that ties the output receipt to this page.
    const unobserved = await inspect(pageFor("out-B"), "output-unobserved", {}, sourceBinding({}));
    assert.ok(sourceOf(unobserved).every((e) => e.source.status === "declared" && e.evidenceBound === false), JSON.stringify(sourceOf(unobserved).map((e) => [e.source, e.evidenceBound])));
  });

  it("finds visible content cut by an overflow:hidden rectangle", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const result = await inspect('<div id="clip" style="width:200px;overflow:hidden"><div id="cut" style="width:500px">clipped text</div></div>', "clipping");
    assert.equal(result.ok, true);
    assert.equal(result.report.runVerdict, "findings");
    assert.ok(result.report.findings.some((finding) => finding.ruleId === "web/content-clipped"));
  });

  it("does not bind transparent paint and finds own direct text clipping unless it is named allowed scrolling", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const transparentText = await inspect('<div style="-webkit-text-fill-color:transparent"><span id="target">hidden text</span></div>', "transparent-text-fill");
    assert.equal(transparentText.ok, false);
    assert.ok(transparentText.report.evaluations.some((entry) => entry.target.selector === "#target" && entry.status === "not-measured" && entry.reason === "evidence/target-not-visible"));

    const transparentSvg = await inspect('<svg><text id="svg-target" x="10" y="20" fill="black" fill-opacity="0" stroke="black" stroke-opacity="0">hidden svg</text></svg>', "transparent-svg-paint");
    assert.equal(transparentSvg.ok, false);
    assert.ok(transparentSvg.report.evaluations.some((entry) => entry.target.selector === "#svg-target" && entry.status === "not-measured" && entry.reason === "evidence/target-not-visible"));

    const ownClip = '<div id="target" style="width:180px;height:20px;line-height:20px;overflow:hidden;white-space:pre-wrap">one\ntwo\nthree</div>';
    const clipped = await inspect(ownClip, "own-direct-text-clipped");
    assert.equal(clipped.ok, true);
    assert.ok(clipped.report.findings.some((finding) => finding.ruleId === "web/content-clipped" && finding.target.selector === "#target"));

    const allowed = await inspect(ownClip, "own-direct-text-allowed", { allowedScrollContainers: [{ selector: "#target", reason: "intentional compact scroller" }] });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.report.runVerdict, "clean");
    assert.ok(allowed.report.evaluations.some((entry) => entry.target.selector === "#target" && entry.ruleId === "web/content-clipped" && entry.reason === "target/allowed-scroll-container"));
  });

  it("measures semi-transparent opacity, filter, backdrop-filter, and CSS Color 4, excludes effectively invisible targets, and keeps clip-path fail-closed", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const okResult = await inspect(
      '<div id="faded" style="opacity:.5;filter:drop-shadow(0 2px 4px rgba(0,0,0,.2));backdrop-filter:blur(4px);color:oklch(0.45 0.12 240 / 0.85);background:color(display-p3 0.9 0.95 1 / 80%)">modern paint geometry</div>',
      "modern-paint-v2",
    );
    assert.equal(okResult.ok, true, JSON.stringify(okResult.report.evaluations.filter((e) => e.status === "not-measured")));
    assert.equal(okResult.report.schemaVersion, 2);
    assert.equal(okResult.report.runVerdict, "clean");

    // opacity: 0 (or filter: opacity(0), multiplied along the ancestor chain) is not visible: the
    // target is excluded, never a coverage gap, and never binds a finding.
    const zeroOpacity = await inspect('<div id="invisible" style="opacity:0">invisible text</div>', "opacity-zero");
    assert.equal(zeroOpacity.ok, true);
    assert.equal(zeroOpacity.report.runVerdict, "clean");
    assert.ok(zeroOpacity.report.evaluations.filter((entry) => entry.target.selector === "#invisible").every((entry) => entry.status === "excluded" && entry.reason === "target/not-visible" && entry.evidenceBound === false));

    const filteredChain = await inspect(
      '<div style="opacity:.5"><div style="filter:blur(1px) opacity(0%)"><div id="deep-invisible" style="width:100px;overflow:hidden;white-space:nowrap">invisible clipped text far wider than its box</div></div></div>' +
      '<div id="half-filter" style="filter:opacity(.5);width:100px;overflow:hidden;white-space:nowrap">half visible clipped text far wider than its box</div>',
      "filter-opacity-chain",
    );
    assert.ok(filteredChain.report.evaluations.filter((entry) => entry.target.selector === "#deep-invisible").every((entry) => entry.status === "excluded" && entry.reason === "target/not-visible"));
    assert.equal(filteredChain.report.findings.some((f) => f.target.selector === "#deep-invisible"), false);
    // Positive control: half opacity through filter stays measured, its defect is found.
    assert.ok(filteredChain.report.findings.some((f) => f.target.selector === "#half-filter" && f.ruleId === "web/content-clipped"));

    const clipPath = await inspect('<div id="clipped-shape" style="clip-path:inset(10px)">clipped shape</div>', "clip-path-control");
    assert.equal(clipPath.ok, false);
    assert.equal(clipPath.report.runVerdict, "insufficient-coverage");
    assert.ok(clipPath.report.evaluations.some((entry) => entry.target.selector === "#clipped-shape" && entry.status === "not-measured" && entry.reason === "evidence/paint-unsupported"));
  });

  it("ignores renderer-only empty style serialization, stabilizes transient first-frame layout shifts, and reports structured post-capture drift details", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const cleanPage = await open('<input id="probe" value="query"><div id="target">stable target</div>');
    try {
      const clean = await checkPage(hostPage(cleanPage, 640, async (rawPage) => {
        await rawPage.evaluate(() => document.querySelector("#probe")?.setAttribute("style", ""));
      }), { trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "renderer-empty-style", output: { dir: output, screenshot: "viewport" } });
      assert.equal(clean.ok, true);
      assert.equal(clean.report.capture.drifted, false);
      assert.equal(clean.report.capture.stabilized, true);
    } finally { await cleanPage.close(); }

    // Transient shift on frame 1 settles on frame 2 within stabilizationTimeoutMs.
    const transientPage = await open('<div id="settling" style="width:100px">settling</div><script>requestAnimationFrame(() => { const el = document.getElementById("settling"); if (el) el.style.width = "160px"; });</script>');
    try {
      const settled = await checkPage(hostPage(transientPage, 640), {
        trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "transient-stabilization",
        output: { dir: output, screenshot: "viewport" }, geometry: { stabilizationTimeoutMs: 1_500 },
      });
      assert.equal(settled.ok, true);
      assert.equal(settled.report.capture.stabilized, true);
      assert.equal(settled.report.capture.drifted, false);
      assert.deepEqual(settled.report.capture.driftDetails, []);
    } finally { await transientPage.close(); }

    const changedPage = await open('<div id="target" style="width:100px">layout target</div>');
    try {
      const changed = await checkPage(hostPage(changedPage, 640, async (rawPage) => {
        await rawPage.evaluate(() => { const target = document.querySelector<HTMLElement>("#target"); if (target) target.style.width = "200px"; });
      }), { trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "renderer-real-geometry-change", output: { dir: output, screenshot: "viewport" } });
      assert.equal(changed.ok, false);
      assert.equal(changed.report.runVerdict, "insufficient-coverage");
      assert.equal(changed.report.capture.drifted, true);
      assert.ok(changed.report.capture.driftDetails?.some((d) => d.phase === "post-screenshot" && d.field === "box" && d.selector === "#target"));
      assert.ok(changed.report.infrastructure.some((entry) => entry.kind === "screen-capture-drift" && entry.detail.includes("#target")));
    } finally { await changedPage.close(); }

    const textChangedPage = await open('<div id="target">first</div>');
    try {
      const textChanged = await checkPage(hostPage(textChangedPage, 640, async (rawPage) => {
        await rawPage.evaluate(() => { const target = document.querySelector("#target"); if (target) target.textContent = "other"; });
      }), { trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "renderer-same-length-text-change", output: { dir: output, screenshot: "viewport" } });
      assert.equal(textChanged.ok, false);
      assert.equal(textChanged.report.capture.drifted, true);
      assert.ok(textChanged.report.capture.driftDetails?.some((d) => d.phase === "post-screenshot" && d.field === "text" && d.selector === "#target"));
    } finally { await textChangedPage.close(); }

    const hidden = await inspect('<style>html,body,body *{display:none}</style><div>unobservable</div>', "nothing-measured");
    assert.equal(hidden.ok, false);
    assert.equal(hidden.report.runVerdict, "insufficient-coverage");
    assert.equal(hidden.report.coverage.measured, 0);
  });

  it("never publishes a digest of page text: text drift records lengths only and capture digests are keyed per run", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const first = "Balance: 1234.56 EUR";
    const second = "Balance: 1299.00 EUR";
    assert.equal(first.length, second.length);
    const page = await open(`<p id="bal">${first}</p>`);
    try {
      const result = await checkPage(hostPage(page, 640, async (rawPage) => {
        await rawPage.evaluate((text) => { const target = document.querySelector("#bal"); if (target) target.textContent = text; }, second);
      }), { trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "text-drift-privacy", output: { dir: output, screenshot: "viewport" } });
      const detail = result.report.capture.driftDetails?.find((d) => d.field === "text" && d.selector === "#bal");
      assert.deepEqual(detail && { before: detail.before, after: detail.after }, { before: first.length, after: second.length });
      const json = JSON.stringify(result.report);
      for (const text of [first, second]) {
        const digest = createHash("sha256").update(text).digest("hex");
        assert.equal(json.includes(digest), false, `sha256 of ${JSON.stringify(text)} in the public report`);
        assert.equal(json.includes(digest.slice(0, 12)), false, `sha256 prefix of ${JSON.stringify(text)} in the public report`);
      }
    } finally { await page.close(); }

    // The same static page twice: equal within a run, unlinkable across runs.
    const runA = await inspect('<p id="static">Balance: 1234.56 EUR</p>', "keyed-capture-a");
    const runB = await inspect('<p id="static">Balance: 1234.56 EUR</p>', "keyed-capture-a");
    assert.equal(runA.report.capture.before, runA.report.capture.stable);
    assert.equal(runA.report.capture.stable, runA.report.capture.after);
    assert.notEqual(runA.report.capture.stable, runB.report.capture.stable);
  });

  it("keeps an active animation observable but unbound and not successful", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const result = await inspect('<style>@keyframes pulse{from{opacity:1}to{opacity:.99}}</style><div id="moving" style="animation:pulse 5s infinite">same geometry</div>', "animation");
    assert.equal(result.ok, false);
    assert.equal(result.report.runVerdict, "insufficient-coverage");
    assert.ok(result.report.evaluations.some((entry) => entry.status === "not-measured" && entry.evidenceBound === false));
  });

  it("detects web/sibling-overlap and web/svg-text-overflows-viewport without false positives on normal siblings or SVG shapes", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const overlap = await inspect(
      '<div style="position:relative"><p id="first" style="margin:0;height:30px">First line</p><p id="second" style="margin:-18px 0 0;height:30px">Overlapping sibling</p></div>' +
      '<div style="width:240px;line-height:22px"><code id="wrap-a">Wrapped inline code spanning across the first line into line two</code> <bdi id="wrap-b">followed immediately by wrapped inline bdi text continuing onto line three</bdi></div>' +
      '<div style="width:300px;line-height:22px"><span id="inline-hit-a">Alpha inline</span><span id="inline-hit-b" style="margin-left:-36px">Overlap inline</span></div>' +
      '<svg width="100" height="40"><rect x="0" y="0" width="100" height="40" fill="#eee"/><rect x="10" y="5" width="80" height="30" fill="#ddd"/><text id="svg-over" x="70" y="24" font-size="20">WayTooWideLabel</text></svg>',
      "sibling-and-svg-overflow",
      { rules: { siblingOverlap: true } },
    );
    assert.equal(overlap.ok, true);
    assert.equal(overlap.report.runVerdict, "findings");
    assert.ok(overlap.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.selector === "#second" && f.severity === "warn"));
    assert.ok(overlap.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.selector === "#inline-hit-b" && f.severity === "warn"));
    // Multi-line wrapped inline siblings share a line vertically in getBoundingClientRect()
    // without overlapping in getClientRects() and must never produce a false positive.
    assert.equal(overlap.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && (f.target.selector === "#wrap-a" || f.target.selector === "#wrap-b")), false);
    assert.ok(overlap.report.findings.some((f) => f.ruleId === "web/svg-text-overflows-viewport" && f.target.selector === "#svg-over" && f.severity === "error"));
    // Overlapping SVG <rect> shapes must never trigger web/sibling-overlap.
    assert.equal(overlap.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.tag === "rect"), false);
  });

  it("keeps web/sibling-overlap opt-in: off by default and out of the stability digest, on for image cards and real absolute collisions, gated by failOn", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const badge = '<div style="position:relative;width:200px"><img id="photo" alt="product" width="200" height="100" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22100%22/%3E"><span id="badge" style="position:absolute;top:8px;right:8px;background:#fff">NEW</span></div>';

    // Default: the rule is not enabled, produces no evaluation, and the badge page is clean.
    const off = await inspect(badge, "sibling-overlap-default-off");
    assert.equal(off.report.runVerdict, "clean", JSON.stringify(off.report.findings));
    assert.equal(off.report.rulesEnabled?.includes("web/sibling-overlap"), false);
    assert.equal(off.report.evaluations.some((e) => e.ruleId === "web/sibling-overlap"), false);

    // Opt-in: no blanket position:absolute exclusion, the real overlap is visible as a warning ...
    const on = await inspect(badge, "sibling-overlap-opt-in-badge", { rules: { siblingOverlap: true } });
    assert.equal(on.report.rulesEnabled?.includes("web/sibling-overlap"), true);
    assert.equal(on.report.runVerdict, "findings");
    assert.ok(on.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.selector === "#badge" && f.severity === "warn"));
    // ... failOn "error" keeps the warning in the report without failing the run ...
    const gated = await inspect(badge, "sibling-overlap-fail-on-error", { rules: { siblingOverlap: true } }, { failOn: "error" });
    assert.equal(gated.ok, true);
    assert.equal(gated.report.runVerdict, "clean");
    assert.equal(gated.report.exitCode, 0);
    assert.ok(gated.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.selector === "#badge"));
    // ... and a named intentional overlay is the way to accept the badge.
    const named = await inspect(badge, "sibling-overlap-named-badge", { rules: { siblingOverlap: true }, intentionalOverlays: [{ selector: "#badge", reason: "product badge" }] });
    assert.equal(named.report.runVerdict, "clean", JSON.stringify(named.report.findings));

    // Image cards: wrappers whose only content is a replaced descendant still count as content.
    const cards = await inspect(
      '<div style="display:flex;width:400px">' +
      '<div id="card-a" style="width:150px"><img alt="first" width="150" height="80" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22150%22 height=%2280%22/%3E"></div>' +
      '<div id="card-b" style="width:150px;margin-left:-40px"><img alt="second" width="150" height="80" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22150%22 height=%2280%22/%3E"></div></div>',
      "sibling-overlap-image-cards", { rules: { siblingOverlap: true } },
    );
    assert.ok(cards.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.selector === "#card-b"), JSON.stringify(cards.report.evaluations.filter((e) => e.ruleId === "web/sibling-overlap" && e.target.selector.startsWith("#card"))));

    // A real collision of two absolutely positioned text blocks stays a finding.
    const collision = await inspect(
      '<div style="position:relative;height:80px;width:300px"><p id="abs-a" style="position:absolute;top:0;left:0;margin:0;height:30px">Heading text</p><p id="abs-b" style="position:absolute;top:12px;left:0;margin:0;height:30px">Colliding text</p></div>',
      "sibling-overlap-absolute-collision", { rules: { siblingOverlap: true } },
    );
    assert.ok(collision.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.selector === "#abs-b"));

    // Overlap eligibility that flips every frame without any geometry change: without the opt-in
    // the sibling fields are not part of the stability digest, so the capture is stable and clean.
    const flipping = '<div style="width:300px"><p id="flip-a" style="margin:0;height:30px">First line</p><p id="flip-b" style="margin:-18px 0 0;height:30px">Second line</p></div>' +
      '<script>let flip = false; (function tick() { flip = !flip; document.getElementById("flip-b").style.pointerEvents = flip ? "none" : "auto"; requestAnimationFrame(tick); })();</script>';
    const quiet = await inspect(flipping, "sibling-overlap-flipping-off");
    assert.equal(quiet.report.capture.stabilized, true);
    assert.equal(quiet.report.capture.drifted, false);
    assert.equal(quiet.report.runVerdict, "clean", JSON.stringify(quiet.report.infrastructure));
  });

  it("excludes content that is not rendered (closed details, content-visibility) as target/not-rendered without swallowing visible defects", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const clippedBody = (id: string): string => `<div id="${id}" style="width:100px;overflow:hidden;white-space:nowrap">hidden body text that is far wider than its box</div>`;
    const notRendered = (report: { evaluations: { target: { selector: string }; status: string; reason: string | null }[] }, selector: string): boolean =>
      report.evaluations.filter((e) => e.target.selector === selector).every((e) => e.status === "excluded" && e.reason === "target/not-rendered");

    // Closed <details>: the body is not rendered, the first direct <summary> stays measured.
    const closed = await inspect(`<details id="closed"><summary id="closed-summary">More</summary>${clippedBody("closed-body")}</details>`, "details-closed");
    assert.equal(closed.report.runVerdict, "clean", JSON.stringify(closed.report.findings));
    assert.ok(notRendered(closed.report, "#closed-body"));
    assert.ok(closed.report.evaluations.some((e) => e.target.selector === "#closed-summary" && e.status === "measured"));

    // Open <details> with the same defect: findings.
    const opened = await inspect(`<details open><summary>More</summary>${clippedBody("open-body")}</details>`, "details-open");
    assert.equal(opened.report.runVerdict, "findings");
    assert.ok(opened.report.findings.some((f) => f.target.selector === "#open-body"));

    // Nested: open outer / closed inner keeps the inner summary measured and hides the inner body;
    // closed outer hides an open inner details entirely.
    const nested = await inspect(
      `<details open><summary>Outer</summary><details id="inner-closed"><summary id="inner-summary">Inner</summary>${clippedBody("inner-body")}</details></details>` +
      `<details><summary>Closed outer</summary><details open><summary id="hidden-summary">Inner open</summary>${clippedBody("deep-body")}</details></details>`,
      "details-nested",
    );
    assert.equal(nested.report.runVerdict, "clean", JSON.stringify(nested.report.findings));
    assert.ok(nested.report.evaluations.some((e) => e.target.selector === "#inner-summary" && e.status === "measured"));
    for (const selector of ["#inner-body", "#hidden-summary", "#deep-body"]) assert.ok(notRendered(nested.report, selector), selector);

    // content-visibility: hidden skips the element's contents, not the element itself.
    const cvHidden = await inspect(`<div id="cv-host" style="content-visibility:hidden;width:300px;height:40px">${clippedBody("cv-body")}</div>`, "content-visibility-hidden");
    assert.equal(cvHidden.report.runVerdict, "clean", JSON.stringify(cvHidden.report.findings));
    assert.ok(notRendered(cvHidden.report, "#cv-body"));
    assert.ok(cvHidden.report.evaluations.some((e) => e.target.selector === "#cv-host" && e.status === "measured"));

    // display: contents is no reason to exclude: its child's defect is still found.
    const contents = await inspect(`<div style="display:contents">${clippedBody("contents-child")}</div>`, "display-contents");
    assert.equal(contents.report.runVerdict, "findings");
    assert.ok(contents.report.findings.some((f) => f.target.selector === "#contents-child"));

    // Positive control: a visible defect in the closed details' own summary is not swallowed.
    const summaryDefect = await inspect(`<details><summary id="long-summary" style="width:100px;overflow:hidden;white-space:nowrap">a summary line far wider than its box</summary>${clippedBody("quiet-body")}</details>`, "details-summary-defect");
    assert.equal(summaryDefect.report.runVerdict, "findings");
    assert.ok(summaryDefect.report.findings.some((f) => f.target.selector === "#long-summary"));

    // content-visibility: auto far below the fold is not painted into a full-page capture.
    const page = await open(`<div style="height:2000px">spacer</div><section id="cv-auto" style="content-visibility:auto;contain-intrinsic-size:auto 200px">${clippedBody("cv-auto-body")}</section>`);
    try {
      const full = await checkPage(hostPage(page, 640), { trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "content-visibility-auto-full-page", output: { dir: output, screenshot: "full-page" } });
      assert.equal(full.report.runVerdict, "clean", JSON.stringify(full.report.findings));
      assert.ok(notRendered(full.report, "#cv-auto-body"));
      assert.ok(full.report.evaluations.some((e) => e.target.selector === "#cv-auto" && e.status === "measured"));
    } finally { await page.close(); }
  });

  it("measures SVG text against its clipping SVG viewport, once per defect, and declines overflow:visible", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    type Report = Awaited<ReturnType<typeof inspect>>["report"];
    const svgFinding = (report: Report, selector: string) => report.findings.find((f) => f.ruleId === "web/svg-text-overflows-viewport" && f.target.selector === selector);
    const clipFinding = (report: Report, selector: string) => report.findings.find((f) => f.ruleId === "web/content-clipped" && f.target.selector === selector);
    const mono = 'font-family="monospace" font-size="16"';

    const result = await inspect(
      // Default overflow:hidden SVG, label partly outside: one defect, one finding.
      '<div><svg width="100" height="40"><text id="partly" x="70" y="24" font-size="20">WayTooWideLabel</text></svg></div>' +
      // Label completely outside the SVG viewport but inside the page.
      '<div><svg width="100" height="40"><text id="outside" x="150" y="20" font-size="16">Gone</text></svg></div>' +
      // Border and padding: the viewport is the content box; text in the padding is cut.
      `<div><svg width="100" height="40" style="padding:10px;border:5px solid #888"><text id="padded" x="80" y="20" ${mono}>ABC</text></svg></div>` +
      // Up-scaled viewBox: fits inside, measured in CSS pixels.
      '<div><svg width="400" height="80" viewBox="0 0 100 20"><text id="scaled-fits" x="2" y="12" font-size="8">Readable heading</text></svg></div>' +
      '<div><svg width="400" height="80" viewBox="0 0 100 20"><text id="scaled-cut" x="60" y="12" font-size="8">Readable heading</text></svg></div>' +
      // Nested SVG: its own x/y/width/height viewport clips.
      '<div><svg width="200" height="100" viewBox="0 0 100 50"><svg x="10" y="10" width="40" height="20"><text id="nested" x="20" y="15" font-size="10">NESTED</text></svg></svg></div>',
      "svg-text-viewport",
    );
    const r = result.report;
    assert.ok(svgFinding(r, "#partly"));
    assert.equal(clipFinding(r, "#partly"), undefined, "the same defect must not also be reported as web/content-clipped");
    assert.ok(svgFinding(r, "#outside"), JSON.stringify(r.evaluations.filter((e) => e.target.selector === "#outside")));
    assert.ok(svgFinding(r, "#padded"), JSON.stringify(r.evaluations.filter((e) => e.target.selector === "#padded")));
    assert.equal(svgFinding(r, "#scaled-fits"), undefined);
    assert.ok(Number(svgFinding(r, "#scaled-cut")?.measurement.value) > 20, "overflow is reported in CSS pixels of the scaled viewport");
    assert.ok(svgFinding(r, "#nested"), JSON.stringify(r.evaluations.filter((e) => e.target.selector === "#nested")));
    for (const selector of ["#partly", "#outside", "#padded", "#scaled-cut", "#nested"]) assert.equal(clipFinding(r, selector), undefined, selector);

    // Shapes and images cut by the SVG viewport are drawing, not clipped content: web/content-clipped
    // reports them as not applicable instead of a silent measured 0; a shape inside the viewport
    // stays measured.
    const shapes = await inspect(
      '<div><svg width="100" height="40"><rect id="rect-cut" x="50" y="0" width="200" height="20" fill="red"/><rect id="rect-in" x="0" y="0" width="20" height="20" fill="blue"/></svg></div>' +
      '<div><svg width="100" height="40"><image id="image-cut" x="50" y="0" width="200" height="30" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2210%22 height=%2210%22%3E%3Crect width=%2210%22 height=%2210%22/%3E%3C/svg%3E"/></svg></div>',
      "svg-shape-viewport",
    );
    const clipEvaluation = (selector: string) => shapes.report.evaluations.find((e) => e.ruleId === "web/content-clipped" && e.target.selector === selector);
    for (const selector of ["#rect-cut", "#image-cut"]) {
      const evaluation = clipEvaluation(selector);
      assert.deepEqual([evaluation?.status, evaluation?.reason], ["excluded", "rule/target-not-applicable"], `${selector} ${JSON.stringify(evaluation)}`);
    }
    assert.deepEqual([clipEvaluation("#rect-in")?.status, clipEvaluation("#rect-in")?.measurements[0]?.value], ["measured", 0]);
    assert.equal(shapes.report.findings.length, 0, JSON.stringify(shapes.report.findings));

    // overflow:visible draws the text: the SVG rule does not apply, an outer HTML clip still does.
    const visible = await inspect(
      '<div><svg width="100" height="40" style="overflow:visible"><text id="drawn" x="70" y="24" font-size="20">WayTooWideLabel</text></svg></div>' +
      '<div style="width:120px;overflow:hidden"><svg width="100" height="40" style="overflow:visible"><text id="html-cut" x="70" y="24" font-size="20">WayTooWideLabel</text></svg></div>',
      "svg-text-overflow-visible",
    );
    const v = visible.report;
    assert.ok(v.evaluations.some((e) => e.ruleId === "web/svg-text-overflows-viewport" && e.target.selector === "#drawn" && e.status === "excluded" && e.reason === "rule/target-not-applicable"));
    assert.equal(v.findings.some((f) => f.target.selector === "#drawn"), false, JSON.stringify(v.findings));
    assert.equal(svgFinding(v, "#html-cut"), undefined);
    assert.ok(clipFinding(v, "#html-cut"), "an outer HTML clip stays measurable");

    // <tspan>/<textPath> belong to their <text>; <g> and shapes are not clipped content. One
    // label defect stays one finding, also for the multi-line labels chart libraries emit, and a
    // label entirely outside the viewport does not make the run insufficient.
    const oneDefect = async (html: string, scenario: string, selector: string) => {
      const res = await inspect(html, scenario);
      const dump = JSON.stringify({ verdict: res.report.runVerdict, findings: res.report.findings.map((f) => [f.severity, f.ruleId, f.target.selector]), notMeasured: res.report.evaluations.filter((e) => e.status === "not-measured").map((e) => [e.target.selector, e.ruleId, e.reason]) });
      assert.equal(res.report.runVerdict, "findings", `${scenario} ${dump}`);
      assert.equal(res.report.findings.length, 1, `${scenario} ${dump}`);
      assert.ok(svgFinding(res.report, selector), `${scenario} ${dump}`);
    };
    await oneDefect('<svg width="120" height="60" viewBox="0 0 120 60"><g><text id="lbl" x="60" y="30" text-anchor="middle"><tspan id="sp" x="60" dy="0.71em">A very long axis label value</tspan></text></g></svg>', "svg-tspan-chart-label", "#lbl");
    await oneDefect('<svg width="100" height="40"><text id="tsp-partly" x="0" y="20"><tspan id="tsp-partly-span">This label is far too long for the box</tspan></text></svg>', "svg-tspan-partly", "#tsp-partly");
    await oneDefect('<svg width="100" height="40"><text id="tsp-outside" x="200" y="20"><tspan id="tsp-outside-span">Gone</tspan></text></svg>', "svg-tspan-outside", "#tsp-outside");
    await oneDefect('<svg width="100" height="40"><defs><path id="arc" d="M 0 20 L 400 20"/></defs><text id="on-path"><textPath id="on-path-span" href="#arc">A label along a path that runs out</textPath></text></svg>', "svg-textpath", "#on-path");
  });

  it("does not measure SVG content with scrollWidth for web/unexpected-horizontal-overflow, while real HTML overflow next to it is found", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const result = await inspect(
      '<svg width="600" height="120" viewBox="0 0 100 20"><text id="big" x="2" y="12" font-size="8">Readable heading</text></svg>' +
      '<div id="html-wide" style="width:200px;height:30px"><div style="width:500px;height:20px">wide html</div></div>',
      "svg-scroll-width",
    );
    const r = result.report;
    assert.equal(r.findings.some((f) => f.ruleId === "web/unexpected-horizontal-overflow" && f.target.selector === "#big"), false, JSON.stringify(r.findings));
    assert.ok(r.evaluations.some((e) => e.ruleId === "web/unexpected-horizontal-overflow" && e.target.selector === "#big" && e.status === "excluded" && e.reason === "rule/target-not-applicable"));
    assert.ok(r.findings.some((f) => f.ruleId === "web/unexpected-horizontal-overflow" && f.target.selector === "#html-wide"));
  });

  it("measures below-the-fold targets in full-page screenshot mode using css-document-pixels", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const page = await open('<div style="height:650px">above fold spacer</div><div id="below-wide" style="width:300px;height:40px"><div style="width:900px;height:30px">below fold overflow</div></div>');
    try {
      const vpRes = await checkPage(hostPage(page, 640), {
        trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "viewport-excludes-below-fold",
        output: { dir: output, screenshot: "viewport" },
      });
      assert.equal(
        vpRes.report.evaluations.some((e) => e.target.selector === "#below-wide" && e.status === "excluded" && e.reason === "target/off-viewport"),
        true,
        "viewport mode must still exclude below-the-fold targets as target/off-viewport",
      );
      const fullRes = await checkPage(hostPage(page, 640), {
        trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "full-page-coverage",
        output: { dir: output, screenshot: "full-page" },
      });
      assert.equal(fullRes.ok, true);
      assert.equal(fullRes.report.artifact.coordinateSystem, "css-document-pixels");
      const below = fullRes.report.findings.find((f) => f.ruleId === "web/unexpected-horizontal-overflow" && f.target.selector === "#below-wide");
      assert.ok(below, "below-the-fold overflow must be measured in full-page mode");
      assert.equal(below.target.coordinateSystem, "css-document-pixels");
      assert.ok((below.target.box?.y ?? 0) >= 600);
    } finally { await page.close(); }
  });

  it("evaluates opt-in web/small-text and web/small-touch-target and honors suite-scoped exceptions", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const res = await inspect(
      '<p id="tiny" style="font-size:9px">Tiny text</p>' +
      '<p>Running prose with <a id="prose-link" href="#a" style="font-size:14px">inline link</a> inside paragraph.</p>' +
      '<button id="tiny-btn" style="width:16px;height:16px;padding:0;font-size:12px">x</button>',
      "opt-in-and-suite-scope",
      {
        allowedScrollContainers: [{ selector: ".unused-suite-grid", reason: "shared suite grid", scope: "suite" }],
        intentionalOverlays: [{ selector: ".unused-scenario-modal", reason: "scenario modal", scope: "scenario" }],
        rules: { smallText: { minFontSizePx: 12 }, smallTouchTarget: { minSizePx: 24 } },
      },
    );
    assert.equal(res.ok, true);
    assert.ok(res.report.findings.some((f) => f.ruleId === "web/small-text" && f.target.selector === "#tiny" && f.measurement.calibrated === false));
    assert.ok(res.report.findings.some((f) => f.ruleId === "web/small-touch-target" && f.target.selector === "#tiny-btn" && f.measurement.calibrated === false));
    // Inline link inside running prose is exempt from small-touch-target.
    assert.equal(res.report.findings.some((f) => f.ruleId === "web/small-touch-target" && f.target.selector === "#prose-link"), false);
    // Suite-scoped unused exception suppresses screen-exception-unused event while retaining count: 0 in coverage.
    assert.equal(res.report.coverage.allowedScrollContainers[0]?.scope, "suite");
    assert.equal(res.report.coverage.allowedScrollContainers[0]?.count, 0);
    assert.equal(res.report.events.some((e) => e.kind === "screen-exception-unused" && e.detail.includes(".unused-suite-grid")), false);
    assert.equal(res.report.events.some((e) => e.kind === "screen-exception-unused" && e.detail.includes(".unused-scenario-modal")), true);

    // Broad exception on html/body must exclude targets rather than reporting measured+clean (Opus HIGH).
    const broadRes = await inspect(
      '<p id="only">hello</p>',
      "broad-body-exception-fail-closed",
      { intentionalOverlays: [{ selector: "html", reason: "overbroad overlay" }] },
    );
    assert.equal(broadRes.ok, false);
    assert.equal(broadRes.report.runVerdict, "insufficient-coverage");
    assert.equal(broadRes.report.coverage.measured, 0);

    // filter: opacity(0) is excluded as target/not-visible and never binds a finding (Codex #6).
    const hiddenFilter = await inspect(
      '<button id="ghost" style="width:16px;height:16px;filter:opacity(0)">x</button>',
      "filter-opacity-zero-not-visible",
      { rules: { smallTouchTarget: { minSizePx: 24 } } },
    );
    assert.equal(hiddenFilter.ok, true);
    assert.equal(hiddenFilter.report.runVerdict, "clean");
    assert.ok(hiddenFilter.report.evaluations.some((e) => e.target.selector === "#ghost" && e.status === "excluded" && e.reason === "target/not-visible"));
    assert.equal(hiddenFilter.report.findings.some((f) => f.target.selector === "#ghost"), false);
  });

  it("maps a nested <svg> viewport through a transformed parent group and judges a label cut off at the screen edge by its SVG viewport", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    type Report = Awaited<ReturnType<typeof inspect>>["report"];
    const svgEvals = (report: Report, selector: string) => JSON.stringify(report.evaluations.filter((e) => e.target.selector === selector).map((e) => [e.ruleId, e.status, e.reason, e.measurements[0]?.value]));
    // A nested <svg> inside a translated <g>: its x/y/width/height are in the group's user space.
    const fits = await inspect('<div><svg width="300" height="100"><g transform="translate(150,0)"><svg x="0" y="10" width="100" height="40"><text id="g-fits" x="5" y="25" font-size="14">Fits</text></svg></g></svg></div>', "svg-nested-in-translated-group");
    assert.equal(fits.report.runVerdict, "clean", svgEvals(fits.report, "#g-fits"));
    // Positive control: the same group with a label wider than the nested viewport.
    const cut = await inspect('<div><svg width="300" height="100"><g transform="translate(150,0)"><svg x="0" y="10" width="60" height="40"><text id="g-cut" x="5" y="25" font-size="14">Does not fit at all</text></svg></g></svg></div>', "svg-nested-in-translated-group-cut");
    const cutFinding = cut.report.findings.find((f) => f.ruleId === "web/svg-text-overflows-viewport" && f.target.selector === "#g-cut");
    assert.ok(cutFinding, svgEvals(cut.report, "#g-cut"));
    assert.ok(Number(cutFinding.measurement.value) < 120, `overflow is measured from the translated viewport: ${cutFinding.measurement.value}`);

    // A visible <svg> at the right edge of the screen whose label lies wholly outside its viewport
    // (and therefore off screen) is a cut label, not an off-viewport target.
    const edge = await inspect('<div style="padding-left:540px"><svg width="100" height="40"><text id="edge-gone" x="150" y="20" font-size="16">Gone</text></svg></div>', "svg-label-cut-at-screen-edge");
    assert.equal(edge.report.runVerdict, "findings", svgEvals(edge.report, "#edge-gone"));
    assert.ok(edge.report.findings.some((f) => f.ruleId === "web/svg-text-overflows-viewport" && f.target.selector === "#edge-gone"), svgEvals(edge.report, "#edge-gone"));
    // Negative controls: an <svg> wholly below the fold stays off-viewport, and an overflow:visible
    // <svg> draws its label, so a label beyond the screen edge stays off-viewport too.
    const below = await inspect('<div style="height:600px">spacer</div><svg width="100" height="40"><text id="below-gone" x="150" y="20" font-size="16">Gone</text></svg>', "svg-label-below-the-fold");
    assert.ok(below.report.evaluations.filter((e) => e.target.selector === "#below-gone").every((e) => e.status === "excluded" && e.reason === "target/off-viewport"), svgEvals(below.report, "#below-gone"));
    const drawn = await inspect('<div style="padding-left:540px"><svg width="100" height="40" style="overflow:visible"><text id="edge-drawn" x="150" y="20" font-size="16">Drawn</text></svg></div>', "svg-label-drawn-beyond-screen-edge");
    assert.ok(drawn.report.evaluations.filter((e) => e.target.selector === "#edge-drawn").every((e) => e.status === "excluded" && e.reason === "target/off-viewport"), svgEvals(drawn.report, "#edge-drawn"));
  });

  it("keeps text the browser does not render out of the stability signature, while rendered text changes still drift", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const ticker = (wrapper: (inner: string) => string) => `<p id="vis">Visible text</p>${wrapper('<p id="price">Price <span id="v">1</span></p>')}` +
      '<script>let n = 0; (function tick() { n++; document.getElementById("v").textContent = String(n); requestAnimationFrame(tick); })();</script>';
    // A counter updating every frame inside a closed <details> (its length changes too).
    const closed = await inspect(ticker((inner) => `<details><summary>Prices</summary>${inner}</details>`), "not-rendered-ticker-closed-details");
    assert.equal(closed.report.capture.stabilized, true, JSON.stringify(closed.report.infrastructure));
    assert.equal(closed.report.capture.drifted, false);
    assert.equal(closed.report.runVerdict, "clean", JSON.stringify(closed.report.infrastructure));
    // A document title that an app updates (rendered nowhere on the page).
    const title = await inspect('<title>Inbox</title><p id="vis">Visible text</p><script>let n = 0; (function tick() { n++; document.title = "(" + n + ") Inbox"; requestAnimationFrame(tick); })();</script>', "not-rendered-ticker-title");
    assert.equal(title.report.runVerdict, "clean", JSON.stringify(title.report.infrastructure));
    // Positive control: the same counter in an open <details> is rendered and drifts.
    const opened = await inspect(ticker((inner) => `<details open><summary>Prices</summary>${inner}</details>`), "not-rendered-ticker-open-details");
    assert.equal(opened.report.runVerdict, "insufficient-coverage");
    assert.equal(opened.report.capture.drifted, true);
    assert.ok((opened.report.capture.driftDetails ?? []).some((d) => d.field === "text" && d.selector === "#v"), JSON.stringify(opened.report.capture.driftDetails));
  });

  it("measures targets whose running animations change neither geometry nor visibility, and keeps moving targets unclaimed", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const keyframes = "<style>@keyframes glow{from{box-shadow:0 0 0 #f00}to{box-shadow:0 0 8px #f00}}@keyframes shimmer{from{background-position:0 0}to{background-position:100px 0}}@keyframes pulse{from{transform:scale(1)}to{transform:scale(1.1)}}</style>";
    const badge = (animation: string) => `${keyframes}<div style="position:relative;width:200px"><img id="photo" alt="product" width="200" height="100" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22100%22/%3E"><span id="badge" style="position:absolute;top:8px;right:8px;background:#fff;animation:${animation}">NEW</span></div>`;
    // A glowing badge over an image, without the overlap opt-in: stable and clean, the badge measured.
    const glow = await inspect(badge("glow 1s infinite alternate"), "animated-overlap-glow-off");
    assert.equal(glow.report.runVerdict, "clean", JSON.stringify(glow.report.evaluations.filter((e) => e.status === "not-measured").map((e) => [e.target.selector, e.reason])));
    assert.equal(glow.report.capture.stabilized, true);
    assert.ok(glow.report.evaluations.some((e) => e.target.selector === "#badge" && e.status === "measured"));
    // With the opt-in, the same badge is a measured overlap.
    const glowOn = await inspect(badge("glow 1s infinite alternate"), "animated-overlap-glow-on", { rules: { siblingOverlap: true } });
    assert.ok(glowOn.report.findings.some((f) => f.ruleId === "web/sibling-overlap" && f.target.selector === "#badge"), JSON.stringify(glowOn.report.findings));
    // A loading shimmer animates only its background position.
    const shimmer = await inspect(`${keyframes}<p id="shimmer" style="background:linear-gradient(90deg,#eee,#ddd);animation:shimmer 1s infinite linear">Loading</p>`, "animated-shimmer");
    assert.equal(shimmer.report.runVerdict, "clean", JSON.stringify(shimmer.report.evaluations.filter((e) => e.status === "not-measured").map((e) => [e.target.selector, e.reason])));
    // Negative control: a badge that scales moves its geometry and gets no clean claim.
    const pulse = await inspect(badge("pulse 1s infinite alternate"), "animated-overlap-pulse");
    assert.equal(pulse.ok, false);
    assert.equal(pulse.report.runVerdict, "insufficient-coverage");
    assert.ok(pulse.report.evaluations.some((e) => e.target.selector === "#badge" && e.status === "not-measured" && e.reason === "evidence/animation-active"));
  });

  it("does not let an allowed scroll container hide a second clip by a non-allowed ancestor, nor report content scrolled out of view", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const allowed = { allowedScrollContainers: [{ selector: "#scroller", reason: "carousel" }] };
    const clips = (report: Awaited<ReturnType<typeof inspect>>["report"]) => JSON.stringify(report.evaluations.filter((e) => e.ruleId === "web/content-clipped" && e.target.selector.startsWith("#")).map((e) => [e.target.selector, e.status, e.reason, e.predicate.violated]));
    // An allowed carousel (overflow:hidden, scrolled by script) inside a box that cuts its rows.
    const hidden = await inspect(
      '<div id="outer" style="width:400px;height:30px;overflow:hidden"><div id="scroller" style="overflow:hidden;width:300px"><div id="rows" style="width:800px;line-height:20px">row one<br>row two<br>row three</div></div></div>',
      "allowed-scroller-inside-cutting-box", allowed,
    );
    assert.ok(hidden.report.findings.some((f) => f.ruleId === "web/content-clipped" && f.target.selector === "#rows"), clips(hidden.report));
    // An element that cuts its own text stays a defect inside an allowed carousel.
    const own = await inspect(
      '<div id="scroller" style="overflow:hidden;width:200px"><div id="cell" style="width:300px;overflow:hidden;white-space:nowrap">a cell whose own text is far wider than the cell itself</div></div>',
      "own-clip-inside-allowed-scroller", allowed,
    );
    assert.ok(own.report.findings.some((f) => f.ruleId === "web/content-clipped" && f.target.selector === "#cell"), clips(own.report));
    // Positive controls: a wide table in an allowed scroller inside a rounded card is clean, and the
    // same carousel inside a box that only cuts what the carousel already hides is clean.
    const card = await inspect(
      '<div id="card" style="width:300px;overflow:hidden;border-radius:8px"><div id="scroller" style="overflow-x:auto;width:300px"><div id="wide" style="width:800px">a wide table row inside a rounded card</div></div></div>',
      "allowed-scroller-in-rounded-card", allowed,
    );
    assert.equal(card.report.runVerdict, "clean", clips(card.report));
    const roomy = await inspect(
      '<div id="outer" style="width:400px;overflow:hidden"><div id="scroller" style="overflow:hidden;width:300px"><div id="rows" style="width:800px;line-height:20px">row one<br>row two</div></div></div>',
      "allowed-scroller-inside-roomy-box", allowed,
    );
    assert.equal(roomy.report.runVerdict, "clean", clips(roomy.report));
  });

  type ScreenReport = Awaited<ReturnType<typeof inspect>>["report"];
  /** Exit code, findings as "rule selector", and why each named target was not measured by web/content-clipped. */
  const outcome = (report: ScreenReport) => ({
    exit: report.exitCode,
    findings: report.findings.map((f) => `${f.ruleId} ${f.target.selector}`),
    reasons: Object.fromEntries(report.evaluations.filter((e) => e.ruleId === "web/content-clipped" && e.reason !== null && /^#/u.test(e.target.selector)).map((e) => [e.target.selector, e.reason])),
  });
  const row = "margin:0;height:20px;line-height:20px";
  /** Pages on which nothing is wrong, and pages with one real defect: the exit code and one finding that must be there. */
  const cleanPages = async (pages: Record<string, string>) => {
    for (const [name, html] of Object.entries(pages)) {
      const found = outcome((await inspect(html, name)).report);
      assert.deepEqual([found.exit, found.findings], [0, []], `${name}: ${JSON.stringify(found)}`);
    }
  };
  const defects = async (pages: Record<string, readonly [html: string, finding: string]>) => {
    for (const [name, [html, finding]] of Object.entries(pages)) {
      const found = outcome((await inspect(html, name)).report);
      assert.ok(found.exit === 1 && found.findings.includes(finding), `${name}: ${JSON.stringify(found)}`);
    }
  };

  it("judges each axis by its own overflow, at the padding box", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const list = (inner: string) => `<div id="list" style="width:100px;height:50px;overflow-x:hidden;overflow-y:auto">${inner}</div>`;
    // The third row is half below the edge of an axis that scrolls: nothing is lost.
    const scrolls = await inspect(list(`<p id="r1" style="${row}">one</p><p id="r2" style="${row}">two</p><p id="r3" style="${row}">three</p>`), "axis-scrolls");
    assert.deepEqual(outcome(scrolls.report), { exit: 0, findings: [], reasons: {} });
    // The same list cuts a row that is too wide, also when that row is half scrolled out.
    const wide = await inspect(list(`<p style="${row}">one</p><p style="${row}">two</p><p id="wide" style="${row};width:300px">three, and wider than the list</p>`), "axis-cuts");
    assert.deepEqual(outcome(wide.report), { exit: 1, findings: ["web/unexpected-horizontal-overflow #list", "web/content-clipped #wide"], reasons: {} });
    // clip on one axis leaves the other open; own text follows the same rule.
    const open = await inspect(`<div style="width:200px;height:20px;overflow-x:clip"><p id="tall" style="margin:0;height:60px">text</p></div><div id="own" style="width:200px;height:20px;margin-top:60px;overflow-x:clip">one<br>two<br>three</div>`, "axis-open");
    assert.deepEqual(outcome(open.report), { exit: 0, findings: [], reasons: {} });
    const ownCut = await inspect('<div id="own" style="width:200px;height:20px;overflow-y:clip">one<br>two<br>three</div>', "axis-own-cut");
    assert.deepEqual(outcome(ownCut.report), { exit: 1, findings: ["web/content-clipped #own"], reasons: {} });

    // Content behind a border is cut there; overflow-clip-margin moves the edge, but only with clip on both axes.
    const framed = (css: string, height: number) => `<div style="width:100px;height:40px;border:8px solid #888;${css}"><p id="in" style="margin:0;height:${height}px">text</p></div>`;
    for (const [css, height, cut] of [
      ["overflow:hidden", 46, true], ["overflow:hidden", 40, false], ["overflow:hidden;padding-bottom:6px", 46, false],
      ["overflow:clip;overflow-clip-margin:10px", 46, false], ["overflow:clip;overflow-clip-margin:4px", 46, true], ["overflow:hidden;overflow-clip-margin:10px", 46, true],
      ["overflow-x:visible;overflow-y:clip;overflow-clip-margin:10px", 46, true], ["overflow:clip;padding-bottom:6px;overflow-clip-margin:content-box", 46, true],
    ] as const) {
      const { report } = await inspect(framed(css, height), "padding-box");
      assert.deepEqual(outcome(report), { exit: cut ? 1 : 0, findings: cut ? ["web/content-clipped #in"] : [], reasons: {} }, `${css}, ${height}px`);
    }
    // An <svg> cuts at its content box, wherever its own box ends.
    const foreign = (padding: number) => `<svg width="100" height="40" style="overflow:hidden;padding:${padding}px"><foreignObject width="100" height="60" overflow="visible"><p id="in" style="margin:0;height:50px">text</p></foreignObject></svg>`;
    for (const padding of [0, 12]) assert.deepEqual(outcome((await inspect(foreign(padding), "padding-svg")).report).findings, ["web/content-clipped #in"], `svg, ${padding}px`);
    // Content that ends exactly at the border is whole: in a scaled box at a fraction of a pixel, and in a cell with shared borders.
    const exact = await inspect(
      '<div style="transform:translate(3.3px,1.7px) scale(.7);transform-origin:0 0;width:100.3px"><div style="height:40.4px;border:9px solid #888;overflow:hidden"><p id="scaled" style="margin:0;height:40.4px">text</p></div></div>' +
      '<table style="border-collapse:collapse"><tr><td style="border:7px solid #888;padding:0;overflow:hidden"><p id="cell" style="margin:0;width:100px;height:20px">text</p></td></tr></table>',
      "padding-box-exact",
    );
    assert.deepEqual(outcome(exact.report), { exit: 0, findings: [], reasons: {} });
  });

  it("takes an entry scrolled out of a list for neither a defect nor missing evidence", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const rows = [1, 2, 3, 4, 5, 6].map((n) => `<p id="r${n}" style="${row}">entry ${n}</p>`).join("");
    const card = (inner: string) => `<div style="width:200px;overflow:hidden;border-radius:8px"><div style="height:50px;overflow-x:hidden;overflow-y:auto">${inner}</div></div>`;
    const list = await inspect(card(rows), "scrolled-away");
    assert.deepEqual(outcome(list.report), { exit: 0, findings: [], reasons: {} });
    assert.ok(list.report.evaluations.some((e) => e.target.selector === "#r6" && e.status === "measured"));
    // An entry too wide for the list is cut wherever the list is scrolled to.
    const cut = await inspect(card(`${rows}<p id="wide" style="${row};width:300px">an entry that is wider than the list</p>`), "scrolled-away-cut");
    assert.ok(cut.report.findings.some((f) => f.ruleId === "web/content-clipped" && f.target.selector === "#wide"), JSON.stringify(outcome(cut.report)));
    // The same entries in a box that hides them on that axis cannot be reached by anyone.
    const hidden = await inspect(`<div style="height:40px;overflow-x:auto;overflow-y:hidden">${rows}</div>`, "hidden-away");
    assert.equal(hidden.report.exitCode, 4);
    assert.equal(outcome(hidden.report).reasons["#r6"], "evidence/target-clipped-outside");
  });

  it("reports what lies before the start of a scroll axis, where nobody can scroll to", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const dialog = (css: string) => `<div style="position:fixed;inset:0;${css};display:flex;align-items:center;justify-content:center"><div id="dialog" style="flex:none;width:300px;height:600px"><h2 style="margin:0">Confirm your order</h2><p>text</p></div></div>`;
    const messages = (css: string, first: string, second: string) => `<div style="margin:40px 0 0 100px;width:200px;height:100px;overflow-x:hidden;overflow-y:auto;display:flex;${css}"><p id="first" style="margin:0;flex:none;height:60px">${first}</p><p id="second" style="margin:0;flex:none;height:70px">${second}</p></div>`;
    await defects({
      "start-dialog": [dialog("overflow-x:hidden;overflow-y:auto"), "web/content-clipped #dialog"],
      "start-dialog-auto": [dialog("overflow:auto"), "web/content-clipped #dialog"],
      "start-flex-end": [messages("flex-direction:column;justify-content:flex-end", "older", "newer"), "web/content-clipped #first"],
      "start-wrap-reversed": [messages("flex-wrap:wrap-reverse;align-items:flex-start", "text", "text").replace("height:60px", "height:60px;margin-bottom:-30px"), "web/content-clipped #first"],
      // A reversed flex container starts at its end, so there it is the lower edge.
      "start-reversed": [messages("flex-direction:column-reverse;justify-content:flex-end", "newer", "older"), "web/content-clipped #first"],
      "start-left": ['<div style="margin-left:50px;width:200px;overflow-x:auto"><p id="text" style="margin-left:-30px">before the start</p></div>', "web/content-clipped #text"],
      "start-right-to-left": ['<div dir="rtl" style="width:200px;overflow-x:auto"><p id="text" style="margin-right:-30px">before the start</p></div>', "web/content-clipped #text"],
      // Scrolled down, the heading is still out of reach.
      "start-scrolled": [`<div id="list" style="margin-top:60px;height:60px;overflow-y:auto"><h2 id="text" style="margin:-20px 0 0;height:90px">heading</h2>${"<p>row</p>".repeat(9)}</div><script>document.getElementById("list").scrollTop = 40</script>`, "web/content-clipped #text"],
    });
    const rows = `<p style="${row}">row</p>`.repeat(12);
    await cleanPages({
      "start-reach-scrolled": `<div id="list" style="margin-top:60px;height:60px;overflow-x:hidden;overflow-y:auto">${rows}</div><script>document.getElementById("list").scrollTop = 70</script>`,
      "start-reach-reversed": messages("flex-direction:column-reverse", "newer", "older"),
      "start-reach-wrap-reversed": messages("flex-wrap:wrap-reverse", "newer", "older").replaceAll("flex:none", "flex:none;width:200px"),
      "start-reach-right-to-left": '<div dir="rtl" style="margin-left:100px;width:200px;overflow-x:auto;overflow-y:hidden"><p style="width:200px;margin:0 0 0 0">text</p></div>',
      // Entries one pixel over each other, and a page whose body overflow belongs to the viewport.
      "start-pulled-entry": `<ul style="list-style:none;margin:0;padding:0;height:60px;overflow-y:auto"><li style="margin-top:-1px;border:1px solid">entry</li>${rows}</ul>`,
      "start-viewport": '<style>body{overflow-y:scroll;margin:8px}</style><h1 style="margin:-8px 0 0 -8px">heading</h1>',
    });
    const away = await inspect('<div style="margin-top:80px;height:100px;overflow-x:hidden;overflow-y:auto"><h2 id="text" style="margin:-60px 0 0;height:30px">heading</h2><p style="height:200px">text</p></div>', "start-away");
    assert.deepEqual([away.report.exitCode, outcome(away.report).reasons["#text"]], [4, "evidence/target-clipped-outside"]);
  });

  it("judges a positioned part only by the boxes that hold it", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const menu = '<div style="position:relative;width:260px;height:120px;overflow:hidden"><div style="height:60px;overflow-x:hidden;overflow-y:auto"><p style="margin:0">row</p><p style="margin:0">row <span id="menu" style="position:absolute;left:20px;top:70px;width:120px;height:90px">Edit<br>Copy<br>Move<br>Delete</span></p></div></div>';
    const framed = (outer: string, inner: string, part: string) => `<div style="width:240px;height:120px;${outer}"><div style="width:160px;height:60px;border:20px solid silver;overflow:hidden;${inner}"><div id="label" style="${part};left:5px;top:30px;width:100px;height:24px">label</div></div></div>`;
    await defects({
      "held-menu": [menu, "web/content-clipped #menu"],
      "held-by-box": [framed("", "position:relative", "position:absolute;margin-left:-20px"), "web/content-clipped #label"],
      "held-by-transform": [framed("", "transform:translateX(0)", "position:fixed;margin-left:-20px"), "web/content-clipped #label"],
      "held-by-containment": [framed("", "contain:layout", "position:fixed;margin-left:-20px"), "web/content-clipped #label"],
      // A part of the page that sticks out of it is cut by the viewport, whose overflow the body states.
      "held-by-viewport": ['<style>body{overflow-x:hidden}</style><div style="height:100px"><p id="label" style="position:absolute;margin:0;left:600px;width:200px">text</p></div>', "web/content-clipped #label"],
    });
    await cleanPages({
      "held-elsewhere": framed("position:relative", "", "position:absolute"),
      "held-fixed": framed("", "position:relative", "position:fixed"),
      "held-svg": '<div style="position:relative;width:200px;height:100px"><div style="width:20px;height:20px;overflow:hidden"><svg style="position:absolute;left:40px;top:10px" width="60" height="40"><rect width="60" height="40"/></svg></div></div>',
    });
  });

  it("applies overflow to no legend, caption or inline box, which it does not cut", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const table = (css: string) => `<table style="overflow:hidden;border:1px solid #ccc;border-spacing:0;width:300px;${css}"><caption><b>Sales by month</b></caption><tr><td>cell</td></tr></table>`;
    await cleanPages({
      "outside-legend": '<fieldset style="overflow:hidden"><legend><b>Address</b></legend><p>text</p></fieldset>',
      "outside-legend-border": '<fieldset style="overflow:hidden;border:4px solid"><legend>Address</legend><p>text</p></fieldset>',
      "outside-caption": table(""), "outside-caption-below": table("caption-side:bottom"),
      "outside-inline": '<p style="width:150px">Use <code style="overflow:hidden;border:2px solid #ccc;padding:0 2px">npm install --save-dev something</code> now</p>',
      "outside-inline-parent": '<p style="width:150px">Use <a style="overflow:hidden;border:2px solid #ccc"><b>npm install --save-dev something</b></a> now</p>',
    });
    await defects({
      "outside-fieldset-text": ['<fieldset style="overflow:hidden;height:30px"><legend>Address</legend><p id="text" style="height:80px">text</p></fieldset>', "web/content-clipped #text"],
      // Only the first legend stands on the border.
      "outside-second-legend": ['<fieldset style="overflow:hidden;height:30px"><legend>Address</legend><p style="margin:0">text</p><legend id="text" style="height:80px">text</legend></fieldset>', "web/content-clipped #text"],
      "outside-inline-block": ['<p>Use <code id="text" style="display:inline-block;width:60px;overflow:hidden;white-space:nowrap">npm install --save-dev something</code></p>', "web/content-clipped #text"],
    });
  });

  it("judges text by its line, not by the empty space the font keeps around it", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const badge = (css: string, inner = "Typography gj") => `<span id="badge" style="display:inline-block;border:1px solid;overflow:hidden;line-height:1;padding:0 6px;${css}">${inner}</span>`;
    const child = '<b id="text">Typography gj</b>';
    await cleanPages({
      "line-badge": badge(""), "line-badge-child": badge("", child), "line-badge-plain": badge("border:0", '<a><b>Typography gj</b></a>'), "line-badge-contents": badge("", '<span style="display:contents">Typography gj</span>'),
      "line-badge-scaled": `<div style="transform:scale(.5)">${badge("", child)}</div><div style="transform:scale(2);transform-origin:0 0;width:200px">${badge("", child)}</div>`,
      "line-ellipsis": badge("width:60px;white-space:nowrap;text-overflow:ellipsis"),
    });
    // Vertical lines stand over the sides instead. Chrome counts that as scrollable width, so only the cut is asked here.
    const vertical = await inspect(badge("writing-mode:vertical-rl;padding:6px 0", child), "line-badge-vertical");
    assert.deepEqual(outcome(vertical.report).findings.filter((finding) => finding.startsWith("web/content-clipped")), []);
    // Letters that the box cuts: a line lower than the font, a box lower than the line, also in a scaled box.
    await defects({
      "line-too-low": [badge("line-height:.7"), "web/content-clipped #badge"],
      "line-box-low": [badge("height:12px"), "web/content-clipped #badge"],
      "line-box-low-child": [badge("height:12px", child), "web/content-clipped #text"],
      "line-box-low-scaled": [`<div style="transform:scale(2);transform-origin:0 0;width:200px">${badge("height:12px", child)}</div>`, "web/content-clipped #text"],
      "line-chip": [badge("", '<b id="text" style="padding:3px 0">chip</b>'), "web/content-clipped #text"],
    });
  });

  it("lets neither an unfilled icon path nor the element around it end the check", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const icon = (attributes: string, inner: string) => `<svg id="icon" width="24" height="24" viewBox="0 0 24 24" ${attributes}>${inner}</svg>`;
    const filled = await inspect(icon('fill="none"', '<path id="spacer" d="M0 0h24v24H0z"/><path id="ink" fill="#000" d="M4 4h16v16H4z"/>'), "icon-filled");
    assert.deepEqual(outcome(filled.report), { exit: 0, findings: [], reasons: { "#spacer": "target/not-visible" } });
    const stroked = await inspect(icon('fill="none"', '<g id="group"><a id="link"><path id="ink" stroke="#000" d="M4 4h16v16H4z"/></a></g><use id="use" href="#ink" fill="none" stroke="none"/><image id="picture" width="8" height="8" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"/>'), "icon-stroked");
    assert.deepEqual(outcome(stroked.report), { exit: 0, findings: [], reasons: {} });
    // What cannot be judged stays a gap: text without paint, and paint the check cannot read.
    const text = await inspect(icon("", '<text id="label" y="16" fill="none">A</text>'), "icon-text-unpainted");
    assert.deepEqual(outcome(text.report), { exit: 4, findings: [], reasons: { "#label": "evidence/target-not-visible" } });
    const gradient = await inspect(icon("", '<path id="ink" fill="url(#g)" d="M4 4h16v16H4z"/>'), "icon-gradient");
    assert.deepEqual(outcome(gradient.report), { exit: 4, findings: [], reasons: { "#ink": "evidence/paint-unsupported" } });
    const link = await inspect(icon("", '<text y="16"><a id="label" href="#account" fill="none" stroke="none">A</a></text>'), "icon-text-link-unpainted");
    assert.deepEqual(outcome(link.report), { exit: 4, findings: [], reasons: { "#label": "evidence/target-not-visible" } });
    // A spacer outside a box that cuts it loses nothing; a painted path there is missing.
    const outside = (paint: string) => `<div style="width:24px;height:24px;overflow:hidden">${icon('fill="none"', `<path id="ink" fill="#000" d="M4 4h16v16H4z"/><path id="spacer" ${paint} d="M2 60h20v20H2Z"/>`).replace("<svg", '<svg overflow="visible"')}</div>`;
    const spacer = await inspect(outside(""), "icon-spacer-outside");
    assert.deepEqual(outcome(spacer.report), { exit: 0, findings: [], reasons: { "#spacer": "target/not-visible" } });
    const missing = await inspect(outside('fill="#000"'), "icon-ink-outside");
    assert.deepEqual([missing.report.exitCode, outcome(missing.report).reasons["#spacer"]], [4, "evidence/target-clipped-outside"]);
    // An icon inside a box that cuts it is still found.
    const cut = await inspect(`<div style="width:12px;overflow:hidden">${icon('fill="none"', '<path id="ink" stroke="#000" d="M4 4h16v16H4z"/>')}</div>`, "icon-cut");
    assert.ok(cut.report.findings.some((f) => f.ruleId === "web/content-clipped" && f.target.selector === "#icon"), JSON.stringify(outcome(cut.report)));
  });

  const cutLine = "width:80px;overflow:hidden;white-space:nowrap;";
  const truncated = "target/declared-truncation";
  it("excludes declared truncation on its own edge only", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const excluded = (report: ScreenReport, selector: string) => report.evaluations.filter((e) => e.target.selector === selector && e.reason === truncated).map((e) => e.ruleId);
    const own = await inspect(`<div id="line" style="${cutLine}text-overflow:ellipsis">long text that <b id="part">goes on</b> <i id="gone">and on</i></div>`, "ellipsis");
    assert.deepEqual(outcome(own.report), { exit: 0, findings: [], reasons: { "#line": truncated, "#part": truncated, "#gone": truncated } });
    assert.deepEqual(excluded(own.report, "#line"), ["web/unexpected-horizontal-overflow", "web/content-clipped"]);
    const cell = await inspect(`<table style="table-layout:fixed;width:80px"><tr><td id="cell" style="${cutLine}text-overflow:ellipsis">long text that goes on</td></tr></table>`, "ellipsis-cell");
    assert.deepEqual(outcome(cell.report), { exit: 0, findings: [], reasons: { "#cell": truncated } });
    const rtl = await inspect(`<div id="line" dir="rtl" style="${cutLine}text-overflow:ellipsis">long text that goes on</div>`, "ellipsis-rtl");
    assert.deepEqual(outcome(rtl.report), { exit: 0, findings: [], reasons: { "#line": truncated } });

    // The same text without the declaration, cut at another edge, cut again further out, or in a
    // flex container, whose text the property does not reach.
    for (const [name, html, findings] of [
      ["ellipsis-none", `<div id="line" style="${cutLine}">long text that goes on</div>`, ["web/unexpected-horizontal-overflow #line", "web/content-clipped #line"]],
      ["ellipsis-below", '<div id="line" style="width:80px;height:20px;line-height:20px;overflow:hidden;text-overflow:ellipsis">long text that goes on</div>', ["web/content-clipped #line"]],
      ["ellipsis-low", `<div id="line" style="${cutLine}text-overflow:ellipsis;height:10px;line-height:20px"><span id="part">long text that goes on</span></div>`, ["web/content-clipped #part"]],
      ["ellipsis-start", `<div id="line" style="${cutLine}text-overflow:ellipsis;text-indent:-40px">long text</div>`, ["web/content-clipped #line"]],
      ["ellipsis-outer", `<div style="width:50px;overflow:hidden"><div id="line" style="${cutLine}text-overflow:ellipsis">long text that goes on</div></div>`, ["web/content-clipped #line"]],
      ["ellipsis-flex", `<div id="line" style="${cutLine}display:flex;text-overflow:ellipsis">long text that goes on</div>`, ["web/unexpected-horizontal-overflow #line", "web/content-clipped #line"]],
    ] as const) {
      const found = outcome((await inspect(html, name)).report);
      assert.equal(found.exit, 1, name);
      for (const finding of findings) assert.ok(found.findings.includes(finding), `${name}: ${JSON.stringify(found)}`);
    }
  });

  const ellipsis = `${cutLine}text-overflow:ellipsis;`;
  it("excuses an ellipsis beside a hidden or positioned part, and only where it shortens text and leaves some", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const forReaders = '<span style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap">(opens in a new tab)</span>';
    await cleanPages({
      "shortened-for-readers": `<a style="display:block;${ellipsis}">long text that goes on ${forReaders}</a>`,
      "shortened-for-readers-relative": `<a style="position:relative;display:block;${ellipsis}">long text that goes on ${forReaders}</a>`,
      "shortened-stretched-link": `<div style="position:relative;width:300px;height:60px"><h3 style="${ellipsis}"><a><span style="position:absolute;inset:0"></span>long text that goes on</a></h3></div>`,
      "shortened-hidden": `<div dir="rtl" style="margin-left:200px;${ellipsis}">long text that goes on <span hidden>hidden</span></div>`,
      "shortened-script": `<div dir="rtl" style="margin-left:200px;${ellipsis}">long text<script>1</script> that goes on</div>`,
      "shortened-scrolling": `<div style="${ellipsis}overflow:auto hidden">long text that goes on</div>`,
      "shortened-icon": `<div style="${ellipsis}"><span style="display:inline-block;width:16px;height:16px"></span> long text that goes on</div>`,
    });
    const narrow = (width: number) => `<div style="display:flex;width:120px"><b style="flex:none;width:${120 - width}px">Name</b><span id="line" style="min-width:0;${cutLine}width:auto;text-overflow:ellipsis">Important value</span></div>`;
    await defects({
      // A word moved over the edge after its line was made gets no ellipsis: it is cut.
      "shortened-moved": [`<div id="line" style="width:100px;${ellipsis}width:100px"><span id="part" style="position:relative;left:75px">Account</span></div>`, "web/content-clipped #part"],
      "shortened-moved-overflow": [`<div id="line" style="${ellipsis}width:100px"><span id="part" style="position:relative;left:75px">Account</span></div>`, "web/unexpected-horizontal-overflow #line"],
      "shortened-moved-vertical": [`<div style="writing-mode:vertical-rl;height:100px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"><span id="part" style="position:relative;top:75px">Account</span></div>`, "web/content-clipped #part"],
      "shortened-badge": [`<div id="line" style="position:relative;${ellipsis}">text <b id="part" style="position:absolute;left:60px;width:60px">12345</b></div>`, "web/content-clipped #part"],
      "shortened-badge-overflow": [`<div id="line" style="position:relative;${ellipsis}">text <b id="part" style="position:absolute;left:60px;width:60px">12345</b></div>`, "web/unexpected-horizontal-overflow #line"],
      // In five pixels stands the letter I, without a sign that there is more; in two not even that.
      "shortened-to-letter": [narrow(5), "web/content-clipped #line"],
      "shortened-to-letter-overflow": [narrow(5), "web/unexpected-horizontal-overflow #line"],
      "shortened-to-nothing": [narrow(2), "web/content-clipped #line"],
    });
    await cleanPages({ "shortened-to-dots": narrow(20), "shortened-to-dots-scaled": `<div style="transform:scale(.5)">${narrow(20)}</div>` });
  });

  it("asks what a declaration shortens once for all lines of a text", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    // Counted, not timed: how often the text of the element is read must not grow with its lines.
    const page = await open(`<div id="lines" style="${ellipsis}white-space:pre"></div><script>
      const lines = document.getElementById("lines"); for (let i = 0; i < 400; i++) lines.append("a line that is cut\\n");
      const own = Object.getOwnPropertyDescriptor(Node.prototype, "textContent"); window.reads = 0;
      Object.defineProperty(Node.prototype, "textContent", { ...own, get() { if (this === lines) window.reads++; return own.get.call(this); } });</script>`);
    try {
      const sample = await samplePage(hostPage(page, 640), { maxTargets: 100, allowed: [], overlays: [], containers: [], fullPage: false, siblingOverlap: false });
      const line = sample.targets.find((target) => target.id === "lines");
      assert.deepEqual([line?.clipped, line?.clipByTruncation, line?.overflowByTruncation], ["partial", true, true]);
      const reads = await page.evaluate(() => (window as unknown as { reads: number }).reads);
      assert.ok(reads < 20, `${reads} reads of the text of one element`);
    } finally { await page.close(); }
  });

  it("notices when a declaration goes while the page is captured", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    // The line is cut below as well, so its box, its clipping and its findings stay as they were.
    const page = await open(`<div id="line" style="${ellipsis}height:10px;line-height:20px">long text that goes on</div>`);
    try {
      const { report } = await checkPage(hostPage(page, 640, async (p) => { await p.evaluate(() => { document.getElementById("line")!.style.textOverflow = "clip"; }); }), {
        trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "truncation-drift", output: { dir: output, screenshot: "viewport" },
      });
      assert.deepEqual([report.exitCode, report.capture.drifted], [4, true], JSON.stringify(report.infrastructure));
    } finally { await page.close(); }
  });

  it("lets an ellipsis on an ancestor excuse neither a block child nor an image", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const block = await inspect(`<div id="line" style="${cutLine}text-overflow:ellipsis"><div id="block">long text that goes on</div></div>`, "ellipsis-block-child");
    assert.deepEqual(outcome(block.report), { exit: 1, findings: ["web/unexpected-horizontal-overflow #line", "web/unexpected-horizontal-overflow #block"], reasons: {} });
    const wide = await inspect(`<div id="line" style="${cutLine}text-overflow:ellipsis">text<div id="block" style="width:200px">a wide block</div></div>`, "ellipsis-wide-block-child");
    assert.deepEqual(outcome(wide.report), { exit: 1, findings: ["web/unexpected-horizontal-overflow #line", "web/content-clipped #block"], reasons: {} });
    const image = await inspect(`<div id="line" style="${cutLine}text-overflow:ellipsis">text <img id="image" alt="" width="200" height="10" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%2210%22/%3E"></div>`, "ellipsis-image");
    assert.deepEqual(outcome(image.report), { exit: 1, findings: ["web/unexpected-horizontal-overflow #line", "web/content-clipped #image"], reasons: {} });
  });

  it("excludes the lines a working line clamp drops, and reports a clamp that does not work", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen";
    const clamp = "width:120px;line-height:20px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;";
    const works = await inspect(`<div id="box" style="${clamp}">${words} <b id="gone">fifteen</b></div>`, "clamp");
    assert.deepEqual(outcome(works.report), { exit: 0, findings: [], reasons: { "#box": truncated, "#gone": truncated } });
    const paragraphs = await inspect(`<div id="box" style="${clamp}"><p style="margin:0">one two</p><p style="margin:0"><span id="words">${words}</span></p><p id="third" style="margin:0">more</p></div>`, "clamp-paragraphs");
    assert.deepEqual(outcome(paragraphs.report), { exit: 0, findings: [], reasons: { "#words": truncated, "#third": truncated } });
    for (const [name, html, target] of [
      ["clamp-no-display", `<div id="box" style="${clamp}display:block;height:40px">${words}</div>`, "#box"],
      ["clamp-no-orient", `<div id="box" style="${clamp}-webkit-box-orient:horizontal;height:40px">${words}</div>`, "#box"],
      // The next line shows in the padding, or a lower maximum height cuts before the ellipsis.
      ["clamp-padding", `<div id="box" style="${clamp}padding-bottom:12px">${words}</div>`, "#box"],
      ["clamp-max-height", `<div id="box" style="${clamp}max-height:20px">${words}</div>`, "#box"],
      ["clamp-wide", `<div style="${clamp}"><span id="box">incomprehensibilities ${words}</span></div>`, "#box"],
      // Seven pixels show the upper part of the next line's letters.
      ["clamp-padding-letters", `<div id="box" style="${clamp}padding-bottom:7px">${words}</div>`, "#box"],
      // A clamp counts neither a float nor a box with its own layout, so it shortens no line of theirs.
      ["clamp-float", `<div style="${clamp}height:40px"><p id="box" style="float:left;margin:0;width:50px">one two three four five</p>${words}</div>`, "#box"],
      ["clamp-own-layout", `<div style="${clamp}height:40px"><p id="box" style="overflow:hidden;margin:0">one<br>two<br>three<br>four</p></div>`, "#box"],
      // A word of a kept line that is moved below the edge is cut, not clamped.
      ["clamp-moved", `<div style="${clamp}">one <b id="box" style="position:relative;top:30px">two</b> ${words}</div>`, "#box"],
      ["clamp-image", `<div style="${clamp}">${words}<img id="image" alt="" width="60" height="60" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"></div>`, "#image"],
    ] as const) {
      const { report } = await inspect(html, name);
      assert.notEqual(report.exitCode, 0, name);
      assert.ok(report.evaluations.some((e) => e.ruleId === "web/content-clipped" && e.target.selector === target && (e.predicate.violated === true || e.reason === "evidence/target-clipped-outside")), `${name}: ${JSON.stringify(outcome(report))}`);
    }
  });

  it("takes a working line clamp for one in tight, padded, scaled and mixed lines", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const words = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen";
    const clamp = "width:120px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;";
    const image = 'alt="" width="110" height="16" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"';
    await cleanPages({
      "clamped-1.1": `<p style="${clamp}line-height:1.1">${words}</p>`,
      "clamped-1.2": `<p style="${clamp}line-height:1.2">${words}</p>`,
      "clamped-normal": `<p style="${clamp}">${words}</p>`,
      "clamped-padded": `<p style="${clamp}line-height:1.5;padding:2px 0">${words}</p>`,
      "clamped-image-line": `<p style="${clamp}line-height:20px"><img ${image}> ${words}</p>`,
      "clamped-box-line": `<p style="${clamp}line-height:20px"><span style="display:inline-block;width:110px">one</span> ${words}</p>`,
      "clamped-empty-line": `<p style="${clamp}line-height:20px">one<br><br>two three<br>four</p>`,
      "clamped-scaled": `<div style="transform:scale(.4)"><p style="${clamp}line-height:20px">${words}</p></div>`,
      "clamped-raised": `<p style="${clamp}line-height:20px">${words} <sup style="position:relative;top:-.5em;font-size:75%;line-height:0;vertical-align:baseline">1</sup></p>`,
    });
  });

  it("does not measure text turned by an individual transform property", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    for (const css of ["rotate:20deg", "rotate:x 20deg", "scale:-1 1", "scale:1 1 2", "translate:-1px -2px 3px", "translate:calc(min(50%, 40px) - 50px) 0 3px", "rotate:180deg", "offset-path:path('M0 0L100 100')"]) {
      const { report } = await inspect(`<div style="${css}"><p id="text" style="margin:40px">text</p></div>`, "individual-transform");
      assert.deepEqual(outcome(report), { exit: 4, findings: [], reasons: { "#text": "evidence/transform-unsupported" } }, css);
    }
    // What keeps the box upright is measured, and its defects are found.
    for (const css of ["rotate:0deg", "scale:.5 2", "scale:50%", "translate:calc(5px - (50% + 1px)) 5px", "translate:calc(min(50%, 40px) - 50px)", "translate:calc(min(50%, 40px) - 50px) max(1px, 1%)", "rotate:360deg", "rotate:-2turn"]) {
      const { report } = await inspect(`<div style="${css}"><p id="text">text</p></div>`, "individual-transform-upright");
      assert.deepEqual(outcome(report), { exit: 0, findings: [], reasons: {} }, css);
    }
    const cut = await inspect('<div style="scale:.5"><div style="width:100px;overflow:hidden"><p id="text" style="width:300px">wider than its box</p></div></div>', "individual-transform-cut");
    assert.ok(cut.report.findings.some((f) => f.ruleId === "web/content-clipped" && f.target.selector === "#text"), JSON.stringify(outcome(cut.report)));

    // A turn between the samples is drift, also where the box and the reason stay as they were.
    const page = await open('<p id="text" style="margin:0;width:100px;height:100px;rotate:90deg">text</p>');
    try {
      const { report } = await checkPage(hostPage(page, 640, async (p) => { await p.evaluate(() => { document.getElementById("text")!.style.rotate = "180deg"; }); }), {
        trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "individual-transform-drift", output: { dir: output, screenshot: "viewport" },
      });
      assert.equal(report.exitCode, 4);
      assert.equal(report.capture.drifted, true, JSON.stringify(report.infrastructure));
    } finally { await page.close(); }
  });

  /** A script that defines a custom element whose shadow root holds `html`. */
  const element = (name: string, mode: "open" | "closed", html: string) =>
    `<script>customElements.define("${name}", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "${mode}" }).innerHTML = ${JSON.stringify(html).replaceAll("</", "<\\/")}; } })</script>`;
  const cutText = '<div style="width:60px;overflow:hidden;white-space:nowrap">text that its box cuts</div>';
  const unsampled = (report: ScreenReport) => ({ exit: report.exitCode, inventory: report.targetInventory, detail: report.infrastructure.filter((e) => e.kind === "screen-subtree-unsampled").map((e) => e.detail) });
  const unchecked = (omittedCount: number, detail: string) => ({ exit: 4, inventory: { complete: false, omittedCount, reason: "screen/unsampled-subtree" }, detail: [detail] });

  it("never calls a page with an open shadow root or a visible frame clean", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const root = await inspect(`<p>text</p><x-menu id="menu"></x-menu>${element("x-menu", "open", cutText)}`, "shadow-open");
    assert.deepEqual(unsampled(root.report), unchecked(1, "1 shadow root was not checked: #menu"));
    assert.match(formatScreenFailure(root) ?? "", /1 shadow root was not checked: #menu/u);
    const frame = await inspect('<p>text</p><iframe id="map" srcdoc="<p>text</p>"></iframe>', "frame");
    assert.deepEqual(unsampled(frame.report), unchecked(1, "1 frame was not checked: #map"));
    const several = await inspect(`<x-menu id="menu"></x-menu><x-menu></x-menu><iframe id="ad"></iframe><iframe id="map"></iframe>${element("x-menu", "open", cutText)}`, "shadow-and-frames");
    assert.deepEqual(unsampled(several.report), unchecked(4, "2 shadow roots and 2 frames were not checked: #menu, <x-menu>, #ad and 1 more"));
    // Content behind a second root, bare text, and content outside the box of its host.
    for (const html of ['<x-inner style="display:contents"></x-inner>', "bare text", '<div style="height:0"><p style="position:absolute;top:50px;margin:0">text</p></div>']) {
      const { report } = await inspect(`<p>text</p><x-outer id="outer" style="display:contents"></x-outer>${element("x-inner", "open", cutText)}${element("x-outer", "open", html)}`, "shadow-hidden-in-shadow");
      assert.deepEqual(unsampled(report), unchecked(1, "1 shadow root was not checked: #outer"), html);
    }
    // Text that is visible again below a hidden host, without a box of its own.
    const contents = await inspect(`<p>text</p><x-menu id="menu" style="visibility:hidden"></x-menu>${element("x-menu", "open", '<span style="display:contents;visibility:visible">text</span>')}`, "shadow-visible-again");
    assert.deepEqual(unsampled(contents.report), unchecked(1, "1 shadow root was not checked: #menu"));
  });

  it("calls what is too large to look through unchecked, whether its root is open or closed", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const fill = '<script>for (let i = 0; i < 30; i++) (document.querySelector("x-big").shadowRoot ?? document.querySelector("x-big")).append(" ")</script>';
    for (const [mode, detail] of [["open", "1 shadow root was not checked: #big"], ["closed", "1 custom element without readable content was not checked: #big"]] as const) {
      const { report } = await inspect(`<p>text</p><x-big id="big" style="display:block;height:20px"></x-big>${element("x-big", mode, mode === "open" ? "" : cutText)}${fill}`, `shadow-large-${mode}`, { maxTargets: 20 });
      assert.deepEqual(unsampled(report), unchecked(1, detail));
    }
    // A root that holds nothing but such a root is not settled either.
    const inner = await inspect(`<p>text</p><x-outer id="outer"></x-outer>${element("x-big", "open", "")}${element("x-outer", "open", "<x-big></x-big>")}${fill.replaceAll('document.querySelector("x-big")', 'document.querySelector("x-outer").shadowRoot.querySelector("x-big")')}`, "shadow-large-inside", { maxTargets: 20 });
    assert.deepEqual(unsampled(inner.report), unchecked(1, "1 shadow root was not checked: #outer"));
  });

  it("checks a form whose controls are named like the shadow root of an element", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    await cleanPages({ "form-names": '<form><label><input type="radio" name="shadowRoot"> one</label><label><input type="radio" name="shadowRoot"> two</label></form>' });
    const { report } = await inspect(`<x-form id="host"></x-form>${element("x-form", "open", '<form><input type="radio" name="shadowRoot" hidden><input type="radio" name="shadowRoot"></form>')}`, "form-names-in-root");
    assert.deepEqual(unsampled(report), unchecked(1, "1 shadow root was not checked: #host"));
  });

  it("never calls a defined custom element without readable content clean", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    const closed = await inspect(`<p>text</p><x-card id="card"></x-card>${element("x-card", "closed", cutText)}`, "shadow-closed");
    assert.deepEqual(unsampled(closed.report), unchecked(1, "1 custom element without readable content was not checked: #card"));
    // Children that the closed root does not slot are not drawn either.
    const unslotted = await inspect(`<p>text</p><x-card>text <b>and more</b></x-card>${element("x-card", "closed", cutText)}`, "shadow-closed-unslotted");
    assert.deepEqual(unsampled(unslotted.report), unchecked(1, "1 custom element without readable content was not checked: <x-card>"));
    // A name nobody defined is an ordinary element, and a custom element that shows its children is measured.
    const plain = await inspect('<x-unknown style="display:block;height:20px"></x-unknown><x-light id="light"><p>text</p></x-light><script>customElements.define("x-light", class extends HTMLElement {})</script>', "custom-element-light");
    assert.deepEqual([plain.report.exitCode, plain.report.targetInventory.complete], [0, true], JSON.stringify(plain.report.infrastructure));
  });

  it("is not changed by an empty shadow root, slotted content or a hidden frame", async (t) => {
    if (missingBrowser && optional) return t.skip("missing browser");
    // The announcer is what a common framework keeps on every page for screen readers.
    const announcer = '<div role="alert" style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap"><span>The name of this page</span></div>';
    const quiet = await inspect(
      `<x-empty></x-empty><x-slot id="slot">slotted text</x-slot><x-announcer style="position:absolute"></x-announcer><div style="opacity:0"><x-full></x-full></div><x-full style="filter:opacity(0)"></x-full><x-faint></x-faint><x-full style="position:absolute;left:0;top:900px"></x-full><x-shut style="display:block;height:20px;opacity:0"></x-shut><details><summary>more</summary><x-full></x-full></details>` +
      '<iframe hidden></iframe><iframe style="visibility:hidden"></iframe><iframe width="0" height="0" style="border:0"></iframe><iframe width="0" height="0" srcdoc="<p>text</p>"></iframe><iframe style="width:0;height:0;padding:3px"></iframe><iframe style="opacity:0"></iframe><iframe style="position:absolute;left:0;top:900px"></iframe>' +
      element("x-empty", "open", "<style>p{}</style>  ") + element("x-slot", "open", "<style>p{}</style><slot></slot>") + element("x-announcer", "open", announcer) + element("x-full", "open", "<p>text</p>") + element("x-faint", "open", '<div style="filter:opacity(0)"><p>text</p></div>') + element("x-shut", "closed", "<p>text</p>"),
      "unsampled-nothing",
    );
    assert.deepEqual(outcome(quiet.report).findings, []);
    assert.deepEqual(unsampled(quiet.report), { exit: 0, inventory: { complete: true, omittedCount: 0, reason: null }, detail: [] });
    // Slotted content is measured where it stands.
    const slotted = await inspect(`<x-slot><div id="cut" style="width:60px;overflow:hidden;white-space:nowrap">text that its box cuts</div></x-slot>${element("x-slot", "open", "<slot></slot>")}`, "slotted-cut");
    assert.ok(slotted.report.findings.some((f) => f.ruleId === "web/content-clipped" && f.target.selector === "#cut"), JSON.stringify(outcome(slotted.report)));
    // Content that appears in a root while the page is captured is drift.
    const page = await open(`<p>text</p><x-late id="late"></x-late>${element("x-late", "open", "")}`);
    try {
      const { report } = await checkPage(hostPage(page, 640, async (p) => { await p.evaluate(() => { document.getElementById("late")!.shadowRoot!.innerHTML = '<p style="position:absolute;top:100px">late</p>'; }); }), {
        trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "shadow-late", output: { dir: output, screenshot: "viewport" },
      });
      assert.deepEqual([report.exitCode, report.capture.drifted], [4, true], JSON.stringify(report.infrastructure));
      assert.ok((report.capture.driftDetails ?? []).some((d) => d.field === "unsampled" && d.before === 0 && d.after === 1), JSON.stringify(report.capture.driftDetails));
    } finally { await page.close(); }
  });
});
