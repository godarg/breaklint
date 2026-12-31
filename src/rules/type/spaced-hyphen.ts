import { defineRule } from "../../core/rule.ts";
import { blockKey } from "../../core/fingerprint.ts";
import { makeFinding, sourceOf, targetEvaluation } from "../shared.ts";
import { exclusionReason, footnotePlace, pageOfBlock, runBlockKey } from "./shared-type.ts";
import { concreteLocale } from "../../core/locale.ts";

/** Space, U+002D, space. Not an en dash, not an em dash — the character that is wrong here. */
const SPACED_HYPHEN = / - /gu;

/**
 * type/spaced-hyphen — a hyphen used with spaces around it, where a dash belongs.
 *
 * Permanently a warning. The German orthography ruleset distinguishes the hyphen from the dash
 * by *function*, and a minus sign in `x - y = 0` is neither. About that case the ruleset says
 * nothing at all, so the rule cannot claim a norm covers it.
 *
 * The mathematical exclusion below is a neighbourhood test with a window of ±12 characters.
 * That window is chosen and unmeasured; no corpus of real prose stands behind it. It says so in
 * the rule documentation rather than only here.
 */
export const spacedHyphen = defineRule(
  {
    id: "type/spaced-hyphen",
    severity: "warn",
    proofSource: null,
    calibrated: false,
    experimental: false,
    unit: "occurrences",
    defaultOptions: { locale: "auto", mathWindow: 12, maxOccurrences: 0, excludeTags: [] },
    summary: "A hyphen stands between spaces where the convention asks for a dash.",
    declines: ["env/target-outside-page"],
    remediation: {
      advice:
        "A hyphen surrounded by whitespace (' - ') is used where a typographic dash is customary. Replace ' - ' with an en-dash (' &ndash; ' or ' – ') or an unspaced em-dash ('&mdash;' or '—').",
      // No trigger/remedied pair ships with this package and no gate re-runs one, so this
      // advice is untested in the sense the field defines.
      tested: false,
    },
  },
  (snapshot, ctx) => {
    const findings = [];
    const evaluations = [];
    let candidates = 0;
    let measured = 0;
    // The engine resolves `auto` per document; a direct call without one falls back to de-DE.
    const locale = concreteLocale(ctx.options.locale);
    const windowSize = Number(ctx.options.mathWindow ?? 12);
    const extra = (ctx.options.excludeTags as readonly string[] | undefined) ?? [];

    for (const [runIndex, run] of snapshot.textRuns.entries()) {
      const runKey = runBlockKey(snapshot, run);
      candidates += 1;
      // An excluded run is not "not measured" — it is not a candidate for this rule at all.
      // Counting it as declined would make coverage look worse than it is.
      const excludedBecause = exclusionReason(run, locale, extra, ctx.documentLocale);
      if (excludedBecause !== null) {
        candidates -= 1;
        evaluations.push(targetEvaluation({ ruleId: "type/spaced-hyphen", keyType: "block", nodeKey: runKey, sid: null, occurrenceKey: String(runIndex), status: "excluded", reason: excludedBecause }));
        continue;
      }
      measured += 1;

      let hits = 0;
      let firstContext = "";
      let firstAt = 0;
      for (const match of run.text.matchAll(SPACED_HYPHEN)) {
        const at = match.index ?? 0;
        const around = run.text.slice(Math.max(0, at - windowSize), at + windowSize + 3);
        if (looksMathematical(around)) continue;
        hits += 1;
        if (hits === 1) firstAt = at;
        if (!firstContext) firstContext = around.trim();
      }
      const permitted = Number(ctx.options.maxOccurrences ?? 0);
      const block = snapshot.blocks.find((b) => b.nodeKey === runKey);
      const place = footnotePlace(snapshot, run, firstAt);
      evaluations.push(targetEvaluation({ ruleId: "type/spaced-hyphen", keyType: "block", nodeKey: runKey, sid: block?.sid ?? null, fragmentIndex: block?.fragmentIndex ?? 0, occurrenceKey: String(runIndex), boxScreen: place?.box ?? block?.box ?? null, status: "measured", measurements: [{ name: "spaced-hyphen-occurrences", value: hits, unit: "occurrences", operator: ">", threshold: permitted }], violated: hits > permitted }));
      if (hits <= permitted) continue;

      findings.push(
        makeFinding({
          ctx,
          ruleId: "type/spaced-hyphen",
          severity: "warn",
          message:
            `occurrences: ${hits} (permitted: ${permitted}). text: "${firstContext}". The hyphen always has ` +
            `contact with letters; the dash has neither contact nor the same length. A hyphen ` +
            `surrounded by spaces is neither. Heuristic: mathematical use is excluded by a ` +
            `chosen ±${windowSize}-character window.`,
          page: place?.page ?? pageOfBlock(snapshot, runKey),
          keyType: "block",
          key: blockKey({
            authorId: block?.authorId ?? null,
            blockSignature: block?.blockSignature ?? run.text,
          }),
          nodeKey: runKey,
          sid: block?.sid ?? null,
          // The printed record's own fragment: evidence is bound by sid and fragment, and a run keyed
          // to a copy beside the page is judged on the record that printed (`runBlockKey`).
          fragmentIndex: block?.fragmentIndex ?? 0,
          boxScreen: place?.box ?? block?.box ?? null,
          source: sourceOf(snapshot, block?.sid ?? null),
          value: hits,
          threshold: permitted,
          unit: "occurrences",
        }),
      );
    }
    return { findings, candidates, measured, notMeasured: [], evaluations };
  },
);

/** A digit next to the hyphen, an operator nearby, or two single letters joined by one. */
function looksMathematical(around: string): boolean {
  if (/[=<>±×÷∓≤≥≠]/u.test(around)) return true;
  if (/\d\s+-\s+|\s+-\s+\d/u.test(around)) return true;
  if (/(^|\W)[A-Za-z]\s+-\s+[A-Za-z](\W|$)/u.test(around)) return true;
  return false;
}
