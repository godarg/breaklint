/**
 * The live path: one browser, one measured paginator, one snapshot seam and one evidence path.
 *
 * Every document is navigated to a loopback origin. `setContent()` is not an equivalent shortcut:
 * it does not run the on-new-document primitive capture, and `file://` withholds the CSSOM that the
 * non-normative cascade hint needs. Unexpected failures at the browser/driver boundary become a
 * real `checker-crashed` event; that replaces the old hard-coded "not built" event and preserves
 * the exit-3 matrix branch for an actual process failure.
 */

import { createServer, type Server } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse, type DefaultTreeAdapterMap } from "parse5";

import {
  launchBrowser,
  captureProcessTreeOwnership,
  ownServerLifecycle,
  resolvePackageRoot,
  terminateProcessTree,
  type BrowserLike,
  type BrowserContextLike,
  type CdpSessionLike,
  type PageLike,
  type RequestLike,
  type ResponseLike,
} from "./browser.ts";
import { inputFile, isInside } from "./input-path.ts";
import { IS, SUPPORTED_PAGEDJS_VERSION } from "../core/enums.ts";
import { measureCapturedFontIdentity, prepareCapturedFontIdentity, releaseCapturedFontIdentity } from "../source/font-identity.ts";
import { sha256Short } from "../core/fingerprint.ts";
import type { DocumentInput } from "../core/engine.ts";
import type { BreakCauseCascadeHint } from "../core/enums.ts";
import type { InfraEvent, LayoutSource, NotMeasured, ReportEnvironment, ResourceRecord, SourceRef } from "../core/types.ts";
import {
  compareGeometry, crossCheckEvent, crossCheckPassedEvent, CROSS_CHECK_SAMPLE_SIZE,
  CROSS_CHECK_TOLERANCE_PX, geometrySampleSource, quadEnvelope,
  type GeometrySample, type GeometrySampleBatch,
} from "../measure/cross-check.ts";
import {
  fragmentainerResidue,
  residueDetail,
  type FragmentainerReport,
} from "../measure/fragmentainer.ts";
import {
  awaitStableLayout,
  componentDeltas,
  composeSignature,
  driftedComponents,
  DOCUMENT_TIMEOUT_MS,
  DOCUMENT_TIMEOUT_MAX_MS,
  freezeSource,
  MAX_DOM_NODES,
  MAX_MUTATIONS_AFTER_RENDERED,
  MAX_PAGES,
  MAX_CANVAS_PIXELS,
  MAX_RESOURCE_BYTES,
  PAGINATION_TIMEOUT_MS,
  sampleParts,
  type FreezeParts,
} from "../measure/freeze.ts";
import {
  PRIMITIVES_CHECK,
  TEST_PRIMITIVES_CAPABILITY,
  primitivesSource,
  type PrimitivesStatus,
} from "../measure/primitives.ts";
import {
  assembleSnapshot,
  buildSourceModel,
  compareControlSignatures,
  controlDifference,
  CONTROL_SIGNATURE_SOURCE,
  inputIdentity,
  SNAPSHOT_SOURCE,
  validateInjectedProvenance,
  validateSnapshotInvariants,
  type ControlSignature,
  type RawSnapshot,
} from "../measure/snapshot.ts";
import { boundaryFactsFrom, collectorSource, PAGE_AREA_SELECTOR, silentHooks, type CollectorResult } from "../paginate/collector.ts";
import {
  footnoteEvent, footnoteRecorderSource, MARKER_HOLDER_SELECTOR, markerFaults, type FootnoteFault, type MarkerBox, type NoteMarker,
} from "../paginate/footnotes.ts";

/** A page's flow content: the content box inside the page area, without the footnote area. */
const PAGE_CONTENT_SELECTOR = `${PAGE_AREA_SELECTOR} > .pagedjs_page_content`;
/** A note Paged.js moved into the footnote area; it marks every footnote element in `afterParsed`. */
const FOOTNOTE_NOTE_SELECTOR = `${PAGE_AREA_SELECTOR} > .pagedjs_footnote_area [data-note="footnote"]`;
import { assignPageCauses } from "../paginate/breaks.ts";
import { produceEvidence, type EvidenceOutcome } from "../render/evidence.ts";
import { openRasterizer, type OpenRasterizerResult } from "../render/rasterizer.ts";
import { collisionDetail, detectCollision, type CollisionSource } from "../source/collision.ts";
import { figureBodyIdentity, figureIndexTreeFingerprint } from "../source/figure-index.ts";
import { injectSourceIds } from "../source/inject.ts";
import { physicalPath } from "../api/output-path.ts";
import { captureBoundedSourceFile, decodeUtf8Strict, StrictUtf8Error } from "../source/bytes.ts";
import { localRoute } from "../source/local-route.ts";
import { closeRendererOwnedResourcesBounded } from "./renderer-cleanup.ts";

export interface RenderOptions {
  outDir: string;
  evidenceBinding: boolean;
  sourceMapInjection: boolean;
  network: { mode: "offline" | "allowlist"; allowed: string[] };
  locale: string;
  documentTimeoutMs?: number;
  /**
   * The folder that absolute paths in the documents mean, resolved by `realpath`; every input lies
   * below it. Without it, each document's own folder. Never set for captured inputs.
   */
  documentRoot?: string;
  /** False when nobody asks for `localResources`: inputs the run did not get to are then not read. */
  nameLinkedFiles?: boolean;
}

export interface RenderEnvironment extends ReportEnvironment {
  networkBlocked: number;
}

export interface RenderResult {
  documents: DocumentInput[];
  fatal: { message: string; exitCode: 2 | 3 } | null;
  environment: RenderEnvironment | null;
  /**
   * Absolute paths of the local files the run recognised as used by its documents, whether they
   * were read, refused, outside the document root or absent: the references found in each document
   * and stylesheet it read, and the local requests the browser made. Wider than what is served, and
   * not complete: a name that a script would have requested after the run ended is missing. Empty for
   * captured inputs, whose paths are logical. The CLI keeps `--out` away from them.
   */
  localResources: readonly string[];
  /** Inputs that could not be read for the list above, so nobody knows which files they use. */
  unlistedInputs?: readonly string[];
}

/** Internal virtual input: every byte was captured by the producer before this renderer starts. */
export interface CapturedRenderInput {
  path: string;
  html: Buffer;
  assets: ReadonlyMap<string, { bytes: Buffer; logicalPath: string }>;
  sourceRefForOutput?: (start: number, end: number) => SourceRef | null;
  sourceFiles?: readonly { file: string; sha256: string; byteLength: number; role: "authoring" | "dependency" | "asset" }[];
  producer?: { id: string; receiptHash: string; codeSha256: string; optionsSha256: string };
}

export interface CapturedResourceInput {
  /** Producer-record logical input path, never a host filesystem path. */
  logicalPath: string;
  bytes: Buffer;
  role: "dependency" | "asset";
}

/** A produced document named a local resource that the current producer did not capture. */
export class CapturedResourceClosureError extends Error {}

export interface RenderDependencies {
  launchBrowser: typeof launchBrowser;
  openRasterizer: typeof openRasterizer;
  /** Test seam for the provenance corruption red condition; production always uses the parser injector. */
  injectSourceIds?: typeof injectSourceIds;
  /** Unit-only timing seam; the resolved public option is in RenderOptions. */
  documentTimeoutMs?: number;
  /** Test seam for an unreadable process table; production uses the POSIX verifier above. */
  terminateBrowserProcessTree?: typeof terminateProcessTree;
}

const DEFAULT_DEPENDENCIES: RenderDependencies = { launchBrowser, openRasterizer };
export const BROWSER_CLOSE_TIMEOUT_MS = 5_000;

class BoundaryTimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new BoundaryTimeoutError(`${label} timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function closeBrowserBounded(
  browser: BrowserLike,
  terminate: typeof terminateProcessTree = terminateProcessTree,
  captureOwnership: typeof captureProcessTreeOwnership = captureProcessTreeOwnership,
): Promise<string | null> {
  let pid: number | undefined;
  let processHandleError: string | null = null;
  let ownership = null;
  try {
    pid = browser.process?.()?.pid;
    if (pid) ownership = captureOwnership(pid);
  } catch (error) {
    processHandleError = error instanceof Error ? error.message : String(error);
  }
  let closeError: string | null = null;
  try {
    await withTimeout(browser.close(), BROWSER_CLOSE_TIMEOUT_MS, "browser.close");
  } catch (error) {
    closeError = error instanceof Error ? error.message : String(error);
  }
  if (processHandleError) return `${closeError ? `${closeError}; ` : ""}browser.process failed: ${processHandleError}`;
  if (!pid) return `${closeError ? `${closeError}; ` : ""}PID verification unavailable`;
  // A resolved CDP close is a request acknowledgement, not process-tree evidence. Always perform
  // the fresh §13.3 process-table verification; terminateProcessTree is a no-op signal-wise when
  // the root and descendants are already gone.
  const termination = await terminate(pid, undefined, undefined, ownership);
  // A post-close table cannot prove ownership of a child reparented after the browser root left.
  // Signal/verify whatever is still observable, but never turn a missing pre-close snapshot into
  // a clean cleanup result.
  if (!ownership) {
    return `${closeError ? `${closeError}; ` : ""}process termination FAILED (pre-close process ownership unavailable)`;
  }
  if (termination.verified) return null;
  return (
    `${closeError ? `${closeError}; ` : ""}process termination FAILED ` +
    `(pgid=${termination.pgid ?? "unknown"}, groupSafe=${termination.groupSafe}, ` +
    `initial=${termination.initialPids.join(",")}, survivors=${termination.survivingPids.join(",") || "none"})`
  );
}

export async function closeRasterizerBounded(rasterizer: OpenRasterizerResult["rasterizer"]): Promise<string | null> {
  if (!rasterizer) return null;
  try {
    await withTimeout(rasterizer.close(), BROWSER_CLOSE_TIMEOUT_MS, "rasterizer.close");
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function cleanupBrowserProfile(path: string | null | undefined): string | null {
  if (!path) return null;
  if (!existsSync(path)) return null;
  let tempRoot: string;
  let realProfile: string;
  try {
    tempRoot = realpathSync(tmpdir());
    realProfile = realpathSync(path);
  } catch (error) {
    return `profile realpath failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  const rel = relative(tempRoot, realProfile);
  if (dirname(realProfile) !== tempRoot || !basename(realProfile).startsWith("breaklint-chrome-profile-") || rel.includes(sep)) {
    return `refused to remove an unowned profile path: ${path}`;
  }
  try {
    rmSync(realProfile, { recursive: true, force: true });
  } catch (error) {
    return `profile removal threw: ${error instanceof Error ? error.message : String(error)}`;
  }
  return existsSync(realProfile) ? `profile still exists after removal: ${realProfile}` : null;
}

/** The exact Paged.js artefact that will be loaded, with an unoverrideable version gate. */
export function resolvePagedjs(fromDir: string): {
  ok: boolean;
  version: string | null;
  path: string | null;
  detail: string;
} {
  const packageRoot = resolvePackageRoot("pagedjs", fromDir);
  if (packageRoot === null) {
    return {
      ok: false,
      version: null,
      path: null,
      detail:
        "breaklint: paged.js is not installed.\n" +
        `  install: npm i -D pagedjs@${SUPPORTED_PAGEDJS_VERSION}`,
    };
  }
  const pkgFile = join(packageRoot, "package.json");
  if (!existsSync(pkgFile)) {
    return { ok: false, version: null, path: packageRoot, detail: `breaklint: ${pkgFile} not readable.` };
  }
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as { version?: string; browser?: string; main?: string };
  const version = pkg.version ?? null;
  const bundle = pkg.browser ?? pkg.main ?? null;
  const bundlePath = bundle ? join(packageRoot, bundle) : null;
  if (version !== SUPPORTED_PAGEDJS_VERSION) {
    return {
      ok: false,
      version,
      path: bundlePath,
      detail:
        `breaklint: paged.js ${version ?? "unknown"} resolved, but this release is measured ` +
        `against exactly ${SUPPORTED_PAGEDJS_VERSION}.\n` +
        "  The break cause is read from attributes the paginator writes and does not guarantee " +
        "as an interface. A report from an unmeasured version would state things nobody measured.\n" +
        `  install: npm i -D pagedjs@${SUPPORTED_PAGEDJS_VERSION}\n` +
        "  There is no flag that overrides this.",
    };
  }
  return { ok: true, version, path: bundlePath, detail: "" };
}

interface ServedDocument {
  server: Server;
  origin: string;
  documentRoute: string;
  resources: ResourceRecord[];
  /** Actual loopback route, kept separately from the public file/artifact identity. */
  resourceRoutes: ReadonlyMap<ResourceRecord, string>;
  select(variant: "injected" | "control"): void;
  close(): Promise<void>;
}

const MIME: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export function withPagination(html: string, pagedjs: string, collector: boolean): string {
  const harness =
    `<script>if ("Paged" in window) throw new Error("Paged was defined before the measured bundle");</script>\n` +
    `<script>${pagedjs}</script>\n` +
    `<script>window.__blPrimitives.capturePaged(Paged);</script>\n`;
  void collector; // Collector and Previewer guards are installed over CDP, never in author-readable HTML.
  const document = parse(html, { sourceCodeLocationInfo: true });
  let insertion = -1;
  const walk = (node: ParsedNode): void => {
    if (parsedElement(node) && node.tagName.toLowerCase() === "body") {
      const location = node.sourceCodeLocation as { endTag?: { startOffset: number } } | undefined;
      if (location?.endTag) insertion = location.endTag.startOffset;
    }
    for (const child of (node as { childNodes?: ParsedNode[] }).childNodes ?? []) walk(child);
  };
  walk(document);
  return insertion < 0 ? `${html}${harness}` : `${html.slice(0, insertion)}${harness}${html.slice(insertion)}`;
}

/**
 * Installs the measured paginator after the authored document has loaded.
 *
 * The old production path appended inline script tags to the authored HTML. A document-level CSP
 * correctly blocks those tags, which made breaklint unable to check its own script-free report.
 * Disabling CSP would also execute author scripts the document intentionally blocked and therefore
 * change the thing being measured. CDP evaluation is the narrower boundary: author loading keeps
 * its original CSP semantics; only the tool-owned, already-read bundle crosses the driver bridge.
 */
export function paginationBundleSource(pagedjs: string): string {
  return `if ("Paged" in window) throw new Error("Paged was defined before the measured bundle");\n` +
    `${pagedjs}\n` +
    `window.__blPrimitives.capturePaged(Paged);`;
}

/** The reverse, for a URL: a name can hold `#`, `?` or a literal `%`. */
function routeInUrl(route: string): string {
  return route.split("/").map(encodeURIComponent).join("/");
}

async function serveDocument(input: {
  injectedHtml: string;
  controlHtml: string;
  assets: ReadonlyMap<string, CapturedAsset>;
  documentRoot: string;
  blocked: { count: number };
  /** Captured producer inputs have logical artifact identities, never fictional host file URIs. */
  resourceScheme?: "artifact";
  /** The public virtual route for the selected HTML, decoded. It preserves relative URL resolution. */
  documentRoute?: string;
}): Promise<ServedDocument> {
  const resources: ResourceRecord[] = [];
  const resourceRoutes = new Map<ResourceRecord, string>();
  const record = (pathname: string, resource: ResourceRecord): void => {
    resources.push(resource);
    resourceRoutes.set(resource, pathname);
  };
  let selected: "injected" | "control" | null = null;
  const recordLocal = (pathname: string, candidate: string | null, status: number, body: Buffer | null): void => {
    if (input.resourceScheme === "artifact") {
      const requestedUri = `artifact:${pathname}`;
      const resolvedUri = candidate ? `artifact:${candidate.startsWith("/") ? candidate : `/${candidate}`}` : requestedUri;
      record(pathname, {
        requestedUri,
        resolvedUri,
        scheme: "artifact",
        origin: "artifact://",
        status,
        bytes: body?.length ?? 0,
        sha256: body ? createHash("sha256").update(body).digest("hex") : null,
        outcome: status >= 200 && status < 400 ? "loaded" : status === 403 ? "blocked" : "failed",
      });
      return;
    }
    const lexical = resolve(input.documentRoot, `.${pathname}`);
    record(pathname, {
      requestedUri: pathToFileURL(lexical).href,
      resolvedUri: candidate ? pathToFileURL(candidate).href : pathToFileURL(lexical).href,
      scheme: "file",
      origin: "file://",
      status,
      bytes: body?.length ?? 0,
      sha256: body ? createHash("sha256").update(body).digest("hex") : null,
      outcome: status >= 200 && status < 400 ? "loaded" : status === 403 ? "blocked" : "failed",
    });
  };
  const server = createServer((req, res) => {
    const pathname = localRoute(req.url?.split("?", 1)[0] ?? "/");
    if (pathname === (input.documentRoute ?? "/document.html")) {
      if (selected === null) { res.writeHead(503).end(); return; }
      const body = selected === "injected" ? input.injectedHtml : input.controlHtml;
      res.writeHead(200, { "content-type": MIME[".html"], "content-length": Buffer.byteLength(body) }).end(body);
      return;
    }
    const asset = input.assets.get(pathname);
    if (!asset) {
      input.blocked.count += 1;
      recordLocal(pathname, null, 403, null);
      res.writeHead(403).end();
      return;
    }
    try {
      const body = asset.bytes;
      recordLocal(pathname, asset.real, 200, body);
      res.writeHead(200, {
        "content-type": MIME[extname(asset.real).toLowerCase()] ?? "application/octet-stream",
        "content-length": body.length,
      }).end(body);
    } catch {
      recordLocal(pathname, asset?.real ?? null, 404, null);
      res.writeHead(404).end();
    }
  });
  const lifecycle = ownServerLifecycle(server);
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address() as AddressInfo;
  return {
    server,
    origin: `http://127.0.0.1:${address.port}`,
    documentRoute: input.documentRoute ?? "/document.html",
    resources,
    resourceRoutes,
    select(variant) { selected = variant; },
    close: async () => {
      const error = await lifecycle.close();
      if (error) throw new Error(`document loopback cleanup failed: ${error}`);
    },
  };
}

function localReference(raw: string): boolean {
  return raw.length > 0 && !raw.startsWith("#") && !raw.startsWith("//") &&
    !/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(raw);
}

/** Bytes captured during discovery. The loopback server never opens a path after this point. */
interface CapturedAsset {
  real: string;
  bytes: Buffer;
  text: string | null;
}

function captureRegularFile(root: string, relativePath: string, maxBytes: number): Buffer {
  try {
    return captureBoundedSourceFile(root, relativePath, maxBytes, "document resource");
  } catch (error) {
    if (error instanceof Error && /exceeds byte limit|bounded regular file/u.test(error.message)) {
      throw new ResourceLimitError({ maxResourceBytes: maxBytes, resourceBytes: maxBytes + 1, resource: relativePath });
    }
    throw error;
  }
}

class ResourceLimitError extends Error {
  readonly measured: Record<string, unknown>;
  constructor(measured: Record<string, unknown>) {
    super("resource byte limit exceeded");
    this.measured = measured;
  }
}

/** The path in a reference as the browser reads it: a backslash is a slash, and only `%5C` is a backslash. */
function referencePath(raw: string): string {
  return (raw.trim().split(/[?#]/u, 1)[0] ?? "").replaceAll("\\", "/");
}

function resolveLocalReference(realRoot: string, raw: string, from: string): { real: string; route: string } | null {
  const ref = referencePath(raw);
  if (!localReference(ref)) return null;
  const name = localRoute(ref);
  // No file the bounded reader accepts, and the browser does not take either for a separator.
  if (/[\\\0]/u.test(name)) return null;
  // Keep the lexical components until the bounded reader has lstat'ed every one. Calling
  // realpath here would collapse an in-root symlink before that check and turn it into an
  // apparently ordinary file.
  const candidate = ref.startsWith("/")
    ? resolve(realRoot, `.${name}`)
    : resolve(dirname(from), name);
  if (candidate === realRoot || !isInside(realRoot, candidate)) return null;
  return { real: candidate, route: routeOf(realRoot, candidate) };
}

/** The route under which the server offers a file below its root. */
function routeOf(realRoot: string, file: string): string {
  return `/${relative(realRoot, file).split(sep).join("/")}`;
}

/**
 * Every file a reference can mean to its author, for `--out` to keep away from. Wider than
 * `resolveLocalReference()`, which decides what is served: a file outside the root, a file with a
 * literal `%20` in its name and a `file:` URL are not read, and still are the user's files.
 */
function filesNamedBy(realRoot: string, raw: string, from: string): string[] {
  const ref = raw.trim().split(/[?#]/u, 1)[0] ?? "";
  if (/^file:/iu.test(ref)) {
    try { return [fileURLToPath(ref)]; } catch { return []; }
  }
  const path = referencePath(raw);
  if (!localReference(path)) return [];
  // The browser does not leave the root: `../x.css` in the root folder is `/x.css` to it.
  const route = virtualHttpRoute(routeOf(realRoot, from), raw);
  return [...new Set([ref, path, localRoute(path)].flatMap((name) => name.startsWith("/")
    ? [resolve(realRoot, `.${name}`), resolve(name)]
    : [resolve(dirname(from), name)]).concat(route === null ? [] : resolve(realRoot, `.${route}`)))];
}

type ParsedNode = DefaultTreeAdapterMap["node"];
type ParsedElement = DefaultTreeAdapterMap["element"];

function parsedElement(node: ParsedNode): node is ParsedElement {
  return typeof (node as ParsedElement).tagName === "string";
}

function parsedText(node: ParsedNode): string {
  if ((node as { nodeName?: string }).nodeName === "#text") {
    return (node as unknown as { value: string }).value;
  }
  return ((node as { childNodes?: ParsedNode[] }).childNodes ?? []).map(parsedText).join("");
}

/** Comment; string; `url()` without quotes; `@import`; a custom property; the name before a bracket; what ends one. */
const CSS_TOKEN = new RegExp([
  String.raw`\/\*[\s\S]*?(?:\*\/|$)`,
  String.raw`"([^"\\\n]*(?:\\[\s\S][^"\\\n]*)*)"`,
  String.raw`'([^'\\\n]*(?:\\[\s\S][^'\\\n]*)*)'`,
  // The whitespace behind a hexadecimal escape ends the escape, not the name.
  String.raw`\burl\(\s*([^\s"'()\\]*(?:\\(?:[0-9a-f]{1,6}\s|[\s\S])[^\s"'()\\]*)*)\s*\)`,
  String.raw`(@import)\b`,
  String.raw`(?<![\w-])(--)[\w-]{1,100}\s*:`,
  // Bounded, and tried at the start of a word only: a word of 100 000 letters would take seconds.
  String.raw`((?<![a-z-])[a-z-]{1,40})?\(`,
  String.raw`[);{}]`,
].join("|"), "giu");

/** What a CSS string or `url()` stands for: `mein\ bild.svg` is `mein bild.svg`. */
function cssUnescaped(raw: string): string {
  return raw.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|\s)?|\r?\n|([\s\S]))/giu, (_, hex: string | undefined, char: string | undefined) => {
    if (hex === undefined) return char ?? "";
    const code = Number.parseInt(hex, 16);
    return code === 0 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? "\ufffd" : String.fromCodePoint(code);
  });
}

/**
 * The files a stylesheet names: `url()`, `@import "x.css"` and the quoted names of `image-set()`.
 * `dropped`: Paged.js 0.4.3 writes every `url()` back without quotes. With a bracket in the name that
 * is no valid CSS, and the browser leaves the declaration out. It leaves a custom property as it is.
 */
function cssUrls(text: string): { raw: string; dropped: boolean }[] {
  const refs: { raw: string; dropped: boolean }[] = [];
  let open: string[] = [];
  let importing = false;
  let custom = false;
  for (const [token, double, single, url, atImport, customProperty, name] of text.matchAll(CSS_TOKEN)) {
    if (token.startsWith("/*")) continue;
    const quoted = double ?? single;
    const within = open.at(-1);
    if (url || (quoted && (importing || within === "url" || within?.endsWith("image-set")))) {
      const raw = cssUnescaped(url || quoted!);
      refs.push({ raw, dropped: within === "url" && !importing && !custom && /[()]/u.test(raw) && !/^\s*(?:#|data:)/iu.test(raw) });
    }
    if (atImport !== undefined) importing = true;
    else if (customProperty !== undefined) custom = true;
    else if (token.endsWith("(")) open.push((name ?? "").toLowerCase());
    else if (token === ")") open.pop();
    else importing = false;
    if (token === ";" || token === "{" || token === "}") { open = []; custom = false; }
  }
  return refs;
}

function cssReferences(text: string): string[] {
  return cssUrls(text).map(({ raw }) => raw);
}

/** CSS references for `--out` to keep away from: those above, and names in comments or with their escapes unread. */
function cssNames(text: string): string[] {
  const names = cssReferences(text);
  for (const match of text.matchAll(/(?:url\(\s*|@import(?:\s|\/\*[^*]*\*+(?:[^*/][^*]*\*+)*\/)*)(?:"([^"]+)"|'([^']+)')|url\(\s*([^\s)'";]+)/giu)) names.push((match[1] ?? match[2] ?? match[3])!);
  return names;
}

/** The URLs of a `srcset` as HTML separates them: a comma inside a URL is part of its name. */
function srcsetNames(value: string): string[] {
  return [...value.matchAll(/([^\s,]\S*)(?:(?<!,)(?:[^(,]|\([^)]*\)?)*)/gu)].map((match) => match[1]!);
}

/** References which cause a browser resource fetch, deliberately excluding navigation anchors. */
type HtmlResourceReference = {
  raw: string;
  requiredStylesheet: boolean;
  icon: boolean;
};

function htmlResourceReferences(html: string, document: ParsedNode = parse(html)): HtmlResourceReference[] {
  const references: HtmlResourceReference[] = [];
  const add = (raw: string, icon = false, requiredStylesheet = false): void => { references.push({ raw, requiredStylesheet, icon }); };
  const walk = (node: ParsedNode): void => {
    if (parsedElement(node)) {
      const tag = node.tagName.toLowerCase();
      const attrs = Object.fromEntries(node.attrs.map((attr) => [attr.name.toLowerCase(), attr.value]));
      const linkRel = new Set((attrs.rel ?? "").toLowerCase().split(/\s+/u));
      const icon = tag === "link" && linkRel.has("icon");
      const hrefIsResource = tag === "link" && ["stylesheet", "preload", "modulepreload", "icon", "manifest"].some((rel) => linkRel.has(rel));
      if (attrs.href && (hrefIsResource || tag === "image" || tag === "feimage" || tag === "use")) {
        add(attrs.href, icon, tag === "link" && linkRel.has("stylesheet"));
      }
      for (const attribute of ["src", "poster", "data"]) if (attrs[attribute]) add(attrs[attribute]!);
      if (attrs.background && /^(?:body|table|thead|tbody|tfoot|tr|td|th)$/u.test(tag)) add(attrs.background);
      for (const list of [attrs.srcset, tag === "link" ? attrs.imagesrcset : undefined]) {
        if (list) for (const reference of srcsetNames(list)) add(reference);
      }
      if (attrs.style) for (const raw of cssReferences(attrs.style)) add(raw);
      if (tag === "style") for (const raw of cssReferences(parsedText(node))) add(raw);
    }
    for (const child of (node as { childNodes?: ParsedNode[] }).childNodes ?? []) walk(child);
  };
  walk(document);
  return references;
}

/**
 * What `htmlResourceReferences()` leaves out or resolves differently from the browser, for `--out`
 * only: serving these would change what is loaded and so what is measured. `base` is the first
 * `<base href>`, which applies to the names in the document, not to those in its stylesheets. `active`:
 * scripts or frames can ask for files that no name here tells.
 */
function htmlNames(document: ParsedNode): { names: string[]; base: string | null; active: boolean } {
  const names: string[] = [];
  let base: string | null = null;
  let active = false;
  const walk = (node: ParsedNode): void => {
    if (parsedElement(node)) {
      const tag = node.tagName.toLowerCase();
      if (/^(?:script|i?frame|object|embed)$/u.test(tag)) active = true;
      for (const { name, value } of node.attrs) {
        if (/^on/iu.test(name)) active = true;
        if (tag === "base" && name === "href") base ??= value;
        const found = name === "srcset" || name === "imagesrcset" ? srcsetNames(value) : name === "style" ? cssNames(value) : [];
        for (const reference of found) names.push(reference);
      }
      if (tag === "style") for (const reference of cssNames(parsedText(node))) names.push(reference);
    }
    for (const child of (node as { childNodes?: ParsedNode[] }).childNodes ?? []) walk(child);
  };
  walk(document);
  return { names, base, active };
}

/**
 * The route that the names in a document start from: its own, or the one of `<base href>`. Null when
 * that is another server, which then gets every request.
 */
function baseRouteOf(document: ParsedNode, documentRoute: string): string | null {
  const { base } = htmlNames(document);
  if (base === null) return documentRoute;
  try {
    const url = new URL(base.trim(), `http://breaklint.invalid${routeInUrl(documentRoute)}`);
    // The browser ignores these two as a base.
    if (["data:", "javascript:"].includes(url.protocol)) return documentRoute;
    return url.origin === "http://breaklint.invalid" ? localRoute(url.pathname) : null;
  } catch { return documentRoute; }
}

/** A file in each folder that `<base href>` can mean, so that names resolve beside it. */
function filesInBase(realRoot: string, base: string, from: string): string[] {
  const folder = base.trim().split(/[?#]/u, 1)[0] ?? "";
  return filesNamedBy(realRoot, folder + (folder.endsWith("/") ? "_" : /(?:^|\/)\.{1,2}$/u.test(folder) ? "/_" : ""), from);
}

interface LocalAssetDiscovery {
  assets: Map<string, CapturedAsset>;
  /**
   * Routes the document names by an absolute path or by one that leaves the root, and for which the
   * root holds no file. The browser still asks for them and is refused, which decides the run; this
   * set only says that another root may be meant.
   */
  absentRoutes: Set<string>;
  /** Routes of the icons of the browser tab, present or not. */
  iconRoutes: Set<string>;
}

/** The names that Paged.js reads otherwise than the browser does, by the route it asks for. */
interface PaginatorNames {
  /** In a `url()` it writes back as invalid CSS; see `cssUrls()`. */
  dropped: Set<string>;
  /** In a `<style>`: it starts from the address of the document, whatever `<base href>` says. */
  baseIgnored: Set<string>;
}

function paginatorNames(html: string, documentRoute: string, assets: ReadonlyMap<string, CapturedAsset>): PaginatorNames {
  const document = parse(html);
  const based = baseRouteOf(document, documentRoute) !== documentRoute;
  const names: PaginatorNames = { dropped: new Set(), baseIgnored: new Set() };
  const read = (css: string, from: string, embedded: boolean): void => {
    for (const { raw, dropped } of cssUrls(css)) {
      const route = virtualHttpRoute(from, raw);
      if (dropped) names.dropped.add(route ?? raw.trim().split(/[?#]/u, 1)[0]!);
      if (embedded && based && route !== null && !referencePath(raw).startsWith("/")) names.baseIgnored.add(route);
    }
  };
  const walk = (node: ParsedNode): void => {
    if (parsedElement(node) && node.tagName.toLowerCase() === "style") read(parsedText(node), documentRoute, true);
    for (const child of (node as { childNodes?: ParsedNode[] }).childNodes ?? []) walk(child);
  };
  walk(document);
  for (const [route, { text }] of assets) if (text !== null) read(text, route, false);
  return names;
}

/** Behind a refusal that another root would resolve. */
const ROOT_HINT = "The document's own folder is the server root; for absolute paths or files above that folder pass --root <folder of the website>";

function virtualLogicalReference(fromLogicalPath: string, raw: string): string | null {
  const ref = referencePath(raw);
  if (!localReference(ref)) return null;
  const name = localRoute(ref);
  const absolute = ref.startsWith("/")
    ? posix.normalize(name)
    : posix.resolve("/", posix.dirname(fromLogicalPath), name);
  const logical = absolute.slice(1);
  return isSafeVirtualLogicalPath(logical) ? logical : null;
}

function isSafeVirtualLogicalPath(value: string): boolean {
  return value.length > 0 && !value.includes("\\") && !value.includes("\0") &&
    value.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}

function virtualHttpRoute(fromRoute: string, raw: string): string | null {
  const ref = referencePath(raw);
  if (!localReference(ref)) return null;
  try {
    const pathname = new URL(ref, `http://breaklint.invalid${routeInUrl(fromRoute)}`).pathname;
    return pathname.startsWith("/") ? localRoute(pathname) : null;
  } catch {
    return null;
  }
}

/**
 * Build the exact loopback allowlist for a captured producer output. It shares the document/CSS
 * reference grammar with normal acquisition but never reads a filesystem path: every served byte
 * came from the validated producer record. Authoring leaves cannot become HTTP resources.
 */
export function capturedResourceClosure(
  html: string,
  outputPath: string,
  resources: readonly CapturedResourceInput[],
): Map<string, { bytes: Buffer; logicalPath: string }> {
  if (!isSafeVirtualLogicalPath(outputPath)) throw new CapturedResourceClosureError(`unsafe produced output path: ${outputPath}`);
  const candidates = new Map<string, CapturedResourceInput>();
  for (const resource of resources) {
    if (!isSafeVirtualLogicalPath(resource.logicalPath) || candidates.has(resource.logicalPath)) {
      throw new CapturedResourceClosureError(`invalid duplicate captured resource path: ${resource.logicalPath}`);
    }
    candidates.set(resource.logicalPath, resource);
  }
  const assets = new Map<string, { bytes: Buffer; logicalPath: string }>();
  const visitedCss = new Set<string>();
  const add = (raw: string, fromLogicalPath: string, fromRoute: string): void => {
    if (!localReference(referencePath(raw))) return;
    const logicalPath = virtualLogicalReference(fromLogicalPath, raw);
    const route = virtualHttpRoute(fromRoute, raw);
    if (logicalPath === null || route === null) {
      throw new CapturedResourceClosureError(`unsafe local resource reference ${raw} from ${fromLogicalPath}`);
    }
    const resource = candidates.get(logicalPath);
    if (!resource) {
      throw new CapturedResourceClosureError(
        `produced resource ${logicalPath} referenced from ${fromLogicalPath} was not captured as a dependency or asset`,
      );
    }
    const prior = assets.get(route);
    if (prior && prior.logicalPath !== logicalPath) {
      throw new CapturedResourceClosureError(`two captured resources resolve to the same browser route: ${route}`);
    }
    assets.set(route, { bytes: Buffer.from(resource.bytes), logicalPath });
    if (extname(logicalPath).toLowerCase() !== ".css" || visitedCss.has(logicalPath)) return;
    visitedCss.add(logicalPath);
    const css = decodeUtf8Strict(resource.bytes, logicalPath);
    for (const reference of cssReferences(css)) add(reference, logicalPath, route);
  };
  // The names in the document start from its `<base href>`, as in `discoverLocalAssetClosure()`.
  const document = parse(html);
  const start = baseRouteOf(document, `/${outputPath}`);
  if (start !== null) for (const reference of htmlResourceReferences(html, document)) {
    add(reference.raw, `${start.slice(1)}${start.endsWith("/") ? "_" : ""}`, start);
  }
  return assets;
}

/**
 * The loopback server is an allowlist, not a view of the input directory. Only resources named by
 * the document or by a reachable stylesheet are served; symlinks are resolved before the root
 * check, so a sibling link cannot turn an arbitrary outside file into an allowed resource.
 */
function discoverLocalAssetClosure(
  html: string,
  file: string,
  maxBytes = MAX_RESOURCE_BYTES,
  onReference?: (path: string) => void,
  siteRoot?: string,
): LocalAssetDiscovery {
  const folder = realpathSync(dirname(resolve(file)));
  const root = siteRoot ?? folder;
  const assets = new Map<string, CapturedAsset>();
  const absentRoutes = new Set<string>();
  const iconRoutes = new Set<string>();
  // `folder` is canonical (macOS commonly exposes both /var and /private/var), and so is a site
  // root, so an alias does not look like an escape, while asset components themselves remain
  // lexical until the bounded reader validates them.
  const documentBase = join(folder, basename(resolve(file)));
  const document = parse(html);
  const startRoute = baseRouteOf(document, routeOf(root, documentBase));
  const visitedCss = new Set<string>();
  const sized = new Set<string>();
  let totalBytes = 0;
  // Called for all names of one file before the first of them is read: a read that throws ends the
  // discovery, and the files named after it are the user's all the same.
  const report = (raw: string, from: string): void => {
    if (onReference) for (const path of filesNamedBy(root, raw, from)) onReference(path);
  };
  const add = (reference: HtmlResourceReference, from: string): void => {
    const { raw, requiredStylesheet } = reference;
    const resolved = resolveLocalReference(root, raw, from);
    // The browser's own reading: `../x.png` in the root folder is `/x.png` to it.
    const route = virtualHttpRoute(routeOf(root, from), raw);
    if (route !== null && reference.icon) iconRoutes.add(route);
    if (!resolved) {
      if (requiredStylesheet && localReference(referencePath(raw))) {
        throw new Error(`required local resource is absent or outside the document root: ${raw}${siteRoot === undefined ? `. ${ROOT_HINT}` : ""}`);
      }
      if (route !== null) absentRoutes.add(route);
      return;
    }
    let captured = [...assets.values()].find((asset) => asset.real === resolved.real);
    if (!sized.has(resolved.real)) {
      let bytes: Buffer;
      try { bytes = captureRegularFile(root, resolved.route.slice(1), maxBytes); }
      catch (error) {
        // An absolute path means the root of a website, which may be another folder. The browser is
        // refused the file, and a stylesheet or script refused there ends the run with exit 3; left
        // to the browser, because it does not ask for every name, a `nomodule` script for example.
        if (raw.trim().startsWith("/") && (error as NodeJS.ErrnoException).code === "ENOENT") {
          absentRoutes.add(resolved.route);
          return;
        }
        // A local symlink is an explicit denial, not a fallback to its target. It is omitted
        // from the loopback allowlist and the browser will receive the usual blocked resource.
        if (error instanceof Error && /symlink/u.test(error.message)) {
          if (requiredStylesheet) throw new Error(`required local resource is unsafe: ${raw}`);
          return;
        }
        // Missing non-stylesheet leaves must reach the browser as a typed 403: the role of the
        // request, and for an `<img>` its rendered box, decide what the run can still say.
        // A required stylesheet has no such oracle and remains acquisition-fatal.
        const { code } = error as NodeJS.ErrnoException;
        if (!requiredStylesheet && code === "ENOENT") return;
        // The system's own message names the first folder that is missing, by its place on this machine.
        if (requiredStylesheet && (code === "ENOENT" || code === "ENOTDIR")) {
          const based = startRoute !== routeOf(root, documentBase);
          throw new Error(`required document resource is missing: ${based ? resolved.route : raw.trim().split(/[?#]/u, 1)[0]}${
            siteRoot !== undefined ? ". Not found below the --root folder" : based ? `. ${ROOT_HINT}` : ""}`);
        }
        throw error;
      }
      totalBytes += bytes.length;
      sized.add(resolved.real);
      if (totalBytes > maxBytes) {
        throw new ResourceLimitError({ maxResourceBytes: maxBytes, resourceBytes: totalBytes, resource: resolved.real });
      }
      const extension = extname(resolved.real).toLowerCase();
      captured = { real: resolved.real, bytes, text: extension === ".css" ? decodeUtf8Strict(bytes, resolved.real) : null };
    }
    if (!captured) throw new Error(`captured asset was lost: ${resolved.real}`);
    assets.set(resolved.route, captured);
    if (extname(resolved.real).toLowerCase() !== ".css" || visitedCss.has(resolved.real)) return;
    visitedCss.add(resolved.real);
    const css = captured.text;
    if (css === null) return;
    if (onReference) for (const raw of cssNames(css)) report(raw, resolved.real);
    for (const raw of cssReferences(css)) add({ raw, requiredStylesheet: false, icon: false }, resolved.real);
  };
  const references = htmlResourceReferences(html, document);
  if (onReference) {
    const { names, base } = htmlNames(document);
    for (const from of [documentBase, ...(base === null ? [] : filesInBase(root, base, documentBase))]) {
      for (const { raw } of references) report(raw, from);
      for (const raw of names) report(raw, from);
    }
  }
  // A base that ends with a slash is a folder; any name in it stands for the place the names start from.
  if (startRoute !== null) for (const reference of references) add(reference, join(root, `${startRoute}${startRoute.endsWith("/") ? "_" : ""}`));
  return { assets, absentRoutes, iconRoutes };
}

export function discoverLocalAssets(html: string, file: string, maxBytes = MAX_RESOURCE_BYTES): Map<string, CapturedAsset> {
  return discoverLocalAssetClosure(html, file, maxBytes).assets;
}

/** UTF-16 or UTF-32 without a mark, ISO-2022-JP or no text at all: valid UTF-8 in which no name can be found. */
function hidesNames(bytes: Buffer): boolean {
  return bytes.includes(0) || bytes.includes(0x1b);
}

/**
 * The files an input names, for one the run did not get to or refused: `--out` must not replace them
 * either. Tolerant where the discovery above refuses, because nothing is measured from it: a page in
 * another encoding and a missing stylesheet still name files. False when there may be more: a file could
 * not be read, nothing says how to read it, or the document holds a script or a frame, which nobody ran.
 * `budget` is shared by all inputs of a run, as one input has it in the discovery.
 */
export function nameLocalFiles(file: string, onReference: (path: string) => void, budget: { bytes: number }, siteRoot?: string): boolean {
  let complete = true;
  /** What the document says about its encoding; a stylesheet that says nothing follows it. */
  let charset: string | undefined;
  const read = (path: string): string => {
    const { size } = statSync(path);
    if (size > budget.bytes) throw new Error("too large");
    budget.bytes -= size;
    const bytes = readFileSync(path);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    if (hidesNames(bytes)) throw new Error("not a text of single bytes");
    const head = bytes.subarray(0, 1024).toString("latin1");
    const declared = /^@charset "([^"]+)";/u.exec(head)?.[1] ?? /<meta\s[^>]*charset\s*=\s*["']?([^\s"'/>;]+)/iu.exec(head)?.[1];
    if (path === documentBase) charset = declared;
    try { return decodeUtf8Strict(bytes, path); } catch { /* in another encoding */ }
    try {
      const decoder = new TextDecoder(declared ?? charset ?? "");
      if (!decoder.encoding.startsWith("utf-")) return decoder.decode(bytes);
    } catch { /* not declared, or not known here */ }
    complete = false;
    return new TextDecoder("windows-1252").decode(bytes);
  };
  const visited = new Set<string>();
  let documentBase = "";
  try {
    const folder = realpathSync(dirname(resolve(file)));
    const root = siteRoot ?? folder;
    const report = (raw: string, from: string): void => {
      for (const path of filesNamedBy(root, raw, from)) {
        onReference(path);
        if (extname(path).toLowerCase() !== ".css" || visited.has(path) || !isInside(root, path) || !isFile(path)) continue;
        visited.add(path);
        try { for (const name of cssNames(read(path))) report(name, path); } catch { complete = false; }
      }
    };
    documentBase = join(folder, basename(resolve(file)));
    const html = read(documentBase);
    const document = parse(html);
    const { names, base, active } = htmlNames(document);
    if (active) complete = false;
    for (const from of [documentBase, ...(base === null ? [] : filesInBase(root, base, documentBase))]) {
      for (const raw of [...htmlResourceReferences(html, document).map((reference) => reference.raw), ...names]) report(raw, from);
    }
  } catch { return false; }
  return complete;
}

function measuredResources(
  requestedUrls: readonly string[],
  localOrigin: string,
  serverResources: readonly ResourceRecord[],
  networkResources: readonly ResourceRecord[],
  routes: ReadonlyMap<ResourceRecord, string>,
): ResourceRecord[] {
  const out = new Map<string, ResourceRecord>();
  for (const record of serverResources) {
    // With its route: `/x/..%2fapp.js` is the file `/app.js`, and its role must not speak for the other request.
    out.set(`${record.requestedUri}\0${record.resolvedUri}\0${record.status}\0${routes.get(record) ?? ""}`, record);
  }
  for (const record of networkResources) {
    out.set(`${record.requestedUri}\0${record.resolvedUri}\0${record.status}`, record);
  }
  for (const requestedUri of requestedUrls) {
    let url: URL;
    try {
      url = new URL(requestedUri);
    } catch {
      continue;
    }
    if (url.origin === localOrigin) continue; // server-side records carry authoritative 200/403/404.
    if ([...out.values()].some((record) => record.requestedUri === requestedUri || record.resolvedUri === url.href)) continue;
    const record: ResourceRecord = {
        requestedUri,
        resolvedUri: url.href,
        scheme: url.protocol.replace(/:$/u, ""),
        origin: url.origin === "null" ? `${url.protocol}//` : url.origin,
        status: null,
        bytes: null,
        sha256: null,
        outcome: "failed",
      };
    out.set(`${record.requestedUri}\0${record.resolvedUri}`, record);
  }
  return [...out.values()].sort((a, b) =>
    a.resolvedUri.localeCompare(b.resolvedUri) || a.requestedUri.localeCompare(b.requestedUri),
  );
}

export function documentArtifactKey(path: string, ordinal: number, runId: string): string {
  return `${runId}-${String(ordinal + 1).padStart(4, "0")}-${basename(path, extname(path)).replace(/[^A-Za-z0-9._-]/gu, "-")}-${sha256Short(resolve(path))}`;
}

/** Local stylesheets are part of the collision gate, including an @import chain. */
export function collisionSources(
  html: string,
  assetsOrFile: ReadonlyMap<string, CapturedAsset> | string,
  maxBytes = MAX_RESOURCE_BYTES,
): CollisionSource[] {
  // Compatibility for focused unit callers. Production passes its already-captured map, and is
  // therefore never permitted to reopen the resource tree between collision and serving.
  const assets = typeof assetsOrFile === "string" ? discoverLocalAssets(html, assetsOrFile, maxBytes) : assetsOrFile;
  const out: CollisionSource[] = [{ origin: "document", text: html }];
  const seen = new Set<string>();
  for (const asset of assets.values()) {
    if (extname(asset.real).toLowerCase() !== ".css" || seen.has(asset.real) || asset.text === null) continue;
    seen.add(asset.real);
    out.push({ origin: asset.real, text: asset.text });
  }
  return out;
}

function normalisedAllowedOrigins(options: RenderOptions): Set<string> {
  const result = new Set<string>();
  for (const value of options.network.allowed) {
    try {
      result.add(new URL(value).origin);
    } catch {
      // parseArgs accepts strings; a malformed origin is denied here rather than broadening access.
    }
  }
  return result;
}

/** A diagnostic label from an observed resource, without host directories or URL payloads. */
export function resourceFailureDetail(
  resource: Pick<ResourceRecord, "resolvedUri" | "status">,
  logicalRoute?: string,
): string {
  let identity = "[unavailable resource identity]";
  if (logicalRoute) {
    // The serving layer owns this route; it is not a host pathname or an inferred CDP identity. It is
    // decoded and without the query, so a `#` or `?` in it belongs to the name.
    identity = logicalRoute;
  } else {
    try {
      const url = new URL(resource.resolvedUri);
      if (url.protocol === "file:") identity = basename(fileURLToPath(url));
      else if (url.protocol === "artifact:") identity = `artifact:${url.pathname}`;
      else if (["http:", "https:"].includes(url.protocol)) identity = `${url.origin}${url.pathname}`;
      else identity = `${url.protocol}[payload withheld]`;
    } catch { /* Unknown identity stays explicit; failed acquisition is not excused. */ }
  }
  return `${identity} (${resource.status ?? "unknown status"})`;
}

/** `<link rel="prefetch">`: Chrome gives it no type of its own, and scripts cannot set this header. */
function prefetches(headers: unknown): boolean {
  return Object.entries(headers ?? {}).some(([name, value]) => name.toLowerCase() === "sec-purpose" && String(value).startsWith("prefetch"));
}

function namedAddress(url: string, localOrigin: string): string {
  return resourceFailureDetail({ resolvedUri: url, status: null }, localRouteOf(url, localOrigin) ?? undefined).replace(/ \(unknown status\)$/u, "");
}

interface NetworkTracker {
  resources: ResourceRecord[];
  /** Browser-observed fetch roles, including local server requests and dynamic stylesheet loads. */
  localRequestRoles: Map<string, Set<string>>;
  redirects: { from: string; to: string; status: number }[];
  /** One page-owned public CDP session: requestId identifies a transport across redirect hops. */
  inFlight: Map<string, { url: string; resourceType: string; preload: boolean; worker: boolean; frame: string | null; responseStatus?: number; responseUrl?: string }>;
  /** By frame, what was cancelled while the frame loaded: settled when the frame is gone or has loaded a document. */
  cancelledInFrame: Map<string, string[]>;
  /** What failed so that the run cannot go on, for the message. */
  failedTransports: { url: string; status: number | null }[];
  /** Images asked for since the last print began. */
  lateImages: Set<string>;
  close(): Promise<void>;
  pendingBodies: Set<Promise<void>>;
  afterRendered: boolean;
  activityAfterRendered: number;
  loadedBytes: number;
  limitExceeded: { maxResourceBytes: number; resourceBytes: number; resource: string } | null;
  errors: string[];
}

const FAVICON_DECLARATION_TIMEOUT_MS = 5_000;
/** True when a live `<link rel~="icon">` resolves to exactly `href` (fail-closed on any error). */
function iconDeclaredSource(href: string): string {
  return `(() => {
    const P = window.__blPrimitives;
    for (const link of P.all(document, "link")) {
      const rel = String(P.attr(link, "rel") || "").toLowerCase().split(/\\s+/u);
      if (rel.indexOf("icon") < 0) continue;
      const value = P.attr(link, "href");
      if (value === null) continue;
      try { if (new URL(value, document.baseURI).href === ${JSON.stringify(href)}) return true; } catch (_) { return true; }
    }
    return false;
  })()`;
}

export async function configureNetwork(
  page: PageLike,
  localOrigin: string,
  options: RenderOptions,
  blocked: { count: number },
  absentRoutes: ReadonlySet<string> = new Set(),
  explicitlyReferencedRoutes: ReadonlySet<string> = new Set(),
): Promise<NetworkTracker> {
  const allowed = normalisedAllowedOrigins(options);
  const tracker: NetworkTracker = {
    resources: [], localRequestRoles: new Map(), redirects: [], inFlight: new Map(), cancelledInFrame: new Map(), failedTransports: [], lateImages: new Set(), close: async () => {}, pendingBodies: new Set(), afterRendered: false,
    activityAfterRendered: 0, loadedBytes: 0, limitExceeded: null, errors: [],
  };
  if (!page.createCDPSession) throw new Error("the browser driver exposes no CDP network lifecycle session");
  const session = await page.createCDPSession();
  let closing = false;
  tracker.close = async () => {
    if (closing) return;
    closing = true;
    await session.detach();
  };
  try {
    if (!session.on) throw new Error("the browser driver exposes no CDP network lifecycle events");
    const activity = (): void => { if (tracker.afterRendered) tracker.activityAfterRendered += 1; };
    const lifecycleError = (detail: string): void => { tracker.errors.push(`network lifecycle ${detail}`); activity(); };
    const frames = new Set<string>();
    const goneFrames = new Set<string>();
    /** Frames that show a document by now. */
    const shownFrames = new Set<string>();
    /** Requests whose end says nothing: those of a frame that is gone, and `about:srcdoc`, whose start the browser never tells. */
    const settled = new Set<string>();
    session.on("Network.requestWillBeSent", (payload: unknown) => {
      const event = payload as { requestId?: unknown; loaderId?: unknown; frameId?: unknown; request?: { url?: unknown; headers?: unknown; isLinkPreload?: unknown }; type?: unknown; redirectResponse?: unknown } | null;
      if (!event || typeof event.requestId !== "string" || typeof event.request?.url !== "string") {
        lifecycleError("request event is malformed"); return;
      }
      if (event.type === "Image") tracker.lateImages.add(namedAddress(event.request.url, localOrigin));
      // CDP reuses requestId for a redirect chain. A new hop replaces its predecessor but stays
      // pending; neither Puppeteer object identity nor a shared URL establishes transport identity.
      if (tracker.inFlight.has(event.requestId) && !event.redirectResponse) {
        lifecycleError("duplicate request ID without a redirect hop");
      }
      tracker.inFlight.set(event.requestId, { url: event.request.url,
        resourceType: prefetches(event.request.headers) ? "prefetch" : typeof event.type === "string" ? event.type.toLowerCase() : "unknown",
        preload: event.request.isLinkPreload === true,
        // The script of a worker belongs to no document, and its end is told to nobody here.
        worker: event.type === "Script" && event.loaderId === "", frame: typeof event.frameId === "string" ? event.frameId : null });
      activity();
    });
    session.on("Network.responseReceived", payload => {
      const event = payload as { requestId?: unknown; response?: { status?: unknown; url?: unknown } } | null;
      if (!event || typeof event.requestId !== "string" || !event.response ||
          typeof event.response.status !== "number" || !Number.isInteger(event.response.status) ||
          event.response.status < 100 || event.response.status > 599 || typeof event.response.url !== "string") {
        lifecycleError("response event is malformed"); return;
      }
      const pending = tracker.inFlight.get(event.requestId);
      if (!pending) { lifecycleError("response event has no observed request"); return; }
      pending.responseStatus = event.response.status;
      pending.responseUrl = event.response.url;
      activity();
    });
    const terminal = (payload: unknown, failed: boolean): void => {
      const event = payload as { requestId?: unknown; type?: unknown; errorText?: unknown; canceled?: unknown } | null;
      if (!event || typeof event.requestId !== "string") { lifecycleError("terminal event is malformed"); return; }
      const pending = tracker.inFlight.get(event.requestId);
      if (!pending && settled.has(event.requestId)) { activity(); return; }
      const aborted = failed && event.canceled === true && event.errorText === "net::ERR_ABORTED";
      // An `about:srcdoc` that Paged.js took out while it was being read, which the browser tells next.
      if (!pending && aborted && event.type === "Document") {
        tracker.cancelledInFrame.set(`request ${event.requestId}`, ["about:srcdoc"]);
        activity();
        return;
      }
      if (!pending) lifecycleError("terminal event has no observed request");
      tracker.inFlight.delete(event.requestId);
      // A cancelled, unread body of an observed loopback deny response is not an unknown
      // transport failure. Chromium emits this for the fixture's Fetch of a denied sibling.
      // Keep the request pending until this terminal event and retain the server's403 record.
      // The same holds for a stylesheet or script that the document names and the root does not
      // hold: the check after the measurement ends that run with exit 3 and names the file, while
      // an error here would say "transport failed". Only those exact routes share this path;
      // relative and dynamic ones, remote requests, missing responses and failed successful
      // responses remain errors.
      let knownDenyCancellation = false;
      // Paged.js takes a frame out and puts it on the next page while it still loads: the browser cancels
      // what was on the way and loads it anew in a new frame. Told by frame, because other frames can
      // have the same address; `awaitNetworkQuiet()` holds out until the old one is gone.
      let movedFrame = false;
      if (pending?.frame != null && frames.has(pending.frame) && pending.url.startsWith(`${localOrigin}/`)) {
        movedFrame = aborted;
        if (movedFrame && !goneFrames.has(pending.frame)) {
          tracker.cancelledInFrame.set(pending.frame, [...tracker.cancelledInFrame.get(pending.frame) ?? [], pending.url]);
        } else if (!failed && pending.resourceType === "document") tracker.cancelledInFrame.delete(pending.frame);
      }
      if (failed && pending?.responseStatus === 403 && pending.responseUrl === pending.url && aborted) {
        try {
          const uri = new URL(pending.url);
          // Data preloaded for a script has no type of its own; Chromium on Linux cancels its unread body.
          const data = ["fetch", "xhr", "eventsource", "prefetch"].includes(pending.resourceType) || (pending.preload && pending.resourceType === "other");
          const absent = ["stylesheet", "script"].includes(pending.resourceType) && absentRoutes.has(localRoute(uri.pathname));
          knownDenyCancellation = uri.origin === localOrigin && (data || absent);
        }
        catch { /* Malformed resource identity cannot establish the local-deny exception. */ }
      }
      if (failed && pending && !knownDenyCancellation && !movedFrame) tracker.failedTransports.push({ url: pending.url, status: pending.responseStatus ?? null });
      if (failed && !knownDenyCancellation && !movedFrame) lifecycleError(`transport failed: ${typeof event.errorText === "string" ? event.errorText : "unknown failure"}`);
      activity();
    };
    session.on("Network.loadingFinished", payload => terminal(payload, false));
    session.on("Network.loadingFailed", payload => terminal(payload, true));
    session.on("Page.frameAttached", payload => {
      const { frameId } = (payload ?? {}) as { frameId?: unknown };
      if (typeof frameId === "string") frames.add(frameId);
    });
    session.on("Page.frameDetached", payload => {
      const { frameId, reason } = (payload ?? {}) as { frameId?: unknown; reason?: unknown };
      // "swap": the frame goes on in another process.
      if (typeof frameId !== "string" || reason === "swap") return;
      goneFrames.add(frameId);
      tracker.cancelledInFrame.delete(frameId);
      const unstarted = [...tracker.cancelledInFrame.keys()].find((key) => key.startsWith("request "));
      if (unstarted !== undefined && !shownFrames.has(frameId)) tracker.cancelledInFrame.delete(unstarted);
      // Taken out before its request was let through, the browser reports no end of it.
      for (const [id, request] of tracker.inFlight) if (request.frame === frameId) { tracker.inFlight.delete(id); settled.add(id); }
      activity();
    });
    session.on("Page.frameNavigated", payload => {
      const { frame } = (payload ?? {}) as { frame?: { id?: unknown; loaderId?: unknown; url?: unknown } };
      if (typeof frame?.id === "string") shownFrames.add(frame.id);
      if (frame?.url === "about:srcdoc" && typeof frame.loaderId === "string") settled.add(frame.loaderId);
    });
    session.on("Disconnected", () => { if (!closing) lifecycleError("session disconnected before acquisition completed"); });
    await session.send("Network.enable");
    await session.send("Page.enable");
  } catch (error) {
    try { await tracker.close(); }
    catch (cleanupError) { throw new Error(`${String(error)}; network session cleanup failed: ${String(cleanupError)}`); }
    throw error;
  }
  const records = new Map<RequestLike, ResourceRecord>();
  try {
    if (!page.setRequestInterception) throw new Error("the browser driver exposes no request-interception boundary");
    await page.setRequestInterception(true);
  } catch (error) {
    try { await tracker.close(); }
    catch (cleanupError) { throw new Error(`${String(error)}; network session cleanup failed: ${String(cleanupError)}`); }
    throw error;
  }
  try {
    page.on("request", (payload: unknown) => {
      const request = payload as RequestLike;
      if (tracker.afterRendered) tracker.activityAfterRendered += 1;
      let permit = false;
      let respondEmptyFavicon = false;
      try {
        const url = new URL(request.url());
        const described = request as RequestLike & { resourceType?: () => string; headers?: () => unknown };
        const resourceType = prefetches(described.headers?.()) ? "prefetch" : described.resourceType?.() ?? "unknown";
        if (url.origin === localOrigin) {
          // Unreferenced browser-default /favicon.ico fetches (resourceType "other", never
          // stylesheet/script/image/fetch and never named in HTML/CSS) receive 204 No Content
          // rather than failing as a 403 local-resource error. Explicitly referenced assets and
          // dynamic stylesheet/script/image loads at /favicon.ico stay strictly fail-closed.
          // Only the browser's own default request qualifies: exactly /favicon.ico, no query or
          // fragment, and no icon link in the live DOM resolving to it (checked when it arrives,
          // so script-inserted declarations count too). Anything else takes the regular path.
          if (url.pathname === "/favicon.ico" && url.search === "" && url.hash === "" &&
              !explicitlyReferencedRoutes.has("/favicon.ico") &&
              resourceType === "other" && typeof request.respond === "function") {
            respondEmptyFavicon = true;
          } else {
            const route = localRoute(url.pathname);
            const roles = tracker.localRequestRoles.get(route) ?? new Set<string>();
            // Puppeteer's resource type records the request role independently of its filename.
            // Unknown drivers decline the ambient exemption instead of silently accepting a failure.
            roles.add(resourceType);
            tracker.localRequestRoles.set(route, roles);
          }
        }
        permit =
          url.origin === localOrigin ||
          ["data:", "blob:", "about:"].includes(url.protocol) ||
          (options.network.mode === "allowlist" && allowed.has(url.origin));
        if (url.origin !== localOrigin && !["data:", "blob:", "about:"].includes(url.protocol)) {
          const record: ResourceRecord = {
            requestedUri: url.href,
            resolvedUri: url.href,
            scheme: url.protocol.replace(/:$/u, ""),
            origin: url.origin === "null" ? `${url.protocol}//` : url.origin,
            status: null,
            bytes: null,
            sha256: null,
            outcome: permit ? "failed" : "blocked",
          };
          tracker.resources.push(record);
          records.set(request, record);
        }
      } catch {
        permit = false;
      }
      if (respondEmptyFavicon) {
        const href = request.url();
        void (async () => {
          let declared = true;
          try { declared = await withTimeout(page.evaluate<boolean>(iconDeclaredSource(href)), FAVICON_DECLARATION_TIMEOUT_MS, "favicon declaration probe"); }
          catch { declared = true; }
          if (!declared) { void request.respond!({ status: 204, body: "" }); return; }
          // A declared icon is a document resource like any other.
          const roles = tracker.localRequestRoles.get("/favicon.ico") ?? new Set<string>();
          roles.add("other");
          tracker.localRequestRoles.set("/favicon.ico", roles);
          void request.continue();
        })();
      }
      else if (permit) void request.continue();
      else {
        blocked.count += 1;
        const record = records.get(request);
        if (record) { record.bytes = 0; record.outcome = "blocked"; }
        void request.abort("blockedbyclient");
      }
    });
    page.on("requestfinished", (payload: unknown) => {
      const request = payload as RequestLike;
      if (tracker.afterRendered) tracker.activityAfterRendered += 1;
      const record = records.get(request);
      if (!record) return;
      const response = request.response?.();
      if (!response) { record.outcome = "failed"; tracker.errors.push(`no response for ${record.requestedUri}`); return; }
      const bodyTask = (async () => {
        try {
          const status = response.status();
          if (status >= 300 && status < 400) {
            record.status = status; record.bytes = 0; record.resolvedUri = response.url();
            record.sha256 = createHash("sha256").update(new Uint8Array()).digest("hex");
            record.outcome = "loaded";
            return;
          }
          const declared = Number(response.headers?.()["content-length"] ?? "NaN");
          if (Number.isFinite(declared) && declared > MAX_RESOURCE_BYTES) {
            tracker.limitExceeded = {
              maxResourceBytes: MAX_RESOURCE_BYTES, resourceBytes: declared, resource: response.url(),
            };
            record.status = status; record.bytes = declared; record.resolvedUri = response.url(); record.outcome = "failed";
            return;
          }
          const body = await response.buffer();
          record.status = status;
          record.bytes = body.length;
          record.resolvedUri = response.url();
          record.sha256 = createHash("sha256").update(body).digest("hex");
          record.outcome = "loaded";
          tracker.loadedBytes += body.length;
          if (body.length > MAX_RESOURCE_BYTES || tracker.loadedBytes > MAX_RESOURCE_BYTES) {
            tracker.limitExceeded = {
              maxResourceBytes: MAX_RESOURCE_BYTES, resourceBytes: tracker.loadedBytes, resource: response.url(),
            };
          }
          const chain = request.redirectChain?.() ?? [];
          const hops = [...chain, request];
          for (let index = 0; index + 1 < hops.length; index += 1) {
            const fromRequest = hops[index]!;
            const fromResponse = fromRequest.response?.();
            if (!fromResponse) continue;
            tracker.redirects.push({ from: fromRequest.url(), to: hops[index + 1]!.url(), status: fromResponse.status() });
          }
        } catch (error) {
          record.outcome = "failed";
          tracker.errors.push(`response body unreadable for ${record.requestedUri}: ${error instanceof Error ? error.message : String(error)}`);
        }
      })();
      tracker.pendingBodies.add(bodyTask);
      void bodyTask.finally(() => tracker.pendingBodies.delete(bodyTask));
    });
    page.on("requestfailed", (payload: unknown) => {
      const request = payload as RequestLike;
      if (tracker.afterRendered) tracker.activityAfterRendered += 1;
      const record = records.get(request);
      if (record && record.outcome !== "blocked") record.outcome = "failed";
    });
    return tracker;
  } catch (error) {
    try { await tracker.close(); }
    catch (cleanupError) { throw new Error(`${String(error)}; network session cleanup failed: ${String(cleanupError)}`); }
    throw error;
  }
}

async function crossCheckPage(page: PageLike): Promise<ReturnType<typeof compareGeometry>> {
  const batch = await page.evaluate<GeometrySampleBatch>(geometrySampleSource(CROSS_CHECK_SAMPLE_SIZE));
  const inPage = batch.samples;
  if (!page.createCDPSession) throw new Error("the browser driver exposes no CDP session for the geometry oracle");
  const session = await page.createCDPSession();
  try {
    await session.send("DOM.enable");
    const { root } = await session.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: -1, pierce: false });
    const out: GeometrySample[] = [];
    for (const sample of inPage) {
      if (!sample.selector || sample.occurrence === undefined) continue;
      const { nodeIds } = await session.send<{ nodeIds: number[] }>("DOM.querySelectorAll", { nodeId: root.nodeId, selector: sample.selector });
      const nodeId = nodeIds[sample.occurrence];
      if (!nodeId) continue;
      let model: { border: number[] };
      try {
        ({ model } = await session.send<{ model: { border: number[] } }>("DOM.getBoxModel", { nodeId }));
      } catch {
        // An inaccessible box is a missing oracle answer. Leaving this sample absent lets
        // compareGeometry produce the fatal, attributable cross-check event instead of a generic
        // checker crash or a quiet skip.
        continue;
      }
      const q = model.border;
      out.push({ key: sample.key, ...quadEnvelope(q) });
    }
    // Small documents can expose fewer than eight addressable eligible CSS boxes; in that case
    // every one is checked. Returning the full pre-limit eligible population makes that reduction
    // visible and turns accidental sample-array truncation into a fatal cardinality mismatch.
    const required = Math.min(CROSS_CHECK_SAMPLE_SIZE, batch.eligible);
    return compareGeometry(inPage, out, CROSS_CHECK_TOLERANCE_PX, required, batch);
  } finally {
    await session.detach().catch(() => undefined);
  }
}

/** Asks the browser's own tree for the boxes of numbers and bullets: no script on the page can measure a `::marker`. */
export async function footnoteMarkerFaults(page: PageLike, markers: readonly NoteMarker[]): Promise<FootnoteFault[]> {
  if (markers.length === 0) return [];
  if (!page.createCDPSession) throw new Error("the browser driver exposes no CDP session for the numbers of footnotes");
  const session = await page.createCDPSession();
  try {
    await session.send("DOM.enable");
    const { root } = await session.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 0 });
    const { nodeIds } = await session.send<{ nodeIds: number[] }>("DOM.querySelectorAll", { nodeId: root.nodeId, selector: MARKER_HOLDER_SELECTOR });
    const boxes: MarkerBox[] = [];
    for (const { at } of markers) {
      try {
        const { node } = await session.send<{ node: { pseudoElements?: { pseudoType?: string; backendNodeId: number }[] } }>("DOM.describeNode", { nodeId: nodeIds[at]!, depth: 0 });
        const marker = node.pseudoElements?.find((pseudo) => pseudo.pseudoType === "marker");
        if (!marker) { boxes.push(null); continue; }
        const { model } = await session.send<{ model: { border: number[] } }>("DOM.getBoxModel", { backendNodeId: marker.backendNodeId });
        boxes.push(quadEnvelope(model.border));
      } catch { boxes.push(undefined); }
    }
    return markerFaults(markers, boxes);
  } finally {
    await session.detach().catch(() => undefined);
  }
}

function fatalInfrastructure(events: readonly InfraEvent[]): boolean {
  return events.some((event) => !IS.nonFatalInfraEventKind.has(event.kind));
}

/**
 * Evidence is part of acquisition, not a reporting adornment.  If it adds a fatal event, the
 * already assembled snapshot is withdrawn before the rule engine can observe it.
 */
export function finalizeEvidenceAcquisition(
  path: string,
  snapshot: NonNullable<DocumentInput["snapshot"]>,
  infrastructure: readonly InfraEvent[],
  evidence: EvidenceOutcome,
  evidenceRequired?: boolean,
  /** Document-level declines of the acquisition itself; first, because they precede the evidence. */
  acquisitionDeclines: readonly NotMeasured[] = [],
): DocumentInput {
  const allInfrastructure = [...infrastructure, ...evidence.infrastructure];
  const notMeasured = [...acquisitionDeclines, ...evidence.notMeasured];
  const renderArtifact = evidence.pdfArtifact ? {
    ...evidence.pdfArtifact, kind: "diagnostic-pdf" as const,
    inputHtmlSha256: snapshot.meta.inputIdentity?.html ?? null,
    withEvidenceOverlay: evidence.deliveredWithOverlay,
    relation: "same-acquisition" as const, delivery: "not-asserted" as const,
  } : undefined;
  if (fatalInfrastructure(allInfrastructure)) {
    return {
      path,
      ...(renderArtifact ? { renderArtifact } : {}),
      ...(evidenceRequired !== undefined ? { evidenceRequirement: { required: evidenceRequired, expectedPages: snapshot.pages.length } } : {}),
      snapshot: null,
      infrastructure: allInfrastructure,
      evidence: [],
      boundSids: [],
      notMeasured,
    };
  }
  return {
    path,
    ...(renderArtifact ? { renderArtifact } : {}),
    ...(evidenceRequired !== undefined ? { evidenceRequirement: { required: evidenceRequired, expectedPages: snapshot.pages.length } } : {}),
    snapshot,
    infrastructure: allInfrastructure,
    evidence: evidence.evidence,
    boundSids: [...evidence.boundSids],
    notMeasured,
  };
}

/** A fatal event discovered during final resource cleanup invalidates every earlier document. */
export function withdrawFatalCleanupDocuments(documents: readonly DocumentInput[]): void {
  for (const document of documents) {
    if (!fatalInfrastructure(document.infrastructure)) continue;
    document.snapshot = null;
    document.evidence = [];
    document.boundSids = [];
  }
}

interface AcquireContext {
  browser: BrowserLike;
  browserVersion: string;
  rendererPath: string;
  layoutSource: LayoutSource;
  pagedjsSource: string;
  rasterizer: OpenRasterizerResult["rasterizer"];
  options: RenderOptions;
  blocked: { count: number };
  contentPages: Set<PageLike>;
  injectSourceIds: typeof injectSourceIds;
  ownershipFailed: boolean;
  lateOwnershipCleanupFailed: boolean;
  lateOwnershipCleanupDetail: string | null;
  runId: string;
  localResources: Set<string>;
  /** Positions of the inputs whose named files are all in `localResources`. */
  listed: Set<number>;
}

interface OpenedContentPage {
  page: PageLike;
  browserContext: BrowserContextLike;
  apparatusCapability: string;
  collectorNonce: string | null;
  pageErrors: string[];
  cascadeHints: Record<string, BreakCauseCascadeHint | null>;
  sourceLayoutRisks: { risk: string; count: number }[];
  /** The visible canvases before pagination, in the order they are kept in the page; read in the measured run only. */
  canvases: CanvasState[];
  imageFailures: ImageDecodeFailure[];
  prePaginationFigureTree: RawRuntimeFigureTree | null;
  prePaginationScriptMutations: number;
  postPaginationMutations: number;
  network: NetworkTracker;
  close(): Promise<void>;
}

interface RawRuntimeFigureBody {
  tag: "img" | "svg" | "table";
  authorId: string | null;
  value: string;
  tableSid: string;
}

interface RawRuntimeFigureTree {
  ids: Record<string, number>;
  namedAnchors: Record<string, number>;
  figures: {
    sid: string;
    captionSids: string[];
    captionPosition: "before" | "after" | null;
    body: RawRuntimeFigureBody | null;
    bodyCandidates?: RawRuntimeFigureBody[];
  }[];
  referenceBlocks: { sid: string; references: { href: string; targetId: string | null }[] }[];
  prePaginationScriptMutations?: number;
  elementCount?: number;
}

class FontLoadFailure extends Error {}
class ImageLoadFailure extends Error {}
class OperationalBoundaryFailure extends Error {
  readonly events: InfraEvent[];
  constructor(events: InfraEvent[]) {
    super(events.map((event) => event.detail).join("; "));
    this.events = events;
  }
}

class AcquisitionAborted extends Error {}

function abortable<T>(operation: Promise<T>, signal: AbortSignal, stage: string): Promise<T> {
  if (signal.aborted) return Promise.reject(new AcquisitionAborted(`acquisition aborted at ${stage}`));
  return new Promise<T>((resolveOperation, rejectOperation) => {
    const abort = (): void => rejectOperation(new AcquisitionAborted(`acquisition aborted at ${stage}`));
    signal.addEventListener("abort", abort, { once: true });
    operation.then(
      (value) => { signal.removeEventListener("abort", abort); resolveOperation(value); },
      (error) => { signal.removeEventListener("abort", abort); rejectOperation(error); },
    );
  });
}

function abortablePage(page: PageLike, signal: AbortSignal): PageLike {
  return new Proxy(page, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof value !== "function") return value;
      // Puppeteer's EventEmitter methods access private fields. Returning the bare method makes
      // the Proxy the receiver and throws `Cannot read private member #handlers`; listener setup
      // is synchronous, so bind it to the owned target without wrapping it in an abort Promise.
      if (property === "on") {
        return (...args: unknown[]) => (value as (...inner: unknown[]) => unknown).apply(target, args);
      }
      return (...args: unknown[]) => abortable(
        Promise.resolve((value as (...inner: unknown[]) => unknown).apply(target, args)),
        signal,
        `page.${String(property)}`,
      );
    },
  }) as PageLike;
}

interface ResourceBarrierResult {
  failedFonts: string[];
  failedImages: RawImageDecodeFailure[];
}

interface RawImageDecodeFailure {
  uri: string;
  resourceIndex: number;
  width: number;
  height: number;
  widthAttribute: string | null;
  heightAttribute: string | null;
}

interface ImageDecodeFailure {
  uri: string;
  resourceIndex: number;
  width: number;
  height: number;
  declaredWidth: number;
  declaredHeight: number;
}

function positiveHtmlDimension(raw: string | null): number | null {
  if (raw === null || !/^\s*\d+\s*$/u.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export interface RuntimeIntegrityStatus {
  sidMutations: number;
  prePaginationScriptMutations?: number;
  mutationRecordsAfterRendered: number;
  paginationPreviewCalls: number;
  /** Source ids in document order, outside any page or inside a page's content. */
  sids: string[];
  /** Pages in the paginated document; what "every page box" is counted against. */
  pageCount?: number;
  /**
   * Source ids in the footnote area inside an element Paged.js marked as a note
   * (`data-note="footnote"`). They keep identity but not source order.
   */
  footnoteSids?: string[];
  /**
   * Source ids in a page box outside the page area and the margin boxes, with their page and
   * whether they precede that page's area. Paged.js puts a `position: fixed` element's clone
   * there, at the HEAD of every page box.
   */
  pageBoxSids?: { sid: string; page: number; beforeArea: boolean }[];
  /** Source ids anywhere else on a page: inside the page area, outside the content and the notes. */
  displacedSids?: string[];
  /** Source ids inside margin boxes: `position: running(...)` clones of an in-flow original. */
  marginSids?: string[];
  /** Elements that scripts put into the document after Paged.js had read it. */
  lateElements?: number;
}

export function validateRuntimeSidState(
  expectedSids: readonly string[],
  status: RuntimeIntegrityStatus,
): string[] {
  const issues: string[] = [];
  if (status.sidMutations > 0) issues.push(`${status.sidMutations} reserved source-id attribute mutation(s)`);
  const expectedIndex = new Map(expectedSids.map((sid, index) => [sid, index]));
  const distinctObserved: string[] = [];
  const seen = new Set<string>();
  for (const [position, sid] of status.sids.entries()) {
    const owner = expectedIndex.get(sid);
    if (owner === undefined) {
      issues.push(`unknown source id at ${position}: ${sid}`);
      continue;
    }
    // Paged.js may clone a containing source block on several pages. Its later fragments can
    // therefore appear after descendants. Identity order is the order of FIRST occurrences;
    // repetitions are ownership fragments, not new source blocks.
    if (seen.has(sid)) continue;
    seen.add(sid);
    distinctObserved.push(sid);
  }
  // Copies Paged.js places OUTSIDE the page content are checked for identity, presence and the
  // signature of the Paged.js step that put them there, not for order, because the paginator
  // itself puts them out of source order. The margin boxes come before the content area in every
  // page box, so a running element's clone on page 1 used to precede everything the source puts
  // before it, and an ordinary document whose running title was not its first element ended
  // `checker-crashed` (exit 3). A block footnote is moved into the footnote area after the page's
  // content, and a `position: fixed` element leaves the flow for a clone at the head of every
  // page box.
  //
  // What this cannot hide. Every attribute mutation of a reserved id, anywhere, is still counted
  // above; an unknown id in any list is still an issue; every expected id must still be present
  // somewhere; and the order of the flow — which is all that the snapshot measures — is still
  // compared exactly. Each out-of-flow place accepts only what Paged.js itself puts there:
  //  - a margin box carries only clones of an element whose original stays in the flow, so an id
  //    found ONLY in margin boxes is an element moved out of the flow;
  //  - the footnote area carries only elements Paged.js marked `data-note="footnote"` (and their
  //    descendants), and it is inside the page area, so the snapshot still measures them;
  //  - the rest of a page box carries only `position: fixed` clones, which Paged.js removes from
  //    the flow and inserts at the head of EVERY page box. A page-box id that has an in-flow
  //    occurrence, is missing from some page, or sits after the page's area is an element a script
  //    moved there — out of every measurement — and is an issue.
  // Anything else on a page outside the content, the notes and the margins is an issue as well.
  const moved = new Set<string>();
  const known = (kind: string, list: readonly string[]): string[] => {
    const out: string[] = [];
    for (const [position, sid] of list.entries()) {
      if (expectedIndex.has(sid)) out.push(sid);
      else issues.push(`unknown ${kind} source id at ${position}: ${sid}`);
    }
    return out;
  };
  for (const sid of known("footnote", status.footnoteSids ?? [])) if (!seen.has(sid)) moved.add(sid);
  const marginKnown = new Set(known("margin", status.marginSids ?? []));
  for (const sid of new Set(known("displaced", status.displacedSids ?? []))) {
    // The displaced bucket holds everything in the page area outside the page content that is not
    // inside a Paged.js note: an element in the footnote area without `data-note="footnote"` lands
    // here too, so the message may not say "outside the footnote area".
    issues.push(`source id ${sid} is in the page area outside the page content and is not inside a Paged.js footnote (data-note="footnote")`);
  }
  const pageBox = new Map<string, { pages: Set<number>; afterArea: boolean }>();
  for (const [position, entry] of (status.pageBoxSids ?? []).entries()) {
    if (!expectedIndex.has(entry.sid)) {
      issues.push(`unknown page-box source id at ${position}: ${entry.sid}`);
      continue;
    }
    const record = pageBox.get(entry.sid) ?? { pages: new Set<number>(), afterArea: false };
    record.pages.add(entry.page);
    if (!entry.beforeArea) record.afterArea = true;
    pageBox.set(entry.sid, record);
  }
  const pageCount = status.pageCount ?? 0;
  for (const [sid, record] of pageBox) {
    const onEveryPage = pageCount > 0 && record.pages.size === pageCount;
    if (seen.has(sid) || !onEveryPage || record.afterArea) {
      const why = seen.has(sid) ? "it also has an in-flow occurrence"
        : !onEveryPage ? `it is in ${record.pages.size} of ${pageCount} page boxes`
          : "it follows the page area";
      issues.push(`source id ${sid} is in a page box but is not a position: fixed clone: ${why}`);
      continue;
    }
    moved.add(sid);
  }
  for (const sid of marginKnown) {
    if (!seen.has(sid) && !moved.has(sid)) {
      issues.push(`source id ${sid} exists only in margin boxes, without its in-flow original`);
    }
  }
  const expectedInFlow = expectedSids.filter((sid) => !moved.has(sid));
  if (distinctObserved.length + moved.size !== expectedSids.length) {
    issues.push(`expected ${expectedSids.length} distinct source ids, found ${distinctObserved.length + moved.size}`);
  }
  for (let index = 0; index < Math.max(distinctObserved.length, expectedInFlow.length); index += 1) {
    if (distinctObserved[index] !== expectedInFlow[index]) {
      issues.push(`source-id order mismatch at ${index}: ${distinctObserved[index] ?? "missing"} != ${expectedInFlow[index] ?? "missing"}`);
      break;
    }
  }
  return issues;
}

/**
 * The place where the pages end although the document goes on, or null when the ids are wrong in any
 * other way. Paged.js 0.4.3 gives up at an element it cannot place ("Layout repeated at" on the
 * console), drops everything behind it and reports success. That is no fault of the ids, so it must
 * not read like a crash of this tool.
 */
export function paginationStop(expectedSids: readonly string[], status: RuntimeIntegrityStatus): { missing: number; first: string } | null {
  if (status.sidMutations > 0 || (status.displacedSids ?? []).length > 0) return null;
  const inFlow = new Set(status.sids);
  const placed = new Set([...status.sids, ...(status.footnoteSids ?? []), ...(status.marginSids ?? []), ...(status.pageBoxSids ?? []).map(({ sid }) => sid)]);
  const known = new Set(expectedSids);
  if ([...placed].some((sid) => !known.has(sid))) return null;
  const end = expectedSids.findIndex((sid) => !placed.has(sid));
  if (end <= 0) return null;
  // The flow has to be the one of the source up to there, and nothing more.
  const before = expectedSids.slice(0, end).filter((sid) => inFlow.has(sid));
  if ([...inFlow].some((sid, index) => sid !== before[index])) return null;
  return { missing: expectedSids.filter((sid) => !placed.has(sid)).length, first: expectedSids[end]! };
}

/** Source IDs are ordered by parser offsets, never by their variable-width numeric suffix. */
export function orderedSourceSids(sourceMap: Readonly<Record<string, SourceRef>>): string[] {
  return Object.entries(sourceMap).sort(([, a], [, b]) => a.offset - b.offset).map(([sid]) => sid);
}

export function operationalLimitEvents(input: {
  pages: number;
  domNodes: number;
  mutationsAfterRendered: number;
  resourceLimit: NetworkTracker["limitExceeded"];
}): InfraEvent[] {
  const events: InfraEvent[] = [];
  if (input.pages > MAX_PAGES || input.domNodes > MAX_DOM_NODES) {
    events.push({
      kind: "limit-exceeded",
      detail: "the paginated document exceeds a §13.3 structural limit",
      measured: { pages: input.pages, domNodes: input.domNodes, maxPages: MAX_PAGES, maxDomNodes: MAX_DOM_NODES },
    });
  }
  if (input.mutationsAfterRendered > MAX_MUTATIONS_AFTER_RENDERED) {
    events.push({
      kind: "document-not-quiescent",
      detail: "post-afterRendered mutation limit exceeded",
      measured: {
        mutationRecordsAfterRendered: input.mutationsAfterRendered,
        maxMutationsAfterRendered: MAX_MUTATIONS_AFTER_RENDERED,
      },
    });
  }
  if (input.resourceLimit) {
    events.push({ kind: "limit-exceeded", detail: "network resource byte limit exceeded", measured: input.resourceLimit });
  }
  return events;
}

export function integritySource(expectedSids: readonly string[]): string {
  return integritySourceWithCapability(expectedSids, TEST_PRIMITIVES_CAPABILITY);
}

function integritySourceWithCapability(expectedSids: readonly string[], capability: string): string {
  return `(() => {
    const P = window.__blPrimitives;
    const expected = ${JSON.stringify(expectedSids)};
    let sidMutations = 0, prePaginationScriptMutations = 0, parseDone = false, paginationStarted = false, late = false, mutationRecordsAfterRendered = 0, paginationPreviewCalls = 0;
    let previewFigureTree = null;
    const microtask = queueMicrotask;
    // Parse end is taken from a window capture listener registered before any page script, so a
    // page that stops DOMContentLoaded propagation cannot keep later script mutations uncounted.
    P.on(window, "DOMContentLoaded", () => { microtask(() => { parseDone = true; }); }, true);
    // Nodes the apparatus itself inserts before pagination (the animation-freeze style). Identity,
    // not an attribute, decides: an author node carrying our marker attribute still counts.
    const ownNodes = [];
    const isOwn = (node) => { for (let i = 0; i < ownNodes.length; i += 1) if (ownNodes[i] === node) return true; return false; };
    // A \`loading="lazy"\` image or frame far below the window would wait for scrolling that never comes,
    // and Paged.js, which waits for the images of each page, with it. Chrome's own print loads them too.
    // The change starts the load at once and is taken back in the same step, so no style is drawn with it.
    // A MutationObserver of the document and a customized <img> with observedAttributes do see it: the
    // browser offers no way without the attribute. Images that are there already are left alone.
    const LAZY = 'img[loading="lazy" i],iframe[loading="lazy" i]';
    let lazySeen = false;
    const loadNow = (elements) => {
      const waiting = elements.filter((el) => el.localName !== "img" || !P.imageComplete(el));
      for (const el of waiting) {
        const written = P.attr(el, "loading");
        P.setAttr(el, "loading", "eager");
        P.setAttr(el, "loading", written);
      }
      return waiting.length;
    };
    const process = (records) => {
      for (const record of records) {
        const type = P.mutationType(record);
        // The clones on the pages are lazy again. An image decides in a microtask of its own, queued before
        // this one runs, that it will wait; only after that can it be asked for.
        if (lazySeen && paginationStarted && !late && type === "childList") {
          const added = P.mutationAddedNodes(record);
          for (let i = 0; i < added.length; i += 1) if (P.nodeType(added[i]) === 1) {
            const lazy = P.closest(added[i], LAZY) === added[i] ? [added[i]] : P.all(added[i], LAZY);
            if (lazy.length > 0) microtask(() => loadNow(lazy));
          }
        }
        if (late) mutationRecordsAfterRendered += 1;
        else if (!paginationStarted) {
          // During streamed HTML parsing, Blink emits childList insertions and characterData
          // chunk-appends when a text node straddles a network buffer boundary. Neither removes
          // nodes or mutates attributes; after DOMContentLoaded's microtask any mutation is script
          // activity, and any synchronous parse-time element/figure/reference mutation is caught
          // by exact element-count and figure-tree fingerprint parity before pagination.
          const added = type === "childList" ? P.mutationAddedNodes(record) : [];
          let own = type === "childList" && added.length > 0 && P.mutationRemovedCount(record) === 0;
          for (let i = 0; own && i < added.length; i += 1) own = isOwn(added[i]);
          if (!own && (parseDone || type === "attributes" || P.mutationRemovedCount(record) > 0)) {
            prePaginationScriptMutations += 1;
          }
        }
        if (type === "attributes" && P.startsWith(P.mutationAttributeName(record) || "", "data-bl-")) sidMutations += 1;
      }
    };
    const Observer = MutationObserver;
    const observer = new Observer(process);
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    // Called synchronously inside the guarded preview(): records still queued for the observer are
    // taken and judged as pre-pagination activity before the phase changes.
    const markPaginationStart = () => {
      if (paginationStarted) return false;
      process(P.mutationTakeRecords(observer));
      paginationStarted = true;
      for (const el of P.all(document, "body > *")) sourceObserver.observe(el, { subtree: true, childList: true });
      return true;
    };
    // Paged.js parses the body anew from its HTML. The elements that a script got hold of before drop out
    // of the document, and what it puts into them from then on is on no page.
    const lateElements = new Set(), movedElements = new Set();
    const judgeSource = (records) => {
      for (const record of records) {
        for (const node of P.mutationRemovedNodes(record)) if (!lateElements.delete(node)) movedElements.add(node);
        for (const node of P.mutationAddedNodes(record)) {
          if (movedElements.delete(node) || P.nodeType(node) !== 1) continue;
          if (!/^(?:script|style|link|meta|template|noscript)$/u.test(node.localName)) lateElements.add(node);
        }
      }
    };
    const sourceObserver = new Observer(judgeSource);
    /**
     * What the document shows, in the form that Paged.js and the animation freeze leave alone. The text of
     * a <noscript> would become elements, and a style in it would act. An animation that holds its last
     * state (\`forwards\`) would lose it: a text that faded in would be gone.
     */
    const settleSource = () => {
      if (paginationStarted) return;
      process(P.mutationTakeRecords(observer));
      for (const el of P.all(document, "body noscript")) P.setText(el, "");
      P.holdAnimationEnds();
      process(P.mutationTakeRecords(observer).filter((record) => P.mutationType(record) === "attributes"
        ? P.mutationAttributeName(record) !== "style" : P.mutationAddedNodes(record).length > 0));
    };
    // The print runs in one go, and a script can change the pages when it begins and restore them when it
    // ends. Listeners run in the order they were added: this one for the end before all of the document's,
    // the one for the beginning, added just before the print, after them.
    let print = null;
    const look = () => {
      const parts = window.__blFreezeParts(), paint = [];
      for (const el of P.all(document, ".pagedjs_page, .pagedjs_page *")) {
        const s = P.style(el, null);
        paint.push([el.localName, s.display, s.visibility, s.opacity, s.color, s.backgroundColor, s.backgroundImage, s.filter, s.clipPath, s.maskImage].join(" "));
      }
      parts.paint = paint.join(";");
      return parts;
    };
    // At the end the boxes stand where the print had them; what they show is the same.
    const shown = (parts) => ({ pageCount: parts.pageCount, paint: parts.paint, canvas: parts.canvas.replace(/-?[\\d.]+(?:,-?[\\d.]+){3}/gu, "") });
    const differing = (a, b) => Object.keys(a).filter((name) => a[name] !== b[name]);
    P.on(window, "afterprint", () => { if (print !== null) print.ended = differing(shown(print.before), shown(look())); }, true);
    const watchPrint = () => {
      const own = print = { before: look(), began: null, ended: null };
      P.on(window, "beforeprint", () => { own.began = differing(own.before, look()); }, { once: true });
    };
    const printChanges = () => {
      const { began, ended } = print;
      print = null;
      return began === null || ended === null ? null : [...new Set([...began, ...ended])];
    };
    const loadLazy = () => {
      process(P.mutationTakeRecords(observer));
      const lazy = P.all(document, LAZY);
      lazySeen = lazy.length > 0;
      const asked = loadNow(lazy);
      const records = P.mutationTakeRecords(observer);
      // Exactly the two changes of each element are the apparatus's own.
      if (records.length !== 2 * asked) process(records);
    };
    const markOwn = (node) => { ownNodes[ownNodes.length] = node; return true; };
    const armLate = () => { if (late) return false; late = true; return true; };
    // Where each source id sits: outside any page (the source before pagination) or in a page's
    // content is the FLOW, whose order must be the source order; margin boxes hold running-element
    // clones; the footnote area holds what Paged.js marked as a note; the rest of a page box holds
    // position: fixed clones, recorded with their page and whether they precede its area (Paged.js
    // inserts them at the head of the page box). Anything else on a page is DISPLACED. Classified by
    // inclusion first, so author markup carrying a margin-box class inside the page content is
    // still flow. One query in document order, over the ids and the page areas, tells which ids
    // come before their page's area.
    const status = () => {
      judgeSource(P.mutationTakeRecords(sourceObserver));
      const sids = [], footnoteSids = [], pageBoxSids = [], displacedSids = [], marginSids = [];
      const pages = P.all(document, ".pagedjs_page"), areaSeen = [];
      const pageIndexOf = (page) => { for (let i = 0; i < pages.length; i += 1) if (pages[i] === page) return i; return -1; };
      const nodes = P.all(document, "[data-bl-sid], " + ${JSON.stringify(PAGE_AREA_SELECTOR)});
      for (let index = 0; index < nodes.length; index += 1) {
        const el = nodes[index], page = P.closest(el, ".pagedjs_page");
        if (!P.hasAttr(el, "data-bl-sid")) { if (page !== null) areaSeen[pageIndexOf(page)] = true; continue; }
        const sid = P.attr(el, "data-bl-sid") || "";
        const inArea = P.closest(el, ${JSON.stringify(PAGE_AREA_SELECTOR)}) !== null;
        if (page === null || P.closest(el, ${JSON.stringify(PAGE_CONTENT_SELECTOR)}) !== null) sids[sids.length] = sid;
        else if (!inArea && P.closest(el, ".pagedjs_margin") !== null) marginSids[marginSids.length] = sid;
        else if (inArea && P.closest(el, ${JSON.stringify(FOOTNOTE_NOTE_SELECTOR)}) !== null) footnoteSids[footnoteSids.length] = sid;
        else if (!inArea) {
          const pageIndex = pageIndexOf(page);
          pageBoxSids[pageBoxSids.length] = { sid, page: pageIndex + 1, beforeArea: areaSeen[pageIndex] !== true };
        } else displacedSids[displacedSids.length] = sid;
      }
      return { sidMutations, prePaginationScriptMutations, mutationRecordsAfterRendered, paginationPreviewCalls, sids, pageCount: pages.length,
        footnoteSids, pageBoxSids, displacedSids, marginSids, expected, lateElements: lateElements.size };
    };
    const recordPaginationPreview = (tree) => {
      paginationPreviewCalls += 1;
      if (paginationPreviewCalls === 1) previewFigureTree = tree === undefined ? null : tree;
      return paginationPreviewCalls;
    };
    P.installIntegrity(${JSON.stringify(capability)}, { markPaginationStart, armLate, recordPreview: recordPaginationPreview, markOwn, loadLazy, settleSource, watchPrint, printChanges,
      previewFigureTree: () => previewFigureTree, status });
  })()`;
}

function prePaginationFigureProbeSource(capability: string): string {
  return `(${figureProbeFunctionSource(capability)})()`;
}

/**
 * The figure/ID/anchor/reference probe as a function expression. It runs once from Node after the
 * document loaded and once synchronously inside the guarded preview() call (the last tree sample
 * before Paged.js starts); the two results must match.
 */
function figureProbeFunctionSource(capability: string): string {
  return `() => {
  const P = window.__blPrimitives;
  const prePaginationScriptMutations = P.integrityStatus(${JSON.stringify(capability)}).prePaginationScriptMutations;
  const ids = Object.create(null);
  const namedAnchors = Object.create(null);
  const figures = [];
  const candidatesByFigure = new Map();
  const seenCaption = new Set();
  const bodiesBeforeCaption = new Map();
  const bodiesAfterCaption = new Map();
  const refGroups = new Map();
  const walk = (node, blockSid, figure, inCaption, insideSvg) => {
    if (!node || P.nodeType(node) !== 1) {
      for (const child of P.children(node)) walk(child, blockSid, figure, inCaption, insideSvg);
      return;
    }
    const tag = String(node.tagName || "").toLowerCase();
    const sid = P.attr(node, "data-bl-sid") || blockSid;
    const idAttr = P.attr(node, "id");
    if (idAttr) ids[idAttr] = (ids[idAttr] || 0) + 1;
    const nameAttr = P.attr(node, "name");
    if (tag === "a" && nameAttr) namedAnchors[nameAttr] = (namedAnchors[nameAttr] || 0) + 1;
    let current = figure;
    let caption = inCaption;
    if (tag === "figure") {
      current = { sid: P.attr(node, "data-bl-sid") || "", captionSids: [], body: null, captionPosition: null };
      figures.push(current);
      caption = false;
    }
    if (tag === "figcaption") {
      caption = true;
      if (current) {
        const capSid = P.attr(node, "data-bl-sid");
        if (capSid) current.captionSids.push(capSid);
        seenCaption.add(current);
      }
    }
    if (current && !caption && !insideSvg && (tag === "img" || tag === "svg" || tag === "table")) {
      const candidate = {
        tag,
        authorId: idAttr || null,
        value: tag === "svg" ? P.outerHtml(node) : (P.attr(node, "src") || ""),
        tableSid: tag === "table" ? (P.attr(node, "data-bl-sid") || "") : "",
      };
      let list = candidatesByFigure.get(current);
      if (!list) { list = []; candidatesByFigure.set(current, list); }
      list.push(candidate);
      if (seenCaption.has(current)) bodiesAfterCaption.set(current, (bodiesAfterCaption.get(current) || 0) + 1);
      else bodiesBeforeCaption.set(current, (bodiesBeforeCaption.get(current) || 0) + 1);
    }
    const hrefAttr = P.attr(node, "href");
    if (tag === "a" && hrefAttr && P.startsWith(hrefAttr, "#") &&
        /\\b(?:figure|fig\\.?|abbildung|abb\\.?|table|tbl\\.?|tabelle|tab\\.?)\\s+\\d/iu.test(P.text(node) || "")) {
      if (sid) {
        let targetId = null;
        try { targetId = decodeURIComponent(hrefAttr.slice(1)) || null; } catch (_) {}
        let group = refGroups.get(sid);
        if (!group) { group = { sid, references: [] }; refGroups.set(sid, group); }
        group.references.push({ href: hrefAttr, targetId });
      }
    }
    for (const child of P.children(node)) walk(child, sid, current, caption, insideSvg || tag === "svg");
  };
  walk(document.documentElement, null, null, false, false);
  for (const figure of figures) {
    const candidates = candidatesByFigure.get(figure) || [];
    if (candidates.length === 1) figure.body = candidates[0];
    else if (candidates.length >= 2) { figure.body = null; figure.bodyCandidates = candidates; }
    else figure.body = null;
    if (seenCaption.has(figure)) {
      const before = bodiesBeforeCaption.get(figure) || 0;
      const after = bodiesAfterCaption.get(figure) || 0;
      figure.captionPosition = before === 0 ? "before" : after === 0 ? "after" : null;
    }
  }
  const allElements = P.all(document, "*");
  let elementCount = 0;
  for (let i = 0; i < allElements.length; i += 1) {
    if (P.attr(allElements[i], "data-breaklint-intervention") !== "animations-disabled") elementCount += 1;
  }
  return { ids, namedAnchors, figures, referenceBlocks: [...refGroups.values()], prePaginationScriptMutations, elementCount };
}`;
}

function mapRuntimeFigureBody(body: RawRuntimeFigureBody) {
  return body.tag === "table"
    ? { tag: "table" as const, identity: `table:${body.tableSid}`, tableSid: body.tableSid }
    : { tag: body.tag, identity: figureBodyIdentity(body.tag, body.authorId, body.value) };
}

export function runtimeFigureTreeMatches(
  staticIndex: NonNullable<DocumentInput["snapshot"]>["figureIndex"],
  raw: RawRuntimeFigureTree | null,
  expectedElementCount?: number,
): boolean {
  if (!staticIndex || !raw) return false;
  if (expectedElementCount !== undefined && raw.elementCount !== expectedElementCount) {
    return false;
  }
  const runtimeIndex = {
    ids: raw.ids,
    namedAnchors: raw.namedAnchors,
    figures: raw.figures.map(figure => ({
      sid: figure.sid,
      captionSids: figure.captionSids,
      captionPosition: figure.captionPosition,
      body: figure.body === null ? null : mapRuntimeFigureBody(figure.body),
      ...(figure.bodyCandidates && figure.bodyCandidates.length >= 2
        ? { bodyCandidates: figure.bodyCandidates.map(mapRuntimeFigureBody) }
        : {}),
      bodyFragments: [],
    })),
    referenceBlocks: raw.referenceBlocks,
  };
  return figureIndexTreeFingerprint(staticIndex) === figureIndexTreeFingerprint(runtimeIndex);
}

export function explicitlyReferencedLocalRoutes(html: string, documentRoute: string, assets: ReadonlyMap<string, CapturedAsset>): Set<string> {
  const routes = new Set<string>(assets.keys());
  const document = parse(html);
  const start = baseRouteOf(document, documentRoute);
  if (start !== null) for (const ref of htmlResourceReferences(html, document)) {
    const route = virtualHttpRoute(start, ref.raw);
    if (route) routes.add(route);
  }
  return routes;
}

interface BoxEntry { tag: string; x: number; y: number; width: number; height: number }

function parseBoxEntry(entry: string): BoxEntry | null {
  const colon = entry.indexOf(":");
  if (colon <= 0) return null;
  const nums = entry.slice(colon + 1).split(",").map(Number);
  if (nums.length !== 4 || nums.some(n => !Number.isFinite(n))) return null;
  return { tag: entry.slice(0, colon), x: nums[0]!, y: nums[1]!, width: nums[2]!, height: nums[3]! };
}

const OOF_ROUNDING_ALLOWANCE_PX = 2.5;
/** Sum of the print rounding of the page heights before `pageIndex` (A4: 0.48 px per page). */
function printRoundingSum(pageHeights: readonly number[], pageIndex: number): number {
  let sum = 0;
  for (let k = 0; k < pageIndex && k < pageHeights.length; k += 1) sum += Math.abs(Math.round(pageHeights[k]!) - pageHeights[k]!);
  return sum;
}

/** One page as the freeze sample counts it: how many entries of each kind, and where its content begins. */
export interface PageOrigin { boxes: number; svgGeometry?: number; replaced?: number; canvas?: number; x: number; y: number; height: number }

const PAGE_ORIGINS_SOURCE = `(() => {
  const P = window.__blPrimitives;
  return P.all(document, ".pagedjs_page").map((page) => {
    let boxes = 0;
    for (const el of P.all(page, "*")) if (P.style(el, null).display !== "none") boxes += 1;
    const content = P.rect(P.all(page, ".pagedjs_page_content")[0] || page);
    return { boxes, svgGeometry: P.all(page, "svg *").length, replaced: P.all(page, "img,video,object,iframe").length, canvas: P.all(page, "canvas").length,
      x: content.x, y: content.y, height: P.rect(page).height };
  });
})()`;

/**
 * Has the browser lay the whole document out again. An adopted style sheet leaves no trace in the
 * DOM, so the mutation counters stay as they are.
 */
const LAYOUT_AGAIN_SOURCE = `(() => {
  const P = window.__blPrimitives;
  const hidden = new CSSStyleSheet();
  hidden.replaceSync(":root { display: none !important }");
  const authored = [...document.adoptedStyleSheets];
  document.adoptedStyleSheets = [...authored, hidden];
  P.rect(document.documentElement);
  document.adoptedStyleSheets = authored;
  P.rect(document.documentElement);
})()`;

/** The sample holds hundredths: a box at another place can round to the next one, and no further. */
const SAMPLE_STEP_PX = 0.011;

/** What a box that lost its page's offset takes along: its descendants, SVG shapes and images. */
const POSITION_COMPONENTS: ReadonlySet<string> = new Set(["boxes", "svgGeometry", "replaced", "canvas"]);

/**
 * Right after `page.pdf()`, Chrome can report `position: absolute` elements and all they hold without
 * the offset of their page: the coordinates are stale, the PDF and the styles are not.
 *
 * Per page the distance its boxes moved, or null for a page where none did. Null as a whole unless
 * every box that differs kept its size and moved by exactly the offset of its page's content. All
 * boxes of a page moved by the same distance, and a page without an offset has nothing a box could
 * lose. It says how the boxes moved, not why; the caller asks the browser for a new layout as well.
 */
export function movedByPageOffset(beforeBoxes: string, afterBoxes: string, pages: readonly PageOrigin[]): ({ x: number; y: number } | null)[] | null {
  const before = beforeBoxes === "" ? [] : beforeBoxes.split(";");
  const after = afterBoxes === "" ? [] : afterBoxes.split(";");
  if (before.length !== after.length || before.length !== pages.reduce((sum, page) => sum + page.boxes, 0)) return null;
  const heights = pages.map((page) => page.height);
  let index = 0;
  const shifts: ({ x: number; y: number } | null)[] = [];
  for (const [pageIndex, page] of pages.entries()) {
    const allowance = printRoundingSum(heights, pageIndex) + OOF_ROUNDING_ALLOWANCE_PX;
    let shift: { x: number; y: number } | null = null;
    for (const end = index + page.boxes; index < end; index += 1) {
      if (before[index] === after[index]) continue;
      if (Math.hypot(page.x, page.y) <= allowance) return null;
      const was = parseBoxEntry(before[index]!);
      const is = parseBoxEntry(after[index]!);
      if (!was || !is || was.tag !== is.tag) return null;
      if (Math.abs(was.width - is.width) > SAMPLE_STEP_PX || Math.abs(was.height - is.height) > SAMPLE_STEP_PX) return null;
      const x = was.x - is.x;
      const y = was.y - is.y;
      if (Math.abs(x - page.x) > 1.5 || Math.abs(y - page.y) > allowance) return null;
      shift ??= { x, y };
      if (Math.abs(x - shift.x) > 0.5 || Math.abs(y - shift.y) > 0.5) return null;
    }
    shifts.push(shift);
  }
  return shifts.some((shift) => shift !== null) ? shifts : null;
}

/** Whether the SVG shapes, images or canvases that differ did so by the distance of the boxes of their page. */
function movedAlong(before: string, after: string, counts: readonly number[], shifts: readonly ({ x: number; y: number } | null)[]): boolean {
  if (before === after) return true;
  const was = before.split(";");
  const is = after.split(";");
  if (was.length !== is.length || was.length !== counts.reduce((sum, count) => sum + count, 0)) return false;
  const pageOf = counts.flatMap((count, page) => Array.from({ length: count }, () => page));
  // `x,y` of a shape's two corners, or `x,y,width,height` of an image.
  const points = (entry: string): number[][] => [...entry.matchAll(/(?<=:)-?[\d.]+(?:,-?[\d.]+)+/gu)].map(([list]) => list.split(",").map(Number));
  return was.every((entry, index) => {
    const shift = shifts[pageOf[index]!];
    if (entry === is[index]) return true;
    const from = points(entry);
    const to = points(is[index]!);
    return shift != null && from.length === to.length && from.every((point, at) => point.every((value, axis) =>
      Math.abs(value - (to[at]![axis] ?? Number.NaN) - (axis === 0 ? shift.x : axis === 1 ? shift.y : 0)) <= (axis < 2 ? 0.5 : SAMPLE_STEP_PX)));
  });
}

/**
 * Whether nothing but stale coordinates tells the state after `page.pdf()` from the one before. Two
 * proofs, each on its own evidence: the boxes moved by nothing but the offset of their page; and laid
 * out again, from the same DOM and the same styles, everything stands where it was measured. A style,
 * a script or a print layout that changed the document would still show. Content in an overflow column
 * is laid out elsewhere in print, so that is never excused, nor is text or an image that changed.
 */
export async function onlyStaleCoordinates(page: PageLike, before: FreezeParts, after: FreezeParts, residue: FragmentainerReport): Promise<boolean> {
  if (residue.count > 0 || !driftedComponents(before, after).every((component) => POSITION_COMPONENTS.has(component))) return false;
  const unplaced = (part: string): string => part.replace(/-?[\d.]+(?:,-?[\d.]+){3}/gu, "");
  if (unplaced(before.replaced) !== unplaced(after.replaced) || unplaced(before.canvas) !== unplaced(after.canvas)) return false;
  const pages = await page.evaluate<PageOrigin[]>(PAGE_ORIGINS_SOURCE);
  const shifts = movedByPageOffset(before.boxes, after.boxes, pages);
  if (shifts === null) return false;
  for (const component of ["svgGeometry", "replaced", "canvas"] as const) {
    if (!movedAlong(before[component], after[component], pages.map((origin) => origin[component] ?? 0), shifts)) return false;
  }
  await page.evaluate<void>(LAYOUT_AGAIN_SOURCE);
  return driftedComponents(before, await sampleParts(page)).length === 0;
}

export function integrityStatusSource(capability: string): string {
  return `window.__blPrimitives.integrityStatus(${JSON.stringify(capability)})`;
}

export function integrityPreviewFigureTreeSource(capability: string): string {
  return `window.__blPrimitives.integrityPreviewFigureTree(${JSON.stringify(capability)})`;
}

export function paginationApparatusSource(capability: string, options: { figureTree?: boolean } = {}): string {
  return `(() => {
    const P = window.__blPrimitives;
    if (P.all(document, ".pagedjs_page").length > 0) {
      throw new Error("pagination began before the Node-controlled apparatus was installed");
    }
    const probeFigureTree = ${options.figureTree ? figureProbeFunctionSource(capability) : "null"};
    const apparatus = P.pagedApparatus(${JSON.stringify(capability)});
    const Paged = apparatus.value;
    const Previewer = apparatus.Previewer;
    const originalPreview = Previewer.prototype.preview;
    let previewCalls = 0;
    class BreaklintReady extends apparatus.Handler {
      ${footnoteRecorderSource(capability)}
      afterRendered() { P.integrityArmLate(${JSON.stringify(capability)}); }
    }
    P.registerPagedHandler(${JSON.stringify(capability)}, BreaklintReady);
    const guardedPreview = function() {
      previewCalls += 1;
      let tree = null;
      if (previewCalls === 1) {
        // Synchronously before the original call: judge pending observer records, change phase,
        // then take the last figure-tree sample. No page task can run in between.
        P.integrityMarkPaginationStart(${JSON.stringify(capability)});
        if (probeFigureTree) { try { tree = probeFigureTree(); } catch (_) { tree = null; } }
      }
      P.integrityRecordPreview(${JSON.stringify(capability)}, tree);
      if (previewCalls !== 1) throw new Error("pagination preview was invoked more than once");
      return P.invoke0(originalPreview, this);
    };
    P.lockPagination(${JSON.stringify(capability)}, Previewer.prototype, "preview", guardedPreview);
    P.lockPreviewer(${JSON.stringify(capability)}, Paged, "Previewer", Previewer);
  })()`;
}

function animationFreezeSource(capability: string): string {
  return `(() => {
  const P = window.__blPrimitives;
  if (P.all(document, 'style[data-breaklint-intervention="animations-disabled"]').length > 0) return;
  P.integritySettleSource(${JSON.stringify(capability)});
  const style = P.create("style");
  P.setAttr(style, "data-breaklint-intervention", "animations-disabled");
  P.setText(style, "*,*::before,*::after{animation:none!important;transition:none!important}");
  P.integrityMarkOwn(${JSON.stringify(capability)}, style);
  P.append(document.head || document.documentElement, style);
})()`;
}

const ANIMATION_STATUS_SOURCE = `(() => {
  const P = window.__blPrimitives;
  const styles = P.all(document, 'style[data-breaklint-intervention="animations-disabled"]');
  const expected = "*,*::before,*::after{animation:none!important;transition:none!important}";
  let effectViolations = 0;
  for (const el of P.all(document, "*")) {
    for (const pseudo of [null, "::before", "::after"]) {
      const style = P.style(el, pseudo);
      const durations = String(style.transitionDuration || "0s").split(",");
      if (style.animationName !== "none" || durations.some((value) => parseFloat(value) !== 0)) effectViolations += 1;
    }
  }
  return {
    count: styles.length,
    connected: styles.length === 1 && P.parent(styles[0]) !== null,
    ruleIntact: styles.length === 1 && P.text(styles[0]) === expected,
    effectViolations,
  };
})()`;

interface AnimationStatus {
  count: number;
  connected: boolean;
  ruleIntact: boolean;
  effectViolations: number;
}

/**
 * The `render-unstable` sentence for a PDF that did not reproduce the state it was bound to.
 *
 * Exported and built here for the reason `divergenceDetail` gives: the test that pins the wording
 * has to read the producer. The order of the clauses is the order a reader needs them in — WHAT
 * moved, then WHY it moved, then what that costs. `report/infra.ts` truncates `detail` at 220
 * characters for five of the six formats, so the cause must not be last.
 *
 * When there is no residue the sentence stops after the components. A drift with no residue is a
 * case this build has not measured, and inventing an explanation for it would be worse than
 * naming the components and saying nothing else.
 */
export function pdfReconciliationDetail(
  stage: string,
  drifted: readonly string[],
  residue: FragmentainerReport,
  /** `script`: what a script changed when the print began, null when nobody could look; `images`: what only the print asked for. */
  print: { script: readonly string[] | null; images: readonly string[] } = { script: [], images: [] },
): string {
  if (print.script === null) return `the pages could not be compared when the ${stage} print began: a script stopped the beforeprint or afterprint event`;
  if (print.script.length > 0) return `a script changed the pages for the print (${print.script.join(", ")}), so the PDF does not show what the rules measured`;
  if (print.images.length > 0) {
    return `the print asked for another image: ${print.images.slice(0, 3).join(", ")}; a <picture> or srcset chooses it for the paper. Give the printed version one fixed src`;
  }
  const what = drifted.length > 0
    ? `freeze component(s) ${drifted.join(", ")} changed across ${stage} PDF production`
    : `the runtime integrity counters changed across ${stage} PDF production`;
  const why = residue.count > 0
    ? ` ${residueDetail(residue)} The PDF is rendered in print media, where Paged.js re-sizes the ` +
      "fragmentainer, so that content is laid out somewhere else than where it was measured."
    : "";
  return `the PDF does not reproduce the state the rules measured: ${what}.${why}`;
}

async function verifyAnimationIntervention(page: PageLike, stage: string): Promise<void> {
  const status = await page.evaluate<AnimationStatus>(ANIMATION_STATUS_SOURCE);
  if (status.count !== 1 || !status.connected || !status.ruleIntact || status.effectViolations > 0) {
    throw new Error(`animation intervention failed at ${stage}: ${JSON.stringify(status)}`);
  }
}

const LIMIT_STATUS_SOURCE = `(() => ({
  pages: window.__blPrimitives.all(document, ".pagedjs_page").length,
  domNodes: window.__blPrimitives.all(document, "*").length,
}))()`;

async function enforceOperationalLimits(
  page: PageLike,
  network: NetworkTracker,
  mutationsAfterRendered: number,
  stage: string,
): Promise<void> {
  const status = await page.evaluate<{ pages: number; domNodes: number }>(LIMIT_STATUS_SOURCE);
  const events = operationalLimitEvents({
    pages: status.pages,
    domNodes: status.domNodes,
    mutationsAfterRendered,
    resourceLimit: network.limitExceeded,
  });
  if (events.length > 0) {
    for (const event of events) event.measured = { ...(event.measured ?? {}), stage };
    throw new OperationalBoundaryFailure(events);
  }
}

export const PAGINATION_PREVIEW_SOURCE = `(async () => {
  try {
    await new Paged.Previewer().preview();
    return { paginationError: null };
  } catch (error) {
    return { paginationError: String(error) };
  }
})()`;

export async function awaitNetworkQuiet(
  tracker: NetworkTracker,
  timeoutMs = PAGINATION_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let lastActivity = tracker.activityAfterRendered;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new AcquisitionAborted("acquisition aborted during network quiet");
    if (tracker.errors.length > 0) return false;
    if (tracker.inFlight.size === 0 && tracker.pendingBodies.size === 0) {
      const pause = new Promise<void>((resolveWait) => setTimeout(resolveWait, 250));
      await (signal ? abortable(pause, signal, "network quiet stable window") : pause);
      if (tracker.inFlight.size === 0 && tracker.pendingBodies.size === 0 && tracker.errors.length === 0 && tracker.activityAfterRendered === lastActivity) {
        return tracker.cancelledInFrame.size === 0;
      }
      lastActivity = tracker.activityAfterRendered;
    } else {
      const pause = new Promise<void>((resolveWait) => setTimeout(resolveWait, 25));
      await (signal ? abortable(pause, signal, "network quiet poll") : pause);
      lastActivity = tracker.activityAfterRendered;
    }
  }
  return false;
}

/** What kept the network from getting quiet, by name; the message would otherwise only say that it did not. */
function unsettledDetail(tracker: NetworkTracker, localOrigin: string): string {
  const named = (url: string, note: string): string => `${namedAddress(url, localOrigin)} (${note})`;
  const causes = [...new Set([
    ...tracker.failedTransports.map(({ url, status }) => named(url, String(status ?? "failed"))),
    ...[...tracker.inFlight.values()].map(({ url, worker }) => named(url, worker ? "a worker, whose requests breaklint cannot follow" : "no answer")),
    ...[...tracker.cancelledInFrame.values()].flat().map((url) => named(url, "cancelled")),
  ])];
  return `network activity did not settle after afterRendered${causes.length === 0 ? "" : `: ${causes.slice(0, 4).join(", ")}${causes.length > 4 ? ` and ${causes.length - 4} more` : ""}`}`;
}

/** Waits for fonts and images, also for lazy ones, which are asked for now. */
const resourceBarrierSource = (capability: string): string => `(async () => {
  const P = window.__blPrimitives;
  P.integrityLoadLazy(${JSON.stringify(capability)});
  const fonts = P.fonts();
  await P.fontsReady(fonts);
  const failedFonts = P.fontFaces(fonts).filter((face) => P.fontStatus(face) === "error")
    .map((face) => P.fontFamily(face) + ":" + P.fontStatus(face));
  const images = P.all(document, "img").filter((image) => P.imageUri(image));
  const settled = await Promise.allSettled(images.map((image) => P.decodeImage(image)));
  const failedImages = settled.flatMap((result, index) => {
    if (result.status !== "rejected") return [];
    const image = images[index];
    const box = P.rect(image);
    return [{
      uri: P.imageUri(image),
      resourceIndex: index + 1,
      width: box.width,
      height: box.height,
      widthAttribute: P.attr(image, "width"),
      heightAttribute: P.attr(image, "height"),
    }];
  });
  return { failedFonts, failedImages };
})()`;

const CASCADE_HINT_SOURCE = `(() => {
  const P = window.__blPrimitives;
  const out = {};
  for (const el of P.all(document, "[data-bl-sid]")) {
    const sid = P.attr(el, "data-bl-sid");
    if (!sid) continue;
    const s = P.style(el, null);
    const values = [s.breakBefore, s.breakAfter, s.page].filter((v) => v && v !== "auto" && v !== "none");
    if (values.length === 0) { out[sid] = "none"; continue; }
    const inline = /(?:break-(?:before|after)|page)\\s*:/iu.test(P.attr(el, "style") || "");
    out[sid] = inline ? "inline" : "stylesheet";
  }
  return out;
})()`;

interface CanvasState extends CanvasReading {
  /** Place among the canvases of the document, from 1. */
  position: number;
  /** Place among the canvases of the same owner, from 0: with `sid` it names the clone on the page. */
  nth: number;
  /** What the original showed when it was last read. */
  latest?: string | null;
  /** The nearest element with a source id, because a canvas has none. */
  sid: string | null;
  tag: string | null;
}

interface CanvasReading {
  /** `unreadable`: WebGL, a foreign image, a lost context, or too large. `blank`: nothing to see so far. */
  state: "ink" | "unreadable" | "blank";
  /** Size and digest of a drawing, to tell it from another one. */
  pixels?: string | null;
}

const CANVAS_STATE_SOURCE = `(bitmap) => {
    if (bitmap.width === 0 || bitmap.height === 0) return { state: "blank", pixels: null };
    if (bitmap.data === null) return { state: "unreadable", pixels: null };
    let hash = 0x811c9dc5, ink = false;
    for (let i = 0; i < bitmap.data.length; i += 1) { if (bitmap.data[i] !== 0) ink = true; hash = Math.imul(hash ^ bitmap.data[i], 0x01000193); }
    return ink ? { state: "ink", pixels: bitmap.width + "x" + bitmap.height + ":" + (hash >>> 0) } : { state: "blank", pixels: null };
  }`;

/**
 * The canvases under `selector` where a drawing could be seen, in print media: not one without a box,
 * nor a helper beside the page or at opacity 0. With a capability, before the pagination, they are
 * copied to be read, because asking a canvas without a context for one decides which it can ever
 * have; and they are kept for `canvasAgainSource()`, because Paged.js takes them out of the document.
 */
export function canvasStateSource(selector: string, capability: string | null = null): string {
  return `(() => {
  const P = window.__blPrimitives;
  const state = ${CANVAS_STATE_SOURCE};
  const root = P.rect(document.documentElement);
  const out = [], kept = [], counts = new Map();
  P.all(document, ${JSON.stringify(selector)}).forEach((el, index) => {
    const owner = P.closest(el, "[data-bl-sid]"), sid = owner ? P.attr(owner, "data-bl-sid") : null;
    const nth = counts.get(sid) || 0;
    counts.set(sid, nth + 1);
    const box = P.rect(el);
    if (!(box.width > 0 && box.height > 0 && box.right > root.left && box.bottom > root.top) || P.painted(el) === false) return;
    kept.push(el);
    out.push({ position: index + 1, nth, ...state(P.canvas(el, ${MAX_CANVAS_PIXELS}, ${capability !== null})), sid, tag: owner ? owner.localName : null });
  });
  ${capability === null ? "" : `P.stashCanvases(${JSON.stringify(capability)}, kept);`}
  return out;
})()`;
}

/**
 * What the kept canvases show now, in the same order. A chart that draws late draws on them, not on
 * the clones that Paged.js put on the pages. `last`: nothing is measured or printed after this, so a
 * blank one is asked for its context, which tells WebGL from a canvas nobody drew on.
 */
export function canvasAgainSource(capability: string, last: boolean): string {
  return `(() => {
  const P = window.__blPrimitives;
  const state = ${CANVAS_STATE_SOURCE};
  return P.stashedCanvases(${JSON.stringify(capability)}).map((el) => {
    const copied = state(P.canvas(el, ${MAX_CANVAS_PIXELS}, true));
    return copied.state === "blank" && ${last} ? state(P.canvas(el, ${MAX_CANVAS_PIXELS}, false)) : copied;
  });
})()`;
}

/**
 * Paged.js puts a clone of each canvas on the page, and a clone is empty. The canvases of the page
 * tree are read as well, each held against its own original, so that a drawing that does arrive
 * there is no loss, and none hides the loss of another: it has to be the same drawing, because a
 * script can take a clone away, or draw something else on it.
 */
export function canvasDeclines(
  before: readonly CanvasState[],
  after: readonly CanvasState[],
  sourceMap: Readonly<Record<string, SourceRef>>,
): NotMeasured[] {
  const key = ({ sid, nth }: CanvasState): string => `${sid ?? ""}#${nth}`;
  const printed = new Map(after.filter(({ state }) => state === "ink").map((canvas) => [key(canvas), canvas.pixels]));
  const lost = before.filter((canvas) => canvas.state !== "blank" &&
    !(printed.has(key(canvas)) && [canvas.pixels, canvas.latest].includes(printed.get(key(canvas)))));
  if (lost.length === 0) return [];
  const named = lost.slice(0, 4).map(({ position, state, sid, tag }) => {
    const line = sid === null ? undefined : sourceMap[sid]?.line;
    const notes = [...(line === undefined ? [] : [`in the <${tag}> of line ${line}`]), ...(state === "ink" ? [] : ["cannot be read"])];
    return `canvas ${position}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
  });
  return [{ scope: "document", ruleId: null, reason: "env/canvas-content-lost", target: null, count: lost.length,
    detail: `${lost.length} canvas drawing${lost.length === 1 ? " is" : "s are"} not in the PDF: ${named.join(", ")}${lost.length > 4 ? ` and ${lost.length - 4} more` : ""}` }];
}

/** How the finished pages use the addresses that failed; asked for only when a local file did not load. */
interface ResourceUse {
  /** CSS values that hold a `url()`, and the addresses of images that no `<img>` draws. */
  css: string[];
  drawn: string[];
  icons: string[];
}

const RESOURCE_USE_SOURCE = `(() => {
  const P = window.__blPrimitives;
  const css = new Set(), drawn = new Set(), icons = new Set();
  const add = (set, value) => { if (value) try { set.add(new URL(value, document.baseURI).href); } catch (_) { /* no address */ } };
  for (const el of P.all(document, "*")) {
    const tag = el.localName;
    if (tag === "link") { if (/(?:^|\\s)icon(?:\\s|$)/iu.test(P.attr(el, "rel") || "")) add(icons, P.attr(el, "href")); continue; }
    if (["image", "feImage", "use", "video", "input"].includes(tag)) for (const name of ["href", "xlink:href", "src", "poster"]) add(drawn, P.attr(el, name));
    for (const pseudo of [null, "::before", "::after", "::marker", "::first-letter", "::first-line"]) {
      const style = P.style(el, pseudo);
      for (const name of ["backgroundImage", "maskImage", "webkitMaskBoxImageSource", "content", "listStyleImage", "borderImageSource", "shapeOutside"]) {
        if (typeof style[name] === "string" && style[name].includes("url(")) css.add(style[name]);
      }
    }
  }
  return { css: [...css], drawn: [...drawn], icons: [...icons] };
})()`;

async function openContentPage(
  context: AcquireContext,
  origin: string,
  documentRoute: string,
  expectedSids: readonly string[],
  installCollector: boolean,
  signal: AbortSignal,
  observeNetwork?: (network: NetworkTracker) => void,
  absentRoutes: ReadonlySet<string> = new Set(),
  explicitlyReferencedRoutes: ReadonlySet<string> = new Set(),
  capturePrePaginationFigureTree = false,
  sourceMap: Readonly<Record<string, SourceRef>> = {},
): Promise<OpenedContentPage> {
  if (!context.browser.createBrowserContext) {
    throw new Error("the browser driver exposes no isolated browser-context boundary");
  }
  let browserContext: BrowserContextLike | null = null;
  let page: PageLike | null = null;
  let ownedPage: PageLike | null = null;
  let closed = false;
  let network: NetworkTracker | null = null;
  const pendingOwnership: Promise<void>[] = [];
  const closeLatePage = async (latePage: PageLike): Promise<void> => {
    try { await withTimeout(latePage.close(), BROWSER_CLOSE_TIMEOUT_MS, "late content page.close"); }
    catch (error) {
      context.ownershipFailed = true;
      context.lateOwnershipCleanupFailed = true;
      context.lateOwnershipCleanupDetail = error instanceof Error ? error.message : String(error);
      throw new Error(`late owned content page cleanup failed: ${context.lateOwnershipCleanupDetail}`);
    }
  };
  const closeLateContext = async (lateContext: BrowserContextLike): Promise<void> => {
    try { await withTimeout(lateContext.close(), BROWSER_CLOSE_TIMEOUT_MS, "late browser context.close"); }
    catch (error) {
      context.ownershipFailed = true;
      context.lateOwnershipCleanupFailed = true;
      context.lateOwnershipCleanupDetail = error instanceof Error ? error.message : String(error);
      throw new Error(`late owned browser context cleanup failed: ${context.lateOwnershipCleanupDetail}`);
    }
  };
  const trackOwnership = <T>(operation: Promise<T>, closeLate: (value: T) => Promise<void>): Promise<T> => {
    pendingOwnership.push(operation.then(async (value) => {
      // `abortable` deliberately stops the caller promptly. This continuation keeps ownership of
      // a driver result that arrives afterwards, and the catch path below joins it before this
      // acquisition can settle. A late context/page is never merely forgotten.
      if (signal.aborted || closed) await closeLate(value);
    }, () => undefined));
    return operation;
  };
  const joinPendingOwnership = async (): Promise<void> => {
    const settled = await Promise.allSettled(pendingOwnership);
    const failures = settled.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failures.length > 0) {
      throw new Error(`late owned resource cleanup failed: ${failures.map((result) => String(result.reason)).join("; ")}`);
    }
  };
  const close = async (): Promise<void> => {
    if (closed) return;
    const errors: string[] = [];
    if (network) {
      try { await withTimeout(network.close(), BROWSER_CLOSE_TIMEOUT_MS, "network session.detach"); }
      catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
    }
    if (page) {
      try { await withTimeout(releaseCapturedFontIdentity(page), BROWSER_CLOSE_TIMEOUT_MS, "font session.detach"); }
      catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
    }
    if (ownedPage) {
      try { await withTimeout(ownedPage.close(), BROWSER_CLOSE_TIMEOUT_MS, "content page.close"); }
      catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
    }
    if (browserContext) {
      try { await withTimeout(browserContext.close(), BROWSER_CLOSE_TIMEOUT_MS, "browser context.close"); }
      catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
    }
    if (errors.length > 0) {
      context.ownershipFailed = true;
      throw new Error(`owned content page cleanup failed: ${errors.join("; ")}`);
    }
    closed = true;
    if (ownedPage) context.contentPages.delete(ownedPage);
  };
  try {
    browserContext = await abortable(
      trackOwnership(context.browser.createBrowserContext(), closeLateContext),
      signal,
      "createBrowserContext",
    );
    try {
      ownedPage = await abortable(
        trackOwnership(browserContext.newPage(), closeLatePage),
        signal,
        "browserContext.newPage",
      );
      page = abortablePage(ownedPage, signal);
    } catch (error) {
      context.ownershipFailed = true;
      throw error;
    }
    context.contentPages.add(ownedPage);
    const apparatusCapability = randomBytes(24).toString("hex");
    const collectorNonce = installCollector ? randomBytes(16).toString("hex") : null;
    const pageErrors: string[] = [];
    page.on("pageerror", (error: unknown) => pageErrors.push(String(error).slice(0, 500)));
    if (!page.evaluateOnNewDocument) throw new Error("the browser driver exposes no on-new-document primitive boundary");
    await page.evaluateOnNewDocument(primitivesSource(apparatusCapability));
    await page.evaluateOnNewDocument(integritySourceWithCapability(expectedSids, apparatusCapability));
    network = await abortable(
      trackOwnership(configureNetwork(ownedPage, origin, context.options, context.blocked, absentRoutes, explicitlyReferencedRoutes), async lateNetwork => {
        await withTimeout(lateNetwork.close(), BROWSER_CLOSE_TIMEOUT_MS, "late network session.detach");
      }), signal, "configureNetwork",
    );
    observeNetwork?.(network);
    await prepareCapturedFontIdentity(page);
    await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 1 });
    await page.goto(`${origin}${routeInUrl(documentRoute)}`, { waitUntil: "networkidle0", timeout: PAGINATION_TIMEOUT_MS });
    if (pageErrors.length > 0) throw new Error(`content page error before apparatus install: ${pageErrors.join(" | ")}`);
    await enforceOperationalLimits(page, network, 0, "pre-pagination");
    const prePaginationFigureTreeBefore = capturePrePaginationFigureTree
      ? await page.evaluate<RawRuntimeFigureTree>(prePaginationFigureProbeSource(apparatusCapability))
      : null;
    await page.evaluate<void>(paginationBundleSource(context.pagedjsSource));
    if (collectorNonce) await page.evaluate<void>(collectorSource(apparatusCapability, collectorNonce));
    await page.evaluate<void>(paginationApparatusSource(apparatusCapability, { figureTree: capturePrePaginationFigureTree }));
    // In print media: a style for the paper decides what an animation ends with.
    await page.emulateMediaType("print");
    await page.evaluate<void>(animationFreezeSource(apparatusCapability));
    await verifyAnimationIntervention(page, "pre-pagination");
    const prePagination = await page.evaluate<RuntimeIntegrityStatus>(integrityStatusSource(apparatusCapability));
    const sidIssues = validateRuntimeSidState(expectedSids, prePagination);
    if (sidIssues.length > 0) throw new Error(`runtime source-id integrity failed: ${sidIssues.join("; ")}`);
    // Print-only font faces do not enter the FontFaceSet until the print media query applies.
    // The readiness/error barrier and cascade-hint read therefore share the print phase.
    const ready = await withTimeout(
      page.evaluate<ResourceBarrierResult>(resourceBarrierSource(apparatusCapability)),
      context.options.documentTimeoutMs ?? DOCUMENT_TIMEOUT_MS,
      "font/image readiness barrier",
    );
    if (ready.failedFonts.length > 0) {
      throw new FontLoadFailure(`font resources failed: ${ready.failedFonts.join(", ")}`);
    }
    const checkedImages = ready.failedImages.map((image) => ({
      uri: image.uri,
      resourceIndex: image.resourceIndex,
      width: image.width,
      height: image.height,
      declaredWidth: positiveHtmlDimension(image.widthAttribute),
      declaredHeight: positiveHtmlDimension(image.heightAttribute),
    }));
    const unstableImages = checkedImages.filter((image) =>
      image.width <= 0 || image.height <= 0 || image.declaredWidth === null || image.declaredHeight === null ||
      image.width !== image.declaredWidth || image.height !== image.declaredHeight);
    if (unstableImages.length > 0) {
      throw new ImageLoadFailure(
        `${unstableImages.length} image(s) did not load and had no rendered box equal to explicit authored width and height`,
      );
    }
    const imageFailures: ImageDecodeFailure[] = checkedImages.map((image) => ({
      uri: image.uri,
      resourceIndex: image.resourceIndex,
      width: image.width,
      height: image.height,
      // The fatal branch above excludes both nulls before this trusted projection.
      declaredWidth: image.declaredWidth!,
      declaredHeight: image.declaredHeight!,
    }));
    const canvases = installCollector ? await page.evaluate<CanvasState[]>(canvasStateSource("canvas", apparatusCapability)) : [];
    // §11.6a ordering: read the non-normative cascade hint in print media BEFORE Paged.js consumes
    // the declarations, then reset the medium and only then start pagination.
    const cascadeHints = await page.evaluate<Record<string, BreakCauseCascadeHint | null>>(CASCADE_HINT_SOURCE);
    // Read the authored print tree before Paged.js clones or discards its nodes. A normal
    // snapshot cannot prove completeness after either of these pagination failure modes.
    const sourceLayoutRisks = await page.evaluate<{ risk: string; count: number }[]>(`(() => {
      const risks = [];
      const body = getComputedStyle(document.body);
      if (body.columnCount !== "auto" || body.columnWidth !== "auto") risks.push({ risk: "body-column-container", count: 1 });
      for (const heading of document.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
        if (heading.textContent?.trim() && getComputedStyle(heading).display === "contents") {
          risks.push({ risk: "contents-heading", count: 1 });
          break;
        }
      }
      // Paged.js parses the HTML of the body anew, which does not hold what a script put into a field,
      // and it reads the text of a <style>, which does not hold what a script did to its rules.
      const state = (el) => (el.localName === "select" ? [...el.options].map((option) => option.selected).join() :
        /^(?:checkbox|radio)$/.test(el.type) ? String(el.checked) : el.value.trim());
      let fields = 0;
      for (const el of document.querySelectorAll("body :is(input, textarea, select)")) {
        if (/^(?:hidden|password|file)$/.test(el.type) || el.getBoundingClientRect().width === 0) continue;
        const anew = document.createElement("template");
        anew.innerHTML = el.outerHTML;
        if (state(anew.content.firstElementChild) !== state(el)) fields += 1;
      }
      if (fields > 0) risks.push({ risk: "form-values-by-script", count: fields });
      let styles = 0;
      for (const el of document.querySelectorAll("style:not([data-breaklint-intervention])")) {
        if (el.sheet === null) continue;
        const anew = new CSSStyleSheet();
        anew.replaceSync(el.textContent);
        // A constructed sheet takes no @import, and in quirks mode it reads some values otherwise.
        const rules = (sheet) => [...sheet.cssRules].filter((rule) => !(rule instanceof CSSImportRule)).map((rule) => (document.compatMode === "CSS1Compat" ? rule.cssText : "")).join("\\n");
        if (rules(el.sheet) !== rules(anew)) styles += 1;
      }
      if (styles > 0) risks.push({ risk: "style-rules-by-script", count: styles });
      return risks;
    })()`);
    await page.emulateMediaType(null);
    const paginationError = await page.evaluate<{ paginationError: string | null }>(PAGINATION_PREVIEW_SOURCE);
    if (paginationError.paginationError) throw new Error(`pagination aborted: ${paginationError.paginationError}`);
    // Paged.js rebuilds stylesheet ownership while it constructs the page tree and may consume
    // the source intervention node. Re-establish the same idempotent rule on the final tree, then
    // verify both its connection and computed effect rather than reporting a consumed node.
    await page.evaluate<void>(animationFreezeSource(apparatusCapability));
    await verifyAnimationIntervention(page, "post-pagination");
    const postPagination = await page.evaluate<RuntimeIntegrityStatus>(integrityStatusSource(apparatusCapability));
    const postPaginationSidIssues = validateRuntimeSidState(expectedSids, postPagination);
    const stop = postPaginationSidIssues.length > 0 ? paginationStop(expectedSids, postPagination) : null;
    if (stop) {
      const line = sourceMap[stop.first]?.line;
      throw new OperationalBoundaryFailure([{
        kind: "pagination-aborted",
        detail: `Paged.js stopped before the end of the document: ${stop.missing} of ${expectedSids.length} blocks are on no page${line === undefined ? "" : `, the first in line ${line}`}`,
        measured: { stage: "post-pagination", missingBlocks: stop.missing, blocks: expectedSids.length, ...(line === undefined ? {} : { line }) },
      }]);
    }
    if (postPaginationSidIssues.length > 0) {
      throw new Error(`post-pagination source-id integrity failed: ${postPaginationSidIssues.join("; ")}`);
    }
    if (postPagination.paginationPreviewCalls !== 1) {
      throw new Error(`pagination apparatus epoch violated: ${postPagination.paginationPreviewCalls} preview call(s)`);
    }
    // The last figure-tree sample was taken synchronously inside preview(); it must equal the one
    // taken after load. The counter is read after the phase change, so it covers the whole window.
    const prePaginationFigureTreeAtPreview = capturePrePaginationFigureTree
      ? await page.evaluate<RawRuntimeFigureTree | null>(integrityPreviewFigureTreeSource(apparatusCapability))
      : null;
    const prePaginationFigureTree = prePaginationFigureTreeBefore && prePaginationFigureTreeAtPreview &&
      prePaginationFigureTreeBefore.elementCount === prePaginationFigureTreeAtPreview.elementCount &&
      JSON.stringify(prePaginationFigureTreeBefore.ids) === JSON.stringify(prePaginationFigureTreeAtPreview.ids) &&
      JSON.stringify(prePaginationFigureTreeBefore.namedAnchors) === JSON.stringify(prePaginationFigureTreeAtPreview.namedAnchors) &&
      JSON.stringify(prePaginationFigureTreeBefore.figures) === JSON.stringify(prePaginationFigureTreeAtPreview.figures) &&
      JSON.stringify(prePaginationFigureTreeBefore.referenceBlocks) === JSON.stringify(prePaginationFigureTreeAtPreview.referenceBlocks)
      ? prePaginationFigureTreeAtPreview
      : null;
    const prePaginationScriptMutations = postPagination.prePaginationScriptMutations ?? 0;
    network.afterRendered = true;
    const quiet = await awaitNetworkQuiet(network, PAGINATION_TIMEOUT_MS, signal);
    if (!quiet) {
      throw new OperationalBoundaryFailure([{
        kind: "document-not-quiescent",
        detail: unsettledDetail(network, origin),
        measured: { stage: "post-pagination", inFlight: network.inFlight.size, pendingBodies: network.pendingBodies.size,
          inFlightKinds: [...network.inFlight.values()].map(request => {
            const kind = request.resourceType;
            return ["font", "document", "stylesheet", "image", "script", "other"].includes(kind) ? kind : "unknown";
          }),
          inFlightSchemes: [...network.inFlight.values()].map(request => {
            try { const scheme = new URL(request.url).protocol; return ["http:", "https:", "blob:", "data:", "about:"].includes(scheme) ? scheme : "unknown"; }
            catch { return "unknown"; }
          }),
        },
      }]);
    }
    await enforceOperationalLimits(page, network, postPagination.mutationRecordsAfterRendered, "post-pagination");
    network.activityAfterRendered = 0;
    if (pageErrors.length > 0) throw new Error(`content page error during pagination: ${pageErrors.join(" | ")}`);
    return {
      page, browserContext, apparatusCapability, collectorNonce, pageErrors, cascadeHints, sourceLayoutRisks,
      canvases, imageFailures, prePaginationFigureTree, prePaginationScriptMutations,
      postPaginationMutations: postPagination.mutationRecordsAfterRendered, network, close,
    };
  } catch (error) {
    const cleanupErrors: string[] = [];
    try { await close(); } catch (closeError) { cleanupErrors.push(closeError instanceof Error ? closeError.message : String(closeError)); }
    try {
      // A driver that ignores both abort and browser shutdown is not a condition we may certify
      // as clean. Bound the wait so the CLI reports that broken boundary rather than hanging
      // forever, while ordinary late resolutions remain genuinely joined and closed above.
      await withTimeout(joinPendingOwnership(), BROWSER_CLOSE_TIMEOUT_MS, "late owned resource join");
    } catch (joinError) { cleanupErrors.push(joinError instanceof Error ? joinError.message : String(joinError)); }
    if (cleanupErrors.length > 0) throw new Error(`${error instanceof Error ? error.message : String(error)}; ${cleanupErrors.join("; ")}`);
    throw error;
  }
}

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

/** The file the system means by `path`, or `path` itself when its folder cannot be resolved. */
function inputFileOr(path: string): string {
  try { return inputFile(path); } catch { return path; }
}

/** The route of an address as the server records it, or null for one elsewhere. */
function localRouteOf(uri: string, origin: string): string | null {
  try {
    const url = new URL(uri);
    // A `blob:` has the origin of its page.
    return url.origin === origin && url.protocol !== "blob:" ? localRoute(url.pathname) : null;
  } catch { return null; }
}

/** Roles that are judged elsewhere (a stylesheet, script or medium is required, a font has its barrier) or put nothing on paper. */
const ROLES_WITHOUT_DATA: ReadonlySet<string> = new Set(["image", "stylesheet", "script", "media", "font", "texttrack", "manifest", "prefetch", "ping", "cspviolationreport"]);

/**
 * Images that did not load and local data that was refused: the page was measured, and part of what
 * the author meant to print is not in it. A decline each, never a finding, because the run cannot
 * say what the page would have shown.
 */
function localDeclines(input: {
  failed: readonly ResourceRecord[];
  routeOf(resource: ResourceRecord): string | undefined;
  rolesOf(route: string): ReadonlySet<string>;
  detail(resource: ResourceRecord): string;
  /** Routes of images whose absence is stated elsewhere or cannot be seen. */
  excusedImages: ReadonlySet<string | null>;
  icons: ReadonlySet<string | null>;
  /** Names of `PaginatorNames.dropped`. */
  dropped: ReadonlySet<string>;
}): NotMeasured[] {
  const images = new Map<string, string>();
  const data = new Map<string, string>();
  for (const resource of input.failed) {
    const route = input.routeOf(resource);
    if (route === undefined) continue;
    const roles = input.rolesOf(route);
    if (roles.has("image") && !input.excusedImages.has(route)) images.set(route, input.detail(resource));
    // A stylesheet has ended the run already, and Paged.js asks for it a second time with fetch().
    if (roles.has("stylesheet")) continue;
    // Every other role counts, also one this version does not know: fetch, xhr, eventsource; "document",
    // the source of an `<iframe>` (the document's own route is never recorded); and "other", under which
    // data preloaded for a script goes, but also the icon of the browser tab, which nobody prints.
    if ([...roles].some((role) => !ROLES_WITHOUT_DATA.has(role) && !(role === "other" && input.icons.has(route)))) data.set(route, input.detail(resource));
  }
  for (const name of input.dropped) {
    if (!images.has(name)) images.set(name, `${name} (Paged.js drops a url() with brackets in the name; write %28 and %29)`);
  }
  const row = (reason: "env/image-not-loaded" | "env/local-data-blocked", found: Map<string, string>): NotMeasured[] => {
    if (found.size === 0) return [];
    const more = found.size > 4 ? ` and ${found.size - 4} more` : "";
    return [{ scope: "document", ruleId: null, reason, target: null, count: found.size,
      detail: `${[...found.values()].slice(0, 4).join(", ")}${more}` }];
  };
  return [...row("env/image-not-loaded", images), ...row("env/local-data-blocked", data)];
}

async function acquireOne(path: string, ordinal: number, context: AcquireContext, signal: AbortSignal, captured?: CapturedRenderInput): Promise<DocumentInput> {
  const infrastructure: InfraEvent[] = [];
  let original: string;
  let originalBytes: Buffer;
  /** Where the input is read; `path` stays the user's spelling, for the report. */
  let file = path;
  try {
    if (!captured) file = inputFile(path);
    if (!captured && lstatSync(path).isSymbolicLink()) throw new Error("input symlink is not accepted");
    originalBytes = captured ? Buffer.from(captured.html) : captureRegularFile(dirname(file), basename(file), MAX_RESOURCE_BYTES);
    original = decodeUtf8Strict(originalBytes, path);
  } catch (error) {
    return { path, snapshot: null, infrastructure: [{
      kind: error instanceof StrictUtf8Error ? "source-input-invalid" : "source-acquisition-failed",
      detail: `input capture failed: ${error instanceof Error ? error.message : String(error)}`,
      measured: { stage: "input-capture" },
    }] };
  }
  let assets: Map<string, CapturedAsset>;
  let absentRoutes = new Set<string>();
  let iconRoutes = new Set<string>();
  const siteRoot = captured ? undefined : context.options.documentRoot;
  try {
    if (captured) {
      assets = new Map([...captured.assets.entries()].map(([route, asset]) => [route, {
        real: `/${asset.logicalPath}`,
        bytes: Buffer.from(asset.bytes),
        text: extname(asset.logicalPath).toLowerCase() === ".css" ? decodeUtf8Strict(asset.bytes, asset.logicalPath) : null,
      }]));
    } else {
      const discovery = discoverLocalAssetClosure(original, file, MAX_RESOURCE_BYTES, (named) => context.localResources.add(named), siteRoot);
      if (!hidesNames(originalBytes)) context.listed.add(ordinal);
      ({ assets, absentRoutes, iconRoutes } = discovery);
    }
  } catch (error) {
    if (error instanceof ResourceLimitError) {
      return { path, snapshot: null, infrastructure: [{
        kind: "limit-exceeded", detail: error.message, measured: error.measured,
      }] };
    }
    return { path, snapshot: null, infrastructure: [{
      kind: error instanceof StrictUtf8Error ? "source-input-invalid" : "source-acquisition-failed",
      detail: `resource snapshot failed: ${error instanceof Error ? error.message : String(error)}`,
      measured: { stage: "resource-capture" },
    }] };
  }
  const sources = collisionSources(original, assets);
  const collision = detectCollision(sources);
  if (context.options.sourceMapInjection && collision.collided) {
    return {
      path,
      snapshot: null,
      infrastructure: [{ kind: "source-id-namespace-collision", detail: collisionDetail(collision), measured: {
        occurrences: collision.occurrences.length,
        scanned: collision.scanned,
        unreachable: collision.unreachable,
      } }],
    };
  }

  const injected = context.options.sourceMapInjection
    ? context.injectSourceIds(original, path)
    : { html: original, map: {}, blocks: 0, svgTargets: 0, synthesised: 0 };
  if (context.options.sourceMapInjection) {
    const provenance = validateInjectedProvenance(original, injected);
    if (!provenance.ok) {
      return {
        path,
        snapshot: null,
        infrastructure: [{
          kind: "checker-crashed",
          detail: `source provenance validation failed: ${provenance.issues.slice(0, 5).join("; ")}`,
          measured: { stage: "provenance", issues: provenance.issues.length },
        }],
      };
    }
  }
  const originalMap: Record<string, SourceRef> = {};
  if (captured?.sourceRefForOutput && context.options.sourceMapInjection) {
    for (const [key, ref] of Object.entries(injected.map)) {
      const resolved = captured.sourceRefForOutput(ref.offset, ref.endOffset);
      if (resolved) originalMap[key] = resolved;
    }
  }
  const additionalCss = sources.slice(1).map((source) => ({ origin: source.origin, text: source.text }));
  const sourceModel = buildSourceModel(injected.html, file, additionalCss, siteRoot);
  const documentRoot = captured ? "/" : siteRoot ?? dirname(file);
  const served = await serveDocument({
    // The paginator is installed over the browser-driver boundary after navigation. Keep these
    // bytes identical to the authored/injected documents so their CSP remains authoritative.
    injectedHtml: injected.html,
    controlHtml: original,
    assets,
    documentRoot,
    ...(captured ? { resourceScheme: "artifact" as const, documentRoute: `/${path}` } : {}),
    ...(siteRoot === undefined ? {} : { documentRoute: routeOf(siteRoot, file) }),
    blocked: context.blocked,
  });

  let openedMain: OpenedContentPage | null = null;
  const observedNetworks: NetworkTracker[] = [];
  const observeNetwork = (network: NetworkTracker): void => { observedNetworks.push(network); };
  let acquisition: DocumentInput["acquisition"];
  /** Local files the document did not get and drawings that were not printed; stated on every way out from here on. */
  let declines: NotMeasured[] = [];
  const currentAcquisition = (): NonNullable<DocumentInput["acquisition"]> => {
    const resources = measuredResources([], served.origin, served.resources, observedNetworks.flatMap(network => network.resources), served.resourceRoutes);
    return { resources, inputIdentity: inputIdentity({
      html: original, browserVersion: context.browserVersion, platform: process.platform,
      fontFamilies: [], resources, redirects: observedNetworks.flatMap(network => network.redirects),
    }) };
  };
  const closePage = async (): Promise<void> => {
    if (!openedMain) return;
    await openedMain.close();
  };
  try {
    const explicitRoutes = explicitlyReferencedLocalRoutes(original, served.documentRoute, assets);
    let controlSignature: ControlSignature | null = null;
    if (context.options.sourceMapInjection) {
      served.select("control");
      const controlOpened = await openContentPage(context, served.origin, served.documentRoute, [], false, signal, observeNetwork, absentRoutes, explicitRoutes, false);
      try {
        await controlOpened.page.evaluate<void>(freezeSource(controlOpened.apparatusCapability));
        const controlStable = await awaitStableLayout({
          sample: () => sampleParts(controlOpened.page),
          wait: (ms) => new Promise((r) => setTimeout(r, ms)),
        });
        if (!controlStable.stable) {
          infrastructure.push({
            kind: "document-not-quiescent",
            detail: "the un-injected §10.5 control run did not settle",
            measured: controlStable.drift ? { ...controlStable.drift, run: "control" } : { run: "control" },
          });
        }
        controlSignature = await controlOpened.page.evaluate<ControlSignature>(CONTROL_SIGNATURE_SOURCE);
      } finally {
        await controlOpened.close();
      }
    }

    served.select("injected");
    const expectedSids = context.options.sourceMapInjection
      ? orderedSourceSids(injected.map).filter((key) => key.startsWith("s"))
      : [];
    const needRuntimeFigureCheck = context.options.sourceMapInjection && sourceModel.scriptBearing && sourceModel.figureIndexStructuralComplete === true;
    const opened = await openContentPage(
      context,
      served.origin,
      served.documentRoute,
      expectedSids,
      true,
      signal,
      observeNetwork,
      absentRoutes,
      explicitRoutes,
      needRuntimeFigureCheck,
      injected.map,
    );
    openedMain = opened;
    const page = opened.page;
    for (const { risk, count } of opened.sourceLayoutRisks) {
      infrastructure.push({
        kind: "source-layout-unsupported",
        detail: `${risk}: ${
          risk === "form-values-by-script" ? `a script filled in or changed ${count} form field(s), and Paged.js prints them as the HTML has them; write the values into the HTML`
          : risk === "style-rules-by-script" ? `a script changed the rules of ${count} <style> element(s), and Paged.js reads only their text; write the rules as text or into document.adoptedStyleSheets`
          : "authored print CSS can silently omit text during Paged.js pagination; this document cannot be certified clean"}`,
        measured: { stage: "pre-pagination-print-style", risk, count },
      });
    }
    if (fatalInfrastructure(infrastructure)) {
      await closePage();
      return { path, snapshot: null, infrastructure };
    }
    if (opened.imageFailures.length > 0) {
      infrastructure.push({
        kind: "image-content-unavailable",
        detail:
          `${opened.imageFailures.length} image resource(s) could not be decoded; layout measurement ` +
          "continued because every failed image retained a non-zero rendered box and explicit authored dimensions.",
        measured: {
          images: opened.imageFailures.map((image) => ({
            // Do not persist an absolute file URL or a remote query string in a report. The
            // resource order plus measured box is sufficient evidence for this non-fatal event;
            // the input document remains the source of the authored URL.
            resourceIndex: image.resourceIndex,
            widthPx: Number(image.width.toFixed(4)),
            heightPx: Number(image.height.toFixed(4)),
            declaredWidthPx: image.declaredWidth,
            declaredHeightPx: image.declaredHeight,
          })),
        },
      });
    }
    const primitiveStatus = await page.evaluate<PrimitivesStatus>(PRIMITIVES_CHECK);
    if (!primitiveStatus.ok) {
      infrastructure.push({ kind: "checker-crashed", detail: primitiveStatus.reason, measured: { stage: "primitives" } });
    }
    const initiallyQuiet = await awaitNetworkQuiet(opened.network, PAGINATION_TIMEOUT_MS, signal);
    if (!initiallyQuiet) {
      infrastructure.push({
        kind: "document-not-quiescent",
        detail: unsettledDetail(opened.network, served.origin),
        measured: { inFlight: opened.network.inFlight.size, pendingBodies: opened.network.pendingBodies.size },
      });
    }
    opened.network.activityAfterRendered = 0;
    await page.evaluate<void>(freezeSource(opened.apparatusCapability));
    const stable = await awaitStableLayout({ sample: () => sampleParts(page!), wait: (ms) => new Promise((r) => setTimeout(r, ms)) });
    await verifyAnimationIntervention(page, "snapshot");
    if (!stable.stable) {
      infrastructure.push({
        kind: "document-not-quiescent",
        detail: `layout did not settle after ${stable.retries} retries; moved: ${stable.drift?.components.join(", ") ?? "unknown"}`,
        measured: stable.drift ? { ...stable.drift, retries: stable.retries } : { retries: stable.retries },
      });
    }
    const limitStatus = await page.evaluate<{ pages: number; domNodes: number }>(LIMIT_STATUS_SOURCE);
    const integrityAtSnapshot = await page.evaluate<RuntimeIntegrityStatus>(integrityStatusSource(opened.apparatusCapability));
    infrastructure.push(...operationalLimitEvents({
      pages: limitStatus.pages,
      domNodes: limitStatus.domNodes,
      mutationsAfterRendered: integrityAtSnapshot.mutationRecordsAfterRendered,
      resourceLimit: opened.network.limitExceeded,
    }));
    if (fatalInfrastructure(infrastructure)) {
      await closePage();
      return { path, snapshot: null, infrastructure };
    }
    if (integrityAtSnapshot.sidMutations > 0) {
      infrastructure.push({
        kind: "checker-crashed",
        detail: "reserved source-id attributes changed after the pristine parser state",
        measured: { stage: "source-id-integrity", sidMutations: integrityAtSnapshot.sidMutations },
      });
    }
    const snapshotSidIssues = validateRuntimeSidState(expectedSids, integrityAtSnapshot);
    if (snapshotSidIssues.length > 0) {
      infrastructure.push({
        kind: "checker-crashed",
        detail: `source-id integrity changed before snapshot: ${snapshotSidIssues.join("; ")}`,
        measured: { stage: "source-id-integrity", issues: snapshotSidIssues.length },
      });
    }
    if (integrityAtSnapshot.paginationPreviewCalls !== 1) {
      infrastructure.push({
        kind: "checker-crashed",
        detail: "pagination apparatus was invoked outside its single Node-controlled epoch",
        measured: { stage: "pagination-apparatus", previewCalls: integrityAtSnapshot.paginationPreviewCalls },
      });
    }
    if (opened.network.errors.length > 0) {
      infrastructure.push({
        kind: "checker-crashed",
        detail: captured
          ? "captured document network provenance could not be completed; private driver errors withheld"
          : `network provenance could not be completed: ${opened.network.errors.slice(0, 3).join("; ")}`,
        measured: { stage: "network-provenance", errors: opened.network.errors.length },
      });
    }
    if (!opened.collectorNonce) throw new Error("collector identity was not allocated");
    const collector = await page.evaluate<CollectorResult>(
      `window.__blPrimitives.collectorResult(${JSON.stringify(opened.apparatusCapability)}, ${JSON.stringify(opened.collectorNonce)})`,
    );
    const silent = silentHooks(collector.hooks);
    if (silent.length > 0) {
      infrastructure.push({
        kind: silent.includes("afterRendered") ? "after-rendered-missing" : "pagination-aborted",
        detail: `Paged.js hooks that never fired: ${silent.join(", ")}`,
        measured: { hooks: collector.hooks },
      });
    }
    if (collector.discardedRecords > 0 || collector.unreconciledPages > 0 || collector.attributeDrift.length > 0) {
      infrastructure.push({
        kind: "document-not-quiescent",
        detail:
          `collector reconciliation failed: ${collector.discardedRecords} discarded, ` +
          `${collector.unreconciledPages} unreconciled, ${collector.attributeDrift.length} changed edge fields`,
        measured: {
          discardedRecords: collector.discardedRecords,
          unreconciledPages: collector.unreconciledPages,
          attributeDrift: collector.attributeDrift.slice(0, 10),
        },
      });
    }
    const printedCanvases = opened.canvases.length === 0 ? [] : await page.evaluate<CanvasState[]>(canvasStateSource(".pagedjs_page canvas"));
    /** The originals are read again where that can matter: a script may draw at any time. */
    const readCanvasesAgain = async (last: boolean): Promise<void> => {
      if (!opened.canvases.some(({ state }) => state === "blank") && !printedCanvases.some(({ state }) => state === "ink")) return;
      const now = await page.evaluate<CanvasReading[]>(canvasAgainSource(opened.apparatusCapability, last));
      for (const [index, canvas] of opened.canvases.entries()) {
        canvas.latest = now[index]!.pixels ?? null;
        if (canvas.state === "blank") canvas.state = now[index]!.state;
      }
    };
    await readCanvasesAgain(false);
    const use = served.resources.some((resource) => resource.outcome !== "loaded") ? await page.evaluate<ResourceUse>(RESOURCE_USE_SOURCE) : null;
    const raw = await page.evaluate<RawSnapshot>(SNAPSHOT_SOURCE);
    const geometry = await crossCheckPage(page);
    // The residue probe runs only on the failing branch. It is a full DOM walk per page, and on a
    // sound document the answer is always empty — paying for it on every run to say nothing is the
    // wrong trade. On the failing branch it is the difference between naming a cause and accusing
    // this tool's own probe.
    infrastructure.push(
      geometry.ok
        ? crossCheckPassedEvent(geometry)
        : crossCheckEvent(geometry, await fragmentainerResidue(page)),
    );

    const footnotes = footnoteEvent([...raw.control.footnotes ?? [], ...await footnoteMarkerFaults(page, raw.control.markers ?? [])]);
    if (footnotes) infrastructure.push(footnotes);
    if (controlSignature) {
      const difference = controlDifference(compareControlSignatures(raw.control, controlSignature, sourceModel));
      if (difference) infrastructure.push(difference);
    }

    const facts = boundaryFactsFrom(collector.pages);
    const causes = assignPageCauses(collector.pages.length, facts, collector.pages.map((p) => p.blank));
    const unknown = causes.flatMap((cause, index) => [
      ...(cause.incoming.kind === "unknown" ? [{ page: index + 1, side: "incoming" }] : []),
      ...(cause.outgoing.kind === "unknown" ? [{ page: index + 1, side: "outgoing" }] : []),
    ]);
    if (unknown.length > 0) {
      infrastructure.push({
        kind: "break-cause-undetermined",
        detail: `${unknown.length} page edge(s) could not be reconciled to a Paged.js decision`,
        measured: { edges: unknown.slice(0, 20) },
      });
    }

    const resources = measuredResources(
      raw.requestedUrls,
      served.origin,
      served.resources,
      opened.network.resources,
      served.resourceRoutes,
    );
    const identity = inputIdentity({
      html: original,
      browserVersion: context.browserVersion,
      platform: process.platform,
      fontFamilies: raw.fontFamilies,
      resources,
      redirects: opened.network.redirects,
    });
    acquisition = { inputIdentity: identity, resources };
    const fontIdentity = captured?.producer && captured.sourceFiles
      ? await measureCapturedFontIdentity(page, original, resources, captured.sourceFiles)
      : undefined;
    // Failed resource-bearing requests veto measurement: without a stylesheet or script the run
    // would judge another document than the author's, whatever folder an absolute path means.
    // Local images and data only leave a gap in a page that was measured, so they are declines that
    // end the run with exit 4 (`localDeclines()`). Remote failures remain fatal, because they cannot
    // be tied to a local browser request role under the captured-resource closure.
    // Fonts and `<img>` have dedicated browser barriers: a failed font is fatal, and a failed `<img>`
    // is accepted only after its rendered box matches explicit authored dimensions.
    // The roles of this run: a request that only the control run made (a random name) is not part of
    // the measured page, though the server records it too.
    const rolesOf = (route: string): ReadonlySet<string> => opened.network.localRequestRoles.get(route) ?? new Set();
    const names = paginatorNames(original, served.documentRoute, assets);
    const fonts = [...names.dropped].filter((name) => /\.(?:woff2?|[ot]tf|otc|ttc|eot)$/iu.test(name));
    if (fonts.length > 0) {
      infrastructure.push({
        kind: "font-load-failed",
        detail: `Paged.js drops a url() with brackets in the name, so the pages are set in another font: ${fonts.slice(0, 4).join(", ")}; write %28 and %29`,
        measured: { stage: "paginator-names", fonts: fonts.length },
      });
    }
    // Refused although it is there: a symlink, or a name that neither the HTML nor a stylesheet holds.
    // Not looked up outside the root, where `/..%2f` leads: a report must not tell what is there.
    const refused = (route: string | null | undefined): boolean => {
      const place = join(documentRoot, route ?? "");
      return !!route && !captured && isInside(documentRoot, place) && isFile(place);
    };
    const failureDetail = (resource: ResourceRecord): string => {
      const route = served.resourceRoutes.get(resource);
      const note = names.baseIgnored.has(route ?? "") ? "Paged.js ignores <base href> in a <style>"
        : refused(route) ? "the file exists but is not served" : null;
      return resourceFailureDetail(resource, route).replace(/\)$/u, note === null ? ")" : `, ${note})`);
    };
    const routesOf = (addresses: readonly string[]): (string | null)[] => addresses.map((address) => localRouteOf(address, served.origin));
    // The same file can also be a background, which keeps no space free for it. The finished pages tell,
    // not the source: a script can have set it, and a rule that no element uses draws nothing.
    const drawn = new Set(use === null ? [] : [...routesOf(use.css.flatMap((value) => cssReferences(value))), ...routesOf(use.drawn)]);
    const missingData = localDeclines({
      failed: resources.filter((resource) => resource.outcome !== "loaded"),
      routeOf: (resource) => served.resourceRoutes.get(resource),
      rolesOf,
      detail: failureDetail,
      // `<img>` elements of a fixed size, already stated as `image-content-unavailable`; but not when it
      // is this tool that keeps the file back.
      excusedImages: new Set(routesOf(opened.imageFailures.map((image) => image.uri)).filter((route) => !drawn.has(route) && !refused(route))),
      dropped: new Set([...names.dropped].filter((name) => !fonts.includes(name))),
      icons: new Set([...iconRoutes, ...(use === null ? [] : routesOf(use.icons))]),
    });
    const stateDeclines = (): void => { declines = [...missingData, ...canvasDeclines(opened.canvases, printedCanvases, injected.map)]; };
    stateDeclines();
    const requiredLocalRoles = new Set(["stylesheet", "script", "media"]);
    const failedRequiredResources = resources.filter((resource) => {
      // Inline data/blob/about resources never cross the local-file or network allowlist. The
      // existing decode/font gates handle them; synthetic performance-only null-status records
      // must not invent a load failure when this tracker did not observe one.
      if (resource.status === null && ["data", "blob", "about"].includes(resource.scheme) &&
          !opened.network.resources.includes(resource)) return false;
      if (resource.outcome === "loaded" && (resource.status === null || resource.status < 400)) return false;
      const pathname = served.resourceRoutes.get(resource);
      if (!pathname) return true;
      // A request whose role nobody observed (a WebSocket, a worker's own request) may be any of these.
      return !observedNetworks.some((network) => network.localRequestRoles.has(pathname)) ||
        [...rolesOf(pathname)].some((role) => requiredLocalRoles.has(role));
    });
    if (failedRequiredResources.length > 0) {
      await closePage();
      return {
        path,
        snapshot: null,
        acquisition: { inputIdentity: identity, resources },
        notMeasured: declines,
        infrastructure: [{
          kind: "source-acquisition-failed",
          detail: `required document resource request failed: ${failedRequiredResources.slice(0, 4).map(failureDetail).join(", ")}${
            !failedRequiredResources.some((resource) => absentRoutes.has(served.resourceRoutes.get(resource) ?? "")) ? ""
              : siteRoot === undefined ? `. ${ROOT_HINT}` : ". Not found below the --root folder"}`,
          measured: { stage: "resource-request", failures: failedRequiredResources.length },
        }],
      };
    }
    const runtimeFigureVerified = needRuntimeFigureCheck &&
      opened.prePaginationScriptMutations === 0 &&
      integrityAtSnapshot.mutationRecordsAfterRendered === opened.postPaginationMutations &&
      integrityAtSnapshot.sidMutations === 0 &&
      runtimeFigureTreeMatches(sourceModel.figureIndex, opened.prePaginationFigureTree, sourceModel.elementCount);
    // The first failed condition, as observed; the decline code itself is unchanged.
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const runtimeFigureDetail = !needRuntimeFigureCheck || runtimeFigureVerified ? null
      : opened.prePaginationScriptMutations > 0
        ? `script mutated DOM: ${plural(opened.prePaginationScriptMutations, "record")} before pagination`
      : integrityAtSnapshot.sidMutations > 0
        ? `script changed source-id attributes: ${plural(integrityAtSnapshot.sidMutations, "record")}`
      : integrityAtSnapshot.mutationRecordsAfterRendered !== opened.postPaginationMutations
        ? `script mutated DOM after pagination: ${plural(integrityAtSnapshot.mutationRecordsAfterRendered - opened.postPaginationMutations, "record")}`
      : opened.prePaginationFigureTree === null
        ? "figure, id or reference tree changed between load and pagination"
        : "runtime figure, id or reference tree differs from the authored source";
    const snapshot = assembleSnapshot({
      raw,
      collector,
      sourceModel,
      sourceMap: injected.map,
      originalSourceMap: originalMap,
      sourceMapInjection: context.options.sourceMapInjection,
      runtimeFigureVerification: { verified: runtimeFigureVerified, detail: runtimeFigureDetail },
      renderer: context.rendererPath,
      browserVersion: context.browserVersion,
      layoutSource: context.layoutSource,
      platform: process.platform,
      locale: context.options.locale,
      freezeSignature: stable.signature,
      freezeRetries: stable.retries,
      inputIdentity: identity,
      evidenceOverlayApplied: false,
      cascadeHints: opened.cascadeHints,
      resources,
      sourceInput: {
        identityStatus: "verified",
        rawBytesSha256: createHash("sha256").update(originalBytes).digest("hex"),
        byteLength: originalBytes.length,
        encoding: "utf-8",
        complete: true,
      },
      ...(captured?.sourceFiles === undefined ? {} : { sourceFiles: captured.sourceFiles }),
      sourceProvenance: captured?.producer
        ? {
          // Exact editability is per SID in originalSourceMap, never a document-wide claim.
          binding: "producer-bound", copyIntegrity: "verified",
          producerId: captured.producer.id, receiptHash: captured.producer.receiptHash,
          codeSha256: captured.producer.codeSha256, optionsSha256: captured.producer.optionsSha256,
          diagnostics: [],
        }
        : { binding: "unavailable", copyIntegrity: "unavailable", diagnostics: [] },
    });
    const invariantValidation = validateSnapshotInvariants(snapshot, {
      sourceMapInjection: context.options.sourceMapInjection,
    });
    if (!invariantValidation.ok) {
      infrastructure.push({
        kind: "checker-crashed",
        detail: `snapshot invariant validation failed: ${invariantValidation.issues.slice(0, 8).join("; ")}`,
        measured: { stage: "snapshot-invariants", issues: invariantValidation.issues.length },
      });
    }

    // Bind the PDF to the state that was actually judged. A stable-but-different second state is
    // still a mismatch: settling after the snapshot cannot retroactively change its findings.
    const prePdf = await awaitStableLayout({
      sample: () => sampleParts(page),
      wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    await verifyAnimationIntervention(page, "pre-pdf");
    const integrityBeforePdf = await page.evaluate<RuntimeIntegrityStatus>(integrityStatusSource(opened.apparatusCapability));
    const prePdfSidIssues = validateRuntimeSidState(expectedSids, integrityBeforePdf);
    if (!prePdf.stable || prePdf.signature !== stable.signature ||
        integrityBeforePdf.mutationRecordsAfterRendered !== integrityAtSnapshot.mutationRecordsAfterRendered ||
        prePdfSidIssues.length > 0 || opened.pageErrors.length > 0 ||
        opened.network.activityAfterRendered > 0 || opened.network.inFlight.size > 0 || opened.network.pendingBodies.size > 0) {
      infrastructure.push({
        kind: "document-not-quiescent",
        detail: "the measured state changed before PDF production",
        measured: {
          freezeChanged: prePdf.signature !== stable.signature,
          mutationDelta: integrityBeforePdf.mutationRecordsAfterRendered - integrityAtSnapshot.mutationRecordsAfterRendered,
          networkActivity: opened.network.activityAfterRendered,
          inFlight: opened.network.inFlight.size,
          pendingBodies: opened.network.pendingBodies.size,
          sidIssues: prePdfSidIssues,
          pageErrors: opened.pageErrors,
        },
      });
    }

    if (fatalInfrastructure(infrastructure)) {
      await closePage();
      // A fatal post-assembly gate means the measured state cannot be used as a basis for rule
      // findings.  Returning it would let callers write a report that mixes an Exit-3 integrity
      // failure with ordinary findings from a state we have explicitly withdrawn.
      return { path, snapshot: null, infrastructure, acquisition, notMeasured: declines };
    }
    mkdirSync(context.options.outDir, { recursive: true });
    const documentKey = documentArtifactKey(file, ordinal, context.runId);
    const reconciledPdf = async (stage: "baseline" | "marked"): Promise<Uint8Array> => {
      await verifyAnimationIntervention(page, `${stage}-pdf-before`);
      const beforeParts = await sampleParts(page);
      const beforeIntegrity = await page.evaluate<RuntimeIntegrityStatus>(integrityStatusSource(opened.apparatusCapability));
      const beforeSidIssues = validateRuntimeSidState(expectedSids, beforeIntegrity);
      if (beforeSidIssues.length > 0 || opened.pageErrors.length > 0 || opened.network.activityAfterRendered > 0 ||
          opened.network.inFlight.size > 0 || opened.network.pendingBodies.size > 0) {
        throw new Error(`${stage} PDF precondition failed: ${JSON.stringify({
          sidIssues: beforeSidIssues, pageErrors: opened.pageErrors,
          networkActivity: opened.network.activityAfterRendered,
          inFlight: opened.network.inFlight.size, pendingBodies: opened.network.pendingBodies.size,
        })}`);
      }
      // Read BEFORE the PDF, because this describes the state the rules were run against. After
      // the PDF the print-media reflow has already happened and the residue is gone -- measured:
      // the same probe run either side of one `page.pdf()` reported 3 elements and then 0.
      const residueBefore = await fragmentainerResidue(page);
      opened.network.lateImages.clear();
      await page.evaluate<void>(`window.__blPrimitives.integrityWatchPrint(${JSON.stringify(opened.apparatusCapability)})`);
      const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true });
      const changedForPrint = await page.evaluate<string[] | null>(`window.__blPrimitives.integrityPrintChanges(${JSON.stringify(opened.apparatusCapability)})`);
      // As late as can be: also what a `beforeprint` handler drew counts as not printed.
      await readCanvasesAgain(true);
      stateDeclines();
      const afterParts = await sampleParts(page);
      const afterIntegrity = await page.evaluate<RuntimeIntegrityStatus>(integrityStatusSource(opened.apparatusCapability));
      const afterSidIssues = validateRuntimeSidState(expectedSids, afterIntegrity);
      const drifted = driftedComponents(beforeParts, afterParts);
      if ((afterIntegrity.lateElements ?? 0) > 0) {
        throw new OperationalBoundaryFailure([{
          kind: "document-not-quiescent",
          detail: `a script added ${afterIntegrity.lateElements} element(s) to the document after its pages were made, so they are on no page; add them before the load event`,
          measured: { stage, lateElements: afterIntegrity.lateElements },
        }]);
      }
      const scriptChanged = changedForPrint === null || changedForPrint.length > 0 ||
        afterIntegrity.mutationRecordsAfterRendered !== beforeIntegrity.mutationRecordsAfterRendered ||
        afterIntegrity.sidMutations !== beforeIntegrity.sidMutations || afterSidIssues.length > 0 ||
        opened.pageErrors.length > 0;
      const nonBoxChanged = scriptChanged || opened.network.activityAfterRendered > 0 ||
        opened.network.inFlight.size > 0 || opened.network.pendingBodies.size > 0;
      let changed = drifted.length > 0 || nonBoxChanged;
      if (changed && !nonBoxChanged) changed = !await onlyStaleCoordinates(page, beforeParts, afterParts, residueBefore);
      await verifyAnimationIntervention(page, `${stage}-pdf-after`);
      if (changed) {
        // `render-unstable`, not `checker-crashed`: nothing crashed. The PDF does not reproduce
        // the geometry the rules measured, which is the same statement `evidence.ts` makes about a
        // divergent mark page, and it is fatal for the same reason. Thrown as an
        // `OperationalBoundaryFailure` so the named event survives the boundary instead of being
        // re-wrapped as an anonymous crash by the catch in `renderOne`.
        throw new OperationalBoundaryFailure([{
          kind: "render-unstable",
          detail: pdfReconciliationDetail(stage, drifted, residueBefore, {
            script: changedForPrint,
            images: scriptChanged || drifted.length > 0 ? [] : [...opened.network.lateImages],
          }),
          measured: {
            stage,
            driftedComponents: drifted,
            changedForPrint,
            // Which ENTRIES moved, not just which component. `boxes` alone is 2 137 entries on the
            // document this was written for, of which 22 differed -- all of them one table.
            driftSample: componentDeltas(beforeParts, afterParts),
            fragmentainerResidue: residueBefore,
            mutationDelta: afterIntegrity.mutationRecordsAfterRendered - beforeIntegrity.mutationRecordsAfterRendered,
            sidMutationDelta: afterIntegrity.sidMutations - beforeIntegrity.sidMutations,
            sidIssues: afterSidIssues, pageErrors: opened.pageErrors,
            networkActivity: opened.network.activityAfterRendered,
            inFlight: opened.network.inFlight.size, pendingBodies: opened.network.pendingBodies.size,
          },
        }]);
      }
      return pdf;
    };
    const blankPages = new Set(snapshot.pages.filter((p) => p.blank).map((p) => p.pageNumber));
    const pxPerMm = 96 / 25.4;
    const blankPageContentBoxes = new Map<number, { leftMm: number; topMm: number; rightMm: number; bottomMm: number }>();
    for (const p of snapshot.pages) {
      if (!p.blank || !p.pageBox) continue;
      blankPageContentBoxes.set(p.pageNumber, {
        leftMm: (p.contentBox.x - p.pageBox.x) / pxPerMm,
        topMm: (p.contentBox.y - p.pageBox.y) / pxPerMm,
        rightMm: (p.contentBox.x + p.contentBox.width - p.pageBox.x) / pxPerMm,
        bottomMm: (p.contentBox.y + p.contentBox.height - p.pageBox.y) / pxPerMm,
      });
    }
    const evidence = await produceEvidence({
      page,
      apparatusCapability: opened.apparatusCapability,
      pdf: reconciledPdf,
      closePage,
      rasterizer: context.rasterizer,
      options: {
        outDir: context.options.outDir,
        documentKey,
        expectedPages: snapshot.pages.length,
        binding: context.options.evidenceBinding && context.options.sourceMapInjection,
        blankPages,
        blankPageContentBoxes,
      },
    });
    if (evidence.overlayInstalled) {
      snapshot.meta.interventions.push("evidence-overlay");
    }
    // Evidence production is an acquisition gate too.  A raster/PDF/binding failure discovered
    // only here invalidates the state just as surely as a pre-PDF failure: do not hand callers a
    // snapshot or evidence that could still be rendered as ordinary rule findings.
    if (fatalInfrastructure(infrastructure)) await closePage();
    const finalized = finalizeEvidenceAcquisition(path, snapshot, infrastructure, evidence,
      context.options.evidenceBinding && context.options.sourceMapInjection, declines);
    return finalized.snapshot
      ? { ...finalized, htmlLang: sourceModel.htmlLang ?? null, ...(fontIdentity ? { fontIdentity } : {}) }
      : { ...finalized, acquisition };
  } catch (error) {
    let cleanup = "";
    try { await closePage(); }
    catch (closeError) { cleanup = `; owned page cleanup failed: ${closeError instanceof Error ? closeError.message : String(closeError)}`; }
    const failedAcquisition = acquisition ?? currentAcquisition();
    const failedRequests = failedAcquisition.resources.filter(resource => resource.outcome !== "loaded");
    // Without source ids a block is matched by its text, and one that Paged.js cut short matches nothing.
    const unmatched = !context.options.sourceMapInjection && error instanceof Error && error.message.startsWith("sid-less ");
    const absent = failedRequests.some(resource => absentRoutes.has(served.resourceRoutes.get(resource) ?? ""));
    const failedFiles = `${failedRequests.slice(0, 4).map(resource => resourceFailureDetail(resource, served.resourceRoutes.get(resource))).join(", ")}${
      !absent ? "" : siteRoot === undefined ? `. ${ROOT_HINT}` : ". Not found below the --root folder"}`;
    // The author's file is missing, not the checker's work undone; one event, which names the file as well.
    const imageLost = error instanceof ImageLoadFailure && !captured;
    const failureEvents: InfraEvent[] = error instanceof OperationalBoundaryFailure ? error.events : imageLost ? [{
      kind: "source-acquisition-failed",
      detail: `${error.message}${failedRequests.length > 0 ? `; files not served: ${failedFiles}` : ""}${cleanup}`,
      measured: { stage: "image-load", failures: failedRequests.length },
    }] : [{
      kind: error instanceof FontLoadFailure ? "font-load-failed" : "checker-crashed",
      detail: captured
        ? `captured document acquisition failed at the browser/driver boundary; private error details withheld${cleanup ? "; owned page cleanup failed" : ""}`
        : unmatched ? `a block on the pages could not be matched to the source by its text; run without --no-source-map, which finds the place${cleanup}`
        : `live acquisition failed at the browser/driver boundary: ${error instanceof Error ? error.message : String(error)}${cleanup}`,
      measured: { stage: "measure" },
    }];
    if (failedRequests.length > 0 && !imageLost) failureEvents.push({
      kind: "source-acquisition-failed",
      detail: `document resource acquisition did not complete; typed request outcomes are retained: ${failedFiles}`,
      measured: { stage: "resource-request", failures: failedRequests.length },
    });
    return {
      path,
      snapshot: null,
      acquisition: failedAcquisition,
      infrastructure: failureEvents,
      notMeasured: declines,
    };
  } finally {
    const cleanupResults = await Promise.allSettled([closePage(), served.close()]);
    // Scripts and forms of reference the discovery does not know: what the browser asked for, served
    // or blocked, is a file of the document too.
    if (!captured) for (const { requestedUri } of served.resources) context.localResources.add(fileURLToPath(requestedUri));
    const cleanupErrors = cleanupResults.flatMap((result) =>
      result.status === "rejected"
        ? [result.reason instanceof Error ? result.reason.message : String(result.reason)]
        : [],
    );
    if (cleanupErrors.length > 0) {
      throw new Error(`owned acquisition cleanup failed: ${cleanupErrors.join("; ")}`);
    }
  }
}

export async function renderDocuments(
  paths: readonly string[],
  options: RenderOptions,
  dependencies: RenderDependencies = DEFAULT_DEPENDENCIES,
  capturedByPath?: ReadonlyMap<string, CapturedRenderInput>,
  peerResolutionDir = process.cwd(),
): Promise<RenderResult> {
  const paged = resolvePagedjs(peerResolutionDir);
  if (!paged.ok || !paged.path) {
    return { documents: [], fatal: { exitCode: 3, message: paged.detail }, environment: null, localResources: [] };
  }
  let pagedjsSource: string;
  try {
    // Read before launching either process. A broken bundle must not strand a browser and
    // rasteriser that were started only to discover their renderer input was unreadable.
    pagedjsSource = readFileSync(paged.path, "utf8");
  } catch (error) {
    return {
      documents: [],
      fatal: {
        exitCode: 3,
        message: `breaklint: the resolved Paged.js bundle is unreadable: ${error instanceof Error ? error.message : String(error)}`,
      },
      environment: null,
      localResources: [],
    };
  }
  let launched: Awaited<ReturnType<typeof launchBrowser>>;
  try {
    launched = await dependencies.launchBrowser(peerResolutionDir);
  } catch (error) {
    return {
      documents: [],
      fatal: {
        exitCode: 3,
        message: `breaklint: renderer startup failed at launch: ${error instanceof Error ? error.message : String(error)}`,
      },
      environment: null,
      localResources: [],
    };
  }
  if (!launched.browser || !launched.executablePath) {
    return { documents: [], fatal: { exitCode: 3, message: launched.detail }, environment: null, localResources: [] };
  }
  const browser = launched.browser;
  const blocked = { count: 0 };
  const contentPages = new Set<PageLike>();
  let startupStage = "browser.version";
  let browserVersion: string;
  let rasterizerResult: OpenRasterizerResult;
  try {
    browserVersion = await browser.version();
    startupStage = "openRasterizer";
    rasterizerResult = await dependencies.openRasterizer(browser, {
      fromDir: peerResolutionDir,
      contentPagesOpen: () => contentPages.size,
    });
    if (!rasterizerResult.rasterizer && rasterizerResult.fatal) {
      throw new Error(rasterizerResult.detail);
    }
  } catch (error) {
    let cleanup = "";
    const closeError = await closeBrowserBounded(browser, dependencies.terminateBrowserProcessTree);
    if (closeError) cleanup = `; browser cleanup also failed: ${closeError}`;
    const profileError = cleanupBrowserProfile(launched.userDataDir);
    if (profileError) cleanup += `; profile cleanup also failed: ${profileError}`;
    return {
      documents: [],
      fatal: {
        exitCode: 3,
        message:
          `breaklint: renderer startup failed at ${startupStage}: ` +
          `${error instanceof Error ? error.message : String(error)}${cleanup}`,
      },
      environment: null,
      localResources: [],
    };
  }
  const layoutSource: LayoutSource = { engine: "pagedjs", version: paged.version! };
  const context: AcquireContext = {
    browser,
    browserVersion,
    rendererPath: launched.executablePath,
    layoutSource,
    pagedjsSource,
    rasterizer: rasterizerResult.rasterizer,
    // Resolved once: `mkdir` follows `link/../proof` as the system does, `join()` for the files in
    // it shortens the path first. Where this path cannot exist, creating it says so.
    options: { ...options, outDir: physicalPath(options.outDir) },
    blocked,
    contentPages,
    injectSourceIds: dependencies.injectSourceIds ?? injectSourceIds,
    ownershipFailed: false,
    lateOwnershipCleanupFailed: false,
    lateOwnershipCleanupDetail: null,
    runId: randomBytes(6).toString("hex"),
    localResources: new Set(),
    listed: new Set(),
  };
  const documents: DocumentInput[] = [];
  const documentTimeoutMs = dependencies.documentTimeoutMs ?? options.documentTimeoutMs ?? DOCUMENT_TIMEOUT_MS;
  let browserTerminationError: string | null = null;
  let rasterizerCloseError: string | null = null;
  let profileCleanupError: string | null = null;
  let timedOutAcquisition: Promise<DocumentInput> | null = null;
  let stop: { path: string; cause: "document-timeout" | "document-cleanup" } | null = null;
  try {
    for (const [ordinal, path] of paths.entries()) {
      const controller = new AbortController();
      const acquisition = acquireOne(path, ordinal, context, controller.signal, capturedByPath?.get(path));
      try {
        documents.push(await withTimeout(acquisition, documentTimeoutMs, `document ${path}`));
        if (context.ownershipFailed) {
          stop = { path, cause: "document-cleanup" };
          break;
        }
      } catch (error) {
        const timedOut = error instanceof BoundaryTimeoutError;
        documents.push({
          path,
          snapshot: null,
          infrastructure: [{
            kind: "checker-crashed",
            detail: timedOut
              ? `document acquisition exceeded its ${documentTimeoutMs} ms budget: ${error.message}. ` +
                (documentTimeoutMs < DOCUMENT_TIMEOUT_MAX_MS
                  ? "Raise it within the hard limit with --document-timeout-ms <milliseconds> or config documentTimeoutMs."
                  : "The --document-timeout-ms hard maximum is reached; reduce or split the document.")
              : `document acquisition failed outside its owned result boundary: ${error instanceof Error ? error.message : String(error)}`,
            measured: timedOut
              ? { stage: "document-timeout", timeoutMs: documentTimeoutMs }
              : { stage: "document-cleanup" },
          }],
        });
        if (timedOut) {
          controller.abort();
          timedOutAcquisition = acquisition;
        }
        stop = { path, cause: timedOut ? "document-timeout" : "document-cleanup" };
        break;
      }
    }
  } finally {
    const cleanup = await closeRendererOwnedResourcesBounded(
      () => closeRasterizerBounded(rasterizerResult.rasterizer),
      () => closeBrowserBounded(browser, dependencies.terminateBrowserProcessTree),
    );
    rasterizerCloseError = cleanup.rasterizerError;
    browserTerminationError = cleanup.browserError;
    if (timedOutAcquisition) {
      try {
        // Abort-aware driver boundaries and owned-resource cleanup make this a real join. Returning
        // while the acquisition is live would let it mutate shared state after profile cleanup.
        const joined = await withTimeout(
          timedOutAcquisition,
          BROWSER_CLOSE_TIMEOUT_MS,
          "timed-out acquisition final join",
        );
        if (context.lateOwnershipCleanupFailed) {
          for (const document of documents) document.infrastructure.push({
            kind: "checker-crashed",
            detail: `timed-out acquisition could not certify its late owned-resource cleanup: ${context.lateOwnershipCleanupDetail ?? "unspecified failure"}`,
            measured: { stage: "document-timeout-join" },
          });
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        for (const document of documents) document.infrastructure.push({
          kind: "checker-crashed",
          detail: `timed-out acquisition did not join after renderer cleanup: ${detail}`,
          measured: { stage: "document-timeout-join" },
        });
      }
    }
    profileCleanupError = cleanupBrowserProfile(launched.userDataDir);
  }
  if (browserTerminationError) {
    for (const document of documents) {
      document.infrastructure.push({
        kind: "renderer-not-terminated",
        detail: `the renderer process tree could not be verified terminated: ${browserTerminationError}`,
        measured: null,
      });
    }
  }
  if (rasterizerCloseError) {
    for (const document of documents) {
      document.infrastructure.push({
        kind: "checker-crashed",
        detail: `the rasterizer close protocol failed: ${rasterizerCloseError}`,
        measured: { stage: "rasterizer-close" },
      });
    }
  }
  if (profileCleanupError) {
    for (const document of documents) {
      document.infrastructure.push({
        kind: "checker-crashed",
        detail: `the browser profile cleanup failed: ${profileCleanupError}`,
        measured: { stage: "profile-cleanup" },
      });
    }
  }
  withdrawFatalCleanupDocuments(documents);
  // Last, so that these carry only their own cause and none of the clean-up above. The browser is
  // not started again; the remaining inputs are stated instead of vanishing from the count.
  if (stop) {
    const stoppedAt = documents.length - 1;
    for (const path of paths.slice(documents.length)) documents.push({
      path,
      snapshot: null,
      infrastructure: [{
        kind: "document-not-attempted",
        detail: `not checked: the run stopped at ${stop.path}, ${stop.cause === "document-timeout"
          ? "which exceeded its time limit" : "whose browser page could not be opened or closed"}`,
        measured: { stage: "not-attempted", stoppedAt, cause: stop.cause },
      }],
    });
  }
  const budget = { bytes: MAX_RESOURCE_BYTES };
  // A document that ended without a snapshot may have been stopped before its scripts asked for their files.
  const unlistedInputs = capturedByPath || options.nameLinkedFiles === false ? [] : paths.filter((path, ordinal) =>
    !(context.listed.has(ordinal) && documents[ordinal]?.snapshot) && !nameLocalFiles(inputFileOr(path), (named) => context.localResources.add(named), budget, options.documentRoot));
  return {
    documents,
    fatal: null,
    environment: {
      browserVersion,
      platform: process.platform,
      rendererPath: launched.executablePath,
      rendererPresent: true,
      layoutSource,
      rasterizer: rasterizerResult.rasterizer?.name ?? null,
      rasterizerVersion: rasterizerResult.rasterizer?.version ?? null,
      textPositionExtractor: rasterizerResult.rasterizer
        ? { name: "pdfjs-dist textContent", version: rasterizerResult.rasterizer.version, license: "Apache-2.0" }
        : null,
      fontFamiliesResolved: [
        ...new Set(documents.flatMap((document) => document.snapshot?.meta.inputIdentity?.fontFamilies ?? [])),
      ].sort(),
      locale: options.locale,
      networkBlocked: blocked.count,
    },
    localResources: [...context.localResources].sort(),
    unlistedInputs,
  };
}

/** Internal produced-document renderer. It shares the normal browser/rule acquisition path. */
export async function renderCapturedDocuments(
  inputs: readonly CapturedRenderInput[],
  options: RenderOptions,
  dependencies: RenderDependencies = DEFAULT_DEPENDENCIES,
): Promise<RenderResult> {
  const paths = inputs.map((input) => input.path);
  if (new Set(paths).size !== paths.length) {
    return { documents: [], fatal: { exitCode: 3, message: "captured producer outputs have duplicate logical paths" }, environment: null, localResources: [] };
  }
  // A public installed API must resolve optional peers from its own package, not from whichever
  // project happened to call it. The CLI retains its caller-CWD behavior through renderDocuments.
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  return renderDocuments(paths, options, dependencies, new Map(inputs.map((input) => [input.path, input])), packageRoot);
}
