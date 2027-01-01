# `layout/empty-box-fragment`

| | |
|---|---|
| severity | warn |
| threshold | none: a fragment with no line and no image |
| proof source | — |
| calibrated | **no** |

## What is checked

A bordered or shaded box breaks at a page and leaves a fragment without text or image.

## Why

A quotation box breaks at the page end: its bar, background and top padding stay behind while
every line moves on. No other rule sees it: the fragment has no line to judge. Usual
cause: first children chained with `break-after: avoid` (a label kept with the first paragraph).

<!-- begin generated basis: layout/empty-box-fragment -->
**Basis.** Convention of this project: no written source found names this fault, and CSS defines how such pieces are drawn. **Limit.** No numeric limit. **Sources.** [CSS Fragmentation 3, §5.4](https://www.w3.org/TR/css-break-3/).
<!-- end generated basis: layout/empty-box-fragment -->

## What counts

A candidate is a fragment of a split box that paints a border side, background, shadow or outline
of its own and is not `visibility: hidden` or `opacity: 0` (Snapshot 9 `paint.decoration`). It is reported when it has a height and prints nothing: no visible line, its
own or a descendant's, and no other ink (`paint.inkElements`): image, SVG, canvas, video,
object, form control, `hr`, generated content, list marker or a painted descendant box (a chart
bar). Anything with `opacity: 0` prints nothing. A stub inside another stub, or
with the same box, is excluded (`rule/target-inside-empty-fragment`); the finding names the outer
box. Unmeasured lines decline (`env/invalid-measurement`), as do multicolumn and vertical flow;
without paint facts (a stored snapshot) an empty fragment declines as
`env/block-paint-unavailable`, outside the coverage base.

## Calibration

`calibrated: false`. Runs by default at coverage floor 0: declines are listed; exit 4 only if
requested by name with nothing measured.
[Rule notes](https://github.com/godarg/breaklint/blob/v0.13.0/maintainers/rule-notes/layout-empty-box-fragment.md).

<!-- begin generated model panel: layout/empty-box-fragment -->
**Model panel** (0.12.0): supported; 20 of 20 confirmed (95 % interval 0.84–1.00), median impact 2 of 3. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/empty-box-fragment -->

## Remediation

<!-- begin generated remediation: layout/empty-box-fragment -->
A box with a border, background or shadow breaks at a page and one of its fragments holds no line and no image: an empty bar or strip, while its content continues on the other page. Keep the box together with 'break-inside: avoid' on it if it fits on one page, or start it on the next page with 'break-before: page'. Where it must flow, let its first lines stay with it: a label or stamp chained to the first paragraph with 'break-after: avoid' is carried over together with that paragraph, so drop 'break-after: avoid' from the label or stamp.
<!-- end generated remediation: layout/empty-box-fragment -->

## Examples

From `tests/fixtures/empty-box-fragment.html`, asserted live (page 148 × 210 mm, margin 15 mm).

### Firing case (trigger)

```html
<style>
  .record { margin: 28px 0 0; padding: 20px 24px 20px 26px; border-left: 4px solid #3a6; background: #eef6ee; }
  .record p { margin: 0 0 8px; }
  .label, .stamp { font-size: 9px; line-height: 13px; break-after: avoid; }
</style>
<div style="height: 600px"></div>
<section class="record"><p class="label">THE RECORD</p>
  <p class="stamp">metrics.md, read 2026-08-25</p>
  <p>The first paragraph does not fit below label and stamp.</p></section>
```

### Non-firing case (remedied)

```html
<style>
  .record { margin: 28px 0 0; padding: 20px 24px 20px 26px; border-left: 4px solid #3a6; background: #eef6ee; }
  .record p { margin: 0 0 8px; }
  .label, .stamp { font-size: 9px; line-height: 13px; break-after: avoid; }
</style>
<div style="height: 600px"></div>
<section class="record" style="break-inside: avoid"><p class="label">THE RECORD</p>
  <p class="stamp">metrics.md, read 2026-08-25</p>
  <p>The first paragraph does not fit below label and stamp.</p></section>
```
