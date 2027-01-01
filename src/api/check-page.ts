/** Public host-page adapter. It observes an already-opened page and writes only its PNG artifact. */

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT_CODE_BY_VERDICT, type RunVerdict } from "../core/enums.ts";
import { MAX_DRIFT_DETAILS, computeScreenDriftDetails, summarizeDriftDetails } from "../web/drift.ts";
import { evaluateScreenTargets, screenFindings } from "../web/evaluate.ts";
import { validateCheckPageOptions } from "../web/options.ts";
import { digestBrowserSample, sha, stable, unsampledCount, type BrowserRawSample, type BrowserRawTarget, type RawSample, type RawSampleSignature } from "../web/raw-sample.ts";
import { verifyBinding, type Binding } from "../web/receipt.ts";
import {
  SCREEN_REPORT_SCHEMA_VERSION,
  type CheckPageOptions,
  type HostBuildContainerBinding,
  type PublicScreenReport,
  type ScreenCheckResult,
  type ScreenDriftDetail,
  type ScreenInfrastructureEvent,
  type ScreenRuleId,
  type StructuralPage,
} from "../web/types.ts";

export { computeScreenDriftDetails } from "../web/drift.ts";
export { verifyOutputReceipt } from "../web/receipt.ts";

const MAX_SIGNATURE_TEXT_BYTES = 1_024 * 1_024;
const MAX_SIGNATURE_ANCESTORS = 64;
const MAX_STABILIZATION_ATTEMPTS = 20;
const PHASE_BOUND_FLOOR_MS = 10_000;
const PHASE_BOUND_FACTOR = 5;
const DEFAULT_SMALL_TEXT_PX = 12;
const DEFAULT_SMALL_TOUCH_PX = 24;

const CSS_COLOR_SPACES = new Set([
  "srgb", "srgb-linear", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020", "xyz", "xyz-d50", "xyz-d65",
]);

const COLOR_NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/u;
// Channel grammar per color function (CSS Color 4): n = number, p = percentage, a = angle (hue
// only), x = none. Legacy comma syntax exists only for rgb()/hsl() and has no `none`.
const COLOR_CHANNELS: ReadonlyMap<string, readonly string[]> = new Map([
  ["rgb", ["npx", "npx", "npx"]], ["rgba", ["npx", "npx", "npx"]], ["hsl", ["nax", "npx", "npx"]], ["hsla", ["nax", "npx", "npx"]],
  ["hwb", ["nax", "npx", "npx"]], ["lab", ["npx", "npx", "npx"]], ["oklab", ["npx", "npx", "npx"]], ["lch", ["npx", "npx", "nax"]],
  ["oklch", ["npx", "npx", "nax"]], ["color", ["npx", "npx", "npx"]],
]);
const LEGACY_COLOR_CHANNELS: ReadonlyMap<string, readonly string[]> = new Map([
  ["rgb", ["np", "np", "np"]], ["rgba", ["np", "np", "np"]], ["hsl", ["na", "p", "p"]], ["hsla", ["na", "p", "p"]],
]);

function colorChannelKind(token: string): string | null {
  if (token === "none") return "x";
  if (token.endsWith("%")) return COLOR_NUM_RE.test(token.slice(0, -1)) ? "p" : null;
  const angle = /^(.*?)(?:deg|grad|rad|turn)$/u.exec(token);
  if (angle) return COLOR_NUM_RE.test(angle[1]!) ? "a" : null;
  return COLOR_NUM_RE.test(token) ? "n" : null;
}
function colorChannelsValid(tokens: readonly string[], kinds: readonly string[]): boolean {
  return tokens.length === kinds.length && tokens.every((token, index) => { const kind = colorChannelKind(token); return kind !== null && kinds[index]!.includes(kind); });
}

function parseAlphaToken(token: string): number | null {
  const trimmed = token.trim().toLowerCase();
  if (trimmed === "none") return 0;
  if (trimmed.endsWith("%")) {
    const raw = trimmed.slice(0, -1);
    if (!COLOR_NUM_RE.test(raw)) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 && num <= 100 ? num / 100 : null;
  }
  if (!COLOR_NUM_RE.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) && num >= 0 && num <= 1 ? num : null;
}

/**
 * Parses the alpha channel (0..1) of a CSS Color 3 or CSS Color 4 computed color string, with the
 * channel grammar of each color function (an angle is only a hue). Returns null for unrecognized or
 * non-solid paint syntax (e.g. url(#gradient)), failing closed. The in-page sampler carries a copy
 * of this parser; a live differential test keeps both on one table.
 */
export function parseCssColorAlpha(color: string): number | null {
  const trimmed = color.trim().toLowerCase();
  if (trimmed === "transparent") return 0;
  const fnMatch = /^([a-z]+)\(([^()]+)\)$/u.exec(trimmed);
  if (!fnMatch) return null;
  const fn = fnMatch[1]!;
  const body = fnMatch[2]!.trim();
  const modern = COLOR_CHANNELS.get(fn);
  if (!modern) return null;
  if (body.includes(",")) {
    const legacy = LEGACY_COLOR_CHANNELS.get(fn);
    if (!legacy) return null;
    const parts = body.split(",").map((part) => part.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    if (!colorChannelsValid(parts.slice(0, 3), legacy)) return null;
    return parts.length === 4 ? parseAlphaToken(parts[3]!) : 1;
  }
  const slashParts = body.split("/");
  if (slashParts.length > 2) return null;
  let tokens = slashParts[0]!.trim().split(/\s+/u).filter(Boolean);
  if (fn === "color") {
    if (!CSS_COLOR_SPACES.has(tokens[0] ?? "")) return null;
    tokens = tokens.slice(1);
  }
  if (!colorChannelsValid(tokens, modern)) return null;
  return slashParts.length === 2 ? parseAlphaToken(slashParts[1]!) : 1;
}

function pngSize(bytes: Uint8Array): { widthPx: number; heightPx: number } | null {
  if (bytes.length < 24 || Buffer.from(bytes.subarray(0, 8)).compare(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) !== 0) return null;
  return { widthPx: Buffer.from(bytes).readUInt32BE(16), heightPx: Buffer.from(bytes).readUInt32BE(20) };
}
function safeUrl(raw: string): string {
  try { const url = new URL(raw); url.search = ""; url.hash = ""; return url.toString(); }
  catch { return "about:invalid"; }
}
/** First line of a driver error, bounded, with query strings and fragments cut from URLs. */
function driverErrorText(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const line = (raw.split("\n")[0] ?? "").replace(/(https?:\/\/[^\s?#]*)[?#]\S*/gu, "$1");
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}
/**
 * Waits for one driver call within a bound. A call that rejects (a closed page, a destroyed
 * context) is reported as `error`, never thrown: it becomes an infrastructure result.
 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<{ value: T | null; timedOut: boolean; error: string | null }> {
  let timer: NodeJS.Timeout | null = null;
  try { const value = await Promise.race([promise, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]); return { value, timedOut: value === null, error: null }; }
  catch (error) { return { value: null, timedOut: false, error: driverErrorText(error) }; }
  finally { if (timer) clearTimeout(timer); }
}

/** Private sampler input. `colorProbe` lets the differential test run the in-page color parser on a table. */
export interface SampleInput { maxTargets: number; allowed: string[]; overlays: string[]; containers: string[]; fullPage: boolean; siblingOverlap: boolean; colorProbe?: string[] }

/** One in-page sample of the host page. Exported for tests only; not part of the public index. */
export async function samplePage(page: StructuralPage, input: SampleInput): Promise<RawSample> {
  const sampled: BrowserRawSample = await page.evaluate(async (options) => {
    type Box = { x: number; y: number; width: number; height: number };
    type Edges = { left: number; top: number; right: number; bottom: number };
    const sx = window.scrollX;
    const sy = window.scrollY;
    const coordSystem: "css-viewport-pixels" | "css-document-pixels" = options.fullPage ? "css-document-pixels" : "css-viewport-pixels";
    const toBox = (r: DOMRect): Box | null =>
      Number.isFinite(r.x) && Number.isFinite(r.y) && r.width >= 0 && r.height >= 0
        ? { x: options.fullPage ? r.x + sx : r.x, y: options.fullPage ? r.y + sy : r.y, width: r.width, height: r.height }
        : null;
    const contained = (outer: Edges, inner: Edges): "none" | "partial" | "outside" => {
      const left = Math.max(outer.left, inner.left), top = Math.max(outer.top, inner.top), right = Math.min(outer.right, inner.right), bottom = Math.min(outer.bottom, inner.bottom);
      if (right <= left || bottom <= top) return "outside";
      return left === inner.left && top === inner.top && right === inner.right && bottom === inner.bottom ? "none" : "partial";
    };
    const domPath = (node: Element): string => { const parts: string[] = []; let cur: Element | null = node; while (cur && parts.length < 16) { const parentElement: Element | null = cur.parentElement; const i = parentElement ? [...parentElement.children].indexOf(cur) + 1 : 1; parts.push(`${cur.tagName.toLowerCase()}:nth-child(${i})`); cur = parentElement; } return parts.reverse().join(">"); };
    const selector = (node: Element, fallback: string): string => node.id ? `#${CSS.escape(node.id)}` : fallback;

    // Copy of parseCssColorAlpha (no closure can cross into the page); the live differential test
    // runs both on one table through SampleInput.colorProbe.
    const colorSpaces = new Set(["srgb", "srgb-linear", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020", "xyz", "xyz-d50", "xyz-d65"]);
    const colorNumRe = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/u;
    const colorChannels = new Map<string, readonly string[]>([
      ["rgb", ["npx", "npx", "npx"]], ["rgba", ["npx", "npx", "npx"]], ["hsl", ["nax", "npx", "npx"]], ["hsla", ["nax", "npx", "npx"]],
      ["hwb", ["nax", "npx", "npx"]], ["lab", ["npx", "npx", "npx"]], ["oklab", ["npx", "npx", "npx"]], ["lch", ["npx", "npx", "nax"]],
      ["oklch", ["npx", "npx", "nax"]], ["color", ["npx", "npx", "npx"]],
    ]);
    const legacyColorChannels = new Map<string, readonly string[]>([
      ["rgb", ["np", "np", "np"]], ["rgba", ["np", "np", "np"]], ["hsl", ["na", "p", "p"]], ["hsla", ["na", "p", "p"]],
    ]);
    const channelKind = (token: string): string | null => {
      if (token === "none") return "x";
      if (token.endsWith("%")) return colorNumRe.test(token.slice(0, -1)) ? "p" : null;
      const angle = /^(.*?)(?:deg|grad|rad|turn)$/u.exec(token);
      if (angle) return colorNumRe.test(angle[1]!) ? "a" : null;
      return colorNumRe.test(token) ? "n" : null;
    };
    const channelsValid = (tokens: readonly string[], kinds: readonly string[]): boolean =>
      tokens.length === kinds.length && tokens.every((token, index) => { const kind = channelKind(token); return kind !== null && kinds[index]!.includes(kind); });
    const parseAlphaToken = (token: string): number | null => {
      const t = token.trim().toLowerCase();
      if (t === "none") return 0;
      if (t.endsWith("%")) {
        const raw = t.slice(0, -1);
        if (!colorNumRe.test(raw)) return null;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 0 && n <= 100 ? n / 100 : null;
      }
      if (!colorNumRe.test(t)) return null;
      const n = Number(t);
      return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
    };
    const alpha = (color: string): number | null => {
      const trimmed = color.trim().toLowerCase();
      if (trimmed === "transparent") return 0;
      const fnMatch = /^([a-z]+)\(([^()]+)\)$/u.exec(trimmed);
      if (!fnMatch) return null;
      const fn = fnMatch[1]!; const body = fnMatch[2]!.trim();
      const modern = colorChannels.get(fn);
      if (!modern) return null;
      if (body.includes(",")) {
        const legacy = legacyColorChannels.get(fn);
        if (!legacy) return null;
        const parts = body.split(",").map((part) => part.trim());
        if (parts.length !== 3 && parts.length !== 4) return null;
        if (!channelsValid(parts.slice(0, 3), legacy)) return null;
        return parts.length === 4 ? parseAlphaToken(parts[3]!) : 1;
      }
      const sp = body.split("/"); if (sp.length > 2) return null;
      let tokens = sp[0]!.trim().split(/\s+/u).filter(Boolean);
      if (fn === "color") { if (!colorSpaces.has(tokens[0] ?? "")) return null; tokens = tokens.slice(1); }
      if (!channelsValid(tokens, modern)) return null;
      return sp.length === 2 ? parseAlphaToken(sp[1]!) : 1;
    };
    const svgPaintAlpha = (paint: string, opacity: string): number | null => { if (paint.trim() === "none") return 0; const paintAlpha = alpha(paint); const componentOpacity = Number(opacity); return paintAlpha === null || !Number.isFinite(componentOpacity) || componentOpacity < 0 || componentOpacity > 1 ? null : paintAlpha * componentOpacity; };
    // rotate, scale and translate are properties of their own and leave `transform` at none; a motion
    // path turns its element too. Upright boxes stay measured: no turn but full ones, a positive scale, no depth.
    const individualTransform = (style: CSSStyleDeclaration): boolean => {
      // The values apart: a space inside a function, also a nested one, separates none.
      const outer = (name: string): string[] => {
        const text = style.getPropertyValue(name), parts = [""]; let depth = 0;
        for (const char of text === "none" ? "" : text) {
          if (char === "(") depth++; else if (char === ")") depth--;
          if (char === " " && depth === 0) parts.push(""); else parts[parts.length - 1] += char;
        }
        return parts.filter(Boolean);
      };
      const turn = outer("rotate").at(-1), scale = outer("scale").map(Number), depth = outer("translate")[2];
      return (turn !== undefined && Number.parseFloat(turn) % 360 !== 0) || scale.some((n, axis) => !(n > 0) || (axis === 2 && n !== 1)) || (depth !== undefined && Number.parseFloat(depth) !== 0) || !["", "none"].includes(style.getPropertyValue("offset-path"));
    };
    const transform = (style: CSSStyleDeclaration): string | null => { if (individualTransform(style)) return "unsupported-transform"; const v = style.transform; if (v === "none") return null; const match = v.match(/^matrix\(([^)]+)\)$/u); if (!match) return "unsupported-transform"; const n = match[1]!.split(",").map(Number); return n.length === 6 && Number.isFinite(n[0]) && Number.isFinite(n[3]) && n[0]! > 0 && n[3]! > 0 && n[1] === 0 && n[2] === 0 ? null : "unsupported-transform"; };
    const matchCount = (selectors: string[]): number[] => selectors.map((s) => { try { return document.querySelectorAll(s).length; } catch { return -1; } });
    const allowedCounts = matchCount(options.allowed), overlayCounts = matchCount(options.overlays);
    const isMatch = (node: Element, selectors: string[]): boolean => selectors.some((s) => { try { return node.matches(s) || !!node.closest(s); } catch { return false; } });
    // An allowed scroll container exempts only itself (its own horizontal overflow) and the
    // clipping it causes; its descendants stay measured.
    const isSelf = (node: Element, selectors: string[]): boolean => selectors.some((s) => { try { return node.matches(s); } catch { return false; } });
    // An exception that matches the document root or body exempts the whole page.
    const rootMatch = (selectors: string[]): boolean[] => selectors.map((s) => { try { return document.documentElement.matches(s) || !!document.body?.matches(s); } catch { return false; } });
    const containerIndex = (node: Element): number | null => { for (let i = 0; i < options.containers.length; i++) { try { if (node.closest(options.containers[i]!)) return i; } catch { return null; } } return null; };

    const visibleArea = options.fullPage
      ? new DOMRect(0, 0, Math.max(window.innerWidth, document.documentElement.scrollWidth), Math.max(window.innerHeight, document.documentElement.scrollHeight))
      : new DOMRect(0, 0, window.innerWidth, window.innerHeight);

    const paintValues = (style: CSSStyleDeclaration): string[] => [style.color, style.getPropertyValue("-webkit-text-fill-color"), style.backgroundColor, style.fill, style.getPropertyValue("fill-opacity"), style.stroke, style.getPropertyValue("stroke-opacity"), style.fontFamily, style.fontSize, style.fontWeight, style.fontStyle, style.fontStretch, style.fontKerning, style.lineHeight, style.letterSpacing, style.wordSpacing, style.opacity, style.filter, style.backdropFilter, style.maskImage, style.webkitMaskImage, style.clipPath, style.clip, style.transform, ...["rotate", "scale", "translate", "offset-path"].map((name) => style.getPropertyValue(name))];
    let signatureTextBytes = 0; let signatureTextComplete = true; let ancestorSignatureComplete = true;
    const nodes = [...document.querySelectorAll("*")]; const capped = nodes.length > options.maxTargets; const selected = nodes.slice(0, options.maxTargets);

    const INTERACTIVE_TAGS = new Set(["button", "select", "textarea", "summary"]);
    const INTERACTIVE_ROLES = new Set(["button", "link", "checkbox", "radio", "switch", "tab"]);
    const RUNNING_TEXT_INTERACTIVE = 'a[href], button, [role="link"], [role="button"]';
    // Of the elements inside an <svg>, only these draw with their own fill and stroke, and an <a> that
    // holds text of a <text>. A container (svg, g, switch, use, any other a) hands both down, and a
    // picture ignores them.
    const SVG_SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
    const SVG_TEXT = new Set(["text", "tspan", "textPath"]);
    const REPLACED_TAGS = new Set(["img", "video", "canvas", "input", "button", "select", "textarea", "iframe", "svg"]);

    const isInteractiveControl = (node: Element, tag: string): boolean => {
      if (INTERACTIVE_TAGS.has(tag)) return true;
      if (tag === "input" && (node.getAttribute("type") ?? "").toLowerCase() !== "hidden") return true;
      const role = (node.getAttribute("role") ?? "").trim().toLowerCase();
      if (INTERACTIVE_ROLES.has(role)) return true;
      if (tag === "a" && node.hasAttribute("href")) {
        // An inline link surrounded by running text is exempt from the minimum touch-target size,
        // whatever its container's tag; a link that is the only text of its block (a navigation
        // list item) or stands among other links and separators only (an inline navigation row, a
        // breadcrumb, a footer link row) is measured.
        return !(getComputedStyle(node).display === "inline" && inRunningText(node));
      }
      return false;
    };
    // Running text is visible text of the link's block (its nearest ancestor that is not inline or
    // contents) outside any interactive element, and only text with at least one letter or digit:
    // separators (|, ›, ·, /, », -) and whitespace between links are not running text, nor are the
    // labels of neighbouring links or buttons (an inline navigation, breadcrumb or footer link row).
    // A link inside a navigation landmark is navigation, never running text (a breadcrumb's plain
    // current-page item does not turn the trail into prose). The answer is per block, so it is
    // computed once per block (a block with many inline links stays linear).
    const runningTextByBlock = new Map<Element, boolean>();
    const RUNNING_TEXT_CHAR = /[\p{L}\p{N}]/u;
    const inRunningText = (node: Element): boolean => {
      if (node.closest('nav, [role="navigation"]')) return false;
      let block = node.parentElement;
      while (block && ["inline", "contents"].includes(getComputedStyle(block).display)) block = block.parentElement;
      if (!block) return false;
      const cached = runningTextByBlock.get(block);
      if (cached !== undefined) return cached;
      let found = false;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text && !found; text = walker.nextNode()) {
        if (!RUNNING_TEXT_CHAR.test(text.textContent ?? "")) continue;
        const owner = text.parentElement?.closest(RUNNING_TEXT_INTERACTIVE) ?? null;
        if (owner === null || !block.contains(owner)) found = true;
      }
      runningTextByBlock.set(block, found);
      return found;
    };
    // An element with display: contents has no box of its own, but its direct text renders: its
    // geometry is the union of that text's line boxes (null without visible direct text).
    const contentsTextRect = (node: Element, style: CSSStyleDeclaration): DOMRect | null => {
      if (style.display !== "contents") return null;
      const rects = [...node.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? "").trim().length > 0).flatMap((text) => {
        const range = document.createRange(); range.selectNodeContents(text); return [...range.getClientRects()];
      }).filter((rect) => rect.width > 0 && rect.height > 0);
      if (rects.length === 0) return null;
      const left = Math.min(...rects.map((r) => r.left)), top = Math.min(...rects.map((r) => r.top));
      return new DOMRect(left, top, Math.max(...rects.map((r) => r.right)) - left, Math.max(...rects.map((r) => r.bottom)) - top);
    };

    // Content the browser does not render: the body of a closed <details> (its first direct
    // <summary> stays rendered; every closed ancestor counts) and the contents of an element with
    // content-visibility: hidden. display: contents is not a reason by itself (its children render).
    const notRendered = (node: Element): boolean => {
      let child: Element = node;
      for (let ancestor = node.parentElement; ancestor; child = ancestor, ancestor = ancestor.parentElement) {
        if (ancestor instanceof HTMLDetailsElement && !ancestor.open) {
          const summary = [...ancestor.children].find((candidate) => candidate.tagName === "SUMMARY");
          if (child !== summary) return true;
        }
        if (getComputedStyle(ancestor).contentVisibility === "hidden") return true;
      }
      return false;
    };
    // content-visibility: auto skips painting contents away from the viewport; a full-page capture
    // does not paint them either, so inside the capture area they are not rendered evidence.
    const skippedByContentVisibilityAuto = (node: Element): boolean => {
      let ancestor = node.parentElement;
      while (ancestor && getComputedStyle(ancestor).contentVisibility !== "auto") ancestor = ancestor.parentElement;
      if (!ancestor || typeof node.checkVisibility !== "function") return false;
      return node.checkVisibility() && !node.checkVisibility({ contentVisibilityAuto: true });
    };

    // Effective opacity of a target: opacity and every filter opacity() multiplied along the
    // ancestor chain. null when a value is not a finite number in [0, 1] (fail closed).
    const filterOpacityRe = /opacity\(\s*([^)]*?)\s*\)/giu;
    // Inside a shadow root the chain goes on at its host.
    const above = (part: Node): Element | null => part.parentElement ?? (part.parentNode instanceof ShadowRoot ? part.parentNode.host : null);
    const effectiveOpacity = (node: Element): number | null => {
      let product = 1;
      for (let part: Element | null = node; part; part = above(part)) {
        const ps = getComputedStyle(part);
        const op = Number(ps.opacity);
        if (!Number.isFinite(op) || op < 0 || op > 1) return null;
        product *= op;
        for (const match of ps.filter.matchAll(filterOpacityRe)) {
          const raw = match[1]!;
          const value = raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw);
          if (raw === "" || !Number.isFinite(value) || value < 0) return null;
          product *= Math.min(1, value);
        }
      }
      return product;
    };

    // Content the sample does not enter. Anything drawn inside the capture area counts, so a page never
    // becomes clean by keeping its content in a shadow root. What the check excludes in the document
    // itself is excluded here too: hidden, transparent and visually hidden content (a route announcer),
    // and slotted children, which are measured where they stand.
    const inCapture = (rect: DOMRect): boolean => rect.width > 0 && rect.height > 0 && contained(visibleArea, options.fullPage ? new DOMRect(rect.x + sx, rect.y + sy, rect.width, rect.height) : rect) !== "outside";
    // checkVisibility() does not know the opacity a filter gives.
    const shows = (el: Element, visibilityProperty = true): boolean => (typeof el.checkVisibility !== "function" || el.checkVisibility({ opacityProperty: true, visibilityProperty, contentVisibilityAuto: true })) && effectiveOpacity(el) !== 0;
    // An element with display: contents has no box and is never "visible", so the nearest one with a box is
    // asked, but not for its visibility: that is the text's own parent's, also below a hidden element.
    const textShows = (text: Node): boolean => {
      let el = above(text);
      if (el && getComputedStyle(el).visibility !== "visible") return false;
      while (el && getComputedStyle(el).display === "contents") el = above(el);
      return !el || shows(el, false);
    };
    // A form shows its controls as properties, so a control named shadowRoot stands in the way.
    const openRoot = (el: Element): ShadowRoot | null => el.shadowRoot instanceof ShadowRoot ? el.shadowRoot : null;
    /** Whether anything below `root` is drawn; null when it is too large to settle within the bound of one sample. */
    const drawsContent = (root: Node): boolean | null => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (part) => {
        if (!(part instanceof Element)) return NodeFilter.FILTER_ACCEPT;
        const s = getComputedStyle(part), box = part.getBoundingClientRect();
        const visuallyHidden = s.position === "absolute" && box.width <= 1 && box.height <= 1 && (s.clip !== "auto" || s.clipPath !== "none");
        return s.display === "none" || visuallyHidden ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      });
      let visited = 0, settled = true;
      for (let part = walker.nextNode(); part; part = walker.nextNode()) {
        if (++visited > options.maxTargets) return null;
        if (part instanceof Element ? inCapture(part.getBoundingClientRect()) && shows(part) : visibleRects(part).some(inCapture) && textShows(part)) return true;
        const inner = part instanceof Element ? openRoot(part) : null;
        const drawn = inner !== null && drawsContent(inner);
        if (drawn) return true;
        if (drawn === null) settled = false;
      }
      return settled ? false : null;
    };

    // The clipping viewport of an <svg> in client CSS pixels: the content box of an outer <svg>;
    // for a nested <svg>, its x/y/width/height, which are in the user space of its parent element
    // (a transformed <g> included), mapped through that parent's screen CTM. null when the browser
    // cannot provide the mapping.
    const svgViewport = (svg: SVGSVGElement): Edges | null => {
      const owner = svg.ownerSVGElement;
      if (!owner) {
        const r = svg.getBoundingClientRect(); const st = getComputedStyle(svg);
        const px = (v: string): number => Number.parseFloat(v) || 0;
        return { left: r.left + px(st.borderLeftWidth) + px(st.paddingLeft), top: r.top + px(st.borderTopWidth) + px(st.paddingTop), right: r.right - px(st.borderRightWidth) - px(st.paddingRight), bottom: r.bottom - px(st.borderBottomWidth) - px(st.paddingBottom) };
      }
      const parent = svg.parentElement;
      const ctm = parent instanceof SVGGraphicsElement ? parent.getScreenCTM() : owner.getScreenCTM();
      if (!ctm) return null;
      const x = svg.x.animVal.value, y = svg.y.animVal.value, w = svg.width.animVal.value, h = svg.height.animVal.value;
      const corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([cx, cy]) => [ctm.a * cx! + ctm.c * cy! + ctm.e, ctm.b * cx! + ctm.d * cy! + ctm.f]);
      const xs = corners.map((c) => c[0]!), ys = corners.map((c) => c[1]!);
      return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
    };

    // How much larger than its layout the nearest box around `node` is drawn, along one axis (a transform).
    const drawnScale = (node: Element | null, axis: "x" | "y"): number => {
      let el = node;
      while (el instanceof HTMLElement && el.offsetWidth === 0) el = el.parentElement;
      if (!(el instanceof HTMLElement)) return 1;
      const rect = el.getBoundingClientRect();
      const [drawn, laidOut] = axis === "x" ? [rect.width, el.offsetWidth] : [rect.height, el.offsetHeight];
      return laidOut > 0 && Math.abs(drawn - laidOut) > 0.5 ? drawn / laidOut : 1;
    };
    // The overflow of <html>, and of a <body> below an <html> without one, belongs to the viewport.
    const scrollsViewport = (el: Element): boolean => {
      if (el === document.documentElement) return true;
      const root = getComputedStyle(document.documentElement);
      return el === document.body && root.overflowX === "visible" && root.overflowY === "visible";
    };
    // Whether content starts at the right (x) or the bottom (y) edge of a box, so that it is scrolled
    // to the other side: right-to-left text, vertical lines and a flex container that is reversed
    // along (flex-direction) or across (wrap-reverse).
    const startsAtFarEdge = (style: CSSStyleDeclaration): { x: boolean; y: boolean } => {
      const flow = style.display.endsWith("flex") ? `${style.flexDirection} ${style.flexWrap}` : "";
      const inline = (style.direction === "rtl") !== (style.writingMode === "sideways-lr") !== /^(?:row-reverse|column.* wrap-reverse)/u.test(flow);
      const block = style.writingMode.endsWith("-rl") !== /^(?:column-reverse|row.* wrap-reverse)/u.test(flow);
      return style.writingMode === "horizontal-tb" ? { x: inline, y: block } : { x: block, y: inline };
    };

    // Where an element's own overflow ends its content, per axis: `cuts` holds the edges that hide it
    // (hidden, clip), `scrolls` those a reader can scroll past (auto, scroll); an axis without such an
    // edge is open. null when both are. The edges are those of the padding box, where the
    // content ends and the border begins. overflow-clip-margin moves them, and only where both axes
    // say `clip`. Nobody can scroll to what lies before the start of a scroll axis (the top of a
    // centred dialog higher than its container), so there it has a cut as well.
    const OPEN_EDGE_PX = 1e9;
    // offsetWidth is a whole number and a transform is computed in floats, so an edge moved in from
    // the border box is known to about this much. Without it, content that ends at the border is cut.
    const EDGE_SLACK_PX = 0.1;
    // Entries of a list are often pulled one pixel over each other, the first one over the start.
    const START_SLACK_PX = 1.1;
    const clipEdges = (el: Element, style: CSSStyleDeclaration): { cuts: Edges; scrolls: Edges } | null => {
      const hides = (value: string): boolean => value === "hidden" || value === "clip";
      if (style.overflowX === "visible" && style.overflowY === "visible") return null;
      // overflow does nothing on an inline box.
      if ((style.display === "inline" || style.display === "contents") && !REPLACED_TAGS.has(el.localName)) return null;
      const rect = el.getBoundingClientRect();
      let area: Edges | null = el instanceof SVGSVGElement ? svgViewport(el) : null;
      if (!area) {
        const px = (name: string): number => Number.parseFloat(style.getPropertyValue(name)) || 0;
        // Collapsed borders are shared: half of the computed width lies inside this box.
        const shared = style.borderCollapse === "collapse" && /^(?:inline-)?table(?:-cell)?$/u.test(style.display) ? 0.5 : 1;
        const margin = style.overflowX === "clip" && style.overflowY === "clip" ? style.getPropertyValue("overflow-clip-margin") : "";
        const marginPx = Number(/([\d.]+)px/u.exec(margin)?.[1] ?? 0);
        const inset = (side: "left" | "top" | "right" | "bottom"): number => {
          const css = (margin.includes("border-box") ? 0 : px(`border-${side}-width`) * shared) + (margin.includes("content-box") ? px(`padding-${side}`) : 0) - marginPx;
          return css === 0 ? 0 : css * drawnScale(el, side === "left" || side === "right" ? "x" : "y") - EDGE_SLACK_PX;
        };
        area = { left: rect.left + inset("left"), top: rect.top + inset("top"), right: rect.right - inset("right"), bottom: rect.bottom - inset("bottom") };
      }
      const box = area;
      const where = (x: boolean, y: boolean): Edges => ({ left: x ? box.left : -OPEN_EDGE_PX, top: y ? box.top : -OPEN_EDGE_PX, right: x ? box.right : OPEN_EDGE_PX, bottom: y ? box.bottom : OPEN_EDGE_PX });
      const scrollsX = style.overflowX !== "visible" && !hides(style.overflowX), scrollsY = style.overflowY !== "visible" && !hides(style.overflowY);
      const cuts = where(hides(style.overflowX), hides(style.overflowY));
      if (el instanceof HTMLElement && (scrollsX || scrollsY) && !scrollsViewport(el)) {
        // The scroll offset is negative where content starts at the far edge; at 0 only the style tells.
        const far = startsAtFarEdge(style);
        if (scrollsX) { const start = el.scrollLeft; if (start < 0 || (start === 0 && far.x)) cuts.right = box.right - start * drawnScale(el, "x") + START_SLACK_PX; else cuts.left = box.left - start * drawnScale(el, "x") - START_SLACK_PX; }
        if (scrollsY) { const start = el.scrollTop; if (start < 0 || (start === 0 && far.y)) cuts.bottom = box.bottom - start * drawnScale(el, "y") + START_SLACK_PX; else cuts.top = box.top - start * drawnScale(el, "y") - START_SLACK_PX; }
      }
      return { cuts, scrolls: where(scrollsX, scrollsY) };
    };

    // Which boxes an absolutely or fixed positioned part is laid out in; one between the two neither
    // cuts nor scrolls it. The boxes of the viewport hold every part that no other one does.
    const loosePosition = (el: Element): "absolute" | "fixed" | null => { const { position } = getComputedStyle(el); return position === "absolute" || position === "fixed" ? position : null; };
    const holdsPositioned = (el: Element, position: "absolute" | "fixed"): boolean => {
      const s = getComputedStyle(el);
      if ((position === "absolute" && s.position !== "static") || el.localName === "foreignObject" || scrollsViewport(el)) return true;
      if (s.filter !== "none" || (position === "absolute" && /\bposition\b/u.test(s.willChange))) return true;
      if (s.display === "inline" || s.display === "contents") return false;
      return ["transform", "translate", "rotate", "scale", "offset-path", "perspective", "backdrop-filter"].some((name) => !["", "none"].includes(s.getPropertyValue(name)))
        || /\b(?:transform|translate|rotate|scale|offset-path|perspective|filter|backdrop-filter)\b/u.test(s.willChange)
        || /\b(?:paint|layout|strict|content)\b/u.test(s.contain) || s.contentVisibility === "auto" || s.transformStyle === "preserve-3d";
    };
    // The legend of a <fieldset> stands on its border and the caption of a table beside its box: the
    // overflow of neither box reaches them.
    const standsOutside = (child: Element, box: Element): boolean => {
      if (getComputedStyle(box).display.endsWith("table")) return getComputedStyle(child).display === "table-caption";
      if (!(box instanceof HTMLFieldSetElement) || !(child instanceof HTMLLegendElement)) return false;
      return child === [...box.children].find((part) => { const s = getComputedStyle(part); return part instanceof HTMLLegendElement && s.display !== "none" && s.float === "none" && s.position !== "absolute" && s.position !== "fixed"; });
    };

    // The rectangle of text is the box of its font. A tight line height lets that box stand over the
    // line on both sides, where it holds no letter; so text is judged by its line, but by no less than
    // the font size, which the letters take. Returns the part of a text rectangle inside its line:
    // Chrome gives each side half of the difference, in whole pixels, the larger half to the start
    // (vertical lines: that much on both).
    const insideLine = (rect: Edges, style: CSSStyleDeclaration, owner: Element, lineHeightPx = Number.parseFloat(style.lineHeight)): Edges => {
      const horizontal = style.writingMode === "horizontal-tb", scale = drawnScale(owner, horizontal ? "y" : "x");
      const fontBox = (horizontal ? rect.bottom - rect.top : rect.right - rect.left) / scale;
      const over = fontBox - Math.max(lineHeightPx || fontBox, Number.parseFloat(style.fontSize));
      if (!(over > 0)) return rect;
      const larger = Math.ceil(over / 2 - 0.01), start = larger * scale + EDGE_SLACK_PX, end = (horizontal ? over - larger : larger) * scale + EDGE_SLACK_PX;
      return horizontal ? { left: rect.left, top: rect.top + start, right: rect.right, bottom: rect.bottom - end } : { left: rect.left + start, top: rect.top, right: rect.right - end, bottom: rect.bottom };
    };
    /** The part of a target that is judged against the boxes around it: an inline box is as high as its font, like text. */
    const judgedPart = (node: Element, style: CSSStyleDeclaration, rect: DOMRect): Edges => {
      if (node instanceof SVGElement || REPLACED_TAGS.has(node.localName) || (style.display !== "inline" && style.display !== "contents")) return rect;
      const [first] = style.display === "inline" ? node.getClientRects() : [...node.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE).flatMap(visibleRects);
      if (!first) return rect;
      const horizontal = style.writingMode === "horizontal-tb", sides = horizontal ? ["top", "bottom"] : ["left", "right"];
      const px = (name: string): number => style.display === "inline" ? (Number.parseFloat(style.getPropertyValue(name)) || 0) * drawnScale(node, horizontal ? "y" : "x") : 0;
      const [before, after] = sides.map((side) => px(`padding-${side}`) + px(`border-${side}-width`)) as [number, number];
      // All its lines have the same font box, so what the first one loses is taken off the whole.
      const text = horizontal ? { left: first.left, top: first.top + before, right: first.right, bottom: first.bottom - after } : { left: first.left + before, top: first.top, right: first.right - after, bottom: first.bottom };
      const line = insideLine(text, style, node);
      return { left: rect.left + line.left - text.left, top: rect.top + line.top - text.top, right: rect.right + line.right - text.right, bottom: rect.bottom + line.bottom - text.bottom };
    };

    // Declared truncation: text-overflow and -webkit-line-clamp say that text may be left out. Each
    // excuses only the text it shortens itself, on its own edge; a cut anywhere else stays a defect.
    const visibleRects = (text: Node): DOMRect[] => {
      if ((text.textContent ?? "").trim().length === 0) return [];
      const range = document.createRange(); range.selectNodeContents(text);
      return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
    };
    // Whether an element is part of the lines around it (`blocks`: or a plain block among them, whose
    // lines a clamp counts). A picture, a control or a box with its own layout is not. Nor is one that
    // position: relative moves out of its place, since lines are shortened before it is moved; within
    // half a letter (a raised number) it still stands in its own line.
    const inLines = (el: Element, blocks: boolean): boolean => {
      if (REPLACED_TAGS.has(el.localName)) return false;
      const s = getComputedStyle(el);
      if (s.position === "relative") {
        const sides = blocks !== (s.writingMode === "horizontal-tb") ? [s.left, s.right] : [s.top, s.bottom];
        if (sides.some((value) => Math.abs(Number.parseFloat(value) || 0) > (blocks ? Number.parseFloat(s.fontSize) / 2 : 0))) return false;
      }
      if (s.display === "inline" || s.display === "contents") return true;
      return blocks && (s.display === "block" || s.display === "list-item") && s.overflowX === "visible" && s.overflowY === "visible" && s.float === "none" && (s.position === "static" || s.position === "relative");
    };
    const flowsInto = (from: Element | null, box: Element, blocks: boolean): boolean => {
      for (let el = from; el !== box; el = el.parentElement) if (!el || !inLines(el, blocks)) return false;
      return true;
    };
    // text-overflow is not inherited and works on the lines of its own block container, at their end.
    const ELLIPSIS_BOXES = new Set(["block", "inline-block", "list-item", "flow-root", "table-cell", "table-caption"]);
    const ellipsisEdge = (style: CSSStyleDeclaration): keyof Edges | null => {
      if (style.textOverflow === "clip" || !ELLIPSIS_BOXES.has(style.display)) return null;
      const far = startsAtFarEdge(style);
      return style.writingMode === "horizontal-tb" ? (far.x ? "left" : "right") : far.y ? "top" : "bottom";
    };
    const beyond = (edges: Edges, rect: Edges, side: keyof Edges): number => side === "left" || side === "top" ? edges[side] - rect[side] : rect[side] - edges[side];
    // What has no box, and what is positioned (a text for screen readers), takes no part in the lines.
    const partsInFlow = (root: Element): TreeWalker => document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (part) =>
      part instanceof Element && (getComputedStyle(part).display === "none" || loosePosition(part)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
    // Whether an ellipsis leaves anything to read. In a box too narrow for both, Chrome keeps the first
    // character and cuts the dots. Without room for that character and half of the dots, which are
    // up to one font size wide, nothing says that there is more text: it is gone, not shortened.
    const readableByBox = new Map<Element, boolean>();
    const leavesText = (box: Element, edges: Edges, end: keyof Edges): boolean => {
      const known = readableByBox.get(box);
      if (known !== undefined) return known;
      const s = getComputedStyle(box), scale = drawnScale(box, end === "left" || end === "right" ? "x" : "y");
      let readable = false;
      const walker = partsInFlow(box);
      for (let part = walker.nextNode(); part && !readable; part = walker.nextNode()) {
        if (!(part instanceof Text) || visibleRects(part).length === 0) continue;
        // A line starts with the first character of a text or, where text runs against its box, with a last one.
        const { data } = part, first = data.search(/\S/u), last = data.trimEnd().length;
        readable = [[first, first + ((data.codePointAt(first) ?? 0) > 0xffff ? 2 : 1)], [last - 1, last]].some(([from, to]) => {
          const range = document.createRange(); range.setStart(part!, from!); range.setEnd(part!, to!);
          return -beyond(edges, range.getBoundingClientRect(), end) >= Number.parseFloat(s.fontSize) / 2 * scale;
        });
      }
      readableByBox.set(box, readable);
      return readable;
    };
    // A line clamp needs display: -webkit-box and -webkit-box-orient: vertical. Where it works, Chrome
    // computes the display as flow-root (inline-block for -webkit-inline-box); without the
    // orientation it does nothing. The lines after the last one kept are laid out below it and still
    // painted, so the clamp accounts for a cut only where the edge lies between the letters of these
    // two: a height that shows part of the next line, or that cuts a kept one, is a defect.
    const LINE_EDGE_TOLERANCE_PX = 0.5;
    const CLAMP_DISPLAYS = new Set(["flow-root", "inline-block", "-webkit-box", "-webkit-inline-box"]);
    type Line = { top: number; bottom: number; firstInk: number; lastInk: number };
    const clampByBox = new Map<Element, { last: Line; next: Line } | null>();
    const readClamp = (box: Element): { last: Line; next: Line } | null => {
      const s = getComputedStyle(box);
      const kept = Number(s.getPropertyValue("-webkit-line-clamp"));
      if (!(kept > 0) || s.getPropertyValue("-webkit-box-orient") !== "vertical" || !CLAMP_DISPLAYS.has(s.display) || s.writingMode !== "horizontal-tb") return null;
      const scale = drawnScale(box, "y");
      const parts: Line[] = [];
      const read = (parent: Element): void => {
        const ps = getComputedStyle(parent);
        // The rectangle is the font's box; the line is as high as line-height says, around it, and the letters as high as the font.
        const add = (rect: DOMRect): void => {
          const middle = (rect.top + rect.bottom) / 2, half = (Number.parseFloat(ps.lineHeight) * scale || rect.height) / 2, letters = insideLine(rect, ps, parent, 1);
          parts.push({ top: middle - half, bottom: middle + half, firstInk: letters.top, lastInk: letters.bottom });
        };
        for (const part of parent.childNodes) {
          if (part instanceof Text) visibleRects(part).forEach(add);
          else if (part instanceof HTMLBRElement) [...part.getClientRects()].forEach(add);
          else if (!(part instanceof Element)) continue;
          else if (inLines(part, true)) read(part);
          // A picture or a box in a line is part of that line, whatever it holds.
          else if (getComputedStyle(part).display.startsWith("inline") && getComputedStyle(part).float === "none" && !loosePosition(part)) {
            for (const { top, bottom } of part.getClientRects()) if (bottom > top) parts.push({ top, bottom, firstInk: top, lastInk: bottom });
          }
        }
      };
      read(box);
      parts.sort((a, b) => a.top + a.bottom - b.top - b.bottom);
      const lines: Line[] = [];
      for (const part of parts) {
        const line = lines.at(-1);
        if (line && (part.top + part.bottom) / 2 < line.bottom) { line.top = Math.min(line.top, part.top); line.bottom = Math.max(line.bottom, part.bottom); line.firstInk = Math.min(line.firstInk, part.firstInk); line.lastInk = Math.max(line.lastInk, part.lastInk); }
        else lines.push({ ...part });
      }
      const last = lines[kept - 1], next = lines[kept];
      return last && next ? { last, next } : null;
    };
    const clampedAt = (box: Element, bottom: number): boolean => {
      const clamp = clampByBox.has(box) ? clampByBox.get(box)! : readClamp(box);
      clampByBox.set(box, clamp);
      return clamp !== null && bottom >= clamp.last.lastInk - LINE_EDGE_TOLERANCE_PX && bottom <= clamp.next.firstInk + LINE_EDGE_TOLERANCE_PX;
    };
    /** The edges of `cutter` without those at which a declaration shortens the text of `target`. Asked once for all its lines. */
    const undeclaredEdges = (target: Element, cutter: Element, edges: Edges): Edges => {
      const rest = { ...edges };
      if ((target.textContent ?? "").trim().length === 0) return rest;
      const end = ellipsisEdge(getComputedStyle(cutter));
      if (end && flowsInto(target, cutter, false) && leavesText(cutter, edges, end)) rest[end] = end === "left" || end === "top" ? -OPEN_EDGE_PX : OPEN_EDGE_PX;
      let box: Element | null = target;
      while (box && box !== cutter && !clampedAt(box, edges.bottom)) box = box.parentElement;
      if (box && clampedAt(box, edges.bottom) && flowsInto(target, box, true)) rest.bottom = OPEN_EDGE_PX;
      return rest;
    };
    /** Whether only text that the element's own text-overflow shortens makes it wider than its box. */
    const ellipsisOverflow = (node: Element, style: CSSStyleDeclaration): boolean => {
      const end = ellipsisEdge(style);
      const own = clipEdges(node, style);
      if (!own || (end !== "left" && end !== "right")) return false;
      const edges = { ...own.cuts, left: Math.max(own.cuts.left, own.scrolls.left), right: Math.min(own.cuts.right, own.scrolls.right) };
      if (!leavesText(node, edges, end)) return false;
      let shortened = false;
      const walker = partsInFlow(node);
      for (let part = walker.nextNode(); part; part = walker.nextNode()) {
        const isText = part instanceof Text;
        if (!(isText ? visibleRects(part) : [(part as Element).getBoundingClientRect()]).some((rect) => beyond(edges, rect, end) > 0)) continue;
        if (!flowsInto(isText ? part.parentElement : part as Element, node, false)) return false;
        shortened ||= isText;
      }
      return shortened;
    };

    // SVG text whose own box lies outside the capture area, but which an enclosing clipping SVG
    // viewport inside the capture area cuts: a label cut off at the screen edge. It stays a
    // candidate for web/svg-text-overflows-viewport instead of being excluded as off-viewport.
    const cutBySvgViewportOnScreen = (node: Element, rect: DOMRect): boolean => {
      for (let part = node.parentElement; part instanceof SVGElement; part = part.parentElement) {
        if (!(part instanceof SVGSVGElement) || getComputedStyle(part).overflow === "visible") continue;
        const viewport = svgViewport(part);
        if (!viewport) continue;
        const area = new DOMRect(viewport.left, viewport.top, viewport.right - viewport.left, viewport.bottom - viewport.top);
        const inCapture = contained(visibleArea, options.fullPage ? new DOMRect(area.x + sx, area.y + sy, area.width, area.height) : area) !== "outside";
        if (inCapture && contained(area, rect) !== "none") return true;
      }
      return false;
    };

    // A running animation that changes only these properties moves no box and no text or SVG
    // paint the rules read (a glowing badge, a loading shimmer). Any other animated property, an
    // effect without keyframes, or a non-keyframe effect fails closed.
    const MEASUREMENT_NEUTRAL_ANIMATED = new Set([
      "boxShadow", "textShadow", "backgroundColor", "backgroundPosition", "backgroundPositionX", "backgroundPositionY",
      "borderColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "outlineColor", "textDecorationColor", "caretColor",
    ]);
    const KEYFRAME_META = new Set(["offset", "computedOffset", "easing", "composite"]);
    const changesMeasurement = (animation: Animation): boolean => {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect)) return true;
      const keyframes = effect.getKeyframes();
      return keyframes.length === 0 || keyframes.some((frame) => Object.keys(frame).some((key) => !KEYFRAME_META.has(key) && !MEASUREMENT_NEUTRAL_ANIMATED.has(key)));
    };

    const rectsByNode = new Map<Element, DOMRect>();
    const stylesByNode = new Map<Element, CSSStyleDeclaration>();
    const statesByNode = new Map<Element, "candidate" | "excluded" | "not-measured">();
    const overlayByNode = new Map<Element, boolean>();
    for (const node of selected) {
      const style = getComputedStyle(node);
      rectsByNode.set(node, contentsTextRect(node, style) ?? node.getBoundingClientRect());
      stylesByNode.set(node, style);
      overlayByNode.set(node, isMatch(node, options.overlays));
    }

    const rawRecords = await Promise.all(selected.map(async (node, index) => {
      const style = stylesByNode.get(node)!;
      const domRect = rectsByNode.get(node)!;
      const box = toBox(domRect);
      const checkRect = options.fullPage ? new DOMRect(domRect.x + sx, domRect.y + sy, domRect.width, domRect.height) : domRect;
      const path = domPath(node);
      const fallback = `[data-breaklint-target="${index}"]`;
      const tag = node.tagName.toLowerCase();
      const isSvg = node instanceof SVGElement;
      const isSvgText = isSvg && tag === "text";
      const svgInterior = node instanceof SVGElement && (node as SVGElement).ownerSVGElement !== null;
      const overlay = overlayByNode.get(node) ?? false;

      let state: "candidate" | "excluded" | "not-measured" = "candidate"; let reason: string | null = null; let paint: string | null = null;
      if (style.display === "none" || style.visibility === "hidden" || !!node.closest("dialog:not([open])") || notRendered(node)) { state = "excluded"; reason = "target/not-rendered"; }
      else if (effectiveOpacity(node) === 0) { state = "excluded"; reason = "target/not-visible"; }
      else if (style.position === "absolute" && box && box.width <= 1 && box.height <= 1 && (style.clip !== "auto" || style.clipPath !== "none")) { state = "excluded"; reason = "target/visually-hidden"; }
      else if (!box || box.width === 0 || box.height === 0 || (contained(visibleArea, checkRect) === "outside" && !(isSvgText && cutBySvgViewportOnScreen(node, domRect)))) { state = "excluded"; reason = "target/off-viewport"; }
      else if (skippedByContentVisibilityAuto(node)) { state = "excluded"; reason = "target/not-rendered"; }

      const directTextNodes = [...node.childNodes].filter((child): child is Text => child.nodeType === Node.TEXT_NODE);
      const hasDirectText = directTextNodes.some((t) => (t.textContent ?? "").trim().length > 0);
      const ownClip = state === "candidate" ? clipEdges(node, style) : null;
      let clipped: "none" | "partial" | "outside" = "none";
      let clipByAllowed = false; let clipByTruncation = false;
      const cutText = ownClip ? directTextNodes.flatMap(visibleRects).map((textRect) => insideLine(textRect, style, node)).filter((line) => contained(ownClip.cuts, line) !== "none") : [];
      if (ownClip && cutText.length > 0) {
        clipped = "partial"; clipByAllowed = isSelf(node, options.allowed);
        const rest = clipByAllowed ? ownClip.cuts : undeclaredEdges(node, node, ownClip.cuts);
        clipByTruncation = !clipByAllowed && cutText.every((line) => contained(rest, line) === "none");
      }
      const unpaintedShape = SVG_SHAPES.has(node.localName) && svgPaintAlpha(style.fill, style.getPropertyValue("fill-opacity") || "1") === 0 && svgPaintAlpha(style.stroke, style.getPropertyValue("stroke-opacity") || "1") === 0;
      // SVG text is measured against the SVG viewports that clip it (content box of the outer
      // <svg>, x/y/width/height of a nested <svg>), in client CSS pixels, before the generic
      // ancestor classification. Clipping by an SVG viewport is decided by that rule alone (one
      // defect, one finding): for every target inside an <svg> (the <text> itself, its <tspan> and
      // <textPath>, which belong to it, and <g>/shapes, which are not clipped content) the generic
      // check skips SVG ancestors. HTML ancestors stay with the generic web/content-clipped check.
      let svgViewportOverflow = 0; let svgClipped = false;
      if (state === "candidate" && isSvgText) {
        for (let part = node.parentElement; part instanceof SVGElement; part = part.parentElement) {
          if (!(part instanceof SVGSVGElement) || getComputedStyle(part).overflow === "visible") continue;
          const viewport = svgViewport(part);
          if (!viewport) { state = "not-measured"; reason = "evidence/svg-viewport-unavailable"; break; }
          svgClipped = true;
          svgViewportOverflow = Math.max(svgViewportOverflow, viewport.left - domRect.left, domRect.right - viewport.right, viewport.top - domRect.top, domRect.bottom - viewport.bottom);
        }
      }
      // A non-text SVG target (a shape, an <image>, a <g>) that an enclosing SVG viewport cuts is
      // drawing, not clipped content: web/content-clipped does not apply to it (reported as
      // excluded rule/target-not-applicable rather than a silent measured 0). Text and its
      // <tspan>/<textPath> belong to web/svg-text-overflows-viewport.
      let svgViewportCut = false;
      if (state === "candidate" && svgInterior && !isSvgText && !unpaintedShape && !node.closest("text")) {
        for (let part = node.parentElement; part instanceof SVGElement && !svgViewportCut; part = part.parentElement) {
          if (!(part instanceof SVGSVGElement) || getComputedStyle(part).overflow === "visible") continue;
          const viewport = svgViewport(part);
          if (!viewport) { state = "not-measured"; reason = "evidence/svg-viewport-unavailable"; break; }
          svgViewportCut = contained(new DOMRect(viewport.left, viewport.top, viewport.right - viewport.left, viewport.bottom - viewport.top), domRect) !== "none";
        }
      }
      let child: Element = node;
      if (svgInterior) while (child.parentElement instanceof SVGElement) child = child.parentElement;
      // The first box that is not an allowed scroll container and cuts the visible part of the
      // target decides. An allowed scroll container exempts only the clipping it causes: the search
      // goes on with the part it shows, so a second clip further out is still found, and an own
      // clip of the target is not overruled by it. Text shortened by declaration is treated the same.
      // Each axis counts for itself: one that scrolls (overflow auto or scroll) hides nothing a reader
      // cannot scroll to, so it narrows the visible part without a finding, and an entry it has
      // scrolled away can still be cut on the other axis. A shape without paint has nothing to lose.
      let visiblePart = judgedPart(node, style, domRect);
      let loose = loosePosition(child);
      for (let ancestor = child.parentElement; state === "candidate" && !unpaintedShape && ancestor && box; child = ancestor, ancestor = ancestor.parentElement) {
        if (loose && !holdsPositioned(ancestor, loose)) continue;
        loose = loosePosition(ancestor);
        const clip = standsOutside(child, ancestor) ? null : clipEdges(ancestor, getComputedStyle(ancestor));
        if (clip) {
          const outcome = contained(clip.cuts, visiblePart);
          if (outcome !== "none") {
            const allowed = isSelf(ancestor, options.allowed);
            const truncation = !allowed && contained(undeclaredEdges(node, ancestor, clip.cuts), visiblePart) === "none";
            if (!allowed && !truncation) {
              clipped = outcome; clipByAllowed = false; clipByTruncation = false;
              if (outcome === "outside") { state = "not-measured"; reason = "evidence/target-clipped-outside"; }
              break;
            }
            if (clipped === "none") { clipped = outcome; clipByAllowed = allowed; clipByTruncation = truncation; }
            if (outcome === "outside") break;
          }
          // Content scrolled out of a scroll container is intended, not missing evidence.
          if (contained(clip.scrolls, visiblePart) === "outside") break;
          visiblePart = {
            left: Math.max(clip.cuts.left, clip.scrolls.left, visiblePart.left), top: Math.max(clip.cuts.top, clip.scrolls.top, visiblePart.top),
            right: Math.min(clip.cuts.right, clip.scrolls.right, visiblePart.right), bottom: Math.min(clip.cuts.bottom, clip.scrolls.bottom, visiblePart.bottom),
          };
        }
      }

      const chain = [node, ...(() => { const out: Element[] = []; let x = node.parentElement; while (x) { out.push(x); x = x.parentElement; } return out; })()];
      const targetPaintSignature = paintValues(style);
      const ancestorSignature = chain.slice(1, 65).map((part) => paintValues(getComputedStyle(part)));
      const targetAncestorSignatureComplete = chain.length <= 65;
      if (!targetAncestorSignatureComplete) ancestorSignatureComplete = false;

      if (state === "candidate" && effectiveOpacity(node) === null) {
        state = "not-measured"; reason = "evidence/paint-unsupported"; paint = reason;
      }
      if (state === "candidate") {
        for (const part of chain) {
          const ps = getComputedStyle(part);
          // Effective opacity 0 was excluded above as target/not-visible.
          // Geometry rules remain valid under semi-transparent opacity (0 < opacity < 1), filter,
          // and backdrop-filter; only geometry-altering masks, clip-paths, unsupported transforms,
          // and running animations of anything but shadows and colours of boxes stay not-measured.
          if (ps.maskImage !== "none" || ps.webkitMaskImage !== "none" || ps.clipPath !== "none" || ps.clip !== "auto") {
            state = "not-measured"; reason = "evidence/paint-unsupported"; paint = reason; break;
          }
          if (transform(ps)) {
            state = "not-measured"; reason = "evidence/transform-unsupported"; paint = reason; break;
          }
          if (part.getAnimations({ subtree: false }).some((a) => a.playState === "running" && changesMeasurement(a))) {
            state = "not-measured"; reason = "evidence/animation-active"; paint = reason; break;
          }
        }
      }
      if (state === "candidate" && !isSvg) {
        const textAlpha = alpha(style.color);
        const webkitTextFill = style.getPropertyValue("-webkit-text-fill-color");
        const textFillAlpha = webkitTextFill ? alpha(webkitTextFill) : textAlpha;
        if (textAlpha === 0 || textFillAlpha === 0) { state = "not-measured"; reason = "evidence/target-not-visible"; paint = reason; }
        else if (textAlpha === null || textFillAlpha === null) { state = "not-measured"; reason = "evidence/paint-unsupported"; paint = reason; }
      }
      if (state === "candidate" && (SVG_SHAPES.has(node.localName) || SVG_TEXT.has(node.localName) || (isSvg && node.localName === "a" && hasDirectText && node.closest("text") !== null))) {
        const fill = svgPaintAlpha(style.fill, style.getPropertyValue("fill-opacity") || "1");
        const stroke = svgPaintAlpha(style.stroke, style.getPropertyValue("stroke-opacity") || "1");
        if (fill === null || stroke === null) { state = "not-measured"; reason = "evidence/paint-unsupported"; paint = reason; }
        // A shape without paint is a spacer: most icon sets draw one the size of the icon. Text
        // nobody can see is worth a look, so it stays a gap.
        else if (unpaintedShape) { state = "excluded"; reason = "target/not-visible"; }
        else if (fill === 0 && stroke === 0) { state = "not-measured"; reason = "evidence/target-not-visible"; paint = reason; }
      }
      statesByNode.set(node, state);

      const svgTextOverflowPx = state === "candidate" && svgClipped ? Math.round(Math.max(0, svgViewportOverflow) * 100) / 100 : 0;

      // Inside an <svg>, scrollWidth is in CSS pixels and clientWidth in user units; the pair
      // measures viewBox scaling, not overflow. SVG content is web/svg-text-overflows-viewport's.
      const horizontalOverflow = svgInterior ? 0 : Math.max(0, node.scrollWidth - node.clientWidth);
      const fontSizePx = Number.parseFloat(style.fontSize) || 0;
      const className = typeof node.className === "string" ? node.className : node.getAttribute("class") ?? "";
      // Text the browser does not render cannot be in the screenshot: it stays out of the stability
      // signature and of the text bound (its length is taken off this target and its ancestors below).
      const unrendered = state === "excluded" && reason === "target/not-rendered";
      const directText = unrendered ? "" : directTextNodes.map((child) => child.textContent ?? "").join("\u0000");
      const directTextBytes = new TextEncoder().encode(directText).byteLength;
      const includeDirectText = !unrendered && signatureTextBytes + directTextBytes <= 1_048_576;
      if (includeDirectText) signatureTextBytes += directTextBytes; else if (!unrendered) signatureTextComplete = false;
      return {
        node,
        unrenderedTextLength: unrendered ? directTextNodes.reduce((sum, child) => sum + (child.textContent?.length ?? 0), 0) : 0,
        record: {
          selector: selector(node, fallback), domPath: path, tag, id: node.id, className,
          textLength: node.textContent?.length ?? 0, directText: includeDirectText ? directText : null,
          hasDirectText, isSvg, isSvgText, isInteractiveControl: isInteractiveControl(node, tag), siblingEligible: false,
          fontSizePx: Math.round(fontSizePx * 100) / 100, siblingOverlapPx: 0, svgTextOverflowPx, svgClipped,
          paintSignature: JSON.stringify([targetPaintSignature, ancestorSignature]),
          ancestorSignatureComplete: targetAncestorSignatureComplete, box, coordinateSystem: coordSystem,
          state, reason, paint, transform: transform(style), clipped,
          horizontalOverflow, svgInterior, overflowByTruncation: state === "candidate" && horizontalOverflow > 0 && ellipsisOverflow(node, style),
          allowedScroll: isSelf(node, options.allowed), clipByAllowed, clipByTruncation, svgViewportCut, overlay,
          sourceContainer: containerIndex(node), scroll: { x: sx, y: sy },
        },
      };
    }));

    // Second pass (only when web/sibling-overlap is opted in): compute direct HTML sibling overlap
    // depth (excluding SVG internals, intentional overlays, fixed/sticky chrome, and
    // pointer-events:none decorative layers). A wrapper whose only content is a replaced
    // descendant (an image card) is content; position:absolute is deliberately not excluded.
    const REPLACED_SELECTOR = [...REPLACED_TAGS].join(",");
    const siblingEligible = (node: Element, rec: BrowserRawTarget): boolean => {
      if (rec.isSvg || rec.state !== "candidate" || rec.overlay || !rec.box || rec.box.width <= 0 || rec.box.height <= 0) return false;
      if (node.closest("svg")) return false;
      const st = stylesByNode.get(node);
      if (!st) return false;
      if (st.position === "fixed" || st.position === "sticky" || st.pointerEvents === "none") return false;
      const hasContent = (node.textContent?.trim().length ?? 0) > 0 || REPLACED_TAGS.has(rec.tag) || node.querySelector(REPLACED_SELECTOR) !== null;
      return hasContent;
    };
    const fragmentRects = (node: Element, st: CSSStyleDeclaration, fallback: DOMRect): readonly DOMRect[] => {
      if (st.display === "inline" && typeof node.getClientRects === "function") {
        const rects = [...node.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        if (rects.length > 0) return rects;
      }
      return [fallback];
    };
    const byParent = new Map<Element, { node: Element; rec: BrowserRawTarget; rect: DOMRect; rects: readonly DOMRect[] }[]>();
    for (const item of options.siblingOverlap ? rawRecords : []) {
      if (!siblingEligible(item.node, item.record)) continue;
      item.record.siblingEligible = true;
      const parent = item.node.parentElement;
      if (!parent) continue;
      const st = stylesByNode.get(item.node)!;
      const rect = rectsByNode.get(item.node)!;
      const list = byParent.get(parent) ?? [];
      list.push({ node: item.node, rec: item.record, rect, rects: fragmentRects(item.node, st, rect) });
      byParent.set(parent, list);
    }
    for (const siblings of byParent.values()) {
      if (siblings.length < 2) continue;
      for (let a = 0; a < siblings.length; a++) {
        for (let b = a + 1; b < siblings.length; b++) {
          const sa = siblings[a]!;
          const sb = siblings[b]!;
          const ra = sa.rect;
          const rb = sb.rect;
          if (Math.min(ra.right, rb.right) <= Math.max(ra.left, rb.left) || Math.min(ra.bottom, rb.bottom) <= Math.max(ra.top, rb.top)) {
            continue;
          }
          let depth = 0;
          for (const fa of sa.rects) {
            for (const fb of sb.rects) {
              const iw = Math.min(fa.right, fb.right) - Math.max(fa.left, fb.left);
              const ih = Math.min(fa.bottom, fb.bottom) - Math.max(fa.top, fb.top);
              if (iw > 0 && ih > 0) {
                const d = Math.round(Math.min(iw, ih) * 100) / 100;
                if (d > depth) depth = d;
              }
            }
          }
          if (depth > 0) {
            if (depth > sa.rec.siblingOverlapPx) sa.rec.siblingOverlapPx = depth;
            if (depth > sb.rec.siblingOverlapPx) sb.rec.siblingOverlapPx = depth;
          }
        }
      }
    }

    const recordByNode = new Map(rawRecords.map((item) => [item.node, item.record]));
    for (const item of rawRecords) {
      if (item.unrenderedTextLength === 0) continue;
      for (let part: Element | null = item.node; part; part = part.parentElement) {
        const record = recordByNode.get(part);
        if (record) record.textLength -= item.unrenderedTextLength;
      }
    }

    // A frame of size 0 still draws its border, but nothing of the page in it.
    const hasContentBox = (frame: Element): boolean => {
      const s = getComputedStyle(frame), px = (value: string): number => Number.parseFloat(value) || 0;
      return frame.clientWidth - px(s.paddingLeft) - px(s.paddingRight) > 0 && frame.clientHeight - px(s.paddingTop) - px(s.paddingBottom) > 0;
    };
    const unsampled: RawSample["unsampled"] = { shadowRoots: 0, frames: 0, opaque: 0, names: [] };
    for (const { node, record } of rawRecords) {
      const isFrame = record.tag === "iframe" || record.tag === "frame", root = openRoot(node);
      // What cannot be settled is not checked: never empty for an open root, never readable for a closed one.
      if (isFrame ? record.state === "excluded" || !hasContentBox(node) : root ? drawsContent(root) === false
        // A closed root cannot be read, but it shows: a defined custom element with a box and nothing in it that is drawn.
        : !node.localName.includes("-") || !customElements.get(node.localName) || record.state === "excluded" || drawsContent(node) === true) continue;
      if (isFrame) unsampled.frames++; else if (root) unsampled.shadowRoots++; else unsampled.opaque++;
      if (unsampled.names.length < 3) unsampled.names.push(node.id ? `#${CSS.escape(node.id)}` : `<${record.tag}>`);
    }

    const safeHref = (() => { try { const u = new URL(location.href); u.search = ""; u.hash = ""; return u.toString(); } catch { return "about:invalid"; } })();
    const targets: BrowserRawTarget[] = rawRecords.map((item) => item.record);
    const signature: RawSampleSignature = {
      url: safeHref,
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      scroll: [sx, sy],
      document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight, document.documentElement.clientWidth, document.documentElement.clientHeight, nodes.length],
      fonts: document.fonts?.status ?? "unsupported",
    };
    return { signature, fontsReady: document.fonts?.status === "loaded", deviceScaleFactor: devicePixelRatio, candidates: nodes.length, omittedCount: capped ? nodes.length - selected.length : 0, unsampled, signatureTextComplete, ancestorSignatureComplete, exceptions: { allowed: allowedCounts, overlay: overlayCounts, allowedRoot: rootMatch(options.allowed), overlayRoot: rootMatch(options.overlays) }, targets, ...(options.colorProbe ? { colorProbe: options.colorProbe.map(alpha) } : {}) };
  }, input);

  return digestBrowserSample(sampled, input.siblingOverlap);
}

/** "2 shadow roots and 1 frame were not checked: #menu, #ad, #map." */
function unsampledDetail(unsampled: RawSample["unsampled"]): string {
  const { shadowRoots, frames, opaque, names } = unsampled;
  const parts = ([[shadowRoots, "shadow root"], [frames, "frame"], [opaque, "custom element without readable content"]] as const)
    .filter(([count]) => count > 0).map(([count, noun]) => `${count} ${count === 1 ? noun : noun.replace(/^(shadow root|frame|custom element)/u, "$1s")}`);
  const total = unsampledCount(unsampled);
  const list = parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `${list} ${total === 1 ? "was" : "were"} not checked: ${names.join(", ")}${total > names.length ? ` and ${total - names.length} more` : ""}`;
}

/** The rendered source and output build ids the host declared; null each when unbound, absent, or unreadable. */
type DomBuildIds = { buildId: string | null; outputId: string | null };
async function readDomBuildIds(page: StructuralPage, binding: HostBuildContainerBinding | undefined): Promise<DomBuildIds> {
  if (!binding) return { buildId: null, outputId: null };
  return page.evaluate((b) => {
    try {
      const element = document.querySelector(b.selector);
      return { buildId: element?.getAttribute(b.attribute) ?? null, outputId: b.outputAttribute === null ? null : element?.getAttribute(b.outputAttribute) ?? null };
    } catch { return { buildId: null, outputId: null }; }
  }, { selector: binding.compiledBuildSelector, attribute: binding.compiledBuildAttribute, outputAttribute: binding.compiledOutputAttribute ?? null });
}

/**
 * Every selector the run will hand to the browser, with its option field path. The browser's
 * selector grammar decides validity (Chrome closes an unterminated "[attr" itself), so the check
 * runs in the page, once, before the first sample.
 */
function selectorFields(options: CheckPageOptions): { field: string; selector: string }[] {
  return [
    ...(options.geometry?.allowedScrollContainers ?? []).map((entry, index) => ({ field: `geometry.allowedScrollContainers[${index}].selector`, selector: entry.selector })),
    ...(options.geometry?.intentionalOverlays ?? []).map((entry, index) => ({ field: `geometry.intentionalOverlays[${index}].selector`, selector: entry.selector })),
    ...(options.sourceBinding ? [{ field: "sourceBinding.compiledBuildSelector", selector: options.sourceBinding.compiledBuildSelector }] : []),
    ...(options.sourceBinding?.containers ?? []).map((entry, index) => ({ field: `sourceBinding.containers[${index}].selector`, selector: entry.selector })),
  ];
}

/** The index of the first selector the page cannot parse, or -1. */
async function invalidSelectorIndex(page: StructuralPage, fields: readonly { selector: string }[]): Promise<number> {
  if (fields.length === 0) return -1;
  return page.evaluate((selectors: string[]) => {
    for (let i = 0; i < selectors.length; i++) { try { document.querySelector(selectors[i]!); } catch { return i; } }
    return -1;
  }, fields.map((entry) => entry.selector));
}

/** Observe one existing host-owned page; it never navigates, mutates, closes, or imports a driver. */
export async function checkPage(page: StructuralPage, rawOptions: unknown): Promise<ScreenCheckResult> {
  const options = validateCheckPageOptions(rawOptions);
  const runId = options.runId ?? randomUUID();
  const timeout = options.geometry?.stabilizationTimeoutMs ?? 2_000;
  const maxTargets = options.geometry?.maxTargets ?? 2_000;
  const fullPage = options.output.screenshot === "full-page";
  const allowedEntries = (options.geometry?.allowedScrollContainers ?? []).map((e) => ({ ...e, scope: e.scope ?? ("scenario" as const) }));
  const overlayEntries = (options.geometry?.intentionalOverlays ?? []).map((e) => ({ ...e, scope: e.scope ?? ("scenario" as const) }));
  const allowed = allowedEntries.map((x) => x.selector);
  const overlays = overlayEntries.map((x) => x.selector);
  const containers = options.sourceBinding?.containers.map((x) => x.selector) ?? [];

  const siblingOverlapEnabled = options.geometry?.rules?.siblingOverlap === true;
  const failOn = options.failOn ?? "warn";
  const smallTextOpt = options.geometry?.rules?.smallText;
  const smallTextEnabled = smallTextOpt !== undefined && smallTextOpt !== false;
  const smallTextThreshold = typeof smallTextOpt === "object" && smallTextOpt.minFontSizePx !== undefined ? smallTextOpt.minFontSizePx : DEFAULT_SMALL_TEXT_PX;
  const smallTouchOpt = options.geometry?.rules?.smallTouchTarget;
  const smallTouchEnabled = smallTouchOpt !== undefined && smallTouchOpt !== false;
  const smallTouchThreshold = typeof smallTouchOpt === "object" && smallTouchOpt.minSizePx !== undefined ? smallTouchOpt.minSizePx : DEFAULT_SMALL_TOUCH_PX;

  const rulesEnabled: ScreenRuleId[] = [
    "web/unexpected-horizontal-overflow",
    "web/content-clipped",
    ...(siblingOverlapEnabled ? ["web/sibling-overlap" as const] : []),
    "web/svg-text-overflows-viewport",
    ...(smallTextEnabled ? ["web/small-text" as const] : []),
    ...(smallTouchEnabled ? ["web/small-touch-target" as const] : []),
  ];

  const infrastructure: ScreenInfrastructureEvent[] = [];
  const events: { kind: string; detail: string }[] = [];
  const sampleInput = { maxTargets, allowed, overlays, containers, fullPage, siblingOverlap: siblingOverlapEnabled };

  const viewport = page.viewportSize();
  const reportHead = async (verdict: RunVerdict, deviceScaleFactor: number) => ({
    schemaVersion: SCREEN_REPORT_SCHEMA_VERSION,
    profileKind: "screen" as const,
    runId,
    runVerdict: verdict,
    exitCode: EXIT_CODE_BY_VERDICT[verdict],
    scope: {
      projectId: options.projectId ?? null,
      documentId: options.documentId ?? null,
      scenario: options.scenario,
      url: (() => { try { return safeUrl(page.url()); } catch { return "about:invalid"; } })(),
      viewport: { width: viewport?.width ?? 0, height: viewport?.height ?? 0, deviceScaleFactor },
      browserVersion: await (async () => { try { return await Promise.resolve(page.context().browser()?.version() ?? null); } catch { return null; } })(),
    },
    trust: "host-controlled-page" as const,
    networkPolicy: "host-owned" as const,
    failOn,
    rulesEnabled,
  });
  const emptyArtifact = { kind: "png" as const, relativePath: null, sha256: null, byteLength: null, widthPx: null, heightPx: null, capture: options.output.screenshot, coordinateSystem: fullPage ? "css-document-pixels" as const : "css-viewport-pixels-with-scroll" as const };

  // Phases outside the stabilization budget (selector preflight, first sample, screenshot,
  // post-capture check) carry their own bound, so a hanging driver still yields a report.
  const phaseBoundMs = Math.max(PHASE_BOUND_FLOOR_MS, PHASE_BOUND_FACTOR * timeout);
  // No sample, no observation: no screenshot is taken and nothing is evaluated.
  const noSampleReport = async (firstSampleMs: number): Promise<ScreenCheckResult> => {
    const report: PublicScreenReport = {
      ...await reportHead("infrastructure", 0),
      targetInventory: { complete: false, omittedCount: 0, reason: "screen/no-sample" },
      coverage: {
        candidates: 0, measured: 0, excluded: 0, notMeasured: 0,
        allowedScrollContainers: allowedEntries.map((entry) => ({ ...entry, count: 0 })),
        intentionalOverlays: overlayEntries.map((entry) => ({ ...entry, count: 0 })),
      },
      capture: { before: "", stable: "", after: "", fontsReady: false, timedOut: true, drifted: false, stabilized: false, stabilizationAttempts: 0, stabilizationEndedBy: "timeout", firstSampleMs, driftDetails: [] },
      artifact: emptyArtifact, evaluations: [], findings: [], infrastructure, events,
    };
    return { ok: false, report };
  };
  // A driver call that rejects (a closed page, a destroyed context) is a fatal infrastructure
  // event in every phase, so the caller always gets a report.
  const driverError = (phase: string, error: string): void => { infrastructure.push({ kind: "screen-driver-error", detail: `the ${phase} failed: ${error}`, fatal: true }); };
  // An invalid option selector still throws a TypeError; a preflight that does not finish is
  // an infrastructure result like a first sample that does not arrive.
  const fields = selectorFields(options);
  const preflight = await withTimeout(invalidSelectorIndex(page, fields), phaseBoundMs);
  if (preflight.error !== null) { driverError("option selector preflight", preflight.error); return noSampleReport(0); }
  if (preflight.timedOut) {
    infrastructure.push({ kind: "screen-preflight-timeout", detail: `the option selector preflight did not finish within ${phaseBoundMs} ms`, fatal: true });
    return noSampleReport(0);
  }
  if (preflight.value !== null && preflight.value >= 0) throw new TypeError(`${fields[preflight.value]!.field} is not a valid selector in this page`);
  // stabilizationTimeoutMs 0 keeps its 0.10 meaning: fonts and layout are not awaited, which is a
  // timeout (no clean claim), and no drift is claimed without two differing samples.
  const fonts = timeout === 0
    ? { value: null, timedOut: true, error: null }
    : await withTimeout(page.evaluate(async () => { if (!document.fonts) return false; await document.fonts.ready; return document.fonts.status === "loaded"; }), timeout);
  if (fonts.error !== null) { driverError("font wait", fonts.error); return noSampleReport(0); }

  const firstStart = performance.now();
  const first = await withTimeout(samplePage(page, sampleInput), phaseBoundMs);
  const firstSampleMs = Math.round(performance.now() - firstStart);
  if (first.error !== null) { driverError("first sample", first.error); return noSampleReport(firstSampleMs); }
  if (first.value === null) {
    infrastructure.push({ kind: "screen-sample-timeout", detail: `the first page sample did not finish within ${phaseBoundMs} ms`, fatal: true });
    return noSampleReport(firstSampleMs);
  }

  // Stabilization: two consecutive identical samples, while document fonts are not loading. The
  // monotonic deadline starts after the first sample, whose duration the report records.
  let before = first.value;
  let settled = before;
  let stabilized = false;
  let endedBy: "stable" | "timeout" | "attempt-limit" = "timeout";
  let stabilizationAttempts = 0;
  let lastPairDiffered = false;
  let driverFailed = false;
  let prev = before;
  let prevHash = sha(stable(prev.signature));
  const stabilizationStart = performance.now();
  const deadline = stabilizationStart + timeout;
  for (;;) {
    if (stabilizationAttempts >= MAX_STABILIZATION_ATTEMPTS) { endedBy = "attempt-limit"; break; }
    const remainingForRaf = deadline - performance.now();
    if (remainingForRaf <= 0) { endedBy = "timeout"; break; }
    const raf = await withTimeout(page.evaluate(() => new Promise<boolean>((resolve) => requestAnimationFrame(() => resolve(true)))), remainingForRaf);
    if (raf.error !== null) { driverError("stabilization", raf.error); driverFailed = true; break; }
    if (raf.timedOut) { endedBy = "timeout"; break; }
    const remainingForSample = deadline - performance.now();
    if (remainingForSample <= 0) { endedBy = "timeout"; break; }
    const sampledCurr = await withTimeout(samplePage(page, sampleInput), remainingForSample);
    if (sampledCurr.error !== null) { driverError("stabilization", sampledCurr.error); driverFailed = true; break; }
    if (sampledCurr.value === null) { endedBy = "timeout"; break; }
    stabilizationAttempts++;
    const curr = sampledCurr.value;
    const currHash = sha(stable(curr.signature));
    before = prev;
    settled = curr;
    lastPairDiffered = currHash !== prevHash;
    if (!lastPairDiffered && curr.signature.fonts !== "loading") { stabilized = true; endedBy = "stable"; break; }
    prev = curr;
    prevHash = currHash;
  }
  const stabilizationMs = Math.round(performance.now() - stabilizationStart);
  // A driver error is not a timeout: it is reported as screen-driver-error.
  const stabilizationTimedOut = !stabilized && endedBy === "timeout" && !driverFailed;

  const readBuildIds = async (): Promise<DomBuildIds> => (await withTimeout(readDomBuildIds(page, options.sourceBinding), phaseBoundMs)).value ?? { buildId: null, outputId: null };
  const domIds = await readBuildIds();
  const bindingBefore = verifyBinding(options.sourceBinding, domIds.buildId, domIds.outputId);
  // After a driver error during stabilization the page is not captured.
  const shot = driverFailed ? null : await withTimeout(page.screenshot({ fullPage }), phaseBoundMs);
  const bytes = shot?.value ?? null;
  if (shot?.error) driverError("screenshot", shot.error);
  else if (shot?.timedOut) infrastructure.push({ kind: "screen-screenshot-timeout", detail: `the host screenshot did not finish within ${phaseBoundMs} ms`, fatal: true });
  const afterSample = bytes === null ? null : await withTimeout(samplePage(page, sampleInput), phaseBoundMs);
  const after = afterSample?.value ?? null;
  if (afterSample?.error) driverError("post-capture sample", afterSample.error);
  const postCaptureTimedOut = afterSample?.timedOut === true;
  if (postCaptureTimedOut) infrastructure.push({ kind: "screen-post-capture-timeout", detail: `the sample after the screenshot did not finish within ${phaseBoundMs} ms`, fatal: false });
  const domIdsAfter = await readBuildIds();
  const bindingAfter = verifyBinding(options.sourceBinding, domIdsAfter.buildId, domIdsAfter.outputId);

  // Public capture digests are keyed with a per-run secret that never leaves this call: they compare
  // samples within the run, but a reader cannot test guessed page text against them.
  const captureKey = randomBytes(32);
  const captureDigest = (sample: RawSample): string => createHmac("sha256", captureKey).update(stable(sample.signature)).digest("hex");
  const captureBefore = captureDigest(before);
  const captureStable = captureDigest(settled);
  const captureAfter = after === null ? "" : captureDigest(after);
  const postScreenshotDrifted = after !== null && captureStable !== captureAfter;
  // Drift means two samples really differed; a budget that ran out before a second sample is a timeout.
  const preScreenshotDrifted = !stabilized && lastPairDiffered;
  const drifted = preScreenshotDrifted || postScreenshotDrifted;

  const driftDetails: ScreenDriftDetail[] = [
    ...(preScreenshotDrifted ? computeScreenDriftDetails(before, settled, "pre-screenshot") : []),
    ...(postScreenshotDrifted && after !== null ? computeScreenDriftDetails(settled, after, "post-screenshot") : []),
  ].slice(0, MAX_DRIFT_DETAILS);

  const samples = after === null ? [before, settled] : [before, settled, after];
  const fontsAllReady = samples.every((sample) => sample.fontsReady);
  const timedOut = fonts.timedOut || stabilizationTimedOut || postCaptureTimedOut;
  const completeSignature = samples.every((sample) => sample.signatureTextComplete && sample.ancestorSignatureComplete);
  const stableCapture = stabilized && !timedOut && !drifted && completeSignature && fontsAllReady && after !== null;

  if (fonts.timedOut) infrastructure.push({ kind: "screen-font-layout-timeout", detail: timeout === 0 ? "stabilizationTimeoutMs is 0: document fonts and layout were not awaited" : `document.fonts.ready did not resolve within ${timeout} ms`, fatal: false });
  if (stabilizationTimedOut && timeout > 0) infrastructure.push({ kind: "screen-stabilization-timeout", detail: `no two consecutive identical samples within ${timeout} ms after the first sample (first sample ${firstSampleMs} ms, ${stabilizationAttempts} further samples)`, fatal: false });
  if (endedBy === "attempt-limit") infrastructure.push({ kind: "screen-stabilization-attempt-limit", detail: `no two consecutive identical samples within the ${MAX_STABILIZATION_ATTEMPTS}-sample attempt limit (${stabilizationMs} of ${timeout} ms used)`, fatal: false });
  if (!fontsAllReady && !fonts.timedOut) infrastructure.push({ kind: "screen-fonts-not-ready", detail: "document fonts were still loading in a compared sample", fatal: false });
  if (drifted) infrastructure.push({ kind: "screen-capture-drift", detail: summarizeDriftDetails(driftDetails), fatal: false });
  if (!samples.every((sample) => sample.signatureTextComplete)) infrastructure.push({ kind: "screen-dom-signature-incomplete", detail: `direct child text exceeded the ${MAX_SIGNATURE_TEXT_BYTES}-byte capture bound or browser hashing was unavailable`, fatal: false });
  if (!samples.every((sample) => sample.ancestorSignatureComplete)) infrastructure.push({ kind: "screen-paint-signature-incomplete", detail: `a target ancestor chain exceeded the ${MAX_SIGNATURE_ANCESTORS}-ancestor capture bound`, fatal: false });

  const bindingStable = bindingBefore.status === "verified-container-only" && bindingAfter.status === "verified-container-only" && bindingBefore.detail === bindingAfter.detail && domIds.buildId === domIdsAfter.buildId && domIds.outputId === domIdsAfter.outputId;
  if (!bindingStable) events.push({ kind: "source-binding-unavailable", detail: bindingAfter.detail ?? bindingBefore.detail ?? "host build container binding unavailable or changed during capture" });

  let rootException = false;
  for (const [kind, entries, counts, roots] of [["allowed-scroll-container", allowedEntries, settled.exceptions.allowed, settled.exceptions.allowedRoot], ["intentional-overlay", overlayEntries, settled.exceptions.overlay, settled.exceptions.overlayRoot]] as const) {
    entries.forEach((entry, index) => {
      if (roots[index] === true) {
        // Regardless of scope: an exception on html/body exempts the page, so no clean claim.
        rootException = true;
        events.push({ kind: "screen-exception-too-broad", detail: `${kind} ${entry.selector} matches the document root or body` });
      }
      if ((counts[index] ?? 0) <= 0 && entry.scope === "scenario") {
        events.push({ kind: "screen-exception-unused", detail: `${kind} ${entry.selector} matched no current target` });
      }
    });
  }

  // runId is public report data, not a filesystem component. Hash it before naming an artifact.
  let relativePath: string | null = null;
  let dimensions: { widthPx: number; heightPx: number } | null = null;
  if (bytes !== null) {
    const artifactDir = join(options.output.dir, "evidence"); mkdirSync(artifactDir, { recursive: true });
    relativePath = `evidence/screen-${sha(runId).slice(0, 32)}.png`; writeFileSync(join(options.output.dir, relativePath), bytes);
    dimensions = pngSize(bytes); if (!dimensions) infrastructure.push({ kind: "screen-screenshot-invalid", detail: "host screenshot was not a PNG with IHDR dimensions", fatal: true });
  }

  const effectiveBinding: Binding = bindingStable ? bindingAfter : { status: options.sourceBinding ? "declared" : "unknown", files: new Set(), containerFiles: new Map(), detail: bindingAfter.detail };
  const evaluations = evaluateScreenTargets(settled.targets, {
    binding: effectiveBinding, stableCapture, artifactPath: relativePath,
    siblingOverlap: siblingOverlapEnabled,
    smallText: { enabled: smallTextEnabled, thresholdPx: smallTextThreshold },
    smallTouch: { enabled: smallTouchEnabled, thresholdPx: smallTouchThreshold },
  });
  const findings = screenFindings(evaluations, relativePath);
  // The gate mirrors the print profile: `error` lets warnings stay visible without failing the run.
  const gatingFindings = findings.filter((finding) => failOn === "warn" || finding.severity === "error").length;

  const measured = evaluations.filter((entry) => entry.status === "measured").length;
  const excluded = evaluations.filter((entry) => entry.status === "excluded").length;
  const notMeasured = evaluations.filter((entry) => entry.status === "not-measured").length;
  const unsampled = unsampledCount(settled.unsampled);
  if (unsampled > 0) infrastructure.push({ kind: "screen-subtree-unsampled", detail: unsampledDetail(settled.unsampled), fatal: false });
  // A page with candidates but no measurements has no positive observation to support Clean.
  const insufficient = !stableCapture || settled.omittedCount > 0 || unsampled > 0 || notMeasured > 0 || measured === 0 || rootException;
  const verdict: RunVerdict = infrastructure.some((entry) => entry.fatal) ? "infrastructure" : insufficient ? "insufficient-coverage" : gatingFindings > 0 ? "findings" : "clean";

  const report: PublicScreenReport = {
    ...await reportHead(verdict, settled.deviceScaleFactor),
    targetInventory: {
      complete: settled.omittedCount === 0 && unsampled === 0 && completeSignature,
      omittedCount: settled.omittedCount + unsampled,
      reason: settled.omittedCount ? "screen/target-enumeration-capped" : unsampled ? "screen/unsampled-subtree" : !completeSignature ? "screen/signature-incomplete" : null,
    },
    coverage: {
      candidates: evaluations.length,
      measured,
      excluded,
      notMeasured,
      allowedScrollContainers: allowedEntries.map((entry, index) => ({ ...entry, count: settled.exceptions.allowed[index] ?? 0 })),
      intentionalOverlays: overlayEntries.map((entry, index) => ({ ...entry, count: settled.exceptions.overlay[index] ?? 0 })),
    },
    capture: {
      before: captureBefore,
      stable: captureStable,
      after: captureAfter,
      fontsReady: fonts.value === true && fontsAllReady,
      timedOut,
      drifted,
      stabilized,
      stabilizationAttempts,
      stabilizationEndedBy: endedBy,
      firstSampleMs,
      driftDetails,
    },
    artifact: bytes !== null && dimensions ? {
      ...emptyArtifact,
      relativePath,
      sha256: sha(bytes),
      byteLength: bytes.length,
      widthPx: dimensions.widthPx,
      heightPx: dimensions.heightPx,
    } : emptyArtifact,
    evaluations,
    findings,
    infrastructure,
    events,
  };
  return verdict === "clean" || verdict === "findings" ? { ok: true, report } : { ok: false, report };
}
