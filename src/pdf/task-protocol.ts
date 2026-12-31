/** What the parent, the child process and the thread inside it say to each other. */

import type { PdfTaskFailure, PdfTaskLimits, PdfTaskName } from "./bounded-task.ts";

/** Written by the parent as `job.json` into the private folder whose path is the child's one argument. */
export interface PdfTaskJob {
  task: PdfTaskName;
  /** File URL of a task module that is not in the package; tests only. */
  taskModule: string | null;
  /** Root folder of `pdfjs-dist`. */
  readerRoot: string;
  /** `file` is a name inside the private folder. */
  files: { name: string; file: string }[];
  params: unknown;
  limits: PdfTaskLimits;
  readerHeapMb: number;
  /** Who started the child and waits for it. Written here because the child cannot tell a parent that already died from the process that took its place. */
  parentPid: number;
  /** Epoch milliseconds. */
  endsAt: number;
}

export type PdfTaskOutcome =
  /** `buffers` holds the names of the returned columns; the n-th lies in `bufferFile(n)`. */
  | { ok: true; value: unknown; buffers: string[] }
  | { ok: false; reason: PdfTaskFailure; detail: string };

/** Where in the private folder a column lies. Counted, so that no name leads out of the folder. */
export const bufferFile = (index: number): string => `buffer-${index}.bin`;

/**
 * The one line on file descriptor 3. `end` says that the child got to its end: without it, whatever
 * else arrived is a crash and not a short result. The child writes it last.
 */
export interface PdfTaskEndLine {
  outcome: PdfTaskOutcome;
  /** The highest value the watchdog saw, up to the moment the outcome was written. */
  peakResidentBytes: number;
  end: true;
}

/** How the child says that it stopped itself. Outside the codes Node uses, and below those of a signal. */
export const WATCHDOG_EXIT = { memory: 101, time: 102, heap: 103 } as const;

/** Thrown in a task to end it with a reason of its own. */
export class PdfTaskRefusal extends Error {
  readonly reason: PdfTaskFailure;
  constructor(reason: PdfTaskFailure, detail: string) {
    super(detail);
    this.name = "PdfTaskRefusal";
    this.reason = reason;
  }
}

/** The part of a pdf.js document the tasks use. */
export interface PdfDocument {
  /**
   * At least 1. What the PDF says of itself: pdf.js lowers a count that is too high, but passes one
   * that is too low. Whoever knows how many pages there must be has to compare.
   */
  readonly numPages: number;
  getPage(pageNumber: number): Promise<unknown>;
}

export interface PdfTaskContext {
  /** Names of the PDFs, in the caller's order. Each is read when it is opened, not before. */
  readonly files: readonly string[];
  readonly params: unknown;
  /** The task itself counts glyphs against `limits.glyphs`; the rest is watched around it. */
  readonly limits: Readonly<PdfTaskLimits>;
  /**
   * Refuses with a named reason what needs a password, is not a PDF, or has more pages than
   * `limits.pages`; `maxPages` can only lower that.
   */
  openPdf(name: string, maxPages?: number): Promise<PdfDocument>;
  refuse(reason: PdfTaskFailure, detail: string): never;
}

export interface PdfTaskModule {
  /**
   * `value` must survive JSON; large columns go into `buffers`. The result counts once nothing the
   * task started is still running: a promise nobody waited for can still turn it into a crash.
   */
  run(context: PdfTaskContext): Promise<{ value: unknown; buffers?: Record<string, Uint8Array> }>;
}
