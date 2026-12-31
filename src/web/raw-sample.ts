/**
 * Private Node-side shapes of one in-page screen sample. Nothing here is public API; the public
 * report contract lives in types.ts.
 */

import { createHash } from "node:crypto";

export const sha = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");
export const stable = (value: unknown): string => JSON.stringify(value);

export type RawTarget = {
  selector: string; domPath: string; tag: string; id: string; className: string; textLength: number; directTextSha256: string | null;
  hasDirectText: boolean; isSvg: boolean; isSvgText: boolean; isInteractiveControl: boolean; siblingEligible: boolean;
  fontSizePx: number; siblingOverlapPx: number; svgTextOverflowPx: number;
  /** SVG text only: at least one ancestor <svg> viewport clips (overflow other than visible). */
  svgClipped: boolean;
  /** Any element inside an <svg> (the outer <svg> itself is HTML-side content). */
  svgInterior: boolean;
  paintSignature: string; ancestorSignatureComplete: boolean;
  box: { x: number; y: number; width: number; height: number } | null;
  coordinateSystem: "css-viewport-pixels" | "css-document-pixels";
  state: "candidate" | "excluded" | "not-measured"; reason: string | null; paint: string | null;
  transform: string | null; clipped: "none" | "partial" | "outside"; horizontalOverflow: number;
  /** The target itself is a named allowed scroll container (descendants are not). */
  allowedScroll: boolean;
  /** The clipping recorded in `clipped` is caused by a named allowed scroll container (the target or an ancestor). */
  clipByAllowed: boolean;
  /** The clipping recorded in `clipped` only shortens text that text-overflow or a line clamp declares as shortened. */
  clipByTruncation: boolean;
  /** `horizontalOverflow` is only text that the element's own text-overflow shortens. */
  overflowByTruncation: boolean;
  /** Non-text SVG target cut by an enclosing SVG viewport: web/content-clipped does not apply. */
  svgViewportCut: boolean;
  overlay: boolean; sourceContainer: number | null; scroll: { x: number; y: number };
};
export type RawSampleSignature = {
  url: string;
  viewport: [number, number, number];
  scroll: [number, number];
  document: [number, number, number, number, number];
  fonts: string;
  targetDigest?: string;
};
export type RawSample = {
  signature: RawSampleSignature; fontsReady: boolean; deviceScaleFactor: number; candidates: number; omittedCount: number;
  /** Drawn content the sample does not enter: hosts with an open shadow root, frames, and custom elements that show nothing readable. */
  unsampled: { shadowRoots: number; frames: number; opaque: number; names: string[] };
  signatureTextComplete: boolean; ancestorSignatureComplete: boolean;
  exceptions: { allowed: number[]; overlay: number[]; allowedRoot: boolean[]; overlayRoot: boolean[] }; targets: RawTarget[];
  /** Test-only: the in-page color parser applied to SampleInput.colorProbe. */
  colorProbe?: (number | null)[];
};
export type BrowserRawTarget = Omit<RawTarget, "directTextSha256"> & { directText: string | null };
export type BrowserRawSample = Omit<RawSample, "targets"> & { targets: BrowserRawTarget[] };

export const unsampledCount = ({ shadowRoots, frames, opaque }: RawSample["unsampled"]): number => shadowRoots + frames + opaque;

/**
 * Turns the browser's private sample into the Node-side sample. Direct text crosses this private
 * host boundary only to become a digest. It is never retained in the public report, artifact,
 * events, or evidence metadata.
 */
export function digestBrowserSample(sampled: BrowserRawSample, siblingOverlap: boolean): RawSample {
  const targets = sampled.targets.map(({ directText, ...target }) => ({ ...target, directTextSha256: directText === null ? null : sha(directText) }));
  // Fields of a rule that is not enabled never decide stability: without the sibling-overlap
  // opt-in, its two fields are absent from the digest.
  const targetDigest = JSON.stringify([sampled.unsampled, ...targets.map((target) => [
    target.selector, target.domPath, target.tag, target.id, target.className, target.textLength, target.directTextSha256,
    target.paintSignature, target.ancestorSignatureComplete, target.box?.x ?? null, target.box?.y ?? null, target.box?.width ?? null, target.box?.height ?? null,
    target.state, target.reason, target.paint, target.transform, target.horizontalOverflow, target.clipped,
    ...(siblingOverlap ? [target.siblingOverlapPx] : []), target.svgTextOverflowPx, target.svgClipped, target.svgInterior, target.fontSizePx, target.hasDirectText, target.isInteractiveControl,
    ...(siblingOverlap ? [target.siblingEligible] : []), target.allowedScroll, target.clipByAllowed, target.clipByTruncation, target.overflowByTruncation, target.svgViewportCut, target.overlay, target.sourceContainer,
  ])]);
  return { ...sampled, signature: { ...sampled.signature, targetDigest }, targets };
}
