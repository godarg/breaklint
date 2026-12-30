/**
 * The process that reads PDFs: every limit and every refusal, on real child processes and on PDFs
 * built here. After each test no child and no temporary folder may be left.
 */

import { strict as assert } from "node:assert";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { constants, deflateRawSync } from "node:zlib";

import { SUPPORTED_PDFJS_VERSION } from "../../src/core/enums.ts";
import { runBoundedPdfTask, type PdfTaskInput, type PdfTaskResult } from "../../src/pdf/bounded-task.ts";
import type { CountPagesResult } from "../../src/pdf/count-pages.ts";
import { PDF_TASK_LIMITS, pdfTaskLimits } from "../../src/pdf/limits.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIB = 1_048_576;

/** A PDF of the given objects, numbered from 1; the first is the catalog. */
function pdf(objects: (string | Buffer)[], trailer = ""): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n")];
  const offsets: number[] = [];
  let length = parts[0]!.length;
  const push = (part: Buffer): void => { parts.push(part); length += part.length; };
  objects.forEach((object, index) => {
    offsets.push(length);
    push(Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]));
  });
  const xref = length;
  push(Buffer.from(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}` +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`,
  ));
  return Buffer.concat(parts);
}
const stream = (dictionary: string, data: Buffer): Buffer =>
  Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream")]);
function pages(count: number, content = stream("", Buffer.from("0 0 10 10 re f")), trailer = ""): Buffer {
  const kids = Array.from({ length: count }, (_, index) => `${index + 4} 0 R`);
  return pdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${count} /MediaBox [0 0 100 100] /Kids [${kids.join(" ")}] >>`,
    content,
    ...kids.map(() => "<< /Type /Page /Parent 2 0 R /Contents 3 0 R /Resources << >> >>"),
  ], trailer);
}
/** One page whose content stream unpacks to `mebibytes` of spaces: the same deflated block again and again. */
function flateBomb(mebibytes: number): Buffer {
  const block = deflateRawSync(Buffer.alloc(MIB, 0x20), { finishFlush: constants.Z_SYNC_FLUSH });
  const data = Buffer.concat([Buffer.from([0x78, 0x9c]), ...Array.from({ length: mebibytes }, () => block), Buffer.from([0x03, 0x00, 0, 0, 0, 0])]);
  return pages(1, stream("/Filter /FlateDecode", data));
}

/** Behaviours no real task has, chosen by `params.mode`. */
const TEST_TASK = `
import { writeFileSync, writeSync } from "node:fs";
export async function run(context) {
  const { mode, marker } = context.params;
  if (marker) writeFileSync(marker, String(process.pid));
  if (mode === "read-page") await (await (await context.openPdf(context.files[0])).getPage(1)).getOperatorList();
  if (mode === "endless") for (;;);
  if (mode === "text") return { value: "x".repeat(context.params.length) };
  if (mode === "columns") return { value: null, buffers: { a: new Uint8Array(new Float32Array([1.5, -2]).buffer), b: new Uint8Array(context.params.length) } };
  if (mode === "heap") setImmediate(() => { throw Object.assign(new Error("Worker terminated due to reaching memory limit"), { code: "ERR_WORKER_OUT_OF_MEMORY" }); });
  if (mode === "heap") await new Promise(() => {});
  if (mode === "refuse") context.refuse("too-many-glyphs", "delivered: more than " + context.limits.glyphs + " glyphs");
  if (mode === "throw") throw new Error("the page tree is broken");
  if (mode === "killed") { writeSync(3, JSON.stringify({ outcome: { ok: true, value: "half", buffers: [] } }) + "\\n"); process.kill(process.pid, "SIGKILL"); for (;;); }
  if (mode === "suspended") process.kill(process.pid, "SIGSTOP");
  if (mode === "silent") process.exit(0);
  return { value: "done" };
}`;

describe("the bounded PDF task", () => {
  const realTmp = process.env.TMPDIR;
  let box = ""; let temporary = ""; let taskModule = ""; let marker = "";
  before(() => {
    box = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-pdf-test-")));
    temporary = join(box, "tmp"); mkdirSync(temporary);
    marker = join(box, "marker");
    writeFileSync(join(box, "task.mjs"), TEST_TASK);
    taskModule = pathToFileURL(join(box, "task.mjs")).href;
    process.env.TMPDIR = temporary;
  });
  afterEach(() => {
    rmSync(marker, { force: true });
    assert.deepEqual(readdirSync(temporary), [], "a temporary folder was left behind");
  });
  after(() => {
    if (realTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = realTmp;
    rmSync(box, { recursive: true, force: true });
  });

  const base = (files: Record<string, Uint8Array>, extra: Partial<PdfTaskInput> = {}): PdfTaskInput => ({
    task: "count-pages", files: Object.entries(files).map(([name, bytes]) => ({ name, bytes })), params: null,
    deadlineAt: Date.now() + 120_000, signal: new AbortController().signal, ...extra,
  });
  const count = (files: Record<string, Uint8Array>, extra?: Partial<PdfTaskInput>, fromDir = ROOT): Promise<PdfTaskResult<CountPagesResult>> =>
    runBoundedPdfTask<CountPagesResult>(base(files, extra), { fromDir });
  const testTask = (params: Record<string, unknown>, extra: Partial<PdfTaskInput> = {}, file = pages(1)): Promise<PdfTaskResult<unknown>> =>
    runBoundedPdfTask(base({ delivered: file }, { params, ...extra }), { fromDir: ROOT, taskModule });
  const refused = (result: PdfTaskResult<unknown>, reason: string, detail: RegExp): void => {
    assert.equal(result.ok, false, JSON.stringify(result));
    if (result.ok) return;
    assert.equal(result.reason, reason, result.detail);
    assert.match(result.detail, detail);
  };

  it("two PDFs in, one result out", async () => {
    const result = await count({ delivered: pages(3), reference: pages(1) });
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.value, [{ name: "delivered", pages: 3 }, { name: "reference", pages: 1 }]);
    assert.ok(result.peakResidentBytes > 20 * MIB && result.peakResidentBytes < PDF_TASK_LIMITS.residentBytes, `peak ${result.peakResidentBytes}`);
    assert.ok(result.elapsedMs > 0);
  });

  it("columns come back as they were written", async () => {
    const result = await testTask({ mode: "columns", length: 3 });
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual([...new Float32Array(result.buffers.a!.buffer)], [1.5, -2]);
    assert.equal(result.buffers.b!.byteLength, 3);
  });

  it("reads without the optional @napi-rs/canvas", async () => {
    // A copy of the reader outside this repository, so that nothing beside it can be resolved.
    const reader = join(box, "without-canvas", "node_modules", "pdfjs-dist");
    for (const folder of ["build", "legacy/build"]) mkdirSync(join(reader, folder), { recursive: true });
    for (const file of ["package.json", "build/pdf.mjs", "legacy/build/pdf.mjs", "legacy/build/pdf.worker.mjs"]) {
      copyFileSync(join(ROOT, "node_modules/pdfjs-dist", file), join(reader, file));
    }
    assert.throws(() => createRequire(join(reader, "legacy/build/pdf.mjs")).resolve("@napi-rs/canvas"), /Cannot find module/u);
    const result = await count({ delivered: pages(2) }, {}, join(box, "without-canvas"));
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.value, [{ name: "delivered", pages: 2 }]);
  });

  it("a missing reader and one of another version are named", async () => {
    refused(await count({ delivered: pages(1) }, {}, box), "no-pdf-reader", /^pdfjs-dist is not installed$/u);
    const install = (folder: string, declared: string, loaded: string): string => {
      const reader = join(box, folder, "node_modules", "pdfjs-dist");
      mkdirSync(join(reader, "legacy", "build"), { recursive: true });
      writeFileSync(join(reader, "package.json"), JSON.stringify({ name: "pdfjs-dist", version: declared, main: "legacy/build/pdf.mjs" }));
      writeFileSync(join(reader, "legacy/build/pdf.mjs"), `export const version = ${JSON.stringify(loaded)};`);
      return join(box, folder);
    };
    const old = install("old-reader", "5.0.0", SUPPORTED_PDFJS_VERSION);
    refused(await count({ delivered: pages(1) }, {}, old), "no-pdf-reader", /^pdfjs-dist 5\.0\.0 is installed; /u);
    const mixed = install("mixed-reader", SUPPORTED_PDFJS_VERSION, "5.0.0");
    refused(await count({ delivered: pages(1) }, {}, mixed), "no-pdf-reader", /^pdfjs-dist 5\.0\.0 was loaded; /u);
  });

  it("a stream that unpacks to more than the memory limit ends as memory, and the parent stays small", async () => {
    let parentPeak = 0;
    const sampler = setInterval(() => { parentPeak = Math.max(parentPeak, process.memoryUsage.rss()); }, 25);
    try {
      const result = await testTask({ mode: "read-page" }, { limits: { residentBytes: 400 * MIB } }, flateBomb(900));
      refused(result, "memory", /more than 400 MB of memory/u);
    } finally { clearInterval(sampler); }
    assert.ok(parentPeak > 0 && parentPeak < 300 * MIB, `the parent used ${Math.round(parentPeak / MIB)} MB`);
  });

  it("a thread that Node ends for its heap ends as memory too", async () => {
    // The error Node raises, without filling 1 GB here.
    refused(await testTask({ mode: "heap" }), "memory", /more than 1024 MB for its objects$/u);
  });

  it("too many pages are refused before one is read", async () => {
    refused(await count({ delivered: pages(1), reference: pages(PDF_TASK_LIMITS.pages + 1) }), "too-many-pages", /^reference: 2001 pages; at most 2000 are read$/u);
    const allowed = await count({ delivered: pages(PDF_TASK_LIMITS.pages) });
    assert.ok(allowed.ok, JSON.stringify(allowed));
  });

  it("an endless synchronous loop is stopped by the child itself, and the document's deadline comes first", async () => {
    refused(await testTask({ mode: "endless" }, { limits: { timeMs: 3_000 } }), "time", /^reading the PDF took longer than 3 s$/u);
    refused(await testTask({ mode: "endless" }, { limits: { timeMs: 30_000 }, deadlineAt: Date.now() + 3_000 }), "time",
      /^the time budget of the document ended while the PDF was read$/u);
    refused(await testTask({ marker }, { deadlineAt: Date.now() }), "time", /before the PDF was read$/u);
    assert.equal(existsSync(marker), false, "a process was started after the deadline");
  });

  it("a child that can no longer stop itself is killed by the parent", async () => {
    const running = testTask({ mode: "suspended", marker }, { limits: { timeMs: 3_000 } });
    const result = await Promise.race([running, new Promise<null>((next) => setTimeout(() => next(null), 20_000))]);
    if (result === null) process.kill(Number(readFileSync(marker, "utf8")), "SIGKILL");
    assert.ok(result, "the suspended child was still there after 20 s");
    refused(result, "time", /did not stop by itself$/u);
  });

  it("a file above the limit is refused before a process starts", async () => {
    const file = pages(1);
    refused(await testTask({ marker }, { limits: { fileBytes: file.length - 1 } }, file), "file-too-large", new RegExp(`^delivered: ${file.length} bytes; at most ${file.length - 1} are read$`, "u"));
    assert.equal(existsSync(marker), false, "a process was started");
    const allowed = await testTask({ marker }, { limits: { fileBytes: file.length } }, file);
    assert.ok(allowed.ok, JSON.stringify(allowed));
    assert.equal(existsSync(marker), true, "the marker does not show a started process");
  });

  it("a result above the limit is refused, as a line and as columns", async () => {
    refused(await testTask({ mode: "text", length: 5_000 }, { limits: { resultBytes: 4_000 } }), "result-too-large", /larger than 4000 bytes$/u);
    refused(await testTask({ mode: "columns", length: 5_000 }, { limits: { bufferBytes: 5_007 } }), "result-too-large", /larger than 5007 bytes$/u);
    const allowed = await testTask({ mode: "columns", length: 5_000 }, { limits: { bufferBytes: 5_008 } });
    assert.ok(allowed.ok, JSON.stringify(allowed));
  });

  it("encrypted, damaged, truncated, foreign and empty input each get their named reason", async () => {
    const key = `<${"41".repeat(32)}>`;
    const encrypted = pages(1, undefined, `/ID [<41> <41>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O ${key} /U ${key} >>`);
    refused(await count({ delivered: encrypted }), "encrypted", /^delivered: the PDF needs a password$/u);
    refused(await count({ delivered: Buffer.from("%PDF-1.7\nnothing in it\n%%EOF\n") }), "not-a-pdf", /^delivered: \S/u);
    const whole = pages(20);
    refused(await count({ delivered: whole.subarray(0, whole.length >> 1) }), "not-a-pdf", /no end mark/u);
    refused(await count({ delivered: whole.subarray(0, whole.length - 6) }), "not-a-pdf", /no end mark/u);
    refused(await count({ delivered: Buffer.from("<!doctype html><p>%%EOF</p>") }), "not-a-pdf", /does not start as a PDF/u);
    refused(await count({ delivered: Buffer.alloc(0) }), "not-a-pdf", /the file is empty/u);
  });

  it("a task can refuse with a reason of its own, and its errors are crashes with their message", async () => {
    refused(await testTask({ mode: "refuse" }, { limits: { glyphs: 7 } }), "too-many-glyphs", /^delivered: more than 7 glyphs$/u);
    refused(await testTask({ mode: "throw" }), "crashed", /the page tree is broken/u);
  });

  it("a child that ends without its end line crashed, whatever it wrote before", async () => {
    refused(await testTask({ mode: "killed" }), "crashed", /ended without a result/u);
    refused(await testTask({ mode: "silent" }), "crashed", /ended without a result/u);
  });

  it("an abort leaves no process and no temporary folder", async () => {
    const controller = new AbortController();
    const running = testTask({ mode: "endless", marker }, { signal: controller.signal, limits: { timeMs: 15_000 } });
    while (!existsSync(marker) || readFileSync(marker, "utf8") === "") await new Promise((next) => setTimeout(next, 10));
    const pid = Number(readFileSync(marker, "utf8"));
    const folder = join(temporary, readdirSync(temporary)[0]!);
    assert.equal(statSync(folder).mode & 0o777, 0o700);
    for (const file of readdirSync(folder)) assert.equal(statSync(join(folder, file)).mode & 0o777, 0o600, file);
    controller.abort();
    refused(await running, "aborted", /stopped while the PDF was read/u);
    assert.throws(() => process.kill(pid, 0), /ESRCH/u, "the child is still running");
    refused(await testTask({ marker }, { signal: controller.signal }), "aborted", /before the PDF was read/u);
  });

  it("a caller may lower the limits; only the memory limit may be raised, up to 2 GiB", async () => {
    assert.equal(pdfTaskLimits({ residentBytes: 2_048 * MIB }).residentBytes, 2_048 * MIB);
    for (const limits of [{ residentBytes: 2_048 * MIB + 1 }, { pages: 2_001 }, { timeMs: 120_001 }, { glyphs: 0 }, { timeMs: Number.NaN }]) {
      await assert.rejects(testTask({}, { limits }), RangeError);
    }
    const twice = base({});
    twice.files = [{ name: "delivered", bytes: pages(1) }, { name: "delivered", bytes: pages(1) }];
    await assert.rejects(runBoundedPdfTask(twice, { fromDir: ROOT }), TypeError);
  });
});
