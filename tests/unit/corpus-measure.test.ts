/**
 * The runner that counts finished documents and guards the holdouts, observed as a process.
 *
 * The CLI under it is a fake: each document is a JSON order for what that CLI should answer. The
 * numbers it protects are published, and a holdout cannot be used again, so its refusals matter
 * more than its arithmetic.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const RUNNER = join(dirname(fileURLToPath(import.meta.url)), "../tools/corpus-measure.mjs");
const folders: string[] = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });

const digest = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");

interface Order {
  exit: number;
  /** Matched characters of 1,000 visible ones. Absent: a report without a text comparison. */
  matched?: number;
  flow?: number;
  visible?: number;
  gate?: true;
  unavailable?: string;
  /** Commands of the fake, run before it answers. */
  touch?: string;
  hang?: true;
}

const FAKE_CLI = `
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const build = join(dirname(fileURLToPath(import.meta.url)), "../..");
if (process.argv[2] === "doctor") process.exit(process.env.FAKE_DOCTOR_EXIT ?? 0);
appendFileSync(join(build, "runs.txt"), process.argv[2] + "\\n");
const order = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (order.touch) appendFileSync(order.touch, "x");
if (order.hang && process.env.FAKE_HANG) await new Promise((done) => setTimeout(done, 60_000));
const { visible = 1000, matched, flow = visible } = order;
const textComparison = order.unavailable ? { status: "unavailable", reason: order.unavailable, characters: {} } : matched === undefined ? undefined
  : { status: "partial", reason: null, lostTotal: 0, characters: { visible, flow, matched, lost: 0, missing: 0, unclear: visible - matched, unread: 0 } };
const aborted = order.exit === 3;
console.log(JSON.stringify({ tool: { version: "0.0.0" }, environment: { browserVersion: "Fake/1" },
  summary: { exitReasons: aborted ? [{ code: "infrastructure/render-unstable", detail: "TEXT OF THE DOCUMENT" }] : [] },
  documents: [{ pages: aborted ? 0 : 3, infrastructure: [], textComparison,
    notMeasured: order.gate ? [{ reason: "env/text-comparison-unavailable", detail: "TEXT OF THE DOCUMENT" }] : [] }] }));
process.stderr.write("TEXT OF THE DOCUMENT");
process.exitCode = order.exit;
`;

interface Bench { corpus: string; cli: string; build: string; root: string; ledger: string }

/** A frozen corpus next to its list of eligible documents, and a build whose CLI is the fake. */
function bench(documents: Record<string, Order & { group?: string }>, split = "dev"): Bench {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-corpus-test-")));
  folders.push(root);
  const corpus = join(root, "set");
  const build = join(root, "build");
  const cli = join(build, "dist/cli/index.js");
  mkdirSync(join(corpus, split), { recursive: true });
  mkdirSync(dirname(cli), { recursive: true });
  writeFileSync(join(build, "package.json"), '{"type":"module"}');
  writeFileSync(cli, FAKE_CLI);
  const files: [string, string][] = Object.entries(documents).map(([id, { group: _group, ...order }]) => [`${split}/${id}.html`, JSON.stringify(order)]);
  files.push(["manifest.jsonl", Object.entries(documents).map(([id, { group }]) =>
    `${JSON.stringify({ id, split, file: `${split}/${id}.html`, stylesheet_group: group ?? id })}\n`).join("")]);
  for (const [name, text] of files) writeFileSync(join(corpus, name), text);
  const list = files.map(([name, text]) => `${digest(text)}  ${name}\n`).join("");
  writeFileSync(join(corpus, "FROZEN.sha256"), list);
  const ids: Record<string, string[]> = {};
  for (const [id, { group }] of Object.entries(documents).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const template = (group ?? id).replace(/^wikipedia-.*/u, "wikipedia");
    if ((ids[template] ??= []).length < 5) ids[template].push(id);
  }
  writeFileSync(join(root, "eligible.json"), JSON.stringify({ corpora: { set: { frozenSha256: digest(list), splits: { [split]: { ids } } } } }));
  return { corpus, cli, build, root, ledger: join(root, "holdout-ledger.jsonl") };
}

const argumentsFor = ({ corpus, cli, root }: Bench, out: string, more: string[]): string[] =>
  [RUNNER, "--corpus", corpus, "--cli", cli, "--out", join(root, out), ...more];

function measure(set: Bench, out: string, more: string[], env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, argumentsFor(set, out, more), { encoding: "utf8", env: { ...process.env, ...env } });
}

const DEV = ["--split", "dev"];
const HOLDOUT_C = ["--split", "holdout", "--package", "C"];
const HOLDOUT_E = ["--split", "holdout", "--package", "E"];
const REGRESSION = ["--split", "holdout", "--package", "regression"];
const runs = ({ build }: Bench): string[] => (existsSync(join(build, "runs.txt")) ? readFileSync(join(build, "runs.txt"), "utf8").split("\n").filter(Boolean) : []);
const ledger = (set: Bench): Record<string, unknown>[] => readFileSync(set.ledger, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);

describe("the corpus runner", () => {
  it("counts a document as finished only when enough of enough text was judged, and the numbers add up", () => {
    const result = measure(bench({
      a: { exit: 0, matched: 995 }, b: { exit: 1, matched: 1000 }, c: { exit: 4, matched: 960 },
      // Exit 0 alone says nothing: 40 % judged, and too little text to lose anything from.
      d: { exit: 0, matched: 400 }, e: { exit: 0, matched: 940, gate: true },
      f: { exit: 0, matched: 499, visible: 499 }, g: { exit: 0, matched: 2000, visible: 2000, flow: 900 }, h: { exit: 4, matched: 0, visible: 0 },
      i: { exit: 4, unavailable: "limit-exceeded" }, j: { exit: 0 }, k: { exit: 3 },
    }), "out", DEV);
    assert.equal(result.status, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.deepEqual(summary.outcomes, { finished: 3, aborted: 1, comparisonUnavailable: 2, tooLittleJudged: 2, tooLittleFlowText: 3 });
    assert.equal(Object.values<number>(summary.outcomes).reduce((sum, count) => sum + count, 0), summary.documents);
    assert.deepEqual(summary.reasons, { aborted: { "infrastructure/render-unstable": 1 }, comparisonUnavailable: { "limit-exceeded": 1, "not-in-the-report": 1 } });
    assert.equal(summary.finishedTemplates, 3);
    assert.deepEqual(summary.measuredWithoutRegardToText, { documents: 10, templates: 10 });
    assert.deepEqual(summary.judgedShare, { "atLeast0.98": 4, "atLeast0.95": 5, "atLeast0.9": 6 });
  });

  it("takes the first five of a template, and counts all Wikipedia editions as one", () => {
    const set = bench(Object.fromEntries(["g", "f", "e", "d", "c", "b", "a"].map((id) => [id, { exit: 0, group: `wikipedia-${id}` }])));
    const result = measure(set, "out", DEV);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(runs(set).map((path) => path.slice(-6, -5)), ["a", "b", "c", "d", "e"]);
    assert.equal(JSON.parse(result.stdout).templates, 1);
    writeFileSync(join(set.root, "eligible.json"), readFileSync(join(set.root, "eligible.json"), "utf8").replace('"e"', '"f"'));
    assert.equal(measure(set, "other", DEV).status, 2, "another choice than the frozen one was accepted");
  });

  it("refuses a corpus with a changed, a missing or an additional file, before anything runs", () => {
    for (const change of [
      (corpus: string) => appendFileSync(join(corpus, "dev/b.html"), " "),
      (corpus: string) => rmSync(join(corpus, "dev/b.html")),
      (corpus: string) => writeFileSync(join(corpus, "dev/c.html"), "{}"),
    ]) {
      const set = bench({ a: { exit: 0 }, b: { exit: 0 } });
      change(set.corpus);
      const result = measure(set, "out", DEV);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /differs from FROZEN\.sha256 in 1 files: dev\/[bc]\.html/u);
      assert.deepEqual(runs(set), []);
    }
  });

  it("does not accept results when the corpus or the build changes during the run", () => {
    for (const file of ["set/dev/b.html", "build/dist/cli/index.js"]) {
      const set = bench({ a: { exit: 0 }, b: { exit: 0 } });
      // The first document makes the fake change a file; the list is rewritten, because the order names a path.
      const order = JSON.stringify({ exit: 0, touch: join(set.root, file) });
      writeFileSync(join(set.corpus, "dev/a.html"), order);
      const before = readFileSync(join(set.corpus, "FROZEN.sha256"), "utf8");
      const list = before.replace(/^[0-9a-f]{64}(?= {2}dev\/a\.html$)/mu, digest(order));
      writeFileSync(join(set.corpus, "FROZEN.sha256"), list);
      writeFileSync(join(set.root, "eligible.json"), readFileSync(join(set.root, "eligible.json"), "utf8").replace(digest(before), digest(list)));
      const result = measure(set, "out", DEV);
      assert.equal(result.status, 2, file);
      assert.match(result.stderr, /The results do not count/u);
      assert.equal(existsSync(join(set.root, "out/summary.json")), false);
    }
  });

  it("continues a killed run without running a finished document again", async () => {
    const set = bench({ a: { exit: 0 }, b: { exit: 0, hang: true }, c: { exit: 0 } });
    const lock = join(set.root, "lock");
    const child = spawn(process.execPath, argumentsFor(set, "out", [...DEV, "--lock", lock]), { stdio: "ignore", env: { ...process.env, FAKE_HANG: "1" } });
    const deadline = Date.now() + 30_000;
    while (runs(set).length < 2 && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50));
    assert.equal(existsSync(lock), true, "a document ran without the shared lock");
    child.kill("SIGTERM");
    await new Promise((done) => child.once("exit", done));
    assert.equal(existsSync(lock), false, "the killed run kept the lock");
    // A power cut can leave half a line.
    appendFileSync(join(set.root, "out/documents.jsonl"), '{"id":"b","exi');
    const result = measure(set, "out", DEV);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).documents, 3);
    assert.deepEqual(runs(set).map((path) => path.slice(-6, -5)), ["a", "b", "b", "c"]);
    assert.equal(measure(set, "out", [...DEV, "--args=--only x"]).status, 2, "other options continued the same run");
  });

  it("gives a holdout to a package once, and enters it in the ledger before the first document", () => {
    const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
    assert.equal(measure(set, "none", ["--split", "holdout"]).status, 2, "a holdout run without a package");
    const broken = measure(set, "out", HOLDOUT_C, { FAKE_DOCTOR_EXIT: "2" });
    assert.equal(broken.status, 2);
    assert.equal(existsSync(set.ledger), false, "a machine that cannot print used up the holdout");
    const first = measure(set, "out", [...HOLDOUT_C, "--reason", "acceptance"]);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(ledger(set).map(({ event, package: name, reason }) => [event, name, reason]), [["opened", "C", "acceptance"], ["sealed", "C", undefined]]);
    const started = readFileSync(join(set.root, "out/run.json"));
    rmSync(join(set.root, "out"), { recursive: true, force: true });
    // "out" twice: a refused start must not leave behind what would let the next one continue.
    for (const out of ["again", "out", "out"]) {
      const second = measure(set, out, [...HOLDOUT_C, "--reason", "please"]);
      assert.equal(second.status, 2, `a second use with --out ${out}`);
      assert.match(second.stderr, /package C has used this holdout/u);
    }
    assert.equal(runs(set).length, 1);
    assert.equal(measure(set, "for-e", HOLDOUT_E).status, 0, "another package has its own use");
    // Killed after run.json and before the ledger: nothing was used, and the start enters its use.
    rmSync(set.ledger);
    mkdirSync(join(set.root, "out"));
    writeFileSync(join(set.root, "out/run.json"), started);
    assert.equal(measure(set, "out", HOLDOUT_C).status, 0);
    assert.deepEqual(ledger(set).map(({ event }) => event), ["opened", "sealed"]);
  });

  it("counts an interrupted holdout run as the one use, and lets only that run continue", async () => {
    const set = bench({ a: { exit: 0 }, b: { exit: 0, hang: true } }, "holdout");
    const child = spawn(process.execPath, argumentsFor(set, "out", HOLDOUT_C), { stdio: "ignore", env: { ...process.env, FAKE_HANG: "1" } });
    const deadline = Date.now() + 30_000;
    while (runs(set).length < 2 && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50));
    child.kill("SIGTERM");
    await new Promise((done) => child.once("exit", done));
    assert.equal(measure(set, "elsewhere", HOLDOUT_C).status, 2);
    const result = measure(set, "out", HOLDOUT_C);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(ledger(set).map(({ event }) => event), ["opened", "sealed"]);
  });

  it("shows no document of a holdout, and seals the lines", () => {
    const set = bench({ "secret-one": { exit: 0, matched: 1000 }, "secret-two": { exit: 3 } }, "holdout");
    const result = measure(set, "out", HOLDOUT_C);
    assert.equal(result.status, 0, result.stderr);
    const shown = result.stdout + result.stderr + readFileSync(join(set.root, "out/summary.json"), "utf8");
    assert.doesNotMatch(shown, /secret-|TEXT OF/u);
    const lines = join(set.root, "out/documents.jsonl");
    assert.equal(statSync(lines).mode & 0o777, 0o400);
    assert.doesNotMatch(readFileSync(lines, "utf8"), /TEXT OF/u);
    assert.deepEqual(readdirSync(join(set.root, "out")).sort(), ["documents.jsonl", "run.json", "summary.json"]);
    const sealed = ledger(set).at(-1);
    assert.equal(sealed?.lines, lines);
    assert.equal(sealed?.linesSha256, digest(readFileSync(lines)));
  });

  it("runs the regression only after both acceptances, and reports a changed decision", () => {
    const set = bench({ a: { exit: 0, matched: 1000 }, b: { exit: 0, matched: 1000 } }, "holdout");
    assert.equal(measure(set, "c", HOLDOUT_C).status, 0);
    const early = measure(set, "early", REGRESSION);
    assert.equal(early.status, 2);
    assert.match(early.stderr, /no finished run of package E/u);
    assert.equal(measure(set, "e", [...HOLDOUT_E, "--args=--engine chrome"]).status, 0);
    assert.equal(measure(set, "other-options", [...REGRESSION, "--args=--engine other"]).status, 2);
    const equal = measure(set, "same", REGRESSION);
    assert.equal(equal.status, 0, equal.stderr);
    assert.equal(JSON.parse(equal.stdout).differentFromAcceptance, 0);
    // The release build decides one document differently.
    writeFileSync(set.cli, FAKE_CLI.replace("process.exitCode = order.exit;", 'process.exitCode = process.argv[2].endsWith("b.html") ? 1 : order.exit;'));
    assert.equal(measure(set, "changed", REGRESSION).status, 2, "a repeated regression run needs a reason");
    const changed = measure(set, "changed", [...REGRESSION, "--reason", "repair"]);
    assert.equal(changed.status, 1, changed.stderr);
    assert.equal(JSON.parse(changed.stdout).differentFromAcceptance, 1);
    const lines = join(set.root, "c/documents.jsonl");
    chmodSync(lines, 0o600);
    writeFileSync(lines, readFileSync(lines, "utf8").replace('"exit":0', '"exit":1'));
    assert.match(measure(set, "forged", [...REGRESSION, "--reason", "again"]).stderr, /sealed lines were changed/u);
  });
});
