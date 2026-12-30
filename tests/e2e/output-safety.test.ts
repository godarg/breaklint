/**
 * An output of the CLI never destroys a file of the user, observed on disk through the real CLI in
 * a child process.
 *
 * `breaklint --out book.html book.html` ended exit 0 with the document gone. So did a symlink or a
 * hard link to the document, and the active configuration file; and a forgotten value
 * (`--out in.html in2.html`) replaced `in.html` without ever checking it. The oracle in every case
 * is the byte content of the file that must survive.
 *
 * Why exit 2 proves that nothing was rendered: the environment names a browser that does not
 * exist, so a run that got as far as the renderer ends with 3. Files the run only learns about while
 * rendering (stylesheets, images, scripts) need a browser: tests/live/cli-out-dir.test.ts.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { renderReport } from "../../src/api/bundle.ts";

const CLI = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
const REPORT = fileURLToPath(new URL("../fixtures/reports/report5-v0.10.0-demo.json", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "breaklint-output-safety-"));
after(() => rmSync(root, { recursive: true, force: true }));

const DOCUMENT = "<!doctype html>\n<html lang=\"en\"><head><title>My book</title></head><body><p>Hours of work.</p></body></html>\n";
/** The demo runs without a renderer and always ends with findings. */
const DEMO_EXIT = 1;

let counter = 0;
/** A working directory of its own; `.git` stops the search for a configuration file there. */
function caseDir(): string {
  const dir = join(root, `case-${++counter}`);
  mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
}

function cli(cwd: string, args: readonly string[], stdio?: ["ignore", number, "pipe"]): { code: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, ...args], {
    cwd, encoding: "utf8", timeout: 60_000, ...(stdio ? { stdio } : {}),
    env: { ...process.env, BREAKLINT_CHROME: join(root, "no-such-browser") },
  });
  return { code: run.status, stdout: run.stdout ?? "", stderr: run.stderr };
}

function assertRefused(cwd: string, args: readonly string[], message: RegExp, survivor: string, bytes: string): void {
  const run = cli(cwd, args);
  assert.equal(readFileSync(survivor, "utf8"), bytes, `${args.join(" ")}: the user's file was changed`);
  assert.equal(run.code, 2, `${args.join(" ")}: expected exit 2, got ${run.code}\n${run.stdout}${run.stderr}`);
  assert.match(run.stderr, message);
  assert.equal(run.stdout, "", "a refusal must not print a report or a confirmation");
}

describe("--out never replaces what the run reads", () => {
  it("refuses any input document, by path, relative alias, symlink or hard link", () => {
    const dir = caseDir();
    mkdirSync(join(dir, "sub"));
    const first = join(dir, "first.html"), second = join(dir, "second.html");
    writeFileSync(first, DOCUMENT);
    writeFileSync(second, DOCUMENT);
    // Names without .html, so that only the identity of the file can be what refuses them.
    symlinkSync(second, join(dir, "link.json"));
    linkSync(second, join(dir, "hard.json"));
    for (const out of [second, "second.html", "sub/../second.html", "link.json", "hard.json"]) {
      for (const format of ["json", "html"]) {
        assertRefused(dir, ["--format", format, "--out", out, "first.html", "second.html"], /--out would overwrite an input \(document second\.html\)/u, second, DOCUMENT);
      }
    }
    assert.ok(lstatSync(join(dir, "link.json")).isSymbolicLink(), "the link itself was replaced");
  });

  it("refuses the active configuration file, named or discovered", () => {
    const dir = caseDir();
    const config = '{"failOn":"warn"}\n';
    const discovered = join(dir, "breaklint.config.json"), named = join(dir, "print.json");
    writeFileSync(discovered, config);
    writeFileSync(named, config);
    linkSync(discovered, join(dir, "hard.json"));
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs/in.html"), DOCUMENT);
    const message = /--out would overwrite an input \(configuration file /u;
    assertRefused(dir, ["--format", "json", "--out", "breaklint.config.json", "docs/in.html"], message, discovered, config);
    assertRefused(dir, ["--format", "json", "--out", "hard.json", "docs/in.html"], message, discovered, config);
    assertRefused(join(dir, "docs"), ["--format", "json", "--out", "../breaklint.config.json", "in.html"], message, discovered, config);
    assertRefused(dir, ["--config", "print.json", "--format", "json", "--out", "./print.json", "docs/in.html"], message, named, config);
    assertRefused(dir, ["--demo", "--format", "json", "--out", "breaklint.config.json"], message, discovered, config);
  });
});

describe("--out never replaces an HTML file that is not a breaklint report", () => {
  it("refuses the forgotten value: --out in.html in2.html", () => {
    const dir = caseDir();
    const target = join(dir, "in.html");
    writeFileSync(target, DOCUMENT);
    writeFileSync(join(dir, "in2.html"), DOCUMENT);
    writeFileSync(join(dir, "OLD.HTM"), DOCUMENT);
    symlinkSync(target, join(dir, "latest"));
    const message = /--out names an existing HTML file.*not a breaklint report.*--out needs a file name of its own/u;
    assertRefused(dir, ["--out", "in.html", "in2.html"], message, target, DOCUMENT);
    assertRefused(dir, ["--format", "html", "--out", "in.html", "in2.html"], message, target, DOCUMENT);
    assertRefused(dir, ["--format", "html", "--out", "latest", "in2.html"], message, target, DOCUMENT);
    assertRefused(dir, ["--out", "OLD.HTM", "in2.html"], message, join(dir, "OLD.HTM"), DOCUMENT);
    // The subcommands write through the same guard.
    assertRefused(dir, ["render", REPORT, "--format", "html", "--out", "in.html"], message, target, DOCUMENT);
    assertRefused(dir, ["context", REPORT, "--out", "in.html"], message, target, DOCUMENT);
  });

  it("a document that only talks about breaklint is not a report", () => {
    const dir = caseDir();
    const target = join(dir, "article.html");
    for (const text of [
      "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>breaklint report · what I learned</title>\n</head><body>Generated by breaklint 0.12.0</body></html>\n",
      `${DOCUMENT}<!-- <title>breaklint report · Findings</title> JSON remains the canonical report. -->\n`,
    ]) {
      writeFileSync(target, text);
      assertRefused(dir, ["--demo", "--format", "html", "--out", "article.html"], /not a breaklint report/u, target, text);
    }
  });

  it("replaces a breaklint report with --format html, and only with it", () => {
    const dir = caseDir();
    const target = join(dir, "report.html");
    assert.equal(cli(dir, ["--demo", "--format", "html", "--out", "report.html"]).code, DEMO_EXIT);
    const written = readFileSync(target, "utf8");
    assertRefused(dir, ["--demo", "--format", "json", "--out", "report.html"], /existing HTML report.*--format html/u, target, written);
    assert.equal(cli(dir, ["--demo", "--format", "html", "--out", "report.html"]).code, DEMO_EXIT);
    assert.notEqual(readFileSync(target, "utf8"), written, "the report was not updated");
    // A checkout may have converted the line ends.
    writeFileSync(target, written.replace(/\n/gu, "\r\n"));
    assert.equal(cli(dir, ["--demo", "--format", "html", "--out", "report.html"]).code, DEMO_EXIT);
    assert.equal(cli(dir, ["render", REPORT, "--format", "html", "--out", "report.html"]).code, 0);
  });

  // The first lines each released generation wrote, copied from the output of its tag.
  const head = (rest: string) => `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n${rest}`;
  const csp = (img: string) => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${img}; base-uri 'none'; form-action 'none'">`;
  const released: [string, string][] = [
    ["0.1.0", head("<title>breaklint report — findings</title>\n<style>\n  :root { color-scheme: light dark; --fg: #14171a; --bg: #fff; --muted: #5b6570;\n")],
    ["0.2.0 to 0.12.0", head(`${csp("'self' data:")}\n<title>breaklint report · Findings block this run</title>\n<style>:root {`)],
    ["0.5.0 to 0.12.0, bundle", `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${csp("'self'")}<title>Spring catalogue</title><style>:root{--ink:#17231f}</style></head><body><main><header><p class="eyebrow">Canonical JSON report r-1</p><h1>Spring catalogue</h1>`],
    ["current bundle", renderReport(JSON.parse(readFileSync(REPORT, "utf8")), { title: "Spring catalogue" })],
  ];
  for (const [version, text] of released) {
    it(`recognises the HTML report of ${version}`, () => {
      const dir = caseDir();
      writeFileSync(join(dir, "report.html"), text);
      const run = cli(dir, ["--demo", "--format", "html", "--out", "report.html"]);
      assert.equal(run.code, DEMO_EXIT, run.stderr);
      assert.match(readFileSync(join(dir, "report.html"), "utf8"), /JSON remains the canonical report/u);
    });
  }

  it("an empty .html file holds nothing to lose and is written", () => {
    const dir = caseDir();
    writeFileSync(join(dir, "report.html"), "");
    assert.equal(cli(dir, ["--demo", "--format", "html", "--out", "report.html"]).code, DEMO_EXIT);
    assert.ok(readFileSync(join(dir, "report.html")).length > 1000);
  });
});

describe("--out keeps writing where it always wrote", () => {
  it("a new file in new directories, an earlier report, and through a symlink", () => {
    const dir = caseDir();
    const args = ["--demo", "--format", "json", "--out"];
    assert.equal(cli(dir, [...args, "a/b/report.json"]).code, DEMO_EXIT);
    const before = readFileSync(join(dir, "a/b/report.json"), "utf8");
    assert.equal(cli(dir, [...args, "a/b/report.json"]).code, DEMO_EXIT);
    assert.notEqual(readFileSync(join(dir, "a/b/report.json"), "utf8"), before);
    assert.deepEqual(readdirSync(join(dir, "a/b")), ["report.json"], "a temporary file was left behind");
    // A link to a file that does not exist yet stays a link; its target is created.
    symlinkSync("today.json", join(dir, "latest.json"));
    assert.equal(cli(dir, [...args, "latest.json"]).code, DEMO_EXIT);
    assert.ok(lstatSync(join(dir, "latest.json")).isSymbolicLink(), "the link was replaced by the report");
    JSON.parse(readFileSync(join(dir, "today.json"), "utf8"));
  });

  it("/dev/stdout, when the shell redirects it to a file", { skip: !existsSync("/dev/stdout") }, () => {
    const dir = caseDir();
    const fd = openSync(join(dir, "redirected.html"), "w");
    try {
      const run = cli(dir, ["--demo", "--format", "html", "--out", "/dev/stdout"], ["ignore", fd, "pipe"]);
      assert.equal(run.code, DEMO_EXIT, run.stderr);
    } finally {
      closeSync(fd);
    }
    assert.match(readFileSync(join(dir, "redirected.html"), "utf8"), /End of report/u);
  });

  // root may write anywhere, so the permission cases prove nothing there.
  const skip = process.getuid?.() === 0 || process.platform === "win32";
  it("an existing file in a directory that takes no new files is still written", { skip }, () => {
    const dir = caseDir();
    mkdirSync(join(dir, "locked"));
    writeFileSync(join(dir, "locked/report.json"), "{}\n");
    chmodSync(join(dir, "locked"), 0o555);
    try {
      const run = cli(dir, ["--demo", "--format", "json", "--out", "locked/report.json"]);
      assert.equal(run.code, DEMO_EXIT, run.stderr);
      assert.match(readFileSync(join(dir, "locked/report.json"), "utf8"), /"schemaVersion"/u);
    } finally {
      chmodSync(join(dir, "locked"), 0o755);
    }
  });

  it("a write-protected file is not replaced (exit 3)", { skip }, () => {
    const dir = caseDir();
    const target = join(dir, "kept.json");
    writeFileSync(target, "kept\n");
    chmodSync(target, 0o444);
    for (const args of [["--demo", "--format", "json"], ["context", REPORT]]) {
      const run = cli(dir, [...args, "--out", "kept.json"]);
      assert.equal(run.code, 3, run.stderr);
      assert.match(run.stderr, /^breaklint: .*EACCES/u);
      assert.equal(readFileSync(target, "utf8"), "kept\n");
    }
  });
});
