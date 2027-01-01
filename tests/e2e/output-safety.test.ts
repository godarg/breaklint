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
  chmodSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { renderReport } from "../../src/api/bundle.ts";
import { assertOutputDestroysNothing } from "../../src/cli/output-file.ts";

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

  it("refuses the stored snapshot that --demo reads", () => {
    // In a copy of the package: without the protection, this run replaces the file.
    const dir = caseDir(), from = fileURLToPath(new URL("../../", import.meta.url));
    for (const part of ["src", "examples", "package.json"]) cpSync(join(from, part), join(dir, part), { recursive: true });
    symlinkSync(join(from, "node_modules"), join(dir, "node_modules"));
    const target = join(dir, "examples/demo-snapshot.json"), bytes = readFileSync(target, "utf8");
    const run = spawnSync(process.execPath, ["--experimental-strip-types", join(dir, "src/cli/index.ts"), "--demo", "--format", "json", "--out", "examples/demo-snapshot.json"], { cwd: dir, encoding: "utf8", timeout: 60_000 });
    assert.equal(readFileSync(target, "utf8"), bytes, "the snapshot was replaced");
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /--out would overwrite an input \(demo snapshot /u);
  });
});

describe("--out through a directory that does not exist yet and ..", () => {
  // Such a path named nothing while it was checked, and the user's file once the writer had created
  // the directory.
  it("is refused when it comes back to a document, the configuration, an input report or an HTML file", () => {
    const dir = caseDir();
    const config = '{"failOn":"warn"}\n', report = readFileSync(REPORT, "utf8");
    const files: Record<string, string> = { "in.html": DOCUMENT, "in2.html": DOCUMENT, "breaklint.config.json": config, "r.json": report };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    mkdirSync(join(dir, "a/b"), { recursive: true });
    symlinkSync("a/b", join(dir, "link"));
    writeFileSync(join(dir, "a/other.html"), DOCUMENT);
    const input = /--out would overwrite an input/u, html = /not a breaklint report/u;
    const check = ["--format", "json", "in.html"], demo = ["--demo", "--format", "json"];
    for (const [args, out, message, survivor] of [
      [check, "new/../in.html", input, "in.html"],
      // Concatenated: `join` would fold the `..` before breaklint sees it.
      [check, `${dir}/new/deep/../../in.html`, input, "in.html"],
      [check, "new/../in2.html", html, "in2.html"],
      // The file system leaves `link` upwards from where it points.
      [demo, "new/../link/../other.html", html, "a/other.html"],
      [demo, "new/../breaklint.config.json", input, "breaklint.config.json"],
      [["context", "r.json"], "new/../r.json", input, "r.json"],
      [["render", REPORT, "--format", "html"], "new/../in.html", html, "in.html"],
    ] as [string[], string, RegExp, string][]) {
      assertRefused(dir, [...args, "--out", out], message, join(dir, survivor), files[survivor] ?? DOCUMENT);
      assert.equal(existsSync(join(dir, "new")), false, `${out}: a refusal created a directory`);
    }
  });

  it("writes the file it names, and fails where a file or a dangling link is no directory", () => {
    const dir = caseDir();
    const target = join(dir, "in.html");
    writeFileSync(target, DOCUMENT);
    symlinkSync("nowhere", join(dir, "dangling"));
    const args = ["--demo", "--format", "json", "--out"];
    const run = cli(dir, [...args, "new/../report.json"]);
    assert.equal(run.code, DEMO_EXIT, run.stderr);
    JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
    for (const out of ["dangling/../in.html", "dangling/../other.json", "report.json/../other.json"]) {
      const failed = cli(dir, [...args, out]);
      assert.equal(failed.code, 3, `${out}: ${failed.stderr}`);
      assert.match(failed.stderr, /^breaklint: the report could not be written: E[A-Z]+/u);
      assert.equal(readFileSync(target, "utf8"), DOCUMENT, out);
    }
    // On macOS, realpath alone would resolve `file/..`; no other call on that path does.
    assert.ok([2, 3].includes(cli(dir, [...args, "report.json/../in.html"]).code ?? -1));
    assert.equal(readFileSync(target, "utf8"), DOCUMENT);
    // A link that points nowhere yet stays a link, whatever path leads to it.
    symlinkSync("today.json", join(dir, "latest.json"));
    assert.equal(cli(dir, [...args, "new/../latest.json"]).code, DEMO_EXIT);
    assert.ok(lstatSync(join(dir, "latest.json")).isSymbolicLink(), "the link was replaced by the report");
    JSON.parse(readFileSync(join(dir, "today.json"), "utf8"));
  });
});

describe("an output path that no file can have", () => {
  // 0.12.0 failed on these. Resolving them drops the final separator or dot, and macOS also goes up
  // from a file: the write then replaced README.md, or the file beside it.
  it("a file used as a directory is not replaced, and neither is the file beside it (exit 3)", () => {
    const dir = caseDir();
    const files = { "README.md": "# My project\n", "other": "mine\n" };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const before = readdirSync(dir).sort();
    for (const args of [["--demo", "--format", "json"], ["context", REPORT], ["render", REPORT, "--format", "json"]]) {
      for (const out of ["README.md/", "README.md/.", "README.md/../other", `${dir}/README.md/../other`, "new/../README.md/", "new/../README.md/../other", "new/", "new/."]) {
        const run = cli(dir, [...args, "--out", out]);
        for (const [name, text] of Object.entries(files)) assert.equal(readFileSync(join(dir, name), "utf8"), text, `--out ${out} replaced ${name}`);
        assert.equal(run.code, 3, `--out ${out}: ${run.stdout}${run.stderr}`);
        assert.match(run.stderr, /^breaklint: [^\n]*(?:ENOTDIR|names a directory)[^\n]*\n$/u);
        assert.equal(run.stdout, "");
        assert.deepEqual(readdirSync(dir).sort(), before, `--out ${out} created something`);
      }
    }
  });

  it("bundle does not reach a used directory through a dangling link (exit 3)", () => {
    const dir = caseDir();
    mkdirSync(join(dir, "site"));
    writeFileSync(join(dir, "site/report.html"), DOCUMENT);
    symlinkSync("nonexistent", join(dir, "dangling"));
    for (const out of ["dangling/../site", `${dir}/dangling/../site`, "new/../dangling/../site", "site/report.html/../../site"]) {
      const run = cli(dir, ["bundle", REPORT, "--out-dir", out]);
      assert.deepEqual(readdirSync(join(dir, "site")), ["report.html"], `--out-dir ${out} wrote into the used directory`);
      assert.equal(readFileSync(join(dir, "site/report.html"), "utf8"), DOCUMENT);
      assert.equal(run.code, 3, `--out-dir ${out}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /^breaklint: (?:ENOENT|ENOTDIR)[^\n]*\n$/u);
    }
    // A trailing separator is the ordinary spelling of a directory.
    assert.equal(cli(dir, ["bundle", REPORT, "--out-dir", "fresh/"]).code, 0);
    assert.ok(existsSync(join(dir, "fresh/report.html")));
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
    assert.match(readFileSync(join(dir, "redirected.html"), "utf8"), /End of report[\s\S]*<\/html>\n$/u, "something follows the report");
  });

  // Through a real shell: what the reader of the pipe or the redirected file gets must be one JSON
  // document. A confirmation line stood behind it, and past the pipe's buffer the write failed (EAGAIN).
  const shell = (dir: string, command: string, args: readonly string[]) =>
    spawnSync("/bin/sh", ["-c", command, process.execPath, "--experimental-strip-types", CLI, ...args], { cwd: dir, encoding: "utf8", timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  const EXEC = '"$0" "$@"';
  const demo = ["--demo", "--format", "json"];

  it("the program's own stdout gets the report and nothing else, through a pipe and into a file", { skip: !existsSync("/dev/stdout") }, () => {
    const dir = caseDir();
    for (const args of [demo, ["compare", REPORT, REPORT], ["context", REPORT], ["render", REPORT, "--format", "json"]]) {
      const expected = JSON.parse(shell(dir, EXEC, args).stdout) as Record<string, unknown>;
      // The third name is Linux's; elsewhere it is matched as a name only. A link to one of them is one of them.
      symlinkSync("/dev/stdout", join(dir, `link-${args[0]}`));
      for (const target of ["/dev/stdout", "/dev/fd/1", "/proc/self/fd/1", `link-${args[0]}`]) {
        const label = `${args[0]} ${target}`;
        const piped = shell(dir, `${EXEC} | cat`, [...args, "--out", target]);
        assert.equal(piped.stderr.includes("Error"), false, `${label}: ${piped.stderr}`);
        assert.deepEqual(Object.keys(JSON.parse(piped.stdout) as object), Object.keys(expected), label);
        const redirected = shell(dir, `${EXEC} > got.json`, [...args, "--out", target]);
        assert.equal(redirected.status, shell(dir, EXEC, args).status, `${label}: ${redirected.stderr}`);
        assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, "got.json"), "utf8")) as object), Object.keys(expected), label);
      }
    }
    assert.ok(shell(dir, `${EXEC} | cat`, [...demo, "--out", "/dev/stdout"]).stdout.length > 65_536, "premise: longer than a pipe holds");
  });

  it("a file that is also the redirected stdout holds one report; one appended to keeps its confirmation beside it", { skip: !existsSync("/bin/sh") }, () => {
    const dir = caseDir();
    assert.equal(shell(dir, `${EXEC} > report.json`, [...demo, "--out", "report.json"]).status, DEMO_EXIT);
    JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
    // A pipe is written directly, so the confirmation would follow the report into it.
    assert.equal(shell(dir, `mkfifo pipe; cat pipe > piped.json & ${EXEC} > pipe; code=$?; wait; exit $code`, [...demo, "--out", "pipe"]).status, DEMO_EXIT);
    JSON.parse(readFileSync(join(dir, "piped.json"), "utf8"));
    // Appending to an earlier report would join two documents, so this one is replaced as before.
    assert.equal(shell(dir, `${EXEC} >> report.json`, [...demo, "--out", "report.json"]).status, DEMO_EXIT);
    JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
    // Also where the directory takes no new file and the report is written into the file itself.
    if (process.getuid?.() !== 0) {
      mkdirSync(join(dir, "locked"));
      writeFileSync(join(dir, "locked/report.json"), "{}\n");
      chmodSync(join(dir, "locked"), 0o555);
      try {
        assert.equal(shell(dir, `${EXEC} >> locked/report.json`, [...demo, "--out", "locked/report.json"]).status, DEMO_EXIT);
        JSON.parse(readFileSync(join(dir, "locked/report.json"), "utf8"));
      } finally {
        chmodSync(join(dir, "locked"), 0o755);
      }
    }
    const other = shell(dir, EXEC, [...demo, "--out", "other.json"]);
    assert.match(other.stdout, /^breaklint: json report written to .*other\.json\n$/u, "every other target keeps its confirmation");
  });

  it("the name of any open file is refused when the shell appends that file to an input", { skip: !existsSync("/dev/stdout") }, () => {
    const dir = caseDir();
    const report = readFileSync(REPORT, "utf8");
    symlinkSync("/dev/stdout", join(dir, "link"));
    symlinkSync("/dev/stderr", join(dir, "error-link"));
    for (const args of [["context", "r.json"], ["compare", "r.json", REPORT], ["render", "r.json", "--format", "json"]]) {
      for (const [target, redirect] of [["/dev/stdout", ">>"], ["/dev/fd/1", ">>"], ["link", ">>"], ["/dev/stderr", "2>>"], ["/dev/fd/2", "2>>"], ["error-link", "2>>"], ["/dev/fd/7", "7>>"]]) {
        writeFileSync(join(dir, "r.json"), report);
        const run = shell(dir, `${EXEC} ${redirect} r.json`, [...args, "--out", target!]);
        const now = readFileSync(join(dir, "r.json"), "utf8");
        // Where stderr is the input itself, only the refusal can land in it, never a report.
        const said = redirect === "2>>" ? now.slice(report.length) : run.stderr;
        assert.ok(now === (redirect === "2>>" ? report + said : report), `${args[0]} ${target}: the input was changed`);
        assert.equal(run.status, 2, `${args[0]} ${target}: ${said.slice(0, 300)}`);
        assert.match(said, /^breaklint: --out would overwrite an input/u);
      }
    }
  });

  it("a spelling the file system refuses is not taken for /dev/stdout", { skip: !existsSync("/dev/stdout") }, () => {
    const dir = caseDir();
    for (const target of ["/dev/null/../stdout", "/dev/stdout/", "/dev/fd/1/."]) {
      const run = shell(dir, `${EXEC} | cat`, [...demo, "--out", target]);
      assert.equal(run.stdout, "", `${target}: a report was written`);
      assert.match(run.stderr, /^breaklint: the report could not be written: /u, target);
    }
    // One that it accepts is.
    JSON.parse(shell(dir, `${EXEC} | cat`, [...demo, "--out", "/dev/../dev/stdout"]).stdout);
  });

  it("a descriptor with nothing open behind it is said in one line", { skip: !existsSync("/dev/fd") }, () => {
    for (const args of [["--demo"], ["render", REPORT, "--format", "json"]]) {
      const run = cli(caseDir(), [...args, "--out", "/dev/fd/99"]);
      assert.equal(run.code, 3, `${args[0]}: ${run.stderr}`);
      assert.match(run.stderr, /^breaklint: [^\n]*(?:EBADF|ENOENT)[^\n]*\n$/u, args[0]);
      assert.equal(run.stdout, "", args[0]);
    }
  });

  it("/dev/stderr keeps its confirmation on a terminal, where it is the same device as stdout", { skip: !existsSync("/usr/bin/script") }, () => {
    const dir = caseDir();
    writeFileSync(join(dir, "run.sh"), 'exec "$NODE" --experimental-strip-types "$CLI" --demo --format junit --out "$TARGET"\n');
    // `script` runs a command on a terminal of its own; its arguments differ between the two systems.
    const terminal = process.platform === "darwin" ? "script -q /dev/null sh run.sh" : 'script -qec "sh run.sh" /dev/null';
    for (const target of ["/dev/stderr", "/dev/fd/2"]) {
      const run = spawnSync("/bin/sh", ["-c", `${terminal} > both.txt < /dev/null`], { cwd: dir, encoding: "utf8", timeout: 60_000, env: { ...process.env, NODE: process.execPath, CLI, TARGET: target } });
      assert.equal(run.status, DEMO_EXIT, `${target}: ${run.stderr}`);
      assert.match(readFileSync(join(dir, "both.txt"), "utf8"), /breaklint: junit report written to /u, target);
    }
  });

  it("a file gets no colours on a terminal, and the next run knows it as an earlier output", { skip: !existsSync("/usr/bin/script") }, () => {
    const dir = caseDir();
    writeFileSync(join(dir, "run.sh"), 'exec "$NODE" --experimental-strip-types "$CLI" --demo --out report.txt\n');
    const terminal = process.platform === "darwin" ? "script -q /dev/null sh run.sh" : 'script -qec "sh run.sh" /dev/null';
    const run = spawnSync("/bin/sh", ["-c", `${terminal} > both.txt < /dev/null`], { cwd: dir, encoding: "utf8", timeout: 60_000, env: { ...process.env, NODE: process.execPath, CLI } });
    assert.equal(run.status, DEMO_EXIT, run.stderr);
    assert.match(readFileSync(join(dir, "report.txt"), "utf8"), /^FAIL findings block this run/u);
    assertOutputDestroysNothing(join(dir, "report.txt"), [], "console", ["kapitel.html"]);
  });

  it("a reader of /dev/stdout that is gone ends the run with exit 3", { skip: !existsSync("/dev/stdout") }, () => {
    const run = shell(caseDir(), `{ ${EXEC}; echo "code $?" >&2; } | true`, [...demo, "--out", "/dev/stdout"]);
    assert.match(run.stderr, /could not write to stdout \(EPIPE\).*\ncode 3\n$/u);
  });

  // root may write anywhere, so the permission cases prove nothing there.
  const skip = process.getuid?.() === 0 || process.platform === "win32";
  it("an updated report keeps its permissions, whatever the umask", { skip }, () => {
    const dir = caseDir();
    const target = join(dir, "report.json");
    writeFileSync(target, "{}\n");
    chmodSync(target, 0o666);
    const run = cli(dir, ["--demo", "--format", "json", "--out", "report.json"]);
    assert.equal(run.code, DEMO_EXIT, run.stderr);
    assert.match(readFileSync(target, "utf8"), /"schemaVersion"/u);
    assert.equal(statSync(target).mode & 0o777, 0o666);
  });

  it("a file name as long as the file system allows", () => {
    const dir = caseDir();
    const name = `${"a".repeat(250)}.json`;
    const run = cli(dir, ["--demo", "--format", "json", "--out", name]);
    assert.equal(run.code, DEMO_EXIT, run.stderr);
    JSON.parse(readFileSync(join(dir, name), "utf8"));
  });

  it("an HTML file that cannot be read is refused in one sentence, not with a stack trace", { skip }, () => {
    const dir = caseDir();
    const target = join(dir, "locked.html");
    writeFileSync(target, DOCUMENT);
    for (const args of [["--demo"], ["render", REPORT]]) {
      chmodSync(target, 0o200);
      const run = cli(dir, [...args, "--format", "html", "--out", "locked.html"]);
      chmodSync(target, 0o644);
      assert.equal(run.code, 2, run.stderr);
      assert.match(run.stderr, /^breaklint: --out names an existing HTML file that cannot be read \(EACCES\).*Choose a different file\.\n$/u);
      assert.equal(readFileSync(target, "utf8"), DOCUMENT);
    }
  });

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

  it("a write that fails keeps the earlier report, also where it cannot be replaced by a rename (exit 3)", { skip }, () => {
    // The size limit of the shell ends the write part-way, as a full disk does.
    const limited = (dir: string, blocks: number) => spawnSync("/bin/sh", [
      "-c", `ulimit -f ${blocks} && exec "$0" "$@"`, process.execPath, "--experimental-strip-types", CLI, "--demo", "--format", "json", "--out", "sub/report.json",
    ], { cwd: dir, encoding: "utf8", timeout: 60_000 });
    for (const [name, earlier] of [["shorter", '{"earlier":true}\n'], ["longer than the limit", `${"earlier report\n".repeat(20_000)}`]] as const) {
      for (const locked of [false, true]) {
        const dir = caseDir();
        const target = join(dir, "sub/report.json");
        mkdirSync(join(dir, "sub"));
        writeFileSync(target, earlier);
        // A directory that takes no temporary file forces the write into the file itself.
        if (locked) chmodSync(join(dir, "sub"), 0o555);
        try {
          const run = limited(dir, 4);
          assert.ok(readFileSync(target, "utf8") === earlier, `${name}, locked ${locked}: the earlier report was lost`);
          assert.equal(run.status, 3, run.stderr);
          assert.match(run.stderr, /^breaklint: the report could not be written: EFBIG[^\n]*\n$/u);
          assert.doesNotMatch(run.stderr, /damaged/u);
          assert.deepEqual(readdirSync(join(dir, "sub")), ["report.json"]);
          // Without the limit the same target is updated, to the last byte and no further.
          assert.equal(cli(dir, ["--demo", "--format", "json", "--out", "sub/report.json"]).code, DEMO_EXIT);
          JSON.parse(readFileSync(target, "utf8"));
        } finally {
          chmodSync(join(dir, "sub"), 0o755);
        }
      }
    }
  });

  it("a report that no rename can replace and breaklint may not read is left alone (exit 3)", { skip }, () => {
    // Its content could not be put back if the write failed. Writable, so 0.12.0 wrote over it.
    const dir = caseDir();
    const target = join(dir, "sub/report.json");
    mkdirSync(join(dir, "sub"));
    writeFileSync(target, "earlier\n");
    chmodSync(target, 0o200);
    chmodSync(join(dir, "sub"), 0o555);
    const run = cli(dir, ["--demo", "--format", "json", "--out", "sub/report.json"]);
    chmodSync(join(dir, "sub"), 0o755);
    chmodSync(target, 0o600);
    assert.equal(readFileSync(target, "utf8"), "earlier\n");
    assert.equal(run.code, 3, run.stderr);
    assert.match(run.stderr, /^breaklint: the report could not be written: EACCES[^\n]*\n$/u);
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

describe("--out when the files of an input are not all known", () => {
  it("replaces a breaklint report and an empty file, and no file the input may use", () => {
    const dir = caseDir();
    // Asked directly: an input that vanishes during the run cannot be staged through the CLI.
    const refused = (name: string, unlisted: string[]) => () => assertOutputDestroysNothing(join(dir, name), [], "json", unlisted);
    writeFileSync(join(dir, "late.css"), "p { color: red }");
    writeFileSync(join(dir, "daten.json"), '{"schemaVersion":7,"rows":[]}');
    writeFileSync(join(dir, "index.json"), '{"schemaVersion":7,"runId":"library-index","documents":[{"title":"invoice"}]}');
    writeFileSync(join(dir, "later.json"), '{"schemaVersion":999,"runId":"x","tool":{"name":"breaklint"},"documents":[]}');
    writeFileSync(join(dir, "empty.txt"), "");
    cpSync(REPORT, join(dir, "report.json"));
    for (const name of ["late.css", "daten.json", "index.json", "later.json"]) {
      assert.throws(refused(name, ["kapitel.html"]), /--out names an existing file, and breaklint could not find out which files kapitel\.html uses/u);
      refused(name, [])();
    }
    for (const name of ["report.json", "empty.txt", "new.json"]) refused(name, ["kapitel.html"])();
    // The outputs of an earlier run; and files of others in the same formats.
    for (const format of ["sarif", "junit", "markdown", "agent", "github", "console", "html"]) {
      const run = cli(dir, ["render", "report.json", "--format", format, "--out", `own.${format}`]);
      assert.equal(run.code, 0, run.stderr);
      assert.doesNotThrow(() => assertOutputDestroysNothing(join(dir, `own.${format}`), [], format, ["kapitel.html"]), format);
    }
    writeFileSync(join(dir, "other.sarif"), '{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"eslint"}}}]}');
    writeFileSync(join(dir, "other.xml"), '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="jest" tests="1"></testsuites>');
    writeFileSync(join(dir, "other.md"), "# breaklint\n\nNotes on breaklint.\n");
    for (const name of ["other.sarif", "other.xml", "other.md"]) assert.throws(refused(name, ["kapitel.html"]), /may be one of them/u);
  });
});
