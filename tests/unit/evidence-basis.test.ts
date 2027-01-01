import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

import { ALL_RULES } from "../../src/rules/index.ts";
import { RULE_BASIS, type RuleBasis } from "../../src/rules/evidence-basis.ts";
import { formatRules, listRules } from "../../src/cli/rules-list.ts";
import { BASIS_BEGIN, basisBlock, pageNameFor } from "../../tools/rule-docs.ts";

/**
 * What users read about a rule's basis is a short form of `maintainers/evidence/rule-evidence.json`.
 * The record states per rule what was opened and what it does not show, so this binds the short
 * form to it: kind, second kind, whether an experiment was found, and every source with the
 * section it names. What a label says beyond that is for review, not for a test.
 */
interface EvidenceRecord {
  rules: { rule: string; basis: string; basis_secondary: string | null; experiment_found: boolean | "indirect only";
    evidence: { source: string; what_was_measured: string }[] }[];
  sources: Record<string, { citation: string; url: string; opened_url: string; access: string }>;
}
const RECORD = JSON.parse(readFileSync(new URL("../../maintainers/evidence/rule-evidence.json", import.meta.url), "utf8")) as EvidenceRecord;

const kindOf = (text: string): string =>
  text.startsWith("experiment") ? "experiment" : text === "norm or specification" ? "norm" : text === "typographic convention" ? "convention" : `unknown: ${text}`;
const EXPERIMENT = new Map<boolean | string, RuleBasis["experiment"]>([[true, "found"], ["indirect only", "transferred"], [false, "none-found"]]);

/** Section, rule and clause numbers a source title names: "§4.4", "rule 2.6", "6.6.5.4". */
const numbersIn = (title: string): string[] =>
  [...title.matchAll(/(?:§|rule )(\d+(?:\.\d+)*)|(\d+(?:\.\d+){2,})/gu)].map((match) => match[1] ?? match[2]!);

describe("what a rule is based on", () => {
  it("names every released rule and no other", () => {
    assert.deepEqual(Object.keys(RULE_BASIS).sort(), ALL_RULES.map((rule) => rule.id).sort());
  });

  it("agrees with the evidence record on kind, experiment, sources and section numbers", () => {
    let numbers = 0;
    for (const [id, entry] of Object.entries(RULE_BASIS)) {
      const recorded = RECORD.rules.find((rule) => rule.rule === id);
      assert.ok(recorded, `${id}: not in the record`);
      assert.equal(entry.basis, kindOf(recorded.basis), `${id}: basis`);
      assert.equal(entry.secondary, recorded.basis_secondary === null ? null : kindOf(recorded.basis_secondary), `${id}: second basis`);
      assert.equal(entry.experiment, EXPERIMENT.get(recorded.experiment_found), `${id}: experiment`);
      assert.ok(entry.sources.length >= 1 && entry.sources.length <= 3, `${id}: ${entry.sources.length} sources`);
      for (const { title, url } of entry.sources) {
        const cited: { source: string; what_was_measured: string }[] = recorded.evidence.filter(({ source }) => [RECORD.sources[source]?.url, RECORD.sources[source]?.opened_url].includes(url));
        assert.ok(cited.length > 0, `${id}: the record names no evidence from ${url}`);
        const source = RECORD.sources[cited[0]!.source]!;
        // A source of which only the abstract was read says so wherever a reader meets it.
        assert.equal(title.includes("(abstract)"), source.access === "abstract only", `${id}: "${title}" and the record disagree on what was read`);
        const text = cited.map((item) => item.what_was_measured).join(" ");
        for (const number of numbersIn(title)) {
          numbers += 1;
          assert.match(text, new RegExp(`(?<![\\d.])${number.replaceAll(".", "\\.")}(?![\\d]|\\.\\d)`, "u"), `${id}: "${title}" names ${number}, the record does not`);
        }
      }
    }
    assert.ok(numbers >= 20, `only ${numbers} section numbers were compared; this guard has lost its subject`);
  });

  it("claims no more than the record carries", () => {
    for (const [id, entry] of Object.entries(RULE_BASIS)) {
      const text = `${entry.label} ${entry.threshold}`;
      // Not finding an experiment is no proof that none exists.
      assert.doesNotMatch(text, /\bno\b[^.;]*\b(?:experiment|study|studies|source)\b[^.;]*\bexists?\b|never been (?:tested|studied)/iu, `${id}: claims absence`);
      for (const sentence of text.split(/(?<=[.;])\s/u)) {
        if (/\b(?:no|none)\b[^.;]*\b(?:experiment|source)\b/iu.test(sentence)) assert.match(sentence, /\bfound\b/u, `${id}: "${sentence}" does not say that this is what we found`);
      }
      assert.doesNotMatch(text, /["“”„]/u, `${id}: quotes a source`);
      assert.doesNotMatch(text, /\bproves?\b|\bcalibrated\b/iu, `${id}: claims proof`);
      if (entry.experiment !== "found") assert.notEqual(entry.basis, "experiment", `${id}: a transferred or missing experiment is not its basis`);
    }
    for (const rule of ALL_RULES) assert.equal(rule.calibrated, false, rule.id);
    assert.deepEqual(Object.entries(RULE_BASIS).filter(([, entry]) => entry.basis === "experiment").map(([id]) => id), ["type/excessive-word-spacing"]);
    assert.match(RULE_BASIS["type/excessive-word-spacing"]!.label, /The limit of 3 is breaklint's choice/u);
  });

  it("stands on each rule page once, and in breaklint rules", () => {
    for (const rule of ALL_RULES) {
      const text = readFileSync(new URL(`../../docs/rules/${pageNameFor(rule)}`, import.meta.url), "utf8");
      assert.ok(text.includes(basisBlock(rule)), `docs/rules/${pageNameFor(rule)}: run npm run docs:rules:write`);
      assert.equal(text.split(BASIS_BEGIN(rule.id)).length - 1, 1, pageNameFor(rule));
    }
    const result = listRules("0.12.0");
    const printed = formatRules(result).split("\n");
    for (const listed of result.rules) {
      assert.deepEqual(listed.basis, RULE_BASIS[listed.id], listed.id);
      const line = printed.find((candidate) => candidate.startsWith(`  ${listed.id} `));
      assert.match(line ?? "", new RegExp(`\\b${RULE_BASIS[listed.id]!.basis}\\b`, "u"), listed.id);
    }
  });
});
