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
  /** Epoch milliseconds. */
  endsAt: number;
}

export type PdfTaskOutcome =
  | { ok: true; value: unknown; buffers: { name: string; file: string }[] }
  | { ok: false; reason: PdfTaskFailure; detail: string };

/**
 * The one line on file descriptor 3. `end` says that the child got to its end: without it, whatever
 * else arrived is a crash and not a short result.
 */
export interface PdfTaskEndLine {
  end: true;
  peakResidentBytes: number;
  outcome: PdfTaskOutcome;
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
  readonly numPages: number;
  getPage(pageNumber: number): Promise<unknown>;
}

export interface PdfTaskContext {
  /** Names of the PDFs, in the caller's order. Each is read when it is opened, not before. */
  readonly files: readonly string[];
  readonly params: unknown;
  /** The task itself counts glyphs against `limits.glyphs`; the rest is watched around it. */
  readonly limits: Readonly<PdfTaskLimits>;
  /** Refuses with a named reason what is encrypted, not a PDF, or longer than `maxPages`. */
  openPdf(name: string, maxPages?: number): Promise<PdfDocument>;
  refuse(reason: PdfTaskFailure, detail: string): never;
}

export interface PdfTaskModule {
  /** `value` must survive JSON; large columns go into `buffers`. */
  run(context: PdfTaskContext): Promise<{ value: unknown; buffers?: Record<string, Uint8Array> }>;
}
