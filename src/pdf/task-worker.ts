/**
 * The thread that reads: loads pdf.js, runs one task, posts one outcome as finished JSON. It writes
 * the JSON itself because the thread that watches it must never be busy.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

import { SUPPORTED_PDFJS_VERSION } from "../core/enums.ts";
import { PDF_TASKS } from "./tasks.ts";
import {
  PdfTaskRefusal, bufferFile, type PdfDocument, type PdfTaskContext, type PdfTaskJob, type PdfTaskModule, type PdfTaskOutcome,
} from "./task-protocol.ts";

const { folder, job } = workerData as { folder: string; job: PdfTaskJob };

interface PdfJs {
  version: string;
  getDocument(source: Record<string, unknown>): { promise: Promise<PdfDocument> };
}

async function loadReader(): Promise<PdfJs> {
  // Without the optional `@napi-rs/canvas`, pdf.js fails on import for want of this name. It draws
  // with it; reading text and operators does not touch it.
  (globalThis as { DOMMatrix?: unknown }).DOMMatrix ??= class {};
  const load = (file: string): Promise<unknown> => import(pathToFileURL(join(job.readerRoot, "legacy", "build", file)).href);
  let pdfjs: PdfJs;
  try {
    pdfjs = await load("pdf.mjs") as PdfJs;
    if (pdfjs.version !== SUPPORTED_PDFJS_VERSION) {
      throw new PdfTaskRefusal("no-pdf-reader", `pdfjs-dist ${pdfjs.version} was loaded; ${SUPPORTED_PDFJS_VERSION} is needed`);
    }
    // pdf.js loads this half when it opens the first PDF. Missing there, it would look like a crash.
    await load("pdf.worker.mjs");
  } catch (error) {
    if (error instanceof PdfTaskRefusal) throw error;
    throw new PdfTaskRefusal("no-pdf-reader", `pdfjs-dist did not load: ${String(error).slice(0, 200)}`);
  }
  return pdfjs;
}

let reader: Promise<PdfJs> | null = null;

async function openPdf(name: string, maxPages = job.limits.pages): Promise<PdfDocument> {
  const input = job.files.find((file) => file.name === name);
  if (!input) throw new Error(`the task has no PDF named ${name}`);
  const pdfjs = await (reader ??= loadReader());
  let document: PdfDocument;
  try {
    document = await pdfjs.getDocument({
      data: new Uint8Array(readFileSync(join(folder, input.file))),
      verbosity: 0,
      // What is read must not depend on the fonts of the machine.
      useSystemFonts: false, disableFontFace: true,
      standardFontDataUrl: join(job.readerRoot, "standard_fonts", "/"), cMapUrl: join(job.readerRoot, "cmaps", "/"), cMapPacked: true,
    }).promise;
  } catch (error) {
    const kind = (error as Error).name;
    if (kind === "PasswordException") throw new PdfTaskRefusal("encrypted", `${name}: the PDF needs a password`);
    if (kind === "InvalidPDFException") throw new PdfTaskRefusal("not-a-pdf", `${name}: ${(error as Error).message}`);
    throw error;
  }
  const { numPages } = document;
  if (!Number.isSafeInteger(numPages) || numPages < 1) throw new PdfTaskRefusal("not-a-pdf", `${name}: the PDF says it has ${numPages} pages`);
  const most = Math.min(job.limits.pages, maxPages);
  if (!(numPages <= most)) throw new PdfTaskRefusal("too-many-pages", `${name}: ${numPages} pages; at most ${most} are read`);
  return document;
}

const encode = (outcome: PdfTaskOutcome): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(outcome));

async function runTask(): Promise<Uint8Array<ArrayBuffer>> {
  const context: PdfTaskContext = {
    files: job.files.map((file) => file.name),
    params: job.params,
    limits: job.limits,
    openPdf,
    refuse(reason, detail) { throw new PdfTaskRefusal(reason, detail); },
  };
  try {
    const module = await (job.taskModule === null ? PDF_TASKS[job.task]() : import(job.taskModule) as Promise<PdfTaskModule>);
    const { value, buffers = {} } = await module.run(context);
    // Both sizes are checked before anything leaves this thread; the parent checks them again.
    const columns = Object.values(buffers);
    if (columns.reduce((sum, bytes) => sum + bytes.byteLength, 0) > job.limits.bufferBytes) {
      throw new PdfTaskRefusal("result-too-large", `the returned columns are larger than ${job.limits.bufferBytes} bytes`);
    }
    const encoded = encode({ ok: true, value, buffers: Object.keys(buffers) });
    if (encoded.byteLength > job.limits.resultBytes) throw new PdfTaskRefusal("result-too-large", `the result is larger than ${job.limits.resultBytes} bytes`);
    for (const [index, bytes] of columns.entries()) writeFileSync(join(folder, bufferFile(index)), bytes, { mode: 0o600, flag: "wx" });
    return encoded;
  } catch (error) {
    if (error instanceof PdfTaskRefusal) return encode({ ok: false, reason: error.reason, detail: error.message });
    return encode({ ok: false, reason: "crashed", detail: `the PDF reader failed: ${String(error).slice(0, 200)}` });
  }
}

const outcome = await runTask();
parentPort!.postMessage(outcome, [outcome.buffer]);
