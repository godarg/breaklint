# `layout/heading-at-page-bottom`

Maintainer detail moved out of `docs/rules/layout-heading-at-page-bottom.md` when 0.12.0 added the
generated model-panel line and the page went over its 600-word budget. The user page keeps the
threshold, the limits, the calibration state and the remediation.

## What follows a heading (0.13.0)

Two lines of text under a heading, in its own flow, count as what it introduces: two is the initial
value of `orphans`. Lines that share half the height of the lower one count as one, so a superscript is
no second line. Lines beside the heading do not count: counting every line lower on the page lost
stranded headings beside a sidebar, a table cell, a float or a positioned note. Empty and hidden
elements are no content, and footnotes, which lie below every heading, are left out.

## Why the threshold is in line heights (0.12.0 wording before the cut)

The threshold is chosen. Using the heading's own line height rather than a fixed pixel count at
least makes it scale with the typography instead of with the page size.

## Calibration: why the severity is `warn` (moved in 0.12.0)

`calibrated: false` is the honest state, not a defect — but it is also why this rule ships with
the severity it has.
