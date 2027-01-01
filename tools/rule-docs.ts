/**
 * One remediation text per rule, in one place — the pure half.
 *
 * Until 0.6.0 every rule carried two: `remediation.advice` in `src/rules/**`, which the CLI prints
 * and which travels to every consumer as `Finding.remediation`, and a hand-written `## Remediation`
 * section in `docs/rules/<id>.md`, which is what a person reads. Measured on 2026-09-17: 10 of 13
 * pairs disagreed, and between them the pages named eight levers the rules do not know. A
 * correction to either source never reached the other, and the drifting copy was the one a human
 * read.
 *
 * The block carries the advice and, where the rule declares `remediation.interactions`, one
 * precedence line per interaction, so a precedence is written once, in the rule, like the advice.
 *
 * This module answers "what must the page say" and nothing else. It performs no I/O ON PURPOSE:
 * the first shape put the generator and the answer in one file, the unit test imported it for the
 * answer, and importing it REWROTE the pages the test was about to check — so the gate repaired
 * its own subject, and a mutation probe found the mutant green. The writing lives in
 * `write-rule-docs.ts`, which nothing under `tests/` imports.
 */

import { INTERACTION_LEVERS, INTERACTION_SCOPES, type Rule } from "../src/core/rule.ts";
import { basisFor } from "../src/rules/evidence-basis.ts";
import { MODEL_PANEL, panelEntryFor, panelSummary, panelVerdict } from "../src/rules/model-panel.ts";

export const BEGIN = (id: string) => `<!-- begin generated remediation: ${id} -->`;
export const END = (id: string) => `<!-- end generated remediation: ${id} -->`;

export function pageNameFor(rule: Pick<Rule, "id">): string {
  return `${rule.id.replace("/", "-")}.md`;
}

/**
 * One line per declared `remediation.interactions` entry, rendered from the registry and nothing
 * else. Two advice texts that pull one lever in opposite directions have to say which one owns
 * it, and a person reading one page must see the same order an agent reads in the finding. The
 * pairing itself (both sides declared, opposite relations) is enforced by `interactionProblems`.
 */
export function precedenceLines(rule: Rule): string[] {
  return (rule.remediation?.interactions ?? []).map((interaction) => {
    const other = `[\`${interaction.ruleId}\`](${pageNameFor({ id: interaction.ruleId })})`;
    const lever = INTERACTION_LEVERS[interaction.lever];
    const where = `${lever.subject} ${INTERACTION_SCOPES[interaction.scope]}`;
    return interaction.relation === "prevails"
      ? `**Precedence.** ${where}: this rule owns ${lever.owned}, and ${other} defers to it, acting only on the affected word.`
      : `**Precedence.** ${where}: ${other} owns ${lever.owned}, and this rule defers to it, acting only on the affected word.`;
  });
}

/** The exact text the page must carry between its markers, including both delimiter lines. */
export function generatedBlock(rule: Rule): string {
  const advice = rule.remediation?.advice ?? "";
  const precedence = precedenceLines(rule);
  const body = precedence.length === 0 ? advice : `${advice}\n\n${precedence.join("\n\n")}`;
  return `${BEGIN(rule.id)}\n${body}\n${END(rule.id)}`;
}

export const PANEL_BEGIN = (id: string) => `<!-- begin generated model panel: ${id} -->`;
export const PANEL_END = (id: string) => `<!-- end generated model panel: ${id} -->`;

const VERDICT_WORDS = {
  "supported": "supported",
  "mixed": "mixed",
  "not-supported": "not supported",
  "too-few": "too few findings to judge",
  "not-observed": "not observed",
} as const;

/**
 * The page's model-panel line, rendered from `MODEL_PANEL` (src/rules/model-panel.ts) and nothing
 * else, so the page, `breaklint rules` and docs/model-panel.md cannot state different numbers.
 */
export function panelBlockBody(rule: Pick<Rule, "id">): string {
  const entry = panelEntryFor(rule.id);
  const head = `**Model panel** (${MODEL_PANEL.release})`;
  const method = "Not a calibration: [method](../model-panel.md).";
  if (entry === undefined) return `${head}: not judged. ${method}`;
  const verdict = panelVerdict(entry);
  const facts = [panelSummary(entry)];
  if (entry.medianImpact !== null) facts.push(`median impact ${entry.medianImpact} of 3`);
  if (entry.missedOnProbes > 0) facts.push(`${entry.missedOnProbes} missed on probe pages`);
  return `${head}: ${VERDICT_WORDS[verdict]}; ${facts.join(", ")}. ${method}`;
}

export function panelBlock(rule: Pick<Rule, "id">): string {
  return `${PANEL_BEGIN(rule.id)}\n${panelBlockBody(rule)}\n${PANEL_END(rule.id)}`;
}

export const BASIS_BEGIN = (id: string) => `<!-- begin generated basis: ${id} -->`;
export const BASIS_END = (id: string) => `<!-- end generated basis: ${id} -->`;

/** What the rule is based on, rendered from `RULE_BASIS` (src/rules/evidence-basis.ts) and nothing else. */
export function basisBlock(rule: Pick<Rule, "id">): string {
  const entry = basisFor(rule.id);
  const sources = (entry?.sources ?? []).map(({ title, url }) => `[${title}](${url})`).join("; ");
  const body = entry === undefined ? "**Basis.** Not recorded." : `**Basis.** ${entry.label} **Limit.** ${entry.threshold} **Sources.** ${sources}.`;
  return `${BASIS_BEGIN(rule.id)}\n${body}\n${BASIS_END(rule.id)}`;
}

export const TABLE_BEGIN = "<!-- begin generated model panel table -->";
export const TABLE_END = "<!-- end generated model panel table -->";

/** The per-rule table of docs/model-panel.md, in registry order. */
export function panelTable(rules: readonly Pick<Rule, "id">[]): string {
  const rows = rules.map((rule) => {
    const entry = panelEntryFor(rule.id);
    if (entry === undefined) return `| [\`${rule.id}\`](rules/${pageNameFor(rule)}) | not judged | | | |`;
    const decided = entry.confirmed + entry.rejected;
    return `| [\`${rule.id}\`](rules/${pageNameFor(rule)}) | ${VERDICT_WORDS[panelVerdict(entry)]} | ${entry.judged === 0 ? "–" : `${entry.confirmed} / ${decided}${entry.undecided > 0 ? ` (+${entry.undecided} undecided)` : ""}`} | ${entry.medianImpact ?? "–"} | ${entry.missedOnProbes} |`;
  });
  const judges = MODEL_PANEL.judges.map((judge) => `${judge.vendor} ${judge.model}`).join(", ");
  const tieBreak = MODEL_PANEL.tieBreak.map((judge) => `${judge.vendor} ${judge.model}`).join(", ");
  const falseYes = MODEL_PANEL.decoys.falseYesPerJudge.join(", ");
  return [
    TABLE_BEGIN,
    `Run of ${MODEL_PANEL.date} on the findings of ${MODEL_PANEL.release}. Corpus: ${MODEL_PANEL.corpus}, ` +
      `${MODEL_PANEL.pages} pages, plus ${MODEL_PANEL.probePages} pairs of probe pages without findings. Judges: ${judges}; ` +
      `tie-break: ${tieBreak}. Gold items answered correctly by the panel majority: ` +
      `${MODEL_PANEL.gold.panelMajorityCorrect} of ${MODEL_PANEL.gold.items}. False "yes" on ` +
      `${MODEL_PANEL.decoys.items} decoys, per judge: ${falseYes}.`,
    "",
    "| Rule | Panel | Confirmed / decided | Median impact | Missed on probes |",
    "|---|---|---:|---:|---:|",
    ...rows,
    TABLE_END,
  ].join("\n");
}

export function rewriteTableText(text: string, rules: readonly Pick<Rule, "id">[]): { text: string; status: PageStatus } {
  return rewriteBlock(text, TABLE_BEGIN, TABLE_END, panelTable(rules));
}

export type PageStatus = "current" | "rewritten" | "no-markers";

export function markerPairCount(text: string, rule: Rule): { begins: number; ends: number } {
  const count = (needle: string) => text.split(needle).length - 1;
  return { begins: count(BEGIN(rule.id)), ends: count(END(rule.id)) };
}

function rewriteBlock(
  text: string,
  begin: string,
  end: string,
  wanted: string,
): { text: string; status: PageStatus } {
  // Exactly one pair, or none. `indexOf` would silently bind to the first pair and leave a second,
  // contradicting block below it untouched and unseen — a page could then carry the generated
  // advice and, further down, its opposite.
  const count = (needle: string) => text.split(needle).length - 1;
  if (count(begin) !== 1 || count(end) !== 1) return { text, status: "no-markers" };
  const from = text.indexOf(begin);
  const to = text.indexOf(end);
  if (to < from) return { text, status: "no-markers" };
  const current = text.slice(from, to + end.length);
  if (current === wanted) return { text, status: "current" };
  return { text: text.slice(0, from) + wanted + text.slice(to + end.length), status: "rewritten" };
}

/** The generated blocks: what the rule is based on, the model-panel line and the remediation. */
export function rewritePageText(text: string, rule: Rule): { text: string; status: PageStatus } {
  let page = text;
  let status: PageStatus = "current";
  for (const [begin, end, wanted] of [
    [BASIS_BEGIN(rule.id), BASIS_END(rule.id), basisBlock(rule)],
    [PANEL_BEGIN(rule.id), PANEL_END(rule.id), panelBlock(rule)],
    [BEGIN(rule.id), END(rule.id), generatedBlock(rule)],
  ] as const) {
    const block = rewriteBlock(page, begin, end, wanted);
    if (block.status === "no-markers") return { text, status: "no-markers" };
    if (block.status === "rewritten") status = "rewritten";
    page = block.text;
  }
  return { text: page, status };
}
