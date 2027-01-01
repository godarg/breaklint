#!/usr/bin/env node
/**
 * The runner behind the composite Action in `action.yml`.
 *
 * WHAT IT PROMISES. A step that ends green has evidence that breaklint ran over the documents it
 * was given, measured them, and found nothing the gate stops on. Every other outcome fails the
 * step with breaklint's own exit code (1 findings, 2 invalid invocation, 3 infrastructure, 4
 * nothing or too little was judged), and the Action's own setup failures use the same table: a
 * bad input is a 2, an install or environment that cannot run the check is a 3. Only exit 1 may
 * be left ungated (`fail-on-exit: 2,3,4`); 2, 3 and 4 always fail the step, because each of them
 * says that the requested check did not run, or judged too little, and a gate that passes on
 * them is a green over nothing.
 *
 * ONE RUN, FOUR FORMATS. breaklint is run once, with `--format json`. JSON is the canonical
 * report and every other format is a lossy projection of it, so SARIF, JUnit, Markdown and the
 * console text for the log are rendered from that one report by the installed package's own
 * reporter module. They therefore describe the same run, and a document is rendered by Chrome
 * once rather than four times. The reporter module is not a public export of the package, which
 * is why the Action installs the breaklint version of its own ref and refuses a build whose
 * reporter module it cannot load (exit 3) rather than guessing.
 *
 * NO INTERPOLATION. `action.yml` hands every input over as ONE environment variable holding
 * `toJSON(inputs)`. Nothing from an input is ever pasted into a shell script. Paths are expanded
 * by bash (`globstar`, byte-order sorting) with the patterns in an environment variable and no
 * `eval`, so a pattern is subject to word splitting on newlines and pathname expansion and to
 * nothing else. breaklint is spawned without a shell. A path that starts with `-` is passed as
 * `./-…`, because breaklint has no `--` and would otherwise read it as an option. breaklint's own
 * output is printed between `::stop-commands::` markers, so text from a document cannot issue
 * workflow commands to the runner.
 *
 * NOTHING IS DELETED WITHOUT PROOF. `output-dir` may be a directory the user also keeps files in.
 * breaklint therefore writes into a new directory that only this run knows, and the Action places
 * each file in `output-dir` without replacing one: a file found there is no sign of who wrote it.
 * Each run records the path and SHA-256 of every file it placed in `.breaklint-action-manifest.json`;
 * the next run removes exactly those files, if their bytes still match, and only once the inputs
 * are read, breaklint is installed and the paths are expanded. Anything else in the way is exit 2.
 *
 * Plain Node built-ins only, and nothing newer than the oldest Node a runner may still carry, so
 * that a too-old Node gets a sentence rather than a syntax error.
 */

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ACTION_PACKAGE = JSON.parse(readFileSync(join(HERE, "..", "package.json"), "utf8"));

/**
 * The renderer peers this Action installs next to breaklint, exactly the set the packed-consumer
 * step in `.github/workflows/ci.yml` installs and measures. `tests/unit/action-runner.test.ts`
 * holds both, and `package.json`'s `peerDependencies`, against this list.
 */
export const PEERS = Object.freeze([
  ["puppeteer-core", "25.16.0"],
  ["pagedjs", "0.4.3"],
  ["pdfjs-dist", "6.2.108"],
]);

/** Every input `action.yml` declares, with the default it declares. Nothing else is accepted. */
export const INPUT_DEFAULTS = Object.freeze({
  "paths": "",
  "fail-on-exit": "1,2,3,4",
  "fail-on": "",
  "profile": "",
  "config": "",
  "root": "",
  "allow-network": "",
  "output-dir": "",
  "chrome-path": "",
  "use-project-install": "false",
  "breaklint-tarball": "",
  "annotations": "true",
});

/** Exits that say the check did not run or judged too little. None of them may pass a step. */
export const ALWAYS_FAILING_EXITS = Object.freeze([2, 3, 4]);

export const EXIT_MEANING = Object.freeze({
  0: "checked, coverage met, nothing reached the threshold",
  1: "at least one non-experimental finding reached the threshold",
  2: "invalid invocation",
  3: "infrastructure: the check could not run to the end",
  4: "nothing or too little was judged",
});

export const REPORT_FILES = Object.freeze({
  json: "breaklint.json",
  sarif: "breaklint.sarif",
  junit: "breaklint.junit.xml",
  markdown: "breaklint.md",
});
export const EVIDENCE_DIR = "evidence";
/** What this Action wrote into `output-dir`: `{ format, files: { <relative path>: <SHA-256> } }`. */
export const MANIFEST_FILE = ".breaklint-action-manifest.json";
const MANIFEST_FORMAT = "breaklint-action-manifest/1";
/** Where a run that fails before breaklint starts puts an earlier run's files. */
export const PREVIOUS_DIR = "breaklint-previous";
/** Appended to each name in there, so that a search for `*.sarif` or `*.xml` does not find it. */
const PREVIOUS_SUFFIX = ".previous";

/**
 * The installed package's public projection function. From 0.12.0 the package entry exports
 * `formatReport(report, format, { colour })`, and the Action uses it like any other consumer.
 */
export const PUBLIC_FORMAT_EXPORT = "formatReport";

/**
 * The reporter module of installs before 0.12.0, relative to the package root: a project install
 * (`use-project-install`) may still hold one. Not a public export, so it is used only when the
 * package entry has no `formatReport`; the path is held by `tests/unit/action-runner.test.ts`.
 */
export const REPORTER_MODULE = "dist/report/index.js";

/** GitHub rejects a step summary above 1 MiB; stay well below it and say what was cut. */
export const SUMMARY_LIMIT_BYTES = 900 * 1024;

const INSTALL_MARKER = ".breaklint-action-install";
/** Set once breaklint has been started, so a later failure is not reported as "never ran". */
let breaklintStarted = false;
/** Where breaklint writes; null when no such directory of this run exists. */
let staging = null;
/** Path and SHA-256 of each file this run created in `output-dir`. What others put there is not ours. */
const published = new Map();
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/u;

export class ActionFailure extends Error {
  constructor(exitCode, message) {
    super(message);
    this.exitCode = exitCode;
  }
}
const usage = (message) => new ActionFailure(2, message);
const infrastructure = (message) => new ActionFailure(3, message);

/** Parse `toJSON(inputs)`. Unknown keys, non-string values and control characters are refused. */
export function parseActionInputs(raw) {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw usage("BREAKLINT_ACTION_INPUTS is not set; run this file through action.yml, which passes toJSON(inputs).");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw usage(`BREAKLINT_ACTION_INPUTS is not JSON (${error.message}).`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw usage("BREAKLINT_ACTION_INPUTS must be a JSON object of input names to strings.");
  }
  const unknown = Object.keys(parsed).filter((key) => !Object.hasOwn(INPUT_DEFAULTS, key)).sort();
  if (unknown.length > 0) {
    throw usage(
      `unknown input${unknown.length === 1 ? "" : "s"} ${unknown.map((k) => `'${k}'`).join(", ")}. ` +
        `Accepted: ${Object.keys(INPUT_DEFAULTS).join(", ")}.`,
    );
  }
  const inputs = {};
  for (const [name, fallback] of Object.entries(INPUT_DEFAULTS)) {
    const value = Object.hasOwn(parsed, name) ? parsed[name] : fallback;
    if (typeof value !== "string") throw usage(`input '${name}' must be a string, got ${JSON.stringify(value)}.`);
    const normalised = value.replace(/\r\n?/gu, "\n");
    const multiLine = name === "paths" || name === "allow-network";
    if (CONTROL.test(normalised) || (!multiLine && normalised.includes("\n"))) {
      throw usage(`input '${name}' contains a control character${multiLine ? "" : " or a line break"}.`);
    }
    inputs[name] = normalised.trim() === "" ? fallback : normalised.trim();
  }
  return validateInputs(inputs);
}

function oneOf(name, value, allowed) {
  if (value !== "" && !allowed.includes(value)) {
    throw usage(`input '${name}' must be one of ${allowed.join(", ")}; got '${value}'.`);
  }
  return value;
}

export function splitLines(text) {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/**
 * `fail-on-exit`: which of breaklint's exit codes fail the step. 2, 3 and 4 are mandatory: each
 * says that the requested check did not run or judged too little. Only 1 may be left out.
 */
export function parseFailOnExit(text) {
  const tokens = text.split(/[\s,]+/u).filter(Boolean);
  if (tokens.length === 0) throw usage("input 'fail-on-exit' is empty.");
  const codes = new Set();
  for (const token of tokens) {
    if (!/^[1-4]$/u.test(token)) {
      throw usage(`input 'fail-on-exit' takes breaklint exit codes 1 to 4; '${token}' is not one.`);
    }
    codes.add(Number(token));
  }
  const missing = ALWAYS_FAILING_EXITS.filter((code) => !codes.has(code));
  if (missing.length > 0) {
    throw usage(
      `input 'fail-on-exit' leaves out ${missing.join(", ")}. Exits 2, 3 and 4 always fail the step: ` +
        "they say the check did not run or judged too little, and a gate that passes on them is a " +
        "green over nothing. Only exit 1 (findings) may be left out, e.g. 'fail-on-exit: 2,3,4'.",
    );
  }
  return codes;
}

function validateInputs(inputs) {
  const paths = splitLines(inputs["paths"]);
  if (paths.length === 0) throw usage("input 'paths' is required: one HTML path or bash glob per line.");
  const useProjectInstall = inputs["use-project-install"];
  if (useProjectInstall !== "true" && useProjectInstall !== "false") {
    throw usage(`input 'use-project-install' must be 'true' or 'false'; got '${useProjectInstall}'.`);
  }
  if (useProjectInstall === "true" && inputs["breaklint-tarball"] !== "") {
    throw usage("inputs 'use-project-install' and 'breaklint-tarball' exclude each other.");
  }
  const tarball = inputs["breaklint-tarball"];
  if (tarball !== "" && !tarball.endsWith(".tgz")) {
    throw usage(`input 'breaklint-tarball' must name an npm pack tarball ending in .tgz; got '${tarball}'.`);
  }
  const annotations = inputs["annotations"];
  if (annotations !== "true" && annotations !== "false") {
    throw usage(`input 'annotations' must be 'true' or 'false'; got '${annotations}'.`);
  }
  const chrome = inputs["chrome-path"];
  if (chrome !== "" && !isAbsolute(chrome)) {
    throw usage(`input 'chrome-path' must be an absolute path; got '${chrome}'.`);
  }
  return {
    paths,
    failOnExit: parseFailOnExit(inputs["fail-on-exit"]),
    failOn: oneOf("fail-on", inputs["fail-on"], ["error", "warn", "never"]),
    profile: oneOf("profile", inputs["profile"], ["default", "strict"]),
    config: inputs["config"],
    root: inputs["root"],
    allowNetwork: splitLines(inputs["allow-network"]),
    outputDir: inputs["output-dir"],
    chromePath: chrome,
    useProjectInstall: useProjectInstall === "true",
    tarball,
    annotations: annotations === "true",
  };
}

/** `>=X.Y.Z`, the one form `engines` uses here. Anything else is unreadable, not satisfied. */
export function nodeSatisfies(version, range) {
  const want = /^>=\s*(\d+)\.(\d+)\.(\d+)$/u.exec(String(range).trim());
  const have = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(String(version));
  if (!want || !have) return false;
  for (let i = 1; i <= 3; i += 1) {
    const a = Number(have[i]);
    const b = Number(want[i]);
    if (a !== b) return a > b;
  }
  return true;
}

export function platformRefusal(platform) {
  return platform === "win32"
    ? "breaklint does not support Windows: process termination rests on POSIX process groups. Use a Linux runner."
    : null;
}

/**
 * Expand patterns the way `breaklint <patterns>` in bash would, with `globstar` on and a byte
 * order that does not depend on the runner's locale. A pattern that matches nothing stays
 * literal, as it does in bash, so breaklint itself reports it as a missing input (exit 2).
 * Two spellings of one document (same real directory, same name) are checked once.
 */
export function expandPatterns(patterns, cwd) {
  const script = [
    "shopt -s globstar 2>/dev/null || { echo 'bash without globstar (bash 4 or newer is required)' >&2; exit 97; }",
    "shopt -u nullglob failglob dotglob nocaseglob extglob",
    "IFS=$'\\n'",
    "set +f",
    // Unquoted on purpose: word splitting on newlines, then pathname expansion, and nothing else.
    // The value is never evaluated, so `$(...)`, backticks and `;` inside it stay literal.
    'for pattern in $BREAKLINT_ACTION_PATTERNS; do printf "%s\\0" "$pattern"; done',
  ].join("\n");
  const run = spawnSync("bash", ["--noprofile", "--norc", "-c", script], {
    cwd,
    // A minimal environment: no BASH_ENV, SHELLOPTS or GLOBIGNORE from the job can reach it.
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LC_ALL: "C", BREAKLINT_ACTION_PATTERNS: patterns.join("\n") },
    encoding: "buffer",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (run.error) throw infrastructure(`could not run bash to expand 'paths': ${run.error.message}`);
  if (run.status !== 0) {
    throw infrastructure(`bash could not expand 'paths' (exit ${run.status}): ${run.stderr.toString("utf8").trim()}`);
  }
  const seen = new Set();
  const paths = [];
  for (const entry of run.stdout.toString("utf8").split("\0")) {
    if (entry === "") continue;
    const { key, path } = locateDocument(entry, cwd);
    if (seen.has(key)) continue;
    seen.add(key);
    paths.push(path);
  }
  return paths;
}

/** `path` made absolute without folding `..`, which the file system applies after a symlink. */
function absolutePath(path, cwd) {
  return isAbsolute(path) ? path : `${cwd}/${path}`;
}

/**
 * Which document an expanded path names, and how to name it to breaklint.
 *
 * The directory is resolved by the file system, the file name is kept: a symlinked document stays
 * an entry of its own, because breaklint refuses it (exit 3) and dropping it as a duplicate would
 * hide that. The breaklint this step runs may be older than 0.13.0. Those versions fold `..`
 * lexically when they render and would check `x.html` for `link/../x.html`; only such a path is
 * handed over by its real location.
 */
function locateDocument(entry, cwd) {
  const named = absolutePath(entry, cwd);
  const slash = named.lastIndexOf("/");
  const directory = named.slice(0, slash) || "/";
  try {
    const real = realpathSync.native(directory);
    const key = join(real, named.slice(slash + 1));
    let folded = null;
    try {
      folded = realpathSync.native(resolve(directory));
    } catch {
      // The folded spelling names no directory, so it cannot be the one handed over.
    }
    if (folded === real) return { key, path: entry };
    return { key, path: isAbsolute(entry) ? key : relative(realpathSync.native(cwd), key) };
  } catch {
    // No such directory (an unmatched pattern): breaklint reports it as bash passed it on.
    return { key: entry, path: entry };
  }
}

/** breaklint has no `--`, so an input path must never be able to read as an option. */
export function guardPath(path) {
  return path.startsWith("-") ? `./${path}` : path;
}

export function breaklintArguments({ cli, jsonPath, evidenceDir, inputs, paths }) {
  return [
    cli,
    "--format", "json",
    "--out", jsonPath,
    "--out-dir", evidenceDir,
    ...(inputs.failOn ? ["--fail-on", inputs.failOn] : []),
    ...(inputs.profile ? ["--profile", inputs.profile] : []),
    ...(inputs.config ? ["--config", inputs.config] : []),
    ...(inputs.root ? ["--root", inputs.root] : []),
    ...inputs.allowNetwork.flatMap((origin) => ["--allow-network", origin]),
    ...paths.map(guardPath),
  ];
}

// ---------------------------------------------------------------------------------------------
// Workflow commands, outputs and the step summary.

export function escapeData(text) {
  return String(text).replace(/%/gu, "%25").replace(/\r/gu, "%0D").replace(/\n/gu, "%0A");
}

function escapeProperty(text) {
  return escapeData(text).replace(/:/gu, "%3A").replace(/,/gu, "%2C");
}

function annotate(level, title, message) {
  process.stdout.write(`::${level} title=${escapeProperty(title)}::${escapeData(message)}\n`);
}

/** Print text no workflow command inside of which is honoured. */
export function printUntrusted(text) {
  if (!text) return;
  const token = randomBytes(16).toString("hex");
  process.stdout.write(`::stop-commands::${token}\n`);
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
  process.stdout.write(`::${token}::\n`);
}

function setOutput(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const text = String(value);
  if (!file) {
    process.stdout.write(`breaklint Action output ${name}=${text}\n`);
    return;
  }
  let delimiter;
  do delimiter = `breaklint_${randomBytes(12).toString("hex")}`; while (text.includes(delimiter));
  appendFileSync(file, `${name}<<${delimiter}\n${text}\n${delimiter}\n`);
}

/** A fence longer than any backtick run inside, so no text can close it. */
function fenced(text) {
  const longest = Math.max(2, ...[...String(text).matchAll(/`+/gu)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

export function gateSentence(exitCode, failOnExit) {
  const gated = [...failOnExit].sort((a, b) => a - b).join(", ");
  const meaning = EXIT_MEANING[exitCode] ?? "unknown";
  if (failOnExit.has(exitCode)) {
    return `breaklint exit **${exitCode}** (${meaning}) — this step fails on exits ${gated}.`;
  }
  if (exitCode === 0) return `breaklint exit **0** (${meaning}) — this step passes; it fails on exits ${gated}.`;
  return (
    `breaklint exit **${exitCode}** (${meaning}) — **not gated**: this step fails only on exits ${gated}, ` +
    "so the findings above are reported, not enforced."
  );
}

/** The Markdown for the step summary, cut below GitHub's 1 MiB limit with a pointer to the rest. */
export function summaryText(markdown, trailer, limit = SUMMARY_LIMIT_BYTES) {
  const full = `${markdown.replace(/\n*$/u, "")}\n\n${trailer}\n`;
  if (Buffer.byteLength(full, "utf8") <= limit) return full;
  const note = `\n\n> The report above was cut at ${limit} bytes to fit the step summary. ` +
    "The complete Markdown is in the Action's `markdown-file` output; the canonical JSON in `report-json`.\n\n" +
    `${trailer}\n`;
  let cut = Buffer.from(markdown, "utf8").subarray(0, limit - Buffer.byteLength(note, "utf8")).toString("utf8");
  cut = cut.replace(/\uFFFD$/u, "");
  return `${cut.slice(0, cut.lastIndexOf("\n") + 1)}${note}`;
}

function appendSummary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, text.endsWith("\n") ? `${text}\n` : `${text}\n\n`);
}

// ---------------------------------------------------------------------------------------------
// Resolving and installing breaklint.

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function sha256File(path) {
  return sha256(readFileSync(path));
}

function readVersion(packageDir) {
  try {
    return JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).version ?? null;
  } catch {
    return null;
  }
}

/** The CommonJS lookup chain from `cwd`, which is where breaklint looks for its peers first. */
export function shadowingPeers(cwd) {
  const found = [];
  for (const [name] of PEERS) {
    let dir = resolve(cwd);
    for (;;) {
      const candidate = join(dir, "node_modules", name);
      if (existsSync(join(candidate, "package.json"))) {
        found.push({ name, dir: candidate, version: readVersion(candidate) });
        break;
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return found;
}

function projectInstall(workspace) {
  let packageJson;
  try {
    packageJson = createRequire(join(workspace, "noop.js")).resolve("breaklint/package.json");
  } catch {
    throw infrastructure(
      "use-project-install is true, but breaklint is not installed in this workspace. " +
        "Add breaklint and its peers to devDependencies and run `npm ci` before this step.",
    );
  }
  return { root: dirname(packageJson), nodePath: null };
}

function actionInstall(workspace, inputs) {
  const spec = inputs.tarball
    ? resolve(workspace, inputs.tarball)
    : `breaklint@${ACTION_PACKAGE.version}`;
  let tarballSha256 = null;
  if (inputs.tarball) {
    if (!existsSync(spec) || !statSync(spec).isFile()) {
      throw usage(`input 'breaklint-tarball' names no file: ${inputs.tarball}`);
    }
    tarballSha256 = sha256File(spec);
  }
  const specs = [spec, ...PEERS.map(([name, version]) => `${name}@${version}`)];
  // Reused within a job when the same bytes were installed the same way; anything else reinstalls.
  const key = createHash("sha256")
    .update(JSON.stringify({ specs, tarballSha256, node: process.versions.node, platform: process.platform }))
    .digest("hex");
  const base = process.env.RUNNER_TEMP || tmpdir();
  const dir = join(base, "breaklint-action", key.slice(0, 20));
  const marker = join(dir, INSTALL_MARKER);
  const reused = existsSync(marker) && readFileSync(marker, "utf8") === key;
  if (!reused) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name: "breaklint-action-install", private: true }, null, 2)}\n`);
    process.stdout.write(`breaklint Action: installing ${specs.map((s) => (s === spec && inputs.tarball ? inputs.tarball : s)).join(" ")}\n`);
    const npm = spawnSync(
      "npm",
      ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock", "--loglevel=error", ...specs],
      {
        cwd: dir,
        stdio: ["ignore", "inherit", "inherit"],
        // puppeteer-core never downloads a browser; the flags hold if a peer ever pulls in one that would.
        env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: "1", PUPPETEER_SKIP_CHROMIUM_DOWNLOAD: "1" },
      },
    );
    if (npm.error) throw infrastructure(`could not run npm to install breaklint: ${npm.error.message}`);
    if (npm.status !== 0) throw infrastructure(`npm install of breaklint and its peers failed (exit ${npm.status}).`);
  } else {
    process.stdout.write("breaklint Action: reusing the install made earlier in this job\n");
  }
  const root = join(dir, "node_modules", "breaklint");
  const installed = readVersion(root);
  if (installed === null) throw infrastructure(`npm reported success, but ${root} holds no breaklint package.`);
  if (!inputs.tarball && installed !== ACTION_PACKAGE.version) {
    throw infrastructure(`npm installed breaklint ${installed}, but this Action ref pins ${ACTION_PACKAGE.version}.`);
  }
  for (const [name, version] of PEERS) {
    const got = readVersion(join(dir, "node_modules", name));
    if (got !== version) throw infrastructure(`peer ${name}: expected ${version}, installed ${got ?? "nothing"}.`);
  }
  if (!reused) writeFileSync(marker, key);
  return { root, nodePath: join(dir, "node_modules") };
}

function resolveChrome(inputs) {
  if (inputs.chromePath) {
    if (!existsSync(inputs.chromePath) || !statSync(inputs.chromePath).isFile()) {
      throw usage(`input 'chrome-path' names no file: ${inputs.chromePath}`);
    }
    return inputs.chromePath;
  }
  const fromEnv = process.env.BREAKLINT_CHROME;
  if (fromEnv) {
    // breaklint itself would fall back to its own candidates; the Action does not let a browser
    // other than the one the job named do the rendering.
    if (!existsSync(fromEnv) || !statSync(fromEnv).isFile()) {
      throw infrastructure(`BREAKLINT_CHROME is set to ${fromEnv}, which is not a file.`);
    }
    return fromEnv;
  }
  // The runner images put Google Chrome on PATH. Without one, breaklint's own resolver decides
  // and names every place it looked.
  for (const name of ["google-chrome", "google-chrome-stable"]) {
    for (const dir of (process.env.PATH ?? "").split(":")) {
      const candidate = join(dir || ".", name);
      if (isAbsolute(candidate) && existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}

/** The file the package's own `exports["."]` names for `import`, or null when it names none. */
function publicEntryFile(root) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return null;
  }
  const dot = manifest?.exports?.["."];
  const target = typeof dot === "string" ? dot : dot?.import ?? dot?.default;
  if (typeof target !== "string" || !target.startsWith("./") || target.split("/").includes("..")) return null;
  const file = join(root, ...target.slice(2).split("/"));
  return existsSync(file) ? file : null;
}

/**
 * `{ render(report, format, options), source }`: the package's public `formatReport` when its
 * entry exports one, otherwise the pre-0.12.0 reporter module. `source` says which was used.
 *
 * `formatReport` checks its input, and the report it gets here is the one breaklint has just
 * written for this run: its exit code is the verdict. Should that report ever fail the check (a
 * shape the reader refuses on purpose, such as a non-finite measurement written as null), the
 * verdict must not turn into an Action failure. The projection then falls back to the unvalidated
 * reporter module and says so once with a ::warning annotation. Anything else formatReport throws,
 * and a build without the module, still ends the step.
 */
export async function loadReporters(root) {
  const entry = publicEntryFile(root);
  const file = join(root, ...REPORTER_MODULE.split("/"));
  if (entry) {
    const api = await import(pathToFileURL(entry).href);
    if (typeof api[PUBLIC_FORMAT_EXPORT] === "function") {
      const unvalidated = existsSync(file) ? await import(pathToFileURL(file).href) : null;
      let warned = false;
      const render = (report, format, options = {}) => {
        try {
          return api[PUBLIC_FORMAT_EXPORT](report, format, options);
        } catch (error) {
          if (!(error instanceof TypeError) || typeof unvalidated?.render !== "function") throw error;
          if (!warned) {
            warned = true;
            annotate(
              "warning",
              "breaklint Action: report projected without its input check",
              `${PUBLIC_FORMAT_EXPORT}() refused the report this run wrote (${error.message}); ` +
                `SARIF, JUnit, Markdown and the log summary were projected from ${REPORTER_MODULE} instead. The verdict is unchanged.`,
            );
          }
          return unvalidated.render(report, format, options);
        }
      };
      return { render, source: "public" };
    }
  }
  if (!existsSync(file)) {
    throw infrastructure(`this breaklint build exports no ${PUBLIC_FORMAT_EXPORT}() and has no reporter module at ${REPORTER_MODULE}; the Action cannot project SARIF, JUnit or Markdown from it.`);
  }
  const reporters = await import(pathToFileURL(file).href);
  if (typeof reporters.render !== "function") {
    throw infrastructure("the installed breaklint reporter module exports no render(); the Action cannot project SARIF, JUnit or Markdown from it.");
  }
  return { render: reporters.render, source: "legacy" };
}

// ---------------------------------------------------------------------------------------------
// The run.

function outputDirectory(workspace, requested) {
  return resolve(workspace, requested || join(process.env.RUNNER_TEMP || tmpdir(), "breaklint-report"));
}

/**
 * `lstat`, or null when nothing is there. A symlink is reported as itself and never followed. As
 * bigint: an inode number above 2^53 is rounded as a double, and two files then look like one.
 */
function entryAt(path) {
  return lstatSync(path, { throwIfNoEntry: false, bigint: true }) ?? null;
}

function sameObject(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

/** The change time also tells a write that put the modification time back. */
function sameState(a, b) {
  return sameObject(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** `output-dir` as this run first saw it, itself and not what it links to. */
let root = null;

/** False once another process has put something else in the place of `output-dir`. */
function sameRoot(outputDir) {
  const now = entryAt(outputDir);
  root ??= now;
  return now !== null && sameObject(now, root);
}

/**
 * Delete a file only while it is still the one that was inspected, in the directories it was
 * inspected in (`within`); false when it is not. This narrows the time in which another process can
 * put its own file there to the calls below. It does not close it: Node has no call that compares
 * and deletes in one step.
 */
function removeInspected(path, seen, within = []) {
  for (const directory of within) {
    const now = entryAt(directory.path);
    if (now && !sameObject(now, directory.seen)) return false;
  }
  const now = entryAt(path);
  if (now === null) return true;
  if (seen === null || !sameState(now, seen)) return false;
  unlinkSync(path);
  return true;
}

/**
 * Create a file: neither through a link nor over a file that appeared since the output was
 * inspected (`wx`). A write that fails takes back what it began, so no cut report stays behind.
 */
function createFile(path, data, mode = 0o666) {
  const file = openSync(path, "wx", mode);
  try {
    writeFileSync(file, data);
    return fstatSync(file, { bigint: true });
  } catch (error) {
    const now = entryAt(path);
    if (now && sameObject(now, fstatSync(file, { bigint: true }))) unlinkSync(path);
    throw error;
  } finally {
    closeSync(file);
  }
}

/** The real location of a path that may not exist yet: its deepest existing ancestor, resolved. */
function physicalPath(path) {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(physicalPath(parent), basename(path));
  }
}

/** Whether this Action can have written `path`: a report, a file in `evidence/`, or one of them set aside. */
function isActionPath(path) {
  const aside = path.startsWith(`${PREVIOUS_DIR}/`);
  if (aside && !path.endsWith(PREVIOUS_SUFFIX)) return false;
  const [top, ...below] = (aside ? path.slice(PREVIOUS_DIR.length + 1, -PREVIOUS_SUFFIX.length) : path).split("/");
  if (below.length === 0) return Object.values(REPORT_FILES).includes(top);
  return top === EVIDENCE_DIR && below.every((segment) => !["", ".", ".."].includes(segment));
}

/**
 * The record of an earlier run, or null unless every part of it is what `writeManifest()` writes:
 * a record that is wrong in one place proves nothing in the others. A complete record forged by
 * somebody who controls the workspace is out of scope: whoever can write it can delete the files.
 */
function manifestFiles(parsed) {
  if (parsed === null || typeof parsed !== "object" || parsed.format !== MANIFEST_FORMAT) return null;
  const { files } = parsed;
  if (Object.keys(parsed).length !== 2 || files === null || typeof files !== "object" || Array.isArray(files)) return null;
  const entries = Object.entries(files);
  const valid = entries.every(([path, digest]) => isActionPath(path) && typeof digest === "string" && /^[0-9a-f]{64}$/u.test(digest));
  return valid ? new Map(entries) : null;
}

function readManifest(outputDir) {
  const path = join(outputDir, MANIFEST_FILE);
  const record = entryAt(path);
  if (!record) return { state: "absent", files: new Map(), record };
  let files = null;
  try {
    if (record.isFile()) files = manifestFiles(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    // Not JSON or not readable: handled like a record of an unknown format.
  }
  return files ? { state: "read", files, record } : { state: "unreadable", files: new Map(), record };
}

function manifestText(files) {
  return `${JSON.stringify({ format: MANIFEST_FORMAT, files: Object.fromEntries(files) }, null, 2)}\n`;
}

/** Through a temporary file, so that a run killed here leaves the old record or the new one, never none. */
function replaceManifest(outputDir, seen, files) {
  const path = join(outputDir, MANIFEST_FILE);
  const next = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  createFile(next, manifestText(files));
  const now = entryAt(path);
  if (!sameRoot(outputDir) || now === null || !sameState(now, seen)) {
    unlinkSync(next);
    throw new Error(`${path} was changed by another process`);
  }
  renameSync(next, path);
  return entryAt(path);
}

function appeared(path) {
  return infrastructure(
    `${path} appeared while breaklint was running, so it was left alone and this run's file was not written there. ` +
      "Move or delete it, and make sure that nothing else writes to 'output-dir' during the run.",
  );
}

/** Place one file of this run in `output-dir`. The digest is that of the bytes written, not of what is found there later. */
function publish(outputDir, name, data, mode) {
  const path = join(outputDir, name);
  try {
    createFile(path, data, mode);
  } catch (error) {
    throw error.code === "EEXIST" ? appeared(path) : error;
  }
  published.set(name, sha256(data));
}

/** Place breaklint's own files, also those of a failed run: they show how far it came. */
function publishStaged(outputDir) {
  mkdirSync(outputDir, { recursive: true });
  const visit = (name) => {
    const staged = join(staging, name);
    const stat = entryAt(staged);
    if (stat?.isDirectory()) {
      if (!ensureRealDirectory(outputDir, name)) throw appeared(join(outputDir, name));
      for (const child of readdirSync(staged).sort()) visit(`${name}/${child}`);
    } else if (stat?.isFile()) {
      publish(outputDir, name, readFileSync(staged), Number(stat.mode & 0o777n));
    }
  };
  for (const name of [REPORT_FILES.json, EVIDENCE_DIR]) visit(name);
}

/** In the runner's temporary directory: GitHub empties it after the job, also when this process was killed. */
function createStaging() {
  const base = process.env.RUNNER_TEMP || tmpdir();
  mkdirSync(base, { recursive: true });
  staging = mkdtempSync(join(base, "breaklint-action-run-"));
}

function removeStaging() {
  if (staging === null) return;
  try {
    rmSync(staging, { recursive: true, force: true });
  } catch (error) {
    annotate("warning", "breaklint Action: temporary directory left", `${staging} could not be deleted (${error.message}). Nothing needs it any more.`);
  }
  staging = null;
}

/**
 * What stands where this run writes. `own`: files the manifest lists and whose bytes still match.
 * `directories`: the ones around them, innermost first. `foreign`: everything else, each with the
 * reason it is not removed. `seen` and `record` identify what was inspected; they are read before
 * the bytes, so a file changed while it was being hashed counts as changed; `within` does the same
 * for the directories a file lies in, one of which may become a link. The walk covers only the
 * names the Action uses, so a manifest cannot point it at any other file. Unknown files in
 * `breaklint-previous/` are not in the way of a run.
 */
function inspectOutput(outputDir) {
  if (!sameRoot(outputDir)) throw new Error(`${outputDir} was replaced by another process`);
  const outermost = [{ path: outputDir, seen: root }];
  const { state, files, record } = readManifest(outputDir);
  const own = [];
  const directories = [];
  const foreign = state === "unreadable" ? [{ path: MANIFEST_FILE, why: "is not a record this Action can read" }] : [];
  const visit = (path, within) => {
    const absolute = join(outputDir, path);
    const stat = entryAt(absolute);
    if (!stat) return;
    const top = path.split("/")[0];
    if (state === "read" && stat.isDirectory() && (top === EVIDENCE_DIR || top === PREVIOUS_DIR)) {
      for (const name of readdirSync(absolute).sort()) visit(`${path}/${name}`, [...within, { path: absolute, seen: stat }]);
      directories.push({ path, seen: stat });
    } else if (stat.isFile() && files.has(path) && files.get(path) === sha256File(absolute)) {
      own.push({ path, seen: stat, within });
    } else if (top !== PREVIOUS_DIR) {
      const why = files.has(path)
        ? "was changed after this Action wrote it"
        : state === "read"
          ? "was not written by this Action"
          : "already exists, and no record shows that this Action wrote it (releases before 0.12.1 and cancelled runs leave none)";
      foreign.push({ path, why });
    }
  };
  for (const name of [...Object.values(REPORT_FILES), EVIDENCE_DIR, PREVIOUS_DIR]) visit(name, outermost);
  return { files, record, own, directories, foreign };
}

function listed(paths) {
  return paths.length > 6 ? `${paths.slice(0, 5).join(", ")} and ${paths.length - 5} more` : paths.join(", ");
}

/**
 * A document or config inside a path this run replaces is refused, also when it is named through a
 * symlink. A path at which nothing exists is left to breaklint, which reports the missing input.
 * A config breaklint finds by itself needs no check of its own: inside `evidence/` it is a file
 * the manifest does not list.
 */
function refuseInputsInOutput(outputDir, workspace, inputs, paths) {
  const base = physicalPath(outputDir);
  const replaced = [...Object.values(REPORT_FILES), EVIDENCE_DIR, PREVIOUS_DIR, MANIFEST_FILE].map((name) => join(base, name));
  const check = (what, path) => {
    const named = absolutePath(path, workspace);
    for (const location of [physicalPath(named), physicalPath(resolve(named))]) {
      const hit = replaced.find((target) => location === target || location.startsWith(`${target}/`));
      if (hit && entryAt(location)) {
        throw usage(
          `${what} '${path}' is in the way: this Action replaces ${hit} on every run. ` +
            "Move it, or set 'output-dir' to another directory.",
        );
      }
    }
  };
  for (const path of paths) check("the document", path);
  if (inputs.config) check("the config", inputs.config);
  if (inputs.root) check("the root", inputs.root);
}

/** Exit 2 over a file this run may not remove. */
function inTheWay(outputDir, { path, why }, others = []) {
  const failure = usage(
    `${join(outputDir, path)} ${why}, so it was left alone and breaklint did not run. ` +
      "Delete it if it is left over from an earlier run, move it if you need it, or set 'output-dir' to another directory." +
      (others.length > 0 ? ` The same applies to: ${listed(others.map((entry) => entry.path))}.` : ""),
  );
  failure.namesLeftovers = true;
  return failure;
}

/** Remove what an earlier run wrote, or stop with exit 2 before removing anything. */
function removeEarlierRun(outputDir) {
  const { record, own, directories, foreign } = inspectOutput(outputDir);
  if (foreign.length > 0) throw inTheWay(outputDir, foreign[0], foreign.slice(1));
  const remove = ({ path, seen, within }) => {
    if (!removeInspected(join(outputDir, path), seen, within) && !path.startsWith(`${PREVIOUS_DIR}/`)) {
      throw inTheWay(outputDir, { path, why: "was changed while the Action was clearing earlier reports" });
    }
  };
  own.forEach(remove);
  removeEmptyDirectories(outputDir, directories);
  // Last: an interrupted removal still finds its record.
  remove({ path: MANIFEST_FILE, seen: record, within: [{ path: outputDir, seen: root }] });
}

function removeEmptyDirectories(outputDir, directories) {
  for (const { path, seen } of directories) {
    const absolute = join(outputDir, path);
    const now = entryAt(absolute);
    if (now && sameObject(now, seen) && readdirSync(absolute).length === 0) rmdirSync(absolute);
  }
}

/**
 * A run that fails before breaklint starts must not leave an earlier report where this run's would
 * be. Deleting is not allowed yet, so the files an earlier run is proven to have written move to
 * `breaklint-previous/`, and what cannot be proven is named, unless the failure already names it.
 * Returns the sentences to add to the failure message.
 */
function setAsideEarlierRun(outputDir, nameLeftovers) {
  if (!existsSync(outputDir) || !statSync(outputDir).isDirectory()) return "";
  const { files, record, own, directories, foreign } = inspectOutput(outputDir);
  const left = foreign.map(({ path }) => path).filter((path) => path !== MANIFEST_FILE);
  const moves = [];
  for (const { path, seen, within } of own.filter((entry) => !entry.path.startsWith(`${PREVIOUS_DIR}/`))) {
    const target = `${PREVIOUS_DIR}/${path}${PREVIOUS_SUFFIX}`;
    // A place that is taken stays off the record: the file there may be the user's own backup.
    if (!ensureRealDirectory(outputDir, dirname(target)) || !isFree(join(outputDir, target))) left.push(path);
    else moves.push({ path, seen, within, target });
  }
  let moved = 0;
  if (moves.length > 0) {
    // A new place goes on record once it is filled, and before the original is deleted. Killed in
    // between, the Action leaves a copy without a record, which stays; never a claim on a place it
    // did not fill, where the user may put a file of their own.
    let seen = record;
    const keepRecord = () => { seen = replaceManifest(outputDir, seen, files); };
    for (const move of moves) {
      if (moveInspected(outputDir, move, files, keepRecord)) moved += 1;
      else left.push(move.path);
    }
    keepRecord();
    removeEmptyDirectories(outputDir, directories.filter(({ path }) => path.split("/")[0] === EVIDENCE_DIR));
  }
  return [
    ...(moved > 0 ? [`The files of an earlier run were moved to ${join(outputDir, PREVIOUS_DIR)}.`] : []),
    ...(nameLeftovers && left.length > 0 ? [`These files in ${outputDir} are not from this run: ${listed(left)}.`] : []),
  ].join(" ");
}

/**
 * Move one recorded file, and its entry in `files`, to `target`; false when something else stands at
 * either place by now. Not `rename`, which would replace a file that appeared at the target.
 */
function moveInspected(outputDir, { path, seen, within, target }, files, keepRecord) {
  const from = join(outputDir, path);
  const digest = files.get(path);
  const data = readFileSync(from);
  if (sha256(data) !== digest) return false;
  // Again, now that the file was read: its new place may have become a link.
  if (!sameRoot(outputDir) || !ensureRealDirectory(outputDir, dirname(target))) return false;
  try {
    createFile(join(outputDir, target), data, Number(seen.mode & 0o777n));
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
  files.set(target, digest);
  keepRecord();
  if (!removeInspected(from, seen, within)) return false;
  files.delete(path);
  return true;
}

/** Whether a file can be created at `path`; a name the file system does not take is not free either. */
function isFree(path) {
  try {
    return entryAt(path) === null;
  } catch (error) {
    if (error.code === "ENAMETOOLONG") return false;
    throw error;
  }
}

/** Create `path` under `outputDir` one level at a time; false when a level is no real directory. */
function ensureRealDirectory(outputDir, path) {
  let absolute = outputDir;
  for (const segment of path.split("/")) {
    absolute = join(absolute, segment);
    const stat = entryAt(absolute);
    if (!stat) mkdirSync(absolute);
    else if (!stat.isDirectory()) return false;
  }
  return true;
}

/** The `output-dir` of inputs that were refused, as far as it can be read; null otherwise. */
function requestedOutputDirectory(workspace, raw) {
  try {
    const requested = JSON.parse(raw)["output-dir"] ?? "";
    return typeof requested === "string" && !/[\n\r]/u.test(requested.trim()) && !CONTROL.test(requested)
      ? outputDirectory(workspace, requested.trim())
      : null;
  } catch {
    return null;
  }
}

function finish(exitCode, failOnExit, summary) {
  setOutput("exit-code", exitCode);
  appendSummary(summary);
  process.exitCode = failOnExit.has(exitCode) ? exitCode : 0;
}

function actionError(failure, failOnExit, note) {
  const code = failure instanceof ActionFailure ? failure.exitCode : 3;
  const reason = failure instanceof Error ? failure.message : String(failure);
  // On its own line: a reason may end with a path, which must not run into the note.
  const message = note ? `${reason}\n${note}` : reason;
  annotate("error", `breaklint Action: exit ${code}`, message);
  setOutput("verdict", breaklintStarted ? "infrastructure" : "not-run");
  const what = breaklintStarted
    ? "breaklint ran, but what it left is not a verdict the Action can pass on."
    : "The Action stopped before breaklint ran.";
  finish(code, failOnExit, `# breaklint — no report (exit ${code})\n\n${what}\n\n${fenced(message)}\n\n${gateSentence(code, failOnExit)}`);
}

export async function main() {
  // Until the inputs are read, the default gate applies to the Action's own failures.
  let failOnExit = parseFailOnExit(INPUT_DEFAULTS["fail-on-exit"]);
  const workspace = resolve(process.env.GITHUB_WORKSPACE || process.cwd());
  let outputDir = null;
  try {
    const refusal = platformRefusal(process.platform);
    if (refusal) throw infrastructure(refusal);
    const inputs = parseActionInputs(process.env.BREAKLINT_ACTION_INPUTS);
    failOnExit = inputs.failOnExit;
    outputDir = outputDirectory(workspace, inputs.outputDir);
    await runAction(inputs, workspace, outputDir);
  } catch (failure) {
    if (!(failure instanceof ActionFailure)) {
      // A stack can quote a path or a message that came from a document: no workflow commands.
      printUntrusted(failure instanceof Error ? failure.stack ?? failure.message : String(failure));
    }
    let note = "";
    if (!breaklintStarted) {
      if (outputDir === null) outputDir = requestedOutputDirectory(workspace, process.env.BREAKLINT_ACTION_INPUTS);
      try {
        note = outputDir === null ? "" : setAsideEarlierRun(outputDir, !failure?.namesLeftovers);
      } catch (error) {
        note = `Files of an earlier run may still be in ${outputDir} (${error.message}); they are not from this run.`;
      }
    }
    actionError(failure, failOnExit, note);
  }
  removeStaging();
  if (!breaklintStarted) return;
  try {
    createFile(join(outputDir, MANIFEST_FILE), manifestText(published));
  } catch (error) {
    // The verdict stands; only the next run's clean-up is affected.
    annotate(
      "warning",
      "breaklint Action: no record of the files written",
      `${join(outputDir, MANIFEST_FILE)} could not be written (${error.message}). The next run into this directory will ask you to remove the reports.`,
    );
  }
}

async function runAction(inputs, workspace, outputDir) {
  if (existsSync(outputDir) && !statSync(outputDir).isDirectory()) {
    throw usage(`input 'output-dir' names a file, not a directory: ${inputs.outputDir}`);
  }
  mkdirSync(outputDir, { recursive: true });
  const files = Object.fromEntries(Object.entries(REPORT_FILES).map(([format, name]) => [format, join(outputDir, name)]));
  const evidenceDir = join(outputDir, EVIDENCE_DIR);
  setOutput("output-dir", outputDir);

  const engines = ACTION_PACKAGE.engines?.node ?? "";
  if (!nodeSatisfies(process.versions.node, engines)) {
    throw infrastructure(
      `breaklint needs Node ${engines || "(unreadable engines field)"}; this runner has ${process.version}. ` +
        "Add actions/setup-node with node-version 24 before this step.",
    );
  }

  const chrome = resolveChrome(inputs);
  if (chrome) setOutput("chrome-path", chrome);
  const installation = inputs.useProjectInstall ? projectInstall(workspace) : actionInstall(workspace, inputs);
  const version = readVersion(installation.root);
  setOutput("breaklint-version", version ?? "");
  if (installation.nodePath) {
    for (const peer of shadowingPeers(workspace)) {
      annotate(
        "warning",
        "breaklint Action: peer shadowed",
        `${peer.name}@${peer.version ?? "unknown"} in the workspace is resolved before the Action's pinned copy. ` +
          "breaklint looks for its peers from the working directory first. Pin the peers in your project and set " +
          "use-project-install: true, or remove the other copy.",
      );
    }
  }
  const reporters = await loadReporters(installation.root);

  const paths = expandPatterns(inputs.paths, workspace);
  refuseInputsInOutput(outputDir, workspace, inputs, paths);
  createStaging();
  removeEarlierRun(outputDir);
  const cli = join(installation.root, "dist", "cli", "index.js");
  const args = breaklintArguments({
    cli, jsonPath: join(staging, REPORT_FILES.json), evidenceDir: join(staging, EVIDENCE_DIR), inputs, paths,
  });
  const env = { ...process.env, PUPPETEER_SKIP_DOWNLOAD: "1", PUPPETEER_SKIP_CHROMIUM_DOWNLOAD: "1" };
  if (chrome) env.BREAKLINT_CHROME = chrome;
  if (installation.nodePath) {
    env.NODE_PATH = process.env.NODE_PATH ? `${installation.nodePath}:${process.env.NODE_PATH}` : installation.nodePath;
  }
  process.stdout.write(`breaklint Action: breaklint ${version} over ${paths.length} path(s); Chrome: ${chrome ?? "breaklint's own lookup"}\n`);
  // breaklint's own "report written to" line names the staging directory.
  process.stdout.write(`breaklint Action: breaklint writes to ${staging} first; its files are then placed in ${outputDir}\n`);

  // The marker has to reach the runner before the first byte breaklint writes, and both of
  // breaklint's streams go to this one stdout so no line can overtake it on another pipe.
  const token = randomBytes(16).toString("hex");
  await new Promise((done) => process.stdout.write(`::stop-commands::${token}\n`, done));
  breaklintStarted = true;
  const child = spawnSync(process.execPath, args, { cwd: workspace, env, stdio: ["ignore", 1, 1] });
  // Leading newline: a last line breaklint left unterminated would otherwise swallow the marker,
  // and the runner would ignore every workflow command after it, the Action's own included.
  process.stdout.write(`\n::${token}::\n`);
  publishStaged(outputDir);

  if (child.error) throw infrastructure(`could not start breaklint: ${child.error.message}`);
  if (child.signal) throw infrastructure(`breaklint was terminated by ${child.signal}; no verdict exists.`);
  const status = child.status;
  if (!Number.isInteger(status) || status < 0 || status > 4) {
    throw infrastructure(`breaklint exited ${status}, which is not one of its exit codes (0-4).`);
  }

  let report = null;
  if (published.has(REPORT_FILES.json)) {
    try {
      report = JSON.parse(readFileSync(join(staging, REPORT_FILES.json), "utf8"));
    } catch (error) {
      throw infrastructure(`breaklint exited ${status} and wrote a report that is not JSON (${error.message}).`);
    }
  }
  if (report === null) {
    // Exit 2 and a pre-render exit 3 never write a report. A 0 or a 1 without one is not a
    // verdict: an uncaught crash in node also exits 1, and must not read as "findings".
    if (status === 0 || status === 1) {
      throw infrastructure(`breaklint exited ${status} without writing its report; that is no verdict.`);
    }
    annotate("error", `breaklint: exit ${status}`, `${EXIT_MEANING[status]}; breaklint wrote no report (see the log above).`);
    setOutput("verdict", status === 2 ? "usage" : status === 3 ? "infrastructure" : "insufficient-coverage");
    finish(
      status,
      inputs.failOnExit,
      `# breaklint — no report (exit ${status})\n\nbreaklint ended before it wrote a report: ${EXIT_MEANING[status]}. ` +
        "Its own message is in the step log.\n\n" + gateSentence(status, inputs.failOnExit),
    );
    return;
  }
  if (report.exitCode !== status) {
    throw infrastructure(`breaklint exited ${status}, but its report says ${JSON.stringify(report.exitCode)}; the two must agree.`);
  }

  const rendered = {
    sarif: reporters.render(report, "sarif"),
    junit: reporters.render(report, "junit"),
    // The file is the complete Markdown (`markdown-file` promises it uncut); the step summary is
    // the capped projection, which fits GitHub's limits and points at the JSON for the rest.
    markdown: reporters.render(report, "markdown", { uncapped: true }),
    summary: reporters.render(report, "markdown"),
  };
  JSON.parse(rendered.sarif);
  for (const format of ["sarif", "junit", "markdown"]) publish(outputDir, REPORT_FILES[format], rendered[format]);
  printUntrusted(reporters.render(report, "console", { colour: false }));
  // The Action's own annotation first: GitHub shows at most 10 error and 10 warning annotations
  // per step, and per-finding ones printed before it could push the gate statement out of view.
  if (status !== 0) {
    annotate(
      inputs.failOnExit.has(status) ? "error" : "warning",
      `breaklint: exit ${status}`,
      `${EXIT_MEANING[status]} — verdict ${report.runVerdict}, ${report.findings?.length ?? 0} finding(s), ` +
        `${report.pagesAnalysed} page(s) analysed.${inputs.failOnExit.has(status) ? "" : " Not gated by this step."}`,
    );
  }
  if (inputs.annotations) emitAnnotations(reporters, report);

  setOutput("verdict", report.runVerdict);
  setOutput("report-json", files.json);
  setOutput("sarif-file", files.sarif);
  setOutput("junit-file", files.junit);
  setOutput("markdown-file", files.markdown);
  if (existsSync(join(staging, EVIDENCE_DIR))) setOutput("evidence-dir", evidenceDir);

  const trailer = gateSentence(status, inputs.failOnExit);
  finish(status, inputs.failOnExit, summaryText(rendered.summary, trailer));
}

/**
 * One `::error` / `::warning` per finding at its source location, from breaklint's own `github`
 * format, so a pull request shows each finding on the line that produced it. The projection
 * escapes every document-supplied string, and it is written after the stop-commands block ends,
 * where the runner reads workflow commands. A breaklint older than 0.12.0 has no `github` format
 * (its render() throws or, in 0.11.x, returns undefined); the run then goes on without annotations
 * and says so once.
 */
export function emitAnnotations(reporters, report) {
  const unavailable = (reason) => {
    process.stdout.write(`breaklint Action: no per-finding annotations (${reason}); this breaklint has no github format.\n`);
    return false;
  };
  let text;
  try {
    text = reporters.render(report, "github");
  } catch (error) {
    return unavailable(error instanceof Error ? error.message : String(error));
  }
  // 0.11.x renders an unknown format as undefined rather than throwing.
  if (typeof text !== "string") return unavailable(`render() returned ${text === null ? "null" : typeof text} for github`);
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
  return true;
}

function isSameFile(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
}

const invokedDirectly = Boolean(process.argv[1]) && isSameFile(process.argv[1], fileURLToPath(import.meta.url));
if (invokedDirectly) await main();
