import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

import { ALL_RULES, RULES_BY_ID } from "../../src/rules/index.ts";
import { loadPairs, sourceText } from "../tools/advice-pairs.ts";

/**
 * `tested: true` is a claim about evidence, so it may stand only where the evidence is stored.
 * Whether a pair proves its suggestion is decided by the browser in tests/live/advice-pairs.test.ts;
 * here: that a claim has its pairs, that they cover the whole advice, and that none is left over.
 */
const PAIRS = loadPairs("tests/fixtures/advice");
const pairsOf = (ruleId: string) => PAIRS.filter(({ pair }) => pair.rule === ruleId);

/**
 * What a tested advice puts in quotation marks without suggesting it: names it explains or warns of.
 * Everything else in quotation marks must be part of a suggestion some pair applies.
 */
const NOT_SUGGESTED: Readonly<Record<string, readonly string[]>> = {
  "layout/widow": ["'widows'", "'orphans'"],
  "layout/unbreakable-block-too-tall": ["'break-inside: avoid'"],
  "svg/text-overflows-viewport": ["'overflow: visible'"],
  "type/spaced-hyphen": ["' - '"],
  "type/straight-quotes": ["'documents[].locale.resolved'", "'de-DE'", "<code>", "<pre>", "<kbd>", "<samp>", "<var>", "'excludeTags'"],
  "type/excessive-word-spacing": ["'hyphens: auto'", "'lang'", "'&shy;'", "'hyphens'", "'layout/hyphen-across-page'"],
  "artifact/local-uri": ["'file:'", "'C:'", "'/'"],
  "figure/caption-separated": ["'break-before: avoid'"],
  "layout/table-column-drift": ["'table-layout: fixed'", "'colspan'", "'colgroup'", "'Declined candidates'", "'documents[].notMeasured'"],
};

describe("tested advice", () => {
  it("tested advice has a pair and every pair is claimed", () => {
    const claimed = ALL_RULES.filter((rule) => rule.remediation?.tested).map((rule) => rule.id).sort();
    assert.deepEqual([...new Set(PAIRS.map(({ pair }) => pair.rule))].sort(), claimed);
    for (const { name, pair } of PAIRS) {
      assert.equal(name, `${pair.rule.replace("/", "-")}/${pair.engine}-${name.split("-").at(-1)}`, `${name}: stored under another rule or engine`);
      assert.ok(RULES_BY_ID.get(pair.rule)!.remediation!.advice.includes(pair.advicePart), `${name}: the advice no longer says: ${pair.advicePart}`);
    }
  });

  it("the pairs of a rule cover everything its advice suggests", () => {
    // The advice marks what to write with quotation marks or as a tag. A suggestion without either
    // is not seen here; that is for review.
    let covered = 0;
    for (const rule of ALL_RULES.filter((candidate) => candidate.remediation?.tested)) {
      const parts = pairsOf(rule.id).map(({ pair }) => pair.advicePart);
      const named = NOT_SUGGESTED[rule.id] ?? [];
      for (const [whole] of rule.remediation!.advice.matchAll(/(?<![a-z])'[^']+'|<[a-z]+>/gu)) {
        if (named.includes(whole)) continue;
        covered += 1;
        assert.ok(parts.some((part) => part.includes(whole)), `${rule.id}: no pair applies ${whole}`);
      }
      for (const name of named) assert.ok(rule.remediation!.advice.includes(name), `${rule.id}: the advice no longer names ${name}`);
    }
    assert.ok(covered >= 10, `only ${covered} suggestions were compared; this guard has lost its subject`);
  });

  it("a pair changes the source text only where the advice is about the text", () => {
    const letters = (html: string) => sourceText(html).replace(/[\s\p{P}]/gu, "");
    for (const { name, before, after } of PAIRS) assert.equal(letters(after), letters(before), `${name}: the words of the document change`);
  });

  it("the agent contract names the rules whose advice is tested", () => {
    const contract = readFileSync("docs/agent-contract.md", "utf8");
    const sentence = /\*\*`tested: true` today: ([^*]+)\.\*\*/u.exec(contract);
    assert.ok(sentence, "docs/agent-contract.md no longer names them; this guard has lost its subject");
    const named = [...sentence[1]!.matchAll(/`([^`]+)`/gu)].map((match) => match[1]!).sort();
    assert.deepEqual(named, ALL_RULES.filter((rule) => rule.remediation?.tested).map((rule) => rule.id).sort());
  });
});
