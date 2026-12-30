/**
 * What makes a `TextComparison` usable. A result whose numbers do not add up could hide a loss
 * behind a total, so it is refused where it is produced and again wherever a snapshot is judged.
 */

import { IS } from "./enums.ts";

type Rec = Record<string, unknown>;

/** Listed passages per kind; the totals count all of them. */
export const MAX_LISTED_PASSAGES = 50;

const COUNTS = ["visible", "flow", "matched", "lost", "missing", "unclear", "unread"] as const;

const record = (value: unknown): value is Rec => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const page = (value: unknown): boolean => value === null || (count(value) && value >= 1);
const nullableText = (value: unknown): boolean => value === null || typeof value === "string";

const passage = (value: unknown): boolean => record(value) && nullableText(value.sid) && typeof value.text === "string"
  && count(value.characters) && value.characters > 0 && nullableText(value.before) && page(value.pageBefore) && page(value.pageAfter);

const blockFact = (value: unknown): boolean => record(value) && nullableText(value.sid) && nullableText(value.nodeKey)
  && page(value.page) && page(value.pageBefore) && [null, "box", "ellipsis", "line-clamp"].includes(value.cut as string | null)
  && count(value.characters) && count(value.missing) && value.missing <= value.characters && typeof value.text === "string";

/** Names the first thing that is wrong with a value offered as a `TextComparison`; null when nothing is. */
export function textComparisonIssue(value: unknown): string | null {
  if (!record(value)) return "not an object";
  if (value.method !== "reference-print-v1") return "method";
  const characters = value.characters;
  if (!record(characters) || !COUNTS.every((key) => count(characters[key]))) return "characters";
  const n = characters as Record<(typeof COUNTS)[number], number>;
  if (n.visible !== n.matched + n.lost + n.missing + n.unclear + n.unread || n.flow > n.visible) return "characters do not add up";
  if (!Array.isArray(value.excluded) || !value.excluded.every((item) =>
    record(item) && IS.textExcludedReason.has(String(item.reason)) && count(item.characters))) return "excluded";
  for (const [list, total] of [["lost", "lostTotal"], ["unclear", "unclearTotal"]] as const) {
    const listed = value[list];
    const all = value[total];
    if (!Array.isArray(listed) || !listed.every(passage) || !count(all)) return list;
    if (listed.length !== Math.min(MAX_LISTED_PASSAGES, all)) return total;
  }
  // The gate reads the total and the totals read the characters: one without the other is a loss
  // that somebody counted and nobody reports.
  if ((n.lost > 0) !== (Number(value.lostTotal) > 0)) return "lostTotal";
  for (const list of ["boxed", "positioned"] as const) {
    const facts = value[list];
    if (!Array.isArray(facts) || !facts.every(blockFact)) return list;
  }
  const reference = value.reference;
  if (reference !== null && !(record(reference) && count(reference.pages) && reference.pages >= 1
    && typeof reference.fontScale === "number" && Number.isFinite(reference.fontScale) && reference.fontScale > 0)) return "reference";
  if (!nullableText(value.detail)) return "detail";
  if (value.status === "unavailable") {
    if (typeof value.reason !== "string" || !IS.textUnavailableReason.has(value.reason)) return "reason";
    return n.visible === 0 && value.lostTotal === 0 && value.unclearTotal === 0 ? null : "an unavailable result carries counts";
  }
  if (value.reason !== null) return "reason";
  const judged = n.missing === 0 && n.unclear === 0 && n.unread === 0;
  return value.status === (judged ? "complete" : "partial") ? null : "status";
}
