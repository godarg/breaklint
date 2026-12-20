/**
 * What a blind panel of three language models said about each rule's findings — and nothing more.
 *
 * Before 0.12.0 a reader had one statement per rule: `calibrated: false`. True, and useless for the
 * question a user actually has: "when this rule fires on a document like mine, is it usually right?"
 * This module answers that question with a measured, dated, reproducible-in-method record, and is
 * careful about what it does NOT answer.
 *
 * It is NOT a calibration. `RuleMeta.calibrated` stays `false` for every rule: calibration means a
 * threshold fitted against human judgements on a corpus of >= 30 documents, and this panel is
 * neither human nor fitted. It is an independent second reading of the tool's findings by three
 * models from three vendors, each shown the rendered page with the target outlined and asked a
 * plain-language question that names no rule id, threshold or measured value. Agreement between
 * them is evidence about precision on THIS corpus; it is not ground truth and not a promise about
 * yours.
 *
 * One source. Rule pages (`tools/rule-docs.ts`), `breaklint rules` and `docs/model-panel.md` all
 * render from `MODEL_PANEL`; `tests/unit/model-panel.test.ts` recomputes every interval and verdict
 * from the counts, so a hand-edited number that no longer follows from its counts fails the suite.
 */

/** How the panel's majority reads, derived from the counts by `panelVerdict` and nothing else. */
export const PANEL_VERDICTS = ["supported", "mixed", "not-supported", "too-few", "not-observed"] as const;
export type PanelVerdict = (typeof PANEL_VERDICTS)[number];

export interface PanelJudge {
  readonly vendor: string;
  /** The model as the runner reported it for the run, not as a configuration file named it. */
  readonly model: string;
}

export interface RulePanelEntry {
  /** Findings of this rule shown to the panel. */
  readonly judged: number;
  /** Majority of the three judges saw the described defect. */
  readonly confirmed: number;
  /** Majority saw no such defect. */
  readonly rejected: number;
  /** No majority, also after the tie-break judges. Counted in `judged`, not in the interval. */
  readonly undecided: number;
  /** Median impact 1 (cosmetic) – 3 (reader loses meaning) among confirmed findings. */
  readonly medianImpact: number | null;
  /** Defects at least two judges saw on the probe pages that this rule did not report. */
  readonly missedOnProbes: number;
  /** One sentence: what the panel's disagreements were about. English, plain. */
  readonly note: string;
}

export interface ModelPanel {
  /** The breaklint version whose findings were judged. */
  readonly release: string;
  readonly date: string;
  readonly corpus: string;
  readonly pages: number;
  /** Pairs of consecutive pages, chosen without regard to findings, on which judges listed any defect. */
  readonly probePages: number;
  readonly judges: readonly PanelJudge[];
  /** Asked only where the three disagreed. */
  readonly tieBreak: readonly PanelJudge[];
  /** Items with a known answer set by a person before the run, mixed in blind. */
  readonly gold: { readonly items: number; readonly panelMajorityCorrect: number };
  /** Findings of one rule shown under another rule's question; a "yes" there is a false alarm. */
  readonly decoys: { readonly items: number; readonly falseYesPerJudge: readonly number[] };
  readonly calibrated: false;
  readonly rules: Readonly<Record<string, RulePanelEntry>>;
}

/** Below this many decided findings no interval is worth printing. */
export const PANEL_MIN_DECIDED = 10;
/** Lower 95 % bound a rule needs for `supported`. */
export const PANEL_SUPPORTED_LOWER = 0.7;

/** Wilson score interval, 95 %, for `k` of `n`, unrounded and clamped to 0..1. */
function wilson95Exact(k: number, n: number): readonly [number, number] | null {
  if (n <= 0) return null;
  const z = 1.959964;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return [clamp(centre - half), clamp(centre + half)];
}

/** Wilson score interval, 95 %, for `k` of `n`. Rounded to two decimals, as every surface prints it. */
export function wilson95(k: number, n: number): readonly [number, number] | null {
  const exact = wilson95Exact(k, n);
  if (exact === null) return null;
  const round = (x: number) => Math.round(x * 100) / 100;
  return [round(exact[0]), round(exact[1])];
}

export function panelVerdict(entry: Pick<RulePanelEntry, "judged" | "confirmed" | "rejected">): PanelVerdict {
  if (entry.judged === 0) return "not-observed";
  const decided = entry.confirmed + entry.rejected;
  if (decided < PANEL_MIN_DECIDED) return "too-few";
  // The unrounded bound decides: a bound of 0.699 prints as 0.70 but does not reach it.
  const interval = wilson95Exact(entry.confirmed, decided);
  if (interval !== null && interval[0] >= PANEL_SUPPORTED_LOWER) return "supported";
  return entry.confirmed / decided >= 0.5 ? "mixed" : "not-supported";
}

/** "44 of 44 confirmed (95 % interval 0.92–1.00)" — the one phrasing every surface uses. */
export function panelSummary(entry: RulePanelEntry): string {
  const verdict = panelVerdict(entry);
  if (verdict === "not-observed") return "no finding in the panel corpus";
  const decided = entry.confirmed + entry.rejected;
  const undecided = entry.undecided > 0 ? `, ${entry.undecided} undecided` : "";
  const interval = wilson95(entry.confirmed, decided);
  if (verdict === "too-few" || interval === null) {
    return `${entry.confirmed} of ${decided} confirmed${undecided} (too few to judge)`;
  }
  return `${entry.confirmed} of ${decided} confirmed${undecided} (95 % interval ${interval[0].toFixed(2)}–${interval[1].toFixed(2)})`;
}

export function panelEntryFor(ruleId: string): RulePanelEntry | undefined {
  return MODEL_PANEL.rules[ruleId];
}

// The data below is written by the maintainers' panel harness from its result file, never by hand.
// BEGIN MODEL_PANEL DATA
export const MODEL_PANEL: ModelPanel = Object.freeze({
  release: "0.12.0",
  date: "2026-12-20",
  corpus: "ten print editions of the maintainers' own guides and books, German and English, Paged.js 0.4.3, Chrome 159",
  pages: 920,
  probePages: 30,
  judges: Object.freeze([Object.freeze({ vendor: "OpenAI", model: "gpt-6.2-sol" }), Object.freeze({ vendor: "Google", model: "gemini-helium-high" }), Object.freeze({ vendor: "Anthropic", model: "Claude Opus 5.5" })]),
  tieBreak: Object.freeze([Object.freeze({ vendor: "Google", model: "gemini-4-neon-xhigh" }), Object.freeze({ vendor: "OpenAI", model: "gpt-6.3-astra" })]),
  gold: Object.freeze({ items: 8, panelMajorityCorrect: 8 }),
  decoys: Object.freeze({ items: 45, falseYesPerJudge: Object.freeze([2, 3, 3]) }),
  calibrated: false,
  rules: Object.freeze({
    "layout/widow": Object.freeze({ judged: 21, confirmed: 20, rejected: 1, undecided: 0, medianImpact: 2, missedOnProbes: 0, note: "" }),
    "layout/orphan": Object.freeze({ judged: 1, confirmed: 0, rejected: 1, undecided: 0, medianImpact: null, missedOnProbes: 1, note: "37 of the 38 orphans 0.11.1 reported on this corpus were overflow residue, gone in 0.12.0; one remains." }),
    "layout/unbreakable-block-too-tall": Object.freeze({ judged: 2, confirmed: 0, rejected: 2, undecided: 0, medianImpact: null, missedOnProbes: 3, note: "Both remaining findings are one figure in two languages that is measurably taller than the page but split cleanly, so nothing looks wrong." }),
    "layout/heading-at-page-bottom": Object.freeze({ judged: 25, confirmed: 25, rejected: 0, undecided: 0, medianImpact: 2, missedOnProbes: 2, note: "" }),
    "layout/half-empty-page": Object.freeze({ judged: 40, confirmed: 12, rejected: 27, undecided: 1, medianImpact: 2, missedOnProbes: 1, note: "Experimental and off by default: the panel rejected most of its findings." }),
    "layout/orphaned-continuation-page": Object.freeze({ judged: 2, confirmed: 2, rejected: 0, undecided: 0, medianImpact: 3, missedOnProbes: 1, note: "" }),
    "layout/hyphen-across-page": Object.freeze({ judged: 0, confirmed: 0, rejected: 0, undecided: 0, medianImpact: null, missedOnProbes: 0, note: "" }),
    "svg/text-overflows-viewport": Object.freeze({ judged: 0, confirmed: 0, rejected: 0, undecided: 0, medianImpact: null, missedOnProbes: 0, note: "" }),
    "type/spaced-hyphen": Object.freeze({ judged: 0, confirmed: 0, rejected: 0, undecided: 0, medianImpact: null, missedOnProbes: 0, note: "" }),
    "type/straight-quotes": Object.freeze({ judged: 3, confirmed: 2, rejected: 1, undecided: 0, medianImpact: 1, missedOnProbes: 0, note: "" }),
    "type/short-last-line": Object.freeze({ judged: 23, confirmed: 22, rejected: 1, undecided: 0, medianImpact: 2, missedOnProbes: 21, note: "Judges also saw short closing lines on probe pages that the rule's thresholds let pass." }),
    "type/excessive-word-spacing": Object.freeze({ judged: 0, confirmed: 0, rejected: 0, undecided: 0, medianImpact: null, missedOnProbes: 0, note: "" }),
    "artifact/local-uri": Object.freeze({ judged: 0, confirmed: 0, rejected: 0, undecided: 0, medianImpact: null, missedOnProbes: 0, note: "" }),
    "figure/caption-separated": Object.freeze({ judged: 0, confirmed: 0, rejected: 0, undecided: 0, medianImpact: null, missedOnProbes: 0, note: "" }),
    "figure/dangling-reference": Object.freeze({ judged: 0, confirmed: 0, rejected: 0, undecided: 0, medianImpact: null, missedOnProbes: 0, note: "" }),
    "layout/table-header-not-repeated": Object.freeze({ judged: 44, confirmed: 44, rejected: 0, undecided: 0, medianImpact: 2, missedOnProbes: 0, note: "" }),
    "layout/table-column-drift": Object.freeze({ judged: 35, confirmed: 32, rejected: 3, undecided: 0, medianImpact: 2, missedOnProbes: 0, note: "" }),
    "layout/empty-box-fragment": Object.freeze({ judged: 20, confirmed: 20, rejected: 0, undecided: 0, medianImpact: 2, missedOnProbes: 0, note: "" }),
  }),
});
// END MODEL_PANEL DATA
