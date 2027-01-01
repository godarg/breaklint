# `layout/heading-at-page-bottom`

| | |
|---|---|
| severity | warn |
| threshold | 2 of the heading's own line heights |
| proof source | — |
| calibrated | **no** |

## What is checked

A heading is the last thing on a page; what it introduces begins on the next.

## Why

Measured in the heading's own line heights, not pixels, the threshold scales with the typography, not the page size.

<!-- begin generated basis: layout/heading-at-page-bottom -->
**Basis.** Typographic convention, built into LaTeX's headings. No controlled reader experiment found for headings at the page foot. **Limit.** Two heading line heights are breaklint's choice. LaTeX normally keeps two text lines, another measure. **Sources.** [LaTeX kernel, ltsect](https://raw.githubusercontent.com/latex3/latex2e/develop/base/ltsect.dtx); [Butterick](https://practicaltypography.com/headings.html).
<!-- end generated basis: layout/heading-at-page-bottom -->

## Limits and known false alarms

Not reported when a block with content, or two lines of text, follow under it on the same page.
Empty elements do not count, nor do lines of a sidebar, float or positioned note beside it. An empty
fragment of a box whose content continues on the next page (no line, no image; Snapshot 9 paint facts) is no
content either: a heading followed only by one, with no line or image between them, is
reported whatever room remains; its measurement is the empty fragment, not the room. The message names
the paginator's break kind; cause and author intent stay unknown.
The threshold does not prove that the heading must move or that the remedy will fit.

A heading nothing was printed from does not end any page. The hidden in-flow original of a
running heading is recorded as `excluded` (`rule/target-in-margin-box`); a heading the author hid is `excluded`
(`rule/target-not-rendered`); both stay outside the coverage base. A `display: contents` heading
has no box of its own but prints its text; it is placed by its visible line boxes, and so are a
block below it and a zero-size heading whose text prints outside its box. A heading whose recorded lines are all
invisible, with or without a box, is `excluded` (`rule/target-not-visible`); one with no line, or with lines the snapshot
did not record, is declined as `env/invalid-measurement`, and the decline counts against coverage.
Headings inside a margin box are not measured. See [known limits](../known-limits.md).

## Calibration

`calibrated: false`: the threshold is not fitted to labelled real documents; this project has no such corpus. Every
finding says so in `measurement.calibrated`. Record: [rule notes](https://github.com/godarg/breaklint/blob/v0.12.1/maintainers/rule-notes/layout-heading-at-page-bottom.md).

<!-- begin generated model panel: layout/heading-at-page-bottom -->
**Model panel** (0.12.0): supported; 25 of 25 confirmed (95 % interval 0.87–1.00), median impact 2 of 3, 2 missed on probe pages. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/heading-at-page-bottom -->

## Remediation

<!-- begin generated remediation: layout/heading-at-page-bottom -->
A heading sits at the bottom of the page with less room than the uncalibrated threshold following it, or with only an empty fragment of the next box below it. Add 'break-after: avoid;' to the heading style rule so it advances with its following content, or insert an explicit 'break-before: page;' before the heading. Where a subheading follows directly, use the page break if the upper heading stays behind: Paged.js 0.4.3 can move the subheading alone. If only an empty fragment follows, also keep that box together with 'break-inside: avoid'.
<!-- end generated remediation: layout/heading-at-page-bottom -->

## Examples

### Firing case (trigger)

```html
<div style="height: 240mm;">Preceding content filling the page.</div>
<h2>Section Title Stranded At Bottom</h2>
<!-- The following paragraph breaks onto page 2 -->
<p>This body text starts on page 2.</p>
```

### Non-firing case (remedied)

```html
<div style="height: 240mm;">Preceding content filling the page.</div>
<h2 style="break-after: avoid;">Section Title Moved With Text</h2>
<p>This body text starts on page 2.</p>
```

