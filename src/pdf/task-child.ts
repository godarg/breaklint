/**
 * The process that reads a PDF. Its main thread only watches; the reading happens in a worker thread,
 * because a synchronous decode would block the timer that is meant to stop it.
 */

import { readFileSync, rmSync } from "node:fs";
import { Socket } from "node:net";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import { WATCH_INTERVAL_MS } from "./limits.ts";
import { WATCHDOG_EXIT, type PdfTaskJob } from "./task-protocol.ts";

const folder = process.argv[2]!;
const parentPid = process.ppid;
const job = JSON.parse(readFileSync(join(folder, "job.json"), "utf8")) as PdfTaskJob;
const started = performance.now();
const timeMs = job.endsAt - Date.now();

/** Whoever wanted the result is gone, and with it the one who would remove the folder. */
function abandon(): never {
  try { rmSync(folder, { recursive: true, force: true }); } finally { process.exit(1); }
}

let peakResidentBytes = 0;
/**
 * Not a hard limit: between two looks the process can exceed it. `resourceUsage().maxRSS` would show
 * that too, but on Linux it can start at the footprint of the parent this process was forked from.
 */
function watch(): void {
  if (process.ppid !== parentPid) abandon();
  const resident = process.memoryUsage.rss();
  peakResidentBytes = Math.max(peakResidentBytes, resident);
  if (resident > job.limits.residentBytes) process.exit(WATCHDOG_EXIT.memory);
  if (performance.now() - started >= timeMs) process.exit(WATCHDOG_EXIT.time);
}
setInterval(watch, WATCH_INTERVAL_MS);

const worker = new Worker(new URL(import.meta.url.endsWith(".ts") ? "./task-worker.ts" : "./task-worker.js", import.meta.url), {
  workerData: { folder, job },
  resourceLimits: { maxOldGenerationSizeMb: job.readerHeapMb },
});
const outcomes: Uint8Array[] = [];
worker.on("message", (outcome: Uint8Array) => { outcomes.push(outcome); });
worker.once("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "ERR_WORKER_OUT_OF_MEMORY") process.exit(WATCHDOG_EXIT.heap);
  throw error;
});
// An outcome counts only from a thread that ended well and said one thing. In every other case no end
// line is written, and the parent calls that a crash.
worker.once("exit", (code) => {
  const [outcome] = outcomes;
  if (code !== 0 || outcomes.length !== 1 || !outcome) process.exit(1);
  // Not stdout: pdf.js prints its warnings there. Not a synchronous write either: it would wait for
  // the parent, and nobody would watch meanwhile.
  const parent = new Socket({ fd: 3, readable: false, writable: true }).once("error", abandon);
  parent.write('{"outcome":');
  parent.write(outcome, () => {
    watch();
    parent.end(`,"peakResidentBytes":${peakResidentBytes},"end":true}\n`, () => process.exit(0));
  });
});
