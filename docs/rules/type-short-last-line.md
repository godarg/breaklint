# `type/short-last-line`

| | |
|---|---|
| severity | warn |
| threshold | < 15 % of the measure AND < 2 em |
| proof source | — |
| calibrated | **no** |

## What is checked

The closing line of a paragraph is a stub.

## Why

Both conditions must hold. The relative test alone fires on narrow columns where a short last line is unavoidable; the absolute test alone fires on wide measures where a 15 % line is still a good line.

<!-- begin generated basis: type/short-last-line -->
**Basis.** Typographic convention; the CSS Text 4 draft names the case without a number. No controlled reader experiment found. **Limit.** 15 % of the line width matches published practice (Verna 2026). The extra 2 em condition is our choice; Verna argues against absolute widths. **Sources.** [Verna 2026](https://tug.org/TUGboat/tb47-2/tb146verna-lastline.pdf); [CSS Text 4, §5.4](https://www.w3.org/TR/css-text-4/).
<!-- end generated basis: type/short-last-line -->

## Limits and known false alarms

Single-line paragraphs, centred text, and the non-final fragment of a split block are all out of scope.

Only the paragraph's own lines count. An inline-block, inline-flex or similar badge or key cap
joins the line whose glyphs it overlaps by at least half the smaller height; a badge alone on its
line, after a `<br>` or under tight leading, is a line of its own and can be the closing line. The
lines of a block-level descendant are that block's, not the paragraph's.

## Calibration

`calibrated: false`. The threshold has not been fitted to a corpus of real documents with
human-checked truth; no such corpus exists for this project. Every finding says so, and the
report says so in `measurement.calibrated`. That is the honest state, not a defect — but it is
also why this rule ships with the severity it has.

<!-- begin generated model panel: type/short-last-line -->
**Model panel** (0.12.0): supported; 22 of 23 confirmed (95 % interval 0.79–0.99), median impact 2 of 3, 21 missed on probe pages. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: type/short-last-line -->

## Remediation

<!-- begin generated remediation: type/short-last-line -->
The final line of a paragraph is shorter than the uncalibrated threshold (a runt). Insert a non-breaking space ('&nbsp;') between the last two words to prevent a single word from standing alone, or reword the paragraph to balance line lengths.
<!-- end generated remediation: type/short-last-line -->

## Examples

### Firing case (trigger)

```html
<p style="width: 500px; font-size: 20px; font-family: serif;">
  This is the first line of the paragraph which extends across the measure.<br>
  it.
</p>
```

### Non-firing case (remedied)

```html
<p style="width: 500px; font-size: 20px; font-family: serif;">
  This is the first line of the paragraph which extends across the measure and concludes with a balanced final sentence.
</p>
```

