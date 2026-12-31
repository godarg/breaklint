/**
 * Reads PDFs in a process of its own, under limits of time, memory and size. The runner decides no
 * exit code: a caller must turn every failure into a named one.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { resolvePackageRoot } from "../acquire/browser.ts";
import { SUPPORTED_PDFJS_VERSION } from "../core/enums.ts";
import { KILL_GRACE_MS, READER_HEAP_MB, pdfTaskLimits } from "./limits.ts";
import { WATCHDOG_EXIT, bufferFile, type PdfTaskEndLine, type PdfTaskJob, type PdfTaskOutcome } from "./task-protocol.ts";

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

export const PDF_TASK_FAILURES = [
  "no-pdf-reader",
  "file-too-large",
  "too-many-pages",
  "too-many-glyphs",
  "memory",
  "time",
  "result-too-large",
  "encrypted",
  "not-a-pdf",
  "crashed",
  "aborted",
] as const;
export type PdfTaskFailure = (typeof PDF_TASK_FAILURES)[number];

export interface PdfTaskInput {
  task: PdfTaskName;
  /**
   * One or more, each with a name of its own. The bytes are not copied, because they can be hundreds of
   * megabytes: they must stay as they are until the result is there.
   */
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

export interface PdfTaskDependencies {
  /** Directory whose module resolution finds `pdfjs-dist`. Defaults to the working directory. */
  fromDir?: string;
  /** File URL of a task module to run instead of the named one. For tests. */
  taskModule?: string;
  /** Starts the child instead of Node's own `spawn`. For tests. */
  spawn?: typeof spawn;
  /** Heap of the thread that reads, instead of `READER_HEAP_MB`. For tests. */
  readerHeapMb?: number;
}

type Refusal = { ok: false; reason: PdfTaskFailure; detail: string };
const refusal = (reason: PdfTaskFailure, detail: string): Refusal => ({ ok: false, reason, detail });
const resultTooLarge = (limit: number): Refusal => refusal("result-too-large", `the result is larger than ${limit} bytes`);
const columnsTooLarge = (limit: number): Refusal => refusal("result-too-large", `the returned columns are larger than ${limit} bytes`);
const megabytes = (bytes: number): string => `${Math.round(bytes / 1_048_576)} MB`;

function findReader(fromDir: string): string | Refusal {
  const root = resolvePackageRoot("pdfjs-dist", fromDir);
  if (root === null) return refusal("no-pdf-reader", "pdfjs-dist is not installed");
  let declared: unknown;
  try { declared = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: unknown }).version; }
  catch { declared = undefined; }
  return declared === SUPPORTED_PDFJS_VERSION
    ? root
    : refusal("no-pdf-reader", `pdfjs-dist ${String(declared ?? "of unknown version")} is installed; ${SUPPORTED_PDFJS_VERSION} is needed`);
}

/**
 * What can be told without a reader. A file that does not close with its end mark was probably cut
 * off; pdf.js opens some of those as if nothing were missing. A file that was cut exactly behind an
 * earlier end mark cannot be told from a whole one.
 */
function refuseFile(name: string, bytes: Uint8Array, limit: number): Refusal | null {
  if (bytes.byteLength > limit) return refusal("file-too-large", `${name}: ${bytes.byteLength} bytes; at most ${limit} are read`);
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(1_024, bytes.byteLength));
  const tail = Buffer.from(bytes.buffer, bytes.byteOffset + Math.max(0, bytes.byteLength - 1_024), Math.min(1_024, bytes.byteLength));
  if (!head.includes("%PDF-")) return refusal("not-a-pdf", `${name}: ${bytes.byteLength === 0 ? "the file is empty" : "the file does not start as a PDF"}`);
  if (!/%%EOF[\0\t\n\f\r ]*$/u.test(tail.toString("latin1"))) return refusal("not-a-pdf", `${name}: the file does not end with the end mark of a PDF (%%EOF); it may have been cut off`);
  return null;
}

interface ChildEnd {
  exitCode: number | null;
  /** Set when a signal ended the child. */
  signal: string | null;
  line: Buffer;
  stderr: string;
  /** Why the parent killed the child, if it did. */
  killed: Refusal | null;
}

interface ChildInput { endsAt: number; resultBytes: number; timeDetail: string; signal: AbortSignal; start: typeof spawn }

/** Rejects only when no child was started. */
function runChild(folder: string, input: ChildInput): Promise<ChildEnd> {
  return new Promise((resolveEnd, reject) => {
    const typescript = import.meta.url.endsWith(".ts");
    const child = input.start(process.execPath, [
      ...(typescript ? ["--experimental-strip-types"] : []),
      fileURLToPath(new URL(typescript ? "./task-child.ts" : "./task-child.js", import.meta.url)),
      folder,
    ], {
      stdio: ["ignore", "ignore", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].flatMap((name) => process.env[name] === undefined ? [] : [[name, process.env[name]]])),
        // Node passes this one on to every child that does not name it.
        NODE_V8_COVERAGE: undefined,
      },
    });
    // Before anything else is touched: a child that could not be started has no streams, reports that
    // only here and never closes. Without a listener the report would end the whole process. A child
    // that does run can report a failed kill here; that one is waited for.
    child.on("error", (error) => { if (child.pid === undefined) reject(error); });
    if (child.pid === undefined) return;

    let killed: Refusal | null = null;
    const kill = (why: Refusal): void => { killed ??= why; child.kill("SIGKILL"); };
    const abort = (): void => kill(refusal("aborted", "the run was stopped while the PDF was read"));
    // The child stops itself; this is for one that no longer can.
    const timer = setTimeout(
      () => kill(refusal("time", `${input.timeDetail}, and the reader did not stop by itself`)),
      Math.max(0, input.endsAt - Date.now()) + KILL_GRACE_MS,
    );
    input.signal.addEventListener("abort", abort, { once: true });
    const unreadable = (error: Error): void => kill(refusal("crashed", `the output of the PDF reader could not be read: ${String(error).slice(0, 200)}`));
    const chunks: Buffer[] = [];
    let received = 0;
    (child.stdio[3] as Readable).on("error", unreadable).on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > input.resultBytes) kill(resultTooLarge(input.resultBytes));
      else chunks.push(chunk);
    });
    let stderr = ""; // its end, long enough for a fatal error of V8 with the stack below it
    child.stderr!.on("error", unreadable).setEncoding("utf8").on("data", (text: string) => { stderr = (stderr + text).slice(-65_536); });
    // `close`, not `exit`: only then has everything the child wrote arrived.
    child.once("close", (exitCode, signal) => {
      clearTimeout(timer);
      input.signal.removeEventListener("abort", abort);
      resolveEnd({ exitCode, signal, line: Buffer.concat(chunks), stderr, killed });
    });
  });
}

function validOutcome(value: unknown): value is PdfTaskOutcome {
  const outcome = value as Partial<Record<"ok" | "value" | "buffers" | "reason" | "detail", unknown>> | null | undefined;
  if (outcome?.ok === true) {
    const { buffers } = outcome;
    return "value" in outcome && Array.isArray(buffers) && buffers.every((name) => typeof name === "string") && new Set(buffers).size === buffers.length;
  }
  return outcome?.ok === false && (PDF_TASK_FAILURES as readonly unknown[]).includes(outcome.reason) && typeof outcome.detail === "string";
}

/** What the child sent, if all of it arrived and has the agreed shape. */
function endLineOf(line: Buffer): PdfTaskEndLine | null {
  try {
    const parsed = JSON.parse(line.toString("utf8")) as Partial<PdfTaskEndLine> | null;
    return parsed?.end === true && Number.isSafeInteger(parsed.peakResidentBytes) && validOutcome(parsed.outcome) ? parsed as PdfTaskEndLine : null;
  } catch { return null; }
}

/** V8 does not always manage to end only the thread. Then it says this and aborts the whole child. */
const HEAP_IS_FULL = /^FATAL ERROR: .*\bout of memory\b/mu;

function crash(end: ChildEnd): Refusal {
  // Killed from outside: on Linux and in containers this is how the system takes memory back.
  const how = end.signal === null ? "ended without a result" : `was stopped by ${end.signal}${end.signal === "SIGKILL" ? "; the machine may be out of memory" : ""}`;
  const said = /^(?:\w*Error\b|.*\bFATAL\b).*$/mu.exec(end.stderr)?.[0].trim().slice(0, 200);
  return refusal("crashed", `the PDF reader ${how}${said ? `: ${said}` : ""}`);
}

/** Into an array of the final size: a column can be as large as half a gigabyte. */
async function readColumn(path: string, size: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(size);
  const file = await open(path, "r");
  try {
    for (let at = 0; at < size;) {
      const { bytesRead } = await file.read(bytes, at, size - at, at);
      if (bytesRead === 0) throw new Error("a returned column is shorter than its file said");
      at += bytesRead;
    }
  } finally { await file.close(); }
  return bytes;
}

/**
 * Never rejects for a PDF, a machine or a run that fails: each of these is a named result. It throws
 * for a call that cannot be right, before anything starts: a limit that a caller may not set, no PDF,
 * or two of one name.
 */
export async function runBoundedPdfTask<T>(input: PdfTaskInput, dependencies: PdfTaskDependencies = {}): Promise<PdfTaskResult<T>> {
  const limits = pdfTaskLimits(input.limits);
  // The names and the arrays checked here are those written below, whatever the caller does to its list meanwhile.
  const given = input.files.map(({ name, bytes }) => ({ name, bytes }));
  if (given.length === 0) throw new TypeError("a PDF task needs at least one PDF");
  if (new Set(given.map(({ name }) => name)).size !== given.length) throw new TypeError("two PDFs of one task have the same name");
  const temporary: { folder?: string } = {};
  let result: PdfTaskResult<T>;
  try { result = await run<T>({ ...input, files: given }, limits, dependencies, temporary); }
  catch (error) {
    result = refusal("crashed", `the PDF reader could not be run: ${String(error).slice(0, 200)}`);
  }
  const { folder } = temporary;
  if (folder === undefined) return result;
  try { await rm(folder, { recursive: true, force: true, maxRetries: 3 }); }
  catch (error) {
    // It holds a copy of the document, so it is not left behind in silence, not even beside a good result.
    const left = `the temporary folder ${folder} could not be removed: ${String(error).slice(0, 200)}`;
    return result.ok ? refusal("crashed", left) : refusal(result.reason, `${result.detail}; ${left}`);
  }
  return result;
}

async function run<T>(input: PdfTaskInput, limits: PdfTaskLimits, dependencies: PdfTaskDependencies, temporary: { folder?: string }): Promise<PdfTaskResult<T>> {
  const startedAt = Date.now();
  const started = performance.now();
  const { signal } = input;
  const endsAt = Math.min(startedAt + limits.timeMs, input.deadlineAt);
  const timeDetail = input.deadlineAt < startedAt + limits.timeMs
    ? "the time budget of the document ended while the PDF was read"
    : `reading the PDF took longer than ${limits.timeMs / 1_000} s`;
  const stopped = (): Refusal | null => signal.aborted ? refusal("aborted", "the run was stopped before the PDF was read")
    : Date.now() < endsAt ? null
      : refusal("time", input.deadlineAt === endsAt ? "the time budget of the document ended before the PDF was read" : timeDetail);

  const early = stopped();
  if (early) return early;
  // Views of a fixed length: one over a buffer that grows would grow past the size that is checked.
  const given = input.files.map(({ name, bytes }) => ({ name, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) }));
  for (const file of given) {
    const refused = refuseFile(file.name, file.bytes, limits.fileBytes);
    if (refused) return refused;
  }
  const reader = findReader(resolve(dependencies.fromDir ?? process.cwd()));
  if (typeof reader !== "string") return reader;
  const files = given.map(({ name }, index) => ({ name, file: `input-${index}.pdf` }));
  const job: PdfTaskJob = {
    task: input.task, taskModule: dependencies.taskModule ?? null, readerRoot: reader, files, params: input.params, limits,
    readerHeapMb: dependencies.readerHeapMb ?? READER_HEAP_MB, parentPid: process.pid, endsAt,
  };
  const staged = [...given.map(({ bytes }, index) => ({ file: files[index]!.file, bytes })), { file: "job.json", bytes: JSON.stringify(job) }];

  const folder = temporary.folder = mkdtempSync(join(tmpdir(), "breaklint-pdf-")); // mode 0700
  for (const { file, bytes } of staged) {
    await writeFile(join(folder, file), bytes, { mode: 0o600, flag: "wx" });
    const late = stopped();
    if (late) return late;
  }

  const end = await runChild(folder, { endsAt, resultBytes: limits.resultBytes, timeDetail, signal, start: dependencies.spawn ?? spawn });
  // The child's own reason comes first: it saw the limit. Then the parent's, and only then what is
  // missing from the result, because a child that was stopped lacks its end line in any case.
  if (end.exitCode === WATCHDOG_EXIT.memory) return refusal("memory", `reading the PDF needed more than ${megabytes(limits.residentBytes)} of memory`);
  if (end.exitCode === WATCHDOG_EXIT.heap || (end.exitCode !== 0 && HEAP_IS_FULL.test(end.stderr))) return refusal("memory", `reading the PDF needed more than ${job.readerHeapMb} MB for its objects`);
  if (end.exitCode === WATCHDOG_EXIT.time) return refusal("time", timeDetail);
  if (end.killed) return end.killed;
  // A result does not make up for a child that ended badly after it.
  const line = end.exitCode === 0 ? endLineOf(end.line) : null;
  if (!line) return crash(end);
  const { outcome } = line;
  if (!outcome.ok) return refusal(outcome.reason, outcome.detail);
  const columns = outcome.buffers.map((name, index) => {
    const path = join(folder, bufferFile(index));
    return { name, path, size: statSync(path).size };
  });
  if (columns.reduce((sum, { size }) => sum + size, 0) > limits.bufferBytes) return columnsTooLarge(limits.bufferBytes);
  const read: [string, Uint8Array][] = [];
  for (const { name, path, size } of columns) read.push([name, await readColumn(path, size)]);
  // The child kept its limits; taking over what it wrote can still have passed the end.
  if (signal.aborted) return refusal("aborted", "the run was stopped while the PDF was read");
  if (Date.now() >= endsAt) return refusal("time", timeDetail);
  return { ok: true, value: outcome.value as T, buffers: Object.fromEntries(read), elapsedMs: Math.round(performance.now() - started), peakResidentBytes: line.peakResidentBytes };
}
