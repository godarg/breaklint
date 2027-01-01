import type { Box, Snapshot, TextRun } from "../../core/types.ts";
import type { RuleContext } from "../../core/rule.ts";
import { runMatchesLocale } from "../../core/locale.ts";
import { NON_RENDERED_TEXT_TAGS } from "../../core/enums.ts";
import { printedKey } from "../../core/printed-key.ts";
import { pagePlacement } from "../placement.ts";

/**
 * What the language rules never look at.
 *
 * The exclusion is part of the measurement, not a filter applied afterwards. That distinction
 * matters for the coverage account: a run excluded here was never a candidate, so it does not
 * silently deflate the coverage ratio of a rule that in fact looked at everything it should.
 */
const STRUCTURAL_EXCLUSIONS = new Set([
  "code",
  "pre",
  "kbd",
  "samp",
  "var",
  "math",
  "mrow",
  "mi",
  "mn",
  "mo",
  "annotation",
  "semantics",
]);

export function isExcludedRun(run: TextRun, locale: string, extraTags: readonly string[]): boolean {
  if (run.excluded) return true;
  if (run.ancestorTags.some((t) => STRUCTURAL_EXCLUSIONS.has(t.toLowerCase()))) return true;
  // A nested foreign-language span inside a German paragraph is not German. The `lang`
  // exclusion works on the ancestor chain, which is the only place it can work: the run
  // itself carries the innermost declaration.
  // Under the default locale `auto` the engine has already replaced `locale` with the document's
  // resolved language (root <html lang>, else de-DE); see src/core/locale.ts.
  if (!runMatchesLocale(run.lang, locale)) return true;
  if (extraTags.length > 0 && run.ancestorTags.some((t) => extraTags.includes(t.toLowerCase()))) return true;
  return false;
}

/**
 * Why a run is not a candidate for this document, as the evaluation's `reason`, or null when it is
 * one: `text-not-rendered` for text the page never printed (inside `<script>`, `<style>`,
 * `<noscript>`, `<template>`, `<title>` or SVG metadata, or hidden by the stylesheet —
 * `TextRun.excludeReason` starts with `not-rendered:`); `configured-or-semantic-text-exclusion` for
 * everything `isExcludedRun` adds (code-like tags, a different language, `excludeTags`); and
 * `language-without-type-convention` when locale `auto` resolved to a language without a documented
 * convention (src/core/locale.ts). None counts as a candidate.
 */
export function exclusionReason(
  run: TextRun,
  locale: string,
  extraTags: readonly string[],
  documentLocale: RuleContext["documentLocale"],
): string | null {
  if (run.excluded && run.excludeReason?.startsWith("not-rendered:") === true) return "text-not-rendered";
  // A Snapshot 5–7 recorded script, style and metadata text as an ordinary run (`excluded: false`):
  // the tag test is applied here as well, so a stored snapshot gets the exclusion when re-judged.
  if (run.ancestorTags.some((tag) => NON_RENDERED_TEXT_TAGS.has(tag.toLowerCase()))) return "text-not-rendered";
  if (isExcludedRun(run, locale, extraTags)) return "configured-or-semantic-text-exclusion";
  if (documentLocale?.typeConvention === false) return "language-without-type-convention";
  return null;
}

export function runsOf(snapshot: Snapshot): TextRun[] {
  return snapshot.textRuns;
}

/**
 * The record a text run is judged on. A run is keyed to the first record of its source element,
 * and when Paged.js moved that element whole to a later page, the first record is the copy it left
 * beside the page it came from (overflow residue, src/rules/placement.ts): the run is judged on the
 * element's first printed record instead, so the copy's exclusion does not take the text with it.
 * Resolved here, at rule time, so that a stored snapshot is judged the same way.
 */
export function runBlockKey(snapshot: Snapshot, run: Pick<TextRun, "blockKey">): string {
  return pagePlacement(snapshot).printedRecord(run.blockKey);
}

export function pageOfBlock(snapshot: Snapshot, blockKey: string): number {
  return snapshot.blocks.find((b) => b.nodeKey === blockKey)?.page ?? 1;
}

/**
 * Where the character at `at` of a run is printed when the run is text of an inline footnote: the page
 * and box of that part of the note. Null for text of the block itself. The run keeps the block that calls
 * the note as its record, because the note has none; a finding on that block's box would point at a
 * paragraph without the mark, and for a note that runs on, at another page.
 */
export function footnotePlace(snapshot: Snapshot, run: TextRun, at: number): { page: number; box: Box } | null {
  const before = printedKey(run.text.slice(0, at)).length;
  const part = (run.footnote ?? []).filter((item, index) => index === 0 || item.from <= before).at(-1);
  return part === undefined ? null : snapshot.footnotes?.[part.part] ?? null;
}
