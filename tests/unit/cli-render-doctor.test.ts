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
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { render as sourceRender } from "../../src/report/index.ts";
import type { Report } from "../../src/core/types.ts";
import type { PublicScreenReport } from "../../src/web/types.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = join(ROOT, "tests/fixtures/reports");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { peerDependencies: Record<string, string> };
const FORMATS = ["json", "sarif", "console", "html", "junit", "markdown"] as const;

let stage = "";
let cli = "";
let work = "";
let currentDemo = "";
let api: {
  formatReport(report: unknown, format: string, options?: { colour?: boolean }): string;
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

  it("the main help names render and doctor", () => {
    const main = run(["--help"]);
    assert.equal(main.status, 0);
    assert.match(main.stdout, /breaklint render <report\.json> --format <format> \[--out <file>\]/u);
    assert.match(main.stdout, /breaklint doctor \[--json\] \[--launch\] \[--config <file>\] \[--out-dir <dir>\]/u);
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
      writeFileSync(join(dir, "file"), "");
      const blocked = run(["doctor", "--json", "--out-dir", "file/evidence"], dir, env());
      assert.equal(blocked.status, 2, show(blocked));
      assert.match(checksOf(blocked.stdout).checks.find((check) => check.id === "out-dir")!.detail, /is not a directory/u);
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
