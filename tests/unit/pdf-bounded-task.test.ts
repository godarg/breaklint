/**
 * The process that reads PDFs: every limit and every refusal, on real child processes and on PDFs
 * built here. After each test no child and no temporary folder may be left.
 */

import { strict as assert } from "node:assert";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { constants, deflateRawSync } from "node:zlib";

import { SUPPORTED_PDFJS_VERSION } from "../../src/core/enums.ts";
import { runBoundedPdfTask, type PdfTaskDependencies, type PdfTaskInput, type PdfTaskResult } from "../../src/pdf/bounded-task.ts";
import type { CountPagesResult } from "../../src/pdf/count-pages.ts";
import { PDF_TASK_LIMITS, READER_HEAP_MB, pdfTaskLimits } from "../../src/pdf/limits.ts";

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
/** `says` is the number of pages the PDF claims, when that is not the number it has. */
function pages(count: number, content = stream("", Buffer.from("0 0 10 10 re f")), trailer = "", says = count): Buffer {
  const kids = Array.from({ length: count }, (_, index) => `${index + 4} 0 R`);
  return pdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${says} /MediaBox [0 0 100 100] /Kids [${kids.join(" ")}] >>`,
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
import { writeFileSync } from "node:fs";
import { parentPort } from "node:worker_threads";
export async function run(context) {
  const { mode, marker } = context.params;
  if (marker) writeFileSync(marker, String(process.pid));
  if (mode === "read-page") await (await (await context.openPdf(context.files[0])).getPage(1)).getOperatorList();
  if (mode === "endless") for (;;);
  if (mode === "text") return { value: "x".repeat(context.params.length) };
  if (mode === "columns") return { value: null, buffers: { a: new Uint8Array(new Float32Array([1.5, -2]).buffer), b: new Uint8Array(context.params.length) } };
  if (mode === "heap") for (const kept = [];;) kept.push({ at: kept.length });
  if (mode === "500 pages") return { value: (await context.openPdf(context.files[0], 500)).numPages };
  if (mode === "environment") return { value: Object.keys(process.env) };
  if (mode === "failing beside") Promise.reject(new TypeError("a page was not read"));
  if (mode === "failing later") setTimeout(() => { throw new TypeError("a page was not read"); }, 50);
  if (mode === "two results") parentPort.postMessage(new TextEncoder().encode('{"ok":true,"value":"early","buffers":[]}'));
  if (mode === "bigint") return { value: 1n };
  if (mode === "refuse") context.refuse("too-many-glyphs", "delivered: more than " + context.limits.glyphs + " glyphs");
  if (mode === "throw") throw new Error("the page tree is broken");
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
  const testTask = (params: Record<string, unknown>, extra: Partial<PdfTaskInput> = {}, file = pages(1), dependencies: PdfTaskDependencies = {}): Promise<PdfTaskResult<unknown>> =>
    runBoundedPdfTask(base({ delivered: file }, { params, ...extra }), { fromDir: ROOT, taskModule, ...dependencies });
  /** Node's own `spawn`, with a look at the child before the runner gets it. */
  const watched = (look: (child: ChildProcess, folder: string) => void): PdfTaskDependencies => ({
    spawn: ((command: string, args: string[], options: object) => {
      const child = spawn(command, args, options);
      look(child, args.at(-1)!);
      return child;
    }) as typeof spawn,
  });
  /** Another program in the place of the child: what the runner makes of whatever comes back. */
  const foreignChild = (script: string): Promise<PdfTaskResult<unknown>> =>
    testTask({}, {}, undefined, { spawn: ((command: string, _args: string[], options: object) => spawn(command, ["-e", script], options)) as typeof spawn });
  /** The child's process id, once the task runs. A run that ends before that fails here instead of hanging. */
  const startedChild = async (running: Promise<unknown>): Promise<number> => {
    let ended: string | null = null;
    void running.then((result) => { ended = JSON.stringify(result); }, (error) => { ended = String(error); });
    for (const until = Date.now() + 60_000; Date.now() < until;) {
      if (existsSync(marker) && readFileSync(marker, "utf8") !== "") return Number(readFileSync(marker, "utf8"));
      assert.equal(ended, null, "the run ended before the task started");
      await new Promise((next) => setTimeout(next, 10));
    }
    throw new Error("the task did not start within 60 s");
  };
  /** A program that uses the runner, in a process of its own. */
  const host = (body: string): string[] => {
    writeFileSync(join(box, "one-page.pdf"), pages(1));
    return ["--experimental-strip-types", "--input-type=module", "-e", `
      import { ChildProcess } from "node:child_process";
      import { readFileSync } from "node:fs";
      import { runBoundedPdfTask } from ${JSON.stringify(new URL("../../src/pdf/bounded-task.ts", import.meta.url).href)};
      const run = (params, dependencies) => runBoundedPdfTask({
        task: "count-pages", files: [{ name: "delivered", bytes: readFileSync(${JSON.stringify(join(box, "one-page.pdf"))}) }], params,
        deadlineAt: Date.now() + 120_000, signal: new AbortController().signal,
      }, { fromDir: ${JSON.stringify(ROOT)}, taskModule: ${JSON.stringify(taskModule)}, ...dependencies });
      ${body}`];
  };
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

  it("the child gets four variables of the environment and no other", async () => {
    const names = ["LANG", "NODE_V8_COVERAGE", "BREAKLINT_TEST_CANARY"] as const;
    const before = names.map((name) => process.env[name]);
    for (const name of names) process.env[name] = name === "LANG" ? "C" : box;
    try {
      const result = await testTask({ mode: "environment" });
      assert.ok(result.ok, JSON.stringify(result));
      // macOS adds one of its own to every process.
      const got = (result.value as string[]).filter((name) => name !== "__CF_USER_TEXT_ENCODING").sort();
      assert.deepEqual(got, ["HOME", "LANG", "PATH", "TMPDIR"].filter((name) => process.env[name] !== undefined));
    } finally {
      names.forEach((name, index) => { if (before[index] === undefined) delete process.env[name]; else process.env[name] = before[index]; });
    }
  });

  it("the program that asked can end at once, after a result and after a process that could not be started", () => {
    const ran = (body: string): string => {
      const { status, signal, stdout, stderr } = spawnSync(process.execPath, host(body), { encoding: "utf8", timeout: 60_000, env: process.env });
      assert.deepEqual({ status, signal }, { status: 0, signal: null }, stderr);
      return stdout;
    };
    assert.equal(ran(`console.log((await run({})).value);`), "done\n");
    // What Node returns when no file descriptor is left: no process id, no streams, an event later.
    const out = ran(`
      const child = new ChildProcess();
      const result = await run({}, { spawn: () => { process.nextTick(() => child.emit("error", new Error("spawn EMFILE"))); return child; } });
      console.log(result.reason, result.detail);`);
    assert.match(out, /^crashed the PDF reader could not be run: Error: spawn EMFILE$/mu);
  });

  // In a container without an init process a dead child stays in the table as a zombie.
  const zombie = (pid: number): boolean => process.platform === "linux" && /^State:\s+Z/mu.test(readFileSync(`/proc/${pid}/status`, "utf8"));
  const there = (pid: number): boolean => { try { process.kill(pid, 0); return !zombie(pid); } catch { return false; } };
  /** Waits until the child and its folder are gone, and stops a child that stays. */
  const endsByItself = async (pid: number): Promise<void> => {
    for (const until = Date.now() + 20_000; (there(pid) || readdirSync(temporary).length > 0) && Date.now() < until;) await new Promise((next) => setTimeout(next, 20));
    const left = there(pid);
    if (left) process.kill(pid, "SIGKILL");
    const folders = readdirSync(temporary);
    for (const folder of folders) rmSync(join(temporary, folder), { recursive: true });
    assert.deepEqual({ left, folders }, { left: false, folders: [] }, "20 s after its parent ended");
  };

  it("a child whose parent ends while it starts notices as well", async () => {
    // Before the child looks around, somebody else is its parent already.
    for (const delay of [0, 5, 20]) {
      const { stdout, stderr } = spawnSync(process.execPath, host(`
        import { spawn } from "node:child_process";
        import { writeSync } from "node:fs";
        await run({ mode: "endless" }, { spawn: (...args) => {
          const child = spawn(...args);
          writeSync(1, String(child.pid));
          if (${delay} === 0) process.exit(0);
          setTimeout(() => process.exit(0), ${delay});
          return child;
        } });`), { encoding: "utf8", timeout: 60_000, env: process.env });
      assert.match(stdout, /^\d+$/u, stderr);
      await endsByItself(Number(stdout));
    }
  });

  it("a child whose parent is gone ends by itself and removes the folder", async () => {
    const parent = spawn(process.execPath, host(`await run(${JSON.stringify({ mode: "endless", marker })});`), { stdio: "ignore", env: process.env });
    const pid = await startedChild(new Promise((next) => { parent.once("close", next); }));
    parent.kill("SIGKILL");
    await endsByItself(pid);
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
    const partial = install("partial-reader", SUPPORTED_PDFJS_VERSION, SUPPORTED_PDFJS_VERSION);
    refused(await count({ delivered: pages(1) }, {}, partial), "no-pdf-reader", /^pdfjs-dist did not load: .*pdf\.worker\.mjs/u);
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

  it("a thread that fills its heap ends as memory too", async () => {
    // A small heap, so that nothing here fills the shipped one.
    refused(await testTask({ mode: "heap" }, {}, undefined, { readerHeapMb: 64 }), "memory", /more than 64 MB for its objects$/u);
    // Now and then V8 ends the whole process instead: this line, then a long stack.
    refused(await foreignChild(`require("node:fs").writeSync(2, "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\\n" + " 1: 0x1 node::Frame()\\n".repeat(400)); process.exit(134);`),
      "memory", /more than 1024 MB for its objects$/u);
  });

  it("too many pages are refused before one is read", async () => {
    refused(await count({ delivered: pages(1), reference: pages(PDF_TASK_LIMITS.pages + 1) }), "too-many-pages", /^reference: 2001 pages; at most 2000 are read$/u);
    const allowed = await count({ delivered: pages(PDF_TASK_LIMITS.pages) });
    assert.ok(allowed.ok, JSON.stringify(allowed));
    // The task asks for 500; what its caller allows still holds.
    refused(await testTask({ mode: "500 pages" }, { limits: { pages: 1 } }, pages(2)), "too-many-pages", /^delivered: 2 pages; at most 1 are read$/u);
    refused(await testTask({ mode: "500 pages" }, {}, pages(501)), "too-many-pages", /^delivered: 501 pages; at most 500 are read$/u);
  });

  it("a PDF that says it has no pages is damaged, not read", async () => {
    for (const says of [0, -1]) refused(await count({ delivered: pages(2, undefined, "", says) }), "not-a-pdf", new RegExp(`^delivered: the PDF says it has ${says} pages$`, "u"));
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
    let timer: NodeJS.Timeout | undefined;
    const result = await Promise.race([running, new Promise<null>((next) => { timer = setTimeout(() => next(null), 20_000); })]);
    clearTimeout(timer);
    if (result === null) process.kill(Number(readFileSync(marker, "utf8")), "SIGKILL");
    assert.ok(result, "the suspended child was still there after 20 s");
    refused(result, "time", /did not stop by itself$/u);
  });

  it("the child still watches its limits while the result leaves it", async () => {
    // The parent does not read, so the child cannot get rid of 8 MB.
    const result = await testTask({ mode: "text", length: 8_000_000 }, { limits: { timeMs: 3_000 } }, undefined, watched((child) => { (child.stdio[3] as NodeJS.ReadableStream).pause(); }));
    refused(result, "time", /^reading the PDF took longer than 3 s$/u);
  });

  it("a result that is complete only after the deadline is refused", async () => {
    const now = Date.now;
    const deadlineAt = now() + 100_000;
    try {
      const result = await testTask({}, { deadlineAt }, undefined, watched((child) => { child.once("exit", () => { Date.now = () => deadlineAt; }); }));
      refused(result, "time", /^the time budget of the document ended while the PDF was read$/u);
    } finally { Date.now = now; }
  });

  it("no process is started once the run was stopped or its time is over", async () => {
    // Both happen after the first look, while the job is put together.
    let children = 0;
    const counted = watched(() => { children += 1; });
    const controller = new AbortController();
    refused(await testTask({ toJSON: () => { controller.abort(); return {}; } }, { signal: controller.signal }, undefined, counted), "aborted", /before the PDF was read$/u);
    const now = Date.now;
    const deadlineAt = now() + 100_000;
    try {
      refused(await testTask({ toJSON: () => { Date.now = () => deadlineAt; return {}; } }, { deadlineAt }, undefined, counted), "time", /before the PDF was read$/u);
    } finally { Date.now = now; }
    assert.equal(children, 0);
    assert.ok((await testTask({}, {}, undefined, counted)).ok);
    assert.equal(children, 1, "the count does not show a started process");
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
    let written: string[] = [];
    const looked = watched((child, folder) => { child.once("exit", () => { written = readdirSync(folder).filter((name) => name.startsWith("buffer-")); }); });
    refused(await testTask({ mode: "columns", length: 5_000 }, { limits: { bufferBytes: 5_007 } }, undefined, looked), "result-too-large", /larger than 5007 bytes$/u);
    assert.deepEqual(written, [], "columns were written before their size was looked at");
    const allowed = await testTask({ mode: "columns", length: 5_000 }, { limits: { bufferBytes: 5_008 } }, undefined, looked);
    assert.ok(allowed.ok, JSON.stringify(allowed));
    assert.equal(written.length, 2, "the look does not show written columns");
    // The parent does not take the child's word for either size.
    const line = JSON.stringify({ outcome: { ok: true, value: "x".repeat(5_000), buffers: [] }, peakResidentBytes: 1, end: true });
    const large = { spawn: ((command: string, _args: string[], options: object) => spawn(command, ["-e", `require("node:fs").writeSync(3, ${JSON.stringify(line)})`], options)) as typeof spawn };
    refused(await testTask({}, { limits: { resultBytes: 4_000 } }, undefined, large), "result-too-large", /larger than 4000 bytes$/u);
    const column = JSON.stringify({ outcome: { ok: true, value: null, buffers: ["a"] }, peakResidentBytes: 1, end: true });
    const columns = { spawn: ((command: string, args: string[], options: object) => spawn(command, ["-e", `
      const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(join(args.at(-1)!, "buffer-0.bin"))}, "12345"); fs.writeSync(3, ${JSON.stringify(column)})`], options)) as typeof spawn };
    refused(await testTask({}, { limits: { bufferBytes: 4 } }, undefined, columns), "result-too-large", /larger than 4 bytes$/u);
    assert.ok((await testTask({}, { limits: { bufferBytes: 5 } }, undefined, columns)).ok);
  });

  it("encrypted, damaged, truncated, foreign and empty input each get their named reason", async () => {
    const key = `<${"41".repeat(32)}>`;
    const encrypted = pages(1, undefined, `/ID [<41> <41>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O ${key} /U ${key} >>`);
    refused(await count({ delivered: encrypted }), "encrypted", /^delivered: the PDF needs a password$/u);
    refused(await count({ delivered: Buffer.from("%PDF-1.7\nnothing in it\n%%EOF\n") }), "not-a-pdf", /^delivered: \S/u);
    const whole = pages(20);
    refused(await count({ delivered: whole.subarray(0, whole.length >> 1) }), "not-a-pdf", /does not end with the end mark/u);
    refused(await count({ delivered: whole.subarray(0, whole.length - 6) }), "not-a-pdf", /does not end with the end mark/u);
    // Two that hold an end mark near their end, but not at it: cut inside an update, and one in a stream.
    refused(await count({ delivered: Buffer.concat([pages(1), pages(3).subarray(9, 300)]) }), "not-a-pdf", /does not end with the end mark/u);
    const marked = pages(1, stream("", Buffer.from("%%EOF")));
    refused(await count({ delivered: marked.subarray(0, marked.length - 6) }), "not-a-pdf", /does not end with the end mark/u);
    for (const blanks of ["", "\r\n", "\0 \n"]) assert.ok((await count({ delivered: Buffer.concat([whole.subarray(0, whole.length - 1), Buffer.from(blanks)]) })).ok, JSON.stringify(blanks));
    refused(await count({ delivered: Buffer.from("<!doctype html><p>%%EOF</p>") }), "not-a-pdf", /does not start as a PDF/u);
    refused(await count({ delivered: Buffer.alloc(0) }), "not-a-pdf", /the file is empty/u);
  });

  it("a task can refuse with a reason of its own, and its errors are crashes with their message", async () => {
    refused(await testTask({ mode: "refuse" }, { limits: { glyphs: 7 } }), "too-many-glyphs", /^delivered: more than 7 glyphs$/u);
    refused(await testTask({ mode: "throw" }), "crashed", /the page tree is broken/u);
    refused(await testTask({ mode: "bigint" }), "crashed", /failed: TypeError: .*BigInt/u);
  });

  it("a task that fails beside its result has no result", async () => {
    for (const mode of ["failing beside", "failing later"]) refused(await testTask({ mode }), "crashed", /^the PDF reader ended without a result: TypeError: a page was not read$/u);
    // Node reports the error of the thread, prints one that is thrown there a tick later, and can report the
    // end of the thread in between. Here it always does, so a cause that waits for that tick is always lost.
    const endAtOnce = `data:text/javascript,${encodeURIComponent(`
      import { Worker } from "node:worker_threads";
      const emit = Worker.prototype.emit;
      Worker.prototype.emit = function (name, ...args) {
        if (name !== "error") return emit.call(this, name, ...args);
        try { return emit.call(this, name, ...args); } finally { emit.call(this, "exit", 1); }
      };`)}`;
    const start = ((command: string, args: string[], options: object) => spawn(command, ["--import", endAtOnce, ...args], options)) as typeof spawn;
    for (const mode of ["failing beside", "failing later"]) refused(await testTask({ mode }, {}, undefined, { spawn: start }), "crashed", /: TypeError: a page was not read$/u);
    refused(await testTask({ mode: "two results" }), "crashed", /^the PDF reader ended without a result$/u);
  });

  it("a child that ends without its end line crashed, whatever it wrote before", async () => {
    refused(await testTask({ mode: "silent" }), "crashed", /ended without a result/u);
    refused(await foreignChild(`require("node:fs").writeSync(3, '{"outcome":{"ok":true,"value":"half","buffers":[]},"peakResidentBytes":1}')`), "crashed", /ended without a result$/u);
  });

  it("only a child that ended well and sent what was agreed has a result", async () => {
    const sends = (message: object, then = ""): string => `require("node:fs").writeSync(3, ${JSON.stringify(JSON.stringify(message))}); ${then}`;
    const good = { outcome: { ok: true, value: "full", buffers: [] as unknown[] }, peakResidentBytes: 1, end: true };
    assert.ok((await foreignChild(sends(good))).ok);
    refused(await foreignChild(sends(good, "process.exit(7)")), "crashed", /^the PDF reader ended without a result$/u);
    refused(await foreignChild(sends(good, `process.kill(process.pid, "SIGKILL"); for (;;);`)), "crashed", /^the PDF reader was stopped by SIGKILL; the machine may be out of memory$/u);
    for (const message of [
      { ...good, peakResidentBytes: undefined }, { ...good, outcome: undefined }, { ...good, outcome: {} }, { ...good, outcome: { ok: true, buffers: [] } },
      { ...good, outcome: { ok: true, value: 1 } }, { ...good, outcome: { ok: true, value: 1, buffers: [{ name: "a", file: "../outside.txt" }] } },
      { ...good, outcome: { ok: true, value: 1, buffers: ["a", "a"] } }, { ...good, outcome: { ok: false, reason: "tired", detail: "x" } },
      { ...good, outcome: { ok: false, reason: "memory" } },
    ]) refused(await foreignChild(sends(message)), "crashed", /^the PDF reader ended without a result$/u);
  });

  it("what fails around the child is a named result as well", async () => {
    const taken = new Uint8Array(pages(1));
    structuredClone(taken.buffer, { transfer: [taken.buffer] });
    refused(await count({ delivered: taken }), "crashed", /^the PDF reader could not be run: TypeError/u);
    assert.ok((await count({ delivered: pages(1) }, {}, relative(process.cwd(), ROOT) || ".")).ok, "a relative folder");
  });

  it("a temporary folder that cannot be removed is named, also beside a good result", { skip: process.getuid?.() === 0 && "root may remove everything" }, async () => {
    const locked = watched((child) => { child.once("exit", () => { chmodSync(temporary, 0o500); }); });
    try {
      for (const [mode, reason, said] of [["fine", "crashed", "^"], ["refuse", "too-many-glyphs", "glyphs; "]] as const) {
        const result = await testTask({ mode }, {}, undefined, locked);
        chmodSync(temporary, 0o700);
        const [left] = readdirSync(temporary);
        refused(result, reason, new RegExp(`${said}the temporary folder ${join(temporary, left!)} could not be removed: `, "u"));
        rmSync(join(temporary, left!), { recursive: true });
      }
    } finally { chmodSync(temporary, 0o700); }
  });

  it("an abort leaves no process and no temporary folder", async () => {
    const controller = new AbortController();
    const running = testTask({ mode: "endless", marker }, { signal: controller.signal, limits: { timeMs: 15_000 } });
    const pid = await startedChild(running);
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
    // The shipped values, so that a changed one is a decision and not a slip.
    assert.deepEqual({ ...PDF_TASK_LIMITS, READER_HEAP_MB }, {
      fileBytes: 256 * MIB, pages: 2_000, glyphs: 5_000_000, residentBytes: 1_536 * MIB, timeMs: 120_000, resultBytes: 64 * MIB, bufferBytes: 512 * MIB, READER_HEAP_MB: 1_024,
    });
  });

  it("what is checked is what is read: one PDF at least, no name twice, no exchange after the call", async () => {
    await assert.rejects(runBoundedPdfTask(base({}), { fromDir: ROOT }), TypeError);
    const exchanged = base({ delivered: pages(1), reference: pages(1) }, { limits: { fileBytes: pages(1).length } });
    const running = runBoundedPdfTask<CountPagesResult>(exchanged, { fromDir: ROOT });
    exchanged.files[1]!.bytes = pages(5);
    const result = await running;
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.value.map((file) => file.pages), [1, 1]);
    // An array over a buffer that grows after the call keeps the size that was checked.
    const small = pages(1), limits = { fileBytes: small.length };
    const growing = new Uint8Array(new (ArrayBuffer as unknown as new (length: number, options: object) => ArrayBuffer)(small.length, { maxByteLength: small.length * 3 }));
    growing.set(small);
    let staged = 0;
    const started = runBoundedPdfTask<CountPagesResult>(base({ delivered: pages(1), reference: growing }, { limits }), { fromDir: ROOT, ...watched((_child, folder) => { staged = statSync(join(folder, "input-1.pdf")).size; }) });
    (growing.buffer as unknown as { resize(length: number): void }).resize(small.length * 2);
    assert.ok((await started).ok);
    assert.equal(staged, small.length);
    const twice = base({});
    twice.files = [{ name: "delivered", bytes: pages(1) }, { name: "delivered", bytes: pages(1) }];
    await assert.rejects(runBoundedPdfTask(twice, { fromDir: ROOT }), TypeError);
  });
});
