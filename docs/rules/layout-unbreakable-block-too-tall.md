# `layout/unbreakable-block-too-tall`

| | |
|---|---|
| severity | error |
| threshold | the page content box height |
| proof source | A |
| calibrated | **no** |

## What is checked

A block with `break-inside: avoid` is taller than the page it must fit on. `avoid-column` asks
nothing of pages and is not judged.

## Why

One of two rules that carry `error`. Two measured heights, a structural boundary: a block taller than every page cannot stay unbroken.

<!-- begin generated basis: layout/unbreakable-block-too-tall -->
**Basis.** Follows from the CSS specification: a block taller than the page cannot be kept whole. This shows an unmet request, not harm to readers. **Limit.** The page height, not a chosen number. **Sources.** [CSS Fragmentation 3, §4.4](https://www.w3.org/TR/css-break-3/).
<!-- end generated basis: layout/unbreakable-block-too-tall -->

## Limits and known false alarms

- Multi-column and vertical writing are declined.
- A fixed `height` or `min-height` near or above the page height can end with exit 3
  (`geometry-cross-check-failed`) instead.
- A split block is judged on all of its fragments, joined by source id. Fragments that cannot be
  joined (no source id, as after `--no-source-map`) decline as `env/invalid-measurement` and
  count against coverage.
- A block split into exactly two fragments is reported only if the first fragment alone exceeds
  the page, unless Paged.js had moved it and left a copy beside an earlier page; after such a move,
  and from three fragments on, the sum is reported ([known limits](../known-limits.md)).
- Fragments are found by page structure: one bleeding into the margin counts, content in a
  margin box does not. A copy Paged.js left beside the page is excluded (`rule/overflow-residue`) and not summed. Hidden and
  `display: contents` blocks are outside coverage; a zero-size block that printed visible lines
  is declined.
- A block that fits the page only without its footnotes is declined (`env/footnote-area`).
- A block is judged at its first fragment that printed; hiding only that fragment does not hide
  the block.

## Calibration

`calibrated: false`: the boundary is structural, not fitted.

<!-- begin generated model panel: layout/unbreakable-block-too-tall -->
**Model panel** (0.12.0): too few findings to judge; 0 of 2 confirmed (too few to judge), 3 missed on probe pages. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/unbreakable-block-too-tall -->

## Remediation

<!-- begin generated remediation: layout/unbreakable-block-too-tall -->
A block with 'break-inside: avoid' is taller than the content box of the page it was laid out on, so the paginator could not keep it whole there. Where it had already been split into three or more fragments, or into two after the paginator had left a copy of it beside an earlier page, the reported height is the sum of those fragments, which is the height its content needed. Make the block shorter: split it into smaller sections, or reduce its font size. Removing 'break-inside: avoid' also clears the finding, but only because the rule then has no candidate: the block is exactly as tall as before, and it will still be broken, just without having asked not to be.
<!-- end generated remediation: layout/unbreakable-block-too-tall -->

## Examples

### Firing case (trigger)

```html
<!-- A4 with 20 mm margins: 90 one-line paragraphs need about three pages -->
<div style="break-inside: avoid;">
  <p>Line 1 of the block.</p>
  <!-- … 88 more one-line paragraphs … -->
  <p>Line 90 of the block.</p>
</div>
```

### Non-firing case (remedied)

```html
<!-- Split the content deliberately into sections that each fit a page -->
<div style="break-inside: avoid;">
  <p>Line 1 of the block.</p>
  <!-- … to line 20; four more sections like this one follow … -->
</div>
```
