/**
 * Runs the CLI over one split of a frozen corpus, one document per process, and counts how many
 * documents were finished.
 *
 *   node tests/tools/corpus-measure.mjs --corpus <dir> --split dev|holdout --cli <dist/cli/index.js>
 *        --out <new dir> [--package C|E|regression] [--reason "<text>"] [--args="<measuring options>"]
 *        [--lock <dir>] [--lock-wait-ms <n>] [--exit-grace-ms <n>]
 *
 * The corpora are not in this repository. `<dir>` holds `manifest.jsonl` and `FROZEN.sha256`; the
 * folder above it holds `eligible.json` and `holdout-ledger.jsonl`. A second start with the same
 * `--out` continues. `--lock` names a directory that is created around every document, for a
 * machine that several runs share; after `--lock-wait-ms` (an hour) the run gives up. `--args` is
 * split at spaces; it needs the equals sign, because its value begins with a dash. The renderer
 * peers are those of the build under test. The CLI ends itself at its document budget; whatever
 * still runs `--exit-grace-ms` (a minute) later is stopped.
 *
 * A holdout can be used once per package: whoever has seen its results can build towards them. So
 * a holdout run is entered in the ledger before its first document, a second one is refused, and
 * its lines per document are sealed: the terminal and `summary.json` hold counts only. This guards
 * against mistakes, not against someone who edits the ledger. The ledger begins with
 * `{"event":"created","folder":"<its folder>"}`, so that a copied corpus is not a new one.
 *
 * A failure of the machine is not a result. The run then stops without a line for that document,
 * and the same command continues it. What a changed corpus or build makes worthless stays so: both
 * are checked around every document and when the run ends, also by a signal.
 *
 * A regression run compares exit code, reasons and lost passages of every document. A report lists
 * at most 50 lost passages; beyond them only the number is compared.
 *
 * Exit codes: 0 done; 1 a regression run differs from the acceptance; 2 refused or stopped, or the
 * corpus or the build changed during the run.
 *
 * The acceptance tools import the freeze check, the selection, the ledger and the outcome from here.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, truncateSync, writeFileSync,
} from "node:fs";
import { constants, loadavg, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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
/** How long the CLI gets to close its browser after SIGTERM. */
const KILL_AFTER_MS = 10_000;
/** Others hold the shared lock for up to ten minutes, and several may wait. */
const LOCK_WAIT_MS = 3_600_000;
/** Between two documents, so that others who wait for the shared lock get it. */
const LOCK_PAUSE_MS = 5_000;
/** What `--args` may hold: options that change the measurement, not where its results go. */
const MEASURING_OPTIONS = ["--document-timeout-ms", "--engine"];
const PEERS = ["pagedjs", "pdfjs-dist", "puppeteer-core"];

export class Refusal extends Error {}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const jsonLines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Aborted by SIGINT, SIGTERM and SIGHUP; whatever is thrown afterwards is the way out. */
const stop = new AbortController();
const pause = (ms) => sleep(ms, undefined, { signal: stop.signal });
/** The real path, also of what does not exist yet. */
function physicalPath(path) {
  const absolute = isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`;
  try { return realpathSync.native(absolute); } catch (error) {
    if (error.code !== "ENOENT") throw new Refusal(error.message);
    return join(physicalPath(dirname(absolute)), basename(absolute));
  }
}
const tally = (values) => Object.fromEntries([...new Set(values)].sort().map((value) => [value, values.filter((v) => v === value).length]));

/** Digest by file name, from the bytes of `FROZEN.sha256`. */
const frozenDigests = (list) => new Map(list.toString("utf8").split("\n").filter(Boolean).map((line) => [line.slice(66), line.slice(0, 64)]));

/** Compares every file of the corpus with `FROZEN.sha256` and returns the digest of that list. */
export function checkFrozen(corpus) {
  const listPath = join(corpus, "FROZEN.sha256");
  if (!existsSync(listPath)) throw new Refusal(`the corpus is not frozen: ${listPath} is missing`);
  const list = readFileSync(listPath);
  const frozen = frozenDigests(list);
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
  const frozen = frozenDigests(readFileSync(join(corpus, "FROZEN.sha256")));
  const chosen = jsonLines(join(corpus, "manifest.jsonl"))
    .filter((row) => row.split === split)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((row) => ({ id: row.id, file: join(corpus, row.file), sha256: frozen.get(row.file), template: templateOf(row) }))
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

/** A digest of the documents of a split alone: it stays the same when the frozen list is written anew. */
export const documentsDigest = (corpus, split) => sha256(jsonLines(join(corpus, "manifest.jsonl"))
  .filter((row) => row.split === split).map((row) => sha256(readFileSync(join(corpus, row.file)))).sort().join("\n"));

const buildRoot = (cli) => dirname(dirname(dirname(cli)));

/** The version of a renderer peer as Node finds it from the build: here or in a folder above. */
function peerVersion(name, folder) {
  const path = join(folder, "node_modules", name, "package.json");
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")).version;
  return dirname(folder) === folder ? null : peerVersion(name, dirname(folder));
}

/** Which build is measured: its commit, a digest over every file of `dist/`, and its renderer peers. */
export function buildIdentity(cli) {
  const dist = dirname(dirname(cli));
  if (!existsSync(cli) || basename(dist) !== "dist") throw new Refusal(`--cli must name <build>/dist/cli/index.js: ${cli}`);
  const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name)).sort();
  const git = spawnSync("git", ["-C", dirname(dist), "describe", "--always", "--dirty", "--abbrev=40", "--exclude=*"], { encoding: "utf8" });
  return {
    commit: git.status === 0 ? git.stdout.trim() : null,
    distSha256: sha256(files.map((path) => `${sha256(readFileSync(path))}  ${relative(dist, path)}\n`).join("")),
    peers: Object.fromEntries(PEERS.map((name) => [name, peerVersion(name, dirname(dist))])),
  };
}

export const ledgerPath = (corpus) => join(dirname(realpathSync.native(corpus)), "holdout-ledger.jsonl");
const readLedger = (corpus) => (existsSync(ledgerPath(corpus)) ? jsonLines(ledgerPath(corpus)) : []);
const enterInLedger = (corpus, entry) => appendFileSync(ledgerPath(corpus), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
const settingsOf = ({ corpus, frozenSha256, documentsSha256, split, package: name, commit, distSha256, peers, args }) =>
  ({ corpus: basename(corpus), frozenSha256, documentsSha256, split, package: name, commit, distSha256, peers, args });

/** Runs `use` while no other process does the same thing. A process that was killed leaves the file behind. */
async function exclusively(path, use) {
  try { writeFileSync(path, `${process.pid}\n`, { flag: "wx" }); } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Refusal(`another run is active: ${path} names process ${readFileSync(path, "utf8").trim()}. If that process has ended, remove the file and start again`);
  }
  try { return await use(); } finally { rmSync(path, { force: true }); }
}

/**
 * Refuses a second use of a holdout. `run` holds the settings and `out`; `continuing` says that
 * `out` was started with these settings. True: this is a new use, which `useHoldout()` must enter.
 */
export function mayUseHoldout(corpus, run, continuing) {
  const all = readLedger(corpus);
  const home = all.findLast(({ event }) => event === "created")?.folder;
  if (home !== dirname(ledgerPath(corpus))) {
    throw new Refusal(`a holdout is used only in the folder its ledger was created for (${home ?? "no ledger here"}); a copy would be a second use`);
  }
  const ledger = all.filter((entry) => entry.corpus === basename(corpus) || entry.frozenSha256 === run.frozenSha256 || entry.documentsSha256 === run.documentsSha256);
  const other = ledger.find((entry) => entry.frozenSha256 !== run.frozenSha256);
  if (other) throw new Refusal(`the ledger has this corpus, or these documents, with another FROZEN.sha256 (${other.at}, package ${other.package}); a used set must not change, and a new set needs a new name`);
  const uses = ledger.filter((entry) => entry.event === "opened" && entry.package === run.package);
  if (continuing && uses.some((entry) => entry.out === run.out && entry.distSha256 === run.distSha256 && same(entry.args, run.args))) return false;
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
  // A seal is found by its --out. Behind the name of an earlier run, whose folder was moved away, this
  // run would measure everything and then find a seal that is not its own.
  const earlier = all.find((entry) => entry.out === run.out);
  if (earlier) throw new Refusal(`the ledger has a run of package ${earlier.package} in this --out (${earlier.at}); choose another folder: ${run.out}`);
  return true;
}

/**
 * Enters the use of a holdout. Check and entry are one step, or two starts could both pass the
 * check. `prepare` runs between them and must write what lets the same run continue.
 */
export const useHoldout = (corpus, run, continuing, prepare) => exclusively(`${ledgerPath(corpus)}.claim`, () => {
  const newUse = mayUseHoldout(corpus, run, continuing);
  prepare();
  if (newUse) enterInLedger(corpus, { event: "opened", ...settingsOf(run), reason: run.reason, out: run.out });
});

/** Closes a holdout run: its lines become read-only, and the ledger gets their path and digest. */
export function sealHoldout(corpus, run, lines, invalid) {
  if (sealedLines(corpus, run)) return;
  chmodSync(lines, 0o400);
  enterInLedger(corpus, { event: "sealed", ...settingsOf(run), out: run.out, lines, linesSha256: sha256(readFileSync(lines)), valid: invalid === null, ...(invalid ? { reason: invalid } : {}) });
}

/** The lines of this run, if it was sealed already, or null. */
export function sealedLines(corpus, run) {
  const seal = readLedger(corpus).find((entry) => entry.event === "sealed" && entry.out === run.out && entry.package === run.package && entry.distSha256 === run.distSha256);
  if (!seal) return null;
  if (!seal.valid) throw new Refusal(`the results in ${run.out} do not count: ${seal.reason}`);
  return unchangedLines(seal);
}

function unchangedLines({ lines, linesSha256 }) {
  if (!existsSync(lines) || sha256(readFileSync(lines)) !== linesSha256) throw new Refusal(`the sealed lines were changed: ${lines}`);
  return jsonLines(lines);
}

/** The sealed lines of the acceptance that ran with the same CLI options as this regression run. */
function acceptanceLines(corpus, run) {
  const stored = readLedger(corpus).find((entry) => entry.event === "sealed" && entry.valid && entry.frozenSha256 === run.frozenSha256 &&
    ["C", "E"].includes(entry.package) && same(entry.args, run.args));
  if (!stored) throw new Refusal("no acceptance ran with these --args; there is nothing to compare with");
  return unchangedLines(stored);
}

/** What a stored line says about its document, without times and versions. */
const decisionOf = ({ exit, outcome, reason, exitReasons, lost, lostPassages }) => ({ exit, outcome, reason, exitReasons, lost, lostPassages });

/** Tells one lost passage from another without its text. Pages are left out: they are layout. */
const passageKey = ({ sid, characters, before, text }) => sha256(JSON.stringify([sid, characters, before, text])).slice(0, 16);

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
  const { visible, flow, matched, lost } = comparison.characters ?? {};
  const { lostTotal } = comparison;
  // A count that is missing would pass every comparison below, and every document would be finished.
  for (const [name, count] of Object.entries({ visible, flow, matched, lost, lostTotal })) {
    if (!Number.isInteger(count) || count < 0) throw new Refusal(`the report has no usable count "${name}" in textComparison`);
  }
  if (!["complete", "partial"].includes(comparison.status) || flow > visible || lost > flow || matched + lost > visible) {
    throw new Refusal("the text comparison in the report contradicts itself");
  }
  if (comparison.lost?.length !== Math.min(50, lostTotal)) throw new Refusal("the report does not list the lost passages it counts");
  const judged = visible > 0 ? (matched + lost) / visible : null;
  const facts = { measured: true, visible, flow, judged, lost: lostTotal, lostPassages: comparison.lost.map(passageKey).sort() };
  // Too little text first: with nothing visible there is no share to speak of.
  if (flow < MIN_FLOW_CHARACTERS || flow < visible * MIN_FLOW_SHARE) return { outcome: "tooLittleFlowText", reason: null, ...facts };
  const refused = document.notMeasured.some(({ reason }) => reason === "env/text-comparison-unavailable");
  if (refused || !(judged >= LOWEST_JUDGED_FLOOR)) return { outcome: "tooLittleJudged", reason: null, ...facts };
  return { outcome: "finished", reason: null, ...facts };
}

/** Runs the CLI once. Its report and messages go into `work`, never to this process's output. */
async function runCli({ cli, args, exitGraceMs }, file, work) {
  stop.signal.throwIfAborted();
  const stdout = openSync(join(work, "report.json"), "w");
  const stderr = openSync(join(work, "messages.txt"), "w");
  const budget = args.includes("--document-timeout-ms") ? Number(args[args.indexOf("--document-timeout-ms") + 1]) : DEFAULT_BUDGET_MS;
  const started = performance.now();
  // The CLI looks for the renderer peers from its working directory.
  const child = spawn(process.execPath, [cli, file, "--format", "json", "--out-dir", join(work, "evidence"), ...args], { cwd: buildRoot(cli), stdio: ["ignore", stdout, stderr] });
  closeSync(stdout);
  closeSync(stderr);
  let kill;
  const end = () => {
    child.kill("SIGTERM");
    kill ??= setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
  };
  stop.signal.addEventListener("abort", end);
  let peakResidentBytes = null;
  // Sampled, and the CLI process only: Chrome is not in it.
  const sampler = setInterval(() => {
    const kilobytes = Number(spawnSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).stdout);
    if (kilobytes > 0) peakResidentBytes = Math.max(peakResidentBytes ?? 0, kilobytes * 1024);
  }, 2_000);
  let timedOut = false;
  const limit = setTimeout(() => { timedOut = true; end(); }, budget + exitGraceMs);
  let exit;
  try {
    exit = await new Promise((done, failed) => { child.once("error", failed); child.once("exit", done); });
  } finally {
    clearInterval(sampler);
    clearTimeout(limit);
    clearTimeout(kill);
    stop.signal.removeEventListener("abort", end);
  }
  stop.signal.throwIfAborted();
  let report = null;
  try { report = JSON.parse(readFileSync(join(work, "report.json"), "utf8")); } catch { /* the outcome names a run without a report */ }
  return { exit: timedOut ? null : exit, timedOut, report, wallMs: Math.round(performance.now() - started), peakResidentBytes };
}

function lineFor({ id, template }, split, { exit, timedOut, report, wallMs, peakResidentBytes }) {
  if (report && report.documents?.length !== 1) throw new Refusal(`the report holds ${report.documents?.length} documents instead of one`);
  const document = report?.documents[0];
  const { browserVersion, layoutSource, pagedjsVersion, rasterizerVersion } = report?.environment ?? {};
  const declines = {};
  for (const { reason, count } of document?.notMeasured ?? []) declines[reason] = (declines[reason] ?? 0) + count;
  // Counts and codes only: a detail can quote the document.
  return {
    id, split, template, exit, timedOut, ...outcomeOf(exit, report),
    exitReasons: (report?.summary?.exitReasons ?? []).map(({ code }) => code),
    declines, infrastructure: tally((document?.infrastructure ?? []).map(({ kind }) => kind)),
    pages: document?.pages ?? null, wallMs, peakResidentBytes, load: Number(loadavg()[0].toFixed(1)),
    versions: report ? { breaklint: report.tool?.version, browserVersion, layoutSource, pagedjsVersion, rasterizerVersion, config: report.config?.fingerprint } : null,
  };
}

/** Lines that another browser or configuration produced do not belong in one count. */
function sameVersions(lines, line) {
  const before = lines.find(({ versions }) => versions)?.versions;
  if (before && line.versions && JSON.stringify(before) !== JSON.stringify(line.versions)) {
    throw new Refusal(`the browser, a renderer peer or the configuration changed during the run: before ${JSON.stringify(before)}, now ${JSON.stringify(line.versions)}. Restore it and start again with the same --out`);
  }
}

/** Long enough for `finished`, and plain enough that only the build, its options or the machine can fail on it. */
const PROBE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>probe</title></head><body><h1>Probe</h1>${
  "<p>This page comes with the corpus runner. It shows that the build under test can start its browser, lay out a page and report on it.</p>".repeat(8)}</body></html>`;

/**
 * Runs the build on a built-in document, with the options of the run. A misspelled option or a
 * browser that does not start would otherwise abort every document, and a holdout would be spent
 * on it. On a holdout the probe must come out as `finished`: a build that cannot finish it cannot
 * finish anything.
 */
async function probe(run, work) {
  const folder = join(work, "probe");
  mkdirSync(folder);
  writeFileSync(join(folder, "probe.html"), PROBE);
  const result = await runCli(run, join(folder, "probe.html"), folder);
  const line = lineFor({ id: "probe", template: "probe" }, run.split, result);
  if (!line.measured) {
    throw new Refusal(`this build cannot measure here with these --args. On a built-in document it ended with exit ${result.exit} (${line.reason}):\n${readFileSync(join(folder, "messages.txt"), "utf8").trim()}`);
  }
  if (result.report.config?.file !== null) throw new Refusal(`a configuration file would change the results: ${JSON.stringify(result.report.config?.file)}, seen from ${buildRoot(run.cli)}`);
  if (run.split === "holdout" && line.outcome !== "finished") {
    throw new Refusal(`this build would use up the holdout for nothing: a built-in document came out as ${line.outcome}${line.reason ? ` (${line.reason})` : ""}, not as finished`);
  }
  return line;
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
    wallMs: { median: (times[Math.ceil(times.length / 2) - 1] + times[Math.floor(times.length / 2)]) / 2, longest: times.at(-1) },
    // One set: a run stops when they change.
    versions: lines.find(({ versions }) => versions)?.versions ?? null,
  };
}

/** Only options that measure: a second `--out-dir` or a file name would carry a holdout out of its seal. */
function measuringOptions(text) {
  const words = text.split(/\s+/u).filter(Boolean);
  for (let index = 0; index < words.length; index += 2) {
    const [name, value] = words.slice(index, index + 2);
    if (!MEASURING_OPTIONS.includes(name) || words.indexOf(name) !== index || value === undefined || value.startsWith("-") ||
      (name === "--document-timeout-ms" && !/^[0-9]+$/u.test(value))) {
      throw new Refusal(`--args takes ${MEASURING_OPTIONS.join(" and ")}, each once with its value: ${text}`);
    }
  }
  return words;
}

function readOptions() {
  const string = { type: "string" };
  const { values } = parseArgs({ options: {
    corpus: string, split: string, cli: string, out: string, package: string, reason: string, args: string, lock: string, "lock-wait-ms": string, "exit-grace-ms": string,
  } });
  for (const name of ["corpus", "split", "cli", "out"]) if (!values[name]) throw new Refusal(`--${name} is missing`);
  if (!["dev", "holdout"].includes(values.split)) throw new Refusal("--split is dev or holdout");
  if (values.split === "holdout" && !["C", "E", "regression"].includes(values.package)) throw new Refusal("--split holdout needs --package C, E or regression");
  if (values.split === "dev" && values.package) throw new Refusal("--package belongs to --split holdout");
  const milliseconds = (name, fallback) => {
    if (values[name] !== undefined && !/^[0-9]+$/u.test(values[name])) throw new Refusal(`--${name} is a number of milliseconds`);
    return Number(values[name] ?? fallback);
  };
  const options = {
    corpus: physicalPath(values.corpus), split: values.split, cli: physicalPath(values.cli), out: physicalPath(values.out), package: values.package ?? null,
    reason: values.reason ?? null, args: measuringOptions(values.args ?? ""), lock: values.lock ? physicalPath(values.lock) : null,
    lockWaitMs: milliseconds("lock-wait-ms", LOCK_WAIT_MS), exitGraceMs: milliseconds("exit-grace-ms", EXIT_GRACE_MS),
  };
  // Writing there would change what is measured, and the run would void itself at its end.
  for (const name of ["out", "lock"]) {
    for (let folder = options[name]; folder && dirname(folder) !== folder; folder = dirname(folder)) {
      if (folder === dirname(dirname(options.cli)) || existsSync(join(folder, "FROZEN.sha256"))) throw new Refusal(`--${name} lies in a frozen corpus or in the build: ${options[name]}`);
    }
  }
  return options;
}

/** Whether `--out` holds a run with the same settings. Refuses one with others, and one that does not count. */
function isStarted(run) {
  const settings = settingsOf(run);
  const path = join(run.out, "run.json");
  if (existsSync(path)) {
    // The digest names the build; a commit that leaves dist/ alone does not make another one.
    const started = { ...JSON.parse(readFileSync(path, "utf8")), commit: settings.commit };
    if (!same(started, settings)) throw new Refusal(`--out holds a run with another corpus, build or options: ${run.out}`);
    if (existsSync(join(run.out, "void.json"))) throw new Refusal(`the results in ${run.out} do not count: ${JSON.parse(readFileSync(join(run.out, "void.json"), "utf8")).reason}`);
    return true;
  }
  if (existsSync(run.out) && readdirSync(run.out).length > 0) throw new Refusal(`--out exists and is not a run of this tool: ${run.out}`);
  return false;
}

/** The lines written so far. A line that a killed run did not complete is dropped, and its document runs again. */
function storedLines(path, documents) {
  if (!existsSync(path)) return [];
  const bytes = readFileSync(path);
  const end = bytes.lastIndexOf("\n") + 1;
  if (end < bytes.length) truncateSync(path, end);
  const lines = jsonLines(path);
  const expected = new Set(documents.map(({ id }) => id));
  if (!lines.every(({ id }) => expected.delete(id))) throw new Refusal(`a document is in ${path} twice, or does not belong to this run`);
  return lines;
}

async function takeLock(lock, waitMs) {
  const until = Date.now() + waitMs;
  for (let told = false; ; told = true) {
    try { mkdirSync(lock); return; } catch (error) { if (error.code !== "EEXIST") throw new Refusal(`--lock cannot be created: ${error.message}`); }
    if (Date.now() >= until) throw new Refusal(`${lock} was held by others for ${Math.round(waitMs / 60_000)} minutes. If no run is active, remove it. Then start again with the same --out`);
    if (!told) process.stderr.write(`waiting for ${lock}, held since ${statSync(lock, { throwIfNoEntry: false })?.mtime.toISOString() ?? "a moment ago"}\n`);
    await pause(Math.min(1_000 + 2_000 * Math.random(), Math.max(1, until - Date.now())));
  }
}

/** Runs `use` with a folder for private files, while holding the shared lock. Gives both back, whatever happens. */
async function withWorkFolder({ lock, lockWaitMs }, use) {
  if (lock) await takeLock(lock, lockWaitMs);
  let work;
  try {
    work = mkdtempSync(join(tmpdir(), "breaklint-corpus-"));
    return await use(work);
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
    if (lock) rmdirSync(lock);
  }
}

/** What of the build under test is no longer what the run began with, or null. */
function buildChange({ cli, distSha256, peers }) {
  const now = buildIdentity(cli);
  if (now.distSha256 !== distSha256) return "dist/ changed during the run";
  return same(now.peers, peers) ? null : "a renderer peer changed during the run";
}

/** Why the results of a run do not count, or null: the whole corpus and the build are as they were. */
function whyInvalid(run) {
  try {
    if (checkFrozen(run.corpus) !== run.frozenSha256) return "FROZEN.sha256 changed during the run";
    return buildChange(run);
  } catch (error) { return error.message; }
}

/**
 * One document, or a refusal when the machine failed instead of the document. The document and the
 * build are looked at around every measurement: a run can be killed, and what was wrong then can be
 * restored before it continues.
 */
async function measure(run, document, lines, work) {
  const unchanged = () => {
    if (sha256(readFileSync(document.file)) !== document.sha256) throw new Refusal(`a document changed during the run${run.split === "holdout" ? "" : `: ${document.id}`}`);
    const change = buildChange(run);
    if (change) throw new Refusal(change);
  };
  unchanged();
  const result = await runCli(run, document.file, work);
  unchanged();
  const messages = () => (run.split === "holdout" ? "" : `: ${readFileSync(join(work, "messages.txt"), "utf8").trim()}`);
  // The files exist and the probe accepted the options, so no document can be the reason.
  if (result.exit === 2) throw new Refusal(`the CLI called the invocation invalid (exit 2)${messages()}`);
  // Without a report either the document broke the CLI or the machine did. The probe tells which.
  if (!result.report) await probe(run, work);
  const line = lineFor(document, run.split, result);
  sameVersions(lines, line);
  return line;
}

async function measureDocuments(run, documents, lines, linesPath) {
  const holdout = run.split === "holdout";
  for (const [index, document] of documents.entries()) {
    if (lines.some(({ id }) => id === document.id)) continue;
    await withWorkFolder(run, async (work) => {
      const line = await measure(run, document, lines, work);
      if (!holdout) for (const name of ["report.json", "messages.txt"]) {
        mkdirSync(join(run.out, "reports"), { recursive: true });
        writeFileSync(join(run.out, "reports", `${document.id}.${name}`), readFileSync(join(work, name)));
      }
      appendFileSync(linesPath, `${JSON.stringify(line)}\n`, { mode: 0o600 });
      lines.push(line);
      process.stderr.write(`${index + 1}/${documents.length}${holdout ? "" : `  ${document.id}  exit ${line.exit}  ${line.outcome}  ${line.wallMs} ms`}\n`);
    });
    if (run.lock) await pause(LOCK_PAUSE_MS);
  }
}

async function main(options) {
  const { corpus, cli, out } = options;
  const holdout = options.split === "holdout";
  const run = { ...options, frozenSha256: checkFrozen(corpus), documentsSha256: documentsDigest(corpus, options.split), ...buildIdentity(cli) };
  const documents = selectDocuments(corpus, run.split);
  const started = isStarted(run);
  if (holdout) mayUseHoldout(corpus, run, started);
  const linesPath = join(out, "documents.jsonl");
  // A sealed run is over. Its lines are read again, never measured again.
  const sealed = holdout && started ? sealedLines(corpus, run) : null;
  const lines = sealed ?? storedLines(linesPath, documents);

  if (!sealed) {
    if (lines.length < documents.length) {
      sameVersions(lines, await withWorkFolder(run, (work) => probe(run, work)));
      if (run.lock) await pause(LOCK_PAUSE_MS);
    }
    const prepare = () => {
      if (started) return;
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "run.json"), `${JSON.stringify(settingsOf(run))}\n`);
    };
    // From here on the holdout counts as used, whatever happens to the run. `run.json` is there
    // already: a run killed between the two would otherwise be used up and unable to continue.
    if (holdout) await useHoldout(corpus, run, started, prepare);
    else prepare();

    let failure = null;
    try { await measureDocuments(run, documents, lines, linesPath); } catch (error) { failure = error; }
    // Also after a stop: the lines written so far are taken over by whoever continues the run.
    const invalid = whyInvalid(run);
    if (failure && !invalid) {
      if (holdout) enterInLedger(corpus, { event: "stopped", ...settingsOf(run), out, reason: stop.signal.aborted ? stop.signal.reason : failure.message });
      throw failure;
    }
    if (invalid) {
      // Kept, or a start with the restored files would find the lines and go on.
      writeFileSync(join(out, "void.json"), `${JSON.stringify({ reason: invalid })}\n`);
      appendFileSync(linesPath, "", { mode: 0o600 });
    }
    if (holdout) sealHoldout(corpus, run, linesPath, invalid);
    if (invalid) throw new Refusal(`${invalid}. The results do not count.`);
  }

  const summary = { corpus: basename(corpus), split: run.split, package: run.package, commit: run.commit, distSha256: run.distSha256, peers: run.peers, args: run.args, ...summarize(lines) };
  if (run.package === "regression") {
    const accepted = new Map(acceptanceLines(corpus, run).map((line) => [line.id, decisionOf(line)]));
    const different = lines.filter((line) => !same(accepted.get(line.id), decisionOf(line))).map(({ id }) => id);
    summary.differentFromAcceptance = different.length;
    const path = join(out, "different.json");
    rmSync(path, { force: true });
    writeFileSync(path, `${JSON.stringify(different)}\n`, { mode: 0o400 });
    if (different.length > 0) process.exitCode = 1;
  }
  writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

async function start() {
  // The way out is the ordinary one: end the CLI, wait for it, remove the work folder, give back the lock.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop.abort(signal));
  try {
    const options = readOptions();
    mkdirSync(dirname(options.out), { recursive: true });
    await exclusively(`${options.out}.running`, () => main(options));
  } catch (error) {
    if (stop.signal.aborted) {
      if (error instanceof Refusal) console.error(`corpus-measure: ${error.message}`);
      process.exitCode = 128 + constants.signals[stop.signal.reason];
      return;
    }
    console.error(error instanceof Refusal || String(error.code).startsWith("ERR_PARSE_ARGS") ? `corpus-measure: ${error.message}` : error);
    process.exitCode = 2;
  }
}

// Compared as real files: on macOS every path below /tmp goes through a symlink.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await start();
