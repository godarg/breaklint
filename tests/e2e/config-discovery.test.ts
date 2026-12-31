/**
 * Configuration discovery and the `$schema` annotation, through the command a user runs.
 *
 * Until 0.12.0 the CLI read `./breaklint.config.json` and nothing else: a run started in a
 * subdirectory of the repository silently used the defaults, and a file carrying `$schema` (what
 * every editor writes to associate a JSON Schema) ended with exit 2. These cases pin the new
 * contract in a child process against the canonical JSON it writes: the nearest file between the
 * working directory and the repository root wins, the walk never crosses a `.git` boundary, the
 * report names the file it used, and `$schema` is accepted only as a string.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { runDoctorChecks } from "../../src/cli/doctor.ts";
import { loadConfigFile } from "../../src/cli/config-file.ts";
import { configFileRecord } from "../../src/config/discover.ts";

const CLI = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-config-discovery-")));
  dirs.push(dir);
  return dir;
}

function write(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
}

interface DemoReport {
  config: {
    file?: { path: string; origin: string; redacted?: boolean } | null;
    failOn: string;
    sources: Record<string, string>;
    effective: Record<string, unknown>;
    fingerprint: string;
  };
}

function demo(cwd: string, extra: readonly string[] = []) {
  mkdirSync(cwd, { recursive: true });
  const out = join(cwd, "report.json");
  const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--demo", "--format", "json", "--out", out, ...extra], {
    cwd, encoding: "utf8", timeout: 60_000,
  });
  const report = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) as DemoReport : null;
  return { status: run.status, stderr: run.stderr, report };
}

describe("configuration discovery from the working directory to the repository root", () => {
  it("finds the repository-root file from a nested directory and reports which file it used", () => {
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "breaklint.config.json"), { $schema: "./node_modules/breaklint/breaklint.schema.json", failOn: "never" });
    const run = demo(join(root, "docs", "print"));
    assert.ok(run.report, `no report written; exit ${run.status}: ${run.stderr}`);
    assert.notEqual(run.status, 2, run.stderr);
    assert.deepEqual(run.report.config.file, { path: "../../breaklint.config.json", origin: "discovered" });
    assert.equal(run.report.config.failOn, "never");
    assert.equal(run.report.config.sources["/failOn"], "config");
    assert.equal(Object.hasOwn(run.report.config.effective, "$schema"), false, "$schema must not enter the effective config");
  });

  it("lets the nearest file win over one further up", () => {
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "breaklint.config.json"), { failOn: "never" });
    write(join(root, "book", "breaklint.config.json"), { failOn: "warn" });
    const run = demo(join(root, "book", "chapters"));
    assert.ok(run.report, run.stderr);
    assert.deepEqual(run.report.config.file, { path: "../breaklint.config.json", origin: "discovered" });
    assert.equal(run.report.config.failOn, "warn");
  });

  it("stops at the directory containing .git and never reads a file above it", () => {
    const outer = tree();
    // A file above the repository that would end the run with exit 2 if it were read.
    write(join(outer, "breaklint.config.json"), { unknownTopLevel: true });
    mkdirSync(join(outer, "repo", ".git"), { recursive: true });
    const run = demo(join(outer, "repo", "sub"));
    assert.notEqual(run.status, 2, `the walk crossed the repository boundary: ${run.stderr}`);
    assert.ok(run.report, run.stderr);
    assert.equal(run.report.config.file, null);
    assert.equal(run.report.config.sources["/failOn"], "default");
  });

  it("treats a .git file (worktree or submodule) as the boundary too", () => {
    const outer = tree();
    write(join(outer, "breaklint.config.json"), { unknownTopLevel: true });
    write(join(outer, "worktree", ".git"), "gitdir: /elsewhere\n");
    const run = demo(join(outer, "worktree"));
    assert.notEqual(run.status, 2, run.stderr);
    assert.equal(run.report?.config.file, null);
  });

  it("validates a discovered file exactly like a named one: invalid is exit 2 and writes no report", () => {
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "breaklint.config.json"), { failOn: "sometimes" });
    const run = demo(join(root, "nested"));
    assert.equal(run.status, 2);
    assert.match(run.stderr, /failOn must be one of/u);
    assert.equal(run.report, null);
  });

  it("records --config as the cli origin and does not search when a file is named", () => {
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "breaklint.config.json"), { unknownTopLevel: true });
    write(join(root, "ci", "strict.json"), { failOn: "warn" });
    const run = demo(root, ["--config", "ci/strict.json"]);
    assert.notEqual(run.status, 2, run.stderr);
    assert.deepEqual(run.report?.config.file, { path: "ci/strict.json", origin: "cli" });
    assert.equal(run.report?.config.failOn, "warn");
  });

  it("reads --config the way the file system resolves it: `..` after a symlink goes up from its target", () => {
    // 0.11.1 passed the path to readFileSync as given. Normalising `link/../x` to `./x` first
    // reads a different file than the one the user named.
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "target", "sub", ".keep"), "");
    write(join(root, "target", "cfg.json"), { failOn: "warn" });
    write(join(root, "work", "cfg.json"), { failOn: "never" });
    const cwd = join(root, "work");
    symlinkSync(join(root, "target", "sub"), join(cwd, "link"));
    const run = demo(cwd, ["--config", "link/../cfg.json"]);
    assert.notEqual(run.status, 2, run.stderr);
    assert.equal(run.report?.config.failOn, "warn", "the lexically normalised work/cfg.json was read instead");
    // The record names the file read; ../target/… would name an outside directory, so it is reduced.
    assert.deepEqual(run.report?.config.file, { path: "cfg.json", origin: "cli", redacted: true });
    // A spelling with no `..` after a symlink keeps its own relative path.
    const plain = demo(cwd, ["--config", "./cfg.json"]);
    assert.deepEqual(plain.report?.config.file, { path: "cfg.json", origin: "cli" });
    assert.equal(plain.report?.config.failOn, "never");
    // A directory that does not exist has no parent to go up to; only an output creates it.
    const absent = demo(cwd, ["--config", "absent/../cfg.json"]);
    assert.equal(absent.status, 2, absent.stderr);
    assert.match(absent.stderr, /--config absent\/\.\.\/cfg\.json: file not found/u);
  });

  it("never records a path that names a directory outside the working directory", () => {
    const root = tree();
    mkdirSync(join(root, ".git"));
    const elsewhere = tree();
    write(join(root, "private-name", "shared.json"), { failOn: "warn" });
    write(join(elsewhere, "home-like", "abs.json"), { failOn: "warn" });
    write(join(root, "work", "ci", "inside.json"), { failOn: "warn" });
    const cwd = join(root, "work");
    for (const [arg, expected] of [
      // `..` followed by a named directory would publish that name: reduced to the file name.
      ["../private-name/shared.json", { path: "shared.json", origin: "cli", redacted: true }],
      // An absolute path outside the working directory: never recorded as such.
      [join(elsewhere, "home-like", "abs.json"), { path: "abs.json", origin: "cli", redacted: true }],
      // An absolute path inside the working directory names nothing outside it.
      [join(cwd, "ci", "inside.json"), { path: "ci/inside.json", origin: "cli" }],
    ] as const) {
      const run = demo(cwd, ["--config", arg]);
      assert.notEqual(run.status, 2, run.stderr);
      assert.deepEqual(run.report?.config.file, expected, arg);
      const text = readFileSync(join(cwd, "report.json"), "utf8");
      assert.ok(!text.includes("private-name") && !text.includes("home-like") && !text.includes(elsewhere), `report leaks the path of ${arg}`);
    }
  });
});

describe("the $schema editor annotation", () => {
  it("is accepted as a string and leaves the effective config and fingerprint unchanged", () => {
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "with", "breaklint.config.json"), { $schema: "https://example.invalid/schema.json", failOn: "never" });
    write(join(root, "without", "breaklint.config.json"), { failOn: "never" });
    const withSchema = demo(join(root, "with"));
    const without = demo(join(root, "without"));
    assert.ok(withSchema.report && without.report, `${withSchema.stderr}${without.stderr}`);
    assert.deepEqual(withSchema.report.config.effective, without.report.config.effective);
    assert.equal(withSchema.report.config.fingerprint, without.report.config.fingerprint);
  });

  for (const [name, value] of [["a number", 1], ["null", null], ["an object", { $ref: "x" }]] as const) {
    it(`is refused with exit 2 when it is ${name}`, () => {
      const root = tree();
      mkdirSync(join(root, ".git"));
      write(join(root, "breaklint.config.json"), { $schema: value });
      const run = demo(root);
      assert.equal(run.status, 2);
      assert.match(run.stderr, /\$schema must be a string/u);
      assert.equal(run.report, null);
    });
  }

  it("does not open the door to other unknown top-level fields", () => {
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "breaklint.config.json"), { $schema: "./breaklint.schema.json", $comment: "x" });
    const run = demo(root);
    assert.equal(run.status, 2);
    assert.match(run.stderr, /unknown top-level field "\$comment"/u);
    assert.equal(run.report, null);
  });
});

describe("a working directory given to the API, and one spelled through a symlink", () => {
  it("runDoctorChecks({ cwd }) discovers and reads the configuration from that directory, not the process's", async () => {
    // The process runs in the package checkout, which has no breaklint.config.json.
    const root = tree();
    mkdirSync(join(root, ".git"));
    write(join(root, "breaklint.config.json"), { profile: "strict" });
    write(join(root, "named.json"), { failOn: "foo" });
    assert.notEqual(realpathSync(process.cwd()), root);
    const discovered = (await runDoctorChecks({ cwd: root, launch: false })).checks.find((check) => check.id === "config")!;
    assert.equal(discovered.status, "ok", discovered.detail);
    assert.match(discovered.detail, /^breaklint\.config\.json is valid \(profile strict,/u);
    const named = (await runDoctorChecks({ cwd: root, launch: false, config: "named.json" })).checks.find((check) => check.id === "config")!;
    assert.equal(named.status, "fail", named.detail);
    assert.match(named.detail, /failOn must be one of/u);
  });

  it("records a file inside a working directory spelled through a symlink, without reducing it", () => {
    // macOS spells the temporary directory /var/… while the file system resolves /private/var/…;
    // the alias below gives every platform the same two spellings of one directory.
    const root = tree();
    const real = join(root, "real");
    write(join(real, "b", "c", ".keep"), "");
    write(join(real, "b", "breaklint.config.json"), { failOn: "warn" });
    mkdirSync(join(real, "a"));
    symlinkSync(join(real, "b", "c"), join(real, "a", "link"));
    symlinkSync(real, join(root, "alias"));
    const cwd = join(root, "alias");
    // `a/link/../` goes up from the link's target: the file read is b/breaklint.config.json, and
    // `shownPath` names it physically (…/real/b/…) because the lexical spelling names another file.
    assert.deepEqual(configFileRecord(join(real, "b", "breaklint.config.json"), "cli", cwd), { path: "b/breaklint.config.json", origin: "cli" });
    const loaded = loadConfigFile("a/link/../breaklint.config.json", cwd);
    assert.deepEqual(loaded?.record, { path: "b/breaklint.config.json", origin: "cli" });
    assert.deepEqual(loaded?.value, { failOn: "warn" });
    // Still reduced: a file outside the working directory in either spelling.
    write(join(root, "outside", "cfg.json"), {});
    assert.deepEqual(configFileRecord(join(root, "outside", "cfg.json"), "cli", cwd), { path: "cfg.json", origin: "cli", redacted: true });
  });
});
