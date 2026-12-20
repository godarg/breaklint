# `layout/heading-at-page-bottom`

Maintainer detail moved out of `docs/rules/layout-heading-at-page-bottom.md` when 0.12.0 added the
generated model-panel line and the page went over its 600-word budget. The user page keeps the
threshold, the limits, the calibration state and the remediation.

## Why the threshold is in line heights (0.12.0 wording before the cut)

The threshold is chosen. Using the heading's own line height rather than a fixed pixel count at
least makes it scale with the typography instead of with the page size.

## Calibration: why the severity is `warn` (moved in 0.12.0)

`calibrated: false` is the honest state, not a defect — but it is also why this rule ships with
the severity it has.
