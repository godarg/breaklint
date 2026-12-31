/**
 * The runner that counts finished documents and guards the holdouts, observed as a process.
 *
 * The CLI under it is a fake: each document is a JSON order for what that CLI should answer, and
 * the runner's own probe, the only HTML it gets, comes out as finished. The numbers it protects are
 * published, and a holdout cannot be used again, so its refusals matter more than its arithmetic.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
  /** Texts of the passages reported as lost, one character each. */
  lost?: string[];
  /** The losses are counted, but not listed. */
  unlisted?: true;
  gate?: true;
  unavailable?: string;
  pages?: number;
  declines?: [string, number][];
  /** Instead of `partial`. */
  status?: string;
  /** A field of the comparison that the report leaves out. */
  drop?: string;
  browser?: string;
  /** Commands of the fake, run before it answers: a file to write and its text. */
  write?: [string, string];
  hang?: true;
  /** Milliseconds before it answers. */
  wait?: number;
  /** Ends with this code and without a report. */
  silent?: number;
}

/** Knows `--engine` already, which package E adds to the real CLI. */
const FAKE_CLI = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const build = join(dirname(fileURLToPath(import.meta.url)), "../..");
const [file, ...options] = process.argv.slice(2);
const option = (name) => options[options.indexOf(name) + 1];
const text = readFileSync(file, "utf8");
const isProbe = text.startsWith("<");
if (options.includes("--engine") && !["pagedjs", "chrome"].includes(option("--engine"))) { console.error("breaklint: unknown engine"); process.exit(2); }
/** FAKE_LATER holds from the second document on, and for a probe that comes after the first one. */
const later = existsSync(join(build, "runs.txt")) ? JSON.parse(process.env.FAKE_LATER ?? "{}") : {};
if (!isProbe) appendFileSync(join(build, "runs.txt"), file + "\\n");
appendFileSync(join(build, "folders.txt"), process.cwd() + "\\n" + dirname(option("--out-dir")) + "\\n");
const order = isProbe ? { exit: 0, matched: 1000, ...JSON.parse(process.env.FAKE_PROBE ?? "{}"), ...later }
  : { ...JSON.parse(text), ...JSON.parse(process.env.FAKE_DOCUMENTS ?? "{}"), ...later };
if (order.write) writeFileSync(...order.write);
if (order.wait) await new Promise((done) => setTimeout(done, order.wait));
if (order.hang && process.env.FAKE_HANG) {
  process.stdout.write("TEXT OF THE DOCUMENT");
  // Closing the browser takes a moment; the shared lock must be held until it is closed.
  process.on("SIGTERM", () => setTimeout(() => { appendFileSync(join(build, "ended.txt"), String(existsSync(process.env.FAKE_HANG))); process.exit(1); }, 300));
  await new Promise((done) => setTimeout(done, 60_000));
}
if (order.silent !== undefined) { console.error(isProbe ? "the fake is broken" : "TEXT OF THE DOCUMENT"); process.exit(order.silent); }
const { visible = 1000, matched, flow = visible, lost = [] } = order;
const textComparison = order.unavailable ? { status: "unavailable", reason: order.unavailable, characters: {} } : matched === undefined ? undefined
  : { status: order.status ?? "partial", reason: null, lostTotal: lost.length, lost: lost.map((text) => ({ sid: "s1", text, characters: 1, before: null, pageBefore: 1, pageAfter: 1 })),
    characters: { visible, flow, matched, lost: lost.length, missing: 0, unclear: visible - matched - lost.length, unread: 0 } };
if (order.unlisted) textComparison.lost = [];
if (order.drop) { delete textComparison[order.drop]; delete textComparison.characters[order.drop]; }
const aborted = order.exit === 3;
console.log(JSON.stringify({ tool: { version: "0.0.0" }, environment: { browserVersion: order.browser ?? "Fake/1" },
  config: { file: process.env.FAKE_CONFIG ? { path: process.env.FAKE_CONFIG } : null, fingerprint: "f" },
  summary: { exitReasons: aborted ? [{ code: "infrastructure/render-unstable", detail: "TEXT OF THE DOCUMENT" }] : [] },
  documents: [{ pages: order.pages ?? (aborted ? 0 : 3), infrastructure: [], textComparison,
    notMeasured: [...(order.gate ? [{ reason: "env/text-comparison-unavailable", count: 1, detail: "TEXT OF THE DOCUMENT" }] : []),
      ...(order.declines ?? []).map(([reason, count]) => ({ reason, count }))] }] }));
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
    const template = (group ?? id).replace(/^(wikipedia|wikisource)-.*/u, "$1");
    if ((ids[template] ??= []).length < 5) ids[template].push(id);
  }
  writeFileSync(join(root, "eligible.json"), JSON.stringify({ corpora: { set: { frozenSha256: digest(list), splits: { [split]: { ids } } } } }));
  const ledger = join(root, "holdout-ledger.jsonl");
  writeFileSync(ledger, `${JSON.stringify({ event: "created", folder: root })}\n`);
  return { corpus, cli, build, root, ledger };
}

/** Writes the frozen list anew and names it in eligible.json, as someone who prepares a corpus would. */
function freeze({ corpus, root }: Bench, list: string): void {
  const before = digest(readFileSync(join(corpus, "FROZEN.sha256")));
  writeFileSync(join(corpus, "FROZEN.sha256"), list);
  writeFileSync(join(root, "eligible.json"), readFileSync(join(root, "eligible.json"), "utf8").replace(before, digest(list)));
}

/** Replaces one document before anything is measured. */
function rewrite(set: Bench, name: string, text: string): void {
  writeFileSync(join(set.corpus, name), text);
  const list = readFileSync(join(set.corpus, "FROZEN.sha256"), "utf8");
  freeze(set, list.split("\n").map((line) => (line.endsWith(`  ${name}`) ? `${digest(text)}  ${name}` : line)).join("\n"));
}

const argumentsFor = ({ corpus, cli, root }: Bench, out: string, more: string[]): string[] =>
  [RUNNER, "--corpus", corpus, "--cli", cli, "--out", join(root, out), ...more];

function measure(set: Bench, out: string, more: string[], env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, argumentsFor(set, out, more), { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 });
}

const DEV = ["--split", "dev"];
const HOLDOUT_C = ["--split", "holdout", "--package", "C"];
const HOLDOUT_E = ["--split", "holdout", "--package", "E"];
const REGRESSION = ["--split", "holdout", "--package", "regression"];
const runs = ({ build }: Bench): string[] => (existsSync(join(build, "runs.txt")) ? readFileSync(join(build, "runs.txt"), "utf8").split("\n").filter(Boolean) : []);
const names = (set: Bench): string[] => runs(set).map((path) => path.slice(-6, -5));
const json = (path: string): Record<string, unknown>[] => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
/** The entries after the one that says where the ledger belongs. */
const ledger = (set: Bench): Record<string, unknown>[] => json(set.ledger).slice(1);
const events = (set: Bench): unknown[] => ledger(set).map(({ event }) => event);
/** The runner's own folders for private files, as the fake was given them. */
const workFolders = ({ build }: Bench): string[] => readFileSync(join(build, "folders.txt"), "utf8").split("\n").filter((_, index) => index % 2 === 1);

const until = async (condition: () => boolean): Promise<void> => {
  const deadline = Date.now() + 30_000;
  while (!condition() && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
};

/** Starts the runner without waiting for it. `FAKE_HANG` names the lock whose presence the fake notes at its end. */
function begin(set: Bench, out: string, more: string[]): { stop(signal?: NodeJS.Signals): Promise<{ code: number | null; stderr: string }>; ended: Promise<{ code: number | null; stderr: string }> } {
  const child = spawn(process.execPath, argumentsFor(set, out, more), { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, FAKE_HANG: join(set.root, "lock") } });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  const ended = new Promise<{ code: number | null; stderr: string }>((done) => child.once("close", (code) => done({ code, stderr })));
  return { ended, stop: (signal) => { child.kill(signal); return ended; } };
}

describe("the corpus runner", () => {
  it("counts a document as finished only when enough of enough text was judged, and the numbers add up", () => {
    const set = bench({
      a: { exit: 0, matched: 995 }, b: { exit: 1, matched: 1000 }, c: { exit: 4, matched: 960, declines: [["env/x", 80], ["env/x", 2]] },
      // Exit 0 alone says nothing: 40 % judged, and too little text to lose anything from.
      d: { exit: 0, matched: 400 }, e: { exit: 0, matched: 940, gate: true },
      f: { exit: 0, matched: 499, visible: 499 }, g: { exit: 0, matched: 2000, visible: 2000, flow: 900 }, h: { exit: 4, matched: 0, visible: 0 },
      i: { exit: 4, unavailable: "limit-exceeded" }, j: { exit: 0 }, k: { exit: 3 },
      // A complete comparison does not help a run that ended with 3.
      l: { exit: 3, pages: 3, matched: 1000 },
    });
    const result = measure(set, "out", DEV);
    assert.equal(result.status, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.deepEqual(summary.outcomes, { finished: 3, aborted: 2, comparisonUnavailable: 2, tooLittleJudged: 2, tooLittleFlowText: 3 });
    assert.equal(Object.values<number>(summary.outcomes).reduce((sum, count) => sum + count, 0), summary.documents);
    assert.deepEqual(summary.reasons, { aborted: { "infrastructure/render-unstable": 2 }, comparisonUnavailable: { "limit-exceeded": 1, "not-in-the-report": 1 } });
    assert.equal(summary.finishedTemplates, 3);
    assert.deepEqual(summary.measuredWithoutRegardToText, { documents: 10, templates: 10 });
    assert.deepEqual(summary.judgedShare, { "atLeast0.98": 4, "atLeast0.95": 5, "atLeast0.9": 6 });
    assert.equal(summary.versions.browserVersion, "Fake/1");
    const lines = json(join(set.root, "out/documents.jsonl"));
    assert.deepEqual(lines[2]!.declines, { "env/x": 82 });
    assert.ok(lines.every(({ split }) => split === "dev"));
    assert.equal(readFileSync(join(set.build, "folders.txt"), "utf8").split("\n")[0], set.build, "the CLI looks for the renderer peers from its working directory");
    const pair = bench({ a: { exit: 0 }, b: { exit: 0, wait: 500 } });
    const { median } = JSON.parse(measure(pair, "out", DEV).stdout).wallMs;
    const [quick, slow] = json(join(pair.root, "out/documents.jsonl")).map(({ wallMs }) => wallMs as number);
    assert.equal(median, (quick! + slow!) / 2);
    assert.notEqual(quick, slow);
  });

  it("does not take a report for finished when a count of its text comparison is missing", () => {
    for (const drop of ["visible", "flow", "matched", "lost", "lostTotal"]) {
      const result = measure(bench({ a: { exit: 0, matched: 1000, drop } }), "out", DEV);
      assert.equal(result.status, 2, drop);
      assert.match(result.stderr, /no usable count/u);
    }
    assert.match(measure(bench({ a: { exit: 4, matched: 999, lost: ["A"], unlisted: true } }), "out", DEV).stderr, /does not list the lost passages/u);
    // Nor when the counts cannot all be true, or the comparison has a status nobody knows.
    for (const [order, why] of [
      [{ visible: 1, flow: 500, matched: 1 }, "more text in the flow than is visible"],
      [{ visible: 1000, matched: 1001 }, "more found than there was"],
      [{ visible: 1000, matched: 1000, lost: ["A"] }, "found and lost"],
      [{ visible: 1000, flow: 500, matched: 100, lost: Array.from({ length: 501 }, () => "A") }, "more lost than the flow holds"],
      [{ matched: 1000, status: "fine" }, "an unknown status"],
    ] as const) {
      const result = measure(bench({ a: { exit: 0, ...order } as Order }, "holdout"), "out", HOLDOUT_C);
      assert.equal(result.status, 2, why);
      assert.match(result.stderr, /contradicts itself/u, why);
    }
  });

  it("takes the first five of a template, and counts all Wikipedia editions as one, and all Wikisource editions", () => {
    for (const project of ["wikipedia", "wikisource"]) {
      const set = bench(Object.fromEntries(["g", "f", "e", "d", "c", "b", "a"].map((id) => [id, { exit: 0, group: `${project}-${id}` }])));
      const result = measure(set, "out", DEV);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(names(set), ["a", "b", "c", "d", "e"]);
      assert.equal(JSON.parse(result.stdout).templates, 1);
      writeFileSync(join(set.root, "eligible.json"), readFileSync(join(set.root, "eligible.json"), "utf8").replace('"e"', '"f"'));
      assert.equal(measure(set, "other", DEV).status, 2, "another choice than the frozen one was accepted");
    }
  });

  it("refuses a corpus with a changed, a missing or an additional file, before anything runs", () => {
    for (const change of [
      (corpus: string) => appendFileSync(join(corpus, "dev/b.html"), " "),
      (corpus: string) => rmSync(join(corpus, "dev/b.html")),
      (corpus: string) => writeFileSync(join(corpus, "dev/c.html"), "{}"),
      // The same bytes, but someone else's file.
      (corpus: string) => { renameSync(join(corpus, "dev/b.html"), join(corpus, "../b.html")); symlinkSync(join(corpus, "../b.html"), join(corpus, "dev/b.html")); },
    ]) {
      const set = bench({ a: { exit: 0 }, b: { exit: 0 } });
      change(set.corpus);
      const result = measure(set, "out", DEV);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /differs from FROZEN\.sha256 in 1 files: dev\/[bc]\.html/u);
      assert.deepEqual(runs(set), []);
    }
  });

  it("does not accept results when the corpus or the build changes during the run, and not after a repair either", () => {
    for (const [split, more] of [["dev", DEV], ["holdout", HOLDOUT_C]] as const) {
      for (const [name, changed] of [
        [`set/${split}/b.html`, " "], ["build/dist/cli/index.js", "\n// another build\n"], ["build/node_modules/pagedjs/package.json", '{"version":"2"}'],
      ] as const) {
        const set = bench({ a: { exit: 0 }, b: { exit: 0 } }, split);
        const file = join(set.root, name);
        mkdirSync(join(set.build, "node_modules/pagedjs"), { recursive: true });
        writeFileSync(join(set.build, "node_modules/pagedjs/package.json"), '{"version":"1"}');
        const original = readFileSync(file, "utf8");
        rewrite(set, `${split}/a.html`, JSON.stringify({ exit: 0, write: [file, changed.startsWith("{") ? changed : original + changed] }));
        const result = measure(set, "out", more);
        assert.equal(result.status, 2, name);
        assert.match(result.stderr, /The results do not count/u);
        assert.equal(existsSync(join(set.root, "out/summary.json")), false);
        writeFileSync(file, original);
        const again = measure(set, "out", more);
        assert.equal(again.status, 2, `${name}: the void run was accepted after the file was restored`);
        assert.match(again.stderr, /do not count/u);
        assert.equal(runs(set).length, 1, `${name}: a document was measured after the change`);
        if (split === "holdout") {
          assert.deepEqual(ledger(set).map(({ event, valid }) => [event, valid]), [["opened", undefined], ["sealed", false]]);
          rmSync(join(set.root, "out/void.json"));
          assert.match(measure(set, "out", more).stderr, /do not count/u, "the ledger alone must be enough");
        }
      }
    }
  });

  it("does not carry a result over a stop when the corpus had changed, though it is restored before the run continues", async () => {
    // Document a changes the next one, b changes itself, and a changes another file of the corpus.
    for (const [by, name] of [["a", "holdout/b.html"], ["b", "holdout/b.html"], ["a", "holdout/style.css"]] as const) {
      const set = bench({ a: { exit: 0, matched: 1000 }, b: { exit: 0, matched: 1000 }, c: { exit: 0, matched: 1000, hang: true } }, "holdout");
      const file = join(set.corpus, name), label = `${by} changes ${name}`, document = name.endsWith(".html");
      if (!document) {
        writeFileSync(file, "p {}");
        freeze(set, `${readFileSync(join(set.corpus, "FROZEN.sha256"), "utf8")}${digest("p {}")}  ${name}\n`);
      }
      rewrite(set, `holdout/${by}.html`, JSON.stringify({ exit: 0, matched: 1000, write: [file, JSON.stringify({ exit: 3 })] }));
      const original = readFileSync(file);
      const run = begin(set, "out", HOLDOUT_C);
      if (!document) await until(() => runs(set).length === 3);
      // A changed document ends the run by itself, before a line about it is stored. Another file is noticed at the end, here a signal.
      const { code, stderr } = await (document ? run.ended : run.stop());
      assert.equal(code, document ? 2 : 143, label);
      assert.match(stderr, /changed\. The results do not count/u, label);
      assert.deepEqual(json(join(set.root, "out/documents.jsonl")).map(({ id }) => id), document ? ["a"] : ["a", "b"], label);
      assert.deepEqual(ledger(set).map(({ event, valid }) => [event, valid]), [["opened", undefined], ["sealed", false]], label);
      writeFileSync(file, original);
      const again = measure(set, "out", HOLDOUT_C);
      assert.equal(again.status, 2, `${label}: ${again.stdout}`);
      assert.match(again.stderr, /do not count/u, label);
    }
  });

  it("refuses an --out that the ledger names for an earlier run, before the holdout is used", () => {
    const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
    assert.equal(measure(set, "out", HOLDOUT_C).status, 0);
    renameSync(join(set.root, "out"), join(set.root, "kept"));
    const refused = measure(set, "out", HOLDOUT_E);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /the ledger has a run of package C in this --out .*choose another folder/u);
    assert.deepEqual([events(set), runs(set).length], [["opened", "sealed"], 1], "package E has used the holdout");
    const elsewhere = measure(set, "e", HOLDOUT_E);
    assert.equal(elsewhere.status, 0, elsewhere.stderr);
  });

  it("stops before the first document when the build, its options or the browser cannot measure", () => {
    for (const [more, env, message] of [
      [["--args=--engine typo"], {}, /ended with exit 2 .*\n.*unknown engine/u],
      [[], { FAKE_PROBE: '{"silent":3}' }, /ended with exit 3 /u],
      [[], { FAKE_PROBE: '{"exit":0,"pages":0}' }, /cannot measure here/u],
      [[], { FAKE_CONFIG: "../breaklint.config.json" }, /a configuration file would change the results/u],
      // A build without the text comparison finishes no document, however many it prints.
      [[], { FAKE_PROBE: '{"unavailable":"no-pdf-reader"}' }, /not as finished/u],
    ] as const) {
      const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
      const broken = measure(set, "out", [...HOLDOUT_C, ...more], env);
      assert.equal(broken.status, 2);
      assert.match(broken.stderr, message);
      assert.deepEqual(events(set), [], "a start that cannot measure used up the holdout");
      assert.deepEqual(runs(set), []);
      assert.equal(measure(set, "out", HOLDOUT_C).status, 0, "the corrected start was refused");
    }
    assert.equal(measure(bench({ a: { exit: 0 } }), "out", DEV, { FAKE_PROBE: '{"unavailable":"no-pdf-reader"}' }).status, 0, "0.12.1 can be measured on the development half");
  });

  it("does not store a failure of the machine as a result, and continues after it", () => {
    for (const [env, message] of [
      [{ FAKE_DOCUMENTS: '{"silent":2}' }, /invocation invalid/u],
      [{ FAKE_DOCUMENTS: '{"silent":3}', FAKE_LATER: '{"silent":3}' }, /cannot measure here/u],
      [{ FAKE_LATER: '{"browser":"Fake/2"}' }, /changed during the run: before .*Fake\/1.* now .*Fake\/2/u],
    ] as const) {
      const set = bench({ a: { exit: 0, matched: 1000 }, b: { exit: 0, matched: 1000 } }, "holdout");
      const result = measure(set, "out", HOLDOUT_C, env);
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, message);
      assert.doesNotMatch(result.stderr, /[ab]\.html|TEXT OF/u);
      assert.deepEqual(events(set), ["opened", "stopped"]);
      const repaired = measure(set, "out", HOLDOUT_C);
      assert.equal(repaired.status, 0, repaired.stderr);
      assert.equal(JSON.parse(repaired.stdout).outcomes.finished, 2);
      assert.deepEqual(events(set), ["opened", "stopped", "sealed"]);
    }
    // The probe still passes, so this document broke the CLI. That is a result.
    const set = bench({ a: { exit: 0, silent: 1 }, b: { exit: 0 } });
    const result = measure(set, "out", DEV);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).reasons.aborted, { "exit-1-without-a-report": 1 });
  });

  it("ends a CLI that overruns its document budget, and counts the document as aborted", () => {
    const set = bench({ a: { exit: 0, hang: true }, b: { exit: 0 } });
    const result = measure(set, "out", [...DEV, "--args=--document-timeout-ms 4000", "--exit-grace-ms", "1000"], { FAKE_HANG: "/nowhere" });
    assert.equal(result.status, 0, result.stderr);
    const [line] = json(join(set.root, "out/documents.jsonl"));
    assert.deepEqual([line!.exit, line!.timedOut, line!.reason], [null, true, "killed"]);
    assert.ok((line!.wallMs as number) >= 5000 && (line!.wallMs as number) < 30_000, `stopped after ${line!.wallMs} ms, not after the budget in --args and the grace`);
  });

  it("takes only measuring options in --args, each once", () => {
    const set = bench({ a: { exit: 0 } });
    for (const args of ["--format html", "--out-dir /nowhere", "--out /nowhere/report.json", join(set.corpus, "holdout/a.html"), "--engine", "--engine --demo",
      "--document-timeout-ms 40000 --document-timeout-ms 90000", "--document-timeout-ms soon", "--document-timeout-ms 40000 x.html"]) {
      const result = measure(set, "out", [...DEV, `--args=${args}`]);
      assert.equal(result.status, 2, args);
      assert.match(result.stderr, /--args takes --document-timeout-ms and --engine, each once/u);
    }
    assert.equal(existsSync(join(set.build, "folders.txt")), false, "the CLI was started");
    assert.match(measure(set, "out", [...DEV, "--package", "C"]).stderr, /belongs to --split holdout/u);
    assert.equal(measure(set, "out", [...DEV, "--args=--document-timeout-ms 40000 --engine chrome"]).status, 0);
  });

  it("does not write into a frozen corpus or into the build, under any name", () => {
    const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
    symlinkSync(set.corpus, join(set.root, "alias"));
    for (const [out, more] of [["set/out", []], ["alias/out", []], ["build/dist/out", []], ["out", ["--lock", join(set.root, "alias/lock")]]] as const) {
      const result = measure(set, out, [...HOLDOUT_C, ...more]);
      assert.equal(result.status, 2, out);
      assert.match(result.stderr, /lies in a frozen corpus or in the build/u);
    }
    // The system follows a link before it goes up; a shortened path names the folder beside the corpus.
    symlinkSync(join(set.corpus, "holdout"), join(set.root, "inner"));
    assert.match(measure(set, "out", [...HOLDOUT_C, "--out", `${set.root}/inner/../out`]).stderr, /lies in a frozen corpus/u);
    assert.equal(measure(set, "out", HOLDOUT_C).status, 0, "a refused start left something behind");
  });

  it("continues a killed run without running a finished document again, and leaves nothing private behind", async () => {
    const set = bench({ a: { exit: 0 }, b: { exit: 0, hang: true }, c: { exit: 0 } });
    const lock = join(set.root, "lock");
    const run = begin(set, "out", [...DEV, "--lock", lock]);
    await until(() => runs(set).length === 2);
    assert.equal(existsSync(lock), true, "a document ran without the shared lock");
    const parallel = measure(set, "out", DEV);
    assert.equal(parallel.status, 2);
    assert.match(parallel.stderr, /another run is active/u);
    assert.equal((await run.stop()).code, 143);
    assert.equal(existsSync(lock), false, "the killed run kept the lock");
    assert.equal(readFileSync(join(set.build, "ended.txt"), "utf8"), "true", "the lock was released before the CLI had ended");
    assert.equal(workFolders(set).length, 3);
    assert.deepEqual(workFolders(set).filter((folder) => existsSync(folder)), []);
    // A power cut can leave half a line.
    appendFileSync(join(set.root, "out/documents.jsonl"), '{"id":"b","exi');
    const result = measure(set, "out", DEV);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).documents, 3);
    assert.deepEqual(names(set), ["a", "b", "b", "c"]);
    assert.equal(measure(set, "out", [...DEV, "--args=--document-timeout-ms 90000"]).status, 2, "other options continued the same run");
    appendFileSync(join(set.root, "out/documents.jsonl"), `${readFileSync(join(set.root, "out/documents.jsonl"), "utf8").split("\n")[0]}\n`);
    assert.match(measure(set, "out", DEV).stderr, /twice/u);
  });

  it("gives everything back when its terminal is closed", async () => {
    const set = bench({ a: { exit: 0, hang: true } });
    const run = begin(set, "out", [...DEV, "--lock", join(set.root, "lock")]);
    await until(() => runs(set).length === 1);
    assert.equal((await run.stop("SIGHUP")).code, 129);
    assert.equal(existsSync(join(set.root, "lock")), false, "the lock stayed");
    assert.deepEqual(workFolders(set).filter((folder) => existsSync(folder)), []);
    assert.equal(existsSync(join(set.root, "out.running")), false);
  });

  it("says who holds the shared lock, and gives up before a holdout is used", () => {
    const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
    const lock = join(set.root, "lock");
    mkdirSync(lock);
    const result = measure(set, "out", [...HOLDOUT_C, "--lock", lock, "--lock-wait-ms", "200"]);
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes(`waiting for ${lock}, held since`) && result.stderr.includes(`${lock} was held by others`), result.stderr);
    assert.equal(existsSync(lock), true, "the lock of someone else was removed");
    assert.deepEqual(events(set), []);
  });

  it("gives a holdout to a package once, and enters it in the ledger before the first document", () => {
    const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
    // The first document copies the ledger as it finds it.
    writeFileSync(set.cli, FAKE_CLI.replace("if (order.write)", 'if (!isProbe && !existsSync(join(build, "ledger.txt"))) writeFileSync(join(build, "ledger.txt"), readFileSync(join(build, "../holdout-ledger.jsonl")));\nif (order.write)'));
    assert.equal(measure(set, "none", ["--split", "holdout"]).status, 2, "a holdout run without a package");
    const first = measure(set, "out", [...HOLDOUT_C, "--reason", "acceptance"]);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(json(join(set.build, "ledger.txt")).map(({ event }) => event), ["created", "opened"]);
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
    writeFileSync(set.ledger, `${readFileSync(set.ledger, "utf8").split("\n")[0]}\n`);
    mkdirSync(join(set.root, "out"));
    writeFileSync(join(set.root, "out/run.json"), started);
    assert.equal(measure(set, "out", HOLDOUT_C).status, 0);
    assert.deepEqual(events(set), ["opened", "sealed"]);
  });

  it("keeps a used holdout used when its list is written anew, when it is renamed and when it is copied", () => {
    const set = bench({ a: { exit: 0, matched: 1000 }, b: { exit: 0, matched: 1000 } }, "holdout");
    assert.equal(measure(set, "out", HOLDOUT_C).status, 0);
    const list = readFileSync(join(set.corpus, "FROZEN.sha256"), "utf8");
    const copy = join(set.root, "elsewhere");
    mkdirSync(copy);
    for (const name of ["set", "eligible.json", "holdout-ledger.jsonl"]) cpSync(join(set.root, name), join(copy, name), { recursive: true });
    const copied = measure({ ...set, corpus: join(copy, "set") }, "copied", HOLDOUT_C);
    assert.match(copied.stderr, /only in the folder its ledger was created for/u);
    rmSync(join(copy, "holdout-ledger.jsonl"));
    assert.match(measure({ ...set, corpus: join(copy, "set") }, "copied", HOLDOUT_C).stderr, /no ledger here/u);

    // Another document under the same name, then the same documents in another order.
    const text = readFileSync(join(set.corpus, "holdout/b.html"), "utf8");
    rewrite(set, "holdout/b.html", `${text} `);
    assert.match(measure(set, "changed", HOLDOUT_C).stderr, /with another FROZEN\.sha256/u);
    rewrite(set, "holdout/b.html", text);
    freeze(set, `${list.trimEnd().split("\n").reverse().join("\n")}\n`);
    assert.match(measure(set, "reordered", HOLDOUT_C).stderr, /with another FROZEN\.sha256/u);
    const renamed = { ...set, corpus: join(set.root, "new") };
    renameSync(set.corpus, renamed.corpus);
    writeFileSync(join(set.root, "eligible.json"), readFileSync(join(set.root, "eligible.json"), "utf8").replace('"set"', '"new"'));
    assert.match(measure(renamed, "renamed", HOLDOUT_C).stderr, /with another FROZEN\.sha256/u);
    freeze(renamed, list);
    assert.match(measure(renamed, "renamed", HOLDOUT_C).stderr, /package C has used this holdout/u);
    assert.equal(runs(set).length, 2);
  });

  it("lets one of two simultaneous starts use the holdout", async () => {
    for (let round = 0; round < 5; round += 1) {
      const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
      const both = await Promise.all(["one", "two"].map((out) => begin(set, out, HOLDOUT_C).ended));
      assert.deepEqual(both.map(({ code }) => code).sort(), [0, 2], both.map(({ stderr }) => stderr).join(""));
      assert.deepEqual(events(set), ["opened", "sealed"]);
    }
    // The step itself, without the luck of the timing: someone else is in it.
    const set = bench({ a: { exit: 0, matched: 1000 } }, "holdout");
    writeFileSync(`${set.ledger}.claim`, "1\n");
    assert.match(measure(set, "out", HOLDOUT_C).stderr, /names process 1\./u);
    assert.deepEqual(events(set), []);
  });

  it("counts an interrupted holdout run as the one use, and lets only that run continue", async () => {
    const set = bench({ a: { exit: 0, matched: 1000, hang: true }, b: { exit: 0, matched: 1000 } }, "holdout");
    const run = begin(set, "out", HOLDOUT_C);
    await until(() => runs(set).length === 1);
    assert.equal((await run.stop()).code, 143);
    assert.deepEqual(workFolders(set).filter((folder) => existsSync(folder)), [], "text of a holdout stayed in the temporary folder");
    assert.equal(measure(set, "elsewhere", HOLDOUT_C).status, 2);
    const result = measure(set, "out", HOLDOUT_C);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(events(set), ["opened", "stopped", "sealed"]);
    assert.deepEqual(names(set), ["a", "a", "b"]);
  });

  it("never measures a sealed holdout again, whatever became of its lines", () => {
    const set = bench({ a: { exit: 0, matched: 1000 }, b: { exit: 0, matched: 1000 } }, "holdout");
    assert.equal(measure(set, "out", HOLDOUT_C).status, 0);
    const again = measure(set, "out", HOLDOUT_C);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(JSON.parse(again.stdout).documents, 2);
    const lines = join(set.root, "out/documents.jsonl");
    chmodSync(lines, 0o600);
    writeFileSync(lines, readFileSync(lines, "utf8").replace('"exit":0', '"exit":1'));
    assert.match(measure(set, "out", HOLDOUT_C).stderr, /sealed lines were changed/u);
    rmSync(lines);
    assert.match(measure(set, "out", HOLDOUT_C).stderr, /sealed lines were changed/u);
    assert.equal(runs(set).length, 2);
  });

  it("shows no document of a holdout, and seals the lines", async () => {
    const set = bench({ "secret-one": { exit: 0, matched: 1000 }, "secret-two": { exit: 3 }, "secret-wait": { exit: 0, hang: true } }, "holdout");
    const run = begin(set, "out", HOLDOUT_C);
    await until(() => runs(set).length === 3);
    assert.equal(statSync(join(set.root, "out/documents.jsonl")).mode & 0o777, 0o600, "the lines of a holdout are private from the first one on");
    await run.stop();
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
    const set = bench({ a: { exit: 0, matched: 1000 }, b: { exit: 4, matched: 999, lost: ["A"] } }, "holdout");
    assert.equal(measure(set, "c", HOLDOUT_C).status, 0);
    assert.doesNotMatch(readFileSync(join(set.root, "c/documents.jsonl"), "utf8"), /"A"/u, "the lines quote a lost passage");
    const early = measure(set, "early", REGRESSION);
    assert.equal(early.status, 2);
    assert.match(early.stderr, /no finished run of package E/u);
    assert.equal(measure(set, "e", [...HOLDOUT_E, "--args=--engine chrome"]).status, 0);
    assert.equal(measure(set, "other-options", [...REGRESSION, "--args=--engine pagedjs"]).status, 2);
    const equal = measure(set, "same", REGRESSION);
    assert.equal(equal.status, 0, equal.stderr);
    assert.equal(JSON.parse(equal.stdout).differentFromAcceptance, 0);
    // The release build decides one document differently, or loses as much text in another place.
    for (const [out, from, to] of [
      ["changed", "process.exitCode = order.exit;", 'process.exitCode = file.endsWith("b.html") ? 1 : order.exit;'],
      ["elsewhere", "lost.map((text) => ({", 'lost.map(() => "B").map((text) => ({'],
    ] as const) {
      writeFileSync(set.cli, FAKE_CLI.replace(from, to));
      assert.equal(measure(set, out, REGRESSION).status, 2, "a repeated regression run needs a reason");
      const changed = measure(set, out, [...REGRESSION, "--reason", "repair"]);
      assert.equal(changed.status, 1, `${out}: ${changed.stderr}`);
      assert.equal(JSON.parse(changed.stdout).differentFromAcceptance, 1);
      assert.equal(readFileSync(join(set.root, out, "different.json"), "utf8"), '["b"]\n');
    }
    // An acceptance that does not count is none, and it does not hide the one that does.
    writeFileSync(set.cli, FAKE_CLI);
    const entries = readFileSync(set.ledger, "utf8");
    writeFileSync(set.ledger, entries.replaceAll('"valid":true', '"valid":false'));
    assert.match(measure(set, "void", [...REGRESSION, "--reason", "again"]).stderr, /no finished run of package C/u);
    const [created, ...others] = entries.split("\n");
    writeFileSync(set.ledger, [created, JSON.stringify({ ...JSON.parse(others.find((line) => line.includes('"event":"sealed"')) ?? "") as object, valid: false, lines: "/nowhere" }), ...others].join("\n"));
    const beside = measure(set, "beside", [...REGRESSION, "--reason", "again"]);
    assert.equal(beside.status, 0, beside.stderr);
    const lines = join(set.root, "c/documents.jsonl");
    chmodSync(lines, 0o600);
    writeFileSync(lines, readFileSync(lines, "utf8").replace('"exit":0', '"exit":1'));
    assert.match(measure(set, "forged", [...REGRESSION, "--reason", "again"]).stderr, /sealed lines were changed/u);
  });

  it("runs when it is started through a symlink", () => {
    const set = bench({ a: { exit: 0 } });
    const link = join(set.root, "runner.mjs");
    symlinkSync(RUNNER, link);
    const result = spawnSync(process.execPath, [link, "--corpus", "/nowhere"], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--split is missing/u);
  });
});
