# `svg/text-overflows-viewport`

| | |
|---|---|
| severity | error |
| threshold | overshoot > 0 px (letters: > 0.5 px) |
| proof source | A |
| calibrated | **no** |

## What is checked

A text element lies outside its SVG's viewport and is not drawn.

## Why

The second rule carrying `error`. Two measured boxes, a structural boundary.

<!-- begin generated basis: svg/text-overflows-viewport -->
**Basis.** Follows from the SVG specification: where the viewport clips, text outside it is not drawn. **Limit.** 0 px follows from that definition. **Sources.** [SVG 2, §3.11](https://www.w3.org/TR/SVG2/render.html).
<!-- end generated basis: svg/text-overflows-viewport -->

## How the boxes are obtained

The collector reads each `<text>`'s `getBBox()` and normalises it through `getScreenCTM()`, taking
**all four** transformed corners. Both primitives are captured before any author script runs.

- **Only painted text is a target.** Text inside `<defs>`, with `visibility: hidden`,
  `opacity: 0`, or with neither fill nor stroke is neither a candidate nor a decline.
- **A nested `<svg>` is its own record.** Its text is compared with what its own viewport and those
  of all SVGs around it leave, as far as they clip.
- **The letters decide, not the font box.** `getBBox()` includes space below the baseline that
  "TOTAL" leaves empty. Where that box leaves the viewport, the glyphs are measured on a canvas in the
  same font, to 0.5 px.

## Limits and fail-closed cases

- With `overflow: visible` the glyphs are painted after all; the rule declines, and the target
  does not count against coverage.
- A `<text>` whose screen box cannot be read declines with `env/svg-ctm-unavailable` and counts
  against coverage.
- Visible stroke, paint servers, text decoration, clip paths, masks, filters and `<use>`
  instances decline with `env/svg-painted-bounds-unsupported`, except a narrow halo case whose
  stroke stays strictly inside the viewport.
- Where one canvas run does not reproduce the label (`<tspan>`, `textLength`, `letter-spacing`), a
  cut at the side is still an error, less the empty space beside the last letter. A cut that may have
  met only empty space above or below the letters declines with `env/svg-painted-bounds-unsupported`.
- Border, padding, rounded clipping or a transformed ancestor on an SVG that clips the text declines
  with `env/svg-viewport-geometry-unsupported`.

The coverage floor is 1: any coverage-relevant decline ends the run with exit 4.

## Calibration

`calibrated: false`. The zero boundary is structural, not a fitted threshold; the maintainers'
[validation architecture](https://github.com/godarg/breaklint/blob/v0.12.1/maintainers/validation/architecture.md)
describes how it is checked.

<!-- begin generated model panel: svg/text-overflows-viewport -->
**Model panel** (0.12.0): not observed; no finding in the panel corpus. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: svg/text-overflows-viewport -->

## Remediation

<!-- begin generated remediation: svg/text-overflows-viewport -->
Text rendered inside an SVG extends outside the SVG viewport bounds and is clipped. Enlarge the 'viewBox', or the 'width' or 'height' of an SVG that has none (with a 'viewBox', enlarging both only scales the drawing), or move the <text> with 'x', 'y' or 'text-anchor'. 'overflow: visible' on every SVG around the text also clears the finding, but it does not move the text: no viewport then clips it, the target becomes non-applicable and this rule stops measuring it. Use that only where the overflow is intended.
<!-- end generated remediation: svg/text-overflows-viewport -->

## Examples

### Firing case (trigger)

```html
<svg viewBox="0 0 100 100" width="100" height="100">
  <!-- Text x=140 extends well beyond the 100px viewBox width -->
  <text x="140" y="50" font-size="14">Clipped Text Outside Viewport</text>
</svg>
```

### Non-firing case (remedied)

```html
<!-- Enlarge viewBox or reposition text so it sits within the viewport -->
<svg viewBox="0 0 300 100" width="300" height="100">
  <text x="20" y="50" font-size="14">Contained Text Inside Viewport</text>
</svg>
```

