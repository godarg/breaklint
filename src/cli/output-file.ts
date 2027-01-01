/**
 * Every file the CLI writes at `--out`, and what it refuses to write over.
 *
 * One module for the check run and the subcommands. The guard used to sit in the subcommands only,
 * and `breaklint --out book.html book.html` replaced the document with its own report.
 */

import { randomBytes } from "node:crypto";
import {
  accessSync, closeSync, constants, fchmodSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, type Stats,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, sep } from "node:path";

import { outputPath, shownPath } from "../api/output-path.ts";
import { UsageError } from "../config/resolve.ts";
import { READABLE_REPORT_SCHEMA_VERSIONS } from "../core/enums.ts";
import { notice, out } from "./out.ts";

export interface NamedInput { label: string; path: string }

interface FileIdentity { real: string; dev: bigint; ino: bigint }

function fileIdentity(path: string): FileIdentity | null {
  try {
    // As bigint: an inode number above 2^53 is rounded as a double, and two files then look like one.
    const stat = statSync(path, { bigint: true });
    // The operating system's realpath: the JavaScript one normalises `..` lexically first.
    return { real: realpathSync.native(path), dev: stat.dev, ino: stat.ino };
  } catch {
    return null;
  }
}

/**
 * Refuses, before anything is written, an `--out` that would destroy a file of the user.
 *
 * An input: the same file can have several names: a relative alias (`./x/../report.json`), a
 * symlink, or a hard link, which has no common path at all. Path equality after `realpath` covers
 * the first two; device and inode equality covers the third.
 *
 * An HTML file that is not a breaklint report: in `--out in.html in2.html` the value of `--out` was
 * forgotten, so the first document becomes the target. It is no input of that run, and the input
 * check cannot see it.
 *
 * Any existing file that is not one of the outputs `assertReplacesOnlyAReport()` knows, when the files of an input in `unlisted` are not
 * all known: the file may be one of them.
 */
export function assertOutputDestroysNothing(outFile: string, inputs: readonly NamedInput[], format: string, unlisted: readonly string[] = []): void {
  // The same resolution the writer uses, so the check and the write name one file.
  let destination: string;
  try {
    destination = outputPath(outFile);
  } catch {
    return; // Such a path names no file. The writer resolves it the same way and reports the error.
  }
  // macOS gives /dev/stdout and /dev/fd/7 another device number than the file behind them, so the open file is asked.
  const descriptor = namedDescriptor(outFile);
  const output = descriptor === null ? fileIdentity(destination) : openFileIdentity(descriptor);
  if (!output) return;
  for (const input of inputs) {
    const identity = fileIdentity(input.path);
    if (identity && (identity.real === output.real || (identity.dev === output.dev && identity.ino === output.ino))) {
      throw new UsageError(`--out would overwrite an input (${input.label} ${input.path}): ${outFile}. Write the output to a different file.`);
    }
  }
  if (unlisted.length > 0) assertReplacesOnlyAReport(outFile, destination, unlisted[0]!);
  // Both names count: a link called `latest` can point at a page, and a link `page.html` at any file.
  if (![outFile, destination].some((path) => [".html", ".htm"].includes(extname(path).toLowerCase()))) return;
  const existing = statSync(destination, { throwIfNoEntry: false });
  // A device cannot be replaced, and an empty file (`mktemp`, a shell redirect) holds nothing to lose.
  if (!existing?.isFile() || existing.size === 0) return;
  let html: string;
  try {
    html = readFileSync(destination, "utf8");
  } catch (error) {
    throw new UsageError(
      `--out names an existing HTML file that cannot be read (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}), ` +
      `so breaklint cannot tell whether it is one of its reports: ${outFile}. It was not changed. Choose a different file.`,
    );
  }
  if (!isHtmlReport(html)) {
    throw new UsageError(
      `--out names an existing HTML file that is not a breaklint report: ${outFile}. It was not changed. ` +
      "If it is the document to check, --out needs a file name of its own before it, such as --out report.json; " +
      "otherwise choose a different file.",
    );
  }
  if (format !== "html") {
    throw new UsageError(
      `--out names an existing HTML report, and this output is not HTML: ${outFile}. It was not changed. ` +
      "Add --format html to update the report, or choose a different file.",
    );
  }
}

/** How the formats without a field for the tool begin: JUnit, Markdown, agent, GitHub, console. */
const TEXT_OUTPUT = new RegExp(`^(?:${[
  String.raw`<\?xml version="1\.0" encoding="UTF-8"\?>\n<testsuites name="breaklint" `, "# breaklint — findings\n",
  String.raw`breaklint \d+\.\d+\.\d+ verdict=`, "::(?:notice|warning|error) title=breaklint ",
  String.raw`(?:PASS|FAIL|INCOMPLETE|ERROR) [a-z ]+ · exit \d\nchecked \d`,
].join("|")})`, "u");

function assertReplacesOnlyAReport(outFile: string, destination: string, input: string): void {
  const existing = statSync(destination, { throwIfNoEntry: false });
  if (!existing?.isFile() || existing.size === 0) return;
  try {
    const text = readFileSync(destination, "utf8");
    // The next run of the same command writes to the same file.
    if (isHtmlReport(text) || TEXT_OUTPUT.test(text)) return;
    const { schemaVersion, runId, documents, tool, version, runs } = JSON.parse(text) as { [key: string]: unknown; tool?: { name?: unknown }; runs?: { tool?: { driver?: { name?: unknown } } }[] };
    if (version === "2.1.0" && runs?.[0]?.tool?.driver?.name === "breaklint") return;
    if (tool?.name === "breaklint" && READABLE_REPORT_SCHEMA_VERSIONS.includes(schemaVersion as number) && typeof runId === "string" && Array.isArray(documents)) return;
  } catch { /* nothing that can be told for certain to be of breaklint */ }
  throw new UsageError(
    `--out names an existing file, and breaklint could not find out which files ${input} uses, so it may be one of them: ${outFile}. ` +
    "It was not changed. Choose a new file name.",
  );
}

const HEAD = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n';
const REPORT_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'">\n`;

/**
 * Whether breaklint wrote this HTML. The files carry no marker of their own, so they are recognised
 * by their fixed first lines, compared from the first character on: a document that only mentions
 * breaklint does not begin like this. Three beginnings exist: `--format html` of 0.1.0, of every
 * later release (`src/report/html.ts`), and `report.html` of a bundle (`src/api/bundle.ts`), whose
 * title is the caller's. Whoever changes one of those templates adds its new beginning here;
 * tests/e2e/output-safety.test.ts updates a report written by the current code and fails otherwise.
 */
function isHtmlReport(html: string): boolean {
  const text = html.replace(/\r\n/gu, "\n");
  return text.startsWith(`${HEAD}${REPORT_CSP}<title>breaklint report · `) ||
    (text.startsWith(`${HEAD}<title>breaklint report — `) && /^[a-z-]+<\/title>\n<style>\n {2}:root \{ color-scheme: light dark; --fg: #14171a;/u.test(text.slice(`${HEAD}<title>breaklint report — `.length))) ||
    (/^<!doctype html><html lang="en" data-theme="(?:light|dark)"><head><meta charset="utf-8">/u.test(text) &&
      text.includes('</style></head><body><main><header><p class="eyebrow">Canonical JSON report '));
}

/** The target is there and writable, but its directory takes no new file or its name cannot be replaced. */
const NO_REPLACE = new Set(["EACCES", "EPERM", "EBUSY", "EROFS"]);

/**
 * Writes the whole output to a temporary file next to the target and renames it into place, so a
 * failed write (disk full, file-size limit, I/O error) leaves the previous file intact instead of
 * truncated. A symlinked target is written through to the file it names. The target is resolved by
 * `outputPath()`, the resolution the collision check used: a lexical `..` after a symlinked
 * directory once sent the write to a different file than the one the check had looked at.
 *
 * Written directly instead, because a rename cannot replace it: a target that is not a regular
 * file (a device such as /dev/stdout, a FIFO), a link whose target does not exist yet, and an
 * existing file whose directory is read-only or whose name is a mount point (one file mounted into
 * a container). In the last case `overwriteInPlace()` keeps the previous content of a failed write.
 */
export function writeOutputFile(outFile: string, content: string): void {
  const destination = outputPath(outFile);
  let existing: Stats | null = null;
  try {
    existing = statSync(destination);
  } catch {
    existing = null;
  }
  // `outputPath()` drops a final separator or dot, and `report/` would become a file `report`.
  if (existing?.isDirectory() || outFile.endsWith("/") || outFile.endsWith(sep) || [".", ".."].includes(basename(outFile))) {
    throw Object.assign(new Error(`--out names a directory: ${outFile}`), { code: "EISDIR" });
  }
  // Where the target does not exist, a name may: a link that points nowhere yet, or a redirected
  // /dev/stdout, which macOS resolves to a path under /dev/fd that is not there.
  const direct = existing
    ? (existing.isFile() ? undefined : destination)
    : [outFile, destination].find((path) => lstatSync(path, { throwIfNoEntry: false }));
  if (direct !== undefined) {
    writeFileSync(direct, content);
    return;
  }
  // A rename replaces a write-protected file without asking; the protection is the user's word.
  if (existing) accessSync(destination, constants.W_OK);
  mkdirSync(dirname(destination), { recursive: true });
  // Without the target's name: that name may already be as long as the file system allows.
  const temporary = join(dirname(destination), `.breaklint-${randomBytes(6).toString("hex")}.tmp`);
  try {
    const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, existing ? existing.mode & 0o777 : 0o666);
    try {
      // The umask reduced the mode above; an updated report keeps the one it had.
      if (existing) fchmodSync(fd, existing.mode & 0o777);
      writeFileSync(fd, content, "utf8");
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, destination);
  } catch (error) {
    rmSync(temporary, { force: true });
    if (!existing || !NO_REPLACE.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
    overwriteInPlace(destination, Buffer.from(content, "utf8"));
  }
}

/**
 * Writes over an existing file that no rename can replace, and puts the previous bytes back when
 * the write fails. The file is never truncated first: its blocks stay allocated, so a full disk or
 * a size limit that stopped the new content does not stop the old. A file that cannot be read
 * cannot be kept, and is left alone.
 *
 * What this cannot cover: a process or machine that stops in the middle of the write, and a device
 * that fails the second write as well. In the second case the error says that the file may be damaged.
 */
function overwriteInPlace(path: string, content: Buffer): void {
  const previous = readFileSync(path);
  try {
    writeOver(path, content);
  } catch (error) {
    let kept = false;
    try {
      writeOver(path, previous);
    } catch {
      // A size limit below the previous length ends here with every byte in place; so compare.
    }
    try {
      kept = readFileSync(path).equals(previous);
    } catch {
      // Not readable any more: nothing shows that it was kept.
    }
    if (kept) throw error;
    const { code, message } = error as NodeJS.ErrnoException;
    throw Object.assign(new Error(`${message}. The earlier content of ${path} could not be restored; the file may be damaged`), { code });
  }
}

function writeOver(path: string, bytes: Buffer): void {
  const fd = openSync(path, constants.O_WRONLY);
  try {
    writeFileSync(fd, bytes);
    ftruncateSync(fd, bytes.length);
  } finally {
    closeSync(fd);
  }
}

const STDOUT = 1, STDERR = 2;
const STANDARD_DEVICES: ReadonlyMap<string, number> = new Map([["/dev/stdin", 0], ["/dev/stdout", STDOUT], ["/dev/stderr", STDERR]]);

function descriptorOf(path: string): number | null {
  const number = /^\/(?:dev|proc\/self)\/fd\/(0|[1-9]\d*)$/u.exec(path)?.[1];
  return STANDARD_DEVICES.get(path) ?? (number === undefined ? null : Number(number));
}

/**
 * The open file `--out` names by a device name such as `/dev/stdout` or `/dev/fd/7`, as given or at the
 * end of its links; null when it names none. The links are followed one by one, because macOS gives
 * `/dev/stdout` a real path that does not exist. Never shortened as text: `/dev/null/../stdout` names
 * nothing, and the writer says so.
 */
function namedDescriptor(outFile: string): number | null {
  let descriptor = descriptorOf(outFile);
  if (descriptor !== null) return descriptor;
  try {
    statSync(outFile);
    let path = outFile;
    for (let links = 0; links < 40; links += 1) {
      path = join(realpathSync.native(dirname(path)), basename(path));
      if ((descriptor = descriptorOf(path)) !== null) return descriptor;
      if (!lstatSync(path).isSymbolicLink()) return null;
      const next = readlinkSync(path);
      path = isAbsolute(next) ? next : `${dirname(path)}/${next}`;
      if ((descriptor = descriptorOf(path)) !== null) return descriptor;
    }
  } catch {
    // A new file, or a path that names none.
  }
  return null;
}

function openFileIdentity(descriptor: number): FileIdentity | null {
  try {
    const { dev, ino } = fstatSync(descriptor, { bigint: true });
    return { real: `/dev/fd/${descriptor}`, dev, ino };
  } catch {
    return null; // Nothing is open there.
  }
}

/** Whether this file is the one the shell redirected stdout to. */
function isStdoutFile(outFile: string): boolean {
  try {
    const target = statSync(outputPath(outFile), { bigint: true }), own = openFileIdentity(STDOUT);
    return target.isFile() && own !== null && own.dev === target.dev && own.ino === target.ino;
  } catch {
    return false;
  }
}

/**
 * Whether `--out` names what this process prints to anyway: by one of its device names, or as the
 * terminal, pipe or file behind it. Stderr is a target of its own, also where both are one terminal. A
 * file that already has content is not meant: the shell appends there (`>>`), and the report belongs in
 * its place, not behind it.
 */
function isOwnStdout(outFile: string): boolean {
  const descriptor = namedDescriptor(outFile);
  if (descriptor === STDOUT) return true;
  if (descriptor === STDERR) return false;
  try {
    const own = fstatSync(1, { bigint: true });
    const target = statSync(outputPath(outFile), { bigint: true });
    return own.dev === target.dev && own.ino === target.ino && !(own.isFile() && own.size > 0n);
  } catch {
    return false; // A new file, a path that names none, or no stdout at all.
  }
}

/**
 * Writes the output to `--out` or stdout. On stdout it stands alone, or a program reading it would
 * find the confirmation behind the JSON; and `out()` waits for a pipe that is full, where writing to
 * the device failed. The confirmation names the written file by its absolute path (`shownPath()`),
 * so a CI log says where it is whatever the step's working directory was. It is left out where it would
 * land in that file, behind the report: the shell appends to it, and no rename could replace it.
 */
export function emitText(rendered: string, outFile: string | undefined, kind: string): void {
  if (outFile && !isOwnStdout(outFile)) {
    writeOutputFile(outFile, rendered);
    if (!isStdoutFile(outFile)) notice(`breaklint: ${kind} written to ${shownPath(outFile)}\n`);
  } else {
    out(rendered);
  }
}

export function isIoError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^(?:EACCES|EBADF|EPERM|ENOENT|EISDIR|ENOTDIR|ENOSPC|EROFS|EBUSY|EMFILE|ENFILE|EIO|EEXIST|ENAMETOOLONG|EFBIG|EDQUOT|EXDEV)$/u.test(code);
}
