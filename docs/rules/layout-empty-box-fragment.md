# `layout/empty-box-fragment`

| | |
|---|---|
| severity | warn |
| threshold | none: a fragment with no line and no image |
| proof source | — |
| calibrated | **no** |
| default | off; `--profile strict` or `rules: { "layout/empty-box-fragment": true }` runs it |

## What is checked

A bordered or shaded box breaks at a page and leaves a fragment with no text or image in it.

## Why

A blind three-model panel found this on the maintainer's own books and rated it a defect every time: a
quotation box breaks at the page end, and its left bar, background and top padding stay behind
while every line moves to the next page. No other rule sees it, because the fragment has no line
to judge. It usually happens when the box's first children are chained with `break-after: avoid`
(a label and a stamp kept with the first paragraph): the paginator then carries all of them over.

## What counts

A candidate is a fragment of a split box that paints something of its own, a border side, a
background, a shadow or an outline, and is not `visibility: hidden` or `opacity: 0` (Snapshot 8
`paint.decoration`). It is reported when it has a height and prints nothing: no visible line, its
own or a descendant's, and no other ink (`paint.inkElements`): an image, SVG, canvas, video,
object, form control, `hr`, generated content or list marker, or a descendant box that paints
(a chart bar). Anything with `opacity: 0` prints nothing. A stub inside another stub, or
with the same box, is excluded (`rule/target-inside-empty-fragment`); the finding names the outer
box. Unmeasured lines decline it (`env/invalid-measurement`); without
paint facts (a stored snapshot) an empty fragment is declined as `env/block-paint-unavailable`,
outside the coverage base; multicolumn and vertical flow are declined.

## Calibration

`calibrated: false`. Built from the panel's finding; its own findings have not yet been judged on
the corpus, which is why it is off by default.

## Remediation

<!-- begin generated remediation: layout/empty-box-fragment -->
A box with a border, background or shadow breaks at a page and one of its fragments holds no line and no image: an empty bar or strip, while its content continues on the other page. Keep the box together with 'break-inside: avoid' on it if it fits on one page, or start it on the next page with 'break-before: page'. Where it must flow, let its first lines stay with it: a label or stamp chained to the first paragraph with 'break-after: avoid' is carried over together with that paragraph, so drop 'break-after: avoid' from the label or stamp.
<!-- end generated remediation: layout/empty-box-fragment -->

## Examples

Cases `stub` and `remedied` of `tests/fixtures/empty-box-fragment.html`, asserted by the live
suite (page 148 × 210 mm, margin 15 mm).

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
