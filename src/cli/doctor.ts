/**
 * `breaklint doctor`: can a print run start here?
 *
 * A first run that ends with exit 3 says what was missing, but only after it was started, and only
 * the first missing piece: Paged.js is resolved before the browser, the browser before its driver,
 * the rasteriser after both. This command reads every prerequisite in one pass and names a fix for
 * each one that fails. It uses the checker's own resolution paths (`resolvePackageRoot`,
 * `resolveBrowser`, `loadConfigFile` + `resolveConfig`), so it cannot pass where the checker would
 * look somewhere else.
 *
 * It is read-only by default: it renders nothing, creates no directory and starts no process.
 * `--launch` additionally starts the resolved browser once through the checker's launcher and
 * closes it again with the checker's bounded close, which is the only way to learn that a browser
 * that exists also starts.
 *
 * Exit 0 when everything a print run needs passed, exit 2 otherwise. poppler and fontTools are
 * maintainer tools for this repository's own gates, not runtime requirements, and are not checked.
 */
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve as resolvePath, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_OUT_DIR, resolveConfig, UsageError } from "../config/resolve.ts";
import { DEFAULT_CONFIG_FILE, loadConfigFile } from "./config-file.ts";
import { configFileRecord, discoverConfigFile } from "../config/discover.ts";
import { outputPath } from "../api/output-path.ts";
import { out } from "./out.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

export type DoctorStatus = "ok" | "fail" | "skipped";

export interface DoctorCheck {
  id: "platform" | "node" | "peer:pagedjs" | "peer:pdfjs-dist" | "peer:puppeteer-core" | "browser" | "browser-environment" | "browser-launch" | "config" | "out-dir";
  status: DoctorStatus;
  detail: string;
  /** One copyable command or instruction that repairs a failed check; null when nothing failed. */
  fix: string | null;
}

export interface DoctorResult {
  tool: { name: "breaklint"; version: string };
  cwd: string;
  ok: boolean;
  exitCode: 0 | 2;
  checks: DoctorCheck[];
}

interface PackageManifest {
  version?: string;
  engines?: { node?: string };
  peerDependencies?: Record<string, string>;
}

function readManifest(): PackageManifest {
  return JSON.parse(readFileSync(resolvePath(HERE, "../../package.json"), "utf8")) as PackageManifest;
}

type Triple = [number, number, number];

function parseVersion(raw: string): { triple: Triple; prerelease: boolean } | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.exec(raw.trim());
  if (!match) return null;
  return { triple: [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)], prerelease: match[4] !== undefined };
}

function compare(a: Triple, b: Triple): number {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

/**
 * Whether `version` lies in `range`. Covers the range forms package.json uses: an exact version
 * (`0.4.3`) and space-separated comparators (`>=22.13.0`, `>=25.16.0 <26`), with `||` between
 * alternatives. A prerelease satisfies only an exact match of the same string, as in npm. Any
 * other syntax returns null: the range is unreadable, which the caller reports as a failure.
 */
export function satisfiesRange(version: string, range: string): boolean | null {
  const parsed = parseVersion(version);
  if (!parsed) return false;
  const alternatives = range.split("||").map((part) => part.trim());
  if (alternatives.some((part) => part.length === 0)) return null;
  let any = false;
  for (const alternative of alternatives) {
    let all = true;
    for (const comparator of alternative.split(/\s+/u)) {
      const match = /^(>=|<=|>|<|=)?(.+)$/u.exec(comparator);
      const bound = match ? parseVersion(match[2]!) : null;
      if (!match || !bound) return null;
      const operator = match[1] ?? "=";
      if (parsed.prerelease) {
        if (!(operator === "=" && version.trim().replace(/^v/u, "") === match[2]!.replace(/^v/u, ""))) all = false;
        continue;
      }
      const order = compare(parsed.triple, bound.triple);
      const holds = operator === ">=" ? order >= 0 : operator === "<=" ? order <= 0 : operator === ">" ? order > 0 : operator === "<" ? order < 0 : order === 0;
      if (!holds) all = false;
    }
    if (all) any = true;
  }
  return any;
}

function installSpec(name: string, range: string): string {
  return /^\d+\.\d+\.\d+$/u.test(range) ? `${name}@${range}` : `"${name}@${range}"`;
}

/** The nearest existing directory at or above `path`, or null if none (or a file is in the way). */
function nearestExistingDirectory(path: string): { dir: string; blockedBy: string | null } {
  let current = path;
  for (;;) {
    if (existsSync(current)) {
      return statSync(current).isDirectory() ? { dir: current, blockedBy: null } : { dir: current, blockedBy: current };
    }
    const parent = dirname(current);
    if (parent === current) return { dir: current, blockedBy: null };
    current = parent;
  }
}

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export interface DoctorOptions {
  config?: string;
  outDir?: string;
  launch: boolean;
  cwd?: string;
}

export async function runDoctorChecks(options: DoctorOptions): Promise<DoctorResult> {
  const cwd = options.cwd ?? process.cwd();
  const manifest = readManifest();
  const checks: DoctorCheck[] = [];

  const supportedPlatform = process.platform === "darwin" || process.platform === "linux";
  checks.push({
    id: "platform",
    status: supportedPlatform ? "ok" : "fail",
    detail: supportedPlatform ? `${process.platform} (${process.arch})` : `${process.platform} is not supported; breaklint runs on macOS and Linux`,
    fix: supportedPlatform ? null : "run breaklint on macOS or Linux (on Windows: inside WSL)",
  });

  const engines = manifest.engines?.node ?? "";
  const nodeOk = engines === "" ? null : satisfiesRange(process.versions.node, engines);
  checks.push({
    id: "node",
    status: nodeOk === true ? "ok" : "fail",
    detail: nodeOk === null
      ? `Node ${process.versions.node}; the package declares no readable engines range (${JSON.stringify(engines)})`
      : `Node ${process.versions.node} ${nodeOk ? "satisfies" : "does not satisfy"} ${engines}`,
    fix: nodeOk === true ? null : `install a Node version in ${engines || "the supported range"} (for example: nvm install 24)`,
  });

  const { resolveBrowser, resolvePackageRoot, UNSAFE_DRIVER_ENV } = await import("../acquire/browser.ts");
  const peers = manifest.peerDependencies ?? {};
  for (const name of ["pagedjs", "pdfjs-dist", "puppeteer-core"] as const) {
    const range = peers[name] ?? "";
    const id = `peer:${name}` as const;
    const root = resolvePackageRoot(name, cwd);
    if (root === null) {
      checks.push({ id, status: "fail", detail: `${name} is not installed where breaklint resolves it (from ${cwd}); needs ${range}`, fix: `npm i -D ${installSpec(name, range)}` });
      continue;
    }
    let version: string | null = null;
    try {
      version = (JSON.parse(readFileSync(resolvePath(root, "package.json"), "utf8")) as { version?: string }).version ?? null;
    } catch {
      version = null;
    }
    const inRange = version !== null && range !== "" ? satisfiesRange(version, range) : null;
    checks.push({
      id,
      status: inRange === true ? "ok" : "fail",
      detail: version === null
        ? `${name} resolved at ${root}, but its package.json has no readable version; needs ${range}`
        : inRange === null
          ? `${name} ${version}; the supported range ${JSON.stringify(range)} is unreadable`
          : `${name} ${version} ${inRange ? "is in" : "is outside"} the supported range ${range}`,
      fix: inRange === true ? null : `npm i -D ${installSpec(name, range)}`,
    });
  }

  const found = resolveBrowser();
  const configured = process.env.BREAKLINT_CHROME;
  const envNote = configured && found.path !== configured ? `; BREAKLINT_CHROME=${configured} does not exist, so it was skipped` : "";
  if (!found.path) {
    checks.push({
      id: "browser",
      status: "fail",
      detail: `no Chrome or Chromium found; looked in: ${found.searched.join(", ") || "no candidates for this platform"}`,
      fix: "install Google Chrome or Chromium, or point breaklint at one: BREAKLINT_CHROME=/path/to/chrome",
    });
  } else {
    let executable = false;
    try {
      executable = statSync(found.path).isFile();
      accessSync(found.path, constants.X_OK);
    } catch {
      executable = false;
    }
    checks.push({
      id: "browser",
      status: executable ? "ok" : "fail",
      detail: `${executable ? "found" : "found, but not an executable file:"} ${found.path}${envNote}`,
      fix: executable ? null : "point BREAKLINT_CHROME at the browser executable itself (on macOS: …/Contents/MacOS/Google Chrome)",
    });
  }

  const unsafe = UNSAFE_DRIVER_ENV.filter((name) => Object.hasOwn(process.env, name));
  checks.push({
    id: "browser-environment",
    status: unsafe.length === 0 ? "ok" : "fail",
    detail: unsafe.length === 0 ? "no unsafe inherited browser variables" : `the launcher refuses these inherited variables: ${unsafe.join(", ")}`,
    fix: unsafe.length === 0 ? null : `unset ${unsafe.join(" ")}`,
  });

  checks.push(await launchCheck(options.launch, checks, cwd));

  // The evidence directory is a command-line option only (`--out-dir`); the configuration file
  // has no field for it, so the config check below cannot change it.
  const outDir = options.outDir ?? DEFAULT_OUT_DIR;
  try {
    const loaded = loadConfigFile(options.config, cwd);
    const file = loaded?.value;
    const config = resolveConfig({ file, fileRecord: loaded?.record ?? null, cli: {} });
    checks.push({
      id: "config",
      status: "ok",
      detail: file === undefined
        ? `no ${DEFAULT_CONFIG_FILE} from ${cwd} up to the repository root; defaults apply`
        : `${loaded?.record.path ?? options.config ?? DEFAULT_CONFIG_FILE} is valid (profile ${config.profile}, fail-on ${config.failOn}, ${config.activeRules.length} rules active)`,
      fix: null,
    });
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    checks.push({
      id: "config",
      status: "fail",
      detail: error.message,
      fix: `correct ${options.config ?? discoveredConfigPath(cwd)} (see docs/configuration.md; the schema is breaklint/config.schema.json)`,
    });
  }

  // The folder a run writes to: `link/../proof` lies beside the folder that `link` points to. Joined as
  // text, because `resolve` would shorten it first.
  const spelledOut = isAbsolute(outDir) ? outDir : `${cwd}${sep}${outDir}`;
  let absoluteOut = spelledOut, impossible: string | null = null;
  try { absoluteOut = outputPath(spelledOut); } catch (error) { impossible = (error as Error).message; }
  const nearest = nearestExistingDirectory(absoluteOut);
  const outOk = impossible === null && nearest.blockedBy === null && writable(nearest.dir);
  checks.push({
    id: "out-dir",
    status: outOk ? "ok" : "fail",
    detail: nearest.blockedBy !== null
      ? `${absoluteOut} cannot be created: ${nearest.blockedBy} is not a directory`
      : impossible !== null
      ? `${absoluteOut} cannot be created: ${impossible}`
      : outOk
        ? `${absoluteOut} is writable${nearest.dir === absoluteOut ? "" : ` (would be created in ${nearest.dir})`}`
        : `${absoluteOut} is not writable (${nearest.dir} denies write access)`,
    fix: outOk ? null : "pass a writable evidence directory: --out-dir <dir>",
  });

  const ok = checks.every((check) => check.status !== "fail");
  return { tool: { name: "breaklint", version: manifest.version ?? "0.0.0" }, cwd, ok, exitCode: ok ? 0 : 2, checks };
}

async function launchCheck(requested: boolean, previous: readonly DoctorCheck[], cwd: string): Promise<DoctorCheck> {
  if (!requested) {
    return { id: "browser-launch", status: "skipped", detail: "not started; pass --launch to start and close the browser once", fix: null };
  }
  const prerequisite = previous.find((check) => (check.id === "browser" || check.id === "browser-environment" || check.id === "peer:puppeteer-core") && check.status === "fail");
  if (prerequisite) {
    return { id: "browser-launch", status: "fail", detail: `not attempted: the ${prerequisite.id} check failed`, fix: prerequisite.fix };
  }
  const { launchBrowser } = await import("../acquire/browser.ts");
  const { cleanupBrowserProfile, closeBrowserBounded } = await import("../acquire/render-run.ts");
  let launched: Awaited<ReturnType<typeof launchBrowser>>;
  try {
    launched = await launchBrowser(cwd);
  } catch (error) {
    return {
      id: "browser-launch",
      status: "fail",
      detail: `the browser did not start: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
      fix: "check that BREAKLINT_CHROME (or the found browser) is a working Chrome or Chromium; run it with --headless --version",
    };
  }
  if (!launched.browser) {
    return { id: "browser-launch", status: "fail", detail: launched.detail.replace(/\s*\n\s*/gu, "; "), fix: "see the browser and peer checks above" };
  }
  let version = "unknown";
  try {
    version = await launched.browser.version();
  } catch {
    version = "unknown";
  }
  const closeError = await closeBrowserBounded(launched.browser);
  const profileError = cleanupBrowserProfile(launched.userDataDir);
  const cleanup = [closeError, profileError].filter(Boolean).join("; ");
  return {
    id: "browser-launch",
    status: cleanup ? "fail" : "ok",
    detail: cleanup ? `${version} started, but did not close cleanly: ${cleanup}` : `${version} started and closed`,
    fix: cleanup ? "a browser process may still be running; end it, then rerun breaklint doctor --launch" : null,
  };
}

export function formatDoctor(result: DoctorResult): string {
  const label = (status: DoctorStatus) => (status === "ok" ? "ok  " : status === "fail" ? "FAIL" : "skip");
  const width = Math.max(...result.checks.map((check) => check.id.length));
  const lines = [`breaklint doctor ${result.tool.version} (in ${result.cwd})`, ""];
  for (const check of result.checks) {
    lines.push(`  ${label(check.status)}  ${check.id.padEnd(width)}  ${check.detail}`);
    if (check.fix) lines.push(`        ${" ".repeat(width)}  fix: ${check.fix}`);
  }
  const failed = result.checks.filter((check) => check.status === "fail").length;
  lines.push("");
  lines.push(failed === 0
    ? "Everything a print run needs is in place (exit 0)."
    : `${failed} check${failed === 1 ? "" : "s"} failed; a print run would not start or would run without evidence (exit 2).`);
  return `${lines.join("\n")}\n`;
}

export function doctorHelp(exitCodes: string): string {
  return `usage: breaklint doctor [--json] [--launch] [--config <file>] [--out-dir <dir>]

Checks, without rendering anything, whether a print run can start here: platform, Node version,
the three renderer peers against the versions this release supports, the browser the checker
would use, the configuration file and the evidence directory. Every failed check names a fix.

  --json            Print the result as JSON instead of a checklist.
  --launch          Also start the found browser once and close it again.
  --config <file>   The configuration file to validate (default: the nearest
                    ${DEFAULT_CONFIG_FILE} up to the repository root).
  --out-dir <dir>   The evidence directory to check (default ./${DEFAULT_OUT_DIR}).

${exitCodes}`;
}

/** The file a run without --config reads, as the report records it (relative to `cwd`). */
function discoveredConfigPath(cwd: string): string {
  const found = discoverConfigFile(cwd);
  return found === null ? DEFAULT_CONFIG_FILE : configFileRecord(found, "discovered", cwd).path;
}

export async function runDoctor(argv: readonly string[]): Promise<number> {
  let json = false;
  let launch = false;
  let config: string | undefined;
  let outDir: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--json") json = true;
    else if (arg === "--launch") launch = true;
    else if (arg === "--config" || arg === "--out-dir") {
      const value = argv[++i];
      if (value === undefined || value.trim() === "" || value.startsWith("-")) throw new UsageError(`${arg} needs a value.`);
      if (arg === "--config") config = value;
      else outDir = value;
    } else if (arg.startsWith("-")) {
      throw new UsageError(`unknown option ${arg} for doctor. Try breaklint doctor --help.`);
    } else {
      throw new UsageError(`doctor takes no input files (got ${arg}).`);
    }
  }
  const result = await runDoctorChecks({ launch, ...(config === undefined ? {} : { config }), ...(outDir === undefined ? {} : { outDir }) });
  out(json ? `${JSON.stringify(result, null, 2)}\n` : formatDoctor(result));
  return result.exitCode;
}
