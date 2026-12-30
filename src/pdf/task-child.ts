/**
 * The process that reads a PDF. Its main thread only watches; the reading happens in a worker thread,
 * because a synchronous decode would block the timer that is meant to stop it.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import { READER_HEAP_MB, WATCH_INTERVAL_MS } from "./limits.ts";
import { WATCHDOG_EXIT, type PdfTaskEndLine, type PdfTaskJob, type PdfTaskOutcome } from "./task-protocol.ts";

const folder = process.argv[2]!;
const job = JSON.parse(readFileSync(join(folder, "job.json"), "utf8")) as PdfTaskJob;
const started = performance.now();
const timeMs = job.endsAt - Date.now();

let peakResidentBytes = 0;
/**
 * Not a hard limit: between two looks the process can exceed it. `resourceUsage().maxRSS` would show
 * that too, but on Linux it can start at the footprint of the parent this process was forked from.
 */
function watch(): void {
  const resident = process.memoryUsage.rss();
  peakResidentBytes = Math.max(peakResidentBytes, resident);
  if (resident > job.limits.residentBytes) process.exit(WATCHDOG_EXIT.memory);
  if (performance.now() - started >= timeMs) process.exit(WATCHDOG_EXIT.time);
}
setInterval(watch, WATCH_INTERVAL_MS);

const worker = new Worker(new URL(import.meta.url.endsWith(".ts") ? "./task-worker.ts" : "./task-worker.js", import.meta.url), {
  workerData: { folder, job },
  resourceLimits: { maxOldGenerationSizeMb: READER_HEAP_MB },
});
worker.once("message", (outcome: PdfTaskOutcome) => {
  watch();
  const line: PdfTaskEndLine = { end: true, peakResidentBytes, outcome };
  // Not stdout: pdf.js prints its warnings there.
  writeFileSync(3, `${JSON.stringify(line)}\n`);
  process.exit(0);
});
worker.once("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "ERR_WORKER_OUT_OF_MEMORY") process.exit(WATCHDOG_EXIT.heap);
  throw error;
});
// A thread that ends without a message leaves no end line; the parent calls that a crash.
worker.once("exit", () => process.exit(1));
