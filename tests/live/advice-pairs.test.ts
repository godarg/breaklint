/**
 * The proof behind every `tested: true`: each stored pair is printed before and after its change,
 * through the production chain, and judged by every rule (tests/tools/advice-pairs.ts says by what).
 *
 * The controls are printed in the same run. A pair whose "after" hides the heading loses its
 * finding too, and must be refused; so must one whose "after" link prints the address of this
 * machine, although its HTML is clean; and a pair judged with its change undone must be refused.
 *
 * Prerequisites FAIL rather than skip, as everywhere in the live suite.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";
import { renderDocuments } from "../../src/acquire/render-run.ts";
import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import { runDocument } from "../../src/core/engine.ts";
import { loadPair, loadPairs, pairProblems, readPrint, type Judged } from "../tools/advice-pairs.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const PAIRS = loadPairs(join(REPO, "tests/fixtures/advice"));
const TRICK = loadPair(join(REPO, "tests/fixtures/advice-trick"), "trick: the heading is hidden");
const TRICK_LINK = loadPair(join(REPO, "tests/fixtures/advice-trick-link"), "trick: a relative link");

describe("advice pairs, live", () => {
  let root = "";
  const judged = new Map<string, Judged>();
  const of = (html: string): Judged => {
    const found = judged.get(html);
    assert.ok(found, "the document was not printed");
    return found;
  };

  before(async () => {
    const missing = [
      resolveBrowser().path ? null : "a browser",
      ...["pagedjs", "pdfjs-dist"].map((name) => (resolvePackageRoot(name, REPO) ? null : name)),
    ].filter((value) => value !== null);
    assert.deepEqual(missing, [], "this suite cannot run without them");
    root = mkdtempSync(join(tmpdir(), "breaklint-advice-"));
    // Pairs that share their "before" document share its print.
    const documents = [...new Set([...PAIRS, TRICK, TRICK_LINK].flatMap((stored) => [stored.before, stored.after]))];
    const paths = documents.map((html, index) => {
      const path = join(root, `${String(index)}.html`);
      writeFileSync(path, html);
      return path;
    });
    mkdirSync(join(root, "out"));
    const result = await renderDocuments(paths, {
      outDir: join(root, "out"), evidenceBinding: false, sourceMapInjection: true,
      network: { mode: "offline", allowed: [] }, locale: "auto",
    });
    assert.equal(result.fatal, null, result.fatal?.message);
    // Strict runs every rule, also those that are off by default: no finding of any rule may arrive.
    const config = resolveConfig({ file: { profile: "strict" }, cli: {} });
    for (const [index, document] of result.documents.entries()) {
      const { report } = runDocument(document, {
        failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule,
        coverageFloors: coverageFloorMap(config),
      });
      const pdf = document.renderArtifact ? readFileSync(join(root, "out", document.renderArtifact.path)) : null;
      judged.set(documents[index]!, { report, snapshot: document.snapshot, print: pdf ? await readPrint(pdf) : { text: "", widestSpacePx: 0, links: [] } });
    }
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  for (const stored of PAIRS) {
    it(`${stored.name}: ${stored.pair.advicePart}`, () => {
      assert.deepEqual(pairProblems(stored, of(stored.before), of(stored.after)), []);
      // The control of this pair: with its change undone, the same judgement refuses it.
      const undone = pairProblems({ ...stored, after: stored.before }, of(stored.before), of(stored.before));
      assert.ok(undone.includes("after: the finding is still there"), `accepted without its change: ${undone.join("; ")}`);
    });
  }

  it("refuses a pair that only hides the element", () => {
    const problems = pairProblems(TRICK, of(TRICK.before), of(TRICK.after)).join("\n");
    assert.doesNotMatch(problems, /^before:|the finding is still there/mu, "the trick no longer removes its finding; it controls nothing");
    assert.match(problems, /after: the target is no longer measured/u);
    assert.match(problems, /after: text did not print/u);
  });

  it("refuses a relative link, which prints the address of this machine", () => {
    const problems = pairProblems(TRICK_LINK, of(TRICK_LINK.before), of(TRICK_LINK.after));
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0]!, /^after: a link in the print leads to the machine it was printed on: http:\/\/127\.0\.0\.1:\d+\/notes\.txt$/u);
  });
});
