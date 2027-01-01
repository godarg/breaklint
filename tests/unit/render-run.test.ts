/**
 * The live path and its process-boundary failure.
 *
 * The old test pinned a hard-coded "not built" event. M2d removes that branch, so this test breaks
 * the actual browser-driver boundary and pushes the acquisition result through the real engine.
 * Removing checker-crashed from the catch turns the result into exit 4 and reddens the assertion.
 */

import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, it } from "node:test";

import { buildReport } from "../../src/core/build-report.ts";
import { runDocument, type DocumentInput } from "../../src/core/engine.ts";
import { resolveConfig, toReportConfig } from "../../src/config/resolve.ts";
import { NON_FATAL_INFRA_EVENT_KINDS } from "../../src/core/enums.ts";
import { computeExitReasons } from "../../src/core/exit-reasons.ts";
import {
  canvasAgainSource,
  canvasDeclines,
  canvasStateSource,
  closeBrowserBounded,
  collisionSources,
  discoverLocalAssets,
  documentArtifactKey,
  finalizeEvidenceAcquisition,
  nameLocalFiles,
  explicitlyReferencedLocalRoutes,
  withdrawFatalCleanupDocuments,
  operationalLimitEvents,
  orderedSourceSids,
  paginationApparatusSource,
  paginationStop,
  renderDocuments,
  resolvePagedjs,
  validateRuntimeSidState,
  withPagination,
  type RenderDependencies,
  BROWSER_CLOSE_TIMEOUT_MS,
} from "../../src/acquire/render-run.ts";
import { captureProcessTreeOwnership, ownServerLifecycle, terminateProcessTree, type PageLike, type CdpSessionLike } from "../../src/acquire/browser.ts";
import type { InfraEvent, NotMeasured } from "../../src/core/types.ts";
import type { EvidenceOutcome } from "../../src/render/evidence.ts";
import { writeEvidencePng, type Rasterizer } from "../../src/render/rasterizer.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { spacedHyphen } from "../../src/rules/type/spaced-hyphen.ts";
import { injectSourceIds } from "../../src/source/inject.ts";
import { closeRendererOwnedResourcesBounded } from "../../src/acquire/renderer-cleanup.ts";
import { COLLECTOR_SOURCE, collectorSource } from "../../src/paginate/collector.ts";
import { FREEZE_SOURCE, MAX_DOM_NODES, MAX_MUTATIONS_AFTER_RENDERED, MAX_PAGES } from "../../src/measure/freeze.ts";
import { PRIMITIVES_SOURCE, TEST_PRIMITIVES_CAPABILITY } from "../../src/measure/primitives.ts";

const OPTIONS = {
  outDir: ".tmp/render-run-test",
  evidenceBinding: true,
  sourceMapInjection: true,
  network: { mode: "offline" as const, allowed: [] },
  locale: "de-DE",
};

/** Explicit supported CDP boundary for mocks whose intended failure happens after network setup. */
const emptyNetworkSession = async (): Promise<CdpSessionLike> => ({
  on() {}, async send<R>() { return {} as R; }, async detach() {},
});

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForObserved<T>(observe: () => T, accept: (value: T) => boolean, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = observe();
  while (!accept(value) && Date.now() < deadline) {
    await wait(5);
    value = observe();
  }
  assert.ok(accept(value), `observable state did not arrive within ${timeoutMs} ms`);
  return value;
}

describe("renderer ownership cleanup order", () => {
  it("does not start browser cleanup before rasterizer cleanup settles", async () => {
    let releaseRasterizer!: () => void;
    const rasterizerSettled = new Promise<void>((resolve) => { releaseRasterizer = resolve; });
    const events: string[] = [];
    const cleanup = closeRendererOwnedResourcesBounded(
      async () => {
        events.push("rasterizer:start");
        await rasterizerSettled;
        events.push("rasterizer:end");
        return null;
      },
      async () => {
        events.push("browser:start");
        return null;
      },
      10_000,
    );
    await Promise.resolve();
    assert.deepEqual(events, ["rasterizer:start"]);
    releaseRasterizer();
    assert.deepEqual(await cleanup, { rasterizerError: null, browserError: null });
    assert.deepEqual(events, ["rasterizer:start", "rasterizer:end", "browser:start"]);
  });

  it("still starts bounded browser cleanup after a hung rasterizer head start", async () => {
    let announceBrowser!: () => void;
    const browserStarted = new Promise<void>((resolve) => { announceBrowser = resolve; });
    void closeRendererOwnedResourcesBounded(
      () => new Promise<string | null>(() => undefined),
      async () => {
        announceBrowser();
        return null;
      },
      1,
    );
    await browserStarted;
  });
});

function detachedNode(source: string) {
  return spawn(process.execPath, ["-e", source], { detached: true, stdio: "ignore" });
}

/** Run the acquisition result through the engine, exactly as the CLI does. */
function exitCodeFor(documents: Awaited<ReturnType<typeof renderDocuments>>["documents"]): number {
  const outcomes = documents.map((d) =>
    runDocument(d, { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} }),
  );
  return buildReport({
    outcomes,
    failOn: "error",
    startedAt: new Date(0).toISOString(),
    durationMs: 0,
    rulesRun: 0,
    toolVersion: "test",
    commit: null,
    mode: "live",
    source: "rendered",
    environment: {
      browserVersion: "test",
      platform: "test",
      rendererPath: null,
      rendererPresent: false,
      layoutSource: { engine: "pagedjs", version: "0.4.3" },
      rasterizer: null,
      rasterizerVersion: null,
      textPositionExtractor: null,
      fontFamiliesResolved: [],
      locale: "de-DE",
    },
    config: toReportConfig(resolveConfig({
      file: undefined,
      cli: { only: ["layout/widow"], disable: ["layout/widow"] },
    }), { interventions: [], networkBlocked: 0 }),
  }).exitCode;
}

describe("the live path fails closed at its process boundary", () => {
  it("closes an owned loopback server with an intentionally open socket and releases its port", async () => {
    const server = createServer(() => undefined);
    const lifecycle = ownServerLifecycle(server);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    // Wait for the server-side "connection" event, not for a fixed 10 ms: under a loaded
    // scheduler the accept can land after the sleep, and the positive control would fail for
    // a reason unrelated to the property under test (2026-09-02, Dargel WI parallelbetrieb).
    const accepted = once(server, "connection");
    const socket = createConnection({ host: "127.0.0.1", port: address.port });
    await once(socket, "connect");
    await accepted;
    assert.equal(lifecycle.openSockets(), 1, "the positive-control socket never reached the owned server");
    // The property is "close does not wait for the intentionally open socket". It is carried
    // by the null result: had close() waited for the socket's natural end, the 250 ms race
    // timer would have resolved first and close() would report the server as unverified
    // (non-null). A wall-clock bound on top of that measured scheduler latency, not the
    // property, and could fail in a 469-test parallel run for no defect.
    assert.equal(await lifecycle.close(250), null);
    assert.equal(server.listening, false);
    assert.equal(lifecycle.openSockets(), 0);
    // The server destroys its end synchronously (openSockets() === 0 above); the CLIENT socket
    // learns about it asynchronously. Observed 2 of 5 runs red on the immediate check under
    // load (2026-09-02) — wait for the observable, bounded by the shared helper.
    await waitForObserved(() => socket.destroyed, (destroyed) => destroyed === true);
    const refusal = createConnection({ host: "127.0.0.1", port: address.port });
    const [error] = await once(refusal, "error") as [NodeJS.ErrnoException];
    assert.equal(error.code, "ECONNREFUSED", "the supposedly closed loopback port still accepted a connection");
  });

  it("inserts the harness at the parser's real body end tag, never at authored lookalikes", () => {
    const source = `<!doctype html><body><script>const marker = '</body>';</script></body><!-- </body> -->`;
    const rendered = withPagination(source, "window.Paged = Paged;", false);
    const harness = rendered.indexOf('if ("Paged" in window)');
    assert.ok(harness > rendered.indexOf("const marker"));
    assert.ok(harness < rendered.indexOf("</body><!--"));
    assert.ok(rendered.endsWith("<!-- </body> -->"));
  });

  it("keeps collector/freeze state closed and removes author-callable pagination endpoints", () => {
    assert.equal(/\bpublish\s*:/u.test(PRIMITIVES_SOURCE), false, "generic author-callable publish returned");
    assert.equal(/\block\s*:/u.test(PRIMITIVES_SOURCE), false, "generic author-callable lock returned");
    assert.equal(COLLECTOR_SOURCE.includes("window.__blCollector ="), false);
    assert.ok(COLLECTOR_SOURCE.includes("P.installCollector("));
    assert.ok(FREEZE_SOURCE.includes("P.publishFreeze(\"breaklint-static-test-capability\", freezeParts)"));
    const rendered = withPagination("<body><p>x</p></body>", "window.Paged = Paged;", true);
    assert.equal(rendered.includes("__blPaginationStatus"), false);
    assert.equal(rendered.includes("__blStartPagination"), false);
    assert.equal(rendered.includes("installCollector"), false);
    assert.equal(rendered.includes("lockPagination"), false);
    const apparatus = paginationApparatusSource(TEST_PRIMITIVES_CAPABILITY);
    assert.ok(apparatus.includes('P.lockPagination("breaklint-static-test-capability", Previewer.prototype, "preview", guardedPreview)'));
    assert.ok(apparatus.includes("P.integrityRecordPreview"));
    const productionCollector = collectorSource(TEST_PRIMITIVES_CAPABILITY, "nonce-test");
    assert.equal(productionCollector.includes("__BREAKLINT_COLLECTOR_CAPABILITY__"), false);
    assert.equal(productionCollector.match(/breaklint-static-test-capability/gu)?.length, 3);
  });

  it("rejects source-id removal, swaps and duplicate runtime ownership", () => {
    assert.deepEqual(validateRuntimeSidState(["bl-a", "bl-b"], {
      sidMutations: 0, mutationRecordsAfterRendered: 0, paginationPreviewCalls: 0, sids: ["bl-a", "bl-b"],
    }), []);
    assert.deepEqual(validateRuntimeSidState(["bl-a", "bl-b"], {
      sidMutations: 0, mutationRecordsAfterRendered: 0, paginationPreviewCalls: 1,
      sids: ["bl-a", "bl-a", "bl-b", "bl-b"],
    }), [], "contiguous Paged.js fragments are legitimate repeated ownership");
    for (const status of [
      { sidMutations: 1, mutationRecordsAfterRendered: 0, paginationPreviewCalls: 0, sids: ["bl-b", "bl-a"] },
      { sidMutations: 0, mutationRecordsAfterRendered: 0, paginationPreviewCalls: 0, sids: [] },
      { sidMutations: 0, mutationRecordsAfterRendered: 0, paginationPreviewCalls: 0, sids: ["bl-a", "bl-a"] },
    ]) assert.ok(validateRuntimeSidState(["bl-a", "bl-b"], status).length > 0);
    assert.deepEqual(validateRuntimeSidState(["bl-a", "bl-b"], {
      sidMutations: 0, mutationRecordsAfterRendered: 0, paginationPreviewCalls: 1,
      sids: ["bl-a", "bl-b", "bl-a"],
    }), [], "a later fragment of an already-owned source block is not a reordered first occurrence");
  });

  it("tells pages that end before the document from source ids that are wrong", () => {
    const status = (sids: string[], over: object = {}) => ({ sidMutations: 0, mutationRecordsAfterRendered: 0, paginationPreviewCalls: 1, sids, ...over });
    const expected = ["a", "b", "c", "d", "e"];
    assert.deepEqual(paginationStop(expected, status(["a", "b", "a", "c"])), { missing: 2, first: "d" });
    // A fixed element at the end of the source stands on the earlier pages, and is missing on the last.
    assert.deepEqual(paginationStop(expected, status(["a", "b"], { pageCount: 3, pageBoxSids: [{ sid: "e", page: 1, beforeArea: true }] })), { missing: 2, first: "c" });
    for (const [why, sids, over] of [
      ["complete", expected], ["nothing on a page", []], ["a hole in the middle", ["a", "b", "d", "e"]], ["another order", ["b", "a", "c"]],
      ["changed ids", ["a", "b"], { sidMutations: 1 }], ["a displaced element", ["a", "b"], { displacedSids: ["c"] }], ["an unknown id", ["a", "x", "b"]],
      ["an unknown id in the margin", ["a", "b"], { marginSids: ["zz"] }], ["an unknown id in a page box", ["a", "b"], { pageBoxSids: [{ sid: "zz", page: 1, beforeArea: true }] }],
    ] as [string, string[], object?][]) assert.equal(paginationStop(expected, status(sids, over)), null, why);
  });

  it("orders more than ten thousand source IDs by source offset, not lexical suffix", () => {
    const map = Object.fromEntries(Array.from({ length: 10_001 }, (_, index) => [
      `s${String(index).padStart(4, "0")}`,
      {
        file: "large.html", line: index + 1, column: 1, offset: index * 10,
        endLine: index + 1, endColumn: 2, endOffset: index * 10 + 1,
        coordinateSystem: "utf8-bytes-unicode-codepoints-v1" as const,
      },
    ]));
    const ordered = orderedSourceSids(map);
    assert.equal(ordered.length, 10_001);
    assert.deepEqual(ordered.slice(998, 1_003), ["s0998", "s0999", "s1000", "s1001", "s1002"]);
    assert.equal(ordered.at(-1), "s10000");
  });

  it("enforces every §13.3 structural/mutation threshold at the exact red edge", () => {
    assert.deepEqual(operationalLimitEvents({
      pages: MAX_PAGES, domNodes: MAX_DOM_NODES, mutationsAfterRendered: MAX_MUTATIONS_AFTER_RENDERED,
      resourceLimit: null,
    }), []);
    const events = operationalLimitEvents({
      pages: MAX_PAGES + 1, domNodes: MAX_DOM_NODES + 1,
      mutationsAfterRendered: MAX_MUTATIONS_AFTER_RENDERED + 1,
      resourceLimit: { maxResourceBytes: 10, resourceBytes: 11, resource: "https://example.invalid/a" },
    });
    assert.deepEqual(events.map((event) => event.kind), ["limit-exceeded", "document-not-quiescent", "limit-exceeded"]);
  });

  it("short-circuits the script-bearing control arm at the common pre-pagination limit gate", async () => {
    const fixtureRoot = mkdtempSync(join(tmpdir(), "breaklint-control-limit-"));
    const fixture = join(fixtureRoot, "control-limit.html");
    writeFileSync(fixture, "<!doctype html><script>window.author = true</script><p>x</p>");
    let apparatusCalls = 0;
    let pagesClosed = 0;
    let contextsClosed = 0;
    const page = {
      async goto() {}, async setContent() {}, async waitForFunction() {}, async emulateMediaType() {},
      async setViewport() {}, async pdf() { return new Uint8Array(); }, on() {},
      async evaluateOnNewDocument() {}, async setRequestInterception() {}, createCDPSession: emptyNetworkSession,
      async evaluate(source: string) {
        if (source.includes("domNodes:")) return { pages: 0, domNodes: MAX_DOM_NODES + 1 };
        if (source.includes("lockPagination(")) apparatusCalls += 1;
        throw new Error("control proceeded past its early operational limit");
      },
      async close() { pagesClosed += 1; },
    } as unknown as PageLike;
    try {
      const result = await renderDocuments([fixture], OPTIONS, {
        async launchBrowser() {
          return { executablePath: "/fake", detail: "", browser: {
            async newPage() { throw new Error("default context forbidden"); },
            async createBrowserContext() {
              return { async newPage() { return page; }, async close() { contextsClosed += 1; } };
            },
            async version() { return "Fake/1"; }, async close() {},
          } };
        },
        async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
      });
      assert.equal(apparatusCalls, 0);
      assert.equal(pagesClosed, 1);
      assert.equal(contextsClosed, 1);
      assert.ok(result.documents[0]!.infrastructure.some((event) => event.kind === "limit-exceeded"));
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  it("reports files for --out to keep away from without serving them", async () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-local-resources-"));
    const real = realpathSync(root);
    try {
      const html = '<!doctype html><base href="images/"><base href="second/"><link rel="stylesheet" href="/style.css">' +
        `<style>@import"inline.css";@import"it's.css";</style><p style='background:url("deco.png")'>x</p>` +
        '<img src="photo.png" srcset="cat,dog.png 1x, a.png 2x,b.png">';
      writeFileSync(join(root, "doc.html"), html);
      writeFileSync(join(root, "style.css"), '@import"tight.css";@import "loose.css";p{color:red}');
      for (const name of ["tight.css", "loose.css", "cat,dog.png"]) writeFileSync(join(root, name), "");
      mkdirSync(join(root, "images"));
      writeFileSync(join(root, "images/photo.png"), "");
      // Served is what the browser asks for: names in the document start from its first `<base href>`.
      assert.deepEqual([...discoverLocalAssets(html, join(root, "doc.html")).keys()].sort(), ["/images/photo.png", "/loose.css", "/style.css", "/tight.css"]);

      const page = {
        async goto(url: string) {
          assert.equal((await fetch(new URL("/data/by%20script.json", url))).status, 403);
          throw new Error("the unit page stops after its request");
        },
        async setContent() {}, async waitForFunction() {}, async emulateMediaType() {}, async setViewport() {},
        async pdf() { return new Uint8Array(); }, on() {}, async evaluateOnNewDocument() {}, async setRequestInterception() {},
        createCDPSession: emptyNetworkSession, async evaluate() { throw new Error("not reached"); }, async close() {},
      } as unknown as PageLike;
      const result = await renderDocuments([join(root, "doc.html")], OPTIONS, {
        async launchBrowser() {
          return { executablePath: "/fake", detail: "", browser: {
            async newPage() { throw new Error("default context forbidden"); },
            async createBrowserContext() { return { async newPage() { return page; }, async close() {} }; },
            async version() { return "Fake/1"; }, async close() {},
          } };
        },
        async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
      });
      const found = new Set(result.localResources.map((path) => path.replace(real, "").replace(root, "")));
      for (const name of [
        "/style.css", "/tight.css", "/loose.css", "/data/by script.json",
        "/images/inline.css", "/images/it's.css", "/images/deco.png", "/images/photo.png", "/images/cat,dog.png", "/images/a.png", "/images/b.png",
        "/photo.png", "/cat,dog.png",
      ]) assert.ok(found.has(name), `${name} is missing from ${[...found].join(" ")}`);
      assert.equal([...found].some((name) => name.includes("second")), false, "only the first base counts");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("looks a percent-encoded name up as the browser asks for it, and lets no escape leave the folder", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-encoded-names-"));
    try {
      mkdirSync(join(root, "site/größe"), { recursive: true });
      for (const name of ["mein stil.css", "50%.css", "50% größer.css", "%FC x.css", "..thema.css", "100%25.png", "größe/bild #1.png"]) writeFileSync(join(root, "site", name), "");
      writeFileSync(join(root, "secret.css"), "");
      const served = (html: string): string[] => [...discoverLocalAssets(html, join(root, "site/doc.html")).keys()].sort();
      assert.deepEqual(served('<link rel="stylesheet" href="mein%20stil.css"><img src="gr%C3%B6%C3%9Fe/bild%20%231.png">'), ["/größe/bild #1.png", "/mein stil.css"]);
      // Decoded once: `%2525` is `%25`. A malformed escape is part of the name, for the browser too.
      assert.deepEqual(served('<link rel="stylesheet" href="50%.css"><img src="100%2525.png">'), ["/100%25.png", "/50%.css"]);
      // One malformed escape says nothing about the others: the browser asks for `/50%%20gr%C3%B6%C3%9Fer.css` and `/%FC%20x.css`.
      assert.deepEqual(served('<link rel="stylesheet" href="50% größer.css"><link rel="stylesheet" href="%FC x.css">'), ["/%FC x.css", "/50% größer.css"]);
      assert.deepEqual(served('<link rel="stylesheet" href="50%%20gr%C3%B6%C3%9Fer.css"><link rel="stylesheet" href="%FC%20x.css">'), ["/%FC x.css", "/50% größer.css"]);
      // A name that begins with two dots lies in the folder.
      assert.deepEqual(served('<link rel="stylesheet" href="..thema.css"><link rel="stylesheet" href="./..thema.css">'), ["/..thema.css"]);
      for (const escape of ["../secret.css", "50%/../../secret.css", "50%/%2e%2e/../secret.css", "..%2Fsecret.css", "%2e%2e/secret.css", "%2E%2E%2Fsecret.css", "a%00.css", "a%5Cb.css"]) {
        assert.throws(() => served(`<link rel="stylesheet" href="${escape}">`), /absent or outside the document root/u, escape);
        assert.deepEqual(served(`<img src="${escape}">`), [], escape);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds the files a stylesheet names in every spelling, and none that only looks like one", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-css-spelling-"));
    try {
      for (const folder of ["img", "assets"]) mkdirSync(join(root, folder));
      for (const name of ["blatt(2).svg", "mein bild.svg", "a.svg", "b.svg", "c;d.svg", "\ufffdz.svg", "e.css", "x,y.svg", "img/ok.svg", "assets/site.css", "assets/grund.svg"]) writeFileSync(join(root, name), "");
      const served = (html: string): string[] => [...discoverLocalAssets(html, join(root, "doc.html")).keys()].sort();
      const css = (value: string): string[] => served(`<style>.b { background-image: ${value} }</style>`);
      assert.deepEqual(css('image-set("blatt(2).svg" 1x, url(a.svg) 2x type("b.svg"))'), ["/a.svg", "/blatt(2).svg"]);
      assert.deepEqual(css("-webkit-image-set('a.svg' 1x)"), ["/a.svg"]);
      for (const name of ["url(mein\\ bild.svg)", "url(mein\\20 bild.svg)", 'url("mein\\000020bild.svg")', "url( 'mein bild.svg' )", 'URL("mein bild.svg")']) assert.deepEqual(css(name), ["/mein bild.svg"], name);
      assert.deepEqual(css("url(c;d.svg)"), ["/c;d.svg"]);
      // No character of Unicode: the browser takes U+FFFD. And an escaped backslash is one, which it reads as a slash.
      assert.deepEqual(css('url("\\110000 z.svg")'), ["/\ufffdz.svg"]);
      assert.deepEqual(css('url("\\\\a.svg")'), ["/a.svg"]);
      assert.deepEqual(css('url("img\\\\ok.svg")'), ["/img/ok.svg"]);
      assert.deepEqual(served('<img src="img\\ok.svg"><img src="\\\\server\\a.svg"><img src="..\\..\\x.svg">'), ["/img/ok.svg"]);
      assert.deepEqual(css('url("/img//ok.svg")'), ["/img/ok.svg"]);
      assert.deepEqual(css('none; content: "url(a.svg)"; /* url(b.svg) */ color: red'), []);
      // A string without its end stops at the line, and what follows is read again.
      assert.deepEqual(css('none; content: "offen\n } .c { background: url(a.svg)'), ["/a.svg"]);
      assert.deepEqual(served('<style>@import"e.css";</style>'), ["/e.css"]);
      assert.deepEqual(served('<style>@import url("e.css") screen; .b { content: "a.svg" }</style>'), ["/e.css"]);
      assert.deepEqual(served('<table background="a.svg"><tr><td background="b.svg">x</td></tr></table><p background="c;d.svg">x</p>'), ["/a.svg", "/b.svg"]);
      assert.deepEqual(served('<link rel="preload" as="image" imagesrcset="a.svg 1x, b.svg 2x"><img srcset="x,y.svg 1x">'), ["/a.svg", "/b.svg", "/x,y.svg"]);
      // `<base href>` counts for the document and not for its stylesheets.
      writeFileSync(join(root, "assets/site.css"), ".b { background: url(grund.svg) }");
      assert.deepEqual(served('<base href="/assets/"><link rel="stylesheet" href="site.css">'), ["/assets/grund.svg", "/assets/site.css"]);
      assert.deepEqual(served('<base href="assets/x.html?y"><base href="/img/"><link rel="stylesheet" href="site.css">'), ["/assets/grund.svg", "/assets/site.css"]);
      // The browser takes neither of these for a base.
      for (const base of ["data:text/html,x", "javascript:1"]) assert.deepEqual(served(`<base href="${base}"><img src="a.svg">`), ["/a.svg"], base);
      // The one icon a browser asks for unnamed is `/favicon.ico`; whether the document names it depends on its base too.
      const named = (html: string): boolean => explicitlyReferencedLocalRoutes(html, "/docs/x.html", new Map()).has("/favicon.ico");
      assert.deepEqual(['<base href="/">', "", '<base href="../">', '<base href="https://example.org/">'].map((base) => named(`${base}<link rel="icon" href="favicon.ico">`)), [true, false, true, false]);
      assert.deepEqual(served('<base href="https://example.org/"><link rel="stylesheet" href="site.css"><img src="a.svg">'), []);
      // Named as the author wrote it, never by its place on this machine.
      const missing = (html: string): string => { try { served(html); return ""; } catch (error) { return (error as Error).message; } };
      assert.equal(missing('<link rel="stylesheet" href="css/site.css?v=2">'), "required document resource is missing: css/site.css");
      assert.equal(missing('<link rel="stylesheet" href="a.svg/site.css">'), "required document resource is missing: a.svg/site.css");
      assert.match(missing('<base href="/web/"><link rel="stylesheet" href="site.css">'), /^required document resource is missing: \/web\/site\.css\. .* pass --root <folder of the website>$/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads long words and many comments in a stylesheet in a time that grows with them only", () => {
    // Each took seconds to minutes with a pattern that tries again at every letter or splits comments in every way.
    for (const css of [`.${"abcdefgh".repeat(12_500)}{}`, `@import ${"/* k */ ".repeat(60)}x`]) {
      const began = performance.now();
      assert.equal(discoverLocalAssets(`<style>${css}</style>`, join(tmpdir(), "x.html")).size, 0);
      assert.ok(performance.now() - began < 2_000, css.slice(0, 20));
    }
    const folder = mkdtempSync(join(tmpdir(), "breaklint-comments-"));
    try {
      writeFileSync(join(folder, "x.html"), `<style>@import ${"/* k */ ".repeat(60)}"x.css"; /* url(alt.svg) */</style>`);
      const names: string[] = [];
      assert.equal(nameLocalFiles(join(folder, "x.html"), (path) => names.push(basename(path)), { bytes: 10_000 }), true);
      assert.ok(names.includes("x.css") && names.includes("alt.svg"), names.join());
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it("lists the files of a document in its own encoding, and says when there may be more", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-names-")));
    try {
      mkdirSync(join(root, "site/docs"), { recursive: true });
      const list = (html: string | Buffer, siteRoot?: string): { complete: boolean; names: string[] } => {
        const file = join(root, "site/docs/x.html");
        writeFileSync(file, html);
        const names: string[] = [];
        return { complete: nameLocalFiles(file, (path) => names.push(path.replace(`${root}/site`, "")), { bytes: 10_000 }, siteRoot), names };
      };
      // "стиль" in windows-1251; the stylesheet says its own encoding, or follows the document.
      const style = Buffer.from([0xf1, 0xf2, 0xe8, 0xeb, 0xfc]).toString("latin1");
      for (const meta of ['<meta charset="windows-1251">', "<meta http-equiv='Content-Type' content='text/html; charset=windows-1251'>"]) {
        writeFileSync(join(root, "site/docs/стиль.css"), Buffer.from(`p { background: url(${style}.png) }`, "latin1"));
        const found = list(Buffer.from(`${meta}<link rel="stylesheet" href="${style}.css">`, "latin1"));
        assert.ok(found.names.includes("/docs/стиль.css") && found.names.includes("/docs/стиль.png"), found.names.join());
        assert.equal(found.complete, true);
      }
      writeFileSync(join(root, "site/docs/a.css"), Buffer.from(`@charset "windows-1251"; p { background: url(${style}.png) }`, "latin1"));
      assert.deepEqual([list('<link rel="stylesheet" href="a.css">').names.includes("/docs/стиль.png"), list('<link rel="stylesheet" href="a.css">').complete], [true, true]);
      // Nothing says how to read it, or what it says cannot be: the names are a guess.
      for (const meta of ["", '<meta charset="utf-8">', '<meta charset="unbekannt">']) assert.equal(list(Buffer.from(`${meta}<img src="${style}.png">`, "latin1")).complete, false, meta);
      // A stylesheet that cannot be read may name more, and so may what nobody ran.
      writeFileSync(join(root, "site/docs/b.css"), Buffer.from("p { background: url(a.png) }", "utf16le"));
      for (const html of ['<link rel="stylesheet" href="b.css">', '<script>fetch("data.json")</script>', '<p onclick="lade()">x</p>', '<iframe src="teil.html"></iframe>', "\u001b$B<p>x</p>"]) {
        assert.equal(list(html).complete, false, html);
      }
      assert.equal(list("<p>x</p>").complete, true);
      // The browser stops `..` at the root.
      assert.ok(list('<base href="../../../assets/"><img src="x.png">', join(root, "site")).names.includes("/assets/x.png"));
      assert.ok(list('<img src="../../x.png">', join(root, "site")).names.includes("/x.png"));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("caps a referenced local resource before read and keeps duplicate evidence keys disjoint", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-resource-cap-"));
    try {
      writeFileSync(join(root, "doc.html"), "fixture");
      writeFileSync(join(root, "asset.bin"), "too large");
      writeFileSync(join(root, "large.css"), "p { color: red; }");
      assert.throws(
        () => discoverLocalAssets('<img src="asset.bin">', join(root, "doc.html"), 1),
        /resource byte limit exceeded/u,
      );
      assert.throws(
        () => collisionSources('<link rel="stylesheet" href="large.css">', join(root, "doc.html"), 1),
        /resource byte limit exceeded/u,
      );
      const first = documentArtifactKey(join(root, "doc.html"), 0, "run-a");
      const second = documentArtifactKey(join(root, "doc.html"), 1, "run-a");
      const nextRun = documentArtifactKey(join(root, "doc.html"), 0, "run-b");
      assert.notEqual(first, second);
      assert.notEqual(first, nextRun);
      assert.match(first, /^run-a-0001-/u);
      assert.match(second, /^run-a-0002-/u);
      const exclusive = join(root, "evidence.png");
      writeEvidencePng(exclusive, Uint8Array.of(1));
      assert.throws(() => writeEvidencePng(exclusive, Uint8Array.of(2)), /EEXIST/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("closes the browser when browser.version fails during startup", async () => {
    const profile = mkdtempSync(join(tmpdir(), "breaklint-chrome-profile-unit-"));
    writeFileSync(join(profile, "sentinel"), "owned");
    let closed = 0;
    let rasterizerOpened = 0;
    const result = await renderDocuments([], OPTIONS, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome",
          userDataDir: profile,
          detail: "",
          browser: {
            async newPage() { throw new Error("not reached"); },
            async version() { throw new Error("version channel reset"); },
            async close() { closed += 1; },
          },
        };
      },
      async openRasterizer() { rasterizerOpened += 1; return { rasterizer: null, detail: "not reached" }; },
    });
    assert.equal(result.fatal?.exitCode, 3);
    assert.match(result.fatal?.message ?? "", /browser\.version.*version channel reset/u);
    assert.equal(closed, 1);
    assert.equal(rasterizerOpened, 0);
    assert.equal(existsSync(profile), false);
  });

  it("removes an explicitly owned profile after a normal browser close", async () => {
    const profile = mkdtempSync(join(tmpdir(), "breaklint-chrome-profile-unit-"));
    writeFileSync(join(profile, "sentinel"), "owned");
    const result = await renderDocuments([], OPTIONS, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome", userDataDir: profile, detail: "",
          browser: {
            async newPage() { throw new Error("not reached"); },
            async version() { return "Fake/1"; },
            async close() {},
          },
        };
      },
      async openRasterizer() { return { rasterizer: null, detail: "not installed in unit" }; },
    });
    assert.equal(result.fatal, null);
    assert.equal(existsSync(profile), false);
  });

  it("closes the browser when rasterizer startup throws", async () => {
    let closed = 0;
    const result = await renderDocuments([], OPTIONS, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome",
          detail: "",
          browser: {
            async newPage() { throw new Error("not reached"); },
            async version() { return "Fake/1"; },
            async close() { closed += 1; },
          },
        };
      },
      async openRasterizer() { throw new Error("rasterizer control channel reset"); },
    });
    assert.equal(result.fatal?.exitCode, 3);
    assert.match(result.fatal?.message ?? "", /openRasterizer.*rasterizer control channel reset/u);
    assert.equal(closed, 1);
  });

  it("reports browser.process failures instead of throwing out of startup cleanup", async () => {
    const result = await renderDocuments([], OPTIONS, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome",
          detail: "",
          browser: {
            async newPage() { throw new Error("not reached"); },
            async version() { throw new Error("version failed"); },
            process() { throw new Error("process handle failed"); },
            async close() { throw new Error("close failed"); },
          },
        };
      },
      async openRasterizer() { return { rasterizer: null, detail: "not reached" }; },
    });
    assert.equal(result.fatal?.exitCode, 3);
    assert.match(result.fatal?.message ?? "", /browser\.process failed: process handle failed/u);
  });

  it("terminates and rechecks an isolated process group, including a child born after SIGTERM", async (t) => {
    if (process.platform === "win32") return t.skip("POSIX process groups are unsupported on Windows");
    const child = detachedNode(`
      const { spawn } = require("node:child_process");
      spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      process.on("SIGTERM", () => {
        spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      });
      setInterval(() => {}, 1000);
    `);
    child.unref();
    assert.ok(child.pid);
    await waitForObserved(
      () => captureProcessTreeOwnership(child.pid!),
      (ownership) => (ownership?.initialPids.length ?? 0) >= 2,
    );
    const termination = await terminateProcessTree(child.pid);
    assert.equal(termination.groupSafe, true);
    assert.ok(termination.initialPids.length >= 2, "the initial process tree was not observed");
    assert.equal(termination.killSent, true, "the SIGTERM-resistant group never reached SIGKILL");
    assert.deepEqual(termination.survivingPids, []);
    assert.equal(termination.verified, true);
  });

  it("never signals caller or group siblings when the browser process group is shared", async () => {
    const root = 41_001, child = 41_002, sibling = 41_003;
    const alive = new Set([root, child, sibling, process.pid]);
    const signalled: number[] = [];
    const table = [
      { pid: root, ppid: 1, pgid: 77 },
      { pid: child, ppid: root, pgid: 77 },
      { pid: sibling, ppid: 1, pgid: 77 },
      { pid: process.pid, ppid: 1, pgid: 77 },
    ];
    const result = await terminateProcessTree(root, () => table, {
      alive: (pid) => alive.has(pid),
      signal(pid) { signalled.push(pid); alive.delete(Math.abs(pid)); },
      async wait() {},
    });
    assert.equal(result.groupSafe, false);
    assert.deepEqual(result.initialPids, [root, child]);
    assert.deepEqual(signalled.sort((a, b) => a - b), [root, child]);
    assert.equal(signalled.includes(process.pid), false);
    assert.equal(signalled.includes(sibling), false);
    assert.equal(result.verified, true);
  });

  it("kills a reparented child from the pre-close isolated process-group ownership snapshot", async () => {
    const root = 42_420, child = 42_421;
    const alive = new Set([child]);
    const signals: Array<[number, NodeJS.Signals]> = [];
    // This is the state after browser.close(): the root has gone, and its child was adopted by
    // launchd/init but retained the former isolated PGID. Without the pre-close ownership record,
    // the old code saw neither a root nor a descendant and returned verified:true without a signal.
    const result = await terminateProcessTree(
      root,
      () => [{ pid: child, ppid: 1, pgid: root }],
      {
        alive: (pid) => alive.has(pid),
        signal(pid, signal) {
          signals.push([pid, signal]);
          if (pid === -root) alive.delete(child);
        },
        async wait() {},
      },
      { pgid: root, groupSafe: true, initialPids: [root, child] },
    );
    assert.deepEqual(signals, [[-root, "SIGTERM"]], "the reparented child was silently certified instead of signalled");
    assert.deepEqual(result.survivingPids, []);
    assert.equal(result.verified, true);
  });

  it("captures and terminates a root descendant that has left the isolated browser process group", async () => {
    const root = 42_430, detachedChild = 42_431;
    const alive = new Set([root, detachedChild]);
    const table = [
      { pid: root, ppid: 1, pgid: root },
      { pid: detachedChild, ppid: root, pgid: detachedChild },
    ];
    const ownership = captureProcessTreeOwnership(root, () => table, (pid) => alive.has(pid));
    assert.deepEqual(ownership?.initialPids, [root, detachedChild]);
    const signals: number[] = [];
    const result = await terminateProcessTree(root, () => table, {
      alive: (pid) => alive.has(pid),
      signal(pid) {
        signals.push(pid);
        if (pid === -root) alive.delete(root);
        else alive.delete(pid);
      },
      async wait() {},
    }, ownership);
    assert.ok(signals.includes(-root));
    assert.ok(signals.includes(detachedChild), "the descendant outside the group was not signalled");
    assert.equal(result.verified, true);
  });

  it("verifies the PID tree even when browser.close resolves", async () => {
    let verified = 0;
    let captured = 0;
    let forwarded: { pgid: number | null; groupSafe: boolean; initialPids: number[] } | null | undefined;
    const error = await closeBrowserBounded({
      async newPage() { throw new Error("not reached"); }, async version() { return "Fake/1"; },
      process() { return { pid: 71_001 }; }, async close() {},
    }, async (pid, _readTable, _operations, ownership) => {
      verified += 1;
      forwarded = ownership;
      return {
        rootPid: pid, pgid: pid, initialPids: [pid], survivingPids: [pid], groupSafe: true,
        termSent: true, killSent: true, verified: false,
      };
    }, (pid) => {
      captured += 1;
      return { pgid: pid, groupSafe: true, initialPids: [pid] };
    });
    assert.equal(verified, 1);
    assert.equal(captured, 1);
    assert.deepEqual(forwarded, { pgid: 71_001, groupSafe: true, initialPids: [71_001] });
    assert.match(error ?? "", /survivors=71001/u);
  });

  it("refuses a resolved browser close when pre-close process ownership could not be observed", async () => {
    const error = await closeBrowserBounded({
      async newPage() { throw new Error("not reached"); }, async version() { return "Fake/1"; },
      process() { return { pid: 71_002 }; }, async close() {},
    }, async (pid) => ({
      rootPid: pid, pgid: null, initialPids: [], survivingPids: [], groupSafe: false,
      termSent: false, killSent: false, verified: true,
    }), () => null);
    assert.match(error ?? "", /pre-close process ownership unavailable/u);
  });

  it("does not mistake an already-gone root for an empty ownership snapshot", () => {
    const root = 42_420;
    const child = 42_421;
    const ownership = captureProcessTreeOwnership(root, () => [{ pid: child, ppid: 1, pgid: root }]);
    assert.equal(ownership, null, "a reparented child cannot establish ownership after its root vanished");
  });

  it("never verifies termination when a fresh ps table is unreadable", async () => {
    const absentPid = 999_999_999;
    let reads = 0;
    const termination = await terminateProcessTree(absentPid, () => {
      reads += 1;
      if (reads === 1) return [{ pid: absentPid, ppid: 1, pgid: absentPid }];
      throw new Error("ps unavailable after signal");
    });
    assert.equal(termination.verified, false);
    assert.ok(reads >= 2, "the verifier never attempted a fresh process-table read");
  });

  it("kills the known root but reports renderer-not-terminated when the initial ps table is unreadable", async (t) => {
    if (process.platform === "win32") return t.skip("POSIX process groups are unsupported on Windows");
    const child = detachedNode("setInterval(() => {}, 1000)");
    child.unref();
    const pid = child.pid;
    assert.ok(pid);
    const profile = mkdtempSync(join(tmpdir(), "breaklint-chrome-profile-unit-"));
    writeFileSync(join(profile, "sentinel"), "owned");
    const page: PageLike = {
      async goto() { throw new Error("stop before measurement"); },
      async setContent() {}, async evaluate() { throw new Error("not reached"); },
      async waitForFunction() {}, async emulateMediaType() {}, async setViewport() {},
      async pdf() { return new Uint8Array(); }, on() {}, async evaluateOnNewDocument() {},
      async setRequestInterception() {}, async close() {},
    };
    const result = await renderDocuments(["README.md"], OPTIONS, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome", userDataDir: profile, detail: "",
          browser: {
            async newPage() { return page; }, async version() { return "Fake/1"; },
            process() { return { pid }; }, async close() { throw new Error("close channel failed"); },
          },
        };
      },
      async openRasterizer() { return { rasterizer: null, detail: "not installed in unit" }; },
      terminateBrowserProcessTree: (rootPid) => terminateProcessTree(rootPid, () => {
        throw new Error("ps unavailable at initial read");
      }),
    });
    assert.throws(() => process.kill(pid, 0), /ESRCH/u, "known browser root was not killed");
    assert.equal(existsSync(profile), false, "profile cleanup did not follow root escalation");
    assert.ok(result.documents[0]!.infrastructure.some((event) => event.kind === "renderer-not-terminated"));
  });

  it("bounds a hung rasterizer close and still reaches verified browser PID escalation", async (t) => {
    if (process.platform === "win32") return t.skip("POSIX process groups are unsupported on Windows");
    const child = detachedNode("setInterval(() => {}, 1000)");
    child.unref();
    const pid = child.pid;
    assert.ok(pid);
    const profile = mkdtempSync(join(tmpdir(), "breaklint-chrome-profile-unit-"));
    writeFileSync(join(profile, "sentinel"), "owned");
    await wait(100);
    const never = (): Promise<never> => new Promise(() => undefined);
    const rasterizer: Rasterizer = {
      name: "pdfjs-dist",
      version: "test",
      declaredVersion: "test",
      async rasterise() { return []; },
      async diff() { return { pagesA: 0, pagesB: 0, pixels: 0 }; },
      async dropPixels() {},
      async encodePng() { return new Uint8Array(); },
      async textItems() { return []; },
      pageErrors() { return []; },
      async release() {},
      close: never,
    };
    const page: PageLike = {
      async goto() { throw new Error("fixture acquisition stops before measurement"); },
      async setContent() {},
      async evaluate() { throw new Error("not reached"); },
      async waitForFunction() {},
      async emulateMediaType() {},
      async setViewport() {},
      async pdf() { return new Uint8Array(); },
      on() {},
      async evaluateOnNewDocument() {},
      async setRequestInterception() {},
      async close() {},
    };
    const started = Date.now();
    const result = await renderDocuments(["README.md"], OPTIONS, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome",
          userDataDir: profile,
          detail: "",
          browser: {
            async newPage() { return page; },
            async version() { return "Fake/1"; },
            process() { return { pid }; },
            close: never,
          },
        };
      },
      async openRasterizer() { return { rasterizer, detail: "" }; },
    });
    const elapsed = Date.now() - started;
    assert.equal(result.fatal, null);
    // Three separate claims, because one number used to carry all three and did none of them well.
    // (1) The product bound is 5 s — pinned against the constant itself, so raising it is a visible
    // decision rather than something a widened ceiling would absorb. (2) Cleanup waits that bound
    // out instead of giving up early. (3) It finishes rather than hanging; the ceiling only has to
    // separate those two, and at 8 s it left 3 s for scheduling on a machine that starts and reaps
    // processes meanwhile — measured 8700 ms under load, failing while the product was correct.
    assert.equal(BROWSER_CLOSE_TIMEOUT_MS, 5_000, "the product's close bound moved; this test is about that bound");
    assert.ok(elapsed >= BROWSER_CLOSE_TIMEOUT_MS, `cleanup gave up before its bound: ${elapsed} ms`);
    assert.ok(elapsed < 60_000, `cleanup hung rather than finishing: ${elapsed} ms`);
    assert.throws(() => process.kill(pid, 0), /ESRCH/u, "browser PID still exists after verified escalation");
    assert.equal(existsSync(profile), false, "the escalated browser left its explicit profile behind");
    const infrastructure = result.documents[0]!.infrastructure;
    assert.equal(infrastructure.some((event) => event.kind === "renderer-not-terminated"), false);
    assert.ok(infrastructure.some(
      (event) => event.kind === "checker-crashed" && event.measured?.stage === "rasterizer-close",
    ));
  });

  it("enforces the document timeout, cleans the PID/profile, and never starts the next document", async (t) => {
    if (process.platform === "win32") return t.skip("POSIX process groups are unsupported on Windows");
    const child = detachedNode("setInterval(() => {}, 1000)");
    child.unref();
    const pid = child.pid;
    assert.ok(pid);
    const profile = mkdtempSync(join(tmpdir(), "breaklint-chrome-profile-unit-"));
    writeFileSync(join(profile, "sentinel"), "owned");
    let pagesOpened = 0;
    let contextsClosed = 0;
    const never = (): Promise<never> => new Promise(() => undefined);
    const page: PageLike = {
      goto: never,
      async setContent() {},
      async evaluate() { throw new Error("not reached"); },
      async waitForFunction() {},
      async emulateMediaType() {},
      async setViewport() {},
      async pdf() { return new Uint8Array(); },
      on() {},
      async evaluateOnNewDocument() {},
      async setRequestInterception() {}, createCDPSession: emptyNetworkSession,
      async close() {},
    };
    const result = await renderDocuments(["README.md", "README.md"], { ...OPTIONS, documentTimeoutMs: 25 }, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome", userDataDir: profile, detail: "",
          browser: {
            async newPage() { throw new Error("default context must not be used"); },
            async createBrowserContext() {
              return { async newPage() { pagesOpened += 1; return page; }, async close() { contextsClosed += 1; } };
            },
            async version() { return "Fake/1"; },
            process() { return { pid }; },
            close: never,
          },
        };
      },
      async openRasterizer() { return { rasterizer: null, detail: "not installed in unit" }; },
    });
    assert.deepEqual(result.documents.map((document) => document.infrastructure[0]!.kind), ["checker-crashed", "document-not-attempted"]);
    assert.equal(pagesOpened, 1);
    assert.equal(contextsClosed, 1, "renderDocuments returned before the timed-out acquisition joined its owned context cleanup");
    assert.ok(result.documents[0]!.infrastructure.some(
      (event) => event.kind === "checker-crashed" && event.measured?.stage === "document-timeout" &&
        event.measured.timeoutMs === 25,
    ));
    assert.throws(() => process.kill(pid, 0), /ESRCH/u);
    assert.equal(existsSync(profile), false);
  });

  it("states every input after a stop, and lists the files of those it did not get to", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-not-attempted-")));
    let opened = 0;
    const page = {
      goto() {
        opened += 1;
        return opened === 2 ? new Promise(() => undefined) : Promise.reject(new Error("this page ends at once"));
      },
      async setContent() {}, async waitForFunction() {}, async emulateMediaType() {}, async setViewport() {},
      async pdf() { return new Uint8Array(); }, on() {}, async evaluateOnNewDocument() {}, async setRequestInterception() {},
      createCDPSession: emptyNetworkSession, async evaluate() { throw new Error("not reached"); }, async close() {},
    } as unknown as PageLike;
    const dependencies: RenderDependencies = {
      async launchBrowser() {
        return { executablePath: "/fake", detail: "", browser: {
          async newPage() { throw new Error("default context forbidden"); },
          async createBrowserContext() { return { async newPage() { return page; }, async close() {} }; },
          async version() { return "Fake/1"; }, async close() {},
        } };
      },
      async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
      documentTimeoutMs: 300,
    };
    try {
      for (const name of ["a", "b"]) writeFileSync(join(root, `${name}.html`), "<!doctype html><p>x</p>");
      // Not UTF-8, so the run would refuse it; it names its files all the same.
      writeFileSync(join(root, "c.html"), Buffer.from('<!doctype html><meta charset="iso-8859-1"><link rel="stylesheet" href="spät.css"><img src="bild.png"><p>x</p>', "latin1"));
      writeFileSync(join(root, "spät.css"), '@import "tiefer.css"; p { background: url(grund.png) }');
      const inputs = ["a.html", "b.html", "c.html", "c.html"].map((name) => join(root, name));
      const result = await renderDocuments(inputs, { ...OPTIONS, sourceMapInjection: false }, dependencies);
      assert.deepEqual(result.documents.map((document) => document.path), inputs);
      assert.equal(opened, 2, "a document after the stop was started");
      assert.deepEqual(result.documents.slice(2).map((document) => document.infrastructure), Array.from({ length: 2 }, () => [{
        kind: "document-not-attempted", detail: `not checked: the run stopped at ${inputs[1]}, which exceeded its time limit`,
        measured: { stage: "not-attempted", stoppedAt: 1, cause: "document-timeout" },
      }]));
      assert.equal(exitCodeFor(result.documents), 3);
      assert.deepEqual(["spät.css", "tiefer.css", "grund.png", "bild.png"].filter((name) => !result.localResources.includes(join(root, name))), []);
      assert.deepEqual(result.unlistedInputs, []);
      // Refused before its files are discovered, so they are listed the same way.
      const refused = await renderDocuments([inputs[2]!], OPTIONS, dependencies);
      assert.equal(refused.documents[0]!.infrastructure[0]!.kind, "source-input-invalid");
      assert.ok(refused.localResources.includes(join(root, "tiefer.css")));
      const gone = join(root, "gone.html");
      assert.deepEqual((await renderDocuments([inputs[1]!, gone], OPTIONS, dependencies)).unlistedInputs, [gone]);
      // Stopped before its script asked for its file: the script's file is unknown, whatever the HTML names.
      const early = join(root, "early.html"), plain = join(root, "plain.html");
      writeFileSync(early, '<!doctype html><p data-bl-id="x">x</p><script>fetch("zahlen.json")</script>');
      writeFileSync(plain, '<!doctype html><p data-bl-id="x">x</p><img src="bild.png">');
      const collided = await renderDocuments([early, plain], OPTIONS, dependencies);
      assert.deepEqual(collided.documents.map((document) => document.infrastructure[0]!.kind), ["source-id-namespace-collision", "source-id-namespace-collision"]);
      assert.deepEqual(collided.unlistedInputs, [early]);
      // UTF-16 with its mark is read; without one, no name could be found, and that is said.
      const wide = (name: string, mark: string): string => { const path = join(root, name); writeFileSync(path, Buffer.from(`${mark}<link rel="stylesheet" href="weit.css">`, "utf16le")); return path; };
      const marked = wide("bom.html", "\ufeff"), swapped = join(root, "be.html"), bare = wide("ohne.html", "");
      writeFileSync(swapped, readFileSync(marked).swap16());
      for (const input of [marked, swapped]) {
        const { localResources, unlistedInputs } = await renderDocuments([input], OPTIONS, dependencies);
        assert.deepEqual([localResources.includes(join(root, "weit.css")), unlistedInputs], [true, []], input);
      }
      assert.deepEqual((await renderDocuments([bare], OPTIONS, dependencies)).unlistedInputs, [bare]);
      // One limit for all of them together, and nothing is read when nobody asks.
      const budget = { bytes: 2 * statSync(inputs[0]!).size + 5 };
      assert.deepEqual([0, 1, 2].map(() => nameLocalFiles(inputs[0]!, () => {}, budget)), [true, true, false]);
      assert.equal(budget.bytes, 5);
      const silent = await renderDocuments([marked, bare], { ...OPTIONS, nameLinkedFiles: false }, dependencies);
      assert.deepEqual([silent.localResources, silent.unlistedInputs], [[], []]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("joins and detaches a network session whose enable resolves after document timeout", async () => {
    let networkDetached = 0, pagesClosed = 0, contextsClosed = 0;
    const page: PageLike = {
      async goto() { throw new Error("aborted network setup must not navigate"); },
      async setContent() {}, async evaluate() { throw new Error("not reached"); },
      async waitForFunction() {}, async emulateMediaType() {}, async setViewport() {},
      async pdf() { return new Uint8Array(); }, on() {}, async evaluateOnNewDocument() {},
      async setRequestInterception() {}, async close() { pagesClosed += 1; },
      async createCDPSession() { return { on() {}, async send<R>(method: string) {
        if (method === "Network.enable") await wait(45);
        return {} as R;
      }, async detach() { networkDetached += 1; } }; },
    };
    const result = await renderDocuments(["README.md"], OPTIONS, {
      documentTimeoutMs: 20,
      async launchBrowser() { return { executablePath: "/fake", detail: "", browser: {
        async newPage() { throw new Error("default context forbidden"); },
        async createBrowserContext() { return { async newPage() { return page; }, async close() { contextsClosed += 1; } }; },
        async version() { return "Fake/1"; }, async close() {},
      } }; },
      async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
    });
    assert.equal(networkDetached, 1, "late Network.enable escaped owned session cleanup");
    assert.equal(pagesClosed, 1); assert.equal(contextsClosed, 1);
    assert.equal(result.documents[0]!.snapshot, null);
    assert.ok(result.documents[0]!.infrastructure.some(event => event.measured?.stage === "document-timeout"));
  });

  it("joins and closes a context that resolves only after the timeout abort", async () => {
    let resolveContext: ((context: { newPage(): Promise<PageLike>; close(): Promise<void> }) => void) | null = null;
    const lateContext = new Promise<{ newPage(): Promise<PageLike>; close(): Promise<void> }>((resolveContextPromise) => {
      resolveContext = resolveContextPromise;
    });
    let contextsClosed = 0;
    setTimeout(() => resolveContext?.({
      async newPage() { throw new Error("late context must be closed before it creates a page"); },
      async close() { contextsClosed += 1; },
    }), 45);
    const result = await renderDocuments(["README.md"], OPTIONS, {
      documentTimeoutMs: 20,
      async launchBrowser() {
        return { executablePath: "/fake", detail: "", browser: {
          async newPage() { throw new Error("default context forbidden"); },
          createBrowserContext: async () => lateContext,
          async version() { return "Fake/1"; }, async close() {},
        } };
      },
      async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
    });
    assert.equal(contextsClosed, 1, "a context produced after abort escaped the real acquisition join");
    assert.equal(result.documents.length, 1);
    assert.equal(result.documents[0]!.snapshot, null);
    assert.equal(result.documents[0]!.infrastructure.some((event) =>
      event.measured?.stage === "document-timeout-join"), false,
    "a successfully joined late context must not be misclassified as an uncertified join");
  });

  it("reports a late context close failure at the final timeout-join boundary", async () => {
    let resolveContext: ((context: { newPage(): Promise<PageLike>; close(): Promise<void> }) => void) | null = null;
    const lateContext = new Promise<{ newPage(): Promise<PageLike>; close(): Promise<void> }>((resolve) => {
      resolveContext = resolve;
    });
    let aborted = 0;
    const originalAbort = AbortController.prototype.abort;
    AbortController.prototype.abort = function (this: AbortController, reason?: unknown): void {
      originalAbort.call(this, reason);
      const resolve = resolveContext;
      if (resolve) {
        resolveContext = null;
        aborted += 1;
        resolve({
          async newPage() { throw new Error("late context must not create a page"); },
          async close() { throw new Error("late context close refused"); },
        });
      }
    };
    let result: Awaited<ReturnType<typeof renderDocuments>>;
    try {
      result = await renderDocuments(["README.md"], OPTIONS, {
        documentTimeoutMs: 20,
        async launchBrowser() {
          return { executablePath: "/fake", detail: "", browser: {
            async newPage() { throw new Error("default context forbidden"); },
            createBrowserContext: async () => lateContext,
            async version() { return "Fake/1"; }, async close() {},
          } };
        },
        async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
      });
    } finally {
      AbortController.prototype.abort = originalAbort;
    }
    assert.equal(aborted, 1, "the fixture must resolve its context from the observed timeout abort");
    assert.ok(result.documents[0]!.infrastructure.some((event) =>
      event.kind === "checker-crashed" && event.measured?.stage === "document-timeout-join" &&
      /late context close refused/u.test(event.detail)));
  });

  it("joins and closes a page that resolves only after the timeout abort", async () => {
    let resolvePage: ((page: PageLike) => void) | null = null;
    const latePage = new Promise<PageLike>((resolvePagePromise) => { resolvePage = resolvePagePromise; });
    let pagesClosed = 0;
    const page = {
      async goto() {}, async setContent() {}, async evaluate() { return undefined; }, async waitForFunction() {},
      async emulateMediaType() {}, async setViewport() {}, async pdf() { return new Uint8Array(); }, on() {},
      async evaluateOnNewDocument() {}, async setRequestInterception() {}, async close() { pagesClosed += 1; },
    } as unknown as PageLike;
    setTimeout(() => resolvePage?.(page), 45);
    const result = await renderDocuments(["README.md"], OPTIONS, {
      documentTimeoutMs: 20,
      async launchBrowser() {
        return { executablePath: "/fake", detail: "", browser: {
          async newPage() { throw new Error("default context forbidden"); },
          async createBrowserContext() { return { newPage: async () => latePage, async close() {} }; },
          async version() { return "Fake/1"; }, async close() {},
        } };
      },
      async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
    });
    assert.equal(pagesClosed, 1, "a page produced after abort escaped the real acquisition join");
    assert.equal(result.documents.length, 1);
    assert.equal(result.documents[0]!.snapshot, null);
  });

  it("bounds a driver that never joins after abort and reports the uncertified cleanup", async () => {
    const started = Date.now();
    const result = await renderDocuments(["README.md"], OPTIONS, {
      documentTimeoutMs: 20,
      async launchBrowser() {
        return { executablePath: "/fake", detail: "", browser: {
          async newPage() { throw new Error("default context forbidden"); },
          createBrowserContext: async () => new Promise<never>(() => undefined),
          async version() { return "Fake/1"; }, async close() {},
        } };
      },
      async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
    });
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 5_000 && elapsed < 7_000, `unbounded late-ownership join: ${elapsed} ms`);
    assert.ok(result.documents[0]!.infrastructure.some((event) =>
      event.kind === "checker-crashed" &&
      /(?:late owned resource join|timed-out acquisition final join)/u.test(event.detail)));
  });

  it("closes a newly owned context when newPage rejects and never starts a later document", async () => {
    let contextsCreated = 0;
    let contextsClosed = 0;
    const result = await renderDocuments(["README.md", "README.md"], OPTIONS, {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome", detail: "",
          browser: {
            async newPage() { throw new Error("default context must not be used"); },
            async createBrowserContext() {
              contextsCreated += 1;
              return {
                async newPage() { throw new Error("target creation rejected"); },
                async close() { contextsClosed += 1; },
              };
            },
            async version() { return "Fake/1"; },
            async close() {},
          },
        };
      },
      async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
    });
    assert.equal(contextsCreated, 1);
    assert.equal(contextsClosed, 1, "the context established before newPage rejection leaked");
    assert.equal(result.documents.length, 2);
    assert.deepEqual(result.documents[1]!.infrastructure, [{ kind: "document-not-attempted",
      detail: "not checked: the run stopped at README.md, whose browser page could not be opened or closed",
      measured: { stage: "not-attempted", stoppedAt: 0, cause: "document-cleanup" } }]);
    assert.ok(result.documents[0]!.infrastructure.some((event) =>
      event.kind === "checker-crashed" && /target creation rejected/u.test(event.detail)));
  });

  it("a browser-driver reset becomes checker-crashed and exit 3", async () => {
    const page: PageLike = {
      async goto() { throw new Error("control channel reset"); },
      async setContent() {},
      async evaluate() { throw new Error("not reached"); },
      async waitForFunction() {},
      async emulateMediaType() {},
      async setViewport() {},
      async pdf() { return new Uint8Array(); },
      on() {},
      async evaluateOnNewDocument() {},
      async setRequestInterception() {}, createCDPSession: emptyNetworkSession,
      async close() {},
    };
    const dependencies: RenderDependencies = {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome",
          detail: "",
          browser: {
            async newPage() { throw new Error("default context must not be used"); },
            async createBrowserContext() { return { async newPage() { return page; }, async close() {} }; },
            async version() { return "Fake/1"; }, async close() {},
          },
        };
      },
      async openRasterizer() { return { rasterizer: null, detail: "injected boundary test" }; },
    };
    const result = await renderDocuments(["README.md"], OPTIONS, dependencies);
    assert.equal(result.fatal, null);
    assert.equal(result.documents.length, 1);
    const doc = result.documents[0]!;
    assert.equal(doc.snapshot, null);
    assert.ok(doc.infrastructure.some((event) => event.kind === "checker-crashed"));
    assert.match(doc.infrastructure[0]!.detail, /control channel reset/u);
    const fatal = doc.infrastructure.filter(
      (event) => !(NON_FATAL_INFRA_EVENT_KINDS as readonly string[]).includes(event.kind),
    );
    assert.ok(fatal.length > 0);
    assert.equal(exitCodeFor(result.documents), 3, "the process failure must not collapse to coverage exit 4");
  });

  it("closes the document loopback despite a content-page close rejection and starts no later document", async () => {
    const fixtureRoot = mkdtempSync(join(tmpdir(), "breaklint-close-rejection-"));
    const fixture = join(fixtureRoot, "empty.html");
    writeFileSync(fixture, "<!doctype html><html><body></body></html>");
    let contexts = 0;
    let integrityReads = 0;
    let loopbackPort: number | null = null;
    const page = {
      async goto(url: string) { loopbackPort = Number(new URL(url).port); }, async setContent() {},
      async evaluate(source: string) {
        if (source.includes("domNodes:")) return { pages: 0, domNodes: 1 };
        if (source.includes("installCollector(") || source.includes("lockPagination(") ||
            source.includes('data-breaklint-intervention", "animations-disabled"')) return undefined;
        if (source.includes("effectViolations")) {
          return { count: 1, connected: true, ruleIntact: true, effectViolations: 0 };
        }
        if (source.includes("integrityStatus(")) {
          integrityReads += 1;
          return {
            sidMutations: 0, mutationRecordsAfterRendered: 0,
            paginationPreviewCalls: integrityReads === 1 ? 0 : 1, sids: [],
          };
        }
        if (source.includes("failedFonts")) return { failedFonts: [], failedImages: [] };
        if (source.includes("P.canvas(el")) return [];
        if (source.includes("breakBefore")) return {};
        if (source.includes("body-column-container")) return [];
        if (source.includes("new Paged.Previewer")) return { paginationError: null };
        throw new Error("measurement boundary failed after page ownership was established");
      }, async waitForFunction() {},
      async emulateMediaType() {}, async setViewport() {}, async pdf() { return new Uint8Array(); },
      on() {}, async evaluateOnNewDocument() {}, async setRequestInterception() {}, createCDPSession: emptyNetworkSession,
      async close() { throw new Error("page close rejected"); },
    } as unknown as PageLike;
    try {
      const result = await renderDocuments([fixture, fixture], { ...OPTIONS, sourceMapInjection: false }, {
        async launchBrowser() {
          return { executablePath: "/fake", detail: "", browser: {
            async newPage() { throw new Error("default context forbidden"); },
            async createBrowserContext() { contexts += 1; return { async newPage() { return page; }, async close() {} }; },
            async version() { return "Fake/1"; }, async close() {},
          } };
        },
        async openRasterizer() { return { rasterizer: null, detail: "unit" }; },
      });
      assert.equal(contexts, 1);
      assert.deepEqual(result.documents.slice(1).map((document) => document.infrastructure.map(({ kind }) => kind)), [["document-not-attempted"]]);
      assert.match(result.documents[0]!.infrastructure[0]!.detail, /page close rejected/u);
      assert.equal(result.documents[0]!.infrastructure[0]!.measured?.stage, "document-cleanup");
      assert.ok(loopbackPort !== null && loopbackPort > 0, "the positive-control loopback never listened");
      const refusal = createConnection({ host: "127.0.0.1", port: loopbackPort });
      const [error] = await once(refusal, "error") as [NodeJS.ErrnoException];
      assert.equal(error.code, "ECONNREFUSED", "page-close failure left the owned document server listening");
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  it("a corrupted injected source offset aborts before browser measurement", async () => {
    let pagesOpened = 0;
    const dependencies: RenderDependencies = {
      async launchBrowser() {
        return {
          executablePath: "/measured/fake-chrome",
          detail: "",
          browser: {
            async newPage() { pagesOpened += 1; throw new Error("must not be reached"); },
            async version() { return "Fake/1"; },
            async close() {},
          },
        };
      },
      async openRasterizer() { return { rasterizer: null, detail: "provenance sabotage" }; },
      injectSourceIds(source, file) {
        const injected = injectSourceIds(source, file);
        const sid = Object.keys(injected.map)[0]!;
        injected.map[sid]!.offset += 1;
        return injected;
      },
    };
    const result = await renderDocuments(["tests/fixtures/live-chain.html"], OPTIONS, dependencies);
    assert.equal(pagesOpened, 0);
    assert.equal(result.documents[0]!.snapshot, null);
    assert.equal(result.documents[0]!.infrastructure[0]!.measured?.stage, "provenance");
    assert.ok(Number(result.documents[0]!.infrastructure[0]!.measured?.issues) >= 1, "every corrupted source range must remain fatal");
    assert.equal(exitCodeFor(result.documents), 3);
  });

  it("the paged.js gate reads the version from the artefact that would be loaded", () => {
    const resolved = resolvePagedjs(process.cwd());
    assert.equal(resolved.ok, true, "this repository pins the supported version, so the gate must pass here");
    assert.equal(resolved.version, "0.4.3");
    assert.ok(resolved.path?.endsWith(".js"), "the gate resolves a bundle file, not a directory guess");
  });

  it("an unsupported paged.js is refused with no override offered", () => {
    // Resolving from a directory with no `pagedjs` reachable exercises the refusal path.
    const resolved = resolvePagedjs("/");
    assert.equal(resolved.ok, false);
    assert.match(resolved.detail, /install:/u, "the refusal carries a command that fixes it");
  });

  it("projects page evidence and SID conformance onto a rule finding", () => {
    const snapshot = loadCorpus().find((entry) => entry.name === "spaced-hyphen-trigger")!.snapshot;
    const sid = snapshot.blocks[0]!.sid!;
    const outcome = runDocument(
      {
        path: "doc.html",
        snapshot,
        infrastructure: [],
        evidence: [{
          key: "doc#1", page: 1, path: "evidence/doc-page-001.png", origin: "pdf-raster",
          pdfConformance: "verified", conformance: null,
          overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: true,
        }],
        boundSids: [sid],
      },
      { failOn: "warn", activeRules: [spacedHyphen], optionsByRule: {}, coverageFloors: {} },
    );
    assert.equal(outcome.report.findings.length, 1);
    assert.deepEqual(outcome.report.findings[0]!.evidence, {
      ref: "evidence/doc-page-001.png",
      bindsFinding: true,
    });
    assert.equal(outcome.report.evidence.length, 1);
  });

  it("withdraws an otherwise usable snapshot when evidence itself adds a fatal event", () => {
    const snapshot = loadCorpus().find((entry) => entry.name === "spaced-hyphen-trigger")!.snapshot;
    const evidence = {
      evidence: [{
        key: "doc#1", page: 1, path: "doc-page-001.png", origin: "pdf-raster",
        pdfConformance: "verified", conformance: null,
        overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: true,
      }],
      infrastructure: [{ kind: "checker-crashed", detail: "PNG encode failed after PDF reconciliation", measured: { stage: "evidence" } }],
      notMeasured: [], boundSids: new Set([snapshot.blocks[0]!.sid!]), marks: [], ambiguousMarks: 0,
      deliveredPdf: new Uint8Array(), deliveredWithOverlay: false, overlayInstalled: false,
      pdfArtifact: { path: "doc-checked.pdf", sha256: "a".repeat(64), byteLength: 17 },
      candidates: { marked: null, baseline: new Uint8Array() },
    } satisfies EvidenceOutcome;
    const result = finalizeEvidenceAcquisition("doc.html", snapshot, [], evidence);
    assert.equal(result.snapshot, null, "fatal evidence must withdraw the measured snapshot");
    assert.deepEqual(result.evidence, [], "fatal evidence must not be published");
    assert.deepEqual(result.boundSids, [], "fatal evidence must not bind future findings");
    assert.equal(result.renderArtifact?.kind, "diagnostic-pdf");
    assert.equal(result.renderArtifact?.delivery, "not-asserted");
    assert.equal(result.renderArtifact?.sha256, "a".repeat(64));
    const engine = runDocument(result, {
      failOn: "error", activeRules: [spacedHyphen], optionsByRule: {}, coverageFloors: {},
    });
    assert.equal(engine.report.findings.length, 0, "withdrawn evidence must leave no snapshot for rules to inspect");
    assert.deepEqual(engine.report.renderArtifact, result.renderArtifact, "the diagnostic PDF survives without claiming valid measurement");
    assert.equal(exitCodeFor([result]), 3);
  });

  it("names the canvas drawings that are not on the page", () => {
    const map = Object.fromEntries([14, 31].map((line, index) => [`s000${index}`, { file: "x.html", line, column: 1, offset: 0,
      endLine: line, endColumn: 2, endOffset: 1, coordinateSystem: "utf8-bytes-unicode-codepoints-v1" as const }]));
    const ink = (position: number, sid: string | null = null, nth = sid === null ? position - 1 : 0) => ({ position, nth, state: "ink" as const, sid, tag: sid && "div" });
    assert.deepEqual(canvasDeclines([], [], map), []);
    assert.deepEqual(canvasDeclines([ink(1), ink(2)], [ink(1), ink(2)], map), [], "a paginator that keeps the drawing loses none");
    const [row] = canvasDeclines([ink(1, "s0000"), { ...ink(2, "s0001"), state: "unreadable" }], [], map);
    assert.deepEqual(row, { scope: "document", ruleId: null, reason: "env/canvas-content-lost", target: null, count: 2,
      detail: "2 canvas drawings are not in the PDF: canvas 1 (in the <div> of line 14), canvas 2 (in the <div> of line 31, cannot be read)" });
    // A drawing that cannot be read after the pagination either is not shown to be there.
    assert.equal(canvasDeclines([ink(1)], [{ ...ink(1), state: "unreadable" }], {})[0]!.detail, "1 canvas drawing is not in the PDF: canvas 1");
    assert.match(canvasDeclines([1, 2, 3, 4, 5, 6].map((n) => ink(n)), [], {})[0]!.detail!, /canvas 4 and 2 more$/u);
    // One that arrives hides no other, also where the pages hold a canvas less.
    assert.equal(canvasDeclines([ink(1), ink(2)], [ink(2)], {})[0]!.detail, "1 canvas drawing is not in the PDF: canvas 1");
    assert.equal(canvasDeclines([ink(1), ink(2)], [ink(1)], {})[0]!.detail, "1 canvas drawing is not in the PDF: canvas 2");
    assert.equal(canvasDeclines([ink(1, "s0000"), ink(2, "s0001", 0), ink(3, "s0001", 1)], [ink(1, "s0001", 1)], map)[0]!.detail,
      "2 canvas drawings are not in the PDF: canvas 1 (in the <div> of line 14), canvas 2 (in the <div> of line 31)");
    assert.deepEqual(canvasDeclines([{ ...ink(1), state: "blank" }], [], {}), [], "nobody drew on it");
    // The place alone is not enough: a script can draw something else there, or take the clone before it away.
    const drawing = (pixels: string) => ({ ...ink(1), pixels });
    assert.deepEqual(canvasDeclines([drawing("2x1:7")], [drawing("2x1:7")], {}), []);
    assert.equal(canvasDeclines([drawing("2x1:7")], [drawing("2x1:8")], {}).length, 1, "another drawing");
    assert.deepEqual(canvasDeclines([{ ...drawing("2x1:7"), latest: "2x1:8" }], [drawing("2x1:8")], {}), [], "drawn further since");
  });

  it("reads a canvas only where a drawing could be seen, and none that is empty or too large", () => {
    const box = (left: number, width = 10) => ({ left, top: 0, right: left + width, bottom: 10, width, height: 10 });
    const reads: unknown[][] = [];
    const canvas = (over: object) => ({ box: box(0), painted: true, width: 2, height: 1, data: [0, 0, 0, 0, 0, 0, 0, 255], ...over });
    const all = [canvas({}), canvas({ data: [0, 0, 0, 0] }), canvas({ data: null }), canvas({ width: 0, data: null }), canvas({ box: box(-9999) }),
      canvas({ painted: false }), canvas({ box: box(0, 0) }), canvas({ painted: null }), canvas({ box: box(5000) })];
    const P = { rect: (el: { box?: object }) => el.box ?? box(0, 800), all: () => all, painted: (el: { painted: boolean | null }) => el.painted,
      canvas: (...args: unknown[]) => { reads.push(args); return args[0]; }, closest: () => null };
    const found = new Function("window", "document", `return ${canvasStateSource("canvas")}`)({ __blPrimitives: P }, { documentElement: {} }) as { position: number; state: string }[];
    // An unknown visibility and a place beyond the right edge count: a refusal is the safe side.
    assert.deepEqual(found.map(({ position, state }) => [position, state]), [[1, "ink"], [2, "blank"], [3, "unreadable"], [4, "blank"], [8, "ink"], [9, "ink"]]);
    assert.deepEqual([...new Set(reads.map(([, limit]) => limit))], [33_554_432]);
    assert.match(FREEZE_SOURCE, /P\.canvas\(el, 33554432\)/u, "the stability check has the same limit");
    assert.ok(reads.every(([, , copy]) => copy === false));
    // Before the pagination: the same ones, copied and kept, and read again until something shows.
    reads.length = 0;
    let kept: { data: number[] | null; context?: string }[] = [];
    const early = Object.assign(P, { stashCanvases: (_: string, elements: typeof kept) => { kept = elements; }, stashedCanvases: () => kept });
    const evaluate = (source: string): unknown => new Function("window", "document", `return ${source}`)({ __blPrimitives: early }, { documentElement: {} });
    evaluate(canvasStateSource("canvas", "cap"));
    assert.ok(reads.every(([, , copy]) => copy === true), "a canvas without a context was given one before the scripts were done");
    assert.equal(kept.length, 6);
    kept[1]!.data = [0, 0, 0, 1];
    const states = (last: boolean): string[] => (evaluate(canvasAgainSource("cap", last)) as { state: string }[]).map(({ state }) => state);
    assert.deepEqual(states(false), ["ink", "ink", "unreadable", "blank", "ink", "ink"]);
    // A WebGL canvas copies as blank; asked for a 2D context, which only the last reading does, it has none.
    kept[1]!.data = [0, 0, 0, 0];
    P.canvas = (el: unknown, _limit: unknown, copy: unknown) => (el === kept[1] && copy === false ? { ...kept[1], data: null } : el);
    assert.equal(states(false)[1], "blank");
    assert.equal(states(true)[1], "unreadable");
    assert.match(PRIMITIVES_SOURCE, /if \(typeof maxPixels === "number" && width \* height > maxPixels\) return \{ width, height, data: null \};/u);
  });

  it("carries the acquisition's own declines into the verdict, first, on the fatal path too", () => {
    const snapshot = loadCorpus().find((entry) => entry.name === "spaced-hyphen-clean-formula")!.snapshot;
    const own: NotMeasured = { scope: "document", ruleId: null, reason: "env/image-not-loaded", target: null, count: 1, detail: "/logo.png (403)" };
    const later: NotMeasured = { scope: "page", ruleId: null, reason: "env/evidence-overlay-removed", target: null, count: 1 };
    const evidence = (infrastructure: InfraEvent[]): EvidenceOutcome => ({
      evidence: [], infrastructure, notMeasured: [later], boundSids: new Set(), marks: [], ambiguousMarks: 0,
      deliveredPdf: new Uint8Array(), deliveredWithOverlay: false, overlayInstalled: false, candidates: { marked: null, baseline: new Uint8Array() },
    });
    for (const [infrastructure, verdict] of [[[], "insufficient-coverage"], [[{ kind: "checker-crashed", detail: "boom", measured: null }], "infrastructure"]] as [InfraEvent[], string][]) {
      const result = finalizeEvidenceAcquisition("doc.html", snapshot, [], evidence(infrastructure), undefined, [own]);
      assert.deepEqual(result.notMeasured, [own, later]);
      const report = runDocument(result, { failOn: "error", activeRules: [spacedHyphen], optionsByRule: {}, coverageFloors: {} }).report;
      assert.equal(report.verdict, verdict);
      assert.ok(report.notMeasured.some((entry) => entry.reason === "env/image-not-loaded"));
      if (verdict === "insufficient-coverage") assert.equal(report.exitReason, "env/image-not-loaded");
      // The image is missing whatever else failed: named behind the crash, not dropped with the snapshot.
      const codes = computeExitReasons({ inputsFound: 1, failOn: "error", documents: [report] }).map((reason) => reason.code);
      assert.deepEqual(codes.filter((code) => code !== "coverage/no-rule-measured"),
        [...(verdict === "infrastructure" ? ["infrastructure/checker-crashed"] : []), "coverage/image-not-loaded"]);
    }
  });

  it("withdraws completed findings and bindings if browser cleanup later becomes fatal", () => {
    const snapshot = loadCorpus().find((entry) => entry.name === "spaced-hyphen-trigger")!.snapshot;
    const sid = snapshot.blocks[0]!.sid!;
    const document: DocumentInput = {
      path: "doc.html", snapshot, infrastructure: [{ kind: "renderer-not-terminated", detail: "post-close survivor", measured: null }],
      evidence: [{
        key: "doc#1", page: 1, path: "doc-page-001.png", origin: "pdf-raster",
        pdfConformance: "verified", conformance: null,
        overlayCheck: { styleViolations: 0, rasterDiffPx: 0, removed: false }, bindsFinding: true,
      }], boundSids: [sid],
    };
    withdrawFatalCleanupDocuments([document]);
    const outcome = runDocument(document, {
      failOn: "error", activeRules: [spacedHyphen], optionsByRule: {}, coverageFloors: {},
    });
    assert.equal(document.snapshot, null);
    assert.deepEqual(document.evidence, []);
    assert.deepEqual(document.boundSids, []);
    assert.equal(outcome.report.findings.length, 0);
    assert.equal(exitCodeFor([document]), 3);
  });

  it("projects evidence apparatus declines into the document report independently of rules", () => {
    const snapshot = loadCorpus().find((entry) => entry.name === "spaced-hyphen-trigger")!.snapshot;
    const decline = {
      scope: "document" as const, ruleId: null, reason: "env/evidence-overlay-removed" as const,
      target: null, count: 2,
    };
    const outcome = runDocument(
      { path: "doc.html", snapshot, infrastructure: [], notMeasured: [decline] },
      { failOn: "never", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    assert.deepEqual(outcome.report.notMeasured, [decline]);

    const noSnapshot = runDocument(
      { path: "doc.html", snapshot: null, infrastructure: [], notMeasured: [decline] },
      { failOn: "never", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    assert.deepEqual(noSnapshot.report.notMeasured, [decline]);
  });
});
