/** Raw-byte source helpers. Source positions are never JavaScript UTF-16 string offsets. */

import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

export class StrictUtf8Error extends Error {
  constructor(message: string) { super(message); this.name = "StrictUtf8Error"; }
}

/** Decodes without replacement characters. A replacement character authored in UTF-8 remains valid. */
export function decodeUtf8Strict(bytes: Buffer, label = "input"): string {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new StrictUtf8Error(`${label} is not valid UTF-8`); }
}

export function sha256Bytes(bytes: Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }

function protectedComponent(component: string): boolean {
  const value = component.toLowerCase();
  return value === ".git" || value === ".ssh" || value === "secrets" || value === ".env" || value.startsWith(".env.");
}
type StableStat = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint; file: boolean };
function stableStat(path: string): StableStat {
  const stat = lstatSync(path, { bigint: true });
  if (stat.isSymbolicLink()) throw new Error(`symlink is not an accepted source path: ${path}`);
  return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs, file: stat.isFile() };
}
function sameStable(a: StableStat, b: StableStat): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.file === b.file;
}

/**
 * Capture one bounded regular file beneath an explicit trusted root without following any leaf
 * or component symlink. The returned buffer is the only byte source callers may hash, parse,
 * collide against, or serve. It never reopens the pathname after capture.
 */
export function captureBoundedSourceFile(root: string, relativePath: string, maxBytes: number, label = "source"): Buffer {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error(`invalid ${label} byte limit`);
  if (!relativePath || relativePath.includes("\\") || relativePath.includes("\0") || relativePath.startsWith("/") ||
    relativePath.split("/").some((part) => !part || part === "." || part === ".." || protectedComponent(part))) {
    throw new Error(`unsafe ${label} relative path: ${relativePath}`);
  }
  const rootPath = resolve(root);
  if (rootPath.split(sep).some((part) => protectedComponent(part))) {
    throw new Error(`unsafe ${label} root path`);
  }
  const rootBefore = stableStat(rootPath);
  if (rootBefore.file) throw new Error(`${label} root is not a directory`);
  const rootReal = realpathSync(rootPath);
  const components: { path: string; stat: StableStat }[] = [];
  let current = rootReal;
  for (const part of relativePath.split("/")) {
    current = resolve(current, part);
    const rel = relative(rootReal, current);
    // Whole components: `..chapter.html` is an ordinary name.
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`)) throw new Error(`${label} path escapes root`);
    const stat = stableStat(current);
    components.push({ path: current, stat });
  }
  const leaf = components.at(-1)!;
  if (!leaf.stat.file || leaf.stat.size > BigInt(maxBytes)) throw new Error(`${label} is not a bounded regular file: ${relativePath}`);
  const fd = openSync(leaf.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const beforeFd = fstatSync(fd, { bigint: true });
    if (!beforeFd.isFile() || beforeFd.dev !== leaf.stat.dev || beforeFd.ino !== leaf.stat.ino || beforeFd.size !== leaf.stat.size || beforeFd.ctimeNs !== leaf.stat.ctimeNs || beforeFd.mtimeNs !== leaf.stat.mtimeNs) {
      throw new Error(`${label} changed before capture: ${relativePath}`);
    }
    const cap = Number(beforeFd.size) + 1;
    const buffer = Buffer.allocUnsafe(cap);
    let offset = 0;
    while (offset < cap) {
      const count = readSync(fd, buffer, offset, cap - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    if (offset > maxBytes) throw new Error(`${label} exceeds byte limit while captured: ${relativePath}`);
    // Also a file that never had the size it reports, as under /proc.
    if (offset !== Number(beforeFd.size)) throw new Error(`${label} changed while captured: ${relativePath}`);
    const afterFd = fstatSync(fd, { bigint: true });
    const afterLeaf = stableStat(leaf.path);
    const rootAfter = stableStat(rootPath);
    if (afterFd.dev !== beforeFd.dev || afterFd.ino !== beforeFd.ino || afterFd.size !== beforeFd.size || afterFd.ctimeNs !== beforeFd.ctimeNs || afterFd.mtimeNs !== beforeFd.mtimeNs || !sameStable(leaf.stat, afterLeaf) || !sameStable(rootBefore, rootAfter)) {
      throw new Error(`${label} changed while captured: ${relativePath}`);
    }
    for (const component of components.slice(0, -1)) if (!sameStable(component.stat, stableStat(component.path))) throw new Error(`${label} component changed while captured: ${relativePath}`);
    return Buffer.from(buffer.subarray(0, offset));
  } finally { closeSync(fd); }
}

interface TextPosition {
  utf16: number;
  byte: number;
  line: number;
  column: number;
  previousWasCr: boolean;
}

/** Moves over one codepoint. A lone surrogate is one, and counts the 3 bytes of the U+FFFD it is encoded as. */
function step(text: string, at: TextPosition): void {
  const codePoint = text.codePointAt(at.utf16)!;
  at.utf16 += codePoint > 0xffff ? 2 : 1;
  at.byte += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  if (codePoint === 0x0a) {
    if (!at.previousWasCr) { at.line += 1; at.column = 1; }
    at.previousWasCr = false;
  } else if (codePoint === 0x0d) { at.line += 1; at.column = 1; at.previousWasCr = true; }
  else { at.column += 1; at.previousWasCr = false; }
}

/** One known position per this many UTF-16 units: a lookup walks at most that far, plus one unit. */
const CHECKPOINT_UNITS = 1_024;

/**
 * Known positions of one text. Columns of numbers, because a source may be as large as
 * `MAX_RESOURCE_BYTES`; every 1,024 units rather than every line, because a minified file is one line.
 */
interface TextIndex {
  text: string;
  utf16: Float64Array;
  byte: Float64Array;
  line: Float64Array;
  column: Float64Array;
  previousWasCr: Uint8Array;
  byteLength: number;
}

function buildTextIndex(text: string): TextIndex {
  const checkpoints = Math.floor(text.length / CHECKPOINT_UNITS) + 1;
  const index: TextIndex = {
    text,
    utf16: new Float64Array(checkpoints), byte: new Float64Array(checkpoints),
    line: new Float64Array(checkpoints), column: new Float64Array(checkpoints),
    previousWasCr: new Uint8Array(checkpoints), byteLength: 0,
  };
  const at: TextPosition = { utf16: 0, byte: 0, line: 1, column: 1, previousWasCr: false };
  for (let n = 0; n < checkpoints; n++) {
    // One unit later where a surrogate pair lies across the mark.
    while (at.utf16 < n * CHECKPOINT_UNITS) step(text, at);
    index.utf16[n] = at.utf16; index.byte[n] = at.byte;
    index.line[n] = at.line; index.column[n] = at.column;
    index.previousWasCr[n] = at.previousWasCr ? 1 : 0;
  }
  while (at.utf16 < text.length) step(text, at);
  index.byteLength = at.byte;
  return index;
}

/** The last texts asked about, newest first. More than one, because a producer alternates between sources. */
const MAX_CACHED_INDEXES = 4;
const cachedIndexes: TextIndex[] = [];

function textIndex(text: string): TextIndex {
  const found = cachedIndexes.findIndex((entry) => entry.text === text);
  if (found === 0) return cachedIndexes[0]!;
  const index = found > 0 ? cachedIndexes.splice(found, 1)[0]! : buildTextIndex(text);
  cachedIndexes.unshift(index);
  if (cachedIndexes.length > MAX_CACHED_INDEXES) cachedIndexes.pop();
  return index;
}

/** The last checkpoint at or before `offset`, counted in the unit of `offsets`. */
function checkpointBefore(index: TextIndex, offsets: Float64Array, offset: number): TextPosition {
  let low = 0; let high = offsets.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (offsets[middle]! <= offset) low = middle; else high = middle - 1;
  }
  return {
    utf16: index.utf16[low]!, byte: index.byte[low]!, line: index.line[low]!, column: index.column[low]!,
    previousWasCr: index.previousWasCr[low] === 1,
  };
}

/** Converts a parse5 UTF-16 text offset into the matching raw UTF-8 byte offset. */
export function utf16OffsetToUtf8Byte(text: string, utf16Offset: number): number {
  if (!Number.isSafeInteger(utf16Offset) || utf16Offset < 0 || utf16Offset > text.length) throw new RangeError("invalid UTF-16 offset");
  const index = textIndex(text);
  const at = checkpointBefore(index, index.utf16, utf16Offset);
  while (at.utf16 < utf16Offset) step(text, at);
  if (at.utf16 !== utf16Offset) throw new RangeError("UTF-16 offset splits a surrogate pair");
  return at.byte;
}

export interface SourceCoordinate {
  byteOffset: number;
  line: number;
  column: number;
}

/** 1-based Unicode-codepoint positions. CRLF is a single newline and a UTF-8 BOM is a codepoint. */
export function coordinateAtUtf8Byte(text: string, byteOffset: number): SourceCoordinate {
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 0) throw new RangeError("invalid byte offset");
  const index = textIndex(text);
  if (byteOffset > index.byteLength) throw new RangeError("invalid byte offset");
  const at = checkpointBefore(index, index.byte, byteOffset);
  while (at.byte < byteOffset) step(text, at);
  if (at.byte !== byteOffset) throw new RangeError("byte offset splits a UTF-8 codepoint");
  return { byteOffset, line: at.line, column: at.column };
}
