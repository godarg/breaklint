/**
 * What each rule is based on: a reader experiment, a norm or specification, or a convention.
 *
 * `calibrated: false` says that no threshold was fitted to human judgements. It leaves open why the
 * rule exists at all, and a reader who assumes research behind a warning is wrong for most rules.
 * This module answers that, with sources, in our own words. The full record, with what each source
 * does not show, is `maintainers/evidence/rule-evidence.json`; `tests/unit/evidence-basis.test.ts`
 * binds every kind, source and section number here to it.
 *
 * Nothing here moves a severity, a threshold, `calibrated` or an exit code.
 */

/** `norm` covers norms and technical specifications alike. */
export type BasisKind = "experiment" | "norm" | "convention";

export interface RuleBasis {
  readonly basis: BasisKind;
  readonly secondary: BasisKind | null;
  /**
   * Was a controlled reader experiment found? `transferred`: only on a neighbouring case.
   * `none-found` reports our search, not the literature: one may exist. For a rule that follows
   * from a definition the search asked about the fault, not about readers.
   */
  readonly experiment: "found" | "transferred" | "none-found";
  /** What the rule rests on, and how far that carries. */
  readonly label: string;
  /** Where the rule's limit comes from. */
  readonly threshold: string;
  /** At most three. "abstract" in a title: only the abstract was read. */
  readonly sources: readonly { readonly title: string; readonly url: string }[];
}

const CSS_BREAK = "https://www.w3.org/TR/css-break-3/";
const CSS_TEXT = "https://www.w3.org/TR/css-text-4/";
const GPO = "https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf";
const ISO = "https://open-std.org/Jtc1/sc34old/repository/0649.pdf";
const SPELLING = "https://www.rechtschreibrat.com/media/dummy_files/rfdr_amtliches-regelwerk_2024.pdf";
const CHERNOFF = "https://www.tug.org/TUGboat/tb43-1/tb133chernoff-widows.pdf";
const PAGINATION = "https://www.latex-project.org/publications/2018-01-FMi-CI-Journal-28454894_as_submitted.pdf";

export const RULE_BASIS: Readonly<Record<string, RuleBasis>> = Object.freeze({
  "layout/widow": {
    basis: "norm", secondary: "convention", experiment: "none-found",
    label: "Specification: the line count the block's own CSS asks for. The reason behind it is a printing convention; no controlled reader experiment found.",
    threshold: "The block's CSS value; no source found shows that the default of 2 is best.",
    sources: [
      { title: "CSS Fragmentation 3, §4.4", url: CSS_BREAK },
      { title: "GPO Style Manual, rule 2.6", url: GPO },
      { title: "Mittelbach 2018", url: "https://tug.org/TUGboat/tb39-3/tb123mitt-widows.pdf" },
    ],
  },
  "layout/orphan": {
    basis: "norm", secondary: "convention", experiment: "none-found",
    label: "Specification: the line count the block's own CSS asks for. The convention behind it is contested: the U.S. GPO manual permits a paragraph's first line at the page foot. No controlled reader experiment found.",
    threshold: "The block's CSS value; no source found shows that the default of 2 is best.",
    sources: [
      { title: "CSS Fragmentation 3, §4.4", url: CSS_BREAK },
      { title: "GPO Style Manual, rule 2.7", url: GPO },
      { title: "Chernoff 2022", url: CHERNOFF },
    ],
  },
  "layout/unbreakable-block-too-tall": {
    basis: "norm", secondary: null, experiment: "none-found",
    label: "Follows from the CSS specification: a block taller than the page cannot be kept whole. This shows an unmet request, not harm to readers.",
    threshold: "The page height, not a chosen number.",
    sources: [{ title: "CSS Fragmentation 3, §4.4", url: CSS_BREAK }],
  },
  "layout/heading-at-page-bottom": {
    basis: "convention", secondary: null, experiment: "none-found",
    label: "Typographic convention, built into LaTeX's headings. No controlled reader experiment found for headings at the page foot.",
    threshold: "Two heading line heights are breaklint's choice. LaTeX normally keeps two text lines, another measure.",
    sources: [
      { title: "LaTeX kernel, ltsect", url: "https://raw.githubusercontent.com/latex3/latex2e/develop/base/ltsect.dtx" },
      { title: "Butterick", url: "https://practicaltypography.com/headings.html" },
    ],
  },
  "layout/half-empty-page": {
    basis: "norm", secondary: "convention", experiment: "none-found",
    label: "Recommendation in CSS to fill pages about equally, without a number. No controlled reader experiment found.",
    threshold: "Both limits are breaklint's choice; no source found gives one.",
    sources: [
      { title: "CSS Fragmentation 3, §4.5", url: CSS_BREAK },
      { title: "GPO Style Manual, rule 2.7", url: GPO },
    ],
  },
  "layout/orphaned-continuation-page": {
    basis: "convention", secondary: "norm", experiment: "none-found",
    label: "Typographic convention, derived from evenly filled pages; no source found names this case. No controlled reader experiment found.",
    threshold: "The limit is breaklint's choice; no source found gives one.",
    sources: [
      { title: "CSS Fragmentation 3, §4.5", url: CSS_BREAK },
      { title: "Mittelbach 2018", url: PAGINATION },
    ],
  },
  "layout/hyphen-across-page": {
    basis: "convention", secondary: "norm", experiment: "none-found",
    label: "Typographic convention. The CSS Text 4 draft lets authors forbid it and allows it by default. No controlled reader experiment found.",
    threshold: "Zero is breaklint's choice; CSS and TeX permit the case.",
    sources: [
      { title: "CSS Text 4, §6.3.5", url: CSS_TEXT },
      { title: "LaTeX kernel, ltplain", url: "https://raw.githubusercontent.com/latex3/latex2e/develop/base/ltplain.dtx" },
      { title: "Chernoff 2022", url: CHERNOFF },
    ],
  },
  "svg/text-overflows-viewport": {
    basis: "norm", secondary: null, experiment: "none-found",
    label: "Follows from the SVG specification: where the viewport clips, text outside it is not drawn.",
    threshold: "0 px follows from that definition.",
    sources: [{ title: "SVG 2, §3.11", url: "https://www.w3.org/TR/SVG2/render.html" }],
  },
  "type/spaced-hyphen": {
    basis: "norm", secondary: "convention", experiment: "none-found",
    label: "German: the official spelling rules keep hyphen (§81) and dash (§77) apart. English: typographic convention. No controlled reader experiment found.",
    threshold: "Zero follows from the rules for German, mathematics and similar uses aside; for English it is breaklint's choice.",
    sources: [
      { title: "Amtliches Regelwerk 2024, §77 and §81", url: SPELLING },
      { title: "GPO Style Manual, rule 8.64", url: GPO },
      { title: "Butterick", url: "https://practicaltypography.com/hyphens-and-dashes.html" },
    ],
  },
  "type/straight-quotes": {
    basis: "convention", secondary: null, experiment: "none-found",
    label: "Typographic convention. No official rule against straight quotes found, and no controlled reader experiment found.",
    threshold: "Zero is breaklint's choice.",
    sources: [
      { title: "Butterick", url: "https://practicaltypography.com/straight-and-curly-quotes.html" },
      { title: "Amtliches Regelwerk 2024, §79 and §80 (use, not shape)", url: SPELLING },
    ],
  },
  "type/short-last-line": {
    basis: "convention", secondary: "norm", experiment: "none-found",
    label: "Typographic convention; the CSS Text 4 draft names the case without a number. No controlled reader experiment found.",
    threshold: "15 % of the line width matches published practice (Verna 2026). The extra 2 em condition is breaklint's choice; Verna argues against absolute widths.",
    sources: [
      { title: "Verna 2026", url: "https://tug.org/TUGboat/tb47-2/tb146verna-lastline.pdf" },
      { title: "CSS Text 4, §5.4", url: CSS_TEXT },
    ],
  },
  "type/excessive-word-spacing": {
    basis: "experiment", secondary: "convention", experiment: "found",
    label: "Experiment: loosely justified text was read more slowly in several studies; hyphenated justified text was not in another. The limit of 3 is breaklint's choice.",
    threshold: "No experiment found varied the gap width, so none gives a limit.",
    sources: [
      { title: "Trollip & Sales 1986 (abstract)", url: "https://doi.org/10.1177/001872088602800204" },
      { title: "Veytsman & Akhmadeeva 2017", url: "https://tug.org/TUGboat/tb38-2/tb119veytsman-justify.pdf" },
      { title: "Akhmadeeva et al. 2016", url: "https://tug.org/TUGboat/tb37-2/tb116akhmadeeva.pdf" },
    ],
  },
  "artifact/local-uri": {
    basis: "norm", secondary: null, experiment: "none-found",
    label: "Follows from the file URI standard: only the machine an address belongs to can be relied on to resolve it. The standard does not forbid such addresses.",
    threshold: "Zero is breaklint's choice, as is treating drive and network paths alike; a local address can be intended.",
    sources: [{ title: "RFC 8089, §3", url: "https://www.rfc-editor.org/rfc/rfc8089.txt" }],
  },
  "figure/caption-separated": {
    basis: "convention", secondary: "experiment", experiment: "transferred",
    label: "Typographic convention. Learning studies, with mixed results, support text close to its picture; none found tested a page break.",
    threshold: "Zero pages apart is breaklint's choice.",
    sources: [
      { title: "ISO/IEC Directives 2 (2004), 6.6.5.4", url: ISO },
      { title: "Schroeder & Cenkci 2018 (abstract)", url: "https://doi.org/10.1007/s10648-018-9435-9" },
      { title: "Beege et al. 2019", url: "https://www.frontiersin.org/articles/10.3389/feduc.2019.00086/full" },
    ],
  },
  "figure/dangling-reference": {
    basis: "norm", secondary: null, experiment: "none-found",
    label: "Follows from the HTML specification: a link to a name that no element carries has no target.",
    threshold: "Zero follows from that definition.",
    sources: [{ title: "HTML Living Standard, §7.4.6.4", url: "https://html.spec.whatwg.org/multipage/browsing-the-web.html" }],
  },
  "layout/table-header-not-repeated": {
    basis: "norm", secondary: "experiment", experiment: "transferred",
    label: "Norm: the ISO/IEC drafting rules (2004 edition) repeat column headings on every page of a table. An experiment on phone screens points the same way; none found tested paper.",
    threshold: "No number. The CSS draft requires repetition only for a header that avoids breaks inside and takes at most a quarter of the page height.",
    sources: [
      { title: "ISO/IEC Directives 2 (2004), 6.6.6.5", url: ISO },
      { title: "CSS Tables 3 draft, §6.2", url: "https://drafts.csswg.org/css-tables-3/" },
      { title: "Tensmeyer et al. 2023 (abstract)", url: "https://doi.org/10.1145/3543507.3583506" },
    ],
  },
  "layout/table-column-drift": {
    basis: "norm", secondary: "convention", experiment: "none-found",
    label: "Follows from the CSS table model: one set of column widths per table. Applying it across pages is breaklint's inference; no controlled reader experiment found.",
    threshold: "2 px is breaklint's choice; no source found gives a tolerance.",
    sources: [
      { title: "CSS 2, §17.5.2.1", url: "https://www.w3.org/TR/CSS2/tables.html" },
      { title: "CSS Fragmentation 3, §5.1", url: CSS_BREAK },
    ],
  },
  "layout/empty-box-fragment": {
    basis: "convention", secondary: null, experiment: "none-found",
    label: "Convention of this project: no written source found names this fault, and CSS defines how such pieces are drawn.",
    threshold: "No numeric limit.",
    sources: [{ title: "CSS Fragmentation 3, §5.4", url: CSS_BREAK }],
  },
});

export function basisFor(ruleId: string): RuleBasis | undefined {
  return Object.hasOwn(RULE_BASIS, ruleId) ? RULE_BASIS[ruleId] : undefined;
}
