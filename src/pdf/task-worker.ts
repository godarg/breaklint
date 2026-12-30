/** The thread that reads: loads pdf.js, runs one task, posts one outcome. */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

import { SUPPORTED_PDFJS_VERSION } from "../core/enums.ts";
import { PDF_TASKS } from "./tasks.ts";
import {
  PdfTaskRefusal, type PdfDocument, type PdfTaskContext, type PdfTaskJob, type PdfTaskModule, type PdfTaskOutcome,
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
  let pdfjs: PdfJs;
  try {
    pdfjs = await import(pathToFileURL(join(job.readerRoot, "legacy", "build", "pdf.mjs")).href) as PdfJs;
  } catch (error) {
    throw new PdfTaskRefusal("no-pdf-reader", `pdfjs-dist did not load: ${String(error).slice(0, 200)}`);
  }
  if (pdfjs.version !== SUPPORTED_PDFJS_VERSION) {
    throw new PdfTaskRefusal("no-pdf-reader", `pdfjs-dist ${pdfjs.version} was loaded; ${SUPPORTED_PDFJS_VERSION} is needed`);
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
  if (document.numPages > maxPages) {
    throw new PdfTaskRefusal("too-many-pages", `${name}: ${document.numPages} pages; at most ${maxPages} are read`);
  }
  return document;
}

async function runTask(): Promise<PdfTaskOutcome> {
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
    const written = Object.entries(buffers).map(([name, bytes], index) => {
      const file = `buffer-${index}.bin`;
      writeFileSync(join(folder, file), bytes, { mode: 0o600, flag: "wx" });
      return { name, file };
    });
    return { ok: true, value, buffers: written };
  } catch (error) {
    if (error instanceof PdfTaskRefusal) return { ok: false, reason: error.reason, detail: error.message };
    return { ok: false, reason: "crashed", detail: `the PDF reader failed: ${String(error).slice(0, 200)}` };
  }
}

parentPort!.postMessage(await runTask());
