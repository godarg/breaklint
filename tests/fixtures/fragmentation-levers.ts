/**
 * What the browser that runs the live suite does with two families of CSS levers that rule advice
 * names — the PINNED half of tests/live/fragmentation-levers.test.ts.
 *
 * Until this record existed the project said, in two advice texts, two rule pages and a registry
 * guard, that CSS `widows` and `orphans` are "ignored by Paged.js". Paged.js 0.4.3 does not read
 * either property, which is true and was the whole argument; but it lays every page out in a CSS
 * multi-column fragmentainer and splits where the browser's own column break fell, and the browser
 * applies both properties there. Nobody had asked the browser. The guard then banned an effective
 * lever, which is the failure a guard exists to prevent, in the opposite direction.
 *
 * So the question is answered by measurement, the answer is pinned here, and everything published
 * that depends on it names the pin:
 *
 *   - the live test renders the fixtures through the production chain and asserts that the browser
 *     still produces exactly these splits and classes. A browser that stops applying `widows`
 *     turns it red, and so does a browser that starts doing something the pin does not say;
 *   - the unit guard in tests/unit/registry.test.ts reads `leversApplied()` from this file: advice
 *     may propose `widows`/`orphans` only while the pin says the browser applies them, and may not
 *     call them inert while it says so;
 *   - `CLAIMS_DECIDED_BY_THE_PIN` lists the published sentences the pin decides. The unit suite
 *     checks each is present verbatim; the live test prints the list when the browser disagrees,
 *     so a red CI run names the sentences to change.
 *
 * Recorded on patched Chromium 141.0.7390.37 with Paged.js 0.4.3 and no evidence binding (the
 * local browser lacks two globals the product needs; the measurement shims touch neither layout
 * nor rules). CI on the supported Chrome is the authority: if it disagrees, the live test is red
 * until this record and the sentences it names are changed together.
 */

export const PIN_RECORDED_ON =
  "patched Chromium 141.0.7390.37, Paged.js 0.4.3, no evidence binding, 2026-09-25";

export const WIDOWS_ORPHANS_FIXTURE = "tests/fixtures/widows-orphans.html";
export const SOFT_HYPHEN_FIXTURE = "tests/fixtures/soft-hyphen-boundary.html";

/**
 * Lines of the 9-line probe paragraph on its label's page and on the page after, per case in
 * tests/fixtures/widows-orphans.html. `[0, 9]` means the browser moved the whole paragraph.
 */
export const WIDOWS_ORPHANS_SPLITS = Object.freeze({
  "w1": [8, 1],
  "w-default": [7, 2],
  "w5": [4, 5],
  "o1-a": [1, 8],
  "o-default-a": [0, 9],
  "o4-a": [0, 9],
  "o1-b": [3, 6],
  "o-default-b": [3, 6],
  "o4-b": [0, 9],
  "relaxed": [6, 3],
} as const satisfies Record<string, readonly [number, number]>);

export type WidowsOrphansCase = keyof typeof WIDOWS_ORPHANS_SPLITS;
export type Splits = Readonly<Record<WidowsOrphansCase, readonly [number, number]>>;

export const WIDOWS_CASES: readonly WidowsOrphansCase[] = ["w1", "w-default", "w5"];
export const ORPHANS_CASES: readonly WidowsOrphansCase[] = [
  "o1-a", "o-default-a", "o4-a", "o1-b", "o-default-b", "o4-b",
];

/**
 * Whether a set of splits shows the browser applying each property.
 *
 * Derived, not declared, so that the pin cannot say "applied" over splits that say otherwise. A
 * browser that ignored `widows` would split all three widows cases 8+1; one that ignored `orphans`
 * would split `o-default-a` like `o1-a` and `o4-b` like `o-default-b`.
 */
export function leversApplied(splits: Splits): { widows: boolean; orphans: boolean } {
  const same = (a: WidowsOrphansCase, b: WidowsOrphansCase) =>
    splits[a][0] === splits[b][0] && splits[a][1] === splits[b][1];
  return {
    widows: !same("w1", "w-default") && !same("w-default", "w5"),
    orphans: !same("o1-a", "o-default-a") && !same("o-default-b", "o4-b"),
  };
}

/**
 * Per case in tests/fixtures/soft-hyphen-boundary.html: the lines on the label's page and the page
 * after, and whether Paged.js marked the first fragment with its boundary-hyphen class — the class
 * `layout/hyphen-across-page` reports.
 */
export const SOFT_HYPHEN_BOUNDARY = Object.freeze({
  "shy": { split: [3, 3], boundaryHyphen: true },
  "space": { split: [3, 3], boundaryHyphen: false },
  "span-none": { split: [3, 3], boundaryHyphen: false },
  "nowrap": { split: [3, 3], boundaryHyphen: false },
} as const satisfies Record<string, { split: readonly [number, number]; boundaryHyphen: boolean }>);

export type SoftHyphenCase = keyof typeof SOFT_HYPHEN_BOUNDARY;

export type FragmentationProperty = "widows" | "orphans";

/**
 * Where a text is published: a rule's `remediation.advice` (the default), its `summary`, its
 * finding message (a template with numbers normalised to `N`), or a file.
 */
export type TextPlace =
  | { readonly ruleId: string; readonly field?: "advice" | "summary" | "message" }
  | { readonly file: string };

/** Kept for the claims below: a claim is published at a place, like an approved text. */
export type SentencePlace = TextPlace;

/** The advice texts pinned COMPLETE, whether or not every sentence names a property. */
export const PINNED_WHOLE_ADVICE: readonly string[] = ["layout/widow", "layout/orphan"];

/**
 * EVERY unit the guarded texts may contain that names `widows` or `orphans`, plus the complete
 * `layout/widow` and `layout/orphan` advice texts — see tests/tools/fragmentation-guard.ts for the
 * scope and the unit (a whole advice, summary or message; otherwise a paragraph, heading, table
 * row or list item). Exact, whitespace-normalised, each bound to one place.
 *
 * `requires` says what the text asserts about the browser. Empty: nothing (a threshold, a
 * definition, a name). Otherwise: that the browser applies — or, for a measured split, produced a
 * split that shows it applying — each listed property; the text is approved only while
 * `leversApplied(WIDOWS_ORPHANS_SPLITS)` says so for all of them, which is what "derived from the
 * pin" means. Adding or changing an entry is a review decision, not a formality.
 */
export interface ApprovedText {
  readonly where: TextPlace;
  readonly text: string;
  readonly requires: readonly FragmentationProperty[];
}

const BOTH: readonly FragmentationProperty[] = ["widows", "orphans"];

export const APPROVED_FRAGMENTATION_TEXTS: readonly ApprovedText[] = Object.freeze([
  // layout/widow remediation.advice
  { where: { ruleId: "layout/widow" }, requires: BOTH,
    text: "A block fragments across a page break and the fragment OPENING the next page carries fewer lines than the block's own 'widows' value (plus any configured extra lines) asks for. Chromium applies a paragraph's 'widows' and 'orphans' when Paged.js splits it; when the paragraph has too few lines at the break to satisfy both, the browser keeps 'orphans' and relaxes 'widows', as CSS Fragmentation Level 3 permits, so this rule is only a warning. Changing the block's 'widows' moves the threshold with it and is not a fix. For paragraphs, keep the block together with 'break-inside: avoid', force an earlier break with 'break-before: page', or reword/re-space the text. If this occurs inside a table row, keep the row together with 'tr { break-inside: avoid; }'." },
  // layout/widow summary
  { where: { ruleId: "layout/widow", field: "summary" }, requires: [],
    text: "The first fragment of a block on a page has fewer lines than its own widows value." },
  // layout/widow finding message
  { where: { ruleId: "layout/widow", field: "message" }, requires: [],
    text: "N line(s) of this block continue onto page N; its own widows value asks for N. Heuristic: CSS Fragmentation Level N permits this relaxation when no conforming split exists." },
  // layout/orphan remediation.advice
  { where: { ruleId: "layout/orphan" }, requires: BOTH,
    text: "A block fragment ENDS at a page break carrying fewer lines than the block's own 'orphans' value (plus any configured extra lines) asks for. Chromium applies a paragraph's 'widows' and 'orphans' when Paged.js splits it, and moves the whole paragraph to the next page when the page has room for fewer lines than 'orphans'; CSS Fragmentation Level 3 still permits a split that keeps fewer, so this rule is only a warning. Changing the block's 'orphans' moves the threshold with it and is not a fix. For paragraphs, move the block onto the next page with 'break-inside: avoid' or 'break-before: page', or reword/re-space the text. If this occurs inside a table row, keep the row together with 'tr { break-inside: avoid; }'." },
  // layout/orphan summary
  { where: { ruleId: "layout/orphan", field: "summary" }, requires: [],
    text: "The last fragment of a block on a page has fewer lines than its own orphans value." },
  // layout/orphan finding message
  { where: { ruleId: "layout/orphan", field: "message" }, requires: [],
    text: "N line(s) of this block remain at the foot of page N; its own orphans value asks for N. Heuristic: the specification permits this relaxation when no conforming split exists." },
  // docs/rules/layout-orphan.md
  { where: { file: "docs/rules/layout-orphan.md" }, requires: [],
    text: "| threshold | the element's own `orphans` value |" },
  { where: { file: "docs/rules/layout-orphan.md" }, requires: [],
    text: "The mirror of `layout/widow`, with the same permanent ceiling of `warn` for the same reason: CSS Fragmentation Level 3 §4.4 lets the browser drop the widow/orphan rule when no conforming split exists, so `lines < orphans` does not prove a defect." },
  { where: { file: "docs/rules/layout-orphan.md" }, requires: ["orphans"],
    text: "Chromium applies `orphans` when Paged.js splits a paragraph. Paged.js 0.4.3 never reads the property, but it cuts every page where the browser's own column fragmentation broke, and the browser honours `orphans` there. With room for one line of a 9-line paragraph, the fixture's `orphans` 1 case splits it 1+8 while the initial 2 and `orphans: 4` move it whole to the next page; with room for three lines, the 1 case and the initial value split it 3+6 and `orphans: 4` moves it. `tests/live/fragmentation-levers.test.ts` pins those splits." },
  // docs/rules/layout-widow.md
  { where: { file: "docs/rules/layout-widow.md" }, requires: [],
    text: "| threshold | the element's own `widows` value |" },
  { where: { file: "docs/rules/layout-widow.md" }, requires: [],
    text: "**`error` is permanently excluded.** CSS Fragmentation Level 3 §4.4 drops the widow/orphan rule when keeping it would leave too few break points. So `lines < widows` does not prove a defect: this version cannot tell a permitted relaxation from an unwarranted one." },
  { where: { file: "docs/rules/layout-widow.md" }, requires: BOTH,
    text: "At `widows: 6; orphans: 6` a 9-line paragraph with room for 8 lines splits 6+3, a permitted violation: widows+orphans = 12 exceeds the 9 lines, so no conforming split exists. The browser kept `orphans` and relaxed `widows`; `tests/live/fragmentation-levers.test.ts` pins this case." },
  { where: { file: "docs/rules/layout-widow.md" }, requires: ["widows"],
    text: "Chromium applies `widows` when Paged.js splits a paragraph. Paged.js 0.4.3 never reads the property, but it cuts every page where the browser's own column fragmentation broke, and the browser honours `widows` there: over one geometry, `widows` 1, the initial 2 and 5 split a 9-line paragraph 8+1, 7+2 and 4+5. The same test pins those splits. What is left to report is a split the browser had to relax." },
  // The generated basis lines: a source's address names the properties, the text asserts nothing of the browser.
  { where: { file: "docs/rules/layout-widow.md" }, requires: [],
    text: "**Basis.** Specification: the line count the block's own CSS asks for. The reason behind it is a printing convention; no controlled reader experiment found. **Limit.** The block's CSS value; no source found shows that the default of 2 is best. **Sources.** [CSS Fragmentation 3, §4.4](https://www.w3.org/TR/css-break-3/); [GPO Style Manual, rule 2.6](https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf); [Mittelbach 2018](https://tug.org/TUGboat/tb39-3/tb123mitt-widows.pdf)." },
  { where: { file: "docs/rules/layout-orphan.md" }, requires: [],
    text: "**Basis.** Specification: the line count the block's own CSS asks for. The convention behind it is contested: the U.S. GPO manual permits a paragraph's first line at the page foot. No controlled reader experiment found. **Limit.** The block's CSS value; no source found shows that the default of 2 is best. **Sources.** [CSS Fragmentation 3, §4.4](https://www.w3.org/TR/css-break-3/); [GPO Style Manual, rule 2.7](https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf); [Chernoff 2022](https://www.tug.org/TUGboat/tb43-1/tb133chernoff-widows.pdf)." },
  { where: { file: "docs/rules/layout-hyphen-across-page.md" }, requires: [],
    text: "**Basis.** Typographic convention. The CSS Text 4 draft lets authors forbid it and allows it by default. No controlled reader experiment found. **Limit.** Zero is our choice; CSS and TeX permit the case. **Sources.** [CSS Text 4, §6.3.5](https://www.w3.org/TR/css-text-4/); [LaTeX kernel, ltplain](https://raw.githubusercontent.com/latex3/latex2e/develop/base/ltplain.dtx); [Chernoff 2022](https://www.tug.org/TUGboat/tb43-1/tb133chernoff-widows.pdf)." },
  // docs/agent-contract.md
  { where: { file: "docs/agent-contract.md" }, requires: BOTH,
    text: "3. **Split paragraphs and table rows (`layout/widow`, `layout/orphan`):** inside a table row, keep the row together with `tr { break-inside: avoid; }`. For a paragraph, prevent the split with `break-inside: avoid`, force an earlier break with `break-before: page`, or reword the text. *(Note: CSS `widows` and `orphans` do take effect on paragraphs: Paged.js never reads them, but the browser applies them through its own fragmentation inside Paged.js's flow. Each value is also its rule's threshold, so changing it is not a fix.)*" },
  // README.md
  { where: { file: "README.md" }, requires: [],
    text: "It reports what a browser preview hides: widows and orphans, blocks too tall for a page, tables that lose their header, clipped SVG labels." },
  { where: { file: "README.md" }, requires: [],
    text: "| [`layout/widow`](https://github.com/godarg/breaklint/blob/v0.12.1/docs/rules/layout-widow.md) | lines in the opening fragment against the element's own `widows` | warn |" },
  { where: { file: "README.md" }, requires: [],
    text: "| [`layout/orphan`](https://github.com/godarg/breaklint/blob/v0.12.1/docs/rules/layout-orphan.md) | lines in the closing fragment against its own `orphans` | warn |" },
  // src/api/context.ts
  { where: { file: "src/api/context.ts" }, requires: BOTH,
    text: "The CSS `widows` and `orphans` values are deliberately not offered as repairs. The browser applies both when Paged.js splits a paragraph (pinned by tests/live/fragmentation-levers.test.ts), but each value is also its rule's threshold: changing it moves the threshold and repairs nothing." },
]);

export interface DecidedClaim {
  /** Which part of the pin decides it. */
  readonly decidedBy: "widows" | "orphans" | "soft-hyphen";
  /** Where it is published: a rule's `remediation.advice`, or a file. */
  readonly where: SentencePlace;
  /** A verbatim excerpt; the unit suite checks it is present. */
  readonly sentence: string;
}

/**
 * The published texts the pin decides: every approved widows/orphans text that asserts the browser
 * applies a property, and the two soft-hyphen claims of `layout/hyphen-across-page`.
 */
export const CLAIMS_DECIDED_BY_THE_PIN: readonly DecidedClaim[] = Object.freeze([
  ...APPROVED_FRAGMENTATION_TEXTS.flatMap((entry): DecidedClaim[] =>
    entry.requires.map((property) => ({ decidedBy: property, where: entry.where, sentence: entry.text }))),
  {
    decidedBy: "soft-hyphen",
    where: { ruleId: "layout/hyphen-across-page" },
    sentence: "a split right after a soft hyphen counts as one",
  },
  {
    decidedBy: "soft-hyphen",
    where: { ruleId: "layout/hyphen-across-page" },
    sentence: "wrap it in '<span style=\"hyphens: none\">' or 'white-space: nowrap'",
  },
]);

/** The published sentences a disagreeing browser would falsify, for a red run to print. */
export function claimsToChange(decidedBy: DecidedClaim["decidedBy"]): string {
  return CLAIMS_DECIDED_BY_THE_PIN.filter((claim) => claim.decidedBy === decidedBy)
    .map((claim) => {
      const where = "ruleId" in claim.where
        ? `${claim.where.ruleId} remediation.advice (src/rules/**, then npm run docs:rules:write)`
        : claim.where.file;
      return `  - ${where}: "${claim.sentence}"`;
    })
    .join("\n");
}
