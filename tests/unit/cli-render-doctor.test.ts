/**
 * `breaklint render`, `breaklint doctor`, the per-subcommand exit codes in `--help`, the absolute
 * `written to` confirmation, and the public `formatReport` / `assertCleanPage` /
 * `formatScreenFailure` exports — all observed on the BUILT package.
 *
 * `dist/` is compiled from this tree into a temporary package-shaped directory (the staging of
 * tests/unit/cli-subcommand-contract.test.ts). CLI cases run `dist/cli/index.js` as a child
 * process, so the exit code each case asserts is the one an installed `breaklint` returns; API cases
 * import `dist/index.js`, the file the package's `exports["."]` names.
 *
 * The oracles are independent of the code under test: projections are compared with the source
 * reporter registry (`src/report/index.ts`), the exit codes of each subcommand are written out
 * below from the documented contract, and the peer ranges are read from package.json.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { render as sourceRender } from "../../src/report/index.ts";
import { READABLE_REPORT_SCHEMA_VERSIONS } from "../../src/core/enums.ts";
import type { Report } from "../../src/core/types.ts";
import type { PublicScreenReport } from "../../src/web/types.ts";
import { bookSizedReport } from "../fixtures/exit-reason-reports.ts";
import { MARKDOWN_MAX_CHARS } from "../../src/report/markdown.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = join(ROOT, "tests/fixtures/reports");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { peerDependencies: Record<string, string> };
const FORMATS = ["json", "sarif", "console", "html", "junit", "markdown", "agent", "github"] as const;

let stage = "";
let cli = "";
let work = "";
let currentDemo = "";
let api: {
  formatReport(report: unknown, format: string, options?: { colour?: boolean; uncapped?: boolean }): string;
  REPORT_FORMATS: readonly string[];
  formatScreenFailure(input: unknown): string | null;
  assertCleanPage(input: unknown): void;
};

before(async () => {
  stage = mkdtempSync(join(tmpdir(), "breaklint-render-doctor-"));
  copyFileSync(join(ROOT, "package.json"), join(stage, "package.json"));
  mkdirSync(join(stage, "examples"));
  copyFileSync(join(ROOT, "examples/demo-snapshot.json"), join(stage, "examples/demo-snapshot.json"));
  symlinkSync(join(ROOT, "node_modules"), join(stage, "node_modules"));
  execFileSync(process.execPath, [join(ROOT, "node_modules/typescript/bin/tsc"), "-p", join(ROOT, "tsconfig.build.json"), "--outDir", join(stage, "dist")], {
    cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], timeout: 240_000,
  });
  cli = join(stage, "dist/cli/index.js");
  // Real path: on macOS the temporary directory is reached through the /var -> /private/var link.
  work = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-render-doctor-work-")));
  currentDemo = join(work, "current-demo.json");
  const demo = run(["--demo", "--format", "json", "--out", currentDemo]);
  assert.equal(demo.status, 1, `the staged demo must end with its documented exit 1:\n${demo.stderr}`);
  api = await import(pathToFileURL(join(stage, "dist/index.js")).href);
});

after(() => {
  if (stage) rmSync(stage, { recursive: true, force: true });
  if (work) {
    spawnSync("chmod", ["-R", "u+w", work]);
    rmSync(work, { recursive: true, force: true });
  }
});

function run(args: string[], cwd = work, env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", timeout: 60_000, env });
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");

function show(result: ReturnType<typeof run>): string {
  return `exit ${result.status}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`;
}

function caseDir(name: string): string {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
}

function documentInputs(): [string, string][] {
  return [
    ["Report 4 (v0.5.0)", join(FIXTURES, "report4-v0.5.0-demo.json")],
    ["Report 5 (v0.10.0)", join(FIXTURES, "report5-v0.10.0-demo.json")],
    ["Report 6 (v0.12.1)", join(FIXTURES, "report6-v0.12.1-demo.json")],
    ["current demo", currentDemo],
  ];
}

describe("render: re-projects a saved document report without rendering again", () => {
  it("prints every format exactly as the reporter registry projects the report, exit 0", () => {
    for (const [label, path] of documentInputs()) {
      const report = JSON.parse(readFileSync(path, "utf8")) as Report;
      for (const format of FORMATS) {
        const result = run(["render", path, "--format", format]);
        assert.equal(result.status, 0, `${label} ${format}: ${show(result)}`);
        assert.equal(result.stdout, sourceRender(report, format, { colour: false }), `${label} ${format}: the projection differs`);
      }
    }
  });

  it("writes --out atomically and confirms it with the absolute path", () => {
    const dir = caseDir("render-out");
    const result = run(["render", currentDemo, "--format", "sarif", "--out", "nested/report.sarif"], dir);
    assert.equal(result.status, 0, show(result));
    const written = join(dir, "nested/report.sarif");
    assert.equal(readFileSync(written, "utf8"), sourceRender(JSON.parse(readFileSync(currentDemo, "utf8")) as Report, "sarif"));
    assert.equal(result.stdout, `breaklint: sarif report written to ${written}\n`);
  });

  it("refuses with exit 2 and writes nothing: no format, an unknown format, a screen report, a non-report, the input as output", () => {
    const dir = caseDir("render-refusals");
    const sarif = join(dir, "report.sarif");
    writeFileSync(sarif, sourceRender(JSON.parse(readFileSync(currentDemo, "utf8")) as Report, "sarif"));
    const copy = join(dir, "copy.json");
    copyFileSync(currentDemo, copy);
    const before = readFileSync(copy, "utf8");
    const cases: [string, string[], RegExp][] = [
      ["no --format", ["render", currentDemo], /requires --format/u],
      ["unknown format", ["render", currentDemo, "--format", "pdf"], /--format must be one of json, sarif, console, html, junit, markdown/u],
      ["screen report", ["render", join(FIXTURES, "screen2-v0.11.1-overflow.json"), "--format", "json"], /not a breaklint report.*profileKind/u],
      ["SARIF as input", ["render", sarif, "--format", "junit"], /not a breaklint report/u],
      ["output is the input", ["render", copy, "--format", "json", "--out", copy], /would overwrite an input/u],
      ["two inputs", ["render", currentDemo, copy, "--format", "json"], /exactly one report file/u],
      ["unknown option", ["render", currentDemo, "--format", "json", "--colour"], /unknown option --colour for render/u],
      ["missing input", ["render", join(dir, "absent.json"), "--format", "json"], /report not found/u],
    ];
    for (const [label, args, message] of cases) {
      const result = run([...args, ...(label === "output is the input" ? [] : ["--out", join(dir, `${label.replace(/\W+/gu, "-")}.out`)])], dir);
      assert.equal(result.status, 2, `${label}: ${show(result)}`);
      assert.match(result.stderr, message, label);
      assert.equal(result.stdout, "", `${label}: something was printed`);
      assert.equal(existsSync(join(dir, `${label.replace(/\W+/gu, "-")}.out`)), false, `${label}: an output was written`);
    }
    assert.equal(readFileSync(copy, "utf8"), before, "the input was overwritten");
  });

  // Fields the reporters print but compare, context and bundle do not read: a saved report without
  // one used to render as "pages analysed: undefined" (exit 0), or, without summary, crash with a
  // raw TypeError and exit 3.
  // `any`: each mutator reaches into the parsed JSON of a report at a different depth.
  type Json = Record<string, any>;
  const PRINTED_FIELDS: [string, (report: Json) => void][] = [
    ["summary", (report) => { delete report.summary; }],
    ["pagesAnalysed", (report) => { delete report.pagesAnalysed; }],
    ["inputsFound", (report) => { delete report.inputsFound; }],
    ["rulesRun", (report) => { delete report.rulesRun; }],
    ["measuredRules", (report) => { delete report.measuredRules; }],
    ["mode", (report) => { delete report.mode; }],
    ["summary.gateTriggeredBy", (report) => { delete report.summary.gateTriggeredBy; }],
    ["summary.error", (report) => { report.summary.error = "2"; }],
    ["config.failOn", (report) => { delete report.config.failOn; }],
  ];

  it("refuses with exit 2 a report that lacks a field the reporters print, naming the field", () => {
    const dir = caseDir("render-unprintable");
    for (const [field, strip] of PRINTED_FIELDS) {
      for (const [label, path] of documentInputs()) {
        const report = JSON.parse(readFileSync(path, "utf8")) as Json;
        strip(report);
        const input = join(dir, `${field}.json`);
        writeFileSync(input, JSON.stringify(report));
        for (const format of FORMATS) {
          const result = run(["render", input, "--format", format], dir);
          assert.equal(result.status, 2, `${label} without ${field}, ${format}: ${show(result)}`);
          assert.equal(result.stdout, "", `${label} without ${field}, ${format}: something was projected`);
          assert.match(result.stderr, new RegExp(`^breaklint: report is not a breaklint report .*${escaped(field)} `, "u"), `${label} ${field} ${format}`);
          assert.doesNotMatch(result.stderr, /\n\s+at /u, `${label} ${field} ${format}: a stack trace was printed`);
        }
      }
    }
  });

  it("re-serialises json with home paths shown as ~ (not byte-identical, not migrated)", () => {
    const dir = caseDir("render-json-home");
    const home = caseDir("render-json-home/home");
    const report = JSON.parse(readFileSync(join(FIXTURES, "report4-v0.5.0-demo.json"), "utf8")) as Report;
    report.documents[0]!.path = join(home, "book/demo.html");
    const input = join(dir, "report.json");
    writeFileSync(input, JSON.stringify(report));
    const result = run(["render", input, "--format", "json"], dir, { ...process.env, HOME: home });
    assert.equal(result.status, 0, show(result));
    const projected = JSON.parse(result.stdout) as Report;
    assert.equal(projected.documents[0]!.path, "~/book/demo.html");
    assert.equal(projected.schemaVersion, 4, "render migrated the report");
    assert.notEqual(result.stdout, readFileSync(input, "utf8"), "the bytes were expected to be re-serialised");
    const help = run(["render", "--help"]);
    assert.match(help.stdout, /json re-serialises the report with\n\s+paths under the home directory shown as ~; it is not migrated\./u);
  });

  it("ends with exit 3 when the output cannot be written", { skip: process.getuid?.() === 0 ? "root ignores directory permissions" : false }, () => {
    const dir = caseDir("render-readonly");
    chmodSync(dir, 0o555);
    try {
      const result = run(["render", currentDemo, "--format", "markdown", "--out", join(dir, "report.md")]);
      assert.equal(result.status, 3, show(result));
      assert.equal(existsSync(join(dir, "report.md")), false);
    } finally {
      chmodSync(dir, 0o755);
    }
  });
});

describe("help: each subcommand lists only the exit codes it can return", () => {
  const expected: Record<string, number[]> = {
    compare: [0, 1, 2, 3, 4],
    context: [0, 2, 3],
    bundle: [0, 2, 3],
    render: [0, 2, 3],
    doctor: [0, 2, 3],
  };
  for (const [sub, codes] of Object.entries(expected)) {
    it(`${sub} --help`, () => {
      const help = run([sub, "--help"]);
      assert.equal(help.status, 0, show(help));
      const block = help.stdout.slice(help.stdout.indexOf("exit codes\n"));
      assert.ok(block.startsWith("exit codes\n"), `${sub}: no exit code block`);
      const listed = [...block.matchAll(/^ {2}(\d) {2}/gmu)].map((match) => Number(match[1]));
      assert.deepEqual(listed, codes, `${sub}: the help lists exit codes ${listed.join(", ")}`);
      if (sub !== "compare") {
        assert.doesNotMatch(block, /fail-on-new|insufficient-coverage|after report/u, `${sub}: compare's exit codes leak into its help`);
      }
    });
  }

  it("compare and render name the readable report schemas from READABLE_REPORT_SCHEMA_VERSIONS", () => {
    const versions = READABLE_REPORT_SCHEMA_VERSIONS.join(" or ");
    for (const sub of ["compare", "render"]) {
      const help = run([sub, "--help"]).stdout.replace(/\s+/gu, " ");
      assert.ok(help.includes(`(schema ${versions})`), `${sub} --help does not name schema ${versions}`);
    }
    // A Report 6 must be a change of that one constant: no help text or docstring may spell the
    // accepted versions out by hand.
    const sources = readdirSync(join(ROOT, "src"), { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
    assert.ok(sources.length > 50, "src/ was not read");
    const listed = sources.filter((file) => /schema\s+\d+ (?:or|and) \d+/u.test(readFileSync(join(ROOT, "src", file), "utf8")));
    assert.deepEqual(listed, [], "hard-coded readable schema versions in src/");
  });

  it("the main help names render and doctor", () => {
    const main = run(["--help"]);
    assert.equal(main.status, 0);
    assert.match(main.stdout, /breaklint render <report\.json> --format <format> \[--out <file>\]/u);
    assert.match(main.stdout, /breaklint doctor \[--json\] \[--launch\] \[--config <file>\] \[--out-dir <dir>\]/u);
  });

  it("doctor --help gives the real --out-dir default, not a config field that does not exist", () => {
    const help = run(["doctor", "--help"]);
    assert.equal(help.status, 0, show(help));
    assert.match(help.stdout, /--out-dir <dir> {3}The evidence directory to check \(default \.\/breaklint-report\)\./u);
    assert.doesNotMatch(help.stdout, /config's/u);
  });

  it("doctor --help gives the discovered --config default, not ./breaklint.config.json", () => {
    const help = run(["doctor", "--help"]);
    assert.equal(help.status, 0, show(help));
    assert.match(help.stdout, /--config <file> {3}The configuration file to validate \(default: the nearest\s+breaklint\.config\.json up to the repository root\)\./u);
    assert.doesNotMatch(help.stdout, /default \.\/breaklint\.config\.json/u);
  });
});

describe("written to: the confirmation names the absolute path", () => {
  it("for a check run with --out, a subcommand with --out, and a bundle", () => {
    const dir = caseDir("absolute-confirmation");
    const check = run(["--demo", "--format", "json", "--out", "out/demo.json"], dir);
    assert.equal(check.status, 1, show(check));
    assert.equal(check.stdout, `breaklint: json report written to ${join(dir, "out/demo.json")}\n`);
    const context = run(["context", "out/demo.json", "--out", "ctx.json"], dir);
    assert.equal(context.status, 0, show(context));
    assert.equal(context.stdout, `breaklint: context pack written to ${join(dir, "ctx.json")}\n`);
    const bundle = run(["bundle", "out/demo.json", "--out-dir", "bundle"], dir);
    assert.equal(bundle.status, 0, show(bundle));
    assert.match(bundle.stdout, new RegExp(`^breaklint: bundle written to ${escaped(join(dir, "bundle"))} \\(`, "u"));
    for (const line of [check.stdout, context.stdout, bundle.stdout]) {
      const path = /written to (\S+)/u.exec(line)![1]!;
      assert.ok(isAbsolute(path), `not absolute: ${line}`);
    }
  });

  it("shows a target under the home directory as ~/… (the redaction every message applies)", () => {
    const home = caseDir("home-confirmation");
    const dir = caseDir("home-confirmation/work");
    const env = { ...process.env, HOME: home };
    const check = run(["--demo", "--format", "json", "--out", "out/demo.json"], dir, env);
    assert.equal(check.status, 1, show(check));
    assert.equal(check.stdout, `breaklint: json report written to ~/${relative(home, join(dir, "out/demo.json"))}\n`);
    const rendered = run(["render", "out/demo.json", "--format", "sarif", "--out", "demo.sarif"], dir, env);
    assert.equal(rendered.status, 0, show(rendered));
    assert.equal(rendered.stdout, "breaklint: sarif report written to ~/work/demo.sarif\n");
    assert.ok(existsSync(join(dir, "demo.sarif")), "the confirmed file does not exist where the redacted path points");
  });
});

describe("doctor: can a print run start here", () => {
  function peerWorkspace(name: string): string {
    const dir = caseDir(name);
    if (!existsSync(join(dir, "node_modules"))) symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    return dir;
  }
  // An executable outside the home directory (whose path every message redacts to "~"); no case
  // without --launch starts it, which is part of what they check.
  const BROWSER_STAND_IN = "/bin/echo";
  const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => {
    const base: NodeJS.ProcessEnv = { ...process.env, BREAKLINT_CHROME: BROWSER_STAND_IN };
    delete base.PUPPETEER_DANGEROUS_NO_SANDBOX;
    delete base.PUPPETEER_TEST_EXPERIMENTAL_CHROME_FEATURES;
    return { ...base, ...extra };
  };
  type Check = { id: string; status: string; detail: string; fix: string | null };
  const checksOf = (stdout: string) => JSON.parse(stdout) as { ok: boolean; exitCode: number; checks: Check[] };

  it("passes with exit 0 when the peers, a browser, the config and the evidence directory are in place", () => {
    const dir = peerWorkspace("doctor-ok");
    writeFileSync(join(dir, "breaklint.config.json"), JSON.stringify({ failOn: "warn" }));
    const result = run(["doctor", "--json"], dir, env());
    assert.equal(result.status, 0, show(result));
    const parsed = checksOf(result.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.exitCode, 0);
    assert.deepEqual(parsed.checks.map((check) => check.id), [
      "platform", "node", "peer:pagedjs", "peer:pdfjs-dist", "peer:puppeteer-core", "browser", "browser-environment", "browser-launch", "config", "out-dir",
    ]);
    assert.deepEqual(parsed.checks.filter((check) => check.status === "fail"), []);
    assert.equal(parsed.checks.find((check) => check.id === "browser-launch")!.status, "skipped", "doctor started a browser without --launch");
    assert.match(parsed.checks.find((check) => check.id === "browser")!.detail, new RegExp(`^found ${escaped(BROWSER_STAND_IN)}$`, "u"));
    assert.match(parsed.checks.find((check) => check.id === "config")!.detail, /breaklint\.config\.json is valid .*fail-on warn/u);
    assert.equal(existsSync(join(dir, "breaklint-report")), false, "doctor created the evidence directory");
  });

  it("fails with exit 2 and an install command per missing peer, from package.json's ranges", () => {
    const dir = caseDir("doctor-no-peers");
    const result = run(["doctor"], dir, env());
    assert.equal(result.status, 2, show(result));
    for (const [name, range] of Object.entries(PACKAGE.peerDependencies)) {
      assert.match(result.stdout, new RegExp(`FAIL {2}peer:${escaped(name)} +${escaped(name)} is not installed`, "u"), name);
      const spec = /^\d+\.\d+\.\d+$/u.test(range) ? `${name}@${range}` : `"${name}@${range}"`;
      assert.ok(result.stdout.includes(`fix: npm i -D ${spec}`), `${name}: no install command for ${spec}:\n${result.stdout}`);
    }
    assert.match(result.stdout, /3 checks failed/u);
  });

  it("fails with exit 2 on an invalid configuration, naming the loader's message", () => {
    const dir = peerWorkspace("doctor-bad-config");
    writeFileSync(join(dir, "breaklint.config.json"), JSON.stringify({ failOnn: "warn" }));
    const result = run(["doctor", "--json"], dir, env());
    assert.equal(result.status, 2, show(result));
    const config = checksOf(result.stdout).checks.find((check) => check.id === "config")!;
    assert.equal(config.status, "fail");
    assert.match(config.detail, /failOnn/u);
    assert.ok(config.fix);
    const missing = run(["doctor", "--json", "--config", "absent.json"], dir, env());
    assert.equal(missing.status, 2, show(missing));
    assert.match(checksOf(missing.stdout).checks.find((check) => check.id === "config")!.detail, /absent\.json: file not found/u);
  });

  it("names the discovered configuration file in the fix line, not the working directory's", () => {
    const dir = peerWorkspace("doctor-discovered-bad-config");
    mkdirSync(join(dir, ".git"), { recursive: true });
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(join(dir, "breaklint.config.json"), JSON.stringify({ failOnn: "warn" }));
    const result = run(["doctor", "--json"], join(dir, "docs"), env());
    assert.equal(result.status, 2, show(result));
    const config = checksOf(result.stdout).checks.find((check) => check.id === "config")!;
    assert.equal(config.status, "fail");
    assert.match(config.fix ?? "", /^correct \.\.\/breaklint\.config\.json \(/u, `fix: ${config.fix}`);
    writeFileSync(join(dir, "other.json"), "{");
    const broken = run(["doctor", "--json", "--config", "other.json"], dir, env());
    assert.equal(broken.status, 2, show(broken));
    assert.match(checksOf(broken.stdout).checks.find((check) => check.id === "config")!.fix ?? "", /^correct other\.json \(/u);
  });

  it("fails with exit 2 when the evidence directory cannot be written", { skip: process.getuid?.() === 0 ? "root ignores directory permissions" : false }, () => {
    const dir = peerWorkspace("doctor-readonly-out");
    const locked = join(dir, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o555);
    try {
      const result = run(["doctor", "--json", "--out-dir", "locked/evidence"], dir, env());
      assert.equal(result.status, 2, show(result));
      const outDir = checksOf(result.stdout).checks.find((check) => check.id === "out-dir")!;
      assert.equal(outDir.status, "fail");
      assert.match(outDir.detail, /locked\/evidence is not writable/u);
      // The configuration file has no outDir field (it is rejected as unknown): the fix names only --out-dir.
      assert.equal(outDir.fix, "pass a writable evidence directory: --out-dir <dir>");
      writeFileSync(join(dir, "file"), "");
      const blocked = run(["doctor", "--json", "--out-dir", "file/evidence"], dir, env());
      assert.equal(blocked.status, 2, show(blocked));
      assert.match(checksOf(blocked.stdout).checks.find((check) => check.id === "out-dir")!.detail, /is not a directory/u);
      // `link/..` is the folder beside the one `link` points to: `locked`, not the working directory.
      chmodSync(locked, 0o755);
      mkdirSync(join(locked, "deep"));
      chmodSync(locked, 0o555);
      symlinkSync(join(locked, "deep"), join(dir, "link"));
      symlinkSync("nowhere", join(dir, "dangling"));
      for (const [target, detail] of [["link/../proof", /locked\/proof is not writable/u], ["dangling/proof", /dangling\/proof cannot be created: .*is a link to a directory that does not exist/u]] as const) {
        const linked = run(["doctor", "--json", "--out-dir", target], dir, env());
        assert.equal(linked.status, 2, show(linked));
        assert.match(checksOf(linked.stdout).checks.find((check) => check.id === "out-dir")!.detail, detail);
      }
      const inside = run(["doctor", "--json", "--out-dir", "link/proof"], dir, env());
      assert.match(checksOf(inside.stdout).checks.find((check) => check.id === "out-dir")!.detail, /locked\/deep\/proof is writable \(would be created in .*locked\/deep\)/u);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it("fails with exit 2 on an inherited variable the launcher refuses", () => {
    const dir = peerWorkspace("doctor-unsafe-env");
    const result = run(["doctor"], dir, env({ PUPPETEER_DANGEROUS_NO_SANDBOX: "1" }));
    assert.equal(result.status, 2, show(result));
    assert.match(result.stdout, /FAIL {2}browser-environment .*PUPPETEER_DANGEROUS_NO_SANDBOX/u);
    assert.match(result.stdout, /fix: unset PUPPETEER_DANGEROUS_NO_SANDBOX/u);
  });

  it("--launch starts the found browser and fails with exit 2 when it does not start", () => {
    const dir = peerWorkspace("doctor-launch");
    // Not a browser: it exits at once, so the launcher's start fails the way a broken Chrome does.
    const result = run(["doctor", "--json", "--launch"], dir, env());
    assert.equal(result.status, 2, show(result));
    const launch = checksOf(result.stdout).checks.find((check) => check.id === "browser-launch")!;
    assert.equal(launch.status, "fail");
    assert.match(launch.detail, /did not start/u);
  });

  it("refuses an unknown option or an input file with exit 2", () => {
    for (const args of [["doctor", "--fix"], ["doctor", "report.json"], ["doctor", "--config"]]) {
      const result = run(args);
      assert.equal(result.status, 2, show(result));
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /^breaklint: /u);
    }
  });
});

describe("public API: formatReport", () => {
  it("projects every readable document report like the reporter registry", () => {
    assert.deepEqual([...api.REPORT_FORMATS], [...FORMATS]);
    for (const [label, path] of documentInputs()) {
      const report = JSON.parse(readFileSync(path, "utf8")) as Report;
      for (const format of FORMATS) {
        assert.equal(api.formatReport(report, format), sourceRender(report, format, { colour: false }), `${label} ${format}`);
      }
      assert.match(api.formatReport(report, "console", { colour: true }), /\u001b\[/u, `${label}: colour is not read`);
    }
  });

  it("throws a TypeError for an unknown format, a screen report or a non-report", () => {
    const report = JSON.parse(readFileSync(currentDemo, "utf8"));
    assert.throws(() => api.formatReport(report, "pdf"), (error: unknown) => error instanceof TypeError && /unknown format "pdf"/u.test(error.message));
    assert.throws(() => api.formatReport(fixture("screen2-v0.11.1-overflow.json"), "json"), (error: unknown) => error instanceof TypeError && /not a breaklint document report/u.test(error.message));
    assert.throws(() => api.formatReport({}, "json"), TypeError);
    assert.throws(() => api.formatReport(report, "json", { colour: "yes" } as never), TypeError);
    assert.throws(() => api.formatReport(report, "markdown", { uncapped: "yes" } as never), TypeError);
  });

  it("keeps a Markdown projection complete with { uncapped: true }, as the Action's markdown-file needs", () => {
    const report = bookSizedReport({ warnings: 1120 });
    for (const finding of report.findings) finding.message = `${finding.message} ${"long measured explanation ".repeat(6)}`;
    const complete = api.formatReport(report, "markdown", { uncapped: true });
    assert.ok(complete.length > MARKDOWN_MAX_CHARS, `uncapped Markdown has ${complete.length} characters`);
    assert.doesNotMatch(complete, /Truncated/u);
    assert.equal(complete, sourceRender(report, "markdown", { uncapped: true }));
    const capped = api.formatReport(report, "markdown");
    assert.ok(capped.length <= MARKDOWN_MAX_CHARS);
    assert.equal(capped, sourceRender(report, "markdown"));
  });

  it("throws its documented TypeError, not a reporter crash, for a report without a printed field", () => {
    for (const field of ["summary", "pagesAnalysed", "inputsFound", "rulesRun", "measuredRules", "mode"]) {
      const report = JSON.parse(readFileSync(currentDemo, "utf8")) as Record<string, unknown>;
      delete report[field];
      for (const format of FORMATS) {
        assert.throws(
          () => api.formatReport(report, format),
          (error: unknown) => error instanceof TypeError && new RegExp(`^formatReport: not a breaklint document report of schema .*: ${field} `, "u").test(error.message),
          `${field} ${format}`,
        );
      }
    }
  });
});

describe("public API: assertCleanPage and formatScreenFailure", () => {
  function clean(): PublicScreenReport {
    const report = structuredClone(fixture("screen2-v0.11.1-overflow.json")) as PublicScreenReport;
    report.findings = [];
    report.runVerdict = "clean";
    report.exitCode = 0;
    return report;
  }

  it("passes a clean report, alone or as checkPage's { ok, report }", () => {
    assert.equal(api.formatScreenFailure(clean()), null);
    assert.doesNotThrow(() => api.assertCleanPage(clean()));
    assert.doesNotThrow(() => api.assertCleanPage({ ok: true, report: clean() }));
  });

  it("lists each finding with rule, severity, element and measurement (real Screen 1 and 2 reports)", () => {
    for (const name of ["screen1-v0.10.0-overflow.json", "screen2-v0.11.1-overflow.json"]) {
      const report = fixture(name) as PublicScreenReport;
      const message = api.formatScreenFailure(report)!;
      assert.ok(message, `${name}: a report with findings passed`);
      assert.match(message, /verdict is "findings" \(exit 1\), not "clean"/u, name);
      assert.match(message, new RegExp(`${report.findings.length} findings?:`, "u"), name);
      for (const finding of report.findings) {
        assert.ok(message.includes(`${finding.ruleId} [${finding.severity}] at ${finding.target.selector}: ${finding.measurement.name} = ${finding.measurement.value} px`), `${name}: ${finding.id} is not listed:\n${message}`);
      }
      assert.throws(() => api.assertCleanPage({ ok: true, report }), (error: unknown) => error instanceof Error && error.message === message.trimEnd());
    }
  });

  it("fails a warning below failOn even though the verdict stays clean", () => {
    const report = clean();
    const finding = structuredClone((fixture("screen2-v0.11.1-overflow.json") as PublicScreenReport).findings[0]!);
    finding.severity = "warn";
    report.findings = [finding];
    const message = api.formatScreenFailure(report)!;
    assert.match(message, /1 finding:/u);
    assert.doesNotMatch(message, /verdict is/u);
  });

  it("lists drift details and every not-measured target with its reason", () => {
    const report = clean();
    report.capture.drifted = true;
    report.capture.driftDetails = [{ phase: "post-screenshot", field: "box.height", selector: "#banner", before: 80, after: 120 }];
    const evaluation = report.evaluations[0]!;
    evaluation.status = "not-measured";
    evaluation.reason = "transform-not-axis-aligned";
    report.coverage.notMeasured = 1;
    const message = api.formatScreenFailure(report)!;
    assert.match(message, /the page changed while it was captured \(capture\.drifted\):\n {4}- post-screenshot box\.height of #banner: 80 → 120/u);
    assert.ok(message.includes(`1 target was not measured:\n    - ${evaluation.ruleId} at ${evaluation.target.selector}: transform-not-axis-aligned`), message);
    assert.doesNotMatch(message, /verdict is/u, "the verdict was clean and must not be named as failed");
  });

  it("caps long lists and counts the rest", () => {
    const report = fixture("screen2-v0.11.1-overflow.json") as PublicScreenReport;
    report.findings = Array.from({ length: 25 }, () => structuredClone(report.findings[0]!));
    const message = api.formatScreenFailure(report)!;
    assert.equal(message.split("\n").filter((line) => line.startsWith("    - web/")).length, 20);
    assert.match(message, /… and 5 more \(see the report\)/u);
  });

  it("throws a TypeError for a document report or anything that is not a screen report", () => {
    const document = JSON.parse(readFileSync(currentDemo, "utf8"));
    for (const input of [document, {}, null, { ok: true, report: {} }]) {
      assert.throws(() => api.formatScreenFailure(input), TypeError);
      assert.throws(() => api.assertCleanPage(input), TypeError);
    }
  });
});
