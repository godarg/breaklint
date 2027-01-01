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
import { readFileSync, existsSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, parse as parsePath, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

import { SUPPORTED_PAGEDJS_VERSION } from "../core/enums.ts";
import { buildReport } from "../core/build-report.ts";
import { runDocument } from "../core/engine.ts";
import type { DocumentInput } from "../core/engine.ts";
import { layoutSourceOf } from "../core/layout-source.ts";
import { coverageFloorMap, resolveConfig, toReportConfig, UsageError } from "../config/resolve.ts";
import { render } from "../report/index.ts";
import { parseArgs } from "./args.ts";
import { CLI_SUBCOMMANDS, runSubcommand } from "./subcommands.ts";
import type { Snapshot } from "../core/types.ts";
import type { RenderEnvironment } from "../acquire/render-run.ts";
import { inputFile, isInside } from "../acquire/input-path.ts";
import { err, flushOutput, out } from "./out.ts";
import { loadConfigFile } from "./config-file.ts";
import { describeUnsupportedInput } from "./input-kind.ts";
import { assertOutputDestroysNothing, emitText, isIoError, type NamedInput } from "./output-file.ts";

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
  /** Every file this run reads for the user. `--out` must not be any of them, under any name. */
  const readFiles: NamedInput[] = args.paths.map((path) => ({ label: "document", path }));
  try {
    const loaded = loadConfigFile(args.config);
    if (loaded) readFiles.push({ label: "configuration file", path: loaded.path });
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
  /** Inputs whose linked files nobody could list; `--out` then replaces no file of unknown origin. */
  let unlisted: readonly string[] = [];

  if (args.demo) {
    mode = "demo";
    const fixture = loadDemoSnapshot();
    source = fixture.source;
    readFiles.push({ label: "demo snapshot", path: fixture.file });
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
      const unsupported = describeUnsupportedInput(p);
      if (unsupported !== null) {
        err(`breaklint: ${unsupported}\n`);
        return 2;
      }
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
    let documentRoot: string | undefined;
    try {
      if (args.root !== undefined) documentRoot = siteRoot(args.root, args.paths);
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      err(`breaklint: ${error.message}\n`);
      return 2;
    }
    // Before rendering: a refusal after minutes of work would be the same refusal.
    if (args.outFile && !outputAllowed(args.outFile, readFiles, config.format)) return 2;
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
      ...(documentRoot === undefined ? {} : { documentRoot }),
      nameLinkedFiles: args.outFile !== undefined,
    });
    if (rendered.fatal) {
      err(rendered.fatal.message + "\n");
      return rendered.fatal.exitCode;
    }
    inputs = rendered.documents;
    // Which stylesheets, images and scripts a document uses is known only now.
    // One at a time: a list of 150 000 files is more than one call takes as arguments.
    if (args.outFile) for (const path of rendered.localResources) readFiles.push({ label: "a file the document uses,", path });
    unlisted = rendered.unlistedInputs ?? [];
    liveEnvironment = rendered.environment;
  }

  const outcomes = inputs.map((input) =>
    runDocument(input, {
      failOn: config.failOn,
      activeRules: config.activeRules,
      optionsByRule: config.optionsByRule,
      coverageFloors: coverageFloorMap(config),
      requestedRuleIds: config.requestedRuleIds,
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
      layoutSource: liveEnvironment?.layoutSource ?? layoutSourceOf(inputs[0]?.snapshot?.meta ?? {}) ?? { engine: "pagedjs", version: SUPPORTED_PAGEDJS_VERSION },
      rasterizer: liveEnvironment?.rasterizer ?? null,
      rasterizerVersion: liveEnvironment?.rasterizerVersion ?? null,
      textPositionExtractor: liveEnvironment?.textPositionExtractor ?? null,
      fontFamiliesResolved: liveEnvironment?.fontFamiliesResolved ?? inputs[0]?.snapshot?.meta.inputIdentity?.fontFamilies ?? [],
      locale: config.locale,
    },
    config: toReportConfig(config, {
      interventions: unionSnapshotInterventions(inputs),
      networkBlocked: liveEnvironment?.networkBlocked ?? 0,
      ...(args.demo ? {} : { documentRoot: args.root === undefined ? "document-folder" as const : "site-root" as const }),
    }),
  });

  const rendered = render(report, config.format, { colour: !args.outFile && process.stdout.isTTY === true });
  if (args.outFile && !outputAllowed(args.outFile, readFiles, config.format, unlisted)) return 2;
  try {
    emitText(rendered, args.outFile, `${config.format} report`);
  } catch (error) {
    if (!isIoError(error)) throw error;
    err(`breaklint: the report could not be written: ${(error as Error).message}\n`);
    return 3;
  }
  return report.exitCode;
}

/** The real path of `--root`, which every input must lie below. */
function siteRoot(root: string, paths: readonly string[]): string {
  let real: string;
  try {
    // `stat` first: macOS's realpath accepts `file/..`, which every other call on that path refuses.
    if (!statSync(root).isDirectory()) throw new UsageError(`--root is not a directory: ${root}`);
    real = realpathSync.native(root);
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`--root names no directory that can be read: ${root}`);
  }
  if (real === parsePath(real).root) throw new UsageError(`--root must be the folder of the website, not the whole file system: ${root}`);
  for (const path of paths) {
    const file = inputFile(path);
    if (!isInside(real, file)) throw new UsageError(`input ${path} (${file}) is not below --root ${root} (${real}).`);
  }
  return real;
}

/** False when writing the report to `outFile` would destroy a file of the user; stderr then says which. */
function outputAllowed(outFile: string, readFiles: readonly NamedInput[], format: string, unlisted: readonly string[] = []): boolean {
  try {
    assertOutputDestroysNothing(outFile, readFiles, format, unlisted);
    return true;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    err(`breaklint: ${error.message}\n`);
    return false;
  }
}

function loadDemoSnapshot(): {
  file: string;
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
    file,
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
  breaklint render <report.json> --format <format> [--out <file>]
  breaklint doctor [--json] [--launch] [--config <file>] [--out-dir <dir>]
  breaklint rules [--json]

  The subcommands have their own options, ranges and exit codes:
      breaklint compare --help, context --help, bundle --help, render --help, doctor --help,
      rules --help

  There is no directory recursion and no glob expansion in the tool. Use the shell:
      breaklint docs/**/*.html

options
  --demo                    Run the rule and reporter chain over a stored snapshot. No
                            renderer needed. Ends with exit 1, because the fixture contains
                            findings on purpose — a demo that ends 0 never shows you one.
  --format <f>              json | sarif | console | html | junit | markdown | agent | github
                            (default console). json is the truth; every other format is a
                            lossy projection. agent: compact text for a coding agent; github:
                            GitHub Actions annotations.
  --out <file>              Write the report to a file instead of stdout. An earlier report is
                            replaced; a file this run reads, or an HTML file that is not a
                            breaklint report, is not (exit 2).
  --out-dir <dir>           Where a live run writes its evidence: one PNG per page and the
                            checked PDF (default ./breaklint-report). Not written by --demo.
  --root <dir>              The folder of the website. Absolute paths such as /assets/app.css
                            are looked up there, and every input must lie below it. Default:
                            each document's own folder. Only files the document or its
                            stylesheets name are served.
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
     exist, is not a regular file or is not .html/.htm, an input outside --root, an --out
     that would destroy one of your files. No report is written.
  3  infrastructure: no renderer, a font, stylesheet or script failed, pagination aborted,
     checker crashed, or the output could not be written completely (the stdout reader
     closed early; with --out, a lost confirmation line keeps the verdict's code)
  4  nothing or too little was judged — an empty document, no rule measured anything,
     coverage below the floor — or an image, local data or a canvas drawing is missing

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
