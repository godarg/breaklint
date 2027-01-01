import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { render } from "../../src/report/index.ts";
import { AGENT_MAX_BYTES, fixHint } from "../../src/report/agent.ts";
import { escapeGithubData, escapeGithubProperty } from "../../src/report/github.ts";
import { bookSizedReport, cli } from "../fixtures/exit-reason-reports.ts";
import { RULES_BY_ID, VALIDATION_RULES_BY_ID } from "../../src/rules/index.ts";

describe("--format agent", () => {
  it("renders a book-sized report under 10 KB, gating findings first and experimental ones as counts", () => {
    const report = bookSizedReport();
    const text = render(report, "agent");
    assert.ok(Buffer.byteLength(text) < 10 * 1024, `agent output is ${Buffer.byteLength(text)} bytes`);
    assert.ok(Buffer.byteLength(text) <= AGENT_MAX_BYTES + 512);
    const lines = text.trimEnd().split("\n");
    assert.match(lines[0]!, /^breaklint \S+ verdict=insufficient-coverage exit=4 pages=228 documents=1 fail-on=error$/u);
    assert.match(lines[1]!, /^why exit 4: .*behind it: 2 gating error findings \(exit 1\)$/u);
    const gating = lines.indexOf("gating (2):");
    const other = lines.findIndex((line) => line.startsWith("other findings ("));
    assert.ok(gating > 0 && other > gating, "gating findings come first");
    assert.match(lines[gating + 1]!, /^E p201 layout\/unbreakable-block-too-tall 1425>606px src=build\/06-tabellen\.html:90 evidence=\S+page-201\.png$/u);
    assert.match(lines[gating + 2]!, /^E p214 svg\/text-overflows-viewport /u);
    assert.ok(lines.slice(other + 1).some((line) => / x\d+ /u.test(line)), "findings sharing rule and source location are grouped");
    assert.ok(!lines.some((line) => / layout\/half-empty-page /u.test(line) && /^[EWI] p/u.test(line)), "experimental findings are listed one by one");
    assert.match(text, /^experimental \(never gate, counts only\): layout\/half-empty-page 353 on 228p$/mu);
    assert.match(text, /^omitted: \d+ findings in \d+ lines over the \d+-byte budget; the JSON report has every finding$/mu);
    const hints = lines.slice(lines.indexOf("fix hints:") + 1, -1);
    assert.deepEqual(hints.map((line) => line.split(" ")[0]!.replace(/:$/u, "")),
      ["layout/orphan", "layout/unbreakable-block-too-tall", "layout/widow", "svg/text-overflows-viewport", "type/spaced-hyphen", "type/straight-quotes"]);
    assert.match(lines.at(-1)!, /^next: 1\) /u);
    // The canonical JSON of the same report is three orders of magnitude larger.
    assert.ok(render(report, "json").length > 100 * Buffer.byteLength(text));
  });

  it("lists the errors first under fail-on warn, where every warning gates as well", () => {
    // Measured before: the gating list ran in page order from p1, and the error lines for p201 and
    // p214 were cut by the byte budget.
    const report = bookSizedReport({ warnings: 1120, failOn: "warn" });
    assert.ok(report.findings.filter((finding) => !finding.experimental).length > 1000, "premise: more than 1 000 non-experimental findings");
    const text = render(report, "agent");
    assert.ok(Buffer.byteLength(text) <= AGENT_MAX_BYTES + 512, `${Buffer.byteLength(text)} bytes`);
    const lines = text.trimEnd().split("\n");
    const gating = lines.findIndex((line) => line.startsWith("gating ("));
    assert.ok(gating > 0);
    assert.match(lines[gating + 1]!, /^E p201 layout\/unbreakable-block-too-tall /u);
    assert.match(lines[gating + 2]!, /^E p214 svg\/text-overflows-viewport /u);
    assert.match(lines[gating + 3]!, /^W p\d/u);
    assert.match(text, /^omitted: \d+ findings/mu, "premise: the budget cut the listing");
  });

  it("prints a file name with a line break on one line, so it cannot start a workflow command", () => {
    const report = bookSizedReport();
    for (const finding of report.findings) {
      if (finding.source) finding.source = { ...finding.source, file: "a\n::error::injected\nb.html" };
    }
    const lines = render(report, "agent").split("\n");
    assert.ok(lines.some((line) => line.includes("a ::error::injected b.html")), "the file name is still named");
    assert.deepEqual(lines.filter((line) => line.startsWith("::")), []);
  });

  it("is a real --format on the CLI", () => {
    const run = cli(["--demo", "--format", "agent"]);
    assert.equal(run.code, 1);
    assert.match(run.stdout, /^breaklint \S+ verdict=findings exit=1 pages=5 documents=1 fail-on=error\nwhy exit 1: /u);
    assert.match(run.stdout, /^gating \(2\):\nE p2 layout\/unbreakable-block-too-tall 848>606px src=unknown\nE p5 svg\/text-overflows-viewport 72>0px src=unknown\nother findings \(3\):/mu);
    assert.match(run.stdout, /^layout\/unbreakable-block-too-tall: Make the block shorter/mu);
  });

  it("the hint for straight quotes says what replaces an apostrophe, before it is cut", () => {
    // Cut before that sentence, it told the agent to put a quotation mark into "wasn't".
    assert.match(fixHint(RULES_BY_ID.get("type/straight-quotes")!.remediation!.advice), /apostrophe with '&rsquo;'/u);
  });

  it("the hint for SVG text past the viewport advises the repair without a reservation that belongs to another way", () => {
    const hint = fixHint(RULES_BY_ID.get("svg/text-overflows-viewport")!.remediation!.advice, 1000);
    assert.match(hint, /^Enlarge the 'viewBox'.*'text-anchor'\.$/u);
    assert.doesNotMatch(hint, /only where/u);
  });

  it("marks a fix hint as untested exactly where the rule says so", () => {
    const hints = [...render(bookSizedReport(), "agent").matchAll(/^([a-z]+\/[a-z-]+)( \(untested\))?: /gmu)];
    assert.ok(hints.some((hint) => hint[2] !== undefined), "the sample report has a rule with untested advice");
    for (const [, ruleId, marker] of hints) {
      assert.equal(marker === undefined, VALIDATION_RULES_BY_ID.get(ruleId!)?.remediation?.tested, ruleId);
    }
  });
});

describe("--format github", () => {
  it("escapes data and properties the way the Actions toolkit does", () => {
    assert.equal(escapeGithubData("100%\r\nnext"), "100%25%0D%0Anext");
    assert.equal(escapeGithubProperty("a:b,c%\n"), "a%3Ab%2Cc%25%0A");
  });

  it("emits a totals notice first and one annotation per non-experimental finding", () => {
    const run = cli(["--demo", "--format", "github"]);
    assert.equal(run.code, 1);
    const lines = run.stdout.trimEnd().split("\n");
    assert.match(lines[0]!, /^::notice title=breaklint findings \(exit 1\)::why exit 1: .*%0Aerror 2 · warn 3 · info 0 · experimental 0/u);
    assert.equal(lines.filter((line) => line.startsWith("::error ")).length, 2);
    assert.equal(lines.filter((line) => line.startsWith("::warning ")).length, 3);
    assert.equal(lines.length, 6, "one line per workflow command");
  });

  it("places an annotation at the verified original source and keeps a hostile message on one line", () => {
    const report = bookSizedReport();
    const finding = report.findings.find((item) => item.severity === "error")!;
    finding.originalSource = { status: "verified", role: "exact-original-range", candidates: [],
      location: { file: "src/kap,1:a.html", line: 7, column: 3, endLine: 7, endColumn: 9, offset: 1, endOffset: 7, coordinateSystem: "utf8-bytes-unicode-codepoints-v1" },
      integrity: { sha256: "a".repeat(64), byteLength: 9, role: "authoring" } };
    finding.message = "two\nlines, 100%";
    const text = render(report, "github");
    const lines = text.trimEnd().split("\n");
    assert.equal(lines.length, 1 + report.findings.filter((item) => !item.experimental).length);
    assert.ok(lines.includes(`::error file=src/kap%2C1%3Aa.html,line=7,col=3,endLine=7,endColumn=9,title=layout/unbreakable-block-too-tall (page 201)::two%0Alines, 100%25 Measured 1425 px; threshold 606 px (uncalibrated). examples/demo.html`), text.slice(0, 2000));
    assert.match(lines[0]!, /experimental 353 \(counted only, never gates\)\. 226 finding annotation\(s\) follow; GitHub shows at most 10 errors and 10 warnings per step/u);
  });
});
