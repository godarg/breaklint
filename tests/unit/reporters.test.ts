import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { OUTPUT_FORMATS } from "../../src/core/enums.ts";
import { buildReport } from "../../src/core/build-report.ts";
import { runDocument } from "../../src/core/engine.ts";
import { ALL_RULES } from "../../src/rules/index.ts";
import { resolveConfig, toReportConfig } from "../../src/config/resolve.ts";
import { effectiveConfigFingerprint } from "../../src/config/contract.ts";
import { render } from "../../src/report/index.ts";
import { redactPaths, redactReport } from "../../src/report/redact.ts";
import { infraLines, MAX_DETAIL_CHARS, MAX_VALUE_CHARS } from "../../src/report/infra.ts";
import { divergenceDetail } from "../../src/render/evidence.ts";
import { LABELS } from "../../src/report/mandatory.ts";
import type { Report, Snapshot } from "../../src/core/types.ts";
import { REPORT_SCHEMA_VERSION } from "../../src/core/enums.ts";
import { checkReadmeDemo, corruptions } from "../tools/readme-demo-contract.mjs";

function demoReport(): Report {
  const parsed = JSON.parse(readFileSync(new URL("../../examples/demo-snapshot.json", import.meta.url), "utf8")) as {
    snapshot: Snapshot;
  };
  const outcome = runDocument(
    { path: "examples/demo.html", snapshot: parsed.snapshot, infrastructure: [] },
    { failOn: "error", activeRules: [...ALL_RULES], optionsByRule: {}, coverageFloors: {} },
  );
  return buildReport({
    outcomes: [outcome],
    mode: "demo",
    source: "handwritten snapshot fixture",
    toolVersion: "0.1.0",
    commit: null,
    startedAt: new Date(0).toISOString(),
    durationMs: 0,
    rulesRun: ALL_RULES.length,
    failOn: "error",
    environment: {
      browserVersion: "",
      platform: "test",
      rendererPath: null,
      rendererPresent: false,
      layoutSource: { engine: "pagedjs", version: "0.4.3" },
      rasterizer: null,
      rasterizerVersion: null,
      textPositionExtractor: null,
      fontFamiliesResolved: [],
      locale: "de-DE",
    },
    config: toReportConfig(resolveConfig({ file: undefined, cli: {} }), {
      interventions: [], networkBlocked: 0,
    }),
  });
}

/**
 * What `npx breaklint --demo` actually prints, obtained by running the CLI — not by rebuilding the
 * report in-process.
 *
 * `demoReport()` above is a fixture for the reporters: it activates ALL_RULES and passes
 * `rulesRun: ALL_RULES.length`. The CLI does neither — it resolves the default configuration, and
 * since 0.6.0 `layout/half-empty-page` is off by default. Two documentation guards compared against
 * `demoReport()` (and one of them against a copy of the README typed into this file), so the
 * published README kept "seven findings" and "rules run: 13" while the shipped command printed five
 * and 12, and every guard stayed green. The oracle for a documented command is the command.
 */
const CLI_SOURCE = fileURLToPath(new URL("../../src/cli/index.ts", import.meta.url));
function runRealDemo(extraArgs: readonly string[] = []): { code: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, ["--experimental-strip-types", CLI_SOURCE, "--demo", ...extraArgs], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      // A hung CLI must fail this test, not stall the suite. The demo needs no browser and
      // finishes in well under a second; the budget only bounds a hang.
      timeout: 60_000,
    });
    return { code: 0, stdout, stderr: "" };
  } catch (error) {
    const e = error as { status: number | null; stdout?: string; stderr?: string };
    return { code: e.status ?? -1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}


/** A clean live-style report carrying the positive geometry second-opinion event. */
function positiveApparatusReport(base: Report): Report {
  const parsed = JSON.parse(readFileSync(new URL("../../examples/demo-snapshot.json", import.meta.url), "utf8")) as {
    snapshot: Snapshot;
  };
  const outcome = runDocument(
    {
      path: "third-party.html",
      snapshot: parsed.snapshot,
      infrastructure: [
        {
          kind: "geometry-cross-check-passed",
          detail: "Browser layout cross-check passed for 8 of 8 required samples at 0.05 px tolerance.",
          measured: { candidates: 12, eligible: 8, checked: 8, required: 8, maxDeltaPx: 0, tolerancePx: 0.05 },
        },
      ],
    },
    {
      failOn: "error",
      // This rule has one measured candidate and no finding in the demo snapshot, so the report
      // is genuinely clean rather than hand-edited into a state the engine cannot produce.
      activeRules: [ALL_RULES.find((rule) => rule.id === "layout/orphan")!],
      optionsByRule: {},
      coverageFloors: {},
    },
  );
  return buildReport({
    outcomes: [outcome],
    mode: "live",
    source: "rendered",
    toolVersion: "0.3.1",
    commit: null,
    startedAt: new Date(0).toISOString(),
    durationMs: 0,
    rulesRun: 1,
    failOn: "error",
    environment: base.environment,
    config: base.config,
  });
}

/** Every mandatory fact, and the aliases each format is allowed to use for it. */
const ALIASES: Record<keyof typeof LABELS, string[]> = {
  inputsFound: [LABELS.inputsFound, "inputsFound"],
  pagesAnalysed: [LABELS.pagesAnalysed, "pagesAnalysed"],
  rulesRun: [LABELS.rulesRun, "rulesRun"],
  measuredRules: [LABELS.measuredRules, "measuredRules"],
  notMeasuredTotal: [LABELS.notMeasuredTotal, "notMeasured"],
  runVerdict: [LABELS.runVerdict, "runVerdict"],
  mode: [LABELS.mode],
  failOn: [LABELS.failOn, "failOn"],
  gateTriggeredBy: [LABELS.gateTriggeredBy, "gateTriggeredBy"],
};

describe("output formats", () => {
  const report = demoReport();

  it("the README demo excerpt is what `npx breaklint --demo` prints", () => {
    // Read from README.md itself and compared against a real CLI run. The earlier guard compared
    // a string typed into this test against `demoReport()`; it never opened the README, so the
    // README could say anything, and the in-process report ran a rule the CLI does not run.
    //
    // The parser is shared with the packed-consumer steps in .github/workflows/ci.yml and
    // release.yml, which run it over the README inside node_modules/breaklint and the installed
    // `bin` (tests/tools/readme-demo-contract.mjs). This test sees the source tree; those steps see
    // what ships. Both oracles are a command that actually ran.
    const demo = runRealDemo();
    assert.equal(demo.code, 1, `--demo must end 1; stderr: ${demo.stderr}`);
    const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
    const result = checkReadmeDemo(readme, demo.stdout, demo.code);
    assert.ok(result.valid, `README demo excerpt drifted from the real --demo output:\n${result.issues.join("\n")}`);
    assert.ok((result.printed ?? 0) > 0, "the demo printed no finding at all");

    // The guard itself must be able to fail on this exact output: one character of a quoted
    // line, of the counter line, and the count word.
    const controls = corruptions(readme);
    assert.equal(controls.length, 3, "the negative controls could not be built from this README");
    for (const control of controls) {
      assert.equal(checkReadmeDemo(control.text, demo.stdout, demo.code).valid, false, `a README with a corrupted ${control.name} still passed`);
    }

    // The excerpt may shorten, but only where it says so. Each of these hides a shortening.
    const excerpt = /```\n(error [\s\S]*?)\n```\n/u.exec(readme)?.[1] ?? "";
    assert.ok(excerpt.includes("…"), "the README excerpt no longer shows its shortening");
    const lines = excerpt.split("\n");
    const hidden: Array<[string, string[]]> = [
      ["the omission line removed", lines.filter((line) => line.trim() !== "…")],
      ["a shortened line's mark removed", lines.map((line) => (line.startsWith("  detail ") ? line.replace(/ …$/u, "") : line))],
      ["the counter line's closing mark removed", lines.map((line, i) => (i === lines.length - 1 ? line.replace(/ · …$/u, "") : line))],
      ["a line quoted from another finding", lines.map((line) => (line.startsWith("  measured ") ? "  measured   848 px; threshold 606 px (uncalibrated)" : line))],
      ["a line that keeps almost nothing of its own", lines.map((line) => (line.startsWith("  detail ") ? "  detail     This …" : line))],
    ];
    for (const [name, next] of hidden) {
      assert.equal(checkReadmeDemo(readme.replace(excerpt, next.join("\n")), demo.stdout, demo.code).valid, false, `a README with ${name} still passed`);
    }
  });

  for (const format of OUTPUT_FORMATS) {
    it(`${format} carries every mandatory counter`, () => {
      // A format that shows only the findings makes the blind run invisible again, and a format
      // that hides its gate threshold leaves the reader unable to say what exit 0 meant. Both
      // were real defects, so both are checked here rather than trusted.
      const out = render(report, format);
      const missing = (Object.keys(ALIASES) as (keyof typeof ALIASES)[]).filter(
        (key) => !ALIASES[key].some((alias) => out.includes(alias)),
      );
      assert.deepEqual(missing, [], `${format} is missing: ${missing.join(", ")}`);
    });

    it(`${format} produces output for a clean run too`, () => {
      // The empty state is where a checker most easily reports its own idleness as success.
      const clean: Report = { ...report, findings: [], documents: report.documents.map((d) => ({ ...d, findings: [] })) };
      const out = render(clean, format);
      assert.ok(out.length > 0, "empty output");
      const missing = (Object.keys(ALIASES) as (keyof typeof ALIASES)[]).filter(
        (key) => !ALIASES[key].some((alias) => out.includes(alias)),
      );
      assert.deepEqual(missing, [], `${format} drops counters when there are no findings`);
    });
  }

  it("the console does not say that the checks passed when it lists a finding below the gate", () => {
    const passed: Report = { ...report, runVerdict: "clean", exitCode: 0, summary: { ...report.summary, exitReasons: [], gateTriggeredBy: null } };
    assert.ok(passed.findings.length > 0, "premise");
    assert.match(render(passed, "console"), /^all requested checks ran; no finding reached the gate$/mu);
    assert.doesNotMatch(render(passed, "console"), /ran and passed/u);
    const blind = passed.documents.flatMap((document) => Object.values(document.coverage)).filter((row) => row.measured === 0 && row.candidates > 0).length;
    assert.ok(blind > 1, "premise: rules with places and no measurement");
    assert.match(render({ ...passed, findings: [] }, "console"), new RegExp(`^the checks that could measure passed; ${blind} rules could judge none of their places, see below$`, "mu"));
    const judged = passed.documents.map((document) => ({ ...document, findings: [], coverage: Object.fromEntries(Object.entries(document.coverage).filter(([, row]) => row.measured > 0 || row.candidates === 0)) }));
    const all = render({ ...passed, findings: [], documents: judged }, "console");
    assert.match(all, /^all requested checks ran and passed$/mu);
    assert.match(all, /^why exit 0: .* reached fail-on \w+$/mu);
  });

  it("does not say that nothing was checked when one of two documents was measured", () => {
    const outcome = runDocument({ path: "broken.html", snapshot: null, infrastructure: [{ kind: "pagination-aborted", detail: "stopped", measured: null }] },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} });
    const half: Report = { ...report, runVerdict: "infrastructure", exitCode: 3, inputsFound: 2, findings: [], documents: [...report.documents.map((document) => ({ ...document, findings: [] })), outcome.report] };
    const text = render(half, "console");
    assert.doesNotMatch(text, /Checked nothing|No findings/u);
    assert.match(text, /^Checked 5 pages in 1 of 2 documents, without findings there; the run could not finish its checks\. This is not a clean result\.$/mu);
    assert.match(render({ ...half, inputsFound: 1, pagesAnalysed: 0, documents: [outcome.report] }, "console"), /^Checked nothing: the run stopped before it could measure 1 document\./mu);
  });

  it("html is self-contained: no external request of any kind", () => {
    const html = render(report, "html");
    for (const pattern of [/<script/iu, /src\s*=\s*["']https?:/iu, /@import/iu, /<link[^>]+href\s*=\s*["']https?:/iu]) {
      assert.ok(!pattern.test(html), `html reaches out: ${pattern}`);
    }
  });

  it("sarif gives no physicalLocation to a finding without a source", () => {
    // Fourteen margin boxes produced by the paginator have no source id. Pointing a code
    // scanner at "line 1" for them would be an invented fact.
    const sarif = JSON.parse(render(report, "sarif")) as {
      runs: { results: { locations: { physicalLocation?: unknown; logicalLocations?: unknown }[] }[] }[];
    };
    const results = sarif.runs[0]?.results ?? [];
    const withoutSource = report.findings.filter((f) => f.source === null).length;
    const logical = results.filter((r) => r.locations.some((l) => l.logicalLocations)).length;
    assert.equal(logical, withoutSource, "every sourceless finding must be a logicalLocation");
  });

  it("json is parseable and round-trips the verdict", () => {
    const parsed = JSON.parse(render(report, "json")) as Report;
    assert.equal(parsed.runVerdict, report.runVerdict);
    assert.equal(parsed.exitCode, report.exitCode);
    assert.equal(parsed.schemaVersion, REPORT_SCHEMA_VERSION);
    assert.equal(parsed.profileKind, "document");
    assert.match(parsed.config.fingerprint, /^[0-9a-f]{64}$/u);
    assert.equal(parsed.config.fingerprint, effectiveConfigFingerprint(parsed.config.effective));
  });

  /**
   * A positive second-opinion event is evidence that the apparatus ran, not a failure merely
   * because it shares the infrastructure channel with fatal events. The first implementation
   * projected every event as a JUnit failure, a SARIF error and an HTML checker failure. That made
   * the new real-document success evidence turn an exit-0 report red in downstream tools.
   *
   * Red condition: infer failure from event presence in any projection instead of using the
   * engine's fatality contract, and one of these surface-specific assertions fails.
   */
  it("positive geometry evidence stays visible without becoming a reporter failure", () => {
    const positive = positiveApparatusReport(report);
    assert.equal(positive.exitCode, 0, "precondition: the engine treats the event as non-fatal");
    assert.equal(positive.runVerdict, "clean", "precondition: the run itself is clean");

    for (const format of OUTPUT_FORMATS) {
      assert.match(render(positive, format), /geometry-cross-check-passed/u, `${format}: positive evidence vanished`);
    }

    const junit = render(positive, "junit");
    const root = /<testsuites\b[^>]*>/u.exec(junit)?.[0] ?? "";
    assert.match(root, /failures="0"/u, "JUnit root must remain green");
    assert.doesNotMatch(junit, /<failure\b/u, "JUnit must not manufacture a failure element");
    assert.match(junit, /<system-out>note:/u, "JUnit must retain the diagnostic as non-fatal output");

    const sarif = JSON.parse(render(positive, "sarif")) as {
      runs: { invocations: { executionSuccessful: boolean; toolExecutionNotifications: { level: string }[] }[] }[];
    };
    assert.equal(sarif.runs[0]!.invocations[0]!.executionSuccessful, true);
    assert.deepEqual(sarif.runs[0]!.invocations[0]!.toolExecutionNotifications.map((n) => n.level), ["note"]);

    const console = render(positive, "console");
    assert.match(console, /evidence geometry-cross-check-passed/u);
    assert.doesNotMatch(console, /checker geometry-cross-check-passed/u);

    const html = render(positive, "html");
    assert.match(html, /Measurement apparatus/u);
    assert.doesNotMatch(html, /Checker failure/u);
    assert.match(render(positive, "markdown"), /## Measurement apparatus/u);
  });

  /**
   * The error state has to be distinguishable from the empty state, on the surface a user reads.
   *
   * Measured before this existed: a run that exited 3 because the PDF did not reproduce the page
   * the rules measured printed `checked 0 pages in 1 document, no findings` — the wording of a
   * clean run — and the reason appeared nowhere in the console output at all. Every diagnostic
   * this project wrote into its infrastructure events reached the JSON and never a reader. The
   * console reporter had guarded its empty state against exactly this since it was written, and
   * had left the error state open.
   *
   * Red condition: stop projecting infrastructure events, or let the empty-state sentence apply
   * to an infrastructure verdict, and one of the assertions below fails.
   */
  it("an infrastructure failure is visible on the console and is not worded as a clean run", () => {
    const outcome = runDocument(
      {
        path: "doc.html",
        snapshot: null,
        infrastructure: [
          {
            kind: "render-unstable",
            // The producer, called. This test is about the console naming the kind and the reason,
            // not about length — but a shortened hand-copy of a production sentence is still a copy
            // that does not follow the original, and this was the last one in the repo.
            detail: divergenceDetail([2]),
            measured: { divergentPages: 1 },
          },
        ],
      },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    const broken = buildReport({
      outcomes: [outcome],
      mode: "live",
      source: "rendered",
      toolVersion: "0.1.0",
      commit: null,
      startedAt: new Date(0).toISOString(),
      durationMs: 0,
      rulesRun: 0,
      failOn: "error",
      environment: report.environment,
      config: report.config,
    });
    assert.equal(broken.exitCode, 3, "precondition: this is an infrastructure run");

    // EVERY format, not the one this repair was written in. The first version of this test
    // asserted on `console` alone, and an audit then measured the other five: markdown and html
    // still printed "No findings." on an exit-3 run, junit rendered failures="0" — which every
    // CI front-end reads as a green build — and sarif set executionSuccessful:false while naming
    // neither the kind nor the reason. The repair had generalised over the reporter it lived in
    // rather than over the property it was about.
    for (const format of OUTPUT_FORMATS) {
      const text = render(broken, format);
      assert.match(text, /render-unstable/u, `${format}: the kind that caused the exit must appear`);
      assert.match(text, /dom-pdf-divergence/u, `${format}: and so must the reason, the useful half`);
      assert.doesNotMatch(
        text,
        /No findings/iu,
        `${format}: that is the wording of a clean run, and this run did not look at anything`,
      );
    }

    // The number a CI system reads first has to reflect it too — and it is the attribute on the
    // ROOT `<testsuites>` element, not any `failures="…"` anywhere in the document. A first
    // version of this line matched the whole string and was satisfied by the inner checker
    // suite while the root still said failures="0": the assertion looked right and gated nothing,
    // measured green under the mutation it existed to catch.
    const junit = render(broken, "junit");
    const root = /<testsuites\b[^>]*>/u.exec(junit)?.[0] ?? "";
    assert.ok(root.length > 0, "no <testsuites> root element in the junit output");
    const rootFailures = /failures="(\d+)"/u.exec(root)?.[1];
    assert.equal(rootFailures, "1", `the root <testsuites> reports failures=${rootFailures}; CI reads this as green`);
  });

  /**
   * A report is something a user pastes into an issue, so it must not carry the account name of
   * whoever ran the tool. `/Users/…` is a hard blocklist item for this project.
   *
   * Measured before the redaction existed: projecting infrastructure events to the console was
   * right, but it printed `InfraEvent.measured` raw, and `render-run.ts` puts the resolved browser
   * path in that field — so the repair that made the error state visible ALSO made an absolute
   * path visible. The realistic trigger is a puppeteer-cached Chrome under the home directory.
   *
   * Red condition: remove the redaction from `render()` and every format below fails.
   */
  it("no format leaks an absolute user path", () => {
    const outcome = runDocument(
      {
        path: "doc.html",
        snapshot: null,
        infrastructure: [
          {
            kind: "checker-crashed",
            detail: "the probe is not wired to a browser in this build.",
            // The REAL leak path: a puppeteer-cached Chrome under THIS process's home directory.
            // A first version used a hard-coded `/Users/someone/…`, which the redaction no longer
            // touches by design — foreign-machine paths cannot be redacted without guessing which
            // segment is an account name, and guessing corrupts legitimate output. Testing with a
            // foreign path measured a scope the tool deliberately does not have.
            measured: { stage: "measure", browser: join(homedir(), ".cache/puppeteer/chrome/chrome") },
          },
        ],
      },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    const leaky = buildReport({
      outcomes: [outcome],
      mode: "live",
      source: "rendered",
      toolVersion: "0.1.0",
      commit: null,
      startedAt: new Date(0).toISOString(),
      durationMs: 0,
      rulesRun: 0,
      failOn: "error",
      environment: { ...report.environment, rendererPath: join(homedir(), "bin/chrome") },
      config: report.config,
    });
    for (const format of OUTPUT_FORMATS) {
      const text = render(leaky, format);
      // One assertion, and its truth does not come from `redact.ts`. There used to be a second one
      // above this line calling `hasAbsoluteUserPath`, a helper that re-implemented the redaction's
      // own matching rule — so the check asked the redaction its own question and could only agree
      // with it. An audit reverted that helper to an earlier, disagreeing version and the suite
      // stayed 170/170, because this fixture contains none of the strings the two versions differ
      // on. The helper had no caller in `src/` at all. It is deleted rather than gated: a checker
      // whose only consumer is the assertion it cannot fail is not a gate.
      assert.ok(!text.includes(homedir()), `${format} contains the literal home directory`);
      // and the redaction marker is there, so the case is not passing because nothing was emitted
      assert.match(text, /~/u, `${format} shows no redaction marker — did the payload reach it at all?`);
    }
  });

  /**
   * The demo's own numbers, so `maintainers/status.md` cannot state them wrong again.
   *
   * That file once said "8 findings across 8 rules", later "7 findings across 6 rules" — the
   * second was true only of `demoReport()`, where `layout/half-empty-page` still runs and fires
   * twice; the CLI has had it off by default since 0.6.0. Nothing in the repository
   * computed either number, which is precisely how the earlier "209 leaf values" survived: a
   * figure in the file designated as the truth source, arrived at by counting once, by hand.
   *
   * Red condition: change either number here, or change the demo fixture so the counts move, and
   * this fails with both values named.
   */
  it("the demo produces the counts maintainers/status.md states", () => {
    // From the real CLI's JSON report, not from `demoReport()`: that fixture activates every rule,
    // and it carried "7 findings across 6 rules" in this assertion and in the row for as long as
    // the shipped command printed 5 across 5 (see `runRealDemo`).
    let demoJson = "";
    //
    // Written with `--out`, not read from stdout: this guard checks the counts, so it reads the
    // file the CLI finished writing. (The pipe once cut the report at a multiple of the pipe
    // buffer; that is fixed and pinned by tests/e2e/cli-pipe-integrity.test.ts.)
    const outDir = mkdtempSync(join(tmpdir(), "breaklint-demo-json-"));
    try {
      const outFile = join(outDir, "demo.json");
      const run = runRealDemo(["--format", "json", "--out", outFile]);
      assert.equal(run.code, 1, `the demo must end 1 — a demo that ends 0 shows no finding; stderr: ${run.stderr}`);
      demoJson = readFileSync(outFile, "utf8");
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
    const demo = JSON.parse(demoJson) as Report;
    assert.equal(demo.mode, "demo", "the JSON report is not the demo's");
    const ruleIds = new Set(demo.findings.map((f) => f.ruleId));
    assert.equal(demo.findings.length, 5, "findings in the demo");
    assert.equal(ruleIds.size, 5, "distinct rules in the demo");
    assert.equal(demo.exitCode, 1, "the demo must end 1 — a demo that ends 0 shows no finding");
    // The doc row itself, matched WHOLE. A substring match is not enough and was measured not
    // enough: an audit replaced the row with "NOT VERIFIED: the demo does not run at all, and never
    // produced exit 1, 8 findings across 7 rules" and the assertion still passed, because the
    // phrase it looked for was still in there — inside a sentence saying the opposite. Whole-line
    // equality is brittle by design: any rewording of this row is meant to come back here.
    //
    // Selected by the row's own shape, not by the first mention anywhere in the file: the release
    // record above it cites the demo's exit code and counts in prose, and a `includes` selector
    // picked THAT line and compared it against the canonical row. The finding was correct and the
    // subject was wrong. Exactly one row may open this way; a second would make "the row" a guess.
    const status = readFileSync(new URL("../../maintainers/status.md", import.meta.url), "utf8");
    const rows = status.split("\n").filter((l) => l.startsWith("| `npx breaklint --demo` |"));
    assert.equal(rows.length, 1, "maintainers/status.md must carry exactly one --demo contract row");
    const row = rows[0];
    assert.equal(
      row,
      "| `npx breaklint --demo` | runs the real rule and reporter chain, exit 1, " +
        `${demo.findings.length} findings across ${ruleIds.size} rules |`,
      "the maintainers/status.md row for --demo does not match what the demo produces",
    );
  });

  /**
   * A home directory the serialiser has to escape.
   *
   * The redaction runs at `render()`, on text a reporter has already produced. For `json` and
   * `sarif` that text came out of `JSON.stringify`, so a backslash in the home directory arrives
   * doubled and a search for the raw spelling finds nothing. Measured before the fix, with
   * `HOME=/tmp/…\<account>`: `json` and `sarif` carried the account name in full while every check
   * reported clean, because the checks were searching for a string that no longer occurred.
   *
   * The oracle here is a literal this test chose. It is not `homedir()` and not anything from
   * `redact.ts` — both of those are blind in exactly the way the defect is, which is why the defect
   * survived a round.
   *
   * Red condition: drop the serialised spelling from `needles()` in `redact.ts` and `json` and
   * `sarif` fail on the account token.
   */
  it("a home a reporter has to transform is still redacted in every format", () => {
    // Distinctive on purpose: the assertion below also checks a short PREFIX of this token, so it
    // must be a string no report can contain by accident.
    const account = "zqjvax7391";
    // Every character class a reporter transforms on its way to text. The first version of this
    // test carried only the backslash, because a backslash was the one an audit had just shown me
    // — and the repair it gated generalised over `JSON.stringify` instead of over the property.
    // A later audit produced the other four in a single probe and the account name appeared in
    // full in five of six formats. The transformers, measured:
    //   \  json, sarif via JSON.stringify      &  <  >  "  html, junit via XML escaping
    //   |  markdown                            \n every format, via flatten() in infra.ts
    // The cut a length cap makes through the middle of a path is the same class again, and it is
    // covered by the padding case at the end.
    const homes: Record<string, string> = {
      backslash: `/tmp/bl-home\\${account}`,
      ampersand: `/tmp/bl-home&${account}`,
      lessThan: `/tmp/bl-home<${account}`,
      greaterThan: `/tmp/bl-home>${account}`,
      quote: `/tmp/bl-home"${account}`,
      pipe: `/tmp/bl-home|${account}`,
      newline: `/tmp/bl-home\n${account}`,
      plain: `/tmp/bl-home-${account}`,
    };
    for (const [label, fakeHome] of Object.entries(homes)) {
      assertHomeIsRedacted(label, fakeHome, account);
    }
  });

  /**
   * A home directory used as an object KEY.
   *
   * `redactReport` redacts keys as well as values, and that line was ungated: removing it left the
   * whole battery green while a probe leaked the account name in all six formats. No producer in
   * `src/` builds a `measured` key from anything but a literal today, so this is a forward-looking
   * guard — but an unmeasured guard is a comment, and this file has already had to withdraw one
   * claim of that kind.
   *
   * Red condition: write the key through unredacted in `redactReport` and every format fails.
   */
  it("a home directory used as a key is redacted too", () => {
    const account = "zqjvax5150";
    const fakeHome = `/tmp/bl-key-${account}`;
    const realHome = process.env.HOME;
    try {
      process.env.HOME = fakeHome;
      const outcome = runDocument(
        {
          path: "doc.html",
          snapshot: null,
          infrastructure: [
            {
              kind: "checker-crashed",
              detail: "probe",
              // The key carries the path, the value does not.
              measured: { [`${fakeHome}/keyed`]: 1, stage: "measure" },
            },
          ],
        },
        { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
      );
      const leaky = buildReport({
        outcomes: [outcome], mode: "live", source: "rendered", toolVersion: "0.1.0", commit: null,
        startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: 0, failOn: "error",
        environment: report.environment, config: report.config,
      });
      for (const format of OUTPUT_FORMATS) {
        assert.ok(!render(leaky, format).includes(account), `${format} leaked an account name in a KEY`);
      }
    } finally {
      if (realHome === undefined) delete process.env.HOME;
      else process.env.HOME = realHome;
    }
  });

  /**
   * The copy must not lose an own key called `__proto__`. On a plain object literal that name is a
   * setter, so `out[key] = value` changes the prototype and drops the entry.
   *
   * Red condition: go back to `out[key] = …` and the key vanishes from the copy.
   */
  it("redactReport copies an own __proto__ key instead of swallowing it", () => {
    const source = JSON.parse('{"__proto__": "/x/y", "keep": 1}') as Record<string, unknown>;
    const copy = redactReport(source);
    assert.deepEqual(Object.keys(copy).sort(), ["__proto__", "keep"]);
    assert.equal(Object.getPrototypeOf(copy), Object.prototype, "the prototype must not have moved");
  });

  /**
   * The cap used to run before the redaction, so a cut landing inside the home left a PREFIX of
   * the account name that no search for the whole path could find. Measured with
   * `HOME=/Users/annabelle9x`: `xx/Users/annabell… (234 chars)`.
   *
   * Red condition: redact after capping instead of before, and the padded cases fail.
   */
  it("a length cap cannot cut a home path in half and leave the account name showing", () => {
    const account = "zqjvaxbelle9x";
    const fakeHome = `/Users/${account}`;
    // Sweep the cut across the whole path, so no single lucky offset can carry the case.
    for (let pad = MAX_DETAIL_CHARS - fakeHome.length - 2; pad <= MAX_DETAIL_CHARS + 2; pad += 1) {
      assertHomeIsRedacted(`pad=${pad}`, fakeHome, account, "x".repeat(Math.max(pad, 0)));
    }
  });

  function assertHomeIsRedacted(label: string, fakeHome: string, account: string, pad = ""): void {
    const realHome = process.env.HOME;
    try {
      process.env.HOME = fakeHome;
      assert.equal(homedir(), fakeHome, `${label}: premise — os.homedir() follows $HOME at call time`);

      const outcome = runDocument(
        {
          path: "doc.html",
          snapshot: null,
          infrastructure: [
            {
              kind: "checker-crashed",
              // `pad` pushes the home path across the length cap's cut point, so the sweep in the
              // test below drives the cut through every position inside the path.
              detail: `${pad}${fakeHome}/build/out.html could not be measured.`,
              measured: { stage: "measure", browser: `${fakeHome}/.cache/puppeteer/chrome` },
            },
          ],
        },
        { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
      );
      const leaky = buildReport({
        outcomes: [outcome],
        mode: "live",
        source: "rendered",
        toolVersion: "0.1.0",
        commit: null,
        startedAt: new Date(0).toISOString(),
        durationMs: 0,
        rulesRun: 0,
        failOn: "error",
        environment: { ...report.environment, rendererPath: `${fakeHome}/bin/chrome` },
        config: report.config,
      });
      for (const format of OUTPUT_FORMATS) {
        const text = render(leaky, format);
        // The oracle is the account token this test chose. It is deliberately NOT `homedir()` and
        // deliberately not anything from `redact.ts`: both are blind in exactly the way the defect
        // is, which is how the defect survived two rounds.
        assert.ok(!text.includes(account), `${label}: ${format} leaked the account name`);
        // And a PREFIX of it, because the whole token is the wrong thing to look for. A length cap
        // that cuts through the middle of a path leaves `/Users/zqjvaxbel` — which does not contain
        // the full account name, so an assertion on the full name passes while the account is
        // plainly readable. The first version of this test asserted only on the full token and was
        // measured GREEN against the very defect it was written for.
        assert.ok(!text.includes(account.slice(0, 6)), `${label}: ${format} leaked a prefix of the account name`);
        assert.match(text, /~/u, `${label}: ${format} shows no redaction marker — did the payload reach it?`);
      }
    } finally {
      if (realHome === undefined) delete process.env.HOME;
      else process.env.HOME = realHome;
    }
  }

  /**
   * The two caps, pinned by literal and measured on both sides of each boundary.
   *
   * Both constants have been wrong in a way a suite could not see. `MAX_VALUE_CHARS` was
   * unreachable for a round — `renderValue` cut at the longer `detail` limit first, so nothing
   * could still exceed 160 when the comparison ran, and the constant could be raised to 10 000
   * with everything green. `MAX_DETAIL_CHARS` was gated only indirectly, through a downstream
   * `longest < 400` assertion, so it could be raised from 220 to 340 unnoticed.
   *
   * Red condition: change either literal and the first two assertions fail; change the behaviour
   * without the literal and the boundary pairs below fail.
   */
  it("both caps are pinned by literal and fire at their own boundary", () => {
    assert.equal(MAX_DETAIL_CHARS, 220);
    assert.equal(MAX_VALUE_CHARS, 160);

    const lineFor = (detail: string, measured: Record<string, unknown>): { detail: string; measured: string[] } => {
      const outcome = runDocument(
        { path: "doc.html", snapshot: null, infrastructure: [{ kind: "checker-crashed", detail, measured }] },
        { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
      );
      const built = buildReport({
        outcomes: [outcome], mode: "live", source: "rendered", toolVersion: "0.1.0", commit: null,
        startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: 0, failOn: "error",
        environment: report.environment, config: report.config,
      });
      return infraLines(built)[0]!;
    };

    // `detail`, one character under and one character over.
    assert.equal(lineFor("d".repeat(MAX_DETAIL_CHARS), {}).detail.length, MAX_DETAIL_CHARS);
    // The cut point itself, pinned from both sides. Asserting on total LENGTH does not work and
    // the first version of this test did exactly that: the disclosure suffix makes a cut string
    // LONGER than the limit, so `length < limit + 1` fails on correct output. It measured the
    // wrong property and went red on a working cap.
    const overDetail = lineFor("d".repeat(MAX_DETAIL_CHARS + 1), {}).detail;
    assert.ok(overDetail.startsWith("d".repeat(MAX_DETAIL_CHARS)), "the cut must keep exactly the limit");
    assert.ok(!overDetail.startsWith("d".repeat(MAX_DETAIL_CHARS + 1)), "the cut must not keep more");
    assert.match(overDetail, /… \(221 chars\)$/u, "the cut must disclose the original length");

    // A value inside `measured`, one under and one over ITS limit — which is below the detail cap,
    // so a value cut at the detail limit would pass the first of these and fail the second.
    assert.equal(lineFor("x", { v: "v".repeat(MAX_VALUE_CHARS) }).measured[0]!.length, MAX_VALUE_CHARS + 2);
    const overValue = lineFor("x", { v: "v".repeat(MAX_VALUE_CHARS + 1) }).measured[0]!;
    assert.match(overValue, /… \(161 chars\)$/u, "a long value must be cut at its own limit, with its length");

    // The producer's own payload, imported rather than transcribed. A hand-written copy was
    // accurate and still wrong as a method: it does not follow a change to the original.
    const real = divergenceDetail(Array.from({ length: 50 }, (_, i) => i + 1));
    assert.ok(real.length > MAX_DETAIL_CHARS, `the real producer must exceed the cap, got ${real.length}`);
    assert.match(lineFor(real, {}).detail, /… \(\d+ chars\)$/u);

    // A cut that lands on a surrogate pair must not leave half of one behind.
    const astral = `${"a".repeat(MAX_DETAIL_CHARS - 1)}\u{1F600}tail`;
    const cutAstral = lineFor(astral, {}).detail;
    assert.equal(cutAstral.match(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/gu)?.length ?? 0, 0, "no lone surrogate");
  });

  /**
   * Which formats the cap governs — both halves, because the claim was once made too widely.
   *
   * "capped in all six reporters" was stated and is false: `renderJson` serialises the report
   * itself and never passes through `infraLines`, so the JSON carries `detail` at full length.
   * That is the intended design — the JSON is canonical and the other five are lossy projections
   * of it — but an unstated exception in a claim about six things is a claim about five.
   *
   * Red condition: cap `detail` inside the report before serialisation and the first assertion
   * fails; stop capping in `infraLines` and the second fails for the five projections.
   */
  it("the cap governs the five projections and deliberately not the canonical JSON", () => {
    const long = divergenceDetail(Array.from({ length: 50 }, (_, i) => i + 1));
    assert.ok(long.length > MAX_DETAIL_CHARS, "premise: the producer's payload exceeds the cap");
    const outcome = runDocument(
      { path: "doc.html", snapshot: null, infrastructure: [{ kind: "render-unstable", detail: long, measured: null }] },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    const built = buildReport({
      outcomes: [outcome], mode: "live", source: "rendered", toolVersion: "0.1.0", commit: null,
      startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: 0, failOn: "error",
      environment: report.environment, config: report.config,
    });

    // Canonical: the whole sentence survives, so nothing is lost from the record of record.
    assert.ok(render(built, "json").includes(long), "the JSON must keep the full detail");

    // Projections: the full sentence must NOT appear, and the disclosure must.
    for (const format of OUTPUT_FORMATS.filter((f) => f !== "json")) {
      const text = render(built, format);
      assert.ok(!text.includes(long), `${format} carries the uncapped detail`);
      assert.match(text, /… \(\d+ chars\)/u, `${format} shows no length disclosure`);
    }
  });

  /**
   * `detail` is built from arbitrary `Error.message` values in `engine.ts`, so it can contain a
   * newline and a control character. Markdown escapes `|` and has no escape for a line break: one
   * `\n` turned one table row into three and destroyed the Checker table. XML 1.0 forbids most C0
   * characters outright and the junit escape helper covers only `& < > "`, so a U+0007 made the
   * report reject as not well-formed.
   *
   * Red condition: stop flattening in `oneLine()` and both assertions fail.
   */
  it("a hostile detail cannot break the markdown table or the XML", () => {
    const outcome = runDocument(
      {
        path: "doc.html",
        snapshot: null,
        infrastructure: [
          {
            kind: "checker-crashed",
            detail: "line one\nline two | with a pipe\r\nand a bell \u0007 and a \u0001 here",
            measured: { note: "second\nline" },
          },
        ],
      },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    const hostile = buildReport({
      outcomes: [outcome], mode: "live", source: "rendered", toolVersion: "0.1.0", commit: null,
      startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: 0, failOn: "error",
      environment: report.environment, config: report.config,
    });

    // The Measurement apparatus table keeps one row per event: find it and count its lines.
    const md = render(hostile, "markdown");
    // Scope to the apparatus section only: the slice must stop at the next heading, or it counts
    // the Findings table's rows too and the assertion measures the wrong thing.
    const heading = "## Measurement apparatus";
    const start = md.indexOf(heading);
    const rest = md.slice(start + heading.length);
    const next = rest.indexOf("\n## ");
    const checker = next === -1 ? md.slice(start) : md.slice(start, start + heading.length + next);
    const rows = checker.split("\n").filter((l) => l.startsWith("| error | `checker-crashed`"));
    assert.equal(rows.length, 1, "one event must be one markdown row");
    // The property is CONTIGUITY, not a count of `|` lines. A spilled row leaves continuation
    // lines that do not start with `|`, so counting `|` lines is blind to exactly this breakage —
    // measured: removing the newline flattening left a count-based assertion green. A spill shows
    // up as a gap in the run of table lines.
    // The property is CELL COUNT per row, and it took three attempts to state correctly — worth
    // recording, because each earlier version looked right and gated nothing:
    //   counting `|` lines      — blind: the spill lines do not start with `|`
    //   contiguity of `|` lines — blind: the spill lands AFTER the row, so the run stays contiguous
    // A row broken by a newline loses cells, so comparing each row's delimiter count against the
    // header's is the check that actually fails when the table breaks.
    const tableLines = checker.split("\n").filter((l) => l.startsWith("|"));
    assert.equal(tableLines.length, 3, `header, separator and one row; got ${tableLines.length}`);
    // Unescaped delimiters only. The reporter escapes a literal pipe as `\|`, and a naive
    // `split("|")` counts that too — which made this assertion fail on the CLEAN build.
    const cells = (l: string) => (l.match(/(?<!\\)\|/gu) ?? []).length;
    for (const line of tableLines) {
      assert.equal(
        cells(line),
        cells(tableLines[0]!),
        `a table row has ${cells(line)} cells against the header's ${cells(tableLines[0]!)} — ` +
          `a value spilled onto its own line: ${JSON.stringify(line)}`,
      );
    }

    for (const format of ["junit", "sarif", "html"] as const) {
      const out = render(hostile, format);
      assert.doesNotMatch(out, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u, `${format} carries a raw C0 control character`);
    }
    // and the junit really parses
    const xml = render(hostile, "junit");
    assert.doesNotMatch(xml, /[\u0000-\u0008]/u);
    assert.match(xml, /<testsuites\b/u);
  });

  /**
   * A document path, an apparatus detail and a finding's source file come from the document or
   * the file system, not from breaklint: in the Markdown they are text like every other cell.
   * They were escaped for `|` only, so a file named `<img src=x>.html` became an element in a
   * rendered PR comment or step summary, and `*` / `_` / `` ` `` / `[` restyled the row.
   */
  it("markdown escapes document paths, apparatus details and source files like every other cell", () => {
    const hostileText = "a<b>B</b>*c*_d_`e`[f](g)!h";
    const outcome = runDocument(
      {
        path: `doc ${hostileText}.html`,
        snapshot: null,
        // `measured` values come from the same places (an event may carry a document-derived string),
        // and its cell was escaped for `|` only.
        infrastructure: [{ kind: "checker-crashed", detail: `detail ${hostileText} | pipe`, measured: { note: `m ${hostileText} | m-pipe` } }],
      },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    const hostile = buildReport({
      outcomes: [outcome], mode: "live", source: "rendered", toolVersion: "0.1.0", commit: null,
      startedAt: new Date(0).toISOString(), durationMs: 0, rulesRun: 0, failOn: "error",
      environment: report.environment, config: report.config,
    });
    const withSource = structuredClone(report);
    const finding = withSource.findings.find((entry) => !entry.experimental);
    assert.ok(finding, "the demo report has no non-experimental finding");
    finding.source = { ...finding.source, file: `src ${hostileText}.html`, line: 3 } as NonNullable<typeof finding.source>;
    for (const md of [render(hostile, "markdown"), render(withSource, "markdown")]) {
      for (const raw of ["<b>", "*c*", "_d_", "`e`", "[f]", "!h"]) {
        assert.ok(!md.includes(raw), `the Markdown carries ${JSON.stringify(raw)} unescaped`);
      }
    }
    const apparatus = render(hostile, "markdown").split("\n").find((line) => line.startsWith("| error | `checker-crashed`"));
    assert.ok(apparatus, "no apparatus row");
    assert.ok(apparatus.includes("detail a&lt;b&gt;B&lt;/b&gt;"), apparatus);
    assert.ok(apparatus.includes("\\| pipe"), `the pipe is not escaped once: ${apparatus}`);
    assert.ok(!apparatus.includes("\\\\|"), `the pipe is escaped twice: ${apparatus}`);
    assert.ok(apparatus.includes("note=m a&lt;b&gt;B&lt;/b&gt;"), `the measured cell is not escaped: ${apparatus}`);
    assert.ok(apparatus.includes("\\| m-pipe"), `the measured pipe is not escaped once: ${apparatus}`);
  });

  /**
   * Redaction must not damage what a finding exists to say.
   *
   * The first version rewrote any `/Users/<x>` or `/home/<x>` prefix, consuming the root AND one
   * following segment. Measured: `/home/img/logo.png` became `~/logo.png` — the `img` segment
   * vanished — and `https://example.com/home/index.html` became `https://example.com~`. Both are
   * reachable through `artifact/local-uri`, the one rule whose entire purpose is to report a
   * reference the document makes, so the redaction was deleting the thing the finding names.
   *
   * Red condition: reinstate a rule that eats a path segment and these fail.
   */
  it("redaction leaves paths that are not this machine's home alone", () => {
    for (const [input, why] of [
      ["/home/img/logo.png", "a directory that merely begins with a user root"],
      ["https://example.com/home/index.html", "a URL path"],
      ["/Users/Shared/templates/a.css", "a shared, non-account path"],
    ] as const) {
      assert.equal(redactPaths(input), input, `redaction damaged ${why}`);
    }
    // and it still removes what it is for
    const mine = join(homedir(), "Library/Caches/chrome/chrome");
    assert.ok(!redactPaths(mine).includes(homedir()), "this machine's home must be redacted");
    // a sibling directory sharing the home prefix is NOT this home
    assert.equal(redactPaths(`${homedir()}XTRA/secret/a.html`), `${homedir()}XTRA/secret/a.html`);
  });

  /**
   * `measured` grows with the document. A `render-unstable` over fifty divergent pages produced a
   * single 7 488-character console line before the collections were summarised.
   *
   * Red condition: print `measured` raw again and this fails on length.
   */
  it("a large measured payload does not become one unreadable line", () => {
    const pages = Array.from({ length: 50 }, (_, i) => i + 1);
    const outcome = runDocument(
      {
        path: "doc.html",
        snapshot: null,
        infrastructure: [
          {
            kind: "render-unstable",
            // The REAL producer, CALLED — not copied. `src/render/evidence.ts` builds this detail
            // with `pages.join(", ")`, so fifty divergent pages make a ~490-character sentence. A
            // first version of this test used an 18-character stub, measured 185 characters, and
            // passed a 400-character threshold that the very scenario it names violates at 505.
            // The version after that transcribed the producer's sentence by hand. The copy was
            // byte-identical, which is not the property that matters: an audit shortened
            // `divergenceDetail` and this test went on measuring a 492-character payload it had
            // invented, while the two tests that DO import the producer went red.
            detail: divergenceDetail(pages),
            measured: {
              divergentPages: pages.length,
              pages,
              perPage: pages.map((n) => ({ page: n, refound: 4, placed: 4, maxDxMm: 40, maxDyMm: 0 })),
            },
          },
        ],
      },
      { failOn: "error", activeRules: [], optionsByRule: {}, coverageFloors: {} },
    );
    const big = buildReport({
      outcomes: [outcome],
      mode: "live",
      source: "rendered",
      toolVersion: "0.1.0",
      commit: null,
      startedAt: new Date(0).toISOString(),
      durationMs: 0,
      rulesRun: 0,
      failOn: "error",
      environment: report.environment,
      config: report.config,
    });
    const longest = Math.max(...render(big, "console").split("\n").map((l) => l.length));
    assert.ok(longest < 400, `the longest console line is ${longest} characters`);
    // and the count a reader needs is still there
    assert.match(render(big, "console"), /50 entries/u);
  });
});


it("SARIF directs verified originals to editable ranges and keeps declarations as input-artifact locations", () => {
  const report = demoReport(); const finding = report.findings[0]!;
  finding.source = { file: "generated/input.html", line: 2, column: 1, endLine: 2, endColumn: 8, offset: 10, endOffset: 17, coordinateSystem: "utf8-bytes-unicode-codepoints-v1" };
  finding.originalSource = { status: "verified", role: "exact-original-range", location: { file: "chapters/a b.html", line: 7, column: 2, endLine: 7, endColumn: 9, offset: 20, endOffset: 27, coordinateSystem: "utf8-bytes-unicode-codepoints-v1" }, integrity: { sha256: "a".repeat(64), byteLength: 40, role: "authoring" }, candidates: [] };
  finding.stableIdentity = { status: "unique", value: "b".repeat(64), candidates: ["b".repeat(64)] };
  const parse = () => JSON.parse(render(report, "sarif")).runs[0];
  const index = report.findings.indexOf(finding); let run = parse();
  assert.equal(run.columnKind, "unicodeCodePoints");
  assert.equal(run.results[index].locations[0].physicalLocation.artifactLocation.uri, "chapters/a%20b.html");
  assert.equal(run.results[index].properties.sourceLocationKind, "verified-original");
  assert.equal(run.results[index].partialFingerprints["breaklint/logical-source-value-v1"], "b".repeat(64));
  finding.originalSource.status = "declared"; finding.stableIdentity.status = "ambiguous";
  run = parse(); assert.equal(run.results[index].properties.sourceLocationKind, "input-artifact");
  assert.equal(run.results[index].partialFingerprints, undefined);
});
