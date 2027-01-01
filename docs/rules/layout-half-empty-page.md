# `layout/half-empty-page`

| | |
|---|---|
| severity | warn (experimental, never gates) |
| threshold | `netFill < 0.60` with remaining room, or `topGap > 0.50` |
| proof source | — |
| calibrated | **no** |

## What is checked

Reviews low glyph/visual-band coverage and unusually late starts.
Records `net-fill`, `top-gap`, `bottom-space`, `minimum-recorded-line-height`,
`natural-document-end` and `outgoing-paginator-break` in each measured evaluation.

Low coverage can warn only when the page is not a natural document ending and its bottom space
can fit at least twice the smallest positive line height recorded for a visible boxed block on that
page; without one the guard is unavailable and the finding says so. Bottom space
comes from the recorded vertical fill and content-box height, not the net ratio.
A late start above `maxTopGap` can warn independently, including at document end.

## Why the rule remains experimental

Net fill sums merged glyph/visual bands rather than occupied line boxes, so leading and margins
make a page look emptier than it is: full prose pages measured 0.58–0.72 at `line-height: 1.5` and
0.34–0.36 at 3. Hence off by default.

The two-line-height guard does not prove that a following block could fit or that the gap is
avoidable. The warning never triggers exit 1, even at `--fail-on warn`; coverage requirements can
still end the run with exit 4.

<!-- begin generated basis: layout/half-empty-page -->
**Basis.** Recommendation in CSS to fill pages about equally, without a number. No controlled reader experiment found. **Limit.** Both limits are our choice; no source found gives one. **Sources.** [CSS Fragmentation 3, §4.5](https://www.w3.org/TR/css-break-3/); [GPO Style Manual, rule 2.7](https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf).
<!-- end generated basis: layout/half-empty-page -->

## Accepted cases and explicit nonmeasurements

A natural document ending with low coverage is measured without that warning. A parity blank
page declines with `env/parity-blank-page`. Low coverage at an outgoing forced paginator ending
without a late start declines with `env/forced-break`. A late start remains measurable even when
the ending is forced.

A chapter ending, title page or deliberate empty page needs design context the rule does not
infer from CSS.

## Calibration

`calibrated: false`. Off by default; `--profile strict`, `--only` and configuration run it.

<!-- begin generated model panel: layout/half-empty-page -->
**Model panel** (0.12.0): not supported; 12 of 39 confirmed, 1 undecided (95 % interval 0.19–0.46), median impact 2 of 3, 1 missed on probe pages. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/half-empty-page -->

## Remediation

<!-- begin generated remediation: layout/half-empty-page -->
Inspect the page and its next page. Low glyph/visual-band coverage is not proof of an avoidable gap. Compare the reported bottom space with the actual following image, table or kept block; try a small size, margin or keep change only when that source cause is verified, then rerender both pages. For a late start, inspect leading margins, empty blocks and floats. A forced paginator ending is reported as unmeasured, and a natural document ending is accepted for low coverage; neither establishes author intent.
<!-- end generated remediation: layout/half-empty-page -->

## Examples

### Potential warning

A nonfinal page holds a short paragraph, has room for two recorded line heights, and its paginator
ending is not forced. A source-bound following figure may explain the gap; the low fill ratio
alone does not.

### Accepted low coverage

The final page ends naturally with a short paragraph and no unusually late start. It receives
no low-coverage warning. A full prose page with low net fill but less remaining space than
twice the smallest recorded line height also receives none.

Illustrative cases, not a tested repair pair: the advice ships `tested: false`. Measurement record:
[rule notes](https://github.com/godarg/breaklint/blob/v0.12.1/maintainers/rule-notes/layout-half-empty-page.md).
