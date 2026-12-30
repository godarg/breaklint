/**
 * The interface of the process that reads PDFs under limits of time, memory and size. Types only:
 * the runner decides no exit code, and a caller must turn every failure into a named one.
 */

/** The tasks the child can run, one module each. */
export type PdfTaskName = "count-pages";

export interface PdfTaskLimits {
  fileBytes: number;
  pages: number;
  glyphs: number;
  /** Resident memory of the child. Polled, so it can be exceeded for one interval. */
  residentBytes: number;
  timeMs: number;
  /** The JSON result line, and all returned buffers together. */
  resultBytes: number;
  bufferBytes: number;
}

export type PdfTaskFailure =
  | "no-pdf-reader"
  | "file-too-large"
  | "too-many-pages"
  | "too-many-glyphs"
  | "memory"
  | "time"
  | "result-too-large"
  | "encrypted"
  | "not-a-pdf"
  | "crashed"
  | "aborted";

export interface PdfTaskInput {
  task: PdfTaskName;
  files: { name: string; bytes: Uint8Array }[];
  /** JSON. */
  params: unknown;
  limits?: Partial<PdfTaskLimits>;
  /** End of the document's time budget, epoch milliseconds; `limits.timeMs` never reaches past it. */
  deadlineAt: number;
  signal: AbortSignal;
}

export type PdfTaskResult<T> =
  | { ok: true; value: T; buffers: Record<string, Uint8Array>; elapsedMs: number; peakResidentBytes: number }
  | { ok: false; reason: PdfTaskFailure; detail: string };

export type RunBoundedPdfTask = <T>(input: PdfTaskInput) => Promise<PdfTaskResult<T>>;
