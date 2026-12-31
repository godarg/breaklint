/**
 * Runs the CLI over one split of a frozen corpus, one document per process, and counts how many
 * documents were finished.
 *
 *   node tests/tools/corpus-measure.mjs --corpus <dir> --split dev|holdout --cli <dist/cli/index.js>
 *        --out <new dir> [--package C|E|regression] [--reason "<text>"] [--args="<extra CLI options>"]
 *        [--lock <dir>]
 *
 * The corpora are not in this repository. `<dir>` holds `manifest.jsonl` and `FROZEN.sha256`; the
 * folder above it holds `eligible.json` and `holdout-ledger.jsonl`. A second start with the same
 * `--out` continues. `--lock` names a directory that is created around every document, for a
 * machine that several runs share. `--args` is split at spaces; it needs the equals sign, because
 * its value begins with a dash. The renderer peers are those of the build under test.
 *
 * A holdout can be used once per package: whoever has seen its results can build towards them. So
 * a holdout run is entered in the ledger before its first document, a second one is refused, and
 * its lines per document are sealed: the terminal and `summary.json` hold counts only.
 *
 * Exit codes: 0 done; 1 a regression run differs from the acceptance; 2 refused, or the corpus or
 * the build changed during the run.
 *
 * The acceptance tools import the freeze check, the selection, the ledger and the outcome from here.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmdirSync, rmSync, truncateSync, writeFileSync,
} from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const MAX_PER_TEMPLATE = 5;
/** A document with less text in the normal flow could not show a false loss, so it proves nothing. */
export const MIN_FLOW_CHARACTERS = 500;
export const MIN_FLOW_SHARE = 0.5;
/**
 * The lowest judged share the product's gate may be set to. The product's own gate decides
 * (`env/text-comparison-unavailable` in the report); this holds for a build that has none yet.
 */
export const LOWEST_JUDGED_FLOOR = 0.9;
const OUTCOMES = ["finished", "aborted", "comparisonUnavailable", "tooLittleJudged", "tooLittleFlowText"];
/** The document budget of the CLI when `--args` sets none, and what the process gets beyond it. */
const DEFAULT_BUDGET_MS = 600_000;
const EXIT_GRACE_MS = 60_000;
/** Between two documents, so that others who wait for the shared lock get it. */
const LOCK_PAUSE_MS = 5_000;

export class Refusal extends Error {}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const jsonLines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tally = (values) => Object.fromEntries([...new Set(values)].sort().map((value) => [value, values.filter((v) => v === value).length]));

/** Compares every file of the corpus with `FROZEN.sha256` and returns the digest of that list. */
export function checkFrozen(corpus) {
  const listPath = join(corpus, "FROZEN.sha256");
  if (!existsSync(listPath)) throw new Refusal(`the corpus is not frozen: ${listPath} is missing`);
  const list = readFileSync(listPath);
  const frozen = new Map(list.toString("utf8").split("\n").filter(Boolean).map((line) => [line.slice(66), line.slice(0, 64)]));
  const problems = [];
  for (const entry of readdirSync(corpus, { recursive: true, withFileTypes: true })) {
    // Finder writes .DS_Store into any folder it shows; no document reads it.
    if (entry.isDirectory() || entry.name === ".DS_Store") continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(corpus, path);
    if (path === listPath) continue;
    if (!frozen.has(name)) problems.push(`${name} is not in the list`);
    else if (!entry.isFile() || sha256(readFileSync(path)) !== frozen.get(name)) problems.push(`${name} changed`);
    frozen.delete(name);
  }
  for (const name of frozen.keys()) problems.push(`${name} is missing`);
  if (problems.length > 0) throw new Refusal(`the corpus differs from FROZEN.sha256 in ${problems.length} files: ${problems.slice(0, 3).join("; ")}`);
  return sha256(list);
}

/** All Wikipedia editions share one skin, and so do all Wikisource editions. */
const templateOf = (row) => row.template ?? row.stylesheet_group.replace(/^(wikipedia|wikisource)-.*$/u, "$1");

/**
 * The documents of one split that count: at most five per template, the first five by id, so that
 * the choice cannot depend on a result. The frozen `eligible.json` must name the same ones.
 */
export function selectDocuments(corpus, split) {
  const taken = {};
  const chosen = jsonLines(join(corpus, "manifest.jsonl"))
    .filter((row) => row.split === split)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((row) => ({ id: row.id, file: join(corpus, row.file), template: templateOf(row) }))
    .filter(({ template }) => (taken[template] = (taken[template] ?? 0) + 1) <= MAX_PER_TEMPLATE);
  const eligiblePath = join(dirname(corpus), "eligible.json");
  const eligible = existsSync(eligiblePath) ? JSON.parse(readFileSync(eligiblePath, "utf8")).corpora?.[basename(corpus)] : undefined;
  const listed = Object.values(eligible?.splits?.[split]?.ids ?? {}).flat().sort();
  if (eligible?.frozenSha256 !== sha256(readFileSync(join(corpus, "FROZEN.sha256"))) || !same(listed, chosen.map(({ id }) => id))) {
    throw new Refusal(`${eligiblePath} does not name the documents of this corpus`);
  }
  if (chosen.length === 0) throw new Refusal(`the corpus has no ${split} documents`);
  return chosen;
}

/** Which build is measured: the commit it stands in and a digest over every file of `dist/`. */
export function buildIdentity(cli) {
  const dist = dirname(dirname(cli));
  if (!existsSync(cli) || basename(dist) !== "dist") throw new Refusal(`--cli must name <build>/dist/cli/index.js: ${cli}`);
  const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name)).sort();
  const git = spawnSync("git", ["-C", dirname(dist), "describe", "--always", "--dirty", "--abbrev=40", "--exclude=*"], { encoding: "utf8" });
  return {
    commit: git.status === 0 ? git.stdout.trim() : null,
    distSha256: sha256(files.map((path) => `${sha256(readFileSync(path))}  ${relative(dist, path)}\n`).join("")),
  };
}

const buildRoot = (cli) => dirname(dirname(dirname(cli)));

/** A machine that cannot print would abort every document, and a holdout would be spent on it. */
function checkSetup(cli) {
  const doctor = spawnSync(process.execPath, [cli, "doctor"], { cwd: buildRoot(cli), encoding: "utf8" });
  if (doctor.status !== 0) throw new Refusal(`this build cannot print here; breaklint doctor says:\n${doctor.stdout}${doctor.stderr}`);
  if (existsSync(join(buildRoot(cli), "breaklint.config.json"))) throw new Refusal(`a breaklint.config.json in ${buildRoot(cli)} would change the results`);
}

export const ledgerPath = (corpus) => join(dirname(corpus), "holdout-ledger.jsonl");
const readLedger = (corpus) => (existsSync(ledgerPath(corpus)) ? jsonLines(ledgerPath(corpus)) : []);
const enterInLedger = (corpus, entry) => appendFileSync(ledgerPath(corpus), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
const settingsOf = ({ corpus, frozenSha256, split, package: name, commit, distSha256, args }) =>
  ({ corpus: basename(corpus), frozenSha256, split, package: name, commit, distSha256, args });

/**
 * Refuses a second use of a holdout. `run` holds the settings and `out`; `continuing` says that
 * `out` was started with these settings. True: this is a new use, which `enterUse()` must record.
 */
export function mayUseHoldout(corpus, run, continuing) {
  const ledger = readLedger(corpus).filter((entry) => entry.frozenSha256 === run.frozenSha256);
  const uses = ledger.filter((entry) => entry.event === "opened" && entry.package === run.package);
  if (continuing && uses.some((entry) => entry.out === run.out)) return false;
  if (run.package === "regression") {
    for (const name of ["C", "E"]) {
      const done = ledger.some((entry) => entry.package === name && ((entry.event === "sealed" && entry.valid) || (entry.event === "dropped" && name === "E")));
      if (!done) throw new Refusal(`a regression run needs both acceptances; the ledger has no finished run of package ${name} for this corpus`);
    }
    acceptanceLines(corpus, run);
    // The release gate starts again after every repair, so this package may run again, with a reason.
    if (uses.length > 0 && !run.reason) throw new Refusal("this corpus has a regression run already; say with --reason why there is another");
  } else if (uses.length > 0) {
    throw new Refusal(`package ${run.package} has used this holdout on ${uses[0].at} (${uses[0].out}); a second use is not possible`);
  }
  return true;
}

export const enterUse = (corpus, run) => enterInLedger(corpus, { event: "opened", ...settingsOf(run), reason: run.reason, out: run.out });

/** Closes a holdout run: its lines become read-only, and the ledger gets their path and digest. */
export function sealHoldout(corpus, run, lines, valid) {
  const digest = sha256(readFileSync(lines));
  const earlier = readLedger(corpus).find((entry) => entry.event === "sealed" && entry.lines === lines);
  if (earlier) {
    if (earlier.linesSha256 !== digest) throw new Refusal(`the sealed lines were changed: ${lines}`);
    return;
  }
  chmodSync(lines, 0o400);
  enterInLedger(corpus, { event: "sealed", ...settingsOf(run), out: run.out, lines, linesSha256: digest, valid });
}

/** The sealed lines of the acceptance that ran with the same CLI options as this regression run. */
function acceptanceLines(corpus, run) {
  const stored = readLedger(corpus).find((entry) => entry.event === "sealed" && entry.valid && entry.frozenSha256 === run.frozenSha256 &&
    ["C", "E"].includes(entry.package) && same(entry.args, run.args));
  if (!stored) throw new Refusal("no acceptance ran with these --args; there is nothing to compare with");
  if (sha256(readFileSync(stored.lines)) !== stored.linesSha256) throw new Refusal(`the sealed lines were changed: ${stored.lines}`);
  return jsonLines(stored.lines);
}

/** What a stored line says about its document, without times and versions. */
const decisionOf = ({ exit, outcome, reason, exitReasons, lost }) => ({ exit, outcome, reason, exitReasons, lost });

/**
 * One document's outcome. `finished` has one definition, for the acceptances too: the run ended
 * with 0, 1 or 4, the text was compared, the product's gate for the judged share let it pass, and
 * there is enough text in the normal flow for a false loss to be possible.
 */
export function outcomeOf(exit, report) {
  const document = report?.documents?.[0];
  const reasons = (report?.summary?.exitReasons ?? []).map(({ code }) => code);
  if (![0, 1, 4].includes(exit) || !(document?.pages > 0)) {
    return { outcome: "aborted", reason: reasons[0] ?? (exit === null ? "killed" : `exit-${exit}-without-a-report`), measured: false };
  }
  const comparison = document.textComparison;
  if (!comparison) return { outcome: "comparisonUnavailable", reason: "not-in-the-report", measured: true };
  if (comparison.status === "unavailable") return { outcome: "comparisonUnavailable", reason: comparison.reason, measured: true };
  const { visible, flow, matched, lost } = comparison.characters;
  const judged = visible > 0 ? (matched + lost) / visible : null;
  const facts = { measured: true, visible, flow, judged, lost: comparison.lostTotal };
  // Too little text first: with nothing visible there is no share to speak of.
  if (flow < MIN_FLOW_CHARACTERS || flow < visible * MIN_FLOW_SHARE) return { outcome: "tooLittleFlowText", reason: null, ...facts };
  const refused = document.notMeasured.some(({ reason }) => reason === "env/text-comparison-unavailable");
  if (refused || judged < LOWEST_JUDGED_FLOOR) return { outcome: "tooLittleJudged", reason: null, ...facts };
  return { outcome: "finished", reason: null, ...facts };
}

const children = new Set();

/** Runs the CLI once. Its report and messages go into `work`, never to this process's output. */
async function runCli(cli, file, args, work) {
  const stdout = openSync(join(work, "report.json"), "w");
  const stderr = openSync(join(work, "messages.txt"), "w");
  const budget = Number(args[args.indexOf("--document-timeout-ms") + 1]);
  const started = performance.now();
  // The CLI looks for the renderer peers from its working directory.
  const child = spawn(process.execPath, [cli, file, "--format", "json", "--out-dir", join(work, "evidence"), ...args], { cwd: buildRoot(cli), stdio: ["ignore", stdout, stderr] });
  closeSync(stdout);
  closeSync(stderr);
  children.add(child);
  let peakResidentBytes = null;
  // Sampled, and the CLI process only: Chrome is not in it.
  const sampler = setInterval(() => {
    const kilobytes = Number(spawnSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).stdout);
    if (kilobytes > 0) peakResidentBytes = Math.max(peakResidentBytes ?? 0, kilobytes * 1024);
  }, 2_000);
  let timedOut = false;
  const limit = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
  }, (args.includes("--document-timeout-ms") ? budget : DEFAULT_BUDGET_MS) + EXIT_GRACE_MS);
  const exit = await new Promise((done, failed) => { child.once("error", failed); child.once("exit", done); });
  clearInterval(sampler);
  clearTimeout(limit);
  children.delete(child);
  let report = null;
  try { report = JSON.parse(readFileSync(join(work, "report.json"), "utf8")); } catch { /* the outcome names a run without a report */ }
  return { exit: timedOut ? null : exit, timedOut, report, wallMs: Math.round(performance.now() - started), peakResidentBytes };
}

function lineFor({ id, template }, { exit, timedOut, report, wallMs, peakResidentBytes }) {
  const document = report?.documents?.[0];
  const { browserVersion, layoutSource, pagedjsVersion, rasterizerVersion } = report?.environment ?? {};
  // Counts and codes only: a detail can quote the document.
  return {
    id, template, exit, timedOut, ...outcomeOf(exit, report),
    exitReasons: (report?.summary?.exitReasons ?? []).map(({ code }) => code),
    declines: tally((document?.notMeasured ?? []).map(({ reason }) => reason)),
    infrastructure: tally((document?.infrastructure ?? []).map(({ kind }) => kind)),
    pages: document?.pages ?? null, wallMs, peakResidentBytes, load: Number(loadavg()[0].toFixed(1)),
    versions: { breaklint: report?.tool?.version, browserVersion, layoutSource, pagedjsVersion, rasterizerVersion },
  };
}

/** Numbers without a name of a document. The outcomes add up to all documents. */
export function summarize(lines) {
  const of = (outcome) => lines.filter((line) => line.outcome === outcome);
  const templates = (list) => new Set(list.map(({ template }) => template)).size;
  const reasons = (outcome) => tally(of(outcome).map(({ reason }) => reason));
  const measured = lines.filter((line) => line.measured);
  const shares = lines.map(({ judged }) => judged).filter((judged) => typeof judged === "number");
  const times = lines.map(({ wallMs }) => wallMs).sort((a, b) => a - b);
  return {
    documents: lines.length, templates: templates(lines),
    outcomes: Object.fromEntries(OUTCOMES.map((outcome) => [outcome, of(outcome).length])),
    finishedTemplates: templates(of("finished")),
    // All that can be said of a build without the text comparison: exit 0, 1 or 4 with measured pages.
    measuredWithoutRegardToText: { documents: measured.length, templates: templates(measured) },
    reasons: { aborted: reasons("aborted"), comparisonUnavailable: reasons("comparisonUnavailable") },
    judgedShare: Object.fromEntries([0.98, 0.95, 0.9].map((floor) => [`atLeast${floor}`, shares.filter((share) => share >= floor).length])),
    exitCodes: tally(lines.map(({ exit }) => String(exit))),
    pages: lines.reduce((sum, { pages }) => sum + (pages ?? 0), 0),
    wallMs: { median: times[Math.floor(times.length / 2)], longest: times.at(-1) },
  };
}

function readOptions() {
  const string = { type: "string" };
  const { values } = parseArgs({ options: { corpus: string, split: string, cli: string, out: string, package: string, reason: string, args: string, lock: string } });
  for (const name of ["corpus", "split", "cli", "out"]) if (!values[name]) throw new Refusal(`--${name} is missing`);
  if (!["dev", "holdout"].includes(values.split)) throw new Refusal("--split is dev or holdout");
  if (values.split === "holdout" && !["C", "E", "regression"].includes(values.package)) throw new Refusal("--split holdout needs --package C, E or regression");
  if (values.split === "dev" && values.package) throw new Refusal("--package belongs to --split holdout");
  return {
    corpus: resolve(values.corpus), split: values.split, cli: resolve(values.cli), out: resolve(values.out), package: values.package ?? null,
    reason: values.reason ?? null, args: (values.args ?? "").split(/\s+/u).filter(Boolean), lock: values.lock ? resolve(values.lock) : null,
  };
}

/** Creates `--out`, or accepts one that was started with the same settings. Returns whether it was. */
function openOut(run) {
  const settings = settingsOf(run);
  const path = join(run.out, "run.json");
  if (existsSync(path)) {
    // The digest names the build; a commit that leaves dist/ alone does not make another one.
    const started = { ...JSON.parse(readFileSync(path, "utf8")), commit: settings.commit };
    if (!same(started, settings)) throw new Refusal(`--out holds a run with another corpus, build or options: ${run.out}`);
    return true;
  }
  if (existsSync(run.out) && readdirSync(run.out).length > 0) throw new Refusal(`--out exists and is not a run of this tool: ${run.out}`);
  return false;
}

/** The lines written so far. A line that a killed run did not complete is dropped, and its document runs again. */
function storedLines(path) {
  if (!existsSync(path)) return [];
  const bytes = readFileSync(path);
  const end = bytes.lastIndexOf("\n") + 1;
  if (end < bytes.length) truncateSync(path, end);
  return jsonLines(path);
}

async function main() {
  const options = readOptions();
  const { corpus, cli, out, lock } = options;
  const holdout = options.split === "holdout";
  const run = { ...options, frozenSha256: checkFrozen(corpus), ...buildIdentity(cli) };
  const documents = selectDocuments(corpus, run.split);
  const continuing = openOut(run);
  checkSetup(cli);
  const newUse = holdout && mayUseHoldout(corpus, run, continuing);
  if (!continuing) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "run.json"), `${JSON.stringify(settingsOf(run))}\n`);
  }
  // From here on the holdout counts as used, whatever happens to the run. `run.json` is there
  // already: a run killed between the two would otherwise be used up and unable to continue.
  if (newUse) enterUse(corpus, run);

  const linesPath = join(out, "documents.jsonl");
  const lines = storedLines(linesPath);
  let locked = false;
  const unlock = () => { if (locked) rmdirSync(lock); locked = false; };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => { for (const child of children) child.kill("SIGTERM"); unlock(); process.exit(signal === "SIGINT" ? 130 : 143); });
  }
  for (const [index, document] of documents.entries()) {
    if (lines.some(({ id }) => id === document.id)) continue;
    while (lock && !locked) {
      try { mkdirSync(lock); locked = true; } catch (error) { if (error.code !== "EEXIST") throw error; await sleep(1_000 + 2_000 * Math.random()); }
    }
    const work = mkdtempSync(join(tmpdir(), "breaklint-corpus-"));
    try {
      const line = lineFor(document, await runCli(cli, document.file, run.args, work));
      appendFileSync(linesPath, `${JSON.stringify(line)}\n`, { mode: 0o600 });
      lines.push(line);
      process.stderr.write(`${index + 1}/${documents.length}${holdout ? "" : `  ${document.id}  exit ${line.exit}  ${line.outcome}  ${line.wallMs} ms`}\n`);
      if (!holdout) for (const name of ["report.json", "messages.txt"]) {
        mkdirSync(join(out, "reports"), { recursive: true });
        writeFileSync(join(out, "reports", `${document.id}.${name}`), readFileSync(join(work, name)));
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
      if (lock) {
        unlock();
        await sleep(LOCK_PAUSE_MS);
      }
    }
  }

  let changed = null;
  try {
    if (checkFrozen(corpus) !== run.frozenSha256) changed = "FROZEN.sha256 changed during the run";
    else if (buildIdentity(cli).distSha256 !== run.distSha256) changed = "dist/ changed during the run";
  } catch (error) { changed = error.message; }
  if (holdout) sealHoldout(corpus, run, linesPath, changed === null);
  if (changed) throw new Refusal(`${changed}. The results do not count.`);

  const summary = { corpus: basename(corpus), split: run.split, package: run.package, commit: run.commit, distSha256: run.distSha256, args: run.args, ...summarize(lines) };
  if (run.package === "regression") {
    const accepted = new Map(acceptanceLines(corpus, run).map((line) => [line.id, decisionOf(line)]));
    const different = lines.filter((line) => !same(accepted.get(line.id), decisionOf(line))).map(({ id }) => id);
    summary.differentFromAcceptance = different.length;
    const path = join(out, "different.json");
    if (!existsSync(path)) writeFileSync(path, `${JSON.stringify(different)}\n`, { mode: 0o400 });
    if (different.length > 0) process.exitCode = 1;
  }
  writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Refusal || String(error.code).startsWith("ERR_PARSE_ARGS") ? `corpus-measure: ${error.message}` : error);
    process.exitCode = 2;
  });
}
