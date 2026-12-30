/**
 * Reads PDFs in a process of its own, under limits of time, memory and size. The runner decides no
 * exit code: a caller must turn every failure into a named one.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { resolvePackageRoot } from "../acquire/browser.ts";
import { SUPPORTED_PDFJS_VERSION } from "../core/enums.ts";
import { KILL_GRACE_MS, READER_HEAP_MB, pdfTaskLimits } from "./limits.ts";
import { WATCHDOG_EXIT, type PdfTaskEndLine, type PdfTaskJob } from "./task-protocol.ts";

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

export interface PdfTaskDependencies {
  /** Directory whose module resolution finds `pdfjs-dist`. Defaults to the working directory. */
  fromDir?: string;
  /** File URL of a task module to run instead of the named one. For tests. */
  taskModule?: string;
}

type Refusal = { ok: false; reason: PdfTaskFailure; detail: string };
const refusal = (reason: PdfTaskFailure, detail: string): Refusal => ({ ok: false, reason, detail });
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
 * What can be told without a reader. A file without its end mark was probably cut off; pdf.js opens
 * some of those as if nothing were missing.
 */
function refuseFile(name: string, bytes: Uint8Array, limit: number): Refusal | null {
  if (bytes.byteLength > limit) return refusal("file-too-large", `${name}: ${bytes.byteLength} bytes; at most ${limit} are read`);
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(1_024, bytes.byteLength));
  const tail = Buffer.from(bytes.buffer, bytes.byteOffset + Math.max(0, bytes.byteLength - 1_024), Math.min(1_024, bytes.byteLength));
  if (!head.includes("%PDF-")) return refusal("not-a-pdf", `${name}: ${bytes.byteLength === 0 ? "the file is empty" : "the file does not start as a PDF"}`);
  if (!tail.includes("%%EOF")) return refusal("not-a-pdf", `${name}: no end mark (%%EOF) in the last 1,024 bytes; the file may have been cut off`);
  return null;
}

interface ChildEnd {
  exitCode: number | null;
  line: Buffer;
  stderr: string;
  /** Why the parent killed the child, if it did. */
  killed: Refusal | null;
}

function runChild(folder: string, input: { endsAt: number; resultBytes: number; timeDetail: string; signal: AbortSignal }): Promise<ChildEnd> {
  return new Promise((resolveEnd, reject) => {
    const typescript = import.meta.url.endsWith(".ts");
    const child = spawn(process.execPath, [
      ...(typescript ? ["--experimental-strip-types"] : []),
      fileURLToPath(new URL(typescript ? "./task-child.ts" : "./task-child.js", import.meta.url)),
      folder,
    ], {
      stdio: ["ignore", "ignore", "pipe", "pipe"],
      windowsHide: true,
      env: Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].flatMap((name) => process.env[name] === undefined ? [] : [[name, process.env[name]]])),
    });
    let killed: Refusal | null = null;
    const kill = (why: Refusal): void => { killed ??= why; child.kill("SIGKILL"); };
    const abort = (): void => kill(refusal("aborted", "the run was stopped while the PDF was read"));
    // The child stops itself; this is for one that no longer can.
    const timer = setTimeout(
      () => kill(refusal("time", `${input.timeDetail}, and the reader did not stop by itself`)),
      Math.max(0, input.endsAt - Date.now()) + KILL_GRACE_MS,
    );
    const chunks: Buffer[] = [];
    let received = 0;
    (child.stdio[3] as Readable).on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > input.resultBytes) kill(refusal("result-too-large", `the result is larger than ${input.resultBytes} bytes`));
      else chunks.push(chunk);
    });
    let stderr = "";
    child.stderr!.setEncoding("utf8").on("data", (text: string) => { stderr = (stderr + text).slice(-4_096); });
    const settle = (): void => { clearTimeout(timer); input.signal.removeEventListener("abort", abort); };
    child.once("error", (error) => { settle(); reject(error); });
    // `close`, not `exit`: only then has everything the child wrote arrived.
    child.once("close", (exitCode) => { settle(); resolveEnd({ exitCode, line: Buffer.concat(chunks), stderr, killed }); });
    input.signal.addEventListener("abort", abort, { once: true });
    if (input.signal.aborted) abort();
  });
}

function endLineOf(line: Buffer): PdfTaskEndLine | null {
  try {
    const parsed = JSON.parse(line.toString("utf8")) as Partial<PdfTaskEndLine> | null;
    return parsed?.end === true ? parsed as PdfTaskEndLine : null;
  } catch { return null; }
}

/**
 * Never rejects for a PDF, a machine or a run that fails: each of these is a named result. It throws
 * for a limit that a caller may not set, before anything starts.
 */
export async function runBoundedPdfTask<T>(input: PdfTaskInput, dependencies: PdfTaskDependencies = {}): Promise<PdfTaskResult<T>> {
  const limits = pdfTaskLimits(input.limits);
  if (new Set(input.files.map((file) => file.name)).size !== input.files.length) throw new TypeError("two PDFs of one task have the same name");
  const startedAt = Date.now();
  const started = performance.now();
  const endsAt = Math.min(startedAt + limits.timeMs, input.deadlineAt);
  const timeDetail = input.deadlineAt < startedAt + limits.timeMs
    ? "the time budget of the document ended while the PDF was read"
    : `reading the PDF took longer than ${limits.timeMs / 1_000} s`;

  if (input.signal.aborted) return refusal("aborted", "the run was stopped before the PDF was read");
  if (endsAt <= startedAt) return refusal("time", "the time budget of the document ended before the PDF was read");
  for (const file of input.files) {
    const refused = refuseFile(file.name, file.bytes, limits.fileBytes);
    if (refused) return refused;
  }
  const reader = findReader(dependencies.fromDir ?? process.cwd());
  if (typeof reader !== "string") return reader;

  let folder: string | null = null;
  try {
    folder = mkdtempSync(join(tmpdir(), "breaklint-pdf-")); // mode 0700
    const own = { mode: 0o600, flag: "wx" };
    const files = input.files.map((file, index) => ({ name: file.name, file: `input-${index}.pdf` }));
    for (const [index, file] of files.entries()) await writeFile(join(folder, file.file), input.files[index]!.bytes, own);
    const job: PdfTaskJob = {
      task: input.task, taskModule: dependencies.taskModule ?? null, readerRoot: reader, files, params: input.params, limits, endsAt,
    };
    await writeFile(join(folder, "job.json"), JSON.stringify(job), own);

    const end = await runChild(folder, { endsAt, resultBytes: limits.resultBytes, timeDetail, signal: input.signal });
    // The child's own reason comes first: it saw the limit. Then the parent's, and only then what is
    // missing from the result, because a child that was stopped lacks its end line in any case.
    if (end.exitCode === WATCHDOG_EXIT.memory) return refusal("memory", `reading the PDF needed more than ${megabytes(limits.residentBytes)} of memory`);
    if (end.exitCode === WATCHDOG_EXIT.heap) return refusal("memory", `reading the PDF needed more than ${READER_HEAP_MB} MB for its objects`);
    if (end.exitCode === WATCHDOG_EXIT.time) return refusal("time", timeDetail);
    if (end.killed) return end.killed;
    const line = endLineOf(end.line);
    if (!line) {
      const said = /^.*\b(?:Error|FATAL)\b.*$/mu.exec(end.stderr)?.[0].trim().slice(0, 200);
      return refusal("crashed", `the PDF reader ended without a result${said ? `: ${said}` : ""}`);
    }
    const { outcome } = line;
    if (!outcome.ok) return refusal(outcome.reason, outcome.detail);
    const sizes = outcome.buffers.map(({ file }) => statSync(join(folder!, file)).size);
    if (sizes.reduce((sum, size) => sum + size, 0) > limits.bufferBytes) {
      return refusal("result-too-large", `the returned columns are larger than ${limits.bufferBytes} bytes`);
    }
    const buffers = Object.fromEntries(outcome.buffers.map(({ name, file }) => [name, new Uint8Array(readFileSync(join(folder!, file)))]));
    return { ok: true, value: outcome.value as T, buffers, elapsedMs: Math.round(performance.now() - started), peakResidentBytes: line.peakResidentBytes };
  } catch (error) {
    return refusal("crashed", `the PDF reader could not be run: ${String(error).slice(0, 200)}`);
  } finally {
    if (folder !== null) rmSync(folder, { recursive: true, force: true });
  }
}
