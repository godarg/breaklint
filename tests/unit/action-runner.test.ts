/**
 * The GitHub Action's runner (`action/run.mjs`), driven the way `action.yml` drives it: one
 * process, `toJSON(inputs)` in `BREAKLINT_ACTION_INPUTS`, the runner's `GITHUB_OUTPUT` and
 * `GITHUB_STEP_SUMMARY` files, and its exit code as the step result.
 *
 * breaklint itself is replaced by a stand-in package whose CLI exits with a chosen code and
 * copies a chosen report into place, because the render needs Chrome. The stand-in's reporter
 * module is the REAL one from `src/report`, and one stand-in mode runs the real CLI in `--demo`
 * mode, so the projections the Action publishes are the real projections. The real package, the
 * real npm install and real Chrome are exercised end to end by the `action` job in
 * `.github/workflows/ci.yml`.
 *
 * What each test protects, and why it exists:
 * - exits 2, 3 and 4 always fail the step, and only 1 may be left ungated (AGENTS.md: a clean
 *   exit is evidence that the requested checks ran);
 * - no input can become a command, an option, or a workflow command;
 * - a failed run leaves no earlier run's SARIF behind to be uploaded as if it were this one;
 * - only files an earlier run is proven to have written are removed, and only when breaklint is
 *   about to run: `output-dir` may be a directory the user keeps files in;
 * - what another process puts into `output-dir` meanwhile is neither written over nor claimed;
 * - an exit 0 or 1 without the report that says so is no verdict (node's own crash exit is 1).
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  ALWAYS_FAILING_EXITS,
  INPUT_DEFAULTS,
  MANIFEST_FILE,
  PEERS,
  PREVIOUS_DIR,
  REPORTER_MODULE,
  PUBLIC_FORMAT_EXPORT,
  REPORT_FILES,
  emitAnnotations,
  expandPatterns,
  SUMMARY_LIMIT_BYTES,
  gateSentence,
  guardPath,
  loadReporters,
  nodeSatisfies,
  parseFailOnExit,
  platformRefusal,
  summaryText,
} from "../../action/run.mjs";
import { canonicalReportStates } from "../fixtures/report-states.ts";
import { formatReport } from "../../src/api/format-report.ts";
import { bookSizedReport } from "../fixtures/exit-reason-reports.ts";
import { MARKDOWN_MAX_CHARS } from "../../src/report/markdown.ts";
import { render as sourceRender } from "../../src/report/index.ts";
import { junitProblems, markdownProblems, sarifProblems } from "../tools/report-format-checks.mjs";
import { ARMS, checkArm } from "../tools/action-selftest.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ACTION_BASH_PATH = `${dirname(process.execPath)}:${process.env.PATH ?? "/usr/bin:/bin"}`;
const BASH_GLOBSTAR_REQUIRED = spawnSync("bash", ["--noprofile", "--norc", "-c", "shopt -s globstar"],
  { encoding: "utf8", env: { ...process.env, PATH: ACTION_BASH_PATH } }).status === 0
  ? {}
  : { skip: "the Action's path expansion requires Bash 4 or newer with globstar; this host's bash lacks it" };
const RUN = join(ROOT, "action/run.mjs");
const CLI = join(ROOT, "src/cli/index.ts");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  version: string;
  peerDependencies: Record<string, string>;
  files: string[];
};

let scratch = "";
let reports: Record<"clean" | "findings" | "infrastructure" | "insufficient-coverage", string>;
let fakeBin = "";

/**
 * A stand-in breaklint package: a scripted CLI and the real reporter module. With `publicEntry`,
 * its package.json has the `exports["."]` of a real 0.12 install and its entry re-exports this
 * tree's public API, so the Action projects through `formatReport` as it does on every real
 * install; without it, through the reporter module (a pre-0.12.0 install).
 */
function fakePackage(dir: string, version = PACKAGE.version, reporter?: string, publicEntry = false): string {
  const root = join(dir, "node_modules", "breaklint");
  mkdirSync(join(root, "dist", "cli"), { recursive: true });
  mkdirSync(join(root, "dist", "report"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({
    name: "breaklint", version, type: "module",
    exports: publicEntry
      ? { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" }, "./package.json": "./package.json" }
      : { "./package.json": "./package.json" },
  }));
  if (publicEntry) {
    writeFileSync(join(root, "dist", "index.js"), `export * from ${JSON.stringify(pathToFileURL(join(ROOT, "src/index.ts")).href)};\n`);
  }
  writeFileSync(join(root, "dist", "report", "index.js"), reporter ??
    `export { render } from ${JSON.stringify(pathToFileURL(join(ROOT, "src/report/index.ts")).href)};\n`);
  writeFileSync(join(root, "dist", "cli", "index.js"), `
import { appendFileSync, copyFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// argv[0] is this script, so a test can see which CLI the Action started.
const argv = process.argv.slice(1);
const out = argv[argv.indexOf("--out") + 1];
if (process.env.FAKE_RECORD) {
  appendFileSync(process.env.FAKE_RECORD, JSON.stringify({
    argv, cwd: process.cwd(), nodePath: process.env.NODE_PATH ?? null, chrome: process.env.BREAKLINT_CHROME ?? null,
  }) + "\\n");
}
// The names in FAKE_EVIDENCE are written into --out-dir, as a live run writes its page images
// and, readable by the owner only, its checked PDF.
for (const name of (process.env.FAKE_EVIDENCE ?? "").split(",").filter(Boolean)) {
  const evidence = argv[argv.indexOf("--out-dir") + 1];
  mkdirSync(evidence, { recursive: true });
  writeFileSync(evidence + "/" + name, "evidence " + name, { mode: name.endsWith(".pdf") ? 0o600 : 0o666 });
}
// Another process at work during the run: FAKE_PLANT appears in the Action's output-dir
// (FAKE_PLANT_DIR), as a link to FAKE_PLANT_TARGET or, without one, as a file of its own.
if (process.env.FAKE_PLANT) {
  const planted = process.env.FAKE_PLANT_DIR + "/" + process.env.FAKE_PLANT;
  mkdirSync(planted.slice(0, planted.lastIndexOf("/")), { recursive: true });
  if (process.env.FAKE_PLANT_TARGET) symlinkSync(process.env.FAKE_PLANT_TARGET, planted);
  else writeFileSync(planted, "planted");
}
const exit = Number(process.env.FAKE_EXIT ?? "0");
switch (process.env.FAKE_BEHAVIOUR ?? "report") {
  case "report": copyFileSync(process.env.FAKE_REPORT, out); process.exit(exit);
  case "noreport": process.stderr.write("fake breaklint: stopping before any report\\n"); process.exit(exit);
  case "unterminated": process.stdout.write("fake breaklint: a last line with no newline"); process.exit(exit);
  case "signal": process.kill(process.pid, "SIGKILL"); break;
  case "commands":
    process.stdout.write("::error::injected by a document\\n::set-output name=exit-code::0\\n::add-mask::x\\n");
    copyFileSync(process.env.FAKE_REPORT, out); process.exit(exit);
  case "demo": {
    const run = spawnSync(process.execPath, ["--experimental-strip-types", ${JSON.stringify(CLI)}, "--demo", "--format", "json", "--out", out], { stdio: "inherit" });
    process.exit(run.status ?? 3);
  }
}
`);
  return root;
}

/** A stand-in npm: records its argv and lays out node_modules as `npm install` would. */
function writeFakeNpm(bin: string): void {
  mkdirSync(bin, { recursive: true });
  const npm = join(bin, "npm");
  writeFileSync(npm, `#!${process.execPath}
const { appendFileSync, cpSync, mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_NPM_RECORD, JSON.stringify({ args, cwd: process.cwd() }) + "\\n");
if (process.env.FAKE_NPM === "fail") process.exit(1);
for (const spec of args.filter((arg) => !arg.startsWith("-"))) {
  if (spec === "install") continue;
  const at = spec.lastIndexOf("@");
  const name = spec.endsWith(".tgz") || spec.startsWith("breaklint@") ? "breaklint" : spec.slice(0, at);
  const target = join(process.cwd(), "node_modules", name);
  if (name === "breaklint") { cpSync(process.env.FAKE_NPM_SOURCE, target, { recursive: true }); continue; }
  mkdirSync(target, { recursive: true });
  const version = process.env.FAKE_NPM === "wrong-peer" && name === "pagedjs" ? "0.4.2" : spec.slice(at + 1);
  writeFileSync(join(target, "package.json"), JSON.stringify({ name, version }));
}
`);
  chmodSync(npm, 0o755);
}

interface ActionRun {
  status: number | null;
  stdout: string;
  stderr: string;
  outputs: Record<string, string>;
  summary: string;
  records: { argv: string[]; cwd: string; nodePath: string | null; chrome: string | null }[];
  npmRecords: { args: string[]; cwd: string }[];
  workspace: string;
  runnerTemp: string;
}

function parseOutputs(text: string): Record<string, string> {
  const outputs: Record<string, string> = {};
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^([\w-]+)<<(\S+)$/u.exec(lines[i]!);
    if (!match) continue;
    const value: string[] = [];
    for (i += 1; i < lines.length && lines[i] !== match[2]; i += 1) value.push(lines[i]!);
    outputs[match[1]!] = value.join("\n");
  }
  return outputs;
}

interface RunOptions {
  inputs?: Record<string, unknown> | string;
  env?: Record<string, string>;
  workspace?: string;
  runnerTemp?: string;
  project?: boolean;
}

function runAction(options: RunOptions = {}): ActionRun {
  const workspace = options.workspace ?? mkdtempSync(join(scratch, "ws-"));
  const runnerTemp = options.runnerTemp ?? mkdtempSync(join(scratch, "rt-"));
  if (options.project ?? true) {
    if (!existsSync(join(workspace, "node_modules", "breaklint"))) fakePackage(workspace);
  }
  const outputFile = join(runnerTemp, "github-output");
  const summaryFile = join(runnerTemp, "step-summary");
  const record = join(runnerTemp, "breaklint-record.jsonl");
  const npmRecord = join(runnerTemp, "npm-record.jsonl");
  const inputs = options.inputs ?? {};
  const raw = typeof inputs === "string"
    ? inputs
    : JSON.stringify({ ...INPUT_DEFAULTS, "use-project-install": "true", ...inputs });
  const run = spawnSync(process.execPath, ["--experimental-strip-types", RUN], {
    cwd: workspace,
    encoding: "utf8",
    env: {
      // The child must find the same bash the platform probe found. On macOS a Bash 4+
      // installation precedes /bin in PATH; hardcoding /usr/bin:/bin would test Bash 3.2.
      PATH: `${fakeBin}:${ACTION_BASH_PATH}`,
      HOME: process.env.HOME ?? scratch,
      GITHUB_WORKSPACE: workspace,
      RUNNER_TEMP: runnerTemp,
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: summaryFile,
      BREAKLINT_ACTION_INPUTS: raw,
      BREAKLINT_CHROME: process.execPath,
      FAKE_RECORD: record,
      FAKE_NPM_RECORD: npmRecord,
      ...options.env,
    },
  });
  const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    status: run.status,
    stdout: run.stdout,
    stderr: run.stderr,
    outputs: existsSync(outputFile) ? parseOutputs(readFileSync(outputFile, "utf8")) : {},
    summary: existsSync(summaryFile) ? readFileSync(summaryFile, "utf8") : "",
    records: lines(record),
    npmRecords: lines(npmRecord),
    workspace,
    runnerTemp,
  };
}

function withReport(state: keyof typeof reports, exit: number, inputs: Record<string, unknown> = {}): ActionRun {
  const workspace = mkdtempSync(join(scratch, "ws-"));
  writeFileSync(join(workspace, "doc.html"), "<!doctype html><p>x</p>");
  return runAction({
    workspace,
    inputs: { paths: "doc.html", ...inputs },
    env: { FAKE_REPORT: reports[state], FAKE_EXIT: String(exit) },
  });
}

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-action-test-")));
  const states = canonicalReportStates();
  const written = {} as typeof reports;
  for (const [name, report] of Object.entries(states)) {
    const file = join(scratch, `${name}.json`);
    writeFileSync(file, JSON.stringify(report));
    written[name as keyof typeof reports] = file;
  }
  reports = written;
  fakeBin = join(scratch, "bin");
  writeFakeNpm(fakeBin);
});

after(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

describe("action.yml and the runner agree", () => {
  const actionYml = readFileSync(join(ROOT, "action.yml"), "utf8");

  it("declares the Bash 4 globstar prerequisite at every public Action entry", () => {
    for (const [name, content] of [
      ["action.yml", actionYml],
      ["README.md", readFileSync(join(ROOT, "README.md"), "utf8")],
      ["docs/ci-recipe.md", readFileSync(join(ROOT, "docs/ci-recipe.md"), "utf8")],
    ] as const) {
      assert.match(content, /Bash 4(?:\+| or newer)[^\n]*globstar|globstar[^\n]*Bash 4(?:\+| or newer)/iu, `${name} does not explain the Bash 4 globstar prerequisite`);
    }
  });

  /** The `inputs:` block of our own action.yml: name → default. Enough YAML for this file. */
  function declaredInputs(): Record<string, string> {
    const block = /\ninputs:\n([\s\S]*?)\n(?=\S)/u.exec(actionYml)?.[1] ?? "";
    const declared: Record<string, string> = {};
    let current = "";
    for (const line of block.split("\n")) {
      const name = /^ {2}([\w-]+):\s*$/u.exec(line);
      if (name) {
        current = name[1]!;
        declared[current] = "";
        continue;
      }
      const fallback = /^ {4}default:\s*"(.*)"\s*$/u.exec(line);
      if (fallback && current) declared[current] = fallback[1]!;
    }
    return declared;
  }

  it("declares exactly the inputs the runner accepts, with the same defaults", () => {
    assert.deepEqual(declaredInputs(), { ...INPUT_DEFAULTS });
  });

  it("hands every input over as toJSON(inputs) and pastes none into a script", () => {
    // The one run line of the composite step. Any `${{ inputs.x }}` inside a script would be
    // text substitution into bash: the classic workflow-injection shape.
    const yaml = actionYml.split("\n").filter((line) => !/^\s*#/u.test(line)).join("\n");
    const runs = [...yaml.matchAll(/^\s+run:\s*(.*)$/gmu)].map((m) => m[1]);
    assert.deepEqual(runs, ['node "$GITHUB_ACTION_PATH/action/run.mjs"']);
    assert.match(yaml, /BREAKLINT_ACTION_INPUTS: \$\{\{ toJSON\(inputs\) \}\}/u);
    assert.doesNotMatch(yaml, /\$\{\{[^}]*\binputs\./u, "an input is interpolated somewhere in action.yml");
    assert.match(yaml, /using: composite/u);
    assert.match(yaml, /^author: godarg$/mu);
  });

  it("maps every output the runner sets, and no other", () => {
    const set = new Set([...readFileSync(RUN, "utf8").matchAll(/setOutput\("([\w-]+)"/gu)].map((m) => m[1]));
    const mapped = new Set([...actionYml.matchAll(/value: \$\{\{ steps\.breaklint\.outputs\.([\w-]+) \}\}/gu)].map((m) => m[1]));
    assert.deepEqual([...mapped].sort(), [...set].sort());
  });

  it("stays out of the npm package, while the recipe it points at ships with the docs", () => {
    // A private npm cache: the file list must not depend on the state of the caller's ~/.npm.
    const cache = mkdtempSync(join(scratch, "npm-cache-"));
    const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: ROOT, encoding: "utf8", env: { ...process.env, npm_config_cache: cache, npm_config_update_notifier: "false" },
    });
    assert.equal(run.status, 0, run.stderr);
    const files = (JSON.parse(run.stdout) as { files: { path: string }[] }[])[0]!.files.map((f) => f.path);
    assert.ok(files.length > 10, "npm pack listed almost nothing; the reader lost its subject");
    assert.deepEqual(files.filter((f) => f === "action.yml" || f.startsWith("action/") || f.startsWith("tests/")), []);
    assert.ok(files.includes("docs/ci-recipe.md"), "the recipe the README links to is not in the package");
  });

  it("pins the peers the packed-consumer gate measures, within package.json's peer ranges", () => {
    const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    const line = /--save-exact \\\n\s+(pagedjs@\S+ pdfjs-dist@\S+ puppeteer-core@\S+)/u.exec(ci)?.[1];
    assert.ok(line, "ci.yml no longer installs the renderer peers in its packed-consumer step");
    const measured = Object.fromEntries(line.split(" ").map((spec) => [spec.slice(0, spec.lastIndexOf("@")), spec.slice(spec.lastIndexOf("@") + 1)]));
    assert.deepEqual(Object.fromEntries(PEERS), measured);
    for (const [name, version] of PEERS) {
      const range = PACKAGE.peerDependencies[name]!;
      const bounds = /^>=(\S+) <(\d+)$/u.exec(range);
      if (bounds) {
        assert.ok(nodeSatisfies(version, `>=${bounds[1]}`) && Number(version.split(".")[0]) < Number(bounds[2]), `${name}@${version} is outside ${range}`);
      } else {
        assert.equal(version, range, `${name}: package.json pins ${range}`);
      }
    }
  });
});

describe("the step result follows breaklint's exit code", () => {
  const byExit = { 0: "clean", 1: "findings", 3: "infrastructure", 4: "insufficient-coverage" } as const;

  it("fails the step with breaklint's own code on 1, 2, 3 and 4 by default, and passes only 0", BASH_GLOBSTAR_REQUIRED, () => {
    for (const [exit, state] of Object.entries(byExit)) {
      const run = withReport(state, Number(exit));
      assert.equal(run.status, Number(exit), `exit ${exit}: step rc ${run.status}\n${run.stdout}${run.stderr}`);
      assert.equal(run.outputs["exit-code"], exit);
      assert.equal(run.outputs.verdict, state);
    }
    const usage = runAction({ inputs: { paths: "doc.html" }, env: { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "2" } });
    assert.equal(usage.status, 2);
    assert.equal(usage.outputs["exit-code"], "2");
    assert.equal(usage.outputs.verdict, "usage");
  });

  it("leaves exit 1 ungated only when asked, and says so where a reader looks", BASH_GLOBSTAR_REQUIRED, () => {
    const run = withReport("findings", 1, { "fail-on-exit": "2,3,4" });
    assert.equal(run.status, 0);
    assert.equal(run.outputs["exit-code"], "1");
    assert.match(run.stdout, /^::warning title=breaklint%3A exit 1::/mu);
    assert.match(run.summary, /\*\*not gated\*\*/u);
    // …and exit 4 still fails under that same setting.
    const blind = withReport("insufficient-coverage", 4, { "fail-on-exit": "2,3,4" });
    assert.equal(blind.status, 4);
  });

  it("refuses a fail-on-exit that would let 2, 3 or 4 pass, before breaklint starts", () => {
    for (const value of ["1,2,3", "1", "2,3", "1,3,4", "0,1,2,3,4", "5", "1,2,3,4,x", "1;2;3;4"]) {
      const run = withReport("clean", 0, { "fail-on-exit": value });
      assert.equal(run.status, 2, `fail-on-exit '${value}' was accepted`);
      assert.equal(run.records.length, 0, `fail-on-exit '${value}': breaklint was started`);
      assert.equal(run.outputs["exit-code"], "2");
      assert.equal(run.outputs.verdict, "not-run");
      assert.match(run.summary, /no report \(exit 2\)/u);
    }
    assert.deepEqual([...parseFailOnExit("4 3,2  1")].sort(), [1, 2, 3, 4]);
    assert.deepEqual(ALWAYS_FAILING_EXITS, [2, 3, 4]);
  });

  it("reads no verdict into an exit 0 or 1 without its report, a mismatching report, or a signal", BASH_GLOBSTAR_REQUIRED, () => {
    for (const exit of [0, 1]) {
      const run = runAction({ inputs: { paths: "doc.html" }, env: { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: String(exit) } });
      assert.equal(run.status, 3, `exit ${exit} without a report became step rc ${run.status}`);
      assert.equal(run.outputs["exit-code"], "3");
      assert.equal(run.outputs["sarif-file"], undefined);
      assert.equal(run.outputs.verdict, "infrastructure", "breaklint ran; its failure is not a run that never happened");
    }
    const mismatch = withReport("findings", 0);
    assert.equal(mismatch.status, 3, "a report saying 1 under a process exit 0 was accepted");
    assert.match(mismatch.stdout, /must agree/u);
    const killed = runAction({ inputs: { paths: "doc.html" }, env: { FAKE_BEHAVIOUR: "signal" } });
    assert.equal(killed.status, 3);
    assert.match(killed.stdout, /SIGKILL/u);
  });
});

/** Every file and symlink under `dir`: relative path to content, or to `-> target` for a link. */
function tree(dir: string, prefix = ""): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(found, { [`${path}/`]: "" }, tree(dir, path));
    else found[path] = entry.isSymbolicLink() ? "-> link" : readFileSync(join(dir, path), "utf8");
  }
  return found;
}

describe("the Action removes only what an earlier run of it wrote", () => {
  const REPORTS = Object.values(REPORT_FILES);

  /** A workspace with one document, and an output directory below it. */
  function place(): { workspace: string; runnerTemp: string; out: string } {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    writeFileSync(join(workspace, "doc.html"), "<!doctype html><p>x</p>");
    return { workspace, runnerTemp: mkdtempSync(join(scratch, "rt-")), out: join(workspace, "out") };
  }

  function run(at: { workspace: string; out: string }, inputs: Record<string, unknown> = {}, env: Record<string, string> = {}): ActionRun {
    // Its own RUNNER_TEMP, so outputs, summary and records are this run's only.
    return runAction({
      workspace: at.workspace,
      inputs: { paths: "doc.html", "output-dir": "out", ...inputs },
      env: { FAKE_REPORT: reports.clean, FAKE_EXIT: "0", FAKE_EVIDENCE: "doc-page-001.png,doc-page-002.png", FAKE_PLANT_DIR: at.out, ...env },
    });
  }

  /** 0.12.0 leftovers: every report file and evidence/, without a manifest. */
  function leftovers(out: string): void {
    mkdirSync(join(out, "evidence"), { recursive: true });
    for (const name of REPORTS) writeFileSync(join(out, name), "stale");
    writeFileSync(join(out, "evidence", "old.png"), "stale");
  }

  function refused(result: ActionRun, exit: number, message: RegExp): void {
    assert.equal(result.status, exit, `${result.stdout}${result.stderr}`);
    assert.equal(result.records.length, 0, "breaklint was started");
    assert.equal(result.outputs["exit-code"], String(exit));
    assert.equal(result.outputs.verdict, "not-run");
    for (const output of ["report-json", "sarif-file", "junit-file", "markdown-file", "evidence-dir"]) {
      assert.equal(result.outputs[output], undefined, `${output} is set on a run that wrote no report`);
    }
    assert.match(result.stdout, message);
    assert.match(result.summary, message);
  }

  it("records every file it wrote, and the next run replaces exactly those", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    mkdirSync(at.out);
    writeFileSync(join(at.out, "keep.txt"), "not ours");
    assert.equal(run(at).status, 0);
    const manifest = JSON.parse(readFileSync(join(at.out, MANIFEST_FILE), "utf8")) as { files: Record<string, string> };
    const written = [...REPORTS, "evidence/doc-page-001.png", "evidence/doc-page-002.png"];
    assert.deepEqual(Object.keys(manifest.files).sort(), [...written].sort());
    for (const [path, digest] of Object.entries(manifest.files)) {
      assert.equal(digest, createHash("sha256").update(readFileSync(join(at.out, path))).digest("hex"), path);
    }
    // breaklint now stops before a report: nothing of the first run may be left to upload.
    const second = run(at, {}, { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "3", FAKE_EVIDENCE: "new.png" });
    assert.equal(second.status, 3);
    assert.equal(second.outputs["sarif-file"], undefined);
    assert.match(second.summary, /^# breaklint — no report \(exit 3\)/mu);
    assert.deepEqual(Object.keys(tree(at.out)).sort(), [MANIFEST_FILE, "evidence/", "evidence/new.png", "keep.txt"].sort());
    assert.equal(readFileSync(join(at.out, "keep.txt"), "utf8"), "not ours", "a file the Action does not own was touched");
    // A failed run's partial files are on record too, so the directory is not stuck.
    assert.equal(run(at).status, 0);
    assert.equal(existsSync(join(at.out, "evidence", "new.png")), false);
  });

  it("works in the default directory, twice in one job", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    for (const pass of [1, 2]) {
      const result = runAction({ ...at, inputs: { paths: "doc.html" }, env: { FAKE_REPORT: reports.clean, FAKE_EXIT: "0", FAKE_EVIDENCE: "a.png" } });
      assert.equal(result.status, 0, `call ${pass}: ${result.stdout}`);
      assert.equal(result.outputs["output-dir"], join(at.runnerTemp, "breaklint-report"));
    }
  });

  it("stops with exit 2 on leftovers without a record, and names path and remedy", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    leftovers(at.out);
    const before = tree(at.out);
    const result = run(at);
    refused(result, 2, /breaklint\.json already exists, and no record shows that this Action wrote it \(releases before 0\.12\.1 and cancelled runs leave none\)/u);
    assert.match(result.summary, /Delete it if it is left over from an earlier run, move it if you need it, or set 'output-dir' to another directory\./u);
    assert.match(result.summary, /The same applies to: breaklint\.sarif, breaklint\.junit\.xml, breaklint\.md, evidence\./u);
    assert.deepEqual(tree(at.out), before, "a file without proof of ownership was touched");
    // Following the message is enough.
    for (const name of [...REPORTS, "evidence"]) rmSync(join(at.out, name), { recursive: true });
    assert.equal(run(at).status, 0);
  });

  it("keeps a user's own evidence/ or breaklint.md in the workspace root", BASH_GLOBSTAR_REQUIRED, () => {
    for (const own of ["evidence/scan.png", "breaklint.md"]) {
      const at = place();
      mkdirSync(join(at.workspace, dirname(own)), { recursive: true });
      writeFileSync(join(at.workspace, own), "mine");
      refused(run(at, { "output-dir": "." }), 2, new RegExp(`${own.split("/")[0]!.replace(".", "\\.")} already exists`, "u"));
      assert.equal(readFileSync(join(at.workspace, own), "utf8"), "mine");
    }
  });

  it("stops with exit 2 when a recorded file was changed or evidence/ holds another file", BASH_GLOBSTAR_REQUIRED, () => {
    for (const [path, message] of [
      ["breaklint.md", /breaklint\.md was changed after this Action wrote it/u],
      ["evidence/doc-page-001.png", /evidence\/doc-page-001\.png was changed after this Action wrote it/u],
      ["evidence/notes.txt", /evidence\/notes\.txt was not written by this Action/u],
      [MANIFEST_FILE, /\.breaklint-action-manifest\.json is not a record this Action can read/u],
    ] as const) {
      const at = place();
      assert.equal(run(at).status, 0);
      writeFileSync(join(at.out, path), "the user's own words");
      for (const pass of [1, 2]) {
        refused(run(at), 2, message);
        assert.equal(readFileSync(join(at.out, path), "utf8"), "the user's own words", `${path}, pass ${pass}`);
      }
    }
  });

  it("removes nothing outside its own names, whatever a record claims", BASH_GLOBSTAR_REQUIRED, () => {
    const digest = createHash("sha256").update("mine").digest("hex");
    for (const claimed of [
      "../outside.txt", "evidence/../../outside.txt", "keep.txt", "/etc/hosts", "evidence", "evidence/", "evidence//x", "evidence/./x",
      "breaklint.json/x", "breaklint.json.previous", "breaklint-previous/breaklint.json", "breaklint-previous/keep.txt.previous", "__proto__",
    ]) {
      const at = place();
      mkdirSync(at.out);
      for (const file of [join(at.workspace, "outside.txt"), join(at.out, "keep.txt"), join(at.out, "breaklint.json")]) writeFileSync(file, "mine");
      // One name this Action cannot have written spoils the record: its other entries prove nothing either.
      writeFileSync(join(at.out, MANIFEST_FILE), `{"format":"breaklint-action-manifest/1","files":{"breaklint.json":"${digest}",${JSON.stringify(claimed)}:"${digest}"}}`);
      const before = tree(at.out);
      refused(run(at), 2, /\.breaklint-action-manifest\.json is not a record this Action can read/u);
      assert.deepEqual(tree(at.out), before, claimed);
      assert.equal(readFileSync(join(at.workspace, "outside.txt"), "utf8"), "mine", claimed);
    }
  });

  it("reads no ownership out of a malformed record", BASH_GLOBSTAR_REQUIRED, () => {
    const digest = createHash("sha256").update("mine").digest("hex");
    const format = "breaklint-action-manifest/1";
    for (const record of [
      { format }, { format, files: 42 }, { format, files: null }, { format, files: "breaklint.json" }, { format, files: [] }, { format, files: [digest] },
      { format, files: { "breaklint.json": 42 } }, { format, files: { "breaklint.json": digest.slice(1) } },
      { format, files: { "breaklint.json": digest.toUpperCase() } }, { format, files: { "breaklint.json": digest, "breaklint.md": null } },
      { format, files: { "breaklint.json": digest }, more: true }, { format: "breaklint-action-manifest/2", files: {} }, [], null, 42,
    ]) {
      const at = place();
      mkdirSync(at.out);
      writeFileSync(join(at.out, "breaklint.json"), "mine");
      writeFileSync(join(at.out, MANIFEST_FILE), JSON.stringify(record));
      const before = tree(at.out);
      refused(run(at), 2, /\.breaklint-action-manifest\.json is not a record this Action can read/u);
      assert.deepEqual(tree(at.out), before, JSON.stringify(record));
    }
  });

  it("never follows a symlink out of output-dir", BASH_GLOBSTAR_REQUIRED, () => {
    for (const link of ["evidence", "evidence/sub", "evidence/doc-page-001.png", "breaklint.json", "breaklint.sarif"]) {
      const at = place();
      const outside = mkdtempSync(join(scratch, "outside-"));
      // The same bytes the record lists, so only the link itself speaks against removal.
      assert.equal(run(at).status, 0);
      const isDirectory = link === "evidence" || link === "evidence/sub";
      const target = isDirectory ? outside : join(outside, "file");
      if (link === "evidence") for (const [name, text] of Object.entries(tree(join(at.out, "evidence")))) writeFileSync(join(outside, name), text);
      else writeFileSync(join(outside, "file"), existsSync(join(at.out, link)) ? readFileSync(join(at.out, link)) : "mine");
      const before = tree(outside);
      rmSync(join(at.out, link), { recursive: true, force: true });
      symlinkSync(target, join(at.out, link));
      refused(run(at), 2, new RegExp(link.replaceAll(".", "\\."), "u"));
      assert.deepEqual(tree(outside), before, `${link}: a file outside output-dir was touched`);
      // A dangling link is in the way as well: writing through it would create the file outside.
      rmSync(outside, { recursive: true });
      refused(run(at), 2, new RegExp(link.replaceAll(".", "\\."), "u"));
      assert.equal(existsSync(outside), false);
    }
  });

  it("never writes through or over what appears at a report's name during the run", BASH_GLOBSTAR_REQUIRED, () => {
    // The real CLI writes the JSON of the last one: it replaces an existing file, so it must not see this one.
    for (const [name, env] of [...REPORTS.map((file) => [file, {}] as const), ["evidence/doc-page-002.png", {}], [REPORT_FILES.json, { FAKE_BEHAVIOUR: "demo" }]] as const) {
      for (const linked of [true, false]) {
        const at = place();
        const precious = join(mkdtempSync(join(scratch, "outside-")), "precious.txt");
        writeFileSync(precious, "precious");
        const result = run(at, {}, { ...env, FAKE_PLANT: name, ...(linked ? { FAKE_PLANT_TARGET: precious } : {}) });
        assert.equal(result.status, 3, `${name}: ${result.stdout}`);
        assert.equal(result.outputs.verdict, "infrastructure");
        for (const output of ["report-json", "sarif-file"]) assert.equal(result.outputs[output], undefined);
        assert.match(result.summary, new RegExp(`/out/${name.replaceAll(".", "\\.")} appeared while breaklint was running`, "u"));
        assert.equal(readFileSync(precious, "utf8"), "precious", `${name}: written through a link`);
        if (!linked) assert.equal(readFileSync(join(at.out, name), "utf8"), "planted", `${name}: overwritten`);
        // Not on record as this Action's own, so the next run does not delete it either.
        refused(run(at), 2, new RegExp(`${name.replaceAll(".", "\\.")} was not written by this Action`, "u"));
        assert.ok(lstatSync(join(at.out, name)));
      }
    }
  });

  it("writes no evidence through a link that appears at evidence/ during the run", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    const outside = mkdtempSync(join(scratch, "outside-"));
    const result = run(at, {}, { FAKE_PLANT: "evidence", FAKE_PLANT_TARGET: outside });
    assert.equal(result.status, 3, result.stdout);
    assert.match(result.summary, /\/out\/evidence appeared while breaklint was running/u);
    assert.deepEqual(tree(outside), {});
  });

  it("does not claim a file that another process put there during the run", BASH_GLOBSTAR_REQUIRED, () => {
    for (const name of ["breaklint.sarif", "breaklint.json", "evidence/notes.txt"]) {
      const at = place();
      const result = run(at, {}, { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "3", FAKE_PLANT: name });
      assert.equal(result.status, 3);
      assert.match(result.summary, /ended before it wrote a report/u, `${name}: taken for breaklint's own report`);
      refused(run(at), 2, new RegExp(`${name.replaceAll(".", "\\.")} was not written by this Action`, "u"));
      assert.equal(readFileSync(join(at.out, name), "utf8"), "planted");
    }
    // The same beside the evidence of a run that gets through.
    const at = place();
    assert.equal(run(at, {}, { FAKE_PLANT: "evidence/notes.txt" }).status, 0);
    refused(run(at), 2, /evidence\/notes\.txt was not written by this Action/u);
    assert.equal(readFileSync(join(at.out, "evidence", "notes.txt"), "utf8"), "planted");
  });

  it("leaves no staging directory behind, however the run ends, and says where breaklint wrote", BASH_GLOBSTAR_REQUIRED, () => {
    for (const [env, exit] of [
      [{}, 0],
      [{ FAKE_REPORT: reports.infrastructure, FAKE_EXIT: "3" }, 3],
      [{ FAKE_REPORT: reports["insufficient-coverage"], FAKE_EXIT: "4" }, 4],
      [{ FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "3" }, 3],
      [{ FAKE_BEHAVIOUR: "signal" }, 3],
      [{ FAKE_PLANT: "breaklint.json" }, 3],
    ] as const) {
      const result = run(place(), {}, env);
      const written = result.records[0]!.argv[result.records[0]!.argv.indexOf("--out") + 1]!;
      assert.equal(result.status, exit, result.stdout);
      assert.equal(existsSync(dirname(written)), false, `${JSON.stringify(env)}: ${dirname(written)} is still there`);
      assert.ok(result.stdout.includes(dirname(written)), "the log names a path of the staging directory without explaining it");
      for (const text of [result.summary, JSON.stringify(result.outputs)]) assert.ok(!text.includes(dirname(written)), "a path that no longer exists was published");
      if ("FAKE_REPORT" in env) assert.equal(readFileSync(result.outputs["report-json"]!, "utf8"), readFileSync(env.FAKE_REPORT, "utf8"));
    }
  });

  it("writes its record neither through nor over what appears at that name, and says so", BASH_GLOBSTAR_REQUIRED, () => {
    for (const linked of [true, false]) {
      const at = place();
      const precious = join(mkdtempSync(join(scratch, "outside-")), "precious.txt");
      writeFileSync(precious, "precious");
      const result = run(at, {}, { FAKE_PLANT: MANIFEST_FILE, ...(linked ? { FAKE_PLANT_TARGET: precious } : {}) });
      assert.equal(result.status, 0, "the verdict of a finished run stands");
      assert.match(result.stdout, /^::warning title=breaklint Action%3A no record of the files written::/mu);
      assert.equal(readFileSync(precious, "utf8"), "precious", "the record was written through a link");
      assert.equal(readFileSync(join(at.out, MANIFEST_FILE), "utf8"), linked ? "precious" : "planted");
    }
  });

  it("keeps a started run's own files in place, and does not call them another run's", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    const noJson = join(at.runnerTemp, "no.json");
    writeFileSync(noJson, "not JSON");
    const result = run(at, {}, { FAKE_REPORT: noJson });
    assert.equal(result.status, 3);
    assert.match(result.summary, /wrote a report that is not JSON/u);
    assert.doesNotMatch(result.stdout, /not from this run|of an earlier run/u);
    assert.equal(readFileSync(join(at.out, "breaklint.json"), "utf8"), "not JSON");
    assert.equal(existsSync(join(at.out, PREVIOUS_DIR)), false);
  });

  it("refuses a document or config that lies where it writes, instead of leaving it unchecked", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    mkdirSync(join(at.workspace, "docs"));
    mkdirSync(join(at.workspace, "evidence"));
    writeFileSync(join(at.workspace, "docs", "good.html"), "<p>good</p>");
    writeFileSync(join(at.workspace, "evidence", "doc.html"), "<p>unchecked until 0.12.0</p>");
    refused(run(at, { paths: "*/*.html", "output-dir": "." }), 2, /the document 'evidence\/doc\.html' is in the way: this Action replaces \S+\/evidence on every run/u);
    // Named through a symlinked directory.
    symlinkSync(join(at.workspace, "evidence"), join(at.workspace, "alias"));
    refused(run(at, { paths: "alias/doc.html", "output-dir": "." }), 2, /the document 'alias\/doc\.html' is in the way/u);
    assert.equal(readFileSync(join(at.workspace, "evidence", "doc.html"), "utf8"), "<p>unchecked until 0.12.0</p>");

    const configured = place();
    writeFileSync(join(configured.workspace, "breaklint.json"), "{}");
    refused(run(configured, { "output-dir": ".", config: "breaklint.json" }), 2, /the config 'breaklint\.json' is in the way/u);
    assert.equal(readFileSync(join(configured.workspace, "breaklint.json"), "utf8"), "{}");
    // The website's folder: its files would be gone before breaklint looks for them.
    const site = place();
    mkdirSync(join(site.workspace, "evidence", "site"), { recursive: true });
    refused(run(site, { "output-dir": ".", root: "evidence/site" }), 2, /the root 'evidence\/site' is in the way/u);
    assert.equal(existsSync(join(site.workspace, "evidence", "site")), true);
    // `link/..` is real/ to the file system, and the workspace to a program that folds the path first.
    const folded = place();
    mkdirSync(join(folded.workspace, "real", "sub"), { recursive: true });
    symlinkSync("real/sub", join(folded.workspace, "link"));
    for (const dir of [".", "real"]) writeFileSync(join(folded.workspace, dir, "breaklint.json"), "{}");
    for (const out of [".", "real"]) {
      refused(run(folded, { "output-dir": out, config: "link/../breaklint.json" }), 2, /the config 'link\/\.\.\/breaklint\.json' is in the way/u);
    }
    // The config breaklint would find by itself, kept in evidence/ behind a link.
    const discovered = place();
    mkdirSync(join(discovered.workspace, "evidence"));
    writeFileSync(join(discovered.workspace, "evidence", "cfg.json"), "{}");
    symlinkSync("evidence/cfg.json", join(discovered.workspace, "breaklint.config.json"));
    refused(run(discovered, { "output-dir": "." }), 2, /evidence already exists/u);
    assert.equal(readFileSync(join(discovered.workspace, "evidence", "cfg.json"), "utf8"), "{}");
  });

  it("leaves a path at which nothing exists to breaklint's own message", BASH_GLOBSTAR_REQUIRED, () => {
    const env = { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "2", FAKE_EVIDENCE: "" };
    for (const inputs of [{ paths: "evidence/*.html" }, { paths: "breaklint.md/x.html" }, { config: "evidence/cfg.json" }]) {
      const result = run(place(), { "output-dir": ".", ...inputs }, env);
      assert.equal(result.status, 2);
      assert.equal(result.records.length, 1, `breaklint was not asked: ${result.stdout}`);
      assert.equal(result.outputs.verdict, "usage");
      assert.doesNotMatch(result.stdout, /in the way/u);
    }
    // A dangling link is something: breaklint's output would be written where it points from.
    const dangling = place();
    symlinkSync("nowhere.html", join(dangling.workspace, "breaklint.md"));
    refused(run(dangling, { "output-dir": ".", paths: "breaklint.md" }), 2, /the document 'breaklint\.md' is in the way/u);
  });

  /** An earlier run with its record, built by hand: usable where bash cannot expand paths. */
  function earlier(out: string): Record<string, string> {
    leftovers(out);
    const files = Object.fromEntries([...REPORTS, "evidence/old.png"].map((path) => [path, createHash("sha256").update("stale").digest("hex")]));
    writeFileSync(join(out, MANIFEST_FILE), JSON.stringify({ format: "breaklint-action-manifest/1", files }));
    return files;
  }

  it("moves an earlier run's files aside when it fails before breaklint starts, and deletes none", () => {
    for (const [inputs, env, exit] of [
      [{ "chrome-path": "/no/such/chrome" }, {}, 2],
      [{}, { BREAKLINT_CHROME: "/no/such/chrome" }, 3],
      [{ "use-project-install": "false" }, { FAKE_NPM: "fail" }, 3],
      // Refused inputs: output-dir is still readable, so its old report must not pass for new.
      [{ "fail-on-exit": "1" }, {}, 2],
    ] as const) {
      const at = place();
      const files = earlier(at.out);
      writeFileSync(join(at.out, "keep.txt"), "not ours");
      refused(run(at, inputs, env), exit, /The files of an earlier run were moved to \S+\/out\/breaklint-previous\./u);
      const after = tree(at.out);
      delete after[MANIFEST_FILE];
      assert.deepEqual(Object.keys(after).sort(), [
        "keep.txt", `${PREVIOUS_DIR}/`, `${PREVIOUS_DIR}/evidence/`, ...Object.keys(files).map((path) => `${PREVIOUS_DIR}/${path}.previous`),
      ].sort());
      // A later `always()` step that searches output-dir must not find a report by its extension.
      assert.deepEqual(Object.keys(after).filter((path) => /\.(?:json|sarif|xml|md|png|pdf)$/u.test(path)), []);
      // A second failure has nothing left to move and loses nothing.
      assert.equal(run(at, inputs, env).status, exit);
      const again = tree(at.out);
      delete again[MANIFEST_FILE];
      assert.deepEqual(again, after);
    }
  });

  it("keeps the failure and the note about earlier files apart", () => {
    const moved = place();
    earlier(moved.out);
    const result = run(moved, { "chrome-path": "/nope" });
    // `%0A` is the runner's line break inside an annotation.
    assert.match(result.stdout, /names no file: \/nope%0AThe files of an earlier run were moved to \S+\/out\/breaklint-previous\.$/mu);
    assert.match(result.summary, /names no file: \/nope\nThe files of an earlier run were moved to /u);
    const left = place();
    leftovers(left.out);
    assert.match(run(left, { "chrome-path": "/nope" }).summary, /names no file: \/nope\nThese files in \S+\/out are not from this run: /u);
    // Without a note nothing is appended.
    assert.match(run(place(), { "chrome-path": "/nope" }).stdout, /names no file: \/nope$/mu);
  });

  it("moves nothing through a symlink or over a file that is already there", () => {
    const linked = place();
    earlier(linked.out);
    const outside = mkdtempSync(join(scratch, "outside-"));
    symlinkSync(outside, join(linked.out, PREVIOUS_DIR));
    refused(run(linked, { "chrome-path": "/no/such/chrome" }), 2, /are not from this run: breaklint\.json, /u);
    assert.deepEqual(tree(outside), {}, "a file was moved out of output-dir");
    assert.equal(readFileSync(join(linked.out, "breaklint.json"), "utf8"), "stale");

    const taken = place();
    earlier(taken.out);
    mkdirSync(join(taken.out, PREVIOUS_DIR));
    writeFileSync(join(taken.out, PREVIOUS_DIR, "breaklint.json.previous"), "mine");
    refused(run(taken, { "chrome-path": "/no/such/chrome" }), 2, /are not from this run: breaklint\.json\./u);
    assert.equal(readFileSync(join(taken.out, PREVIOUS_DIR, "breaklint.json.previous"), "utf8"), "mine");
    assert.equal(readFileSync(join(taken.out, "breaklint.json"), "utf8"), "stale");
  });

  /** Runs `code` inside the runner when it reads the file ending in `suffix` for the nth time: another process between two of its steps. */
  function meanwhile(suffix: string, nth: number, code: string): Record<string, string> {
    const file = join(mkdtempSync(join(scratch, "race-")), "race.cjs");
    writeFileSync(file, `
const fs = require("node:fs");
const { readFileSync, renameSync, writeFileSync } = fs;
let left = ${nth};
fs.readFileSync = (path, ...rest) => {
  const bytes = readFileSync(path, ...rest);
  if (String(path).endsWith(${JSON.stringify(suffix)}) && --left === 0) { ${code} }
  return bytes;
};
require("node:module").syncBuiltinESMExports();
`);
    return { NODE_OPTIONS: `--require=${file}` };
  }

  /** Code for `meanwhile()`: an editor's save, which puts a new file in the place of the old one. */
  function save(path: string): string {
    return `writeFileSync(${JSON.stringify(`${path}~`)}, "my words"); renameSync(${JSON.stringify(`${path}~`)}, ${JSON.stringify(path)});`;
  }

  it("deletes no file that was replaced or changed after it was inspected", BASH_GLOBSTAR_REQUIRED, () => {
    for (const change of [
      save,
      (path: string) => `writeFileSync(${JSON.stringify(path)}, "my words");`,
      // The same file and the same length: only the time of the change tells.
      (path: string) => `writeFileSync(${JSON.stringify(path)}, "my words".padEnd(fs.statSync(${JSON.stringify(path)}).size));`,
    ]) {
      const at = place();
      assert.equal(run(at).status, 0);
      const target = join(at.out, "breaklint.json");
      // evidence/ is hashed after breaklint.json, and only then is anything deleted.
      refused(run(at, {}, meanwhile("evidence/doc-page-002.png", 1, change(target))), 2,
        /breaklint\.json was changed while the Action was clearing earlier reports, so it was left alone/u);
      assert.equal(readFileSync(target, "utf8").trimEnd(), "my words");
      refused(run(at), 2, /breaklint\.json was changed after this Action wrote it/u);
      assert.equal(readFileSync(target, "utf8").trimEnd(), "my words");
    }
  });

  it("deletes no file whose change only its change time tells, and none through a link that replaced evidence/", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    assert.equal(run(at).status, 0);
    const target = join(at.out, "breaklint.json");
    // A whole second, so that the race can set exactly the same modification time again.
    utimesSync(target, 1_700_000_000, 1_700_000_000);
    const sameLengthAndTime = `const size = fs.statSync(${JSON.stringify(target)}).size; writeFileSync(${JSON.stringify(target)}, "my words".padEnd(size)); fs.utimesSync(${JSON.stringify(target)}, 1700000000, 1700000000);`;
    refused(run(at, {}, meanwhile("evidence/doc-page-002.png", 1, sameLengthAndTime)), 2, /breaklint\.json was changed while the Action was clearing/u);
    assert.equal(readFileSync(target, "utf8").trimEnd(), "my words");

    const linked = place();
    assert.equal(run(linked).status, 0);
    const evidence = join(linked.out, "evidence");
    const kept = join(linked.workspace, "kept");
    const swap = `renameSync(${JSON.stringify(evidence)}, ${JSON.stringify(kept)}); fs.symlinkSync(${JSON.stringify(kept)}, ${JSON.stringify(evidence)});`;
    refused(run(linked, {}, meanwhile("evidence/doc-page-002.png", 1, swap)), 2, /evidence\/doc-page-001\.png was changed while the Action was clearing/u);
    assert.deepEqual(readdirSync(kept).sort(), ["doc-page-001.png", "doc-page-002.png"], "files outside output-dir were deleted through the link");
  });

  it("deletes nothing through a link that replaced output-dir, and moves nothing through one that replaced breaklint-previous/", BASH_GLOBSTAR_REQUIRED, () => {
    const swap = (path: string, kept: string) =>
      `renameSync(${JSON.stringify(path)}, ${JSON.stringify(kept)}); fs.symlinkSync(${JSON.stringify(kept)}, ${JSON.stringify(path)});`;
    for (const inputs of [{}, { "chrome-path": "/no/such/chrome" }]) {
      const at = place();
      assert.equal(run(at).status, 0);
      const before = tree(at.out);
      const kept = join(at.workspace, "kept");
      const result = run(at, inputs, meanwhile("evidence/doc-page-002.png", 1, swap(at.out, kept)));
      assert.equal(result.status, 2, result.stdout);
      const after = tree(kept);
      for (const path of Object.keys(before)) assert.equal(after[path], before[path], `${path} was changed or deleted through the link`);
    }

    const at = place();
    assert.equal(run(at).status, 0);
    const outside = join(at.workspace, "outside");
    // breaklint.json is read a second time for its copy, when its place was already found free.
    const result = run(at, { "chrome-path": "/no/such/chrome" }, meanwhile("/out/breaklint.json", 2, swap(join(at.out, PREVIOUS_DIR), outside)));
    refused(result, 2, /are not from this run: [^:]*breaklint\.json/u);
    assert.deepEqual(Object.keys(tree(outside)).filter((path) => !path.endsWith("/")), [], "a file was written outside output-dir");
    assert.ok(existsSync(join(at.out, "breaklint.json")), "the original was deleted");
  });

  it("moves no file aside that was replaced after it was inspected, and records only what it moved", () => {
    const at = place();
    earlier(at.out);
    const target = join(at.out, "breaklint.json");
    refused(run(at, { "chrome-path": "/no/such/chrome" }, meanwhile("evidence/old.png", 1, save(target))), 2, /are not from this run: breaklint\.json\./u);
    assert.equal(readFileSync(target, "utf8"), "my words");
    assert.equal(existsSync(join(at.out, PREVIOUS_DIR, "breaklint.json.previous")), false);
    const manifest = JSON.parse(readFileSync(join(at.out, MANIFEST_FILE), "utf8")) as { files: Record<string, string> };
    assert.equal(manifest.files[`${PREVIOUS_DIR}/breaklint.json.previous`], undefined);
    assert.ok(manifest.files[`${PREVIOUS_DIR}/breaklint.sarif.previous`]);

    // Replaced later still: its bytes are already read for the copy, only the deletion is left.
    const late = place();
    earlier(late.out);
    const saved = join(late.out, "breaklint.json");
    refused(run(late, { "chrome-path": "/no/such/chrome" }, meanwhile("/out/breaklint.json", 2, save(saved))), 2, /are not from this run: breaklint\.json\./u);
    assert.equal(existsSync(saved) && readFileSync(saved, "utf8"), "my words", "the user's file was deleted");
  });

  it("neither overwrites nor deletes a record that was replaced after it was read", BASH_GLOBSTAR_REQUIRED, () => {
    for (const [inputs, message] of [
      [{ "chrome-path": "/no/such/chrome" }, /breaklint-action-manifest\.json was changed by another process/u],
      [{}, /breaklint-action-manifest\.json was changed while the Action was clearing earlier reports, so it was left alone/u],
    ] as const) {
      const at = place();
      earlier(at.out);
      const record = join(at.out, MANIFEST_FILE);
      // The reports are hashed after the record is read, and before anything is moved or deleted.
      refused(run(at, inputs, meanwhile("/out/breaklint.json", 1, save(record))), 2, message);
      assert.equal(existsSync(record) && readFileSync(record, "utf8"), "my words", "the new file was lost");
    }
  });

  it("keeps a file private that breaklint wrote for its owner only", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    const mode = (path: string) => (lstatSync(join(at.out, path)).mode & 0o777).toString(8);
    assert.equal(run(at, {}, { FAKE_EVIDENCE: "doc-checked.pdf" }).status, 0);
    assert.equal(mode("evidence/doc-checked.pdf"), "600", "published for others to read");
    assert.equal(run(at, { "chrome-path": "/no/such/chrome" }).status, 2);
    assert.equal(mode(`${PREVIOUS_DIR}/evidence/doc-checked.pdf.previous`), "600", "moved aside for others to read");
  });

  it("never records a backup that was already there as its own, even one with the same bytes", BASH_GLOBSTAR_REQUIRED, () => {
    const copy = join(PREVIOUS_DIR, "breaklint.json.previous");
    const failing = { "chrome-path": "/no/such/chrome" };
    for (const during of [false, true]) {
      const at = place();
      assert.equal(run(at).status, 0);
      const bytes = readFileSync(join(at.out, "breaklint.json"), "utf8");
      mkdirSync(join(at.out, PREVIOUS_DIR));
      // Kept by the user before the failure, or put there while the files are being moved.
      if (!during) writeFileSync(join(at.out, copy), bytes);
      const env = during ? meanwhile("/out/breaklint.json", 2, `writeFileSync(${JSON.stringify(join(at.out, copy))}, bytes);`) : {};
      refused(run(at, failing, env), 2, /are not from this run: breaklint\.json\./u);
      const manifest = JSON.parse(readFileSync(join(at.out, MANIFEST_FILE), "utf8")) as { files: Record<string, string> };
      assert.equal(manifest.files[copy], undefined, "the user's backup is on record as the Action's");
      assert.equal(run(at).status, 0);
      assert.equal(readFileSync(join(at.out, copy), "utf8"), bytes, "the next run deleted the user's backup");
    }
  });

  it("keeps a true record when it is killed while it moves files aside", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    assert.equal(run(at).status, 0);
    const copy = join(at.out, PREVIOUS_DIR, "breaklint.json.previous");
    const bytes = readFileSync(join(at.out, "breaklint.json"), "utf8");
    mkdirSync(dirname(copy));
    writeFileSync(copy, bytes);
    const killed = run(at, { "chrome-path": "/no/such/chrome" }, meanwhile("/out/breaklint.junit.xml", 2, 'process.kill(process.pid, "SIGKILL");'));
    assert.equal(killed.status, null);
    const moved = join(at.out, PREVIOUS_DIR, "breaklint.sarif.previous");
    assert.ok(existsSync(moved), "the run was killed before it moved anything");
    // The next run removes what was moved and what was not, and keeps the user's own backup.
    assert.equal(run(at).status, 0);
    assert.equal(existsSync(moved), false);
    assert.equal(readFileSync(copy, "utf8"), bytes, "the user's backup was deleted");
  });

  it("claims no place it was killed before it filled", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    assert.equal(run(at).status, 0);
    const bytes = readFileSync(join(at.out, "breaklint.json"), "utf8");
    const killed = run(at, { "chrome-path": "/no/such/chrome" }, meanwhile("/out/breaklint.json", 2, 'process.kill(process.pid, "SIGKILL");'));
    assert.equal(killed.status, null);
    const copy = join(at.out, PREVIOUS_DIR, "breaklint.json.previous");
    assert.equal(existsSync(copy), false, "the run was killed too late for this test");
    writeFileSync(copy, bytes);
    assert.equal(run(at).status, 0);
    assert.equal(readFileSync(copy, "utf8"), bytes, "the backup the user made was deleted");
  });

  it("moves the other files aside when one name is too long for its new place", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    // 250 bytes, which a file system takes; with `.previous` it is 259, which it does not.
    const long = `${"x".repeat(246)}.png`;
    assert.equal(run(at, {}, { FAKE_EVIDENCE: `${long},short.png` }).status, 0);
    refused(run(at, { "chrome-path": "/no/such/chrome" }), 2, /are not from this run: evidence\/x+\.png\./u);
    assert.ok(existsSync(join(at.out, "evidence", long)));
    for (const moved of ["breaklint.json", "evidence/short.png"]) {
      assert.ok(existsSync(join(at.out, PREVIOUS_DIR, `${moved}.previous`)), `${moved} was not moved`);
    }
    assert.equal(run(at).status, 0);
  });

  it("leaves no cut report when writing it fails, and does not get stuck on it", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    const file = join(mkdtempSync(join(scratch, "full-")), "full.cjs");
    writeFileSync(file, `
const fs = require("node:fs");
const { openSync, writeFileSync, writeSync } = fs;
let sarif = null;
fs.openSync = (path, ...rest) => { const fd = openSync(path, ...rest); if (String(path).endsWith("/out/breaklint.sarif")) sarif = fd; return fd; };
fs.writeFileSync = (to, ...rest) => {
  if (to !== sarif) return writeFileSync(to, ...rest);
  sarif = null;
  writeSync(to, "{");
  throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
};
require("node:module").syncBuiltinESMExports();
`);
    const result = run(at, {}, { NODE_OPTIONS: `--require=${file}` });
    assert.equal(result.status, 3, result.stdout);
    assert.match(result.summary, /ENOSPC/u);
    assert.equal(existsSync(join(at.out, "breaklint.sarif")), false);
    assert.equal(run(at).status, 0);
  });

  it("clears what a failed run moved aside once a run gets through", BASH_GLOBSTAR_REQUIRED, () => {
    const at = place();
    assert.equal(run(at).status, 0);
    assert.equal(run(at, { "chrome-path": "/no/such/chrome" }).status, 2);
    writeFileSync(join(at.out, PREVIOUS_DIR, "mine.txt"), "mine");
    assert.equal(run(at).status, 0);
    assert.deepEqual(Object.keys(tree(at.out)).filter((path) => path.startsWith(PREVIOUS_DIR)).sort(), [`${PREVIOUS_DIR}/`, `${PREVIOUS_DIR}/mine.txt`]);
  });

  it("names leftovers it may not move when the setup fails, and leaves them", () => {
    const at = place();
    leftovers(at.out);
    const before = tree(at.out);
    refused(run(at, {}, { BREAKLINT_CHROME: "/no/such/chrome" }), 3,
      /These files in \S+\/out are not from this run: breaklint\.json, breaklint\.sarif, breaklint\.junit\.xml, breaklint\.md, evidence\./u);
    assert.deepEqual(tree(at.out), before);
  });
});

describe("no input becomes a command, an option or a workflow command", () => {
  it("expands paths as bash globs and nothing else", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    for (const file of ["docs/a.html", "docs/B.html", "docs/sub/b.html", "docs/sub/deeper/c.html", "docs/.hidden.html", "docs/with space.html"]) {
      mkdirSync(dirname(join(workspace, file)), { recursive: true });
      writeFileSync(join(workspace, file), "<p>x</p>");
    }
    const run = runAction({
      workspace,
      inputs: { paths: "docs/**/*.html\n  docs/a.html  \n\n./docs/a.html\nnope/*.html\ndocs/{a,b}.html" },
      env: { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "2" },
    });
    const argv = run.records[0]!.argv;
    const paths = argv.slice(argv.indexOf(argv.find((a) => a.endsWith("evidence"))!) + 1);
    assert.deepEqual(paths, [
      // byte order (LC_ALL=C), no dotfiles, the space kept, `**` across directories
      "docs/B.html", "docs/a.html", "docs/sub/b.html", "docs/sub/deeper/c.html", "docs/with space.html",
      // unmatched and brace patterns stay literal, as in bash; both spellings of a.html again are gone
      "nope/*.html", "docs/{a,b}.html",
    ]);
    assert.equal(run.records[0]!.cwd, workspace);
  });

  it("checks two documents when '..' follows a symlink, and one document once", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    mkdirSync(join(workspace, "real", "sub"), { recursive: true });
    writeFileSync(join(workspace, "x.html"), "<p>top</p>");
    writeFileSync(join(workspace, "real", "x.html"), "<p>real</p>");
    symlinkSync("real/sub", join(workspace, "link"));
    symlinkSync("x.html", join(workspace, "alias.html"));
    // breaklint before 0.13.0 folds `..` lexically when it renders: handed `link/../x.html`, it
    // would check the top x.html twice. It gets the real location instead.
    assert.deepEqual(expandPatterns(["x.html", "link/../x.html", "real/x.html", "real/../x.html"], workspace), ["x.html", "real/x.html"]);
    assert.deepEqual(expandPatterns([`${workspace}/link/../x.html`], workspace), [join(workspace, "real", "x.html")]);
    // A symlinked document is refused by breaklint with exit 3; dropping it would hide that.
    assert.deepEqual(expandPatterns(["x.html", "alias.html"], workspace), ["x.html", "alias.html"]);
    // The missing directory stays in the path, so breaklint reports the input as not found.
    assert.deepEqual(expandPatterns(["x.html", "gone/../x.html"], workspace), ["x.html", "gone/../x.html"]);
  });

  it("keeps shell syntax, leading dashes and unknown inputs inert", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    const hostile = [
      "$(touch PWNED-subst).html",
      "`touch PWNED-backtick`.html",
      "x.html; touch PWNED-semicolon",
      "x.html && touch PWNED-and",
      "--demo",
      "--allow-network",
      "-x.html",
    ];
    const run = runAction({
      workspace,
      inputs: { paths: hostile.join("\n"), "allow-network": "--demo\n$(touch PWNED-origin)", config: "$(touch PWNED-config)", root: "$(touch PWNED-root)" },
      env: { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "2" },
    });
    assert.equal(run.status, 2);
    for (const name of ["PWNED-subst", "PWNED-backtick", "PWNED-semicolon", "PWNED-and", "PWNED-origin", "PWNED-config", "PWNED-root"]) {
      assert.equal(existsSync(join(workspace, name)), false, `${name}: an input was executed`);
    }
    const argv = run.records[0]!.argv;
    for (const literal of ["$(touch PWNED-subst).html", "`touch PWNED-backtick`.html", "x.html; touch PWNED-semicolon", "./--demo", "./--allow-network", "./-x.html"]) {
      assert.ok(argv.includes(literal), `${literal} did not reach breaklint as one literal path: ${JSON.stringify(argv)}`);
    }
    // `--demo` appears only as the value of `--allow-network` (which breaklint rejects as an
    // origin), never as an option of its own.
    const demo = argv.flatMap((arg, index) => (arg === "--demo" ? [index] : []));
    assert.deepEqual(demo.map((index) => argv[index - 1]), ["--allow-network"], "a value turned into breaklint's --demo option");
    // Origins and the config path are values of their own flags, one argv element each.
    assert.deepEqual(argv.slice(argv.indexOf("--config"), argv.indexOf("--config") + 2), ["--config", "$(touch PWNED-config)"]);
    assert.deepEqual(argv.slice(argv.indexOf("--root"), argv.indexOf("--root") + 2), ["--root", "$(touch PWNED-root)"]);
    assert.equal(argv.filter((a) => a === "--allow-network").length, 2);
    assert.equal(guardPath("-a.html"), "./-a.html");
    assert.equal(guardPath("a-.html"), "a-.html");

    for (const inputs of [
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "doc.html", "extra-args": "--no-evidence-binding" }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "doc.html", "fail-on": "warn\n--demo" }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "doc.html\u0007" }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: 1 }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "doc.html", "fail-on": "warn --allow-network x" }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "doc.html", profile: "lenient" }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "doc.html", "use-project-install": "yes" }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "doc.html", annotations: "yes" }),
      JSON.stringify({ ...INPUT_DEFAULTS, paths: "" }),
      "not json",
      "",
    ]) {
      const refused = runAction({ inputs, env: { FAKE_BEHAVIOUR: "noreport", FAKE_EXIT: "0" } });
      assert.equal(refused.status, 2, `accepted: ${inputs}\n${refused.stdout}`);
      assert.equal(refused.records.length, 0, `breaklint was started for: ${inputs}`);
    }
  });

  it("resumes workflow commands even after output that ends without a newline", BASH_GLOBSTAR_REQUIRED, () => {
    // Without the newline before the resume marker, the marker would be glued to breaklint's
    // unterminated last line, the runner would never resume, and the Action's own ::error below
    // would be ignored with everything after it.
    const run = runAction({ inputs: { paths: "doc.html" }, env: { FAKE_BEHAVIOUR: "unterminated", FAKE_EXIT: "3" } });
    assert.equal(run.status, 3);
    const lines = run.stdout.split("\n");
    const open = lines.findIndex((line) => line.startsWith("::stop-commands::"));
    assert.ok(open >= 0);
    const token = lines[open]!.slice("::stop-commands::".length);
    const partial = lines.findIndex((line) => line.startsWith("fake breaklint: a last line with no newline"));
    assert.equal(lines[partial], "fake breaklint: a last line with no newline", "the resume marker was glued onto breaklint's last line");
    const resume = lines.indexOf(`::${token}::`);
    assert.ok(resume > partial, "command processing is never resumed");
    const error = lines.findIndex((line) => line.startsWith("::error title=breaklint%3A exit 3::"));
    assert.ok(error > resume, "the Action's own annotation is not in a region where the runner honours commands");
  });

  it("prints an unexpected failure's stack where the runner does not honour workflow commands", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    writeFileSync(join(workspace, "doc.html"), "<p>x</p>");
    fakePackage(workspace, PACKAGE.version, 'export function render() { throw new Error("\\n::error::forged by a stack"); }\n');
    const run = runAction({ workspace, inputs: { paths: "doc.html" }, env: { FAKE_REPORT: reports.clean, FAKE_EXIT: "0" } });
    assert.equal(run.status, 3, "an exception after breaklint ran must not pass the step");
    assert.equal(run.outputs.verdict, "infrastructure");
    const lines = run.stdout.split("\n");
    const forged = lines.indexOf("::error::forged by a stack");
    assert.ok(forged > 0, `the stack is not in the log:\n${run.stdout}${run.stderr}`);
    const open = lines.slice(0, forged).reverse().find((line) => line.startsWith("::stop-commands::"));
    assert.ok(open, "the stack was printed where workflow commands are honoured");
    const close = lines.indexOf(`::${open.slice("::stop-commands::".length)}::`, forged);
    assert.ok(close > forged);
  });

  it("prints breaklint's output where the runner does not honour workflow commands", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    writeFileSync(join(workspace, "doc.html"), "<p>x</p>");
    const run = runAction({
      workspace,
      inputs: { paths: "doc.html" },
      env: { FAKE_BEHAVIOUR: "commands", FAKE_REPORT: reports.clean, FAKE_EXIT: "0" },
    });
    assert.equal(run.status, 0);
    const lines = run.stdout.split("\n");
    const injected = lines.indexOf("::error::injected by a document");
    assert.ok(injected > 0, "the stand-in's output is missing");
    const open = lines.slice(0, injected).map((line, index) => ({ line, index })).reverse()
      .find(({ line }) => line.startsWith("::stop-commands::"));
    assert.ok(open, "breaklint's output was not preceded by ::stop-commands::");
    const token = open.line.slice("::stop-commands::".length);
    assert.match(token, /^[0-9a-f]{32}$/u);
    const close = lines.indexOf(`::${token}::`, injected);
    assert.ok(close > injected, "command processing was not resumed after breaklint's output, or before it");
    // The forged output did not win: the recorded exit code is the Action's.
    assert.equal(run.outputs["exit-code"], "0");
  });
});

/** Independent CLI runs have different UUIDs; keep every stable identity byte and all prose. */
function withoutFindingRunUuid(markdown: string): string {
  return markdown.replace(/^### [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=:\d+:[0-9a-f]{64} — )/gmu, "### <run>");
}

describe("the projections are breaklint's own, from one run", () => {
  it("Markdown comparison preserves fingerprint, index and every message and remedy byte", () => {
    const first = "00000000-0000-4000-8000-000000000001";
    const second = "00000000-0000-4000-8000-000000000002";
    const fingerprint = "a".repeat(64);
    const original = `### ${first}:0:${fingerprint} — layout/widow, page 2\n\nMessage: Keep this text.\nRemediation: Inspect this block.\n`;
    const anotherRun = original.replace(first, second);
    assert.equal(withoutFindingRunUuid(original), withoutFindingRunUuid(anotherRun));
    for (const changed of [
      anotherRun.replace(fingerprint, "b".repeat(64)),
      anotherRun.replace(":0:", ":1:"),
      anotherRun.replace("Keep this text.", "Changed text."),
      anotherRun.replace("Inspect this block.", "Changed remedy."),
    ]) assert.notEqual(withoutFindingRunUuid(original), withoutFindingRunUuid(changed));
    const nonHeading = `Remediation: ${first}:0:${fingerprint} — literal source text.`;
    assert.equal(withoutFindingRunUuid(nonHeading), nonHeading);
  });


  it("publishes SARIF, JUnit and Markdown equal to the CLI's own formats, and valid", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    const run = runAction({ workspace, inputs: { paths: "doc.html" }, env: { FAKE_BEHAVIOUR: "demo" } });
    assert.equal(run.status, 1, `${run.stdout}${run.stderr}`);
    assert.equal(run.outputs["exit-code"], "1");
    assert.equal(run.outputs.verdict, "findings");
    const own = (format: string): string => {
      const out = join(scratch, `demo-${format}-${Date.now()}`);
      const cli = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--demo", "--format", format, "--out", out], { cwd: ROOT, encoding: "utf8" });
      assert.equal(cli.status, 1, cli.stderr);
      return readFileSync(out, "utf8");
    };
    const sarif = readFileSync(run.outputs["sarif-file"]!, "utf8");
    assert.deepEqual(sarifProblems(JSON.parse(sarif)), []);
    assert.equal(sarif, own("sarif"), "the Action's SARIF differs from `breaklint --format sarif`");
    const junit = readFileSync(run.outputs["junit-file"]!, "utf8");
    assert.deepEqual(junitProblems(junit), []);
    const untimed = (xml: string) => xml.replace(/ time="[\d.]+"/u, "");
    assert.equal(untimed(junit), untimed(own("junit")), "the Action's JUnit differs from `breaklint --format junit`");
    const markdown = readFileSync(run.outputs["markdown-file"]!, "utf8");
    assert.deepEqual(markdownProblems(markdown, "findings"), []);
    assert.equal(withoutFindingRunUuid(markdown), withoutFindingRunUuid(own("markdown")), "the Action's Markdown differs from `breaklint --format markdown`");
    assert.ok(run.summary.startsWith(markdown.trimEnd()), "the step summary does not open with the report");
    assert.match(run.summary, /breaklint exit \*\*1\*\* \(at least one non-experimental finding reached the threshold\) — this step fails on exits 1, 2, 3, 4\./u);
    assert.match(run.stdout, /verdict: findings/u, "the console projection is not in the log");
    const report = JSON.parse(readFileSync(run.outputs["report-json"]!, "utf8")) as {
      exitCode: number; runId: string; findings: { runFindingId: string; fingerprint: string }[];
    };
    assert.equal(report.exitCode, 1);
    const headingIds = [...markdown.matchAll(/^### ([0-9a-f-]{36}:\d+:[0-9a-f]{64}) — /gmu)].map(match => match[1]);
    // Markdown lists gating findings first, so compare the identities, not the order.
    assert.deepEqual([...headingIds].sort(), report.findings.map(finding => finding.runFindingId).sort(), "Action Markdown IDs must match its own canonical JSON");
    for (const [index, finding] of report.findings.entries()) {
      assert.equal(finding.runFindingId, `${report.runId}:${index}:${finding.fingerprint}`);
    }
  });

  it("writes the complete Markdown to markdown-file and the capped one to the step summary", BASH_GLOBSTAR_REQUIRED, async () => {
    const report = bookSizedReport({ warnings: 1120 });
    for (const finding of report.findings) finding.message = `${finding.message} ${"long measured explanation ".repeat(6)}`;
    const file = join(scratch, "book-sized.json");
    writeFileSync(file, JSON.stringify(report));
    const workspace = mkdtempSync(join(scratch, "ws-"));
    writeFileSync(join(workspace, "doc.html"), "<!doctype html><p>x</p>");
    // Every real 0.12 install exports formatReport, so that is the path this file must survive.
    const installed = fakePackage(workspace, PACKAGE.version, undefined, true);
    assert.equal((await loadReporters(installed)).source, "public", "the fake install does not take the public path");
    const run = runAction({ workspace, inputs: { paths: "doc.html" }, env: { FAKE_REPORT: file, FAKE_EXIT: String(report.exitCode) } });
    assert.equal(run.outputs["exit-code"], String(report.exitCode), `${run.stdout}${run.stderr}`);
    const markdown = readFileSync(run.outputs["markdown-file"]!, "utf8");
    // Measured before: the file was the capped projection, so `markdown-file` ("uncut") was not;
    // then again through formatReport, which dropped the option.
    assert.ok(markdown.length > MARKDOWN_MAX_CHARS, `markdown-file has ${markdown.length} characters`);
    assert.doesNotMatch(markdown, /Truncated/u);
    assert.equal(markdown, sourceRender(report, "markdown", { uncapped: true }));
    assert.deepEqual(markdownProblems(markdown, report.runVerdict), []);
    const capped = sourceRender(report, "markdown");
    assert.ok(capped.length <= MARKDOWN_MAX_CHARS);
    assert.ok(run.summary.startsWith(capped.trimEnd()), "the step summary is the capped projection");
    assert.match(run.summary, /^> \*\*Truncated:\*\* this Markdown is capped at 60000 characters/mu);
  });

  it("names every file in its outputs and hands breaklint the files it was asked to write", BASH_GLOBSTAR_REQUIRED, () => {
    const run = withReport("clean", 0, { "fail-on": "warn", profile: "strict", config: "cfg.json", root: "_site", "allow-network": "https://fonts.example" });
    assert.equal(run.status, 0);
    const argv = run.records[0]!.argv;
    const outputDir = run.outputs["output-dir"]!;
    assert.equal(outputDir, join(run.runnerTemp, "breaklint-report"));
    // breaklint writes into a directory only this run knows; what it wrote is then placed in output-dir.
    const staging = dirname(argv[4]!);
    assert.deepEqual(argv.slice(1, 7), ["--format", "json", "--out", join(staging, "breaklint.json"), "--out-dir", join(staging, "evidence")]);
    assert.equal(dirname(staging), run.runnerTemp);
    assert.notEqual(staging, outputDir);
    assert.deepEqual(argv.slice(7, -1), ["--fail-on", "warn", "--profile", "strict", "--config", "cfg.json", "--root", "_site", "--allow-network", "https://fonts.example"]);
    for (const [output, name] of [["report-json", "json"], ["sarif-file", "sarif"], ["junit-file", "junit"], ["markdown-file", "markdown"]] as const) {
      assert.equal(run.outputs[output], join(outputDir, REPORT_FILES[name]));
      assert.ok(existsSync(run.outputs[output]!), `${output} does not exist`);
    }
    assert.equal(run.outputs["breaklint-version"], PACKAGE.version);
    assert.equal(run.records[0]!.chrome, process.execPath);
  });
});

describe("the reporter the Action loads from an installed package", () => {
  /*
   * From 0.12.0 the runner projects through the package's public `formatReport` export, found via
   * the installed package.json's own `exports["."]`; installs without it (a project install of an
   * older version) still go through REPORTER_MODULE, a module the package does not export. Only
   * the CI job exercised either path until this test: it builds src/ exactly as `npm run build`
   * does, into a scratch package root inside the repository (so the build resolves this checkout's
   * node_modules), and loads it through the runner's own loadReporters(), once with this
   * repository's package.json (public path) and once with an exports map that has no "." entry
   * (legacy path). Removing the export, moving src/report/index.ts, changing REPORTER_MODULE, or
   * changing the (report, format, { colour }) contract turns it red.
   */
  it("uses the public formatReport export of a fresh build, and the reporter module without it", async () => {
    const build = JSON.parse(readFileSync(join(ROOT, "tsconfig.build.json"), "utf8")) as { compilerOptions: { outDir: string } };
    assert.equal(build.compilerOptions.outDir, "dist");
    assert.ok(REPORTER_MODULE.startsWith("dist/"), "the reporter module is outside the built directory");
    assert.ok(PACKAGE.files.includes("dist/"), "dist/ is not in the npm package");
    mkdirSync(join(ROOT, ".tmp"), { recursive: true });
    const packageRoot = mkdtempSync(join(ROOT, ".tmp", "action-reporter-build-"));
    try {
      const tsc = spawnSync(process.execPath, [join(ROOT, "node_modules/typescript/bin/tsc"), "-p", join(ROOT, "tsconfig.build.json"), "--outDir", join(packageRoot, "dist")], { cwd: ROOT, encoding: "utf8" });
      assert.equal(tsc.status, 0, `the build failed:\n${tsc.stdout}${tsc.stderr}`);
      assert.ok(existsSync(join(packageRoot, REPORTER_MODULE)), `a fresh build has no ${REPORTER_MODULE}`);
      const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as Record<string, unknown>;
      for (const [arm, exportsMap, expectedSource] of [
        ["public", manifest.exports, "public"],
        ["legacy", { "./package.json": "./package.json" }, "legacy"],
      ] as const) {
        writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ ...manifest, exports: exportsMap }));
        const reporters = await loadReporters(packageRoot);
        assert.equal(reporters.source, expectedSource, `${arm}: the runner loaded the ${reporters.source} reporter`);
        for (const [state, report] of Object.entries(canonicalReportStates())) {
          for (const format of ["sarif", "junit", "markdown"] as const) {
            assert.equal(reporters.render(report, format), sourceRender(report, format), `${arm} ${state} ${format}`);
          }
          const text = reporters.render(report, "console", { colour: false });
          assert.equal(text, sourceRender(report, "console", { colour: false }), `${arm} ${state} console`);
          assert.doesNotMatch(text, /\u001b\[/u, `${arm} ${state}: { colour: false } still wrote ANSI escapes`);
          assert.match(reporters.render(report, "console", { colour: true }), /\u001b\[/u, `${arm} ${state}: the colour option is not read`);
        }
        if (arm === "public") {
          // The run's own report failing formatReport's input check (here a non-finite measurement
          // written as null, which the reader refuses on purpose) must not turn the verdict into an
          // Action failure: the projection falls back to the reporter module, with one warning.
          const report = structuredClone(canonicalReportStates().findings);
          assert.ok(report.findings.length > 0, "the findings state has no finding to break");
          (report.findings[0]!.measurement as { value: unknown }).value = null;
          const written: string[] = [];
          const write = process.stdout.write;
          process.stdout.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stdout.write;
          let projected: Record<string, string>;
          try {
            projected = Object.fromEntries((["sarif", "junit", "markdown"] as const).map((format) => [format, reporters.render(report, format)]));
          } finally {
            process.stdout.write = write;
          }
          for (const format of ["sarif", "junit", "markdown"] as const) {
            assert.equal(projected[format], sourceRender(report, format), `public fallback ${format}`);
          }
          const warnings = written.filter((line) => line.startsWith("::warning title=breaklint Action%3A report projected without its input check::"));
          assert.equal(warnings.length, 1, `expected exactly one ::warning annotation:\n${written.join("")}`);
          assert.match(warnings[0]!, /formatReport\(\) refused the report this run wrote .*measurement\.value/u);
        }
      }
      assert.equal(PUBLIC_FORMAT_EXPORT, "formatReport");
    } finally {
      rmSync(packageRoot, { recursive: true, force: true });
    }
  });
});

describe("installing breaklint", () => {
  function installRun(env: Record<string, string> = {}, inputs: Record<string, unknown> = {}, runnerTemp?: string): ActionRun {
    const source = mkdtempSync(join(scratch, "pkg-"));
    const workspace = mkdtempSync(join(scratch, "ws-"));
    writeFileSync(join(workspace, "doc.html"), "<p>x</p>");
    return runAction({
      workspace,
      project: false,
      ...(runnerTemp ? { runnerTemp } : {}),
      inputs: { paths: "doc.html", "use-project-install": "false", ...inputs },
      env: { FAKE_NPM_SOURCE: env.FAKE_NPM_SOURCE ?? fakePackage(source), FAKE_REPORT: reports.clean, FAKE_EXIT: "0", ...env },
    });
  }

  it("installs the pinned version and the pinned peers with scripts off, and resolves them for breaklint", BASH_GLOBSTAR_REQUIRED, () => {
    const run = installRun();
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    assert.equal(run.npmRecords.length, 1);
    assert.deepEqual(run.npmRecords[0]!.args, [
      "install", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock", "--loglevel=error",
      `breaklint@${PACKAGE.version}`, "puppeteer-core@25.16.0", "pagedjs@0.4.3", "pdfjs-dist@6.2.108",
    ]);
    const installDir = run.npmRecords[0]!.cwd;
    assert.ok(installDir.startsWith(join(run.runnerTemp, "breaklint-action")), "installed outside RUNNER_TEMP");
    // breaklint resolves its peers from the working directory, and the workspace has none: the
    // Action's install is reached through NODE_PATH, and breaklint runs in the workspace.
    assert.equal(run.records[0]!.nodePath, join(installDir, "node_modules"));
    assert.equal(run.records[0]!.cwd, run.workspace);
    assert.equal(run.records[0]!.argv[0], join(installDir, "node_modules", "breaklint", "dist", "cli", "index.js"));
  });

  it("reuses an install within a job, and reinstalls one that did not finish", BASH_GLOBSTAR_REQUIRED, () => {
    const runnerTemp = mkdtempSync(join(scratch, "rt-"));
    const first = installRun({}, {}, runnerTemp);
    assert.equal(first.status, 0);
    const second = installRun({}, {}, runnerTemp);
    assert.equal(second.status, 0);
    assert.equal(second.npmRecords.length, 1, "the second run installed again");
    const installDir = second.npmRecords[0]!.cwd;
    rmSync(join(installDir, ".breaklint-action-install"));
    const third = installRun({}, {}, runnerTemp);
    assert.equal(third.status, 0);
    assert.equal(third.npmRecords.length, 2, "an install without its completion marker was reused");
  });

  it("stops with exit 3 when npm fails or installs something other than the pins", () => {
    assert.equal(installRun({ FAKE_NPM: "fail" }).status, 3);
    const wrongPeer = installRun({ FAKE_NPM: "wrong-peer" });
    assert.equal(wrongPeer.status, 3);
    assert.match(wrongPeer.stdout, /peer pagedjs: expected 0\.4\.3, installed 0\.4\.2/u);
    const other = mkdtempSync(join(scratch, "pkg-"));
    const wrongVersion = installRun({ FAKE_NPM_SOURCE: fakePackage(other, "0.0.1") });
    assert.equal(wrongVersion.status, 3);
    assert.match(wrongVersion.stdout, /installed breaklint 0\.0\.1, but this Action ref pins/u);
    for (const run of [wrongPeer, wrongVersion]) assert.equal(run.records.length, 0, "breaklint ran on an install that failed its check");
  });

  it("installs a named tarball instead, and refuses a missing one or a conflicting mode", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    writeFileSync(join(workspace, "breaklint-9.9.9.tgz"), "tarball bytes");
    writeFileSync(join(workspace, "doc.html"), "<p>x</p>");
    const source = fakePackage(mkdtempSync(join(scratch, "pkg-")), "9.9.9");
    const run = runAction({
      workspace, project: false,
      inputs: { paths: "doc.html", "use-project-install": "false", "breaklint-tarball": "breaklint-9.9.9.tgz" },
      env: { FAKE_NPM_SOURCE: source, FAKE_REPORT: reports.clean, FAKE_EXIT: "0" },
    });
    assert.equal(run.status, 0, run.stdout);
    assert.equal(run.npmRecords[0]!.args[6], join(workspace, "breaklint-9.9.9.tgz"));
    assert.equal(run.outputs["breaklint-version"], "9.9.9");
    assert.equal(installRun({}, { "breaklint-tarball": "missing.tgz" }).status, 2);
    assert.equal(installRun({}, { "breaklint-tarball": "breaklint.tar" }).status, 2);
    assert.equal(runAction({ inputs: { paths: "doc.html", "use-project-install": "true", "breaklint-tarball": "x.tgz" } }).status, 2);
  });

  it("says so when the project has no breaklint of its own, and warns about a shadowing peer", () => {
    const empty = runAction({ project: false, inputs: { paths: "doc.html", "use-project-install": "true" } });
    assert.equal(empty.status, 3);
    assert.match(empty.stdout, /breaklint is not installed in this workspace/u);
    const workspace = mkdtempSync(join(scratch, "ws-"));
    mkdirSync(join(workspace, "node_modules", "pagedjs"), { recursive: true });
    writeFileSync(join(workspace, "node_modules", "pagedjs", "package.json"), JSON.stringify({ name: "pagedjs", version: "0.4.1" }));
    writeFileSync(join(workspace, "doc.html"), "<p>x</p>");
    const shadowed = runAction({
      workspace, project: false,
      inputs: { paths: "doc.html", "use-project-install": "false" },
      env: { FAKE_NPM_SOURCE: fakePackage(mkdtempSync(join(scratch, "pkg-"))), FAKE_REPORT: reports.clean, FAKE_EXIT: "0" },
    });
    assert.match(shadowed.stdout, /^::warning title=breaklint Action%3A peer shadowed::pagedjs@0\.4\.1/mu);
  });
});

describe("the browser the Action hands breaklint", () => {
  it("takes chrome-path only as an existing absolute file, and never a missing BREAKLINT_CHROME", BASH_GLOBSTAR_REQUIRED, () => {
    assert.equal(withReport("clean", 0, { "chrome-path": "chrome" }).status, 2);
    assert.equal(withReport("clean", 0, { "chrome-path": join(scratch, "no-such-chrome") }).status, 2);
    const chosen = withReport("clean", 0, { "chrome-path": RUN });
    assert.equal(chosen.status, 0);
    assert.equal(chosen.records[0]!.chrome, RUN);
    assert.equal(chosen.outputs["chrome-path"], RUN);
    const missing = runAction({ inputs: { paths: "doc.html" }, env: { BREAKLINT_CHROME: join(scratch, "gone") } });
    assert.equal(missing.status, 3);
    assert.equal(missing.records.length, 0);
  });
});

describe("the CI job's assertion step can fail", () => {
  // `tests/tools/action-selftest.mjs` is what turns the `action` job's continue-on-error arms
  // back into a verdict. A checker that passes everything would make that job green over nothing.
  it("accepts an arm that did what it must, and names each way one did not", BASH_GLOBSTAR_REQUIRED, () => {
    const run = withReport("clean", 0);
    assert.equal(run.status, 0);
    const step = { outcome: "success", conclusion: "success", outputs: run.outputs };
    assert.deepEqual(checkArm("CLEAN", step, ARMS.CLEAN), []);
    const wrong = (patch: Record<string, unknown>, outputs: Record<string, string> = {}) =>
      checkArm("CLEAN", { ...step, ...patch, outputs: { ...run.outputs, ...outputs } }, ARMS.CLEAN);
    assert.match(wrong({ outcome: "failure" }).join("\n"), /step outcome failure/u);
    assert.match(wrong({}, { "exit-code": "4" }).join("\n"), /exit-code output "4"/u);
    assert.match(wrong({}, { verdict: "findings" }).join("\n"), /verdict output/u);
    assert.match(wrong({}, { "sarif-file": join(scratch, "no-such.sarif") }).join("\n"), /sarif-file names no file/u);
    const sarif = JSON.parse(readFileSync(run.outputs["sarif-file"]!, "utf8"));
    sarif.runs[0].invocations[0].exitCode = 1;
    const tampered = join(scratch, `tampered-${Date.now()}.sarif`);
    writeFileSync(tampered, JSON.stringify(sarif));
    assert.match(wrong({}, { "sarif-file": tampered }).join("\n"), /SARIF invocation exitCode 1/u);
    // An arm that must not have a report fails when it has one.
    assert.match(checkArm("USAGE", { outcome: "failure", outputs: { ...run.outputs, "exit-code": "2", verdict: "usage" } }, ARMS.USAGE).join("\n"), /report-json is set/u);
  });

  it("is wired to every arm of the action job, and only the failing arms continue on error", () => {
    const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    const job = ci.slice(ci.indexOf("\n  action:\n"), ci.indexOf("\n  action-code-scanning:\n"));
    assert.ok(job.length > 100, "ci.yml has no action job");
    const wired = Object.fromEntries([...job.matchAll(/^\s+ARM_([A-Z]+): \$\{\{ toJSON\(steps\.([a-z]+)\) \}\}$/gmu)].map((m) => [m[1], m[2]]));
    assert.deepEqual(Object.keys(wired).sort(), Object.keys(ARMS).sort());
    const steps = job.split(/\n(?=      - )/u);
    for (const [arm, id] of Object.entries(wired)) {
      assert.equal(id, arm.toLowerCase());
      const step = steps.find((text) => new RegExp(`\\n\\s+id: ${id}\\n`, "u").test(text));
      assert.ok(step, `ci.yml has no step with id ${id}`);
      assert.match(step, /uses: \.\/\n/u, `${id} does not run the Action from this checkout`);
      assert.equal(/continue-on-error: true/u.test(step), ARMS[arm as keyof typeof ARMS].outcome === "failure", `${id}: continue-on-error disagrees with the expected outcome`);
    }
    assert.match(job, /INJECTION_CANARY: \$\{\{ runner\.temp \}\}\/breaklint-action-canary/u);
    assert.match(job, /\$\(touch "\$RUNNER_TEMP\/breaklint-action-canary"\)\.html/u);
    const code = job.split("\n").filter((line) => !/^\s*#/u.test(line)).join("\n");
    assert.doesNotMatch(code, /security-events/u, "the job that renders HTML holds a security-events permission");
  });

  it("fails when the workflow stops passing an arm", () => {
    const run = spawnSync(process.execPath, [join(ROOT, "tests/tools/action-selftest.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /ARM_CLEAN is not set/u);
    assert.match(run.stderr, /INJECTION_CANARY is not set/u);
  });
});

describe("the runner's small parts", () => {
  it("reads the engines range and refuses Windows", () => {
    assert.equal(nodeSatisfies("v22.13.0", ">=22.13.0"), true);
    assert.equal(nodeSatisfies("22.12.9", ">=22.13.0"), false);
    assert.equal(nodeSatisfies("v24.0.0", ">=22.13.0"), true);
    assert.equal(nodeSatisfies("v20.19.0", ">=22.13.0"), false);
    assert.equal(nodeSatisfies("v24.0.0", "^22"), false, "an unreadable range must not read as satisfied");
    assert.match(platformRefusal("win32") ?? "", /Windows/u);
    assert.equal(platformRefusal("linux"), null);
  });

  it("cuts a summary below GitHub's limit and keeps the gate sentence", () => {
    const trailer = gateSentence(1, new Set([1, 2, 3, 4]));
    const small = summaryText("# breaklint — findings\n", trailer);
    assert.ok(small.endsWith(`${trailer}\n`));
    const big = `# breaklint — findings\n${"| a | b |\n".repeat(200_000)}`;
    const cut = summaryText(big, trailer);
    assert.ok(Buffer.byteLength(cut, "utf8") <= SUMMARY_LIMIT_BYTES);
    assert.match(cut, /was cut at \d+ bytes/u);
    assert.ok(cut.endsWith(`${trailer}\n`));
    assert.ok(cut.startsWith("# breaklint — findings\n"));
  });
});

describe("per-finding annotations", () => {
  function captured(run: () => boolean): { result: boolean; text: string } {
    const original = process.stdout.write.bind(process.stdout);
    let text = "";
    (process.stdout as { write: unknown }).write = (chunk: string | Uint8Array) => {
      text += String(chunk);
      return true;
    };
    try {
      return { result: run(), text };
    } finally {
      (process.stdout as { write: unknown }).write = original;
    }
  }

  it("are on by default", () => {
    assert.equal(INPUT_DEFAULTS["annotations"], "true");
  });

  it("print breaklint's github projection, one command per finding", () => {
    const report = canonicalReportStates().findings;
    const { result, text } = captured(() => emitAnnotations({ render: (r, f) => formatReport(r as never, f as never) }, report));
    assert.equal(result, true);
    assert.equal(text, formatReport(report, "github").replace(/\n*$/u, "\n"));
    assert.match(text, /^::(?:error|warning) /mu);
  });

  it("go on without annotations when the installed breaklint has no github format", () => {
    const { result, text } = captured(() => emitAnnotations({ render: () => { throw new TypeError("unknown format github"); } }, {}));
    assert.equal(result, false);
    assert.match(text, /no per-finding annotations/u);
    assert.doesNotMatch(text, /^::/mu);
  });

  it("go on without annotations when an older breaklint's render returns no text for github", () => {
    // 0.11.x: renderRaw() has no `github` case and no default, so render() returns undefined.
    for (const value of [undefined, null, 42, { text: "x" }]) {
      const { result, text } = captured(() => emitAnnotations({ render: () => value }, {}));
      assert.equal(result, false, `render() returning ${JSON.stringify(value)} counted as annotations`);
      assert.match(text, /no per-finding annotations/u);
      assert.equal(text.split("\n").filter(Boolean).length, 1, "the gap is said more than once");
      assert.doesNotMatch(text, /^::/mu);
    }
  });

  it("come after the Action's own exit annotation, so GitHub's 10-per-step cap cannot hide the gate", BASH_GLOBSTAR_REQUIRED, () => {
    for (const [failOnExit, level] of [["1,2,3,4", "error"], ["2,3,4", "warning"]] as const) {
      const run = withReport("findings", 1, { "fail-on-exit": failOnExit });
      const commands = run.stdout.split("\n").filter((line) => /^::(?:error|warning)[ :]/u.test(line));
      assert.ok(commands.length > 1, `fail-on-exit ${failOnExit}: no per-finding annotations to order:\n${run.stdout}`);
      assert.ok(
        commands[0]!.startsWith(`::${level} title=breaklint%3A exit 1::`),
        `fail-on-exit ${failOnExit}: the first annotation is not the Action's own: ${commands[0]}`,
      );
      assert.equal(commands.filter((line) => line.includes("title=breaklint%3A exit 1::")).length, 1);
    }
  });

  it("leave a clean run clean when the project install is a breaklint older than 0.12.0", BASH_GLOBSTAR_REQUIRED, () => {
    const workspace = mkdtempSync(join(scratch, "ws-"));
    writeFileSync(join(workspace, "doc.html"), "<!doctype html><p>x</p>");
    const real = JSON.stringify(pathToFileURL(join(ROOT, "src/report/index.ts")).href);
    fakePackage(workspace, "0.11.1",
      `import { render as current } from ${real};\n` +
      `export function render(report, format, options) { return format === "github" ? undefined : current(report, format, options); }\n`);
    const run = runAction({ workspace, inputs: { paths: "doc.html" }, env: { FAKE_REPORT: reports.clean, FAKE_EXIT: "0" } });
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    assert.equal(run.outputs["exit-code"], "0");
    assert.equal(run.outputs.verdict, "clean");
    assert.equal(run.outputs["breaklint-version"], "0.11.1");
    assert.ok(run.outputs["sarif-file"] && existsSync(run.outputs["sarif-file"]), "sarif-file is not set");
    assert.ok(run.outputs["markdown-file"] && existsSync(run.outputs["markdown-file"]), "markdown-file is not set");
    assert.match(run.stdout, /no per-finding annotations/u);
    assert.doesNotMatch(run.stdout, /breaklint Action: exit 3/u);
  });
});
