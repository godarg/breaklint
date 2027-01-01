# `layout/orphaned-continuation-page`

| | |
|---|---|
| severity | warn |
| threshold | `netFill < 0.50`, on a page whose content ends there: the next page does not open with its text running on |
| proof source | — |
| calibrated | **no** |

## What is checked

A page holds nothing but the tail of a block that began earlier. A page that is neither a parity
blank page nor one Paged.js forced open (both are declined) is reported when all three hold, and
its evaluation in the JSON report records all three:

- `continuation-only` — every block of the page's flow continues a block that began earlier;
- `ends-on-page` — the next page does **not** open with text of that block running on;
- `net-fill` — the page's net fill is below `maxNetFill`.

"Text running on" means a line of the continuing block starts less than one of its line heights
below the top of the next page's content.

## Why

`data-split-from` proves a fragment is a continuation, not a defect.
When a block's text runs on and opens the next page, the page stopped because its next line did
not fit, so it is full whatever its net fill reads. Anything else there means it ended early.

<!-- begin generated basis: layout/orphaned-continuation-page -->
**Basis.** Typographic convention, derived from evenly filled pages; no source found names this case. No controlled reader experiment found. **Limit.** The limit is our choice; no source found gives one. **Sources.** [CSS Fragmentation 3, §4.5](https://www.w3.org/TR/css-break-3/); [Mittelbach 2018](https://www.latex-project.org/publications/2018-01-FMi-CI-Journal-28454894_as_submitted.pdf).
<!-- end generated basis: layout/orphaned-continuation-page -->

## Limits and known false alarms

- Declined after a forced incoming break; see [the break cause](../known-limits.md#the-break-cause-of-a-page-boundary).
- **At a large line height every tail page is reported, however full.** Net fill counts glyph
  boxes, not line boxes: a page filled to its last line reads about 0.51–0.54 at
  `line-height: 2` and 0.34–0.36 at `line-height: 3`, depending on the font.
- The extra window is given for inline SVG only; an inline `<img>`, `<canvas>` or `<video>` on
  the first line keeps the one-line window, which errs toward reporting.
- Elements the collector does not record as blocks (an `inline-block` callout) count as their
  wrapper's running text.

## Calibration

`calibrated: false`: the threshold is not fitted to real documents.

<!-- begin generated model panel: layout/orphaned-continuation-page -->
**Model panel** (0.12.0): too few findings to judge; 2 of 2 confirmed (too few to judge), median impact 3 of 3, 1 missed on probe pages. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/orphaned-continuation-page -->

## Remediation

<!-- begin generated remediation: layout/orphaned-continuation-page -->
A continuation page holds only a tiny trailing fragment of an earlier block. Tighten preceding vertical margins, padding, or line-height on earlier pages to pull the remaining lines back, or insert 'break-before: page' earlier to balance content across pages.
<!-- end generated remediation: layout/orphaned-continuation-page -->

## Examples

### Firing case (trigger)

```html
<!-- Page 2 carries only the last two lines of the paragraph: the next chapter forces a break -->
<style>
  h1 { margin-bottom: 4em; }
  p { line-height: 1.5; }
  .chapter { break-before: page; }
</style>
<h1>Chapter one</h1>
<p>…enough text to fill page 1, and two lines more…</p>
<h1 class="chapter">Chapter two</h1>
```

### Non-firing case (remedied)

```html
<!-- A tighter margin on page 1 pulls those two lines back -->
<style>
  h1 { margin-bottom: 0.5em; }
  p { line-height: 1.5; }
  .chapter { break-before: page; }
</style>
<h1>Chapter one</h1>
<p>…the same text, now ending on page 1…</p>
<h1 class="chapter">Chapter two</h1>
```

Illustrative: the advice ships `tested: false`. The measurement record is
[in the source repository](https://github.com/godarg/breaklint/blob/v0.12.1/maintainers/rule-notes/layout-orphaned-continuation-page.md).
