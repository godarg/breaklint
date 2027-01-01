/**
 * The serialisable snapshot at the browser boundary.
 *
 * Collection happens after Paged.js has finished and after the freeze gate has settled. The
 * browser returns measurements only; source identity is parsed from the original text in Node and
 * joined here. This keeps layout products (page, fragment, nodeKey) separate from source identity
 * (author id, whole-block signature, source position).
 */

import { parse, type DefaultTreeAdapterMap } from "parse5";
import { dirname, resolve } from "node:path";

import { blockKey, normaliseSignature, sha256, svgRootKey, svgTextKey } from "../core/fingerprint.ts";
import { printedKey } from "../core/printed-key.ts";
import { resolveDocumentUri } from "../acquire/browser.ts";
import {
  BREAK_CAUSE_CASCADE_HINTS,
  BREAK_CAUSE_DETERMINED_BY,
  BREAK_CAUSE_KINDS,
  NON_RENDERED_TEXT_TAGS,
  SNAPSHOT_SCHEMA_VERSION,
  SVG_INK_RESOLUTION_PX,
} from "../core/enums.ts";
import type {
  BlockRecord,
  InfraEvent,
  InlineFootnotePart,
  InputIdentity,
  LayoutSource,
  PageRecord,
  Snapshot,
  SourceRef,
  SvgRecord,
  SvgTextTarget,
  TextLine,
  TextRun,
  UriRef,
  ResourceRecord,
} from "../core/types.ts";
import { assignPageCauses } from "../paginate/breaks.ts";
import { boundaryFactsFrom, FOOTNOTE_AREA_SELECTOR, FOOTNOTE_NOTE_SELECTOR, PAGE_AREA_SELECTOR, type CollectorResult } from "../paginate/collector.ts";
import { FOOTNOTE_PAIRS_SOURCE, type FootnoteFault, type NoteMarker } from "../paginate/footnotes.ts";
import type { BreakCauseCascadeHint } from "../core/enums.ts";
import type { InjectionResult } from "../source/inject.ts";
import { coordinateAtUtf8Byte } from "../source/bytes.ts";
import { isNotRendered } from "../rules/shared.ts";
import { OVERFLOW_COLUMN_MIN_GAP_PX } from "../rules/placement.ts";
import { buildFigureIndexDetail, figureBodyIdentity, isExecutableScript } from "../source/figure-index.ts";
import { buildTableIndex, measuredTableBodyFragments } from "../source/table-index.ts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

export { printedKey };

const URI_ATTRIBUTES = new Set(["href", "src", "srcset", "poster", "data", "xlink:href"]);

export interface SourceBlockModel {
  sid: string;
  authorId: string | null;
  blockSignature: string;
}

export interface OrderedSourceBlockModel {
  authorId: string | null;
  blockSignature: string;
  tag: string;
}

export interface SourceRunModel {
  sid: string | null;
  sourceBlockIndex: number;
  text: string;
  nodeType: "text";
  ancestorTags: string[];
  lang: string;
  excluded: boolean;
  excludeReason?: string;
}

export interface SourceModel {
  blocks: Record<string, SourceBlockModel>;
  orderedBlocks: OrderedSourceBlockModel[];
  runs: SourceRunModel[];
  /** Every id the source gives an element, before any script runs, with the tag of that element. */
  ids: ReadonlyMap<string, string>;
  uriRefs: Omit<UriRef, "nodeKey" | "requested">[];
  scriptBearing: boolean;
  elementCount?: number;
  figureIndex: NonNullable<Snapshot["figureIndex"]>;
  figureIndexStructuralComplete?: boolean;
  tableIndex: NonNullable<Snapshot["tableIndex"]>;
  /** The root `<html>` element's `lang` attribute as authored, or null without one. Not in the snapshot. */
  htmlLang?: string | null;
}


const SOURCE_BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "caption", "dd", "details", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hgroup", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);

export interface ProvenanceValidation {
  ok: boolean;
  issues: string[];
}

/**
 * Cross-check the source map against both sides of the injection seam before a browser sees it.
 * A parser-derived offset is still data: if it points somewhere other than the original opening
 * tag, or its mark is absent/duplicated in the injected text, findings would carry invented
 * provenance. That is an infrastructure failure, never a source:null downgrade.
 */
export function validateInjectedProvenance(
  original: string,
  injected: InjectionResult,
): ProvenanceValidation {
  const issues: string[] = [];
  const entries = Object.entries(injected.map);
  if (entries.length !== injected.blocks + injected.svgTargets) {
    issues.push(`map has ${entries.length} entries for ${injected.blocks} injected blocks and ${injected.svgTargets} SVG targets`);
  }
  const bytes = Buffer.from(original, "utf8");
  for (const [sid, ref] of entries) {
    if (ref.coordinateSystem !== "utf8-bytes-unicode-codepoints-v1" ||
      !Number.isInteger(ref.offset) || ref.offset < 0 || ref.offset >= bytes.length || bytes.subarray(ref.offset, ref.offset + 1).toString("utf8") !== "<" ||
      !Number.isInteger(ref.endOffset) || ref.endOffset <= ref.offset || ref.endOffset > bytes.length) {
      issues.push(`${sid}: offset ${ref.offset} does not point to a source opening tag`);
      continue;
    }
    const start = coordinateAtUtf8Byte(original, ref.offset);
    const end = coordinateAtUtf8Byte(original, ref.endOffset);
    if (ref.line !== start.line || ref.column !== start.column || ref.endLine !== end.line || ref.endColumn !== end.column) {
      issues.push(
        `${sid}: source position ${ref.line}:${ref.column} disagrees with offset ${ref.offset} ` +
          `(${start.line}:${start.column})`,
      );
    }
    const literal = sid.startsWith("bt") ? `data-bl-svg-target="${sid}"` : `data-bl-sid="${sid}"`;
    const first = injected.html.indexOf(literal);
    const second = first === -1 ? -1 : injected.html.indexOf(literal, first + literal.length);
    if (first === -1) issues.push(`${sid}: injected attribute is absent`);
    else if (second !== -1) issues.push(`${sid}: injected attribute is duplicated`);
  }
  return { ok: issues.length === 0, issues };
}

function isElement(node: Node): node is Element {
  return typeof (node as Element).tagName === "string";
}

function attrsOf(node: Element): Record<string, string> {
  return Object.fromEntries(node.attrs.map((a) => [a.name.toLowerCase(), a.value]));
}

function textOf(node: Node): string {
  if ((node as { nodeName?: string }).nodeName === "#text") {
    return (node as unknown as { value: string }).value;
  }
  return ((node as { childNodes?: Node[] }).childNodes ?? []).map(textOf).join("");
}

/**
 * The identity of a file on a network share, `\\server\share\x` or `file://server/share/x`: null for
 * anything else. No path of this machine leads there. On macOS and Linux the first form is a relative
 * file name, and resolved as one its identity held the folder of the document; the second cannot be
 * resolved at all.
 */
function shareUri(value: string): string | null {
  if (!/^(?:\\\\|file:[\\/]{2})[^\\/]+[\\/]/iu.test(value)) return null;
  try {
    const url = new URL(value.startsWith("\\") ? `file:${value}` : value);
    return url.hostname === "" ? null : url.href;
  } catch {
    return value.replaceAll("\\", "/").replace(/^(?:file:)?/iu, "file:");
  }
}

function uriParts(
  rawValue: string,
  file: string,
  distributionRoot: string,
): Omit<UriRef, "nodeKey" | "requested"> {
  const trimmed = rawValue.trim();
  const absolute = /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(trimmed);
  const share = shareUri(trimmed);
  if (share !== null) {
    return { attribute: "", rawValue: trimmed, resolvedUri: share, scheme: absolute ? "file" : "", origin: absolute ? "file://" : "", insideDistributionRoot: false };
  }
  let scheme = "";
  let origin = "";
  let resolvedUri = trimmed;
  let insideDistributionRoot = false;
  try {
    // `file` is the source document/stylesheet, not decorative metadata: relative references are
    // resolved against its directory. `scheme` deliberately remains the AUTHORED scheme so a
    // portable relative path does not become an artifact/local-uri finding merely because its
    // canonical identity is a file URL during a local run.
    const resolved = resolveDocumentUri(trimmed, file, distributionRoot);
    const url = resolved.url;
    resolvedUri = url.href;
    insideDistributionRoot = resolved.insideDistributionRoot;
    if (absolute) {
      scheme = url.protocol.replace(/:$/u, "");
      origin = url.origin === "null" ? `${scheme}://` : url.origin;
    }
  } catch {
    // The rule still needs the authored value when URL parsing cannot make it canonical.
  }
  return {
    attribute: "",
    rawValue: trimmed,
    resolvedUri,
    scheme,
    origin,
    insideDistributionRoot,
  };
}

/**
 * What a `url()` or `@import` string names, its escapes resolved (CSS Syntax 3, §4.3.7). A Windows path
 * written with single backslashes is kept as written: CSS reads its backslashes as escapes too, so the
 * file is missing, and the path in the source is what the author has to find.
 */
function cssString(written: string): string {
  if (/^\s*(?:[A-Za-z]:|\\\\[^\\/]+)\\(?!\\)/u.test(written)) return written;
  return written.replace(/\\(?:([0-9a-f]{1,6})\s?|\r?\n|([^]))/giu, (_all, hex?: string, char?: string) => {
    if (hex === undefined) return char ?? "";
    const code = Number.parseInt(hex, 16);
    return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
  });
}

function cssUriParts(
  text: string,
  file: string,
  distributionRoot: string,
  attribute: string,
): SourceModel["uriRefs"] {
  const refs: SourceModel["uriRefs"] = [];
  const add = (raw: string): void => {
    const value = cssString(raw).trim();
    if (value.length > 0) refs.push({ ...uriParts(value, file, distributionRoot), attribute });
  };
  // Quoted @import without url(). url(...) imports are covered exactly once by the second loop.
  for (const match of text.matchAll(/@import\s+["']([^"']+)["']/giu)) if (match[1]) add(match[1]);
  for (const match of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'";]+))\s*\)/giu)) {
    add(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return refs;
}

/** Parse identities and type runs from the injected source text, never from paginated clones. */
export function buildSourceModel(
  html: string,
  file: string,
  additionalCss: readonly { origin: string; text: string }[] = [],
  distributionRoot: string = dirname(resolve(file)),
): SourceModel {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const blocks: Record<string, SourceBlockModel> = {};
  const orderedBlocks: OrderedSourceBlockModel[] = [];
  const runs: SourceRunModel[] = [];
  const ids = new Map<string, string>();
  const uriRefs: SourceModel["uriRefs"] = [];
  let scriptBearing = false;
  let elementCount = 0;

  const walk = (
    node: Node,
    ancestors: Element[],
    currentSid: string | null,
    currentSourceBlockIndex: number | null,
    inheritedLang: string,
    nonRenderedTag: string | null = null,
  ): void => {
    if (isElement(node)) {
      elementCount += 1;
      const attrs = attrsOf(node);
      if (attrs.id) ids.set(attrs.id, node.tagName.toLowerCase());
      const sid = attrs["data-bl-sid"] ?? currentSid;
      const lang = attrs.lang ?? inheritedLang;
      if ((node.tagName.toLowerCase() === "script" && isExecutableScript(attrs))
        || Object.keys(attrs).some((name) => /^on[a-z]/u.test(name))) {
        scriptBearing = true;
      }
      const ownSid = attrs["data-bl-sid"] ?? null;
      let ownSourceBlockIndex = currentSourceBlockIndex;
      if (SOURCE_BLOCK_TAGS.has(node.tagName.toLowerCase())) {
        ownSourceBlockIndex = orderedBlocks.length;
        orderedBlocks.push({
          authorId: attrs.id ?? null,
          blockSignature: normaliseSignature(textOf(node)),
          tag: node.tagName.toLowerCase(),
        });
      }
      if (ownSid) {
        blocks[ownSid] = {
          sid: ownSid,
          authorId: attrs.id ?? null,
          blockSignature: normaliseSignature(textOf(node)),
        };
      }
      for (const [attribute, value] of Object.entries(attrs)) {
        if (!URI_ATTRIBUTES.has(attribute)) continue;
        const values = attribute === "srcset"
          ? value.split(",").map((candidate) => candidate.trim().split(/\s+/u)[0] ?? "").filter(Boolean)
          : [value];
        for (const raw of values) uriRefs.push({ ...uriParts(raw, file, distributionRoot), attribute });
      }
      if (attrs.style) uriRefs.push(...cssUriParts(attrs.style, file, distributionRoot, "style"));
      if (node.tagName.toLowerCase() === "style") {
        uriRefs.push(...cssUriParts(textOf(node), file, distributionRoot, "style-sheet"));
      }
      const tag = node.tagName.toLowerCase();
      const ownNonRendered = nonRenderedTag ?? (NON_RENDERED_TEXT_TAGS.has(tag) ? tag : null);
      for (const child of (node as { childNodes?: Node[] }).childNodes ?? []) {
        walk(child, [node, ...ancestors], sid, ownSourceBlockIndex, lang, ownNonRendered);
      }
      return;
    }

    if ((node as { nodeName?: string }).nodeName === "#text" && currentSourceBlockIndex !== null) {
      const text = (node as unknown as { value: string }).value;
      if (text.trim().length > 0) {
        runs.push({
          sid: currentSid,
          sourceBlockIndex: currentSourceBlockIndex,
          text,
          nodeType: "text",
          ancestorTags: ancestors.map((a) => a.tagName.toLowerCase()),
          lang: inheritedLang,
          ...(nonRenderedTag === null
            ? { excluded: false }
            : { excluded: true, excludeReason: `not-rendered:${nonRenderedTag}` }),
        });
      }
    }
    for (const child of (node as { childNodes?: Node[] }).childNodes ?? []) {
      walk(child, ancestors, currentSid, currentSourceBlockIndex, inheritedLang, nonRenderedTag);
    }
  };

  walk(document, [], null, null, "");
  for (const sheet of additionalCss) {
    uriRefs.push(...cssUriParts(sheet.text, sheet.origin, distributionRoot, "style-sheet"));
  }
  const figureDetail = buildFigureIndexDetail(document);
  // parse5 always creates the <html> element; its own `lang`, not an inherited one, is what locale
  // `auto` resolves a document from (src/core/locale.ts).
  const htmlElement = ((document as { childNodes?: Node[] }).childNodes ?? [])
    .find((node): node is Element => isElement(node) && node.tagName.toLowerCase() === "html");
  const htmlLang = htmlElement ? attrsOf(htmlElement).lang ?? null : null;
  return {
    htmlLang,
    blocks, orderedBlocks, runs, ids, uriRefs, scriptBearing, elementCount,
    figureIndex: figureDetail.index,
    figureIndexStructuralComplete: figureDetail.structuralComplete,
    tableIndex: buildTableIndex(document),
  };
}

export interface ControlSignature {
  pages: number;
  geometry: string;
  text: string;
  style: string;
  resources: string;
  /** Every id on the pages: its place, its value, the source id of its element, its tag. Not those of whole footnotes. */
  ids?: [place: string, value: string, sid: string | null, tag: string][];
  /** What the links inside the document name, and the ids Paged.js took from footnotes. */
  targets?: string[];
  takenIds?: string[];
  /** What keeps footnotes of Paged.js from being whole on the pages (src/paginate/footnotes.ts). Absent: none. */
  footnotes?: FootnoteFault[];
  /** Where the numbers of whole footnotes have room. Not compared; the browser is asked for their boxes. */
  markers?: NoteMarker[];
}

export interface ControlComparison {
  equal: boolean;
  changed: (keyof ControlSignature)[];
  /** An id that is not the same in both runs; null for none at that place. */
  changedId?: [injected: string | null, control: string | null];
}

/**
 * The first id that differs between the runs and that somebody can have meant. Chart and accessibility
 * scripts give their parts a random id in every run and use it themselves: that changes nothing a reader
 * sees. It matters where the id stands in the source, where a link of the document leads to it, and where
 * the element had another one in the source; an element without a source id cannot tell, so there a link
 * speaks for it that leads to an id only the source still has, on an element of the same kind. A link to
 * <body>, or to something a script removed, says nothing of the parts of a chart.
 */
function changedId(injected: ControlSignature, control: ControlSignature, source: Pick<SourceModel, "ids" | "blocks">): ControlComparison["changedId"] {
  const values = (run: ControlSignature) => new Map((run.ids ?? []).map(([place, value]) => [place, value]));
  const one = values(injected), two = values(control), elements = new Map((injected.ids ?? []).map(([place, , sid, tag]) => [place, { sid, tag }]));
  const held = new Set([...one.values(), ...two.values(), ...injected.takenIds ?? []]), targets = new Set([...injected.targets ?? [], ...control.targets ?? []]);
  const lost = new Set([...targets].filter((target) => !held.has(target)).map((target) => source.ids.get(target)));
  for (const place of new Set([...one.keys(), ...two.keys()])) {
    const pair = [one.get(place) ?? null, two.get(place) ?? null] as [string | null, string | null];
    if (pair[0] === pair[1]) continue;
    const { sid, tag } = elements.get(place) ?? { sid: null, tag: undefined }, authored = source.blocks[sid ?? ""]?.authorId ?? null;
    if ((sid === null && tag !== undefined && lost.has(tag)) || (authored !== null && authored !== pair[0]) || pair.some((value) => value !== null && (source.ids.has(value) || targets.has(value)))) return pair;
  }
  return undefined;
}

export function compareControlSignatures(
  injected: ControlSignature,
  control: ControlSignature,
  source: Pick<SourceModel, "ids" | "blocks">,
): ControlComparison {
  const keys: (keyof ControlSignature)[] = ["pages", "geometry", "text", "style", "resources"];
  const changed = keys.filter((key) => injected[key] !== control[key]);
  // With other boxes, the same place is another element.
  const id = injected.geometry === control.geometry ? changedId(injected, control, source) : undefined;
  if (id) changed.push("ids");
  if ((injected.footnotes ?? []).join() !== (control.footnotes ?? []).join()) changed.push("footnotes");
  return { equal: changed.length === 0, changed, ...(id ? { changedId: id } : {}) };
}

/** The refusal for two runs that differ, or null. */
export function controlDifference({ equal, changed, changedId: pair }: ControlComparison): InfraEvent | null {
  if (equal) return null;
  const named = (value: string | null) => value === null ? "missing" : JSON.stringify(value.slice(0, 80));
  return {
    kind: "injection-interference",
    detail: `source-id injection changed the §10.5 control quantities: ${changed.join(", ")}` +
      (pair ? `; the id of an element is ${named(pair[0])} in one run and ${named(pair[1])} in the other` : ""),
    measured: { changed },
  };
}

/** Five §10.5 quantities. It deliberately does not depend on injected ids. */
export const CONTROL_SIGNATURE_SOURCE = `(() => {
  const P = window.__blPrimitives;
  const round = (n) => Math.round(n * 100) / 100;
  const pages = P.all(document, ".pagedjs_page");
  const geometry = [];
  const styles = [];
  const texts = [];
  const resourceUris = new Set();
  const footnotes = (${FOOTNOTE_PAIRS_SOURCE})(P);
  // The set of addresses alone would not stop a script that hands the same ones round between the runs.
  // So every address counts at its own element as well.
  const placed = [], ids = [], targets = new Set();
  // An id that Paged.js drew for a footnote: either the note is whole and has a name, or it is refused on its own.
  const drawn = new Set(P.footnotes().filter((note) => note.drawn).map((note) => "note-" + note.ref));
  let place = "";
  const sourceBase = location.origin + "/source.html";
  const addResource = (raw, base = sourceBase) => {
    const value = (raw || "").trim();
    if (!value) return;
    let uri = value;
    try { uri = new URL(value, base).href; } catch (_) {}
    resourceUris.add(uri);
    if (place) placed.push([place, uri]);
  };
  const addCssResources = (css, base) => {
    for (const match of css.matchAll(/url\\(\\s*(?:"([^"]*)"|'([^']*)'|([^\\s)'";]+))\\s*\\)/giu)) {
      addResource(match[1] || match[2] || match[3] || "", base);
    }
  };
  for (const page of pages) {
    texts.push(P.text(page).replace(/\\s+/g, " ").trim());
    for (const el of P.all(page, "*")) {
      const b = P.rect(el);
      const s = P.style(el, null);
      geometry.push([el.tagName, round(b.x), round(b.y), round(b.width), round(b.height)].join(":"));
      styles.push([el.tagName, s.display, s.position, s.fontFamily, s.fontSize, s.lineHeight,
        s.fontWeight, s.color, s.backgroundColor, s.textDecorationLine,
        s.breakBefore, s.breakAfter, s.breakInside, s.writingMode].join(":"));
      for (const attribute of ["href", "src", "poster", "data", "xlink:href"]) {
        place = geometry.length + " " + attribute + " ";
        if (attribute === "href" && footnotes.calls.has(el)) { placed.push([place + footnotes.names.get(el)]); continue; }
        const value = P.attr(el, attribute); if (value) addResource(value);
        if (value && attribute === "href" && el.tagName === "A" && value[0] === "#") { try { targets.add(decodeURIComponent(value.slice(1))); } catch (_) { targets.add(value.slice(1)); } }
      }
      place = geometry.length + " in ";
      const srcset = P.attr(el, "srcset");
      if (srcset) for (const candidate of srcset.split(",")) addResource(candidate.trim().split(/\\s+/u)[0] || "");
      const inlineStyle = P.attr(el, "style"); if (inlineStyle) addCssResources(inlineStyle, sourceBase);
      for (const attribute of ["id", "data-id"]) {
        const value = P.attr(el, attribute), name = attribute === "id" && footnotes.names.get(el);
        if (name) placed.push([geometry.length + " id " + name]);
        else if (value && !drawn.has(value)) ids.push([geometry.length + " " + attribute, value, P.attr(el, "data-bl-sid"), el.tagName.toLowerCase()]);
      }
    }
  }
  place = "";
  const sheets = P.styleSheets();
  const visitRules = (rules, base) => {
    for (const rule of rules) {
      addCssResources(P.ruleCssText(rule) || "", base);
      try { const nested = P.nestedRules(rule); if (nested.length) visitRules(nested, base); } catch (_) {}
    }
  };
  for (const sheet of sheets) {
    const base = P.sheetHref(sheet) || sourceBase;
    try { visitRules(P.sheetRules(sheet), base); } catch (_) { resourceUris.add("unreadable-css:" + base); }
  }
  // An element names its address by number: a picture written into the document can be large and stand on every page.
  const addresses = [...resourceUris].sort(), rank = new Map(addresses.map((uri, at) => [uri, at]));
  const resources = addresses.concat(placed.map(([at, uri]) => uri === undefined ? at : at + rank.get(uri))).join(";");
  return { pages: pages.length, geometry: geometry.join(";"), text: texts.join("\\n"),
    style: styles.join(";"), resources, ids, targets: [...targets], takenIds: P.footnotes().map((note) => note.id).filter(Boolean),
    footnotes: footnotes.faults, markers: footnotes.markers };
})()`;

interface RawBlock extends Omit<BlockRecord, "authorId" | "blockSignature" | "fragmentIndex" | "fragmentCount"> {
  sourceOrder: number;
  sourceIdentity: string;
  plainText: string;
  /**
   * The fragment's own text (not that of a nested source block) in document order, in pieces
   * marked printed or not: a text node is printed when it has a laid-out box under a shown parent
   * (visibility and opacity), or when it lies under the hidden in-flow original of a running
   * element. `display: none` text is listed as not printed, so that every source run has a place.
   * Absent on raw snapshots written before the field existed, which then count all of their text
   * as printed, as before.
   */
  printSegments?: { text: string; printed: boolean; /** Text of an inline footnote, at its call: which entry of `RawSnapshot.footnotes`. */ footnote?: number }[];
}

/**
 * An SVG as the browser hands it over: measurements plus the raw material for identity. The keys
 * are computed in Node for the same reason block keys are — `svgRootKey` hashes canonicalised
 * markup, and hashing belongs on this side of the boundary, not in a string evaluated inside the
 * document under test.
 */
interface RawSvgText extends Omit<SvgTextTarget, "targetKey" | "svgTextKey" | "ink"> {
  /** The `<text>`'s own `id`, or null. */
  sourceIdentity: string | null;
  /** Its text content, normalised and hashed in Node when there is no id. */
  signature: string;
}

interface RawSvg extends Omit<SvgRecord, "sourceKey" | "texts"> {
  /** The SVG root's own `id`, or null. */
  sourceIdentity: string | null;
  /** Canonicalised and hashed in Node; the paginator's `data-ref` nonce is stripped there. */
  outerHtml: string;
  texts: RawSvgText[];
}

export interface RawSnapshot {
  pages: Omit<PageRecord, "incomingBreakCause" | "outgoingBreakCause" | "firstSemanticBlockKey">[];
  blocks: RawBlock[];
  footnotes?: InlineFootnotePart[];
  textLines: TextLine[];
  svg: RawSvg[];
  requestedUrls: string[];
  fontFamilies: string[];
  figureBodies?: { sid: string; tag: string; authorId: string | null; value: string; page: number; box: BlockRecord["box"]; visible: boolean; nonRendered?: boolean }[];
  tables?: (import("../core/types.ts").TableFragment & { sid: string | null })[];
  control: ControlSignature;
}

/**
 * The most potentially painted text targets one inline SVG may contribute before the whole SVG
 * is declined as `env/svg-too-many-text-targets`. A separate raw-DOM ceiling bounds the cheaper
 * classification pass without letting uninstantiated definitions consume this limit.
 *
 * This is a capacity limit, not a judgement: every target costs a `getBBox()` and a
 * `getScreenCTM()` inside the page, and a generated chart with tens of thousands of labels would
 * make the collection itself the slowest part of the run. The number is chosen, and it is chosen
 * far above real documents — the largest figure in the corpus this was measured against carries
 * 49. Exceeding it produces a decline, never silence.
 */
const SVG_TEXT_TARGET_CAP = 500;
const SVG_TEXT_RAW_TARGET_CAP = 5_000;

/**
 * Read the paginated tree through the pristine primitives. Inline SVG text targets are measured
 * geometrically — `getBBox()` normalised through `getScreenCTM()`, all four corners — because
 * `svg/text-overflows-viewport` needs boxes and nothing else. The SVG ink passes belong to M3 and
 * are not collected; the two ink rules decline for that reason and say so.
 */
export const SNAPSHOT_SOURCE = `(() => {
  const P = window.__blPrimitives;
  const SOURCE_BLOCK_SELECTOR = "[data-bl-sid],address[data-ref],article[data-ref],aside[data-ref],blockquote[data-ref],caption[data-ref],dd[data-ref],details[data-ref],div[data-ref],dl[data-ref],dt[data-ref],fieldset[data-ref],figcaption[data-ref],figure[data-ref],footer[data-ref],form[data-ref],h1[data-ref],h2[data-ref],h3[data-ref],h4[data-ref],h5[data-ref],h6[data-ref],header[data-ref],hgroup[data-ref],hr[data-ref],li[data-ref],main[data-ref],nav[data-ref],ol[data-ref],p[data-ref],pre[data-ref],section[data-ref],summary[data-ref],table[data-ref],tbody[data-ref],td[data-ref],tfoot[data-ref],th[data-ref],thead[data-ref],tr[data-ref],ul[data-ref]";
  const round = (n) => Math.round(n * 100) / 100;
  const box = (el) => { const b = P.rect(el); return { x: round(b.x), y: round(b.y), width: round(b.width), height: round(b.height) }; };
  const number = (value, fallback) => { const n = parseFloat(value); return Number.isFinite(n) ? n : fallback; };
  const nonzeroLength = (value) => Math.abs(number(value, 0)) > 0.001;
  const effect = (value) => !!value && value !== "none" && !P.startsWith(value, "none ");
  const transparentPaint = (value) => value === "transparent"
    || /^rgba\\([^)]*,\\s*0(?:\\.0+)?\\s*\\)$/u.test(value)
    || /\\/\\s*0(?:\\.0+)?%?\\s*\\)$/u.test(value);
  const visiblePaint = (value, opacity) => value !== "none"
    && number(opacity, 1) > 0 && !transparentPaint(value);
  // A non-zero stroke, however thin, can cross a viewport edge. An unparseable computed width
  // must remain a candidate so that the strict bound below can decline it instead of hiding it.
  const strokePainted = (style) => {
    const width = Number.parseFloat(style.strokeWidth);
    return visiblePaint(style.stroke, style.strokeOpacity) && (!Number.isFinite(width) || width > 0);
  };
  const transformedGeometry = (style) => effect(style.transform)
    || effect(style.rotate) || effect(style.scale) || effect(style.translate)
    || effect(style.perspective) || effect(style.offsetPath);
  const referencedTextTargets = (referenced, seen, depth) => {
    let count = P.all(referenced, "text").length
      + (P.closest(referenced, "text") === referenced ? 1 : 0);
    const nestedUses = P.all(referenced, "use");
    if (depth >= 16) return count + (nestedUses.length > 0 ? 1 : 0);
    for (const nestedUse of nestedUses) {
      const href = P.attr(nestedUse, "href") || P.attr(nestedUse, "xlink:href") || "";
      if (!P.startsWith(href, "#") || href.length <= 1) { count += 1; continue; }
      const id = href.slice(1);
      let repeated = false;
      for (const prior of seen) if (prior === id) { repeated = true; break; }
      if (repeated) { count += 1; continue; }
      const target = P.byId(id);
      count += target ? referencedTextTargets(target, [...seen, id], depth + 1) : 1;
    }
    return count;
  };
  const pagesEls = P.all(document, ".pagedjs_page");
  // FLOW MEMBERSHIP. A source block is part of the flow if and only if it lies inside its page's
  // content area, the .pagedjs_area child of the page box: the page content and the footnote
  // area. Everything else in a page box is a copy. Paged.js implements position: running(...) by
  // deep-cloning the element into the margin box of EVERY page, and position: fixed by cloning it
  // into every page box; both clones keep the injected source id and the paginator's data-ref.
  // Querying the whole page counted each clone as one more fragment of its source block. Measured
  // on 2026-09-24 (Paged.js 0.4.3) on a six-page document: a one-line running title became seven
  // "fragments", which produced ten false widow and orphan warnings and anchored every page to
  // the title. The running element's in-flow original (display: none, no box) stays in the page
  // content and is kept.
  //
  // It is an INCLUSION test on the page structure, not an exclusion test on a class name, and
  // that direction is chosen: an author element that happens to carry a margin-box class does not
  // leave the flow, so no document can hide content from measurement by naming it. What the test
  // cannot prevent is author markup inside a margin box that itself reproduces the page structure;
  // that only brings back the old whole-page behaviour for that element, never a silent exclusion.
  const PAGE_AREA_SELECTOR = ${JSON.stringify(PAGE_AREA_SELECTOR)};
  const FOOTNOTE_AREA_SELECTOR = ${JSON.stringify(FOOTNOTE_AREA_SELECTOR)};
  const FOOTNOTE_NOTE_SELECTOR = ${JSON.stringify(FOOTNOTE_NOTE_SELECTOR)};
  const inFlow = (el) => P.closest(el, PAGE_AREA_SELECTOR) !== null;
  // Without an area on a page, every block on it would be excluded and the rules would judge an
  // empty document: a clean result about nothing. That is refused, never measured.
  for (let index = 0; index < pagesEls.length; index += 1) {
    if (P.all(pagesEls[index], PAGE_AREA_SELECTOR).length === 0) {
      throw new Error("breaklint: page " + (index + 1) + " has no Paged.js content area (" + PAGE_AREA_SELECTOR +
        "), so its flow content cannot be told apart from margin-box content");
    }
  }
  // Margin-box copies per source id: the clones Paged.js prints of a position: running(...)
  // element. They are not flow (see above), but that they exist is a fact about the in-flow
  // original, which Paged.js hides with display: none: without the count, a running element's
  // original cannot be told from an element the author hid. Only margin boxes count, never a
  // margin-box class inside the page area.
  const marginCopiesBySid = {};
  for (const page of pagesEls) for (const el of P.all(page, ".pagedjs_margin [data-bl-sid]")) {
    if (inFlow(el)) continue;
    const sid = P.attr(el, "data-bl-sid");
    if (sid) marginCopiesBySid[sid] = (marginCopiesBySid[sid] || 0) + 1;
  }
  // The same copies by the paginator's own mark, data-ref, which Paged.js puts on EVERY element and
  // a clone keeps: a running element that is no source block (a <span> inside a heading) and every
  // running element under --no-source-map carry no source id, so only data-ref ties the margin copy
  // to its hidden in-flow original. Text under such an original is printed — in the margins.
  const marginRefs = new Set();
  for (const page of pagesEls) for (const el of P.all(page, ".pagedjs_margin [data-ref]")) {
    if (!inFlow(el)) marginRefs.add(P.attr(el, "data-ref"));
  }
  const runningCache = new Map();
  const printsInMargin = (el) => {
    if (!el || P.nodeType(el) !== 1) return false;
    if (runningCache.has(el)) return runningCache.get(el);
    const ref = P.attr(el, "data-ref");
    const value = (ref !== null && marginRefs.has(ref)) || printsInMargin(P.parent(el));
    runningCache.set(el, value);
    return value;
  };
  const fragments = [];
  const bySidCount = {};
  for (const page of pagesEls) for (const el of P.all(page, SOURCE_BLOCK_SELECTOR)) {
    if (!inFlow(el)) continue;
    const sid = P.attr(el, "data-bl-sid");
    const sourceIdentity = sid || ("ref:" + (P.attr(el, "data-ref") || String(fragments.length)));
    bySidCount[sourceIdentity] = (bySidCount[sourceIdentity] || 0) + 1;
    fragments.push({ page, el, sid, sourceIdentity });
  }
  const seenBySid = {};
  const lineBaseBySid = {};
  const blocks = [];
  const textLines = [];
  const fonts = new Set();
  // The text nodes under an element that can have a box: a display: none subtree has none, and
  // neither has a script or a style sheet. Visibility is NOT decided here, because it inherits and
  // can be overridden: p { visibility: hidden } span { visibility: visible } prints the span, and
  // skipping the hidden paragraph's subtree lost it. Each caller asks shown() of a node's parent.
  const textNodes = (root) => {
    const out = [];
    const visit = (node) => {
      for (const child of P.children(node)) {
        if (child.nodeType === 3) { if ((P.text(child) || "").trim()) out.push(child); continue; }
        if (child.nodeType === 1 && !/^(SCRIPT|STYLE)$/u.test(child.tagName)) {
          if (P.style(child, null).display === "none") continue;
          visit(child);
        }
      }
    };
    visit(root);
    return out;
  };
  // Whether an element's own text and paint can be seen: its computed visibility (inherited, so a
  // visible child of a hidden parent is shown) and no opacity: 0 on it or on an ancestor (opacity
  // is not inherited, so the ancestors are asked; memoised per element).
  const fadedCache = new Map();
  const faded = (el) => {
    if (!el || P.nodeType(el) !== 1) return false;
    if (fadedCache.has(el)) return fadedCache.get(el);
    const value = number(P.style(el, null).opacity, 1) <= 0 || faded(P.parent(el));
    fadedCache.set(el, value);
    return value;
  };
  // Whether an element strictly between a text node and the block it is measured for has
  // visibility: hidden or collapse.
  const hiddenBetween = (node, el) => {
    for (let at = P.parent(node); at && at !== el && P.nodeType(at) === 1; at = P.parent(at)) {
      const visibility = P.style(at, null).visibility;
      if (visibility === "hidden" || visibility === "collapse") return true;
    }
    return false;
  };
  const shown = (el) => {
    if (!el || P.nodeType(el) !== 1) return false;
    const st = P.style(el, null);
    return st.visibility !== "hidden" && st.visibility !== "collapse" && !faded(el);
  };
  // The natural space of a block: the advance of one U+0020 in its own computed font, plus its
  // letter-spacing, scaled by its effective CSS zoom. It used to be read from the block's FIRST
  // rendered whitespace, and neither kind of rendered space is natural: in a justified line every
  // space is stretched, which hid wide gaps, and a space at a line end is collapsed — 0.02 px
  // measured on patched Chromium 141 — which turned an ordinary justified gap into "540.50x the
  // natural space".
  //
  // TWO SOURCES, in this order:
  //   1. the font's own advance from the captured canvas measurement (P.spaceAdvance), where a
  //      canvas font can reproduce the element's font: a keyword font-stretch, no
  //      font-size-adjust, caps that are normal or small-caps (all-small-caps and the other
  //      synthesised caps shrink the space with the letters), variation settings that are normal or
  //      only restate the computed weight, and a font that is loaded. The canvas knows nothing of
  //      zoom: computed font sizes are unzoomed while every rendered box is zoomed, so the advance
  //      is multiplied by the product of the element's and its ancestors' zoom;
  //   2. otherwise the rendered layout itself, pooled over the document by layout key (font, caps,
  //      letter-spacing, word-spacing, variation settings, size-adjust, kerning, zoom): a gap
  //      between two consecutive words of one text node, separated by collapsible whitespace only,
  //      whose parent element has the block's layout key, on the last line of the last fragment of
  //      a justified block that is its own block container, has no nested source block, and whose
  //      text-align-last does not justify that line. The median, provided every sample lies within
  //      0.1 px or 3 % of it (whichever is larger); rendered gaps are already zoomed.
  // 0 when neither exists, or the samples disagree; the rule then declines the block
  // (env/invalid-measurement) instead of dividing by a guess, as it used to (a third of the font
  // size).
  const STRETCH_KEYWORDS = { "50%": "ultra-condensed", "62.5%": "extra-condensed", "75%": "condensed",
    "87.5%": "semi-condensed", "100%": "normal", "112.5%": "semi-expanded", "125%": "expanded",
    "150%": "extra-expanded", "200%": "ultra-expanded" };
  const zoomCache = new Map();
  const effectiveZoom = (el) => {
    if (!el || P.nodeType(el) !== 1) return 1;
    if (!zoomCache.has(el)) zoomCache.set(el, number(P.style(el, null).zoom, 1) * effectiveZoom(P.parent(el)));
    return zoomCache.get(el);
  };
  // Variation settings a canvas reproduces: none, or only "wght" at the computed weight, which
  // says nothing the weight did not say. Any other axis (opsz, wdth, a custom one) or another
  // weight may or may not exist in the font, and whether it does cannot be asked.
  const variationReproducible = (settings, weight) => {
    const value = (settings || "normal").trim();
    if (value === "normal") return true;
    const axes = value.split(",").map((part) => part.trim());
    return axes.every((axis) => {
      const match = /^["']wght["']\\s+(-?[\\d.]+)$/u.exec(axis);
      return match !== null && Number(match[1]) === number(weight, NaN);
    });
  };
  const spaceFacts = (s, el, size) => {
    const stretch = STRETCH_KEYWORDS[s.fontStretch || "100%"] || null;
    const caps = s.fontVariantCaps || "normal";
    const letterSpacing = !s.letterSpacing || s.letterSpacing === "normal" ? "0px" : s.letterSpacing;
    const zoom = effectiveZoom(el);
    const font = [s.fontStyle || "normal", caps === "small-caps" ? "small-caps" : "normal",
      s.fontWeight || "400", stretch || (s.fontStretch || ""), size || s.fontSize, s.fontFamily].join(" ");
    // Every value that decides a rendered space, for pooling layout samples: two blocks share a
    // natural space only if all of it agrees.
    const layoutKey = [font, caps, letterSpacing, s.wordSpacing || "normal", s.fontVariationSettings || "normal",
      s.fontSizeAdjust || "none", s.fontKerning || "auto", String(zoom)].join("|");
    const canvas = stretch !== null && (caps === "normal" || caps === "small-caps")
      && (s.fontSizeAdjust || "none") === "none" && variationReproducible(s.fontVariationSettings, s.fontWeight);
    return { font, letterSpacing, zoom, layoutKey, canvas };
  };
  const canvasCache = {};
  const canvasSpace = (facts) => {
    // Every cache key contains "|", and every STRETCH_KEYWORDS key "%", so no inherited property
    // can answer a lookup.
    const key = facts.font + "|" + facts.letterSpacing;
    if (canvasCache[key] === undefined) {
      const advance = P.spaceAdvance(facts.font, facts.letterSpacing);
      canvasCache[key] = advance === null ? 0 : advance;
    }
    return canvasCache[key] > 0 ? round(canvasCache[key] * facts.zoom) : 0;
  };
  const layoutSamples = {};
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  // The nearest ancestor that is a block container (not display: contents, not inline): its
  // text-align decides whether the lines of a display: contents or inline record are justified.
  const containerStyle = (el, s) => {
    if (s.display !== "contents" && s.display !== "inline") return s;
    for (let at = P.parent(el); at && P.nodeType(at) === 1; at = P.parent(at)) {
      const style = P.style(at, null);
      if (style.display !== "contents" && style.display !== "inline") return style;
    }
    return s;
  };
  // The BLOCK CONTAINER whose own run of lines a text node's line belongs to: its nearest ancestor
  // that is either a recorded source block that is a block container (not display: contents or
  // inline), or an element the snapshot does not record that sits in the flow as a block (a custom
  // element, a <span style="display: block">). A line is a record's own (TextLine.ownText) when
  // some text on it has that record as its container — the fact the fragmentation rules need,
  // recorded here because a line box shared with floats on both sides cannot be told from theirs
  // by geometry. An unrecorded float, positioned box or atomic inline (inline-block, inline-flex,
  // inline-grid, inline-table) is transparent: its text is in the run of the container around it,
  // and so is the text of any block INSIDE an unrecorded atomic inline — the children of an
  // inline-flex or inline-grid are blockified, and taking the first one as the container made a
  // flex badge's line nobody's own. An unrecorded in-flow block outside any atomic inline owns its
  // text: its splits are not judged, and no record is judged on its lines.
  const ATOMIC_INLINE_DISPLAY = /^inline-(block|flex|grid|table)$/u;
  const containerOf = (node) => {
    // The nearest unrecorded in-flow block seen since the last atomic inline on the way up.
    let pending = null;
    for (let at = P.parent(node); at && P.nodeType(at) === 1; at = P.parent(at)) {
      const style = P.style(at, null);
      const display = style.display;
      if (display === "contents" || display === "inline") continue;
      if (P.closest(at, SOURCE_BLOCK_SELECTOR) === at) return pending || at;
      if (ATOMIC_INLINE_DISPLAY.test(display)) { pending = null; continue; }
      const inFlowBlock = !/^inline/u.test(display) && (style.float || style.cssFloat || "none") === "none"
        && style.position !== "absolute" && style.position !== "fixed";
      if (inFlowBlock && pending === null) pending = at;
    }
    return pending;
  };
  // Whether a text node sits under an absolutely or fixed positioned element inside the record
  // (TextLine.outOfFlow): such text lies where the author put it, not in the record's run of lines,
  // so Paged.js never lays it into an overflow column on its own — a visually-hidden label at
  // left: -10000px, an off-canvas toast. The record itself being positioned does not count: its
  // lines are its own flow.
  const outOfFlowWithin = (node, el) => {
    for (let at = P.parent(node); at && at !== el && P.nodeType(at) === 1; at = P.parent(at)) {
      const position = P.style(at, null).position;
      if (position === "absolute" || position === "fixed") return true;
    }
    return false;
  };
  // Whether a text node stands beside the record's lines rather than in them: under a float or a
  // positioned element inside the record.
  const besideLines = (node, el) => {
    for (let at = P.parent(node); at && at !== el && P.nodeType(at) === 1; at = P.parent(at)) {
      const style = P.style(at, null);
      if ((style.float || style.cssFloat || "none") !== "none" || style.position === "absolute" || style.position === "fixed") return true;
    }
    return false;
  };
  // AUTHOR CLIPPING (TextLine.clipped, BlockRecord.clipped, SvgRecord.clipped). What lies entirely
  // outside the clip region of the elements that clip it — inside the page's content area, never
  // Paged.js's own page boxes around it — is not painted because its author clipped it: a carousel
  // card beyond the right edge of an overflow: hidden track or outside a clip-path window, a 1 px
  // visually-hidden wrapper. Paged.js's overflow column is clipped by the sheet, outside the content
  // area, and a clipping element Paged.js fragmented into that column has a box spanning both
  // columns (the browser's bounding box of its fragments), so its content there is never taken for
  // clipped. The clip region of an element, measured (Chrome, re-audit seven):
  //   - overflow-x / overflow-y other than visible clip THAT AXIS to the padding box; the other
  //     axis stays unbounded (hidden, auto and scroll compute a visible other axis to auto, so only
  //     clip leaves one axis open: overflow-y: clip clipped both axes before);
  //   - clip-path inset() — what xywh() and rect() compute to as well — clips to its window, its
  //     offsets in px, % of the reference box or calc() of the two, the reference box the border box
  //     unless the value names padding-box, content-box or margin-box; a rounded corner is ignored;
  //     a bare box keyword clips to that box; a polygon() whose points form an axis-aligned
  //     rectangle clips to it. The whole box of a track clipped to a window took a card outside
  //     the window but inside the box for content Paged.js lost: exit 4 on a clean report;
  //   - clip: rect() clips to its rectangle, auto edges at the border box;
  //   - paint containment clips to the padding box.
  // Any other clip-path (circle(), ellipse(), another polygon(), path(), url()) or a clip-path on a
  // transformed element cannot be computed here: it clips EVERYTHING under the element. Nothing
  // painted under it is then taken for lost content (fail toward silence: what it shows cannot be
  // told).
  // CONTAINING BLOCKS. clip-path and paint containment clip every descendant. Overflow and clip
  // clip only what their containing-block chain passes through: an absolutely positioned element
  // escapes the overflow of every ancestor below its containing block (the nearest ancestor that
  // is positioned, transformed, filtered or contains layout or paint, content-visibility: auto or
  // hidden included), a fixed one of every ancestor below one that is transformed, filtered or
  // contains layout or paint (CSS 2 §11.1.1).
  // An escaped note beside the page was recorded as clipped and excluded instead of declined.
  // A property this misses that makes a containing block leaves the element escaped: excluded as
  // positioned when its in-flow anchor printed whole, declined otherwise, never claimed lost
  // (src/rules/placement.ts, POSITIONED OFF THE PAGE).
  // The region is a rectangle { x, y, right, bottom }, an unbounded axis at ±Infinity; null when
  // nothing clips; an empty one clips everything.
  const NO_REGION = { x: 0, y: 0, right: 0, bottom: 0 };
  const intersect = (a, b) => a === null ? b : b === null ? a : { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y),
    right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  const overflowClips = (value) => !!value && value !== "visible";
  // content-visibility: auto or hidden gives the element layout and paint containment (CSS
  // Containment 2 §4) without showing in its computed contain: a card with content-visibility: auto
  // contains and clips the popover its author set beside it; missed, the escaped popover was
  // declined and an ordinary document ended with exit 4 (hunt nine).
  const containsByVisibility = (style) => /^(auto|hidden)$/u.test(style.contentVisibility || "");
  const containsPaint = (style) => /paint|strict|content/u.test(style.contain || "") || containsByVisibility(style);
  // Whether an element clips its content at all (any axis, clip-path, clip or paint containment).
  const clipsContent = (style) => overflowClips(style.overflowX) || overflowClips(style.overflowY)
    || effect(style.clipPath)
    || ((style.position === "absolute" || style.position === "fixed") && !!style.clip && style.clip !== "auto")
    || containsPaint(style);
  const containsFixed = (style) => effect(style.transform) || effect(style.translate) || effect(style.rotate)
    || effect(style.scale) || effect(style.perspective) || effect(style.filter) || effect(style.backdropFilter)
    || /layout|paint|strict|content/u.test(style.contain || "") || containsByVisibility(style)
    || /transform|perspective|filter/u.test(style.willChange || "")
    || (!!style.containerType && style.containerType !== "normal");
  const containsAbsolute = (style) => (!!style.position && style.position !== "static") || containsFixed(style);
  const modeOf = (style) => style.position === "absolute" ? "absolute" : style.position === "fixed" ? "fixed" : "flow";
  // Splits a CSS value at top-level spaces (or commas), keeping calc(...) whole.
  const splitTopLevel = (text, comma) => {
    const out = [];
    let depth = 0, current = "";
    for (const ch of text) {
      if (ch === "(") depth += 1;
      if (ch === ")") depth -= 1;
      if (depth === 0 && (ch === " " || (comma && ch === ","))) { if (current) out.push(current); current = ""; continue; }
      current += ch;
    }
    if (current) out.push(current);
    return out;
  };
  // A computed length: px, a percentage of basis, or calc() of terms that are; null otherwise.
  const resolveLength = (token, basis) => {
    const term = (t) => {
      if (/^-?[0-9.]+(e[-+]?[0-9]+)?px$/u.test(t)) return parseFloat(t);
      if (/^-?[0-9.]+(e[-+]?[0-9]+)?%$/u.test(t)) return parseFloat(t) / 100 * basis;
      if (t === "0") return 0;
      return null;
    };
    if (P.startsWith(token, "calc(") && token.endsWith(")")) {
      const parts = splitTopLevel(token.slice(5, -1), false);
      let sum = 0, sign = 1;
      for (let i = 0; i < parts.length; i += 1) {
        if (i % 2 === 1) { if (parts[i] === "+") sign = 1; else if (parts[i] === "-") sign = -1; else return null; continue; }
        const value = term(parts[i]);
        if (value === null) return null;
        sum += sign * value;
      }
      return parts.length % 2 === 1 ? sum : null;
    }
    return term(token);
  };
  // The reference box of a clip-path: the border box, or the box its keyword names.
  const referenceBox = (b, style, keyword) => {
    const side = (name) => number(style[name], 0);
    const border = { x: b.x, y: b.y, right: b.x + b.width, bottom: b.y + b.height };
    if (keyword === "" || keyword === "border-box" || keyword === "fill-box" || keyword === "stroke-box" || keyword === "view-box") return border;
    if (keyword === "margin-box") return { x: border.x - side("marginLeft"), y: border.y - side("marginTop"),
      right: border.right + side("marginRight"), bottom: border.bottom + side("marginBottom") };
    const padding = { x: border.x + side("borderLeftWidth"), y: border.y + side("borderTopWidth"),
      right: border.right - side("borderRightWidth"), bottom: border.bottom - side("borderBottomWidth") };
    if (keyword === "padding-box") return padding;
    if (keyword === "content-box") return { x: padding.x + side("paddingLeft"), y: padding.y + side("paddingTop"),
      right: padding.right - side("paddingRight"), bottom: padding.bottom - side("paddingBottom") };
    return null;
  };
  const BOX_KEYWORDS = ["border-box", "padding-box", "content-box", "margin-box", "fill-box", "stroke-box", "view-box"];
  // The clip region of a clip-path, or NO_REGION when it cannot be computed (clips everything).
  const clipPathRegion = (el, style) => {
    const value = String(style.clipPath).trim();
    if (effect(style.transform) || effect(style.translate) || effect(style.rotate) || effect(style.scale)) return NO_REGION;
    const b = P.rect(el);
    if (BOX_KEYWORDS.includes(value)) return referenceBox(b, style, value) || NO_REGION;
    const open = value.indexOf("(");
    if (open < 0) return NO_REGION;
    const name = value.slice(0, open);
    let depth = 0, close = -1;
    for (let i = open; i < value.length; i += 1) {
      if (value[i] === "(") depth += 1;
      if (value[i] === ")") { depth -= 1; if (depth === 0) { close = i; break; } }
    }
    if (close < 0) return NO_REGION;
    const keyword = value.slice(close + 1).trim();
    const ref = referenceBox(b, style, keyword);
    if (ref === null) return NO_REGION;
    const width = ref.right - ref.x, height = ref.bottom - ref.y;
    const inner = value.slice(open + 1, close);
    if (name === "inset") {
      const tokens = splitTopLevel(inner, false);
      const at = tokens.indexOf("round");
      const offsets = at < 0 ? tokens : tokens.slice(0, at);
      if (offsets.length < 1 || offsets.length > 4) return NO_REGION;
      const [t, r = t, bt = t, l = r] = offsets;
      const top = resolveLength(t, height), right = resolveLength(r, width), bottom = resolveLength(bt, height), left = resolveLength(l, width);
      if (top === null || right === null || bottom === null || left === null) return NO_REGION;
      return { x: ref.x + left, y: ref.y + top, right: ref.right - right, bottom: ref.bottom - bottom };
    }
    if (name === "polygon") {
      const points = splitTopLevel(inner, true).map((part) => part.trim()).filter(Boolean);
      if (points[0] === "nonzero" || points[0] === "evenodd") points.shift();
      const xy = [];
      for (let i = 0; i + 1 < points.length; i += 2) {
        const px = resolveLength(points[i], width), py = resolveLength(points[i + 1], height);
        if (px === null || py === null) return NO_REGION;
        xy.push([ref.x + px, ref.y + py]);
      }
      if (xy.length * 2 !== points.length || xy.length < 3) return NO_REGION;
      const xs = [...new Set(xy.map((p) => p[0]))], ys = [...new Set(xy.map((p) => p[1]))];
      // Only an axis-aligned rectangle is computed: every edge horizontal or vertical, two x and two y.
      const aligned = xy.every((p, i) => { const q = xy[(i + 1) % xy.length]; return p[0] === q[0] || p[1] === q[1]; });
      if (xs.length !== 2 || ys.length !== 2 || !aligned) return NO_REGION;
      return { x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
    }
    return NO_REGION;
  };
  // The region of a clip: rect(top, right, bottom, left) from the border box's top-left corner.
  const clipPropertyRegion = (el, style) => {
    const value = String(style.clip).trim();
    if (!P.startsWith(value, "rect(") || !value.endsWith(")")) return NO_REGION;
    const parts = splitTopLevel(value.slice(5, -1), true).map((part) => part.trim()).filter(Boolean);
    const b = P.rect(el);
    if (parts.length !== 4) return NO_REGION;
    const at = (token, fallback) => token === "auto" ? fallback : resolveLength(token, 0);
    const top = at(parts[0], 0), right = at(parts[1], b.width), bottom = at(parts[2], b.height), left = at(parts[3], 0);
    if (top === null || right === null || bottom === null || left === null) return NO_REGION;
    return { x: b.x + left, y: b.y + top, right: b.x + right, bottom: b.y + bottom };
  };
  // What an element clips of a box that reaches it in the given mode: whether the element contains
  // that box (the containing-block chain passes through it) decides whether its overflow and clip
  // apply; its clip-path and paint containment apply either way.
  const ownClip = (el, style, contained) => {
    let region = null;
    if (contained) {
      const clipX = overflowClips(style.overflowX), clipY = overflowClips(style.overflowY);
      if (clipX || clipY) {
        const pad = referenceBox(P.rect(el), style, "padding-box");
        region = intersect(region, { x: clipX ? pad.x : -Infinity, right: clipX ? pad.right : Infinity,
          y: clipY ? pad.y : -Infinity, bottom: clipY ? pad.bottom : Infinity });
      }
      if ((style.position === "absolute" || style.position === "fixed") && !!style.clip && style.clip !== "auto") {
        region = intersect(region, clipPropertyRegion(el, style));
      }
    }
    if (effect(style.clipPath)) region = intersect(region, clipPathRegion(el, style));
    if (containsPaint(style)) region = intersect(region, referenceBox(P.rect(el), style, "padding-box"));
    return region;
  };
  // The clip region of every clipping element from el up to the content area, for a box that
  // reaches el in mode "flow" (in el's flow: el contains it), "absolute" or "fixed" (positioned, its
  // containing block not reached yet).
  const clipMemo = new Map();
  const clipAbove = (el, mode) => {
    if (!el || P.nodeType(el) !== 1) return null;
    const area = P.closest(el, PAGE_AREA_SELECTOR);
    if (area === null || area === el) return null;
    let memo = clipMemo.get(el);
    if (!memo) { memo = {}; clipMemo.set(el, memo); }
    if (Object.prototype.hasOwnProperty.call(memo, mode)) return memo[mode];
    const style = P.style(el, null);
    const contained = mode === "flow" || (mode === "absolute" ? containsAbsolute(style) : containsFixed(style));
    const region = intersect(ownClip(el, style, contained), clipAbove(P.parent(el), contained ? modeOf(style) : mode));
    memo[mode] = region;
    return region;
  };
  // The clip region of a text node (in its parent's flow) and of an element's own box.
  const clipOfText = (node) => clipAbove(P.parent(node), "flow");
  const clipOfBox = (el) => clipAbove(P.parent(el), modeOf(P.style(el, null)));
  // Whether a rectangle lies entirely outside a clip rectangle (touching counts as outside: no
  // area of it is painted). An empty clip rectangle clips everything.
  const outsideClip = (r, clip) => clip !== null && (clip.right <= clip.x || clip.bottom <= clip.y
    || r.x >= clip.right || r.x + r.width <= clip.x || r.y >= clip.bottom || r.y + r.height <= clip.y);
  // Whether an inline element between a text node and the block around it moves the text off the top
  // edge of its line: another font, whose ascent differs, or another height (vertical-align, or the
  // position: relative with top or bottom that normalize.css gives sup). Asked of the node's parent.
  const shiftCache = new Map();
  const shiftedInline = (parent) => {
    if (shiftCache.has(parent)) return shiftCache.get(parent);
    const own = P.style(parent, null);
    let value = false, style = own;
    for (let at = parent; ; style = P.style(at, null)) {
      if ((style.display !== "inline" && style.display !== "contents") || P.closest(at, SOURCE_BLOCK_SELECTOR) === at) break;
      const align = style.verticalAlign || "baseline";
      if (style.display === "inline" && ((align !== "baseline" && align !== "0px")
        || (style.position === "relative" && (nonzeroLength(style.top) || nonzeroLength(style.bottom))))) { value = true; break; }
      at = P.parent(at);
      if (!at || P.nodeType(at) !== 1) break;
    }
    // Without an inline element between them, both are the style of one element.
    if (style !== own) for (const name of ["fontSize", "fontFamily", "fontWeight", "fontStyle"]) if (own[name] !== style[name]) value = true;
    shiftCache.set(parent, value);
    return value;
  };
  // INNER COLUMNS. Two lines of two columns an author set inside the page stand at the same height and
  // less than an overflow column apart; joined, the space between the columns read as a word gap of
  // fourteen natural spaces. Each rectangle gets the number of its column in the nearest multi-column
  // element around it, and rectangles of different columns never share a line. Paged.js lays out the page
  // content and the footnotes in columns of its own; those hold one page and are no author's.
  const PAGED_COLUMNS = PAGE_AREA_SELECTOR + " > .pagedjs_page_content," + PAGE_AREA_SELECTOR + " > .pagedjs_footnote_area .pagedjs_footnote_inner_content";
  let columnContainers = 0;
  const columnCache = new Map();
  // The columns an element lays out: their pitch and where they start, or null for one column or none.
  // Only a block container has any; a flex or grid box ignores the properties.
  const columnsOf = (el, style) => {
    const count = parseInt(style.columnCount, 10), width = parseFloat(style.columnWidth);
    if (!/^(?:block|flow-root|inline-block|list-item|table-cell|table-caption)$/u.test(style.display)) return null;
    const first = P.rects(el)[0];
    if (!first || (style.writingMode && style.writingMode !== "horizontal-tb")) return null;
    // The content box of the element's first piece: computed lengths are unzoomed, rectangles zoomed.
    const zoom = effectiveZoom(el), edge = (name) => number(style[name], 0) * zoom;
    const left = first.x + edge("borderLeftWidth") + edge("paddingLeft");
    const right = first.x + first.width - edge("borderRightWidth") - edge("paddingRight");
    const gap = style.columnGap && style.columnGap !== "normal"
      ? (/%$/u.test(style.columnGap) ? parseFloat(style.columnGap) / 100 * (right - left) : number(style.columnGap, 0) * zoom)
      : number(style.fontSize, 0) * zoom;
    const fitting = width > 0 ? Math.max(1, Math.floor((right - left + gap) / (width * zoom + gap))) : Infinity;
    const used = Math.min(count > 0 ? count : Infinity, fitting);
    if (!(used > 1)) return null;
    columnContainers += 1;
    return { id: columnContainers, left, right, gap, pitch: (right - left + gap) / used, rtl: style.direction === "rtl" };
  };
  // The columns the content of an element stands in. A box that spans all columns stands in none of them.
  const columnsAround = (el) => {
    if (columnCache.has(el)) return columnCache.get(el);
    if (!el || P.nodeType(el) !== 1) return null;
    const style = P.style(el, null), declared = parseInt(style.columnCount, 10) > 1 || parseFloat(style.columnWidth) > 0;
    const value = declared && P.closest(el, PAGED_COLUMNS) === el ? null
      : (declared && columnsOf(el, style)) || (style.columnSpan === "all" ? null : columnsAround(P.parent(el)));
    columnCache.set(el, value);
    return value;
  };
  const columnAt = (columns, r) => {
    if (columns === null) return null;
    // The middle of the part that can stand in one column: a line of code too long for its column begins there.
    const half = Math.min(r.width, columns.pitch - columns.gap) / 2, centre = columns.rtl ? r.x + r.width - half : r.x + half;
    return { id: columns.id, number: Math.floor(((columns.rtl ? columns.right - centre : centre - columns.left) + columns.gap / 2) / columns.pitch) };
  };
  const sameColumn = (a, b) => a === b || (a !== null && b !== null && a.id === b.id && a.number === b.number);
  // Whitespace that collapses to one space where the text node's white-space collapses it.
  const COLLAPSING_WHITE_SPACE = { normal: true, nowrap: true };
  const linesFor = (el, justify, blockWordSpacing, blockFacts) => {
    const groups = [];
    const words = [];
    // Candidate natural-space samples: consecutive words of ONE text node whose own computed font,
    // spacing and zoom are the block's (so no <code>, <em> or spaced <span> contributes), separated
    // only by collapsible whitespace (so no &nbsp;, no preserved double space).
    const sampleWords = [];
    // Whether each text node printed: a laid-out box and a shown parent (see printSegmentsOf).
    const printed = new Map();
    // Text inside an atomic inline — an unrecorded inline-block, inline-flex, inline-grid or
    // inline-table such as a badge or a <kbd> key cap — sits on the line box around it, but its own
    // top is offset by the element's padding, font size and vertical-align, so grouping it by top
    // edge made it a "line" of its own. Measured: a "(5)" badge mid-line, a round "4a" legend badge
    // before a one-line caption and an "Esc" key cap at the end of a full line each became the
    // paragraph's closing line for type/short-last-line (5 of 28 findings on real products). Such
    // text is grouped after the other text, with the line whose glyph band the atomic element's box
    // overlaps most, by at least half of the smaller of the two heights; it widens that line and
    // never moves its top or bottom. Any overlap was not enough: under tight leading a badge alone
    // on the next line touches the band above. Without such a line (a line box holding nothing but
    // atomic inlines) it forms a line, as before. For word spacing the atomic element is ONE word,
    // its border box, on the line it joined: its inner words sit in their own band and were lost,
    // and the gap across the whole badge read as one wide space in justified text.
    const deferred = [];
    // A text rectangle joins a line only when it is level with it (top edges within 0.5 px) and less
    // than one overflow-column gap (${OVERFLOW_COLUMN_MIN_GAP_PX} px, src/rules/placement.ts) away
    // from it horizontally. Grouping by the top edge alone merged a printed line with a continuation
    // Paged.js left in the overflow column on the same baseline into one line touching the page, so
    // a record that did not print whole passed as printed; and a visually-hidden label at
    // left: -10000px level with a line widened that line and lost its outOfFlow mark. No line of a
    // real document has such a gap. Positioned text NEAR a line joins it whichever side of the flow
    // it is on: a footnote marker set position: absolute at its static place after the last word is
    // part of that line, and kept apart it became a line of its own level with it, which the line
    // counts of layout/widow and type/short-last-line took for a second line. A line is out of the
    // flow (TextLine.outOfFlow) only when every text on it is. The distance is taken from the
    // line's text in flow (fx..fright; all its text while it has none), so positioned text it took
    // in never bridges it to a tail in the overflow column: a margin note set beside the page level
    // with a printed line would otherwise reach within one gap of a tail on that baseline.
    const joins = (g, r, column) => Math.abs(g.y - r.y) <= 0.5 && sameColumn(g.column, column)
      && r.x - g.fright < ${OVERFLOW_COLUMN_MIN_GAP_PX} && g.fx - (r.x + r.width) < ${OVERFLOW_COLUMN_MIN_GAP_PX};
    const newLine = (r, column) => ({ column, x: r.x, y: r.y, right: r.x + r.width, bottom: r.y + r.height, fx: r.x, fright: r.x + r.width,
      words: [], visible: false, own: false, inFlow: false, clipped: true });
    // Widens a line by a rectangle; its flow extent by a rectangle in flow, which replaces the
    // extent of positioned text the line held alone until then.
    const widen = (entry, r, inFlow) => {
      entry.x = Math.min(entry.x, r.x); entry.right = Math.max(entry.right, r.x + r.width);
      if (inFlow && !entry.inFlow) { entry.fx = r.x; entry.fright = r.x + r.width; }
      else if (inFlow || !entry.inFlow) { entry.fx = Math.min(entry.fx, r.x); entry.fright = Math.max(entry.fright, r.x + r.width); }
      if (inFlow) entry.inFlow = true;
    };
    // Puts a text rectangle on the line it joins, or on a new one. A line is clipped by its author
    // (TextLine.clipped) only when every text on it is (AUTHOR CLIPPING, above).
    const place = (r, visible, own, inFlow, clipped, column) => {
      // The nearest line it joins, measured from that line's text in flow.
      let existing = null, nearest = Infinity;
      for (const g of groups) {
        const distance = Math.max(0, r.x - g.fright, g.fx - (r.x + r.width));
        if (joins(g, r, column) && distance < nearest) { existing = g; nearest = distance; }
      }
      const entry = existing || newLine(r, column);
      if (visible) entry.visible = true;
      if (own) entry.own = true;
      if (!clipped) entry.clipped = false;
      widen(entry, r, inFlow);
      entry.y = Math.min(entry.y, r.y); entry.bottom = Math.max(entry.bottom, r.y + r.height);
      if (!existing) groups.push(entry);
    };
    // Positioned text is placed after the text in flow, on the nearest line it joins: it joins a
    // line by that line's text in flow, and two positioned rectangles ahead of the flow in document
    // order never widen a line into a bridge to a tail in the overflow column, as they did when
    // lines were formed in document order (sixth audit round).
    const positioned = [];
    // Shifted text (shiftedInline) has a top edge of its own as well: the 2 of m² made a one-line widow
    // two lines. It is placed after the other text in flow, as atomic inlines are, by the band it
    // overlaps, with its own rectangle for a box.
    const shifted = [];
    const atomBoxes = new Map();
    const ATOMIC_INLINE = /^inline-(block|flex|grid|table)$/u;
    const atomOf = (node) => {
      let atom = null;
      for (let at = P.parent(node); at && at !== el && P.nodeType(at) === 1; at = P.parent(at)) {
        if (P.closest(at, SOURCE_BLOCK_SELECTOR) === at) break;
        if (ATOMIC_INLINE.test(P.style(at, null).display || "")) atom = at;
      }
      return atom;
    };
    // Whether the atomic inline, or an element between it and the text node, clips that text.
    const atomClips = (node, atom) => {
      for (let at = P.parent(node); at && P.nodeType(at) === 1; at = P.parent(at)) {
        if (clipsContent(P.style(at, null))) return true;
        if (at === atom) break;
      }
      return false;
    };
    for (const node of textNodes(el)) {
      const value = P.text(node) || "";
      const own = containerOf(node) === el;
      const atom = atomOf(node);
      const inFlow = !outOfFlowWithin(node, el);
      // Text set with a word-spacing of its own — an inline element's, not the block's — was
      // widened by the author on purpose. Its gaps are not judged: each of its line pieces is one
      // unit in the word boxes, so no gap falls inside it (the block-level rule already leaves a
      // block with its own word-spacing alone).
      const beside = justify && besideLines(node, el);
      const ownSpacing = justify && P.style(P.parent(node), null).wordSpacing !== blockWordSpacing;
      // A line is visible when any text on it is: visibility is read from each text node's own
      // element, not from the block, because a hidden block may hold a visible descendant
      // (p { visibility: hidden } span { visibility: visible } prints the span).
      const parentStyle = P.style(P.parent(node), null);
      const nodeVisible = shown(P.parent(node));
      // Hidden text inside a hidden descendant forms no line, as before: a visibility: hidden span
      // makes no visible line box of its own. Hidden because the block itself is hidden, it forms
      // an invisible line (TextLine.visible false); shown again inside a hidden descendant, a line.
      if (!nodeVisible && hiddenBetween(node, el)) { printed.set(node, false); continue; }
      const raised = !atom && inFlow && shiftedInline(P.parent(node));
      const columns = columnsAround(P.parent(node));
      let laidOut = false;
      for (const r of P.range(node)) {
        if (r.width <= 0 || r.height <= 0) continue;
        laidOut = true;
        const clipped = outsideClip(r, clipOfText(node));
        if (atom) { deferred.push({ r, atom, atomClips: atomClips(node, atom), visible: nodeVisible, own, inFlow, clipped }); continue; }
        const column = columnAt(columns, r);
        if (!inFlow) { positioned.push({ r, visible: nodeVisible, own, clipped, column }); continue; }
        if (raised) { shifted.push({ r, box: r, node, visible: nodeVisible, own, inFlow, clipped, column }); continue; }
        place(r, nodeVisible, own, true, clipped, column);
      }
      printed.set(node, laidOut && nodeVisible);
      // An atomic inline's words are one unit: its border box, added once it has a line.
      if (atom) continue;
      if (ownSpacing) {
        for (const r of P.range(node)) {
          if (r.width > 0 && r.height > 0) words.push({ text: value.trim(), x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height), beside, raised: raised ? node : null });
        }
        continue;
      }
      const parent = P.parent(node);
      const eligible = justify && spaceFacts(parentStyle, parent).layoutKey === blockFacts.layoutKey;
      const collapses = COLLAPSING_WHITE_SPACE[parentStyle.whiteSpace || "normal"] === true;
      let previousEnd = -1;
      for (const match of value.matchAll(/\\S+/gu)) {
        const start = match.index || 0;
        const end = start + match[0].length;
        const separator = previousEnd < 0 ? null : value.slice(previousEnd, start);
        const sepOk = separator !== null && (separator === " " || (collapses && /^[ \\t\\n\\r\\f]+$/u.test(separator)));
        previousEnd = end;
        const rs = P.range(node, start, end);
        for (const r of rs) {
          words.push({ text: match[0], x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height), beside, raised: raised ? node : null });
          if (eligible) sampleWords.push({ sepOk, x: r.x, right: r.x + r.width, y: r.y });
        }
      }
    }
    // Atomic inlines find their line among the lines formed by text (hosts), never among the
    // lines other atomic inlines formed. Those in flow do so BEFORE positioned text is placed, and
    // only among lines in flow: a positioned line on their baseline bridged an inline-block left in
    // the overflow column to the page, and the lost tail became one in-flow line touching it
    // (re-audit seven). Atomic inlines out of the flow follow the positioned text, as it does.
    const atomLines = new Set();
    const lineOfAtom = new Map();
    const settle = (items) => {
      for (const item of items) {
        if (item.atom && !atomBoxes.has(item.atom)) atomBoxes.set(item.atom, P.rect(item.atom));
        const itemBox = item.box || atomBoxes.get(item.atom);
        const top = itemBox.y, bottom = itemBox.y + itemBox.height;
        const column = item.atom ? columnAt(columnsAround(P.parent(item.atom)), itemBox) : item.column;
        // Where the atomic inline sits on its line is its own layout box, and its host line is
        // chosen by that box. Its text can lie far from it — an image-replacement icon
        // (direction: rtl; text-indent: -9999px; overflow: hidden) draws its glyphs ten thousand
        // pixels to the side — and measured from those glyphs it found no host line and became a
        // phantom line of its own (sixth audit round). The box stands in for the text's geometry
        // only where the inline-block (or an element inside it) clips that text: glyphs it lets
        // overflow are painted, and an 8 px inline-block whose visible text ran 120 px past it made
        // a full closing line an 8 px runt (re-audit seven). An atomic inline whose box itself lies
        // in the overflow column is still more than one gap from the lines on the page and joins
        // none of them.
        const outside = !(item.r.x < itemBox.x + itemBox.width && item.r.x + item.r.width > itemBox.x);
        const r = outside && item.atomClips ? { x: itemBox.x, y: item.r.y, width: itemBox.width, height: item.r.height } : item.r;
        // Of two lines overlapped alike (large text over tight leading covers the line above, too), the
        // one whose bottom is nearest: text on one baseline differs there only by its descent.
        let host = null, best = 0;
        for (const g of groups) {
          if (atomLines.has(g) || !sameColumn(g.column, column)) continue;
          if (itemBox.x - g.fright >= ${OVERFLOW_COLUMN_MIN_GAP_PX} || g.fx - (itemBox.x + itemBox.width) >= ${OVERFLOW_COLUMN_MIN_GAP_PX}) continue;
          const overlap = Math.min(bottom, g.bottom) - Math.max(top, g.y);
          const enough = overlap >= 0.5 * Math.min(itemBox.height, g.bottom - g.y);
          const nearer = host !== null && Math.abs(overlap - best) < 0.01 && Math.abs(g.bottom - bottom) < Math.abs(host.bottom - bottom);
          if (overlap > 0 && enough && (overlap > best || nearer)) { best = Math.max(best, overlap); host = g; }
        }
        const existing = host || groups.find((g) => joins(g, r, column));
        const entry = existing || newLine(r, column);
        if (item.visible) entry.visible = true;
        if (item.own) entry.own = true;
        if (!item.clipped) entry.clipped = false;
        widen(entry, r, item.inFlow);
        if (!host) { entry.y = Math.min(entry.y, r.y); entry.bottom = Math.max(entry.bottom, r.y + r.height); }
        if (!existing) { groups.push(entry); if (item.atom) atomLines.add(entry); }
        if (!item.atom) item.line = entry;
        else if (!lineOfAtom.has(item.atom)) lineOfAtom.set(item.atom, entry);
      }
    };
    // The tallest first: in a line of small text with a smaller note in it, the text forms the line.
    settle(shifted.sort((a, b) => b.r.height - a.r.height));
    for (const word of words) {
      if (!word.raised) continue;
      const on = shifted.find((item) => item.node === word.raised && Math.abs(item.r.y - word.y) <= 0.5
        && word.x >= item.r.x - 0.5 && word.x + word.width <= item.r.x + item.r.width + 0.5);
      if (on) word.line = on.line;
    }
    settle(deferred.filter((item) => item.inFlow));
    for (const item of positioned) place(item.r, item.visible, item.own, false, item.clipped, item.column);
    settle(deferred.filter((item) => !item.inFlow));
    if (justify) {
      for (const [atom, line] of lineOfAtom) {
        const b = atomBoxes.get(atom);
        words.push({ text: (P.text(atom) || "").replace(/\\s+/gu, " ").trim(), x: round(b.x), y: round(b.y),
          width: round(b.width), height: round(b.height), line, atom: true, beside: besideLines(atom, el) });
      }
      // What is printed in a line and is no text of the document stands between two words like a word:
      // the number of a footnote call, which ::after generates, other generated text, a picture. Without
      // it the way from the word before to the word after read as one wide space. Only inside the line's
      // own text, so that it can divide a gap and never make one.
      for (const item of P.all(el, "*")) {
        const generated = generatedContent(item), texts = textNodes(item);
        if (!generated && P.text(item) !== "" && item.localName !== "svg") continue;
        if (P.closest(P.parent(item), "svg") !== null || besideLines(item, el)) continue;
        const style = P.style(item, null);
        if (!/^inline/u.test(style.display || "") || (style.float || style.cssFloat || "none") !== "none" || /^(?:absolute|fixed)$/u.test(style.position || "")) continue;
        const inner = item.localName === "svg" ? [] : texts.flatMap((node) => P.range(node)).filter((r) => r.width > 0);
        for (const r of P.rects(item)) {
          const column = columnAt(columnsAround(P.parent(item)), r);
          const overlap = (g) => Math.min(r.y + r.height, g.bottom) - Math.max(r.y, g.y);
          const line = groups.filter((g) => sameColumn(g.column, column) && overlap(g) >= 0.5 * Math.min(r.height, g.bottom - g.y))
            .sort((a, b) => overlap(b) - overlap(a))[0];
          if (!line) continue;
          const own = inner.filter((t) => t.x < r.x + r.width && t.x + t.width > r.x && Math.min(t.y + t.height, r.y + r.height) - Math.max(t.y, r.y) >= 0.5 * Math.min(t.height, r.height));
          const pieces = own.length === 0 ? [[r.x, r.x + r.width]]
            : [[r.x, Math.min(...own.map((t) => t.x))], [Math.max(...own.map((t) => t.x + t.width)), r.x + r.width]];
          for (const [from, to] of pieces) {
            if (to - from < 0.5 || from < line.x || to > line.right) continue;
            words.push({ text: "", x: round(from), y: round(r.y), width: round(to - from), height: round(r.height), line, atom: true, beside: false });
          }
        }
      }
    }
    // In reading order: one column after the other, where its multi-column element begins.
    const start = new Map();
    for (const g of groups) if (g.column) start.set(g.column.id, Math.min(start.has(g.column.id) ? start.get(g.column.id) : Infinity, g.y));
    const at = (g) => g.column ? start.get(g.column.id) : g.y;
    groups.sort((a, b) => at(a) - at(b) || (a.column ? a.column.id : 0) - (b.column ? b.column.id : 0)
      || (a.column ? a.column.number : 0) - (b.column ? b.column.number : 0) || a.y - b.y || a.x - b.x);
    return { groups, words: justify ? words : null, sampleWords, printed };
  };

  // Paged.js 0.4.3 marks a hyphen at a page split by appending its glyph (U+2011 unless configured;
  // breaklint never configures it) to the text node it cut and adding pagedjs_hyphen to that node's
  // PARENT: the block itself or an inline element in it. A fragment carries a boundary hyphen when
  // its LAST text node ends with the glyph and the element holding that node, or an element between
  // it and the block, carries the class — an author class elsewhere in the block is no mark. The
  // mark belongs to the nearest source block, never to a wrapper further out.
  const HYPHEN_GLYPH = "\\u2011";
  const boundaryHyphenOf = (el) => {
    const nodes = textNodes(el).filter((node) => shown(P.parent(node)));
    const last = nodes[nodes.length - 1];
    if (!last || !(P.text(last) || "").replace(/\\s+$/u, "").endsWith(HYPHEN_GLYPH)) return false;
    if (P.closest(P.parent(last), SOURCE_BLOCK_SELECTOR) !== el) return false;
    for (let at = P.parent(last); at; at = P.parent(at)) {
      if ((P.attr(at, "class") || "").split(/\\s+/u).includes("pagedjs_hyphen")) return true;
      if (at === el) break;
    }
    return false;
  };
  // What a fragment paints besides text (Snapshot 8, BlockRecord.paint). A colour is fully
  // transparent when its alpha is 0, whichever notation the browser serialises it in.
  const transparent = (color) => !color || transparentPaint(color);
  const INK_SELECTOR = "img,svg,canvas,video,iframe,object,embed,input,select,textarea,button,meter,progress,hr";
  const decorationOf = (el, s) => {
    const decoration = [];
    // A box that is not shown paints nothing of its own: visibility: hidden (its children may still
    // be shown, and are judged on their own) or opacity: 0 on it or an ancestor.
    if (s.visibility === "hidden" || s.visibility === "collapse" || faded(el)) return decoration;
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const style = s["border" + side + "Style"] || "none";
      if (style !== "none" && style !== "hidden" && number(s["border" + side + "Width"], 0) > 0
        && !transparent(s["border" + side + "Color"])) decoration.push("border-" + side.toLowerCase());
    }
    if (!transparent(s.backgroundColor)) decoration.push("background-color");
    if ((s.backgroundImage || "none") !== "none") decoration.push("background-image");
    if ((s.boxShadow || "none") !== "none") decoration.push("box-shadow");
    if ((s.outlineStyle || "none") !== "none" && number(s.outlineWidth, 0) > 0 && !transparent(s.outlineColor)) {
      decoration.push("outline");
    }
    decoration.sort();
    return decoration;
  };
  const EMPTY_CONTENT = /^(?:none|normal|""|'')$/u;
  const generatedContent = (el) => {
    for (const pseudo of ["::before", "::after"]) {
      const ps = P.style(el, pseudo);
      if (!ps || EMPTY_CONTENT.test((ps.content || "none").trim()) || ps.display === "none") continue;
      if (ps.visibility === "hidden" || ps.visibility === "collapse" || number(ps.opacity, 1) <= 0) continue;
      return true;
    }
    return false;
  };
  const splitPart = (el) => P.hasAttr(el, "data-split-to") || P.hasAttr(el, "data-split-from");
  const listMarker = (el, st) => st.display === "list-item" && !P.hasAttr(el, "data-split-from")
    && ((st.listStyleType || "none") !== "none" || (st.listStyleImage || "none") !== "none");
  // Everything else a fragment without a visible line can print: generated content (::before and
  // ::after labels, icon-font glyphs), a list marker, a shadow tree, and a descendant box that paints
  // — a bar of a CSS chart, a background figure. A descendant that is itself a fragment of a box broken here
  // (data-split-to/-from) does not count: an empty frame inside an empty frame is still empty.
  // Counted only where no line is visible, the only case in which it decides anything.
  // An element with a shadow tree prints text and images no query of the document reaches: its box is
  // all there is to see of them, so a host with a box counts.
  const shadowInk = (el, s) => {
    if (!P.shadowHost(el)) return false;
    const r = P.rect(el);
    return s.display === "contents" || (r.width > 0 && r.height > 0);
  };
  const otherInk = (el, s) => {
    let count = 0;
    if (!faded(el) && s.visibility !== "hidden" && s.visibility !== "collapse") {
      if (generatedContent(el) || shadowInk(el, s)) count += 1;
      if (listMarker(el, s)) count += 1;
    }
    const visit = (node) => {
      for (const child of P.children(node)) {
        if (P.nodeType(child) !== 1 || /^(SCRIPT|STYLE|TEMPLATE)$/u.test(child.tagName)) continue;
        const cs = P.style(child, null);
        if (cs.display === "none") continue;
        const r = P.rect(child);
        if (shown(child) && !splitPart(child) && (r.width > 0 || r.height > 0 || cs.display === "contents")) {
          if ((r.width > 0 && r.height > 0 && decorationOf(child, cs).length > 0) || generatedContent(child) || listMarker(child, cs) || shadowInk(child, cs)) count += 1;
        }
        visit(child);
      }
    };
    visit(el);
    return count;
  };
  const paintOf = (el, s, holdsVisibleLine) => {
    const decoration = decorationOf(el, s);
    let inkElements = 0;
    for (const ink of P.all(el, INK_SELECTOR)) {
      const r = P.rect(ink);
      if (r.width <= 0 || r.height <= 0) continue;
      if (!shown(ink)) continue;
      inkElements += 1;
    }
    if (!holdsVisibleLine) inkElements += otherInk(el, s);
    return { decoration, inkElements };
  };
  // The text a fragment holds of its own — not that of a nested source block, which is that
  // block's — in document order, each piece marked printed or not: printed when its text node was
  // laid out under a shown parent (linesFor), or sits under the hidden in-flow original of a running
  // element, whose copies print in the margins. Every own node is listed, display: none ones
  // included, so that Node can place each source run at its position and tell a hidden duplicate
  // from the printed one (see printedRunsOf in assembleSnapshot).
  // An inline footnote is no block. Paged.js took its text out of the block that calls it; it is listed
  // where the call stands, each piece with the part of the note that holds it (Snapshot.footnotes).
  const inlineNotes = new Map(), footnotes = [];
  for (const el of P.all(document, FOOTNOTE_NOTE_SELECTOR)) {
    if (P.closest(el, SOURCE_BLOCK_SELECTOR) === el) continue;
    const ref = P.attr(el, "data-ref");
    if (inlineNotes.has(ref)) inlineNotes.get(ref).push(el); else inlineNotes.set(ref, [el]);
  }
  let noteCount = 0;
  const printSegmentsOf = (el, printedByNode, nodeKey) => {
    const segments = [];
    const push = (text, printed, footnote) => {
      const last = segments[segments.length - 1];
      if (last && last.printed === printed && last.footnote === footnote) last.text += text;
      else segments.push({ text, printed, ...(footnote === undefined ? {} : { footnote }) });
    };
    const noteText = (node, footnote) => {
      for (const child of P.children(node)) {
        if (P.nodeType(child) === 3) {
          const text = P.text(child) || "";
          if (text.trim()) push(text, shown(node) && P.range(child).some((r) => r.width > 0 && r.height > 0), footnote);
        } else if (P.nodeType(child) === 1 && !/^(SCRIPT|STYLE)$/u.test(child.tagName) && P.closest(child, SOURCE_BLOCK_SELECTOR) !== child) noteText(child, footnote);
      }
    };
    const visit = (node) => {
      for (const child of P.children(node)) {
        const type = P.nodeType(child);
        if (type === 3) {
          const text = P.text(child) || "";
          if (!text.trim()) continue;
          push(text, printedByNode.get(child) === true || printsInMargin(P.parent(child)));
          continue;
        }
        if (type !== 1 || /^(SCRIPT|STYLE)$/u.test(child.tagName)) continue;
        if (P.closest(child, SOURCE_BLOCK_SELECTOR) === child) continue;
        const parts = P.hasAttr(child, "data-footnote-call") ? inlineNotes.get(P.attr(child, "data-footnote-call")) || [] : [];
        for (const part of parts) {
          footnotes.push({ note: noteCount, blockKey: nodeKey, page: pagesEls.indexOf(P.closest(part, ".pagedjs_page")) + 1, box: box(part) });
          noteText(part, footnotes.length - 1);
        }
        if (parts.length > 0) noteCount += 1;
        visit(child);
      }
    };
    visit(el);
    return segments;
  };
  // Whether a word lies within a line's horizontal extent: two lines level with each other (a
  // positioned label, residue in the overflow column) do not share their words.
  const within = (w, line) => w.x >= line.x - 0.5 && w.x + w.width <= line.right + 0.5;
  // Whether an ancestor of a record, inside its page's content area, is absolutely or fixed
  // positioned (BlockRecord.outOfFlowAncestor): the record lies where its author put that ancestor
  // — a visually-hidden block, an off-canvas panel — never in an overflow column on its own.
  const outOfFlowAncestor = (el) => {
    const area = P.closest(el, PAGE_AREA_SELECTOR);
    for (let at = P.parent(el); at && at !== area && P.nodeType(at) === 1; at = P.parent(at)) {
      const position = P.style(at, null).position;
      if (position === "absolute" || position === "fixed") return true;
    }
    return false;
  };
  // The record an out-of-flow record hangs from in the flow (BlockRecord.inFlowAnchor): the nearest
  // record above its outermost absolutely or fixed positioned ancestor-or-self inside the page's
  // content area, by node key; null when none (it hangs from the content area itself); undefined
  // for a record in the flow, and when the nearest source block above is no record of this page.
  const keyByElement = new Map();
  const anchored = [];
  const inFlowAnchorOf = (el) => {
    const area = P.closest(el, PAGE_AREA_SELECTOR);
    let root = null;
    for (let at = el; at && at !== area && P.nodeType(at) === 1; at = P.parent(at)) {
      const position = P.style(at, null).position;
      if (position === "absolute" || position === "fixed") root = at;
    }
    if (root === null) return undefined;
    for (let at = P.parent(root); at && at !== area && P.nodeType(at) === 1; at = P.parent(at)) {
      if (P.closest(at, SOURCE_BLOCK_SELECTOR) === at) return keyByElement.get(at);
    }
    return null;
  };
  // Whether a record lies entirely outside the clip rectangle of its ancestors (BlockRecord.clipped):
  // its box or, without one of positive size (display: contents), every line of it clipped.
  const clippedRecord = (el, groups) => {
    const b = P.rect(el);
    if (b.width > 0 && b.height > 0) return outsideClip(b, clipOfBox(el));
    return groups.length > 0 && groups.every((line) => line.clipped);
  };
  // Whether an element's own clip or clip-path leaves nothing of its box, or cannot be computed, or
  // its content is skipped (BlockRecord.clippedAway): by its own content-visibility: hidden, by that of
  // an ancestor or by a closed <details>. Skipped text still answers with boxes and counts as a visible
  // line. Its overflow is left out: it clips the content, not the box.
  const clippedAway = (el, s) => {
    const b = P.rect(el);
    if (!(b.width > 0 && b.height > 0)) return false;
    return s.contentVisibility === "hidden" || P.skipped(el) === true || (effect(s.clipPath) && outsideClip(b, clipPathRegion(el, s)))
      || ((s.position === "absolute" || s.position === "fixed") && !!s.clip && s.clip !== "auto" && outsideClip(b, clipPropertyRegion(el, s)));
  };
  fragments.forEach((item, sourceOrder) => {
    const { page, el, sid, sourceIdentity } = item;
    const s = P.style(el, null);
    const fontSize = number(s.fontSize, 0);
    const lineHeight = number(s.lineHeight, fontSize * 1.2);
    // Word boxes where the lines are justified, which for a display: contents or inline record is
    // decided by the block container around it, not by its own text-align.
    const container = containerStyle(el, s);
    const justify = /justify/u.test(s.textAlign) || /justify/u.test(container.textAlign);
    const facts = spaceFacts(s, el);
    const measured = linesFor(el, justify, s.wordSpacing, facts);
    const isLastFragment = (seenBySid[sourceIdentity] || 0) === (bySidCount[sourceIdentity] || 1) - 1;
    // A layout sample: a gap on the last line of the last fragment of a justified leaf block that
    // is its own block container (not display: contents or inline, whose last line may be any line
    // of the container around it), where text-align-last does not justify that line; only between
    // consecutive words of one text node that qualifies (see linesFor). A block with nested source
    // blocks is no sample: its last line may be a nested block's.
    if (measured.words !== null && isLastFragment && container === s && /justify/u.test(s.textAlign)
        && !/justify/u.test(container.textAlignLast || "auto") && P.all(el, SOURCE_BLOCK_SELECTOR).length === 0
        && measured.groups.length > 0) {
      const last = measured.groups[measured.groups.length - 1];
      const onLast = measured.sampleWords.filter((w) => Math.abs(w.y - last.y) <= 0.5 && within({ x: w.x, width: w.right - w.x }, last))
        .sort((a, b) => a.x - b.x);
      for (let i = 1; i < onLast.length; i += 1) {
        // sepOk is false for the first word of a text node, so in left-to-right text no gap across
        // two nodes is sampled. Words are paired in visual order, so in right-to-left text one can
        // be; the agreement check below declines unless every sample is polluted alike.
        if (!onLast[i].sepOk) continue;
        const gap = onLast[i].x - onLast[i - 1].right;
        if (gap > 0) (layoutSamples[facts.layoutKey] = layoutSamples[facts.layoutKey] || []).push(gap);
      }
    }
    const nodeKey = "bl:" + sourceIdentity + ":" + String(seenBySid[sourceIdentity] || 0);
    keyByElement.set(el, nodeKey);
    const base = lineBaseBySid[sourceIdentity] || 0;
    measured.groups.forEach((line, local) => {
      let lineWords = null;
      if (measured.words !== null) {
        // Text words in document order, as before; an atomic inline's one box goes before the first
        // word to its right, so that its gaps are measured to its edges and not across it. The way from
        // a line to a note its author set beside it, a float or a positioned element, is no word gap:
        // the note's words are left out of a line that has others. A line of its own keeps them.
        const onLine = measured.words.filter((w) => w.line ? w.line === line : Math.abs(w.y - line.y) <= 0.5 && within(w, line));
        const words = onLine.some((w) => !w.beside) ? onLine.filter((w) => !w.beside) : onLine;
        const plain = (w) => ({ text: w.text, x: w.x, y: w.y, width: w.width, height: w.height });
        lineWords = words.filter((w) => !w.atom).map(plain);
        for (const w of words) {
          if (!w.atom) continue;
          const word = plain(w);
          const at = lineWords.findIndex((other) => other.x > w.x);
          if (at < 0) lineWords.push(word); else lineWords.splice(at, 0, word);
        }
      }
      textLines.push({ blockKey: nodeKey, index: base + local,
        box: { x: round(line.x), y: round(line.y), width: round(line.right - line.x), height: round(line.bottom - line.y) },
        visible: line.visible, ownText: line.own, width: round(line.right - line.x), wordBoxes: lineWords,
        ...(line.inFlow ? {} : { outOfFlow: true }), ...(line.clipped ? { clipped: true } : {}) });
    });
    lineBaseBySid[sourceIdentity] = base + measured.groups.length;
    fonts.add(s.fontFamily);
    const plainText = P.text(el) || "";
    blocks.push({
      nodeKey, sid, sourceIdentity, sourceOrder, plainText: plainText.replace(/\\s+/g, " ").trim(),
      printSegments: printSegmentsOf(el, measured.printed, nodeKey),
      page: pagesEls.indexOf(page) + 1, box: box(el), tag: el.tagName.toLowerCase(),
      classList: (P.attr(el, "class") || "").split(/\\s+/u).filter(Boolean), lineHeight,
      spaceWidth: 0, spaceFacts: facts,
      effectiveStyle: { breakInside: s.breakInside || "auto", breakBefore: s.breakBefore || "auto",
        breakAfter: s.breakAfter || "auto", columns: s.columnCount || "auto", writingMode: s.writingMode || "horizontal-tb",
        visibility: s.visibility || "visible", widows: number(s.widows, 2), orphans: number(s.orphans, 2),
        textAlign: s.textAlign || "start", wordSpacing: s.wordSpacing || "normal", fontFamily: s.fontFamily || "",
        fontSize, lineHeight, lang: P.attr(el, "lang") || document.documentElement.lang || "" },
      display: s.display || "", marginCopies: sid ? (marginCopiesBySid[sid] || 0) : 0,
      float: s.float || s.cssFloat || "none", position: s.position || "static",
      ...(outOfFlowAncestor(el) ? { outOfFlowAncestor: true } : {}),
      ...(clippedRecord(el, measured.groups) ? { clipped: true } : {}),
      ...(clippedAway(el, s) ? { clippedAway: true } : {}),
      ...(P.closest(el, FOOTNOTE_NOTE_SELECTOR) !== null ? { footnote: true } : {}),
      boundaryHyphen: boundaryHyphenOf(el), paint: paintOf(el, s, measured.groups.some((line) => line.visible)),
      ...(P.painted(el) === null ? {} : { painted: P.painted(el) }),
      lines: measured.groups.map((_, i) => base + i), inertBreak: null,
    });
    anchored.push([blocks[blocks.length - 1], el]);
    seenBySid[sourceIdentity] = (seenBySid[sourceIdentity] || 0) + 1;
  });
  // After every record has its key: an anchor is an ancestor, keyed before its descendants anyway.
  for (const [block, el] of anchored) {
    const anchor = inFlowAnchorOf(el);
    if (anchor !== undefined) block.inFlowAnchor = anchor;
  }
  for (const block of blocks) {
    const facts = block.spaceFacts;
    delete block.spaceFacts;
    const fromCanvas = facts.canvas ? canvasSpace(facts) : 0;
    const samples = layoutSamples[facts.layoutKey];
    // The layout samples must agree: every one within 0.1 px or 3 % of their median, whichever is
    // larger. Samples that disagree are not one natural space, and no divisor is taken from them.
    const typical = samples && samples.length > 0 ? median(samples) : 0;
    const agree = typical > 0 && samples.every((gap) => Math.abs(gap - typical) <= Math.max(0.1, 0.03 * typical));
    block.spaceWidth = fromCanvas > 0 ? fromCanvas : agree ? round(typical) : 0;
  }

  const clipped = (r, cb) => {
    const x = Math.max(cb.x, r.x), y = Math.max(cb.y, r.y);
    const right = Math.min(cb.x + cb.width, r.x + r.width), bottom = Math.min(cb.y + cb.height, r.y + r.height);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
  };
  const mergedBands = (rects) => {
    const intervals = rects.map((r) => [r.y, r.y + r.height]).sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const interval of intervals) {
      const last = merged[merged.length - 1];
      if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1]);
      else merged.push([...interval]);
    }
    return merged;
  };
  const unionArea = (rects) => {
    const xs = [...new Set(rects.flatMap((r) => [r.x, r.x + r.width]))].sort((a, b) => a - b);
    let area = 0;
    for (let i = 0; i + 1 < xs.length; i++) {
      const left = xs[i], right = xs[i + 1];
      const active = rects.filter((r) => r.x < right && r.x + r.width > left);
      const bands = mergedBands(active);
      area += (right - left) * bands.reduce((sum, band) => sum + band[1] - band[0], 0);
    }
    return area;
  };

  // The line height text is set at: the largest from its parent up to the block around it, whose lines
  // are never closer than its own. Cached per parent.
  const lineHeightCache = new Map();
  const lineHeightAt = (parent) => {
    if (lineHeightCache.has(parent)) return lineHeightCache.get(parent);
    let value = 0;
    // Nothing in an SVG is spaced by it, and there it is in user units: 960 of them may be 19 px.
    for (let at = P.closest(parent, "svg") ? null : parent; at && P.nodeType(at) === 1; at = P.parent(at)) {
      const style = P.style(at, null);
      value = Math.max(value, number(style.lineHeight, number(style.fontSize, 0) * 1.2));
      if (style.display !== "inline" && style.display !== "contents") break;
    }
    value *= effectiveZoom(parent);
    lineHeightCache.set(parent, value);
    return value;
  };
  const pages = pagesEls.map((page, index) => {
    const content = P.all(page, ".pagedjs_page_content")[0] || page;
    const cb = box(content);
    const pageBlocks = blocks.filter((b) => b.page === index + 1);
    const notes = P.all(page, FOOTNOTE_NOTE_SELECTOR)[0];
    // Page fill is independent of source-block identity. Anonymous/inline-only authored text has
    // no BlockRecord, but its visible Range boxes still consume the page and must prevent blank.
    const rectangles = [];
    for (const node of textNodes(content)) {
      if (!shown(P.parent(node))) continue;
      for (const rect of P.range(node)) if (rect.width > 0 && rect.height > 0) rectangles.push({ ...rect, lineHeight: lineHeightAt(P.parent(node)) });
    }
    for (const el of P.all(content, "img,svg,canvas,video,table")) {
      const style = P.style(el, null);
      if (style.display === "none" || !shown(el)) continue;
      rectangles.push(box(el));
    }
    const measuredRects = [];
    for (const rect of rectangles) { const inside = clipped(rect, cb); if (inside) measuredRects.push({ ...inside, lineHeight: rect.lineHeight || 0 }); }
    const merged = mergedBands(measuredRects);
    const netHeight = merged.reduce((sum, band) => sum + band[1] - band[0], 0);
    // The same with the gaps closed that line spacing explains: no wider than the line height of the text
    // on either side. At line-height: 3 a full page reads a third full by its letters alone. A footer far
    // below the last line closes nothing.
    const spacing = merged.map(() => 0);
    let band = 0;
    for (const rect of measuredRects.sort((a, b) => a.y - b.y)) {
      while (rect.y > merged[band][1]) band += 1;
      spacing[band] = Math.max(spacing[band], rect.lineHeight);
    }
    let occupiedHeight = netHeight;
    for (let i = 1; i < merged.length; i += 1) {
      const gap = merged[i][0] - merged[i - 1][1];
      if (gap <= Math.max(spacing[i - 1], spacing[i])) occupiedHeight += gap;
    }
    const first = merged[0] || null;
    const last = merged[merged.length - 1] || null;
    return { pageNumber: index + 1, nodeKey: "page:" + (index + 1), epoch: 0,
      blank: measuredRects.length === 0 && pageBlocks.length === 0 && !notes,
      isLast: index === pagesEls.length - 1, contentBox: cb, pageBox: box(page),
      ...(notes ? { footnoteArea: box(P.closest(notes, FOOTNOTE_AREA_SELECTOR)) } : {}),
      // The inline direction of the page's fragmentainer: its overflow column lies on the
      // inline-end side, to the right in ltr and to the LEFT in rtl (PageRecord.direction).
      direction: P.style(content, null).direction === "rtl" ? "rtl" : "ltr",
      marginBoxes: P.all(page, '[class*="pagedjs_margin"]').map(box),
      fill: { vertical: cb.height > 0 && last ? round((last[1] - cb.y) / cb.height) : 0,
        topGap: cb.height > 0 && first ? round((first[0] - cb.y) / cb.height) : 0,
        net: cb.height > 0 ? round(netHeight / cb.height) : 0,
        occupied: cb.height > 0 ? round(occupiedHeight / cb.height) : 0,
        area: cb.width > 0 && cb.height > 0 ? round(unionArea(measuredRects) / (cb.width * cb.height)) : 0 },
      notMeasured: [] };
  });

  // Whether an SVG root, or an element around it inside its page's content area, is absolutely or
  // fixed positioned (SvgRecord.outOfFlowAncestor): a screen-only chart in a visually-hidden 1 px
  // wrapper at left: -10000px lies where its author put it, and the wrapper's box does not hold
  // the chart's viewport. An SVG outside the content area (a margin box) has none.
  const svgOutOfFlow = (el) => {
    const area = P.closest(el, PAGE_AREA_SELECTOR);
    if (!area) return false;
    for (let at = el; at && at !== area && P.nodeType(at) === 1; at = P.parent(at)) {
      const position = P.style(at, null).position;
      if (position === "absolute" || position === "fixed") return true;
    }
    return false;
  };
  // INK. getBBox() answers with the ascent and descent of the font, not with the letters: "TOTAL" has nothing
  // in the space below its baseline, and a viewport that ends there cuts nothing off. Where the font box of a
  // text leaves the clip box, this says what the glyphs cover.
  //
  // KNOWN. One canvas run of the same font at the drawn size, if the text is one plain run and the canvas
  // advance is the width the SVG gave it: then the canvas drew the same glyphs, and their box is the ink's.
  // Chrome widens getBBox() by glyphs that overhang their advance (an italic f) as the canvas gives them at
  // that size, so that width counts too. At an angle the letters are drawn one by one (turnedInk).
  // NOT KNOWN otherwise, and then only what the font guarantees counts: the first and the last glyph touch the
  // ends of the font box, less their side bearings, and every letter and digit reaches from the baseline to
  // the height of an x. A cut is certain where such a line lies outside the clip box from end to end. Where
  // only the descent does, or only a corner of a text at an angle, nobody can tell, and the target is declined.
  // Each limit is read from the font. Returns the box, null when nothing better than the font box is known,
  // or false when the target has to be declined.
  const PLAIN_VARIANTS = ["fontFeatureSettings", "fontVariantLigatures", "fontVariantNumeric", "fontVariantEastAsian",
    "fontVariantAlternates", "fontVariantPosition", "fontVariantEmoji"];
  const inkCache = new Map();
  // The glyphs of a text in an element's font, in its own units; null where a canvas cannot reproduce the font,
  // or, unless only the font is asked about, the style of the text in it.
  const glyphsOf = (el, text, scale, fontOnly) => {
    const style = P.style(el, null);
    const size = number(style.fontSize, 0) * scale;
    const facts = spaceFacts(style, el, String(size) + "px");
    if (!facts.canvas || (!fontOnly && ((style.textTransform || "none") !== "none" || PLAIN_VARIANTS.some((name) => (style[name] || "normal") !== "normal")))) return null;
    const key = facts.font + "|" + text;
    if (!inkCache.has(key)) {
      // The outline is what a PDF prints, and a canvas on Linux answers with something else at small sizes: the
      // hinted glyph, up to 1.5 px lower, in whole pixels. At 250 px neither matters; from 256 px on Chrome
      // computes the box at 64 px and enlarges it. A font with an optical size has other glyphs there, which
      // the width shows; then the box at the drawn size stays.
      const ink = P.textInk(facts.font, text), times = 250 / size, large = ink && P.textInk(spaceFacts(style, el, "250px").font, text);
      if (ink) { ink.drawnLeft = ink.left; ink.drawnRight = ink.right; }
      if (large && Math.abs(large.width / times - ink.width) <= 0.01 * ink.width) {
        for (const name of ["left", "right", "ascent", "descent"]) ink[name] = large[name] / times;
      }
      inkCache.set(key, ink);
    }
    const ink = inkCache.get(key);
    if (!ink) return null;
    const out = {};
    for (const name in ink) out[name] = ink[name] / scale;
    return out;
  };
  const positionsGlyphs = (el) => ["x", "y", "dx", "dy"].some((name) => /[\\s,]/u.test((P.attr(el, name) || "").trim()))
    || P.hasAttr(el, "rotate") || P.hasAttr(el, "textLength");
  const plainBaseline = (style) => /^(?:auto|alphabetic)$/u.test(style.dominantBaseline || "auto") && /^(?:baseline|0(?:px|%)?)$/u.test(style.baselineShift || "baseline");
  // What the letters of a text set in one font paint at an angle, each where the SVG put it: their extent on the
  // screen. The corners of their boxes reach further than any letter. Null where a canvas cannot draw them or
  // the SVG counts other characters.
  const rowsCache = new Map();
  const turnedInk = (textEl, font, text, bb, scale, at) => {
    const style = P.style(font, null), size = number(style.fontSize, 0) * scale, face = spaceFacts(style, font, String(size) + "px").font;
    const room = ${SVG_INK_RESOLUTION_PX} / scale, ink = { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity };
    // textLength may widen the letters themselves, all by the same factor.
    const whole = P.attr(textEl, "lengthAdjust") === "spacingAndGlyphs" && P.hasAttr(textEl, "textLength") ? glyphsOf(font, text, scale) : null;
    const wider = whole ? bb.width / whole.width : 1;
    let index = 0;
    for (const char of text) {
      const start = P.svgTextStart(textEl, index), key = face + "|" + char;
      index += char.length;
      if (char === " ") continue;
      if (!start || !/^[\\p{L}\\p{N}\\p{P}\\p{S}]$/u.test(char) || !glyphsOf(font, char, scale)) return null;
      if (!rowsCache.has(key)) rowsCache.set(key, P.glyphRows(face, size, char));
      const rows = rowsCache.get(key);
      if (!rows) return null;
      for (const row of rows) {
        const x = start.x + row[0] / scale * wider, y = start.y + row[1] / scale;
        if (x < bb.x - room || y < bb.y - room || x > bb.x + bb.width + room || y > bb.y + bb.height + room) return null;
        const point = at(x, y);
        ink.x = Math.min(ink.x, point.x); ink.y = Math.min(ink.y, point.y); ink.right = Math.max(ink.right, point.x); ink.bottom = Math.max(ink.bottom, point.y);
      }
    }
    return ink.x < Infinity && P.svgTextStart(textEl, index) === null ? ink : null;
  };
  const zeroSpacing = (value) => !value || value === "normal" || !nonzeroLength(value);
  const inkOf = (textEl, style, bounds, clip) => {
    const bb = bounds.bb, origin = bounds.corners[0];
    if (!(bb.width > 0 && bb.height > 0) || (style.writingMode || "horizontal-tb") !== "horizontal-tb") return null;
    // The text's own axes on the screen, per unit.
    const ax = { x: (bounds.corners[1].x - origin.x) / bb.width, y: (bounds.corners[1].y - origin.y) / bb.width };
    const ay = { x: (bounds.corners[3].x - origin.x) / bb.height, y: (bounds.corners[3].y - origin.y) / bb.height };
    const scale = Math.sqrt(Math.abs(ax.x * ay.y - ax.y * ay.x)), along = Math.hypot(ax.x, ax.y);
    if (!(scale > 0 && scale < Infinity)) return null;
    const at = (x, y) => ({ x: origin.x + (x - bb.x) * ax.x + (y - bb.y) * ay.x, y: origin.y + (x - bb.x) * ax.y + (y - bb.y) * ay.y });
    const boxOf = (left, top, right, bottom) => {
      const points = [at(left, top), at(right, top), at(right, bottom), at(left, bottom)], xs = points.map((p) => p.x), ys = points.map((p) => p.y);
      return { x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
    };
    const beyond = (b) => Math.max(clip.x - b.x, clip.y - b.y, b.right - clip.x - clip.width, b.bottom - clip.y - clip.height);
    // Whether the line between two points of the text lies outside the clip box from end to end.
    const outside = (x1, y1, x2, y2, slack) => {
      const a = at(x1, y1), b = at(x2, y2);
      let from = 0, to = 1;
      for (const [p, q, min, max] of [[a.x, b.x, clip.x, clip.x + clip.width], [a.y, b.y, clip.y, clip.y + clip.height]]) {
        if (Math.abs(q - p) < 1e-9) { if (p < min - slack || p > max + slack) return true; continue; }
        const s = (min - slack - p) / (q - p), t = (max + slack - p) / (q - p);
        from = Math.max(from, Math.min(s, t)); to = Math.min(to, Math.max(s, t));
      }
      return from > to;
    };
    const collapses = COLLAPSING_WHITE_SPACE[style.whiteSpace || "normal"] === true;
    const inner = P.all(textEl, "*");
    const ltr = (style.direction || "ltr") === "ltr";
    const written = (P.text(textEl) || "").replace(/[ \\t\\n\\r\\f]/gu, " ");
    const text = collapses ? written.replace(/ +/gu, " ").replace(/^ | $/gu, "") : written;
    const nodes = textNodes(textEl);
    if (nodes.length === 0) return null;
    const level = Math.min(Math.abs(ax.x), Math.abs(ax.y)) < 1e-6 && Math.min(Math.abs(ay.x), Math.abs(ay.y)) < 1e-6;
    if (!level && ltr && nodes.length === 1 && [textEl, ...inner].every((el) => el.tagName !== "textPath" && !P.hasAttr(el, "rotate")
      && (el === textEl || !P.hasAttr(el, "textLength")) && plainBaseline(P.style(el, null)))) {
      const ink = turnedInk(textEl, P.parent(nodes[0]), text, bb, scale, at);
      if (ink) return ink;
    }
    if (level && ltr && inner.length === 0 && !positionsGlyphs(textEl) && zeroSpacing(style.letterSpacing) && zeroSpacing(style.wordSpacing)
      && plainBaseline(style)) {
      const glyphs = glyphsOf(textEl, text, scale), start = P.svgTextStart(textEl, 0);
      if (glyphs && start) {
        const overhang = Math.max(0, glyphs.drawnLeft);
        const same = (width, left) => Math.abs(bb.width - width) * along <= Math.max(0.5, 0.01 * bb.width * along) && Math.abs(bb.x - left) * along <= 0.5;
        const wide = overhang + Math.max(glyphs.width, glyphs.drawnRight);
        const width = same(glyphs.width, start.x) ? glyphs.width : same(wide, start.x - overhang) ? wide : null;
        if (width !== null) {
          // The last glyph stands where the SVG put it: on a long label the accepted difference is pixels.
          return boxOf(start.x - glyphs.left, start.y - glyphs.ascent, start.x + glyphs.right + bb.width - width, start.y + glyphs.descent);
        }
      }
    }
    // The empty part of the first and the last glyph's advance, where the text is one line from left to right.
    // Negative letter-spacing takes from it. Where nothing is left, Chrome's getBBox() ends with the letter.
    const bearing = (node, last) => {
      const parent = P.parent(node), chars = [...(P.text(node) || "").trim()], char = chars[last ? chars.length - 1 : 0];
      const glyph = /^[\\p{L}\\p{N}\\p{P}\\p{S}]$/u.test(char) ? glyphsOf(parent, char, scale) : null;
      if (!glyph) return 0;
      return Math.max(0, last ? glyph.width - glyph.right + number(P.style(parent, null).letterSpacing, 0) : -glyph.left);
    };
    const oneLine = ltr && collapses && !positionsGlyphs(textEl) && !/[\\u0590-\\u08ff\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufb1d-\\ufdff\\ufe70-\\ufefc]/u.test(P.text(textEl) || "")
      && inner.every((el) => el.tagName !== "textPath" && !positionsGlyphs(el) && (nodes.length === 1 || !["x", "y", "dx", "dy"].some((name) => P.hasAttr(el, name))));
    let left = oneLine ? bearing(nodes[0], false) : 0, right = oneLine ? bearing(nodes[nodes.length - 1], true) : 0;
    if (left + right >= bb.width) { left = 0; right = 0; }
    const without = left + right > 0 ? boxOf(bb.x + left, bb.y, bb.x + bb.width - right, bb.y + bb.height) : null;
    // Below the resolution the rule sees nothing in that box; then the font box speaks.
    const certain = () => without !== null && beyond(without) > ${SVG_INK_RESOLUTION_PX} ? without : null;
    // The resolution of the canvas belongs to the ends it measured, not to the top and the bottom.
    const first = bb.x + left + (left > 0 ? ${SVG_INK_RESOLUTION_PX} / along : 0), last = bb.x + bb.width - right - (right > 0 ? ${SVG_INK_RESOLUTION_PX} / along : 0);
    const over = bb.y, under = bb.y + bb.height;
    if (outside(first, over, first, under, 0.01) || outside(last, over, last, under, 0.01)) return certain();
    if (beyond(boxOf(Math.min(first, last), over, Math.max(first, last), under)) <= 0.01) return without;
    // The font box begins and ends with the largest letters. Lines at several heights prove something only if
    // each of them has letters of that size.
    const fonts = nodes.map((node) => P.style(P.parent(node), null));
    let largest = 0;
    fonts.forEach((font, i) => { if (number(font.fontSize, 0) > number(fonts[largest].fontSize, 0)) largest = i; });
    const oneBaseline = !positionsGlyphs(textEl) && (nodes.length === 1 || inner.every((el) => !P.hasAttr(el, "y") && !P.hasAttr(el, "dy") && plainBaseline(P.style(el, null))));
    const lettered = (text) => /[\\p{L}\\p{N}]/u.test(text || "");
    const proves = !inner.some((el) => el.tagName === "textPath" || positionsGlyphs(el)) && (oneBaseline ? lettered(P.text(textEl))
      : nodes.every((node, i) => lettered(P.text(node)) && fonts[i].fontSize === fonts[largest].fontSize && fonts[i].fontFamily === fonts[largest].fontFamily));
    const x = proves ? glyphsOf(P.parent(nodes[largest]), "x", scale, true) : null;
    if (!x) return false;
    const middle = over + x.fontAscent - x.ascent, baseline = under - x.fontDescent;
    return outside(first, middle, last, middle, 0.01) || outside(first, baseline, last, baseline, 0.01) ? certain() : false;
  };
  const svg = [];
  pagesEls.forEach((page, pageIndex) => P.all(page, "svg").forEach((el, i) => {
    // querySelectorAll reaches <text> inside <defs>, <symbol>, <clipPath> and <pattern>, under
    // display:none, and inside a NESTED <svg>. None of the first group is drawn; the last group
    // belongs to a different viewport and is collected with that inner SVG, which appears as its
    // own record. Counting it here as well would double every candidate and compare it against
    // the wrong box — the outer viewport instead of the one that actually clips it.
    const textEls = P.all(el, "text").filter((textEl) => P.closest(P.parent(textEl), "svg") === el);
    const useEls = P.all(el, "use").filter((useEl) => P.closest(P.parent(useEl), "svg") === el);
    const rawCapped = textEls.length + useEls.length > ${SVG_TEXT_RAW_TARGET_CAP};
    let useTextTargets = 0;
    for (const useEl of rawCapped ? [] : useEls) {
      const useRect = P.rect(useEl);
      if ((useRect.width === 0 && useRect.height === 0) || P.painted(useEl) === false) continue;
      const href = P.attr(useEl, "href") || P.attr(useEl, "xlink:href") || "";
      if (P.startsWith(href, "#") && href.length > 1) {
        const referenced = P.byId(href.slice(1));
        if (referenced) {
          useTextTargets += referencedTextTargets(referenced, [href.slice(1)], 0);
          continue;
        }
      }
      // An unresolved/external use element with painted geometry may still instantiate text, and its
      // closed instance tree is not enumerable. One conservative candidate keeps that uncertainty
      // in coverage instead of silently calling the SVG complete.
      useTextTargets += 1;
    }
    const textTargetCount = textEls.length + useTextTargets;
    const texts = [];
    let unreadableTargets = 0;
    let unsupportedTargets = useTextTargets;
    let notRenderedTargets = 0;
    const candidateTextEls = [];
    const descendantPaintState = (textEl) => {
      let visible = false;
      let unsupported = false;
      for (const child of P.all(textEl, "*")) {
        const childStyle = P.style(child, null);
        const childStroke = strokePainted(childStyle);
        visible = visible || visiblePaint(childStyle.fill, childStyle.fillOpacity) || childStroke;
        // getBBox() includes the descendant's fill geometry, but not its stroke or other ink.
        // This applies even when the outer <text> itself has stroke:none. A child transform
        // also invalidates a single parent-style paint bound, so decline the whole target.
        unsupported = unsupported || childStroke
          || /url\\(/u.test(childStyle.fill) || /url\\(/u.test(childStyle.stroke)
          || effect(childStyle.textShadow) || effect(childStyle.textDecorationLine)
          || effect(childStyle.clipPath) || effect(childStyle.mask) || effect(childStyle.filter)
          || transformedGeometry(childStyle) || effect(P.attr(child, "transform"));
      }
      return { visible, unsupported };
    };
    if (!rawCapped) {
      for (const textEl of textEls) {
        const rect = P.rect(textEl);
        const style = P.style(textEl, null);
        const descendants = descendantPaintState(textEl);
        const painted = P.painted(textEl);
        const fillVisible = visiblePaint(style.fill, style.fillOpacity);
        const strokeVisible = strokePainted(style);
        const invisible = painted === false || (!fillVisible && !strokeVisible && !descendants.visible)
          || (painted === null && (style.visibility === "hidden" || style.visibility === "collapse"
              || parseFloat(style.opacity) === 0));
        if ((rect.width === 0 && rect.height === 0) || invisible) notRenderedTargets += 1;
        else candidateTextEls.push({ textEl, descendants });
      }
    }
    const capped = rawCapped || candidateTextEls.length + unsupportedTargets > ${SVG_TEXT_TARGET_CAP};
    const svgStyle = P.style(el, null);
    // THE CLIP BOX. Text is cut by its own SVG and by every SVG around that one that clips: a legend in a
    // nested SVG with overflow: visible ends at the edge of the chart. What is left is the intersection of
    // their viewports, null when none of them clips.
    const clipping = [];
    for (let at = el; at; at = P.closest(P.parent(at), "svg")) {
      if (!/\\bvisible\\b/u.test(P.style(at, null).overflow || "hidden")) clipping.push(at);
    }
    // getBoundingClientRect is the border box. It is the viewport only when CSS has not inserted
    // another box edge or transformed that rectangle. Rounded clipping has the same problem:
    // containment in the axis-aligned rectangle is not containment in its rounded corners.
    let viewportUnsupported = (clipping.length > 0 ? clipping.map((at) => P.style(at, null)) : [svgStyle]).some((style) => [
      style.borderTopWidth, style.borderRightWidth,
      style.borderBottomWidth, style.borderLeftWidth,
      style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft,
      style.borderTopLeftRadius, style.borderTopRightRadius,
      style.borderBottomRightRadius, style.borderBottomLeftRadius,
      style.overflowClipMargin,
    ].some(nonzeroLength)) || transformedGeometry(svgStyle);
    let clipBox = null;
    for (const at of clipping) {
      // A viewport that cannot be read makes the SVG unmeasurable; its rectangle only stands in.
      const viewport = P.svgViewport(at), box = viewport || P.rect(at);
      viewportUnsupported = viewportUnsupported || viewport === null;
      if (clipBox === null) { clipBox = box; continue; }
      const x = Math.max(clipBox.x, box.x), y = Math.max(clipBox.y, box.y);
      clipBox = { x, y, width: Math.max(0, Math.min(clipBox.x + clipBox.width, box.x + box.width) - x),
        height: Math.max(0, Math.min(clipBox.y + clipBox.height, box.y + box.height) - y) };
    }
    // A transform on an HTML/SVG ancestor rotates or skews BOTH the viewport and target into
    // screen space. Their getBoundingClientRect boxes are then merely axis-aligned envelopes;
    // containment between those envelopes is not containment in the transformed viewport.
    // A group between two SVGs is no such case: P.svgViewport reads through its transform, and
    // answers null where that turns or skews a viewport that clips.
    let viewportAncestor = P.parent(el), drawing = true;
    while (!viewportUnsupported && viewportAncestor && P.nodeType(viewportAncestor) === 1) {
      const tag = viewportAncestor.tagName.toLowerCase(), group = drawing && /^(?:g|a|switch)$/u.test(tag);
      drawing = group || (drawing && tag === "svg");
      if (!group) viewportUnsupported = transformedGeometry(P.style(viewportAncestor, null));
      viewportAncestor = P.parent(viewportAncestor);
    }
    // What the elements around the SVG leave of its content (SvgTextTarget.clipped).
    const around = clipOfBox(el);
    if (!capped && !viewportUnsupported) {
      for (const { textEl, descendants } of candidateTextEls) {
        // Is this element painted at all? Asked FIRST, because getBBox alone gets it wrong exactly
        // where it matters. Measured in Chrome 152: a <text> inside <defs> answers getBBox() and
        // getScreenCTM() perfectly happily and yields a full screen box — 609.65 px outside its
        // viewport, reported as an error finding by a gating rule, about an element nobody sees.
        //
        // Three sources, and each covers what the others miss:
        //
        //   - an empty client rect: the not-laid-out cases (<defs>, <symbol>, display:none);
        //   - checkVisibility: visibility, content-visibility and opacity INCLUDING opacity
        //     inherited from an ancestor — <g opacity="0"><text> reports opacity 1 on the child,
        //     so reading the child's computed style alone does not see it;
        //   - fill and stroke both absent: painted nothing, which is not a CSS visibility
        //     question and therefore outside what checkVisibility answers.
        //
        // A target that is not painted is not a target: the question "does the viewport clip it?"
        // does not arise for it, as for an SVG holding no text at all.
        const rect = P.rect(textEl);
        const style = P.style(textEl, null);
        const painted = P.painted(textEl);
        const fillVisible = visiblePaint(style.fill, style.fillOpacity);
        const strokeVisible = strokePainted(style);
        const unpainted = !fillVisible && !strokeVisible && !descendants.visible;
        // painted === null means this browser has no checkVisibility. Then the two remaining
        // sources decide, and the ancestor-opacity case is not covered — stated here rather than
        // silently assumed, because the pinned browser does have it.
        const invisible = painted === false || unpainted
          || (painted === null && (style.visibility === "hidden" || style.visibility === "collapse"
              || parseFloat(style.opacity) === 0));
        if ((rect.width === 0 && rect.height === 0) || invisible) continue;

        // SVG getBBox() omits stroke, clipping, masks and filter effects. Paint servers and text
        // decoration/shadow have no bounded geometry here. A stroke may be admitted only by the
        // separate upper-bound containment proof below, never by its fill box alone.
        let paintedBoundsUnsupported = descendants.unsupported
          || /url\\(/u.test(style.fill) || /url\\(/u.test(style.stroke)
          || effect(style.textShadow) || effect(style.textDecorationLine);
        let ancestor = textEl;
        while (!paintedBoundsUnsupported && ancestor && P.nodeType(ancestor) === 1) {
          const ancestorStyle = P.style(ancestor, null);
          paintedBoundsUnsupported = effect(ancestorStyle.clipPath)
            || effect(ancestorStyle.mask) || effect(ancestorStyle.filter);
          ancestor = P.parent(ancestor);
        }
        if (paintedBoundsUnsupported) { unsupportedTargets += 1; continue; }

        let bounds = null;
        // getBBox() throws on a <text> with no rendered geometry; getScreenCTM() returns null on
        // one that is not in a rendered tree. For an element the browser DID lay out, either is a
        // measurement this tool owed and did not deliver — declined, and counted against coverage.
        try { bounds = P.svgBounds(textEl); } catch (e) { bounds = null; }
        if (!bounds) { unreadableTargets += 1; continue; }

        // All four corners, not two opposite ones: under a rotation the min/max over one diagonal
        // is smaller than the real extent in both axes, and the rules compare extents. Measured on
        // the 45-degree fixture: four corners put the label 15.82 px outside the viewport, two put
        // it 28 px inside it.
        let minX = bounds.corners[0].x, maxX = minX, minY = bounds.corners[0].y, maxY = minY;
        for (const corner of bounds.corners) {
          if (corner.x < minX) minX = corner.x;
          if (corner.x > maxX) maxX = corner.x;
          if (corner.y < minY) minY = corner.y;
          if (corner.y > maxY) maxY = corner.y;
        }
        if (strokeVisible) {
          const bb = bounds.bb;
          const corners = bounds.corners;
          const widthText = String(style.strokeWidth || "").trim();
          const width = widthText.endsWith("px") ? Number(widthText.slice(0, -2)) : NaN;
          const miter = Number(style.strokeMiterlimit);
          const join = style.strokeLinejoin;
          const cap = style.strokeLinecap;
          let transformedStroke = false;
          for (let at = textEl; at && at !== el && P.nodeType(at) === 1; at = P.parent(at)) {
            transformedStroke = transformedStroke || transformedGeometry(P.style(at, null))
              || effect(P.attr(at, "transform"));
          }
          // Child tspans/textPaths may override stroke width, join or paint; vector-effect changes
          // the coordinate system in which stroke width lives. Both defeat this single-style bound.
          let safelyContained = !transformedStroke && P.all(textEl, "*").length === 0
            && (style.vectorEffect || "none") === "none"
            && ["miter", "round", "bevel"].includes(join)
            && ["butt", "round", "square"].includes(cap)
            && Number.isFinite(width) && width > 0 && Number.isFinite(miter) && miter > 0
            && Number.isFinite(bb.width) && bb.width > 0
            && Number.isFinite(bb.height) && bb.height > 0
            && corners.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
          if (safelyContained) {
            // SVG2 limits miter length as a multiple of stroke width. Use the FULL limit as a
            // local radius (deliberately wider than the usual half-width formula); square caps
            // fit inside sqrt(2) stroke widths. The primitive's four CTM-transformed corners
            // recover both linear basis vectors without calling a mutable author-facing API.
            const localRadius = width * Math.max(join === "miter" ? miter : 1, Math.SQRT2);
            const dx1 = (corners[1].x - corners[0].x) / bb.width;
            const dy1 = (corners[1].y - corners[0].y) / bb.width;
            const dx2 = (corners[3].x - corners[0].x) / bb.height;
            const dy2 = (corners[3].y - corners[0].y) / bb.height;
            const padX = localRadius * (Math.abs(dx1) + Math.abs(dx2));
            const padY = localRadius * (Math.abs(dy1) + Math.abs(dy2));
            const viewport = clipBox || P.rect(el);
            // The 0.02 px gap covers the subsequent two-decimal snapshot rounding and floating
            // arithmetic. At the boundary we decline; the error rule's coverage floor stays 1.
            const gap = 0.02;
            safelyContained = [localRadius, padX, padY, viewport.x, viewport.y,
              viewport.width, viewport.height, minX, maxX, minY, maxY].every(Number.isFinite)
              && viewport.width > 0 && viewport.height > 0
              && minX - padX >= viewport.x + gap
              && minY - padY >= viewport.y + gap
              && maxX + padX <= viewport.x + viewport.width - gap
              && maxY + padY <= viewport.y + viewport.height - gap;
          }
          if (!safelyContained) { unsupportedTargets += 1; continue; }
        }
        let ink = null;
        if (clipBox !== null && (minX < clipBox.x || minY < clipBox.y || maxX > clipBox.x + clipBox.width || maxY > clipBox.y + clipBox.height)) {
          ink = inkOf(textEl, style, bounds, clipBox);
          if (ink === false) { unsupportedTargets += 1; continue; }
        }
        const textStyle = style;
        const clipped = !!textStyle.clipPath && textStyle.clipPath !== "none";
        const masked = !!textStyle.mask && textStyle.mask !== "none" && !P.startsWith(textStyle.mask, "none ");
        texts.push({
          sourceIdentity: P.attr(textEl, "id"),
          // Run-local source map address only; SVG fingerprint identity remains source id/content.
          sourceAddressKey: P.attr(textEl, "data-bl-svg-target"),
          signature: P.text(textEl) || "",
          boxScreen: { x: round(minX), y: round(minY), width: round(maxX - minX), height: round(maxY - minY) },
          ...(ink === null ? {} : { inkScreen: { x: round(ink.x), y: round(ink.y), width: round(Math.max(0, ink.right - ink.x)), height: round(Math.max(0, ink.bottom - ink.y)) } }),
          clipState: clipped && masked ? "both" : clipped ? "clip-path" : masked ? "mask" : "none",
          // 0.02 px: both boxes are stored rounded to 0.01.
          ...(around !== null && (minX < around.x - 0.02 || minY < around.y - 0.02
            || maxX > around.right + 0.02 || maxY > around.bottom + 0.02) ? { clipped: true } : {}),
        });
      }
    }
    // measurable is a statement about the SVG AS A WHOLE. It is false when the candidate cap is
    // exceeded or when getBoundingClientRect cannot represent the real SVG viewport. A single
    // unreadable or paint-complex target stays a per-target decline; that preserves every sound
    // box already measured on the SVG without silently treating the difficult target as covered.
    //
    // Geometry is measured here; the ink passes are not implemented in this build. The two are
    // reported separately so a rule needing only boxes is not held back by a pass that does not
    // exist — see TOOL_CAPABILITY_ENV_IDS for what the ink rules do with that.
    svg.push({ nodeKey: "svg:" + pageIndex + ":" + i, page: pageIndex + 1,
      sourceIdentity: P.attr(el, "id"), outerHtml: P.outerHtml(el),
      measurable: !capped && !viewportUnsupported,
      // null, nicht undefined: undefined verschwindet beim JSON-Roundtrip, und das
      // Receipt-Schema fuehrt reason als required. Ein Feld, das nur manchmal existiert,
      // ist fuer jeden Leser ein Sonderfall mehr.
      reason: capped ? "env/svg-too-many-text-targets"
        : viewportUnsupported ? "env/svg-viewport-geometry-unsupported" : null,
      unreadableTargets, unsupportedTargets, notRenderedTargets,
      viewportScreen: box(el), overflow: svgStyle.overflow || "hidden",
      clipScreen: clipBox && { x: round(clipBox.x), y: round(clipBox.y), width: round(clipBox.width), height: round(clipBox.height) },
      ...(svgOutOfFlow(el) ? { outOfFlowAncestor: true } : {}),
      ...(P.rect(el).width > 0 && P.rect(el).height > 0 && outsideClip(P.rect(el), clipOfBox(el)) ? { clipped: true } : {}),
      textTargetCount, textTargetsCapped: capped, texts, shapes: [], paths: [],
      inkPasses: { E: { count: 0, maskHash: "" }, S: { count: 0, maskHash: "" }, F: { count: 0, maskHash: "" } },
      inkCollected: false, inkStable: false });
  }));
  const figureBodies = [];
  pagesEls.forEach((page, pageIndex) => P.all(page, "figure[data-bl-sid] img,figure[data-bl-sid] svg").forEach((el) => {
    // Anything inside an SVG, including HTML in <foreignObject>, is part of that SVG body, never a
    // body of its own: the same rule as the static source index and the runtime figure probe.
    if (!inFlow(el) || P.closest(el, "figcaption") || P.closest(P.parent(el), "svg")) return;
    const owner = P.closest(el, "figure[data-bl-sid]");
    if (!owner) return;
    const tag = el.tagName.toLowerCase();
    // Paint effects can remove all content without removing the root's CSS box. The page
    // location is usable only for this simple body seam; complex clipping stays a decline.
    let simplePaint = true;
    let displayNone = false;
    for (let at = el; at && at !== page; at = P.parent(at)) {
      const style = P.style(at, null);
      if (style.display === "none") displayNone = true;
      if (effect(style.clipPath) || effect(style.mask) || effect(style.filter)) simplePaint = false;
    }
    const nonRendered = displayNone && P.rects(el).length === 0;
    const viewport = P.rect(el);
    figureBodies.push({ sid: P.attr(owner, "data-bl-sid"), tag, authorId: P.attr(el, "id"),
      value: tag === "svg" ? P.outerHtml(el) : P.attr(el, "src") || "",
      page: pageIndex + 1, box: box(el), ...(nonRendered ? { nonRendered: true } : {}), visible: simplePaint && P.painted(el) === true && (tag === "img"
        ? P.replaced(el).naturalWidth > 0 && P.replaced(el).naturalHeight > 0
        : P.all(el, "rect,circle,ellipse,line,polyline,polygon,path,text,image").some(part => {
          if (P.closest(part, "defs,symbol,clipPath,mask,pattern") || P.closest(P.parent(part), "svg") !== el || P.painted(part) !== true) return false;
          const r = P.rect(part), style = P.style(part, null);
          let simplePart = true;
          for (let at = part; at && at !== el; at = P.parent(at)) {
            const effectStyle = P.style(at, null);
            if (effect(effectStyle.clipPath) || effect(effectStyle.mask) || effect(effectStyle.filter)) { simplePart = false; break; }
          }
          return simplePart && r.width > 0 && r.height > 0
            && r.x < viewport.x + viewport.width && r.x + r.width > viewport.x
            && r.y < viewport.y + viewport.height && r.y + r.height > viewport.y
            && (part.tagName.toLowerCase() === "image" || visiblePaint(style.fill, style.fillOpacity) || strokePainted(style));
        })) });
  }));
  const tables = [];
  pagesEls.forEach((page, pageIndex) => P.all(page, "table").forEach((table) => {
    if (!inFlow(table)) return;
    let flowReason = null;
    let displayNone = false;
    for (let at = table; at && at !== page; at = P.parent(at)) {
      const style = P.style(at, null);
      if (style.display === "none") displayNone = true;
      if (flowReason === null && style.writingMode && style.writingMode !== "horizontal-tb") flowReason = "env/vertical-writing";
      if (flowReason === null && style.columnCount && style.columnCount !== "auto" && style.columnCount !== "1") flowReason = "env/multicolumn";
    }
    const nonRendered = displayNone && P.rects(table).length === 0;
    const rows = P.all(table, "tr").filter(row => P.closest(row, "table") === table).map(row => ({
      sid: P.attr(row, "data-bl-sid"),
      cells: P.all(row, "td,th").filter(cell => P.closest(cell, "tr") === row && P.closest(cell, "table") === table).map(cell => ({
        sid: P.attr(cell, "data-bl-sid"), tag: cell.tagName.toLowerCase(),
        text: (P.text(cell) || "").replace(/\\s+/gu, " ").trim(), box: box(cell), visible: P.painted(cell) === true,
        colSpan: P.attr(cell, "colspan") === null ? 1 : Number(P.attr(cell, "colspan")),
        rowSpan: P.attr(cell, "rowspan") === null ? 1 : Number(P.attr(cell, "rowspan")),
      })),
    }));
    tables.push({ sid: P.attr(table, "data-bl-sid"), page: pageIndex + 1, box: box(table), visible: P.painted(table) === true, ...(nonRendered ? { nonRendered: true } : {}), flowReason, rows });
  }));
  return { pages, blocks, footnotes, textLines, svg, figureBodies, tables,
    requestedUrls: performance.getEntriesByType("resource").map((e) => e.name),
    fontFamilies: [...fonts].filter(Boolean).sort(),
    control: (${CONTROL_SIGNATURE_SOURCE}) };
})()`;

export interface AssembleSnapshotInput {
  raw: RawSnapshot;
  collector: CollectorResult;
  sourceModel: SourceModel;
  sourceMap: Record<string, SourceRef>;
  sourceMapInjection: boolean;
  renderer: string | null;
  browserVersion: string;
  layoutSource: LayoutSource;
  platform: string;
  locale: string;
  freezeSignature: string;
  freezeRetries: number;
  inputIdentity: InputIdentity;
  /** True only after the overlay path actually ran, never merely because the option was enabled. */
  evidenceOverlayApplied: boolean;
  cascadeHints?: Readonly<Record<string, BreakCauseCascadeHint | null>>;
  resources: ResourceRecord[];
  sourceInput?: NonNullable<Snapshot["source"]["input"]>;
  sourceProvenance?: NonNullable<Snapshot["source"]["provenance"]>;
  /** Validated original-input digest inventory; no source bytes are retained in the snapshot. */
  sourceFiles?: NonNullable<Snapshot["source"]["files"]>;
  /** Partial producer-bound original leaves; sourceMap always describes the inspected input. */
  originalSourceMap?: Record<string, SourceRef>;
  originalSourceAmbiguity?: Record<string, SourceRef[]>;
  /**
   * Runtime proof that a script-bearing document produced zero DOM mutations and preserved the
   * exact static figure/ID/anchor/reference-link tree before and after pagination.
   */
  runtimeFigureVerification?: { verified: boolean; detail?: string | null };
}

export interface SnapshotInvariantValidation {
  ok: boolean;
  issues: string[];
}

/** Runtime gate for the §9 invariants that belong to snapshot construction (all except #6). */
export function validateSnapshotInvariants(
  snapshot: Snapshot,
  options: { sourceMapInjection: boolean },
): SnapshotInvariantValidation {
  const issues: string[] = [];
  const cause = (value: unknown, where: string): void => {
    if (!value || typeof value !== "object") {
      issues.push(`${where}: break cause is absent`);
      return;
    }
    const item = value as { kind?: string; determinedBy?: string; cascadeHint?: string | null };
    if (!(BREAK_CAUSE_KINDS as readonly string[]).includes(item.kind ?? "")) issues.push(`${where}: invalid cause kind`);
    if (!(BREAK_CAUSE_DETERMINED_BY as readonly string[]).includes(item.determinedBy ?? "")) {
      issues.push(`${where}: invalid determinedBy`);
    }
    if (item.cascadeHint !== null && !(BREAK_CAUSE_CASCADE_HINTS as readonly string[]).includes(item.cascadeHint ?? "")) {
      issues.push(`${where}: invalid cascadeHint`);
    }
    if (item.kind === "unknown" && item.determinedBy !== "undetermined") {
      issues.push(`${where}: unknown cause is not determinedBy undetermined`);
    }
  };
  snapshot.pages.forEach((page, index) => {
    cause(page.incomingBreakCause, `page ${index + 1} incoming`);
    cause(page.outgoingBreakCause, `page ${index + 1} outgoing`);
  });
  for (let index = 0; index + 1 < snapshot.pages.length; index++) {
    const outgoing = snapshot.pages[index]!.outgoingBreakCause;
    const incoming = snapshot.pages[index + 1]!.incomingBreakCause;
    if (JSON.stringify(outgoing) !== JSON.stringify(incoming)) {
      issues.push(`boundary ${index + 1}/${index + 2}: outgoing and incoming causes disagree`);
    }
  }
  if (snapshot.pages.length > 0) {
    if (snapshot.pages[0]!.incomingBreakCause.kind !== "document-start") issues.push("first page is not document-start");
    if (snapshot.pages.at(-1)!.outgoingBreakCause.kind !== "document-end") issues.push("last page is not document-end");
  }
  const epochByNodeKey = new Map<string, number>();
  for (const page of snapshot.pages) {
    const previous = epochByNodeKey.get(page.nodeKey);
    if (previous !== undefined && previous !== page.epoch) issues.push(`${page.nodeKey}: appears in multiple epochs`);
    epochByNodeKey.set(page.nodeKey, page.epoch);
  }
  for (const block of snapshot.blocks) {
    if (block.lines === null && !block.notMeasuredReason) issues.push(`${block.nodeKey}: lines absent without reason`);
    // Snapshot 5. A block without its computed display, or with a margin-copy count that is not a
    // count, cannot be classified by the rules that ask whether it has a box of its own.
    if (typeof block.display !== "string" || block.display.length === 0) issues.push(`${block.nodeKey}: computed display is absent`);
    if (!Number.isSafeInteger(block.marginCopies) || block.marginCopies < 0) issues.push(`${block.nodeKey}: marginCopies is not a count`);
    else if (block.marginCopies > 0 && block.sid === null) issues.push(`${block.nodeKey}: margin copies without a source id`);
    // Snapshot 5, too: without them a nested block cannot be told in the flow or beside it, and a
    // boundary hyphen inside an inline element cannot be read.
    if (typeof block.float !== "string" || block.float.length === 0) issues.push(`${block.nodeKey}: computed float is absent`);
    if (typeof block.position !== "string" || block.position.length === 0) issues.push(`${block.nodeKey}: computed position is absent`);
    if (typeof block.boundaryHyphen !== "boolean") issues.push(`${block.nodeKey}: boundaryHyphen is not a boolean`);
    for (const line of snapshot.textLines) {
      if (line.blockKey === block.nodeKey && typeof line.ownText !== "boolean") {
        issues.push(`${block.nodeKey}: line ${line.index} ownText is not a boolean`);
        break;
      }
    }
    // The inspected input artefact's injection map is always complete. Producer provenance is
    // deliberately separate in originalMap, where generated/ambiguous output can be omitted.
    if (options.sourceMapInjection && block.sid !== null && !snapshot.source.map[block.sid]) {
      issues.push(`${block.nodeKey}: sid ${block.sid} has no SourceRef`);
    }
    for (const lineIndex of block.lines ?? []) {
      const line = snapshot.textLines.find((item) => item.blockKey === block.nodeKey && item.index === lineIndex);
      if (!line) issues.push(`${block.nodeKey}: referenced line ${lineIndex} is absent`);
      else if (block.effectiveStyle.textAlign === "justify" && line.wordBoxes === null) {
        issues.push(`${block.nodeKey}: justified line ${line.index} has no wordBoxes`);
      }
    }
  }
  for (const svg of snapshot.svg) {
    if (!svg.measurable && !svg.reason) issues.push(`${svg.nodeKey}: unmeasurable SVG has no reason`);
    for (const text of svg.texts) {
      if (!text.targetKey || !text.svgTextKey) issues.push(`${svg.nodeKey}: SVG text lacks target/source identity`);
    }
  }
  for (const page of snapshot.pages.filter((item) => item.blank)) {
    if (snapshot.blocks.some((block) => block.page === page.pageNumber && block.sid !== null)) {
      issues.push(`blank page ${page.pageNumber} carries a sid`);
    }
    if (page.fill.net !== 0 || page.fill.area !== 0) issues.push(`blank page ${page.pageNumber} has non-zero fill`);
  }
  // V-M2-I / contract v11 disposition: invariant #5 cannot mean "sid:null => generated" when
  // --no-source-map intentionally removes every SID from author blocks. In that mode provenance
  // is null but ordered source identity remains mandatory and is proven by the fail-closed ordered
  // join in assembleSnapshot. Empty normalised signatures are valid identities for hr/figure/image
  // containers; Paged.js data-ref is runtime addressing only, never the identity oracle.
  if (!options.sourceMapInjection) {
    for (const block of snapshot.blocks) {
      if (block.sid !== null) issues.push(`${block.nodeKey}: --no-source-map block unexpectedly carries a sid`);
    }
  }
  return { ok: issues.length === 0, issues };
}

/** Join browser measurements to source identity and classify each page boundary exactly once. */
export function assembleSnapshot(input: AssembleSnapshotInput): Snapshot {
  const sourceInput = input.sourceInput ?? {
    identityStatus: "unknown" as const,
    rawBytesSha256: null,
    byteLength: null,
    encoding: null,
    complete: false,
  };
  const sourceIdentityPairIsComplete =
    (sourceInput.rawBytesSha256 === null) === (sourceInput.byteLength === null);
  if (!sourceIdentityPairIsComplete) {
    throw new Error("snapshot source input must provide rawBytesSha256 and byteLength together");
  }
  if (sourceInput.rawBytesSha256 !== null && !/^[a-f0-9]{64}$/u.test(sourceInput.rawBytesSha256)) {
    throw new Error("snapshot source input rawBytesSha256 must be a lowercase SHA-256 digest");
  }
  if (sourceInput.byteLength !== null && (!Number.isSafeInteger(sourceInput.byteLength) || sourceInput.byteLength < 0)) {
    throw new Error("snapshot source input byteLength must be a non-negative safe integer");
  }
  if (sourceInput.identityStatus === "verified" && sourceInput.rawBytesSha256 === null) {
    throw new Error("verified snapshot source input requires raw bytes identity");
  }
  const sourceProvenance = input.sourceProvenance ?? {
    binding: "unavailable" as const,
    copyIntegrity: "unavailable" as const,
    sourceRole: "unknown" as const,
    producerId: null,
    receiptHash: null,
    diagnostics: ["source provenance was not supplied to the legacy live acquisition path"],
  };
  const sourceFiles = input.sourceFiles ?? [];
  const sourceDigest = (value: string | null | undefined, label: string): void => {
    if (value !== undefined && value !== null && !/^[a-f0-9]{64}$/u.test(value)) {
      throw new Error(`snapshot source provenance ${label} must be a lowercase SHA-256 digest`);
    }
  };
  sourceDigest(sourceProvenance.receiptHash, "receiptHash");
  sourceDigest(sourceProvenance.codeSha256, "codeSha256");
  sourceDigest(sourceProvenance.optionsSha256, "optionsSha256");
  if (sourceProvenance.binding === "producer-bound" && (
    !sourceProvenance.producerId || !sourceProvenance.receiptHash ||
    !sourceProvenance.codeSha256 || !sourceProvenance.optionsSha256
  )) {
    throw new Error("producer-bound snapshot provenance requires producerId, receiptHash, codeSha256, and optionsSha256");
  }
  const sourceFileByPath = new Map<string, { sha256: string; byteLength: number; role: "authoring" | "dependency" | "asset" }>();
  for (const file of sourceFiles) {
    if (
      !file.file || !/^[a-f0-9]{64}$/u.test(file.sha256) || !Number.isSafeInteger(file.byteLength) || file.byteLength < 0 ||
      !["authoring", "dependency", "asset"].includes(file.role)
    ) {
      throw new Error("snapshot source files must contain a logical path, lowercase SHA-256, non-negative bytes, and a known role");
    }
    if (sourceFileByPath.has(file.file)) throw new Error(`snapshot source files contains duplicate path ${file.file}`);
    sourceFileByPath.set(file.file, file);
  }
  for (const [address, original] of Object.entries(input.originalSourceMap ?? {})) {
    if (!sourceFileByPath.has(original.file)) {
      throw new Error(`snapshot original source ${address} is absent from the source file inventory`);
    }
  }
  for (const [address, candidates] of Object.entries(input.originalSourceAmbiguity ?? {})) {
    for (const candidate of candidates) {
      if (!sourceFileByPath.has(candidate.file)) {
        throw new Error(`snapshot ambiguous original source ${address} is absent from the source file inventory`);
      }
    }
  }
  const counts = new Map<string, number>();
  for (const block of input.raw.blocks) counts.set(block.sourceIdentity, (counts.get(block.sourceIdentity) ?? 0) + 1);
  const seen = new Map<string, number>();
  const fallbackSourceByIdentity = new Map<string, OrderedSourceBlockModel & { sourceBlockIndex: number }>();
  let fallbackSourceIndex = 0;
  if (!input.sourceMapInjection) {
    for (const raw of [...input.raw.blocks].sort((a, b) => a.sourceOrder - b.sourceOrder)) {
      if (fallbackSourceByIdentity.has(raw.sourceIdentity)) continue;
      const rawSignature = normaliseSignature(raw.plainText);
      const candidates = input.sourceModel.orderedBlocks
        .map((candidate, index) => ({ candidate, index }))
        .filter(({ candidate, index }) =>
          index >= fallbackSourceIndex && candidate.tag === raw.tag && candidate.blockSignature === rawSignature,
        );
      if (candidates.length !== 1) {
        throw new Error(
          `sid-less exact source identity join ${candidates.length === 0 ? "missing" : "ambiguous"} ` +
          `for ${raw.sourceIdentity} (${raw.tag}, signature=${JSON.stringify(rawSignature)})`,
        );
      }
      const matchAt = candidates[0]!.index;
      const source = input.sourceModel.orderedBlocks[matchAt];
      if (source) {
        fallbackSourceByIdentity.set(raw.sourceIdentity, { ...source, sourceBlockIndex: matchAt });
        fallbackSourceIndex = matchAt + 1;
      }
    }
    const unmatched = [...new Set(input.raw.blocks.map((block) => block.sourceIdentity))]
      .filter((identity) => !fallbackSourceByIdentity.has(identity));
    if (unmatched.length > 0) {
      throw new Error(`sid-less source identity join failed for ${unmatched.join(", ")}`);
    }
  }
  const mappedNodeKeys = new Set<string>();
  const blocks: BlockRecord[] = input.raw.blocks.map(({ sourceOrder: _sourceOrder, sourceIdentity, plainText, printSegments: _printSegments, ...raw }) => {
    const sid = raw.sid ?? "";
    const fragmentIndex = seen.get(sourceIdentity) ?? 0;
    seen.set(sourceIdentity, fragmentIndex + 1);
    const source = input.sourceModel.blocks[sid] ?? fallbackSourceByIdentity.get(sourceIdentity);
    if (source) mappedNodeKeys.add(raw.nodeKey);
    return {
      ...raw,
      authorId: source?.authorId ?? null,
      blockSignature: source?.blockSignature ?? normaliseSignature(plainText),
      fragmentIndex,
      fragmentCount: counts.get(sourceIdentity) ?? 1,
    };
  });

  const causes = assignPageCauses(
    input.collector.pages.length,
    boundaryFactsFrom(input.collector.pages, input.cascadeHints),
    input.collector.pages.map((p) => p.blank),
  );
  // A page is anchored to the first source block a reader can SEE on it. A block that was not
  // rendered — no box in either dimension and no line boxes, which is what display: none leaves —
  // is skipped (`isNotRendered`); a display: contents block, which has no box but prints its
  // lines, is not. The case that forced this is the in-flow original of a running element: Paged.js
  // leaves it in the page content with an inline display: none while its clones print in the
  // margin boxes, so it is the first block on its page in document order and would otherwise
  // anchor that page, whose findings would then change fingerprint whenever the header is edited.
  //
  // And the first block that STARTS on the page (fragment 0) wins over continuations. A wrapper
  // that spans pages — `<main>`, `<article>`, a section, a full-bleed block — has a fragment on
  // every page it covers, and as an ancestor it comes first in document order, so it used to
  // anchor all of them: four `layout/half-empty-page` findings on four pages of one `<article>`
  // carried one fingerprint. A block starts on exactly one page. Only a page on which nothing
  // starts — the middle of a single block taller than a page — falls back to its first
  // continuing block, which is deterministic; two such pages of the same block share an anchor.
  const anchorCandidates = new Map<number, BlockRecord[]>();
  for (const block of blocks) {
    if (!mappedNodeKeys.has(block.nodeKey) || isNotRendered({ textLines: input.raw.textLines }, block)) continue;
    const list = anchorCandidates.get(block.page) ?? [];
    list.push(block);
    anchorCandidates.set(block.page, list);
  }
  const pages: PageRecord[] = input.raw.pages.map((page, index) => {
    const onPage = anchorCandidates.get(page.pageNumber) ?? [];
    const first = onPage.find((b) => b.fragmentIndex === 0) ?? onPage[0];
    const identity = first ? blockKey({ authorId: first.authorId, blockSignature: first.blockSignature }) : null;
    return {
      ...page,
      epoch: input.collector.pages[index]?.epoch ?? 0,
      blank: page.blank,
      incomingBreakCause: causes[index]?.incoming ?? {
        kind: index === 0 ? "document-start" : "unknown",
        determinedBy: index === 0 ? "document-boundary" : "undetermined",
        cascadeHint: null,
      },
      outgoingBreakCause: causes[index]?.outgoing ?? {
        kind: index === input.raw.pages.length - 1 ? "document-end" : "unknown",
        determinedBy: index === input.raw.pages.length - 1 ? "document-boundary" : "undetermined",
        cascadeHint: null,
      },
      firstSemanticBlockKey: identity,
      fill: page.blank ? { vertical: 0, topGap: 0, net: 0, occupied: 0, area: 0 } : page.fill,
    };
  });

  const firstBlockBySid = new Map<string, string>();
  for (const block of blocks) if (block.sid && !firstBlockBySid.has(block.sid)) firstBlockBySid.set(block.sid, block.nodeKey);
  const firstBlockBySourceIndex = new Map<number, string>();
  if (!input.sourceMapInjection) {
    for (const raw of input.raw.blocks) {
      const source = fallbackSourceByIdentity.get(raw.sourceIdentity);
      if (source && !firstBlockBySourceIndex.has(source.sourceBlockIndex)) {
        firstBlockBySourceIndex.set(source.sourceBlockIndex, raw.nodeKey);
      }
    }
  }
  // What each source block printed, over all of its fragments in order (RawBlock.printSegments),
  // and which of its source runs that covers. The runs of a block are placed IN ORDER on its own
  // text, each at the first occurrence after the one before (after `printedKey`), so of two
  // identical runs the hidden one is excluded and the printed one kept — a containment test kept
  // both or dropped both. A run placed on text that did not print (a span or paragraph the
  // stylesheet hides with display: none, visibility: hidden or opacity: 0) is excluded like a run
  // inside a <script>, `not-rendered:not-printed`. A run whose text the page does not hold at all —
  // a footnote the paginator moved out of the block, text a script replaced — has no place and is
  // measured, as before: absence is no evidence that the source text is hidden. The in-flow
  // original of a running element with a source id (`marginCopies > 0`) prints in the margins.
  const fragmentsByIdentity = new Map<string, RawBlock[]>();
  for (const raw of input.raw.blocks) {
    const list = fragmentsByIdentity.get(raw.sourceIdentity) ?? [];
    list.push(raw);
    fragmentsByIdentity.set(raw.sourceIdentity, list);
  }
  const identityBySourceIndex = new Map<number, string>();
  if (!input.sourceMapInjection) {
    for (const [identity, source] of fallbackSourceByIdentity) identityBySourceIndex.set(source.sourceBlockIndex, identity);
  }
  // The text of an inline footnote is listed at its call, so a run of it is known by its place, too, and
  // with it the part of the note, and so the page, that each piece of the run is printed on.
  interface Placement { text: string; printed: boolean[]; footnote: (number | undefined)[]; cursor: number }
  const placementByIdentity = new Map<string, Placement | null>();
  const placementOf = (identity: string): Placement | null => {
    if (placementByIdentity.has(identity)) return placementByIdentity.get(identity) ?? null;
    const fragments = fragmentsByIdentity.get(identity) ?? [];
    let placement: Placement | null = null;
    if (!fragments.some((raw) => raw.marginCopies > 0) && fragments.some((raw) => raw.printSegments !== undefined)
      && fragments.some((raw) => (raw.printSegments ?? []).some((segment) => !segment.printed || segment.footnote !== undefined))) {
      placement = { text: "", printed: [], footnote: [], cursor: 0 };
      for (const raw of fragments) {
        for (const segment of raw.printSegments ?? [{ text: raw.plainText, printed: true, footnote: undefined }]) {
          const key = printedKey(segment.text);
          placement.text += key;
          for (let i = 0; i < key.length; i += 1) { placement.printed.push(segment.printed); placement.footnote.push(segment.footnote); }
        }
      }
    }
    placementByIdentity.set(identity, placement);
    return placement;
  };
  const UNLISTED_TEXT_REASONS = new Set(["not-rendered:script", "not-rendered:style", "not-rendered:template"]);
  /** `printed` is false only for a run placed on text that did not print. */
  const placeRun = (identity: string, text: string): { printed: boolean; footnote?: { part: number; from: number }[] } => {
    const placement = placementOf(identity);
    const key = printedKey(text);
    const at = placement === null || key.length === 0 ? -1 : placement.text.indexOf(key, placement.cursor);
    if (placement === null || at < 0) return { printed: true };
    placement.cursor = at + key.length;
    const parts = placement.footnote.slice(at, at + key.length)
      .flatMap((part, from, all) => part === undefined || part === all[from - 1] ? [] : [{ part, from }]);
    return { printed: placement.printed.slice(at, at + key.length).some(Boolean), ...(parts.length > 0 ? { footnote: parts } : {}) };
  };
  const textRuns: TextRun[] = input.sourceModel.runs.flatMap((run) => {
    const blockKeyValue = input.sourceMapInjection
      ? run.sid ? firstBlockBySid.get(run.sid) : undefined
      : firstBlockBySourceIndex.get(run.sourceBlockIndex);
    if (!blockKeyValue) return [];
    const { sid: _sid, sourceBlockIndex: _sourceBlockIndex, ...textRun } = run;
    const identity = input.sourceMapInjection ? run.sid : identityBySourceIndex.get(run.sourceBlockIndex);
    if (!textRun.excluded) {
      const placed = identity ? placeRun(identity, textRun.text) : { printed: true };
      if (placed.printed && placed.footnote) return [{ ...textRun, blockKey: blockKeyValue, footnote: placed.footnote }];
      if (!placed.printed) {
        return [{ ...textRun, excluded: true, excludeReason: "not-rendered:not-printed", blockKey: blockKeyValue }];
      }
    } else if (identity && !UNLISTED_TEXT_REASONS.has(textRun.excludeReason ?? "")) {
      // Excluded by its tag, but present in the page's text (a <noscript>'s raw text, an SVG
      // <title>): it takes its place, so that a later run is not placed on it. Script and style
      // text is never listed by the collector and takes none.
      placeRun(identity, textRun.text);
    }
    return [{ ...textRun, blockKey: blockKeyValue }];
  });
  // SVG identity is joined here, not in the page: `svgRootKey` hashes the canonicalised markup
  // after the paginator's `data-ref` nonce is stripped, and a hash computed inside the document
  // under test would be one more thing that document could answer for itself.
  //
  // `targetKey` is run-local addressing and deliberately a counter; `svgTextKey` is the identity
  // that travels into fingerprints. Keeping them apart is not tidiness — conflating them was a
  // measured defect, ten mis-attributions against one.
  let svgTargetCounter = 0;
  // Two passes, because the group is a property of the DOCUMENT, not of one record. Two
  // structurally identical inline SVGs get the same `svgRootKey` on purpose — which of two
  // identical objects is meant is not a well-formed question — and their labels therefore share
  // `svgTextKey` across records. Counting the group inside one record reported 1 for exactly the
  // collision the field exists for.
  const svgKeys = input.raw.svg.map((raw) => {
    const rootKey = svgRootKey({ authorId: raw.sourceIdentity, outerHtml: raw.outerHtml });
    return {
      rootKey,
      textKeys: raw.texts.map((text) =>
        svgTextKey({ svgRootKey: rootKey, authorId: text.sourceIdentity, textSignature: text.signature })),
    };
  });
  const svgGroupSize = new Map<string, number>();
  for (const entry of svgKeys) {
    for (const key of entry.textKeys) svgGroupSize.set(key, (svgGroupSize.get(key) ?? 0) + 1);
  }
  const svg: SvgRecord[] = input.raw.svg.map((raw, svgIndex) => {
    const { sourceIdentity: _rootId, outerHtml: _outerHtml, texts, ...rest } = raw;
    const { rootKey, textKeys } = svgKeys[svgIndex]!;
    return {
      ...rest,
      sourceKey: rootKey,
      texts: texts.map((text, index) => {
        const { sourceIdentity: _textId, signature: _signature, ...target } = text;
        svgTargetCounter += 1;
        const key = textKeys[index]!;
        return {
          ...target,
          targetKey: `bt${String(svgTargetCounter).padStart(3, "0")}`,
          svgTextKey: key,
          ambiguityGroupSize: svgGroupSize.get(key) ?? 1,
          ink: {
            T: { count: 0, maskHash: "" },
            T0: { count: 0, maskHash: "" },
          },
        };
      }),
    };
  });
  const requested = new Set(input.resources.map((resource) => resource.resolvedUri));
  const uriRefs: UriRef[] = input.sourceModel.uriRefs.map((ref, index) => ({
    ...ref,
    nodeKey: `uri:${index}`,
    requested: requested.has(ref.resolvedUri),
  }));

  // The optional figure inventory needs authored source addresses, even when its geometry is
  // incomplete. --no-source-map and partially bound source models must not emit empty or orphan
  // SIDs: those would invalidate the entire snapshot and prevent unrelated legacy checks from
  // running. An absent inventory is an explicit decline for enabled figure rules.
  const hasFigureSource = (sid: string): boolean =>
    sid.length > 0 && Object.hasOwn(input.sourceMap, sid) && input.sourceMap[sid] !== undefined;
  const figureScriptsVerified = !input.sourceModel.scriptBearing || input.runtimeFigureVerification?.verified === true;
  const figureStructurallyComplete = input.sourceModel.figureIndex.complete
    || (input.sourceModel.figureIndexStructuralComplete === true && figureScriptsVerified);
  const figureIndexAvailable = input.sourceMapInjection && figureStructurallyComplete && figureScriptsVerified &&
    input.sourceModel.figureIndex.figures.every(figure =>
      hasFigureSource(figure.sid) && figure.captionSids.every(hasFigureSource)) &&
    input.sourceModel.figureIndex.referenceBlocks.every(block => hasFigureSource(block.sid));
  // The first observed condition that withheld the inventory. Diagnostic only: availability above
  // is decided without it.
  const figureIndexDecline = figureIndexAvailable ? null
    : !input.sourceMapInjection ? "source-id injection is off"
    : !figureScriptsVerified ? (input.runtimeFigureVerification?.detail
      || (input.runtimeFigureVerification ? "executable scripts present; runtime figure tree not verified"
        : "executable scripts present; no runtime verification ran"))
    : !figureStructurallyComplete ? "figure markup outside the indexable structure"
    : "a figure, caption or reference block has no source id";

  // HTML rowspan="0" is valid row-group growth, not a unit span. Raw authored values can also
  // be NaN, zero or fractional even when the browser recovers. The inventory represents positive
  // integer spans only. A table with another value, in the source or in any rendered fragment, keeps
  // its entry without rows and says so; replacing the value with 1 would judge another table, and
  // withholding the inventory silenced every other table of the document.
  const representableSpans = (rows: readonly { cells: readonly { colSpan: number; rowSpan: number }[] }[]): boolean =>
    rows.every(row => row.cells.every(cell => [cell.colSpan, cell.rowSpan].every(span => Number.isSafeInteger(span) && span >= 1)));
  const tableIndexAvailable = input.sourceMapInjection && input.raw.tables !== undefined;
  const indexedTables = !tableIndexAvailable ? [] : input.sourceModel.tableIndex.tables.map(table => {
    const fragments = input.raw.tables!.filter(fragment => fragment.sid === table.sid);
    return representableSpans(table.rows) && fragments.every(fragment => representableSpans(fragment.rows))
      ? { ...table, fragments }
      : { sid: table.sid, headerRowSids: [], rows: [], fragments: [], unsupportedSpans: true as const };
  });

  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    meta: {
      renderer: input.renderer,
      browserVersion: input.browserVersion,
      layoutSource: input.layoutSource,
      platform: input.platform,
      locale: input.locale,
      inputIdentity: input.inputIdentity,
      freezeSignature: input.freezeSignature,
      freezeRetries: input.freezeRetries,
      epochCount: input.collector.epochCount,
      interventions: [
        "animations-disabled",
        ...(input.sourceMapInjection ? ["source-id-injection"] : []),
        "pagedjs-pagination",
        ...(input.evidenceOverlayApplied && input.sourceMapInjection ? ["evidence-overlay"] : []),
      ],
    },
    source: {
      map: input.sourceMapInjection ? input.sourceMap : {},
      parser: "parse5@8",
      complete: input.sourceMapInjection,
      injectedAttribute: "data-bl-sid",
      collisionChecked: input.sourceMapInjection,
      ...(input.originalSourceMap === undefined ? {} : { originalMap: input.originalSourceMap }),
      ...(input.originalSourceAmbiguity === undefined ? {} : { originalAmbiguity: input.originalSourceAmbiguity }),
      input: sourceInput,
      provenance: sourceProvenance,
      ...(input.sourceFiles === undefined ? {} : { files: input.sourceFiles }),
    },
    ...(figureIndexDecline ? { figureIndexDecline } : {}),
    ...(figureIndexAvailable ? { figureIndex: {
      ...input.sourceModel.figureIndex,
      complete: input.sourceMapInjection && figureStructurallyComplete && figureScriptsVerified && input.raw.figureBodies !== undefined,
      figures: input.sourceModel.figureIndex.figures.map(figure => ({ ...figure,
        bodyFragments: figure.body?.tag === "table" ? measuredTableBodyFragments({
          fragments: indexedTables.find(table => table.sid === figure.body?.tableSid)?.fragments ?? [],
        }, figure.body.identity) : (input.raw.figureBodies ?? []).filter(body => body.sid === figure.sid).map(body => ({
          page: body.page, box: body.box, visible: body.visible,
          ...(body.nonRendered ? { nonRendered: true } : {}),
          identity: figureBodyIdentity(body.tag, body.authorId, body.value),
        })),
      })),
    } } : {}),
    ...(tableIndexAvailable ? { tableIndex: {
      complete: input.sourceModel.tableIndex.complete && input.raw.tables!.every(table =>
        table.sid !== null && input.sourceModel.tableIndex.tables.some(source => source.sid === table.sid)),
      tables: indexedTables,
    } } : {}),
    pages,
    blocks,
    textLines: input.raw.textLines,
    textRuns,
    ...((input.raw.footnotes ?? []).length > 0 ? { footnotes: input.raw.footnotes! } : {}),
    svg,
    uriRefs,
    resources: input.resources,
    notMeasured: [],
  };
}

export function inputIdentity(input: {
  html: string;
  browserVersion: string;
  platform: string;
  fontFamilies: string[];
  resources: readonly ResourceRecord[];
  redirects?: { from: string; to: string; status: number }[];
}): InputIdentity {
  const resources = input.resources
    .map(({ resolvedUri, status, bytes, sha256: digest, outcome }) => ({ resolvedUri, status, bytes, sha256: digest, outcome }))
    .sort((a, b) => a.resolvedUri.localeCompare(b.resolvedUri) ||
      (a.status ?? -1) - (b.status ?? -1) || a.outcome.localeCompare(b.outcome) ||
      (a.sha256 ?? "").localeCompare(b.sha256 ?? ""));
  return {
    html: sha256(input.html),
    resources,
    resourcesHash: sha256(JSON.stringify(resources)),
    browserVersion: input.browserVersion,
    platform: input.platform,
    fontFamilies: input.fontFamilies,
    systemFontIds: [],
    redirects: [...(input.redirects ?? [])].sort((a, b) =>
      a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.status - b.status,
    ),
  };
}
