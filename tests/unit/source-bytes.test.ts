import assert from "node:assert/strict";
import fs, { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  captureBoundedSourceFile, coordinateAtUtf8Byte, decodeUtf8Strict, utf16OffsetToUtf8Byte, type SourceCoordinate,
} from "../../src/source/bytes.ts";

describe("bounded source byte capture", () => {
  it("captures one root-relative regular file and rejects protected, symlinked, and oversized paths before use", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-bounded-source-"));
    const outside = mkdtempSync(join(tmpdir(), "breaklint-bounded-outside-"));
    try {
      mkdirSync(join(root, "nested"));
      writeFileSync(join(root, "nested", "document.html"), "<p>ok</p>");
      writeFileSync(join(root, ".env"), "temporary-test-value");
      writeFileSync(join(root, ".env.local"), "synthetic-nonsecret-canary");
      writeFileSync(join(root, "large.bin"), "0123456789");
      writeFileSync(join(outside, "outside.html"), "outside");
      symlinkSync(outside, join(root, "linked-parent"));
      assert.equal(captureBoundedSourceFile(root, "nested/document.html", 1024).toString(), "<p>ok</p>");
      assert.throws(() => captureBoundedSourceFile(root, ".env", 1024), /unsafe .*relative path/u);
      assert.throws(() => captureBoundedSourceFile(root, ".env.local", 1024), /unsafe .*relative path/u);
      assert.throws(() => captureBoundedSourceFile(root, "linked-parent/outside.html", 1024), /symlink/u);
      assert.throws(() => captureBoundedSourceFile(root, "large.bin", 5), /bounded regular file/u);
      assert.throws(() => decodeUtf8Strict(Buffer.from([0xc3, 0x28]), "temporary invalid bytes"), /UTF-8/u);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("two dots are refused as a path component, not as the start of a name", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-bounded-source-"));
    try {
      mkdirSync(join(root, "part.."));
      for (const name of ["..chapter.html", "part../one.html"]) {
        writeFileSync(join(root, name), name);
        assert.equal(captureBoundedSourceFile(root, name, 1024).toString(), name);
      }
      for (const name of ["..", "../part../one.html", "part../../../one.html"]) assert.throws(() => captureBoundedSourceFile(root, name, 1024), /unsafe .*relative path/u);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("a file that gives fewer or more bytes than the size it reports is refused", () => {
    const root = mkdtempSync(join(tmpdir(), "breaklint-bounded-source-"));
    const real = fs.readSync;
    const reading = (read: typeof fs.readSync): void => { fs.readSync = read; syncBuiltinESMExports(); };
    try {
      writeFileSync(join(root, "document.html"), "<p>whole</p>");
      // Its end comes after four bytes.
      reading(((fd: number, buffer: Buffer, offset: number, length: number, position: number) => position >= 4 ? 0 : real(fd, buffer, offset, Math.min(length, 4 - position), position)) as typeof fs.readSync);
      assert.throws(() => captureBoundedSourceFile(root, "document.html", 1024), /changed while captured/u);
      // One byte beyond the reported size, as every file under /proc has.
      reading(((_fd: number, buffer: Buffer, offset: number, length: number) => { buffer.fill(0x61, offset, offset + length); return length; }) as typeof fs.readSync);
      assert.throws(() => captureBoundedSourceFile(root, "document.html", 1024), /changed while captured/u);
      reading(real);
      assert.equal(captureBoundedSourceFile(root, "document.html", 1024).toString(), "<p>whole</p>");
    } finally {
      reading(real);
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/**
 * The scans the line index replaced, kept as the reference: every offset, including the refused
 * ones, has to give what these gave.
 */
function scannedUtf8Byte(text: string, utf16Offset: number): number {
  if (!Number.isSafeInteger(utf16Offset) || utf16Offset < 0 || utf16Offset > text.length) throw new RangeError("invalid UTF-16 offset");
  if (utf16Offset > 0 && utf16Offset < text.length && /[\uD800-\uDBFF]/u.test(text[utf16Offset - 1]!) && /[\uDC00-\uDFFF]/u.test(text[utf16Offset]!)) {
    throw new RangeError("UTF-16 offset splits a surrogate pair");
  }
  return Buffer.byteLength(text.slice(0, utf16Offset), "utf8");
}
function scannedCoordinate(text: string, byteOffset: number): SourceCoordinate {
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 0 || byteOffset > Buffer.byteLength(text, "utf8")) throw new RangeError("invalid byte offset");
  let seen = 0; let line = 1; let column = 1; let previousWasCr = false;
  for (const codePoint of text) {
    if (seen === byteOffset) return { byteOffset, line, column };
    const length = Buffer.byteLength(codePoint, "utf8");
    if (seen + length > byteOffset) throw new RangeError("byte offset splits a UTF-8 codepoint");
    seen += length;
    if (codePoint === "\n") {
      if (!previousWasCr) { line += 1; column = 1; }
      previousWasCr = false;
    } else if (codePoint === "\r") { line += 1; column = 1; previousWasCr = true; }
    else { column += 1; previousWasCr = false; }
  }
  if (seen !== byteOffset) throw new RangeError("byte offset is outside text");
  return { byteOffset, line, column };
}
/** The value, or the error as text: a refusal is a result to compare like any other. */
function outcome(run: () => unknown): string {
  try { return JSON.stringify(run()); } catch (error) { return `${(error as Error).name}: ${(error as Error).message}`; }
}

describe("source coordinates", () => {
  it("the index returns what the full scan returned", () => {
    // mulberry32, so that a failure names a text that can be built again.
    let seed = 0x13_00;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
    const pieces = ["a", "<", "\r", "\n", "\r\n", "\u00e4", "\u20ac", "\u{1f600}", "\ud83d", "\ude00", "\ufeff", "\u2028", "\0"];
    const texts: [string, string][] = [
      ["empty", ""], ["one letter", "a"], ["BOM", "\ufeffa\nb"], ["CR", "a\rb\r"], ["LF", "a\nb\n"], ["CRLF", "a\r\nb\r\n"], ["CR CR LF", "a\r\r\nb"],
      ["lone surrogates", "\ud83da\ude00\ud83d\ud83d\ude00\ude00\ud83d"],
      ["ends in a high surrogate", `${"a".repeat(1023)}\ud83d`],
      ["exactly one checkpoint", "a".repeat(1024)],
    ];
    // Around the first and the second checkpoint: a pair or a CRLF there must not be cut in two.
    for (const at of [1022, 1023, 1024, 2048]) {
      texts.push([`CRLF at ${at}`, `${"a".repeat(at)}\r\nb`]);
      texts.push([`CR CR LF at ${at}`, `${"a".repeat(at)}\r\r\nb`]);
      texts.push([`surrogate pair at ${at}`, `${"a".repeat(at)}\u{1f600}b\u{1f600}`]);
      texts.push([`pairs up to ${at}`, `${"\u{1f600}".repeat(at / 2 + 2)}\nb`]);
      texts.push([`lone surrogates at ${at}`, `${"a".repeat(at)}\ud83d\ud83d\ude00\ude00b`]);
    }
    for (let n = 0; n < 200; n++) {
      const length = n % 40 === 0 ? 1_100 : 1 + Math.floor(random() * 60);
      texts.push([`random ${n}`, Array.from({ length }, () => pieces[Math.floor(random() * pieces.length)]!).join("")]);
    }
    let compared = 0;
    for (const [name, text] of texts) {
      const bytes = Buffer.byteLength(text, "utf8");
      for (let offset = -1; offset <= bytes + 1; offset++) {
        assert.equal(outcome(() => coordinateAtUtf8Byte(text, offset)), outcome(() => scannedCoordinate(text, offset)), `${name}, byte ${offset}`);
        compared += 1;
      }
      for (let offset = -1; offset <= text.length + 1; offset++) {
        assert.equal(outcome(() => utf16OffsetToUtf8Byte(text, offset)), outcome(() => scannedUtf8Byte(text, offset)), `${name}, UTF-16 unit ${offset}`);
        compared += 1;
      }
    }
    assert.ok(compared > 20_000, `only ${compared} offsets were compared`);
    for (const offset of [Number.NaN, 0.5, Number.POSITIVE_INFINITY]) {
      assert.throws(() => coordinateAtUtf8Byte("abc", offset), /invalid byte offset/u);
      assert.throws(() => utf16OffsetToUtf8Byte("abc", offset), /invalid UTF-16 offset/u);
    }
  });

  // The walk per lookup is bounded, so 2,000 lookups cost milliseconds. The full scan needs tens of
  // seconds for them; the clock is read in the loop so that a relapse fails instead of hanging.
  it("lookups do not depend on the text length", () => {
    const text = "<p>one minified line</p>".repeat(43_691); // 1 MiB
    const lookups = 2_000;
    const started = performance.now();
    for (let n = 1; n <= lookups; n++) {
      const offset = Math.floor((text.length * n) / lookups);
      assert.equal(coordinateAtUtf8Byte(text, utf16OffsetToUtf8Byte(text, offset)).column, offset + 1);
      assert.ok(performance.now() - started < 1_500, `1.5 s were over after ${n} of ${lookups} lookups`);
    }
  });

  // On its own, because copying the text before the offset is fast enough to hide in the test above.
  it("UTF-16 lookups do not copy the text before them", () => {
    const text = "ä€".repeat(524_288); // 1 Mi units, five bytes for every two
    const lookups = 20_000;
    const started = performance.now();
    for (let n = 1; n <= lookups; n++) {
      const pairs = Math.floor((524_288 * n) / lookups);
      assert.equal(utf16OffsetToUtf8Byte(text, pairs * 2), pairs * 5);
      assert.ok(performance.now() - started < 1_500, `1.5 s were over after ${n} of ${lookups} lookups`);
    }
  });
});
