#!/usr/bin/env node

/**
 * Whether the INSTALLED package reads PDFs on this version of Node.
 *
 * Run this from a clean directory after installing the packed tarball and its peer `pdfjs-dist` without
 * optional dependencies. The reader has no public entry, so the shipped file is loaded by its path. One
 * PDF must be read and one damaged PDF refused, each in a child process that really ran; anything else,
 * also a check that read nothing, ends with an error.
 */

import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const consumer = realpathSync(process.cwd());
const root = join(consumer, "node_modules", "breaklint");
assert.ok(realpathSync(root).startsWith(consumer + sep), `breaklint is linked into ${consumer}, not installed`);
// pdf.js uses it when it is there, and then this check says nothing about a machine without it.
assert.throws(() => createRequire(join(consumer, "package.json")).resolve("@napi-rs/canvas"), { code: "MODULE_NOT_FOUND" }, "@napi-rs/canvas is installed");

const { runBoundedPdfTask } = await import(pathToFileURL(join(root, "dist", "pdf", "bounded-task.js")).href);

/** Three pages with one compressed content stream, and a table of where each object starts. */
function threePages() {
  const content = deflateSync("BT /F1 12 Tf 20 50 Td (breaklint) Tj ET");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 3 /MediaBox [0 0 200 100] /Kids [5 0 R 6 0 R 7 0 R] >>",
    Buffer.concat([Buffer.from(`<< /Filter /FlateDecode /Length ${content.length} >>\nstream\n`), content, Buffer.from("\nendstream")]),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...[5, 6, 7].map(() => "<< /Type /Page /Parent 2 0 R /Contents 3 0 R /Resources << /Font << /F1 4 0 R >> >> >>"),
  ];
  let file = Buffer.from("%PDF-1.7\n");
  const starts = objects.map((object, index) => {
    const start = file.length;
    file = Buffer.concat([file, Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]);
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  return Buffer.concat([file, Buffer.from(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`,
  )]);
}

let children = 0;
const read = (bytes) => runBoundedPdfTask(
  { task: "count-pages", files: [{ name: "delivered", bytes }], params: null, deadlineAt: Date.now() + 120_000, signal: new AbortController().signal },
  { fromDir: consumer, spawn: (...args) => { children += 1; return spawn(...args); } },
);

const good = await read(threePages());
assert.ok(good.ok, `the PDF was not read: ${JSON.stringify(good)}`);
assert.deepEqual(good.value, [{ name: "delivered", pages: 3 }]);
// Begins and ends like a PDF, so only the reader itself can tell that nothing is between the two.
const damaged = await read(Buffer.from("%PDF-1.7\nnothing that a PDF needs\n%%EOF\n"));
assert.equal(damaged.ok, false, `a damaged PDF was read: ${JSON.stringify(damaged)}`);
assert.equal(damaged.reason, "not-a-pdf", damaged.detail);
assert.match(damaged.detail, /^delivered: ./u);
assert.equal(children, 2, "not every PDF was handed to a child process");

process.stdout.write(`Node ${process.version}: the installed package read a PDF of 3 pages in a child process and refused a damaged one (${damaged.reason}: ${damaged.detail})\n`);
