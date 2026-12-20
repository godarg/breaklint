#!/usr/bin/env node
/**
 * The command line.
 *
 * Three states, and the middle one is why this file exists at all: a checker that exits 0 when
 * it passed *and* 0 when it did nothing reports its own idleness as success. So a run that
 * could not measure ends with 4, a run that could not start ends with 2 or 3, and only a run
 * that measured something and found nothing above the threshold ends with 0.
 *
 * Input is N paths to HTML files. There is no directory recursion, no glob expansion inside the
 * tool and no symlink following. The shell has done this correctly for fifty years, including
 * symlink cycles; `breaklint docs/**\/*.html` works and is legible. An earlier design promised
 * "file or directory" and carried the discovery problems as an open gap — a promised capability
 * whose design is missing is not a gap, it is a hole.
 */

import { randomUUID } from "node:crypto";
import { readFileSync, existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, relative, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

import { SUPPORTED_PAGEDJS_VERSION } from "../core/enums.ts";
import { buildReport } from "../core/build-report.ts";
import { runDocument } from "../core/engine.ts";
import type { DocumentInput } from "../core/engine.ts";
import { coverageFloorMap, resolveConfig, toReportConfig, UsageError } from "../config/resolve.ts";
import { configFileRecord, discoverConfigFile } from "../config/discover.ts";
import type { ConfigFileRecord } from "../config/discover.ts";
import { render } from "../report/index.ts";
import { parseArgs } from "./args.ts";
import { CLI_SUBCOMMANDS, runSubcommand } from "./subcommands.ts";
import type { Snapshot } from "../core/types.ts";
import type { RenderEnvironment } from "../acquire/render-run.ts";
import { err, flushOutput, notice, out } from "./out.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const VERSION = readPackageVersion();

export function unionSnapshotInterventions(
  inputs: readonly { snapshot: { meta: { interventions: string[] } } | null }[],
): string[] {
  return [...new Set(inputs.flatMap((input) => input.snapshot?.meta.interventions ?? []))].sort();
}

export async function main(argv: string[]): Promise<number> {
  if (argv.length > 0 && CLI_SUBCOMMANDS.has(argv[0]!)) {
    return runSubcommand(argv[0]!, argv.slice(1));
  }
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    err(`breaklint: ${(error as Error).message}\n`);
    return 2;
  }

  if (args.help) {
    out(helpText());
    return 0;
  }
  if (args.version) {
    out(`${VERSION}\n`);
    return 0;
  }

  let config;
  try {
    const loaded = loadConfigFile(args.config);
    config = resolveConfig({ file: loaded?.value, fileRecord: loaded?.record ?? null, cli: args });
  } catch (error) {
    if (error instanceof UsageError) {
      err(`breaklint: ${error.message}\n`);
      return 2;
    }
    throw error;
  }

  const startedAt = new Date().toISOString();
  const t0 = Date.now();

  let inputs: DocumentInput[];
  let mode: "demo" | "live";
  let source: "rendered" | "recorded snapshot fixture" | "handwritten snapshot fixture";
  let liveEnvironment: RenderEnvironment | null = null;

  if (args.demo) {
    mode = "demo";
    const fixture = loadDemoSnapshot();
    source = fixture.source;
    inputs = [{ path: fixture.path, snapshot: fixture.snapshot, infrastructure: [] }];
  } else {
    mode = "live";
    source = "rendered";
    if (args.paths.length === 0) {
      err(
        "breaklint: no input files given.\n" +
          "  usage: breaklint [options] <file.html> [more.html ...]\n" +
          "  try:   npx breaklint --demo\n",
      );
      return 2;
    }
    for (const p of args.paths) {
      const extension = extname(p).toLowerCase();
      if (extension !== ".html" && extension !== ".htm") {
        err(`breaklint: unsupported input type: ${p} (expected .html or .htm)\n`);
        return 2;
      }
      if (!existsSync(p)) {
        // A path that does not exist is a typo in the invocation, not a finding about a
        // document. Exit 2, and the message names the path rather than the count.
        err(`breaklint: input not found: ${p}\n`);
        return 2;
      }
      if (!statSync(p).isFile()) {
        // The name decides the type, so a DIRECTORY called `chapter.html` passed both checks
        // above, started Chrome and ended exit 3 with "resource byte limit exceeded" — an
        // infrastructure verdict with the wrong cause for a mistake in the invocation. There is
        // no directory recursion (see the header), so anything but a regular file is usage.
        err(`breaklint: input is not a regular file: ${p}\n`);
        return 2;
      }
    }
    // The live path needs a renderer. Saying which one, with a command that installs it, is
    // the difference between a tool that failed and a tool that told you how to proceed.
    const { renderDocuments } = await import("../acquire/render-run.ts");
    const rendered = await renderDocuments(args.paths, {
      outDir: config.outDir,
      evidenceBinding: config.evidenceBinding,
      sourceMapInjection: config.sourceMapInjection,
      network: config.network,
      locale: config.locale,
      documentTimeoutMs: config.documentTimeoutMs,
    });
    if (rendered.fatal) {
      err(rendered.fatal.message + "\n");
      return rendered.fatal.exitCode;
    }
    inputs = rendered.documents;
    liveEnvironment = rendered.environment;
  }

  const outcomes = inputs.map((input) =>
    runDocument(input, {
      failOn: config.failOn,
      activeRules: config.activeRules,
      optionsByRule: config.optionsByRule,
      coverageFloors: coverageFloorMap(config),
      locale: config.locale,
    }),
  );

  const report = buildReport({
    runId: randomUUID(),
    outcomes,
    mode,
    source,
    toolVersion: VERSION,
    commit: null,
    startedAt,
    durationMs: Date.now() - t0,
    rulesRun: config.activeRules.length,
    failOn: config.failOn,
    environment: {
      browserVersion: liveEnvironment?.browserVersion ?? inputs[0]?.snapshot?.meta.browserVersion ?? "",
      platform: liveEnvironment?.platform ?? process.platform,
      rendererPath: liveEnvironment?.rendererPath ?? null,
      rendererPresent: liveEnvironment?.rendererPresent ?? false,
      pagedjsVersion: liveEnvironment?.pagedjsVersion ?? inputs[0]?.snapshot?.meta.pagedjsVersion ?? SUPPORTED_PAGEDJS_VERSION,
      rasterizer: liveEnvironment?.rasterizer ?? null,
      rasterizerVersion: liveEnvironment?.rasterizerVersion ?? null,
      textPositionExtractor: liveEnvironment?.textPositionExtractor ?? null,
      fontFamiliesResolved: liveEnvironment?.fontFamiliesResolved ?? inputs[0]?.snapshot?.meta.inputIdentity?.fontFamilies ?? [],
      locale: config.locale,
    },
    config: toReportConfig(config, {
      interventions: unionSnapshotInterventions(inputs),
      networkBlocked: liveEnvironment?.networkBlocked ?? 0,
    }),
  });

  const rendered = render(report, config.format, { colour: process.stdout.isTTY === true });
  if (args.outFile) {
    mkdirSync(dirname(resolvePath(args.outFile)), { recursive: true });
    writeFileSync(args.outFile, rendered);
    notice(`breaklint: ${config.format} report written to ${relative(process.cwd(), args.outFile)}\n`);
  } else {
    out(rendered);
  }
  return report.exitCode;
}

/**
 * `--config <file>` must exist. Without it, the nearest `breaklint.config.json` from the working
 * directory up to the repository root (the first directory containing `.git`) or the filesystem
 * root is used — see `src/config/discover.ts`. Either way the file is parsed here and validated by
 * the contract, so a broken discovered file is exit 2 exactly like a named one.
 */
function loadConfigFile(path: string | undefined): { value: unknown; record: ConfigFileRecord } | undefined {
  const cwd = process.cwd();
  const candidate = path === undefined ? discoverConfigFile(cwd) : resolvePath(cwd, path);
  if (candidate === null) return undefined;
  if (path !== undefined && !existsSync(candidate)) throw new UsageError(`--config ${path}: file not found.`);
  const record = configFileRecord(candidate, path === undefined ? "discovered" : "cli", cwd);
  const label = path ?? record.path;
  let text: string;
  try {
    text = readFileSync(candidate, "utf8");
  } catch (error) {
    throw new UsageError(`--config ${label}: cannot be read (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}).`);
  }
  try {
    return { value: JSON.parse(text) as unknown, record };
  } catch (error) {
    throw new UsageError(`--config ${label}: not valid JSON (${(error as Error).message}).`);
  }
}

function loadDemoSnapshot(): {
  path: string;
  snapshot: Snapshot;
  source: "recorded snapshot fixture" | "handwritten snapshot fixture";
} {
  // The demo runs the real rule chain over a stored snapshot. It demonstrates the rules and
  // the reporters; it does not demonstrate the render path, and the report says so in its own
  // `mode` and `source` fields rather than leaving the reader to assume.
  const file = resolvePath(HERE, "../../examples/demo-snapshot.json");
  const parsed = JSON.parse(readFileSync(file, "utf8")) as {
    breaklintDemo: { documentPath: string; source: "recorded snapshot fixture" | "handwritten snapshot fixture" };
    snapshot: Snapshot;
  };
  return {
    path: parsed.breaklintDemo.documentPath,
    snapshot: parsed.snapshot,
    source: parsed.breaklintDemo.source,
  };
}

function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(resolvePath(HERE, "../../package.json"), "utf8")) as { version: string };
    return pkg.version;
  } catch {
    return "0.0.0";
  }
}

function helpText(): string {
  return `breaklint ${VERSION} — layout checks for documents generated from HTML to PDF

usage
  breaklint [options] <file.html> [more.html ...]
  breaklint --demo
  breaklint compare <before.json> <after.json> [--out <file>] [--repository <dir>] [--fail-on-new]
  breaklint context <report.json> [--out <file>] [--max-findings <n>] [--max-text <n>] [--comparison <file>]
  breaklint bundle <report.json> --out-dir <dir> [--evidence-dir <dir>] [--title <text>] [--theme light|dark] [--comparison <file>] [--max-findings <n>]

  The three subcommands have their own options, ranges and exit codes:
      breaklint compare --help, breaklint context --help, breaklint bundle --help

  There is no directory recursion and no glob expansion in the tool. Use the shell:
      breaklint docs/**/*.html

options
  --demo                    Run the rule and reporter chain over a stored snapshot. No
                            renderer needed. Ends with exit 1, because the fixture contains
                            findings on purpose — a demo that ends 0 never shows you one.
  --format <f>              json | sarif | console | html | junit | markdown  (default console)
                            json is the truth; every other format is a lossy projection.
  --out <file>              Write the report to a file instead of stdout.
  --out-dir <dir>           Where a live run writes its evidence: one PNG per page and the
                            checked PDF (default ./breaklint-report). Not written by --demo.
  --fail-on <level>         error | warn | never   (default error)
                            error: the two rules with a named proof source gate.
                            warn:  the heuristics gate too — deliberately, on request.
                            never: report only. Coverage still decides exit 4.
  --profile <name>          default | strict. strict gates warnings and requires full coverage.
  --only <rule,...>         Run only these rules.
  --disable <rule,...>      Run everything except these.
  --config <file>           JSON config (default: the nearest breaklint.config.json from
                            the working directory up to the repository root).
  --locale <auto|tag>       Language for the type/ rules. auto (default): each document's
                            <html lang>, else de-DE. A tag such as en-US pins every document.
  --document-timeout-ms <n> Budget for one document in milliseconds (30000–1800000;
                            default 600000). A timeout ends with exit 3.
  --no-evidence-binding     Skip the evidence marks. Findings keep bindsFinding: false.
  --no-source-map           Skip source id injection. Every finding then has source: null.
  --allow-network <origin>  Let page requests reach this origin. Repeatable. By default
                            page requests are blocked; this is not an egress control
                            (see SECURITY.md).
  --help, --version

exit codes
  0  checked, coverage met, nothing reached the threshold
  1  at least one non-experimental finding reached the threshold
  2  invalid invocation: unknown option, bad config, no input, an input path that does not
     exist, is not a regular file or is not .html/.htm. No report is written.
  3  infrastructure: no renderer, font failed, pagination aborted, checker crashed,
     or the output could not be written completely (the stdout reader closed early;
     with --out, a lost confirmation line keeps the verdict's code)
  4  nothing or too little was judged — an empty document, no rule measured anything,
     coverage below the floor

  Paged.js is pinned to exactly ${SUPPORTED_PAGEDJS_VERSION}. Any other resolved version stops
  the run with exit 3: the break cause is read from attributes the paginator writes and does
  not guarantee, so a report from an unmeasured version would state things nobody measured.
`;
}

/**
 * Same file, two names.
 *
 * npm installs a `bin` as a SYMLINK in `node_modules/.bin`, so node is handed the link path
 * while this module reports the path of the real file. `resolve()` normalises a path but never
 * touches the filesystem, so the two strings differed for every installed copy of this tool —
 * and the guard below then did nothing at all: no output, no findings, exit 0. For a checker
 * that is the worst available failure, because a build gate reads exit 0 as "clean".
 *
 * It survived every gate because nothing ever ran the tool the way a user does. CI called the
 * source file by its own path, and so did the suite. The e2e test alongside this file now goes
 * through a symlink for exactly that reason.
 *
 * `realpathSync` throws on a path that does not exist, which is not a reason to guess: fall
 * back to the string comparison, which is what this line did before.
 */
function isSameFile(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolvePath(a) === resolvePath(b);
  }
}

/**
 * The exit, after the output has been delivered.
 *
 * `process.exit()` discards every write still queued for a pipe. Measured: a report behind
 * `| cat` arrived cut at a multiple of the pipe buffer, usually 65 536 bytes, in all six formats
 * while the exit code stayed 1. So the exit waits for `flushOutput()`. It stays an explicit
 * `process.exit` rather than a natural end of the event loop, because a natural end would hang on
 * any handle a driver leaked.
 *
 * A reader that closed before the output was complete means the output this run was asked for
 * did not arrive. That is exit 3, infrastructure, and never the verdict's 0 or 1: a gate must not
 * read a report nobody received as a clean or a judged run. With `--out`, the report is on disk
 * and complete before stdout is touched, and stdout carries only a confirmation line; losing that
 * line loses nothing the verdict rests on, so the verdict's code stands and stderr says what was
 * lost.
 */
async function exitAfterOutput(code: number): Promise<never> {
  const failure = await flushOutput();
  if (failure.output) {
    err(
      `breaklint: could not write to stdout (${failure.output.code ?? failure.output.message}); the output did not ` +
        "arrive complete, so this run ends with exit 3 whatever its verdict.\n",
    );
    await flushOutput();
    process.exit(3);
  }
  if (failure.notice) {
    err(
      `breaklint: could not write the confirmation line to stdout (${failure.notice.code ?? failure.notice.message}); ` +
        "the report file was written in full, so the exit code is the run's own.\n",
    );
    await flushOutput();
  }
  process.exit(code);
}

const invokedDirectly = Boolean(process.argv[1]) && isSameFile(process.argv[1] as string, fileURLToPath(import.meta.url));
if (invokedDirectly) {
  let settled = false;
  // The event loop emptied while main() was still waiting: whatever it waited on can no longer
  // answer (a driver whose browser went away, a handle closed underneath it). Node would now end
  // the process with exit 0, which a gate reads as a clean document - silence reported as success.
  // `beforeExit` fires only on that drain, never after an explicit process.exit, so a run that
  // finished normally cannot reach this. The default exit code is 3 for the same reason: any end
  // that bypasses the explicit exit below is not a verdict.
  process.exitCode = 3;
  process.once("beforeExit", () => {
    if (settled) return;
    err("breaklint: the run stopped before it finished: nothing was left for it to wait on, so no report exists; exit 3.\n");
    void exitAfterOutput(3);
  });
  main(process.argv.slice(2))
    .then((code) => {
      settled = true;
      return exitAfterOutput(code);
    })
    .catch((error: unknown) => {
      settled = true;
      err(`breaklint: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      return exitAfterOutput(3);
    });
}
