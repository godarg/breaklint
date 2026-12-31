/**
 * `--root` through the real CLI, up to the point where the renderer would start.
 *
 * A wrong root is the mistake that looks like a right one: the documents are found, and only the
 * files they link come from another folder. Each refusal is exit 2 without a report; the control is
 * the same call in order, which ends with exit 3 because no Paged.js is installed in this folder.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { isInside } from "../../src/acquire/input-path.ts";

const CLI = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-root-option-")));
after(() => rmSync(dir, { recursive: true, force: true }));
for (const folder of ["site/docs", "site-old/docs", "elsewhere/deep"]) mkdirSync(join(dir, folder), { recursive: true });
for (const file of ["site/x.html", "site/docs/x.html", "site-old/x.html", "elsewhere/x.html"]) writeFileSync(join(dir, file), "<p>x</p>");
symlinkSync(join(dir, "elsewhere/deep"), join(dir, "site/link"));

function cli(...args: string[]): { code: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, ...args], {
    cwd: dir, encoding: "utf8", timeout: 60_000,
  });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

function refused(message: RegExp, ...args: string[]): void {
  const run = cli(...args);
  assert.equal(run.code, 2, `${args.join(" ")}: ${run.stdout}${run.stderr}`);
  assert.match(run.stderr, message);
  assert.equal(run.stdout, "");
}

describe("--root before any renderer", () => {
  it("goes on to the renderer when every input lies below it", () => {
    // `site/link/..` is elsewhere/ to the system, and site/ to a program that shortens it as text.
    for (const args of [["--root", "site", "site/x.html", "site/docs/x.html"], ["--root", "site/link/..", "elsewhere/x.html"]]) {
      const run = cli(...args);
      assert.equal(run.code, 3, `${args.join(" ")}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /paged\.js is not installed/u);
    }
  });

  it("refuses a root that is no directory, or is the whole file system", () => {
    refused(/--root names no directory that can be read: nowhere/u, "--root", "nowhere", "site/x.html");
    refused(/--root is not a directory: site\/x\.html/u, "--root", "site/x.html", "site/x.html");
    refused(/--root must be the folder of the website, not the whole file system: \//u, "--root", "/", "site/x.html");
  });

  it("refuses an input that is not below it and names both", () => {
    refused(/input elsewhere\/x\.html \(.*elsewhere\/x\.html\) is not below --root site \(.*\/site\)/u, "--root", "site", "site/x.html", "elsewhere/x.html");
    // A longer name that begins with the root's name is another folder.
    refused(/input site-old\/x\.html .* is not below --root site /u, "--root", "site", "site-old/x.html");
    // Shortened as text this is site/x.html; the file system opens elsewhere/x.html.
    refused(/input site\/link\/\.\.\/x\.html \(.*elsewhere\/x\.html\) is not below/u, "--root", "site", "site/link/../x.html");
  });

  it("refuses it with --demo, twice, and without a value", () => {
    refused(/--demo runs a stored snapshot; it takes no --root/u, "--demo", "--root", "site");
    refused(/--root can be given only once/u, "--root", "site", "--root", "site-old", "site/x.html");
    refused(/--root needs a value/u, "site/x.html", "--root");
  });

  it("is named in --help", () => {
    assert.match(cli("--help").stdout, /--root <dir> +The folder of the website\./u);
  });

  it("counts whole path components", () => {
    for (const path of ["/site", "/site/x", "/site/..x.css", "/site/..a/b", "/site/a../b"]) assert.ok(isInside("/site", path), path);
    for (const path of ["/", "/site-old/x", "/site/../x", "/x"]) assert.equal(isInside("/site", path), false, path);
  });
});
