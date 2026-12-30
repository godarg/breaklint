/** The limits of the process that reads PDFs. No other file states one. */

import { MAX_PAGES, MAX_RESOURCE_BYTES } from "../measure/freeze.ts";
import type { PdfTaskLimits } from "./bounded-task.ts";

const MIB = 1_048_576;

export const PDF_TASK_LIMITS: Readonly<PdfTaskLimits> = {
  fileBytes: MAX_RESOURCE_BYTES,
  pages: MAX_PAGES,
  /** 2,000 pages at the 2,300 characters a page of our public documents holds come to 4.6 million. */
  glyphs: 5_000_000,
  /** One page whose stream unpacks to 1.5 GB took 1.73 GB. */
  residentBytes: 1_536 * MIB,
  timeMs: 120_000,
  resultBytes: 64 * MIB,
  bufferBytes: 512 * MIB,
};

/** The one limit a caller may raise, and how far: a table of every glyph and painted box needs more. */
const MAX_RESIDENT_BYTES = 2_048 * MIB;

/** Pages of the print the delivered PDF is compared with: one oversized page holds many ordinary ones. */
export const MAX_REFERENCE_PAGES = 500;

/**
 * The V8 heap of the thread that reads. A second line only: decoded streams lie outside the heap, so
 * the resident memory of the whole process is what is watched.
 */
export const READER_HEAP_MB = 1_024;

/** How often the child looks at its memory and its clock. */
export const WATCH_INTERVAL_MS = 25;

/** How long after its time limit the child may take to stop itself before the parent kills it. */
export const KILL_GRACE_MS = 2_000;

/** A limit the caller sets too high, or not as a positive integer, is a mistake in the caller: it throws. */
export function pdfTaskLimits(lowered: Partial<PdfTaskLimits> = {}): PdfTaskLimits {
  const limits = { ...PDF_TASK_LIMITS };
  for (const [name, value] of Object.entries(lowered) as [keyof PdfTaskLimits, number][]) {
    const highest = name === "residentBytes" ? MAX_RESIDENT_BYTES : PDF_TASK_LIMITS[name];
    if (!Number.isSafeInteger(value) || value < 1 || !(value <= highest)) {
      throw new RangeError(`PDF task limit ${name} must be an integer from 1 to ${highest}`);
    }
    limits[name] = value;
  }
  return limits;
}
