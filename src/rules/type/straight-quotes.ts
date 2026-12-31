import { defineRule } from "../../core/rule.ts";
import { blockKey } from "../../core/fingerprint.ts";
import { makeFinding, sourceOf, targetEvaluation } from "../shared.ts";
import { exclusionReason, footnotePlace, pageOfBlock, runBlockKey } from "./shared-type.ts";
import { concreteLocale } from "../../core/locale.ts";

/**
 * type/straight-quotes — a typewriter quote in typeset German prose.
 *
 * A warning and nothing stronger, because the same characters are legitimate as the inch mark
 * and the arc minute. A digit immediately before the character is therefore not a finding —
 * `Ein 5" Bildschirm` is correct and stays quiet.
 */
export const straightQuotes = defineRule(
  {
    id: "type/straight-quotes",
    severity: "warn",
    proofSource: null,
    calibrated: false,
    experimental: false,
    unit: "occurrences",
    defaultOptions: { locale: "auto", maxOccurrences: 0, excludeTags: [] },
    summary: "A straight quotation mark or apostrophe appears in typeset prose.",
    declines: ["env/target-outside-page"],
    remediation: {
      advice:
        "Straight typewriter quotation marks (' or \") appear in running prose. Replace them with the curly pair for the language checked — '&bdquo;'/'&ldquo;' for German, '&ldquo;'/'&rdquo;' for English; the report's 'documents[].locale.resolved' names it (by default the root <html lang>, else 'de-DE') — or use the <q> tag with a matching CSS 'quotes' value. Where the straight mark is deliberate, put it inside <code>, <pre>, <kbd>, <samp> or <var> — this rule never measures those — or name further container tags in its 'excludeTags' option.",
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
    const extra = (ctx.options.excludeTags as readonly string[] | undefined) ?? [];

    for (const [runIndex, run] of snapshot.textRuns.entries()) {
      const runKey = runBlockKey(snapshot, run);
      candidates += 1;
      const excludedBecause = exclusionReason(run, locale, extra, ctx.documentLocale);
      if (excludedBecause !== null) {
        candidates -= 1;
        evaluations.push(targetEvaluation({ ruleId: "type/straight-quotes", keyType: "block", nodeKey: runKey, sid: null, occurrenceKey: String(runIndex), status: "excluded", reason: excludedBecause }));
        continue;
      }
      measured += 1;

      let hits = 0;
      let sample = "";
      let firstAt = 0;
      for (const match of run.text.matchAll(/["']/gu)) {
        const at = match.index ?? 0;
        // Inch and arc minute: a digit immediately before the mark. Nothing else is exempt.
        if (at > 0 && /\d/u.test(run.text[at - 1] ?? "")) continue;
        hits += 1;
        if (hits === 1) firstAt = at;
        if (!sample) sample = run.text.slice(Math.max(0, at - 20), at + 20).trim();
      }
      const permitted = Number(ctx.options.maxOccurrences ?? 0);
      const block = snapshot.blocks.find((b) => b.nodeKey === runKey);
      const place = footnotePlace(snapshot, run, firstAt);
      evaluations.push(targetEvaluation({ ruleId: "type/straight-quotes", keyType: "block", nodeKey: runKey, sid: block?.sid ?? null, fragmentIndex: block?.fragmentIndex ?? 0, occurrenceKey: String(runIndex), boxScreen: place?.box ?? block?.box ?? null, status: "measured", measurements: [{ name: "straight-quote-occurrences", value: hits, unit: "occurrences", operator: ">", threshold: permitted }], violated: hits > permitted }));
      if (hits <= permitted) continue;

      findings.push(
        makeFinding({
          ctx,
          ruleId: "type/straight-quotes",
          severity: "warn",
          message:
            `occurrences: ${hits} (permitted: ${permitted}). text: "${sample}". Heuristic: inch marks and ` +
            `arc minutes are excluded by a preceding digit; a program quotation is not.`,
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
