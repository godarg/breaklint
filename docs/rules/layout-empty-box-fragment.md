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

A candidate is a fragment of a box split over pages whose own box paints something: a border side,
a background colour or image, a box shadow or an outline (Snapshot 8 `paint.decoration`). It is
reported when it holds no visible line, its own or a descendant's, and no visible image, SVG,
canvas, video, embedded object, form control or `hr` (`paint.inkElements`), and has a height. A
stub nested in another stub on the same page is excluded (`rule/target-inside-empty-fragment`);
the finding names the outer box. A box that paints nothing leaves nothing visible and is not a
candidate. In a stored snapshot without paint facts, an empty fragment is declined as
`env/block-paint-unavailable`, outside the coverage base; multicolumn and vertical flow are declined as in the other layout
rules.

## Calibration

`calibrated: false`. Built from the panel's finding; its own findings have not yet been judged on
the corpus, which is why it is off by default.

## Remediation

<!-- begin generated remediation: layout/empty-box-fragment -->
A box with a border, background or shadow breaks at a page and one of its fragments holds no line and no image: an empty bar or strip, while its content continues on the other page. Keep the box together with 'break-inside: avoid' on it if it fits on one page, or start it on the next page with 'break-before: page'. Where it must flow, let its first lines stay with it: a label or stamp chained to the first paragraph with 'break-after: avoid' is carried over together with that paragraph, so drop 'break-after: avoid' from the label or stamp.
<!-- end generated remediation: layout/empty-box-fragment -->

## Examples

### Firing case (trigger)

```html
<div style="height: 600px"></div>
<section style="padding: 20px; border-left: 4px solid; background: #eef6ee;">
  <p style="break-after: avoid;">THE RECORD</p>
  <p>The first paragraph does not fit below the label, so all of it moves on.</p>
</section>
```

### Non-firing case (remedied)

```html
<div style="height: 600px"></div>
<section style="padding: 20px; border-left: 4px solid; background: #eef6ee; break-inside: avoid;">
  <p style="break-after: avoid;">THE RECORD</p>
  <p>The first paragraph does not fit below the label, so all of it moves on.</p>
</section>
```
