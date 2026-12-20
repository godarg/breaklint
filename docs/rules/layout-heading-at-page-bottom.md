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

The threshold is chosen; measured in the heading's own line heights, not pixels, it scales with the typography, not the page size.

## Limits and known false alarms

A heading with a measured block under it on the same page is not reported. An empty fragment of a
box whose content continues on the next page (no line, no image; Snapshot 8 paint facts) is not
such a block: a heading followed only by one, with no line or image printed between them, is
reported whatever room remains; its measurement is the empty fragment, not the room. The finding
records the count of following blocks and remaining heading-line heights. Its message names the outgoing
paginator break kind and determination method, while leaving cause and author intent unknown.
Inspect the following page and verified source before applying a keep; the threshold does not
prove that the heading must move or that the suggested remedy will fit.

A heading nothing was printed from does not end any page. The in-flow original of a running
heading, which Paged.js hides with `display: none` while its clones print in the margin boxes, is
recorded as `excluded` (`rule/target-in-margin-box`); a heading the author hid is `excluded`
(`rule/target-not-rendered`); both stay outside the coverage base. A `display: contents` heading
has no box of its own but prints its text; it is placed by its visible line boxes and ends where
its last line does, and a block below it is placed the same way; so is a zero-size heading whose
text prints outside its box. One whose recorded lines are all
invisible is `excluded` (`rule/target-not-visible`); one with no line, or with lines the snapshot
did not record, is declined as `env/invalid-measurement`, and the decline counts against coverage.
Headings inside a margin box are not measured. See [known limits](../known-limits.md).

## Calibration

`calibrated: false`. The threshold has not been fitted to a corpus of real documents with
human-checked truth; no such corpus exists for this project. Every finding says so, and the
report says so in `measurement.calibrated`. Maintainer record:
[rule notes](https://github.com/godarg/breaklint/blob/v0.11.1/maintainers/rule-notes/layout-heading-at-page-bottom.md).

<!-- begin generated model panel: layout/heading-at-page-bottom -->
**Model panel** (0.12.0): supported; 25 of 25 confirmed (95 % interval 0.87–1.00), median impact 2 of 3, 2 missed on probe pages. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/heading-at-page-bottom -->

## Remediation

<!-- begin generated remediation: layout/heading-at-page-bottom -->
A heading sits at the bottom of the page with less room than the uncalibrated threshold following it, or with only an empty fragment of the next box below it. Add 'break-after: avoid;' to the heading style rule so it advances with its following content, or insert an explicit 'break-before: page;' before the heading. If only an empty fragment follows, keep that box together with 'break-inside: avoid' instead.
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
<!-- With break-after: avoid, the heading moves to page 2 with its paragraph -->
<p>This body text starts on page 2.</p>
```

