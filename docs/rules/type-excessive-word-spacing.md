# `type/excessive-word-spacing`

| | |
|---|---|
| severity | warn |
| threshold | > 3.0× the natural space |
| proof source | — |
| calibrated | **no** |

## What is checked

Word gaps in a justified block are far wider than the natural space.

## Why

The natural space is the block font's advance for one space, plus `letter-spacing`, times the
effective CSS `zoom`, measured with an off-document canvas once the font is loaded, because
justification stretches a rendered space.

A font a canvas cannot reproduce (`font-variation-settings`, `font-size-adjust`, a numeric
`font-stretch`, synthesised caps other than `small-caps`, a font not loaded yet) is measured from
the word gaps on the unjustified last lines of justified blocks with the same font settings: their
median, if all agree within 0.1 px or 3 %; otherwise it declines.

<!-- begin generated basis: type/excessive-word-spacing -->
**Basis.** Experiment: loosely justified text was read more slowly in several studies; hyphenated justified text was not in another. The limit of 3 is breaklint's choice. **Limit.** No experiment found varied the gap width, so none gives a limit. **Sources.** [Trollip & Sales 1986 (abstract)](https://doi.org/10.1177/001872088602800204); [Veytsman & Akhmadeeva 2017](https://tug.org/TUGboat/tb38-2/tb119veytsman-justify.pdf); [Akhmadeeva et al. 2016](https://tug.org/TUGboat/tb37-2/tb116akhmadeeva.pdf).
<!-- end generated basis: type/excessive-word-spacing -->

## Limits and known false alarms

- Blocks with an explicit `word-spacing`, and table cells, are out.
- A block readable neither way declines as `env/invalid-measurement`; more than half of a
  document's justified blocks declined ends with exit 4.
- Right-to-left text is not judged.
- A gap in an inline element of another font or size is measured against the block's natural
  space (monospace in serif read 2.41×). A wrapper is measured on its own text only.
- Hidden blocks and margin-box content are excluded; unrecorded lines decline.
- **Hyphenation can cost text.** Of 40 generated German reports, 14 lost text with
  `hyphens: auto`, 14 with `&shy;` at those positions, 8 with `&shy;` only in words of 12 or more letters,
  none without.

## Model panel

<!-- begin generated model panel: type/excessive-word-spacing -->
**Model panel** (0.12.0): not observed; no finding in the panel corpus. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: type/excessive-word-spacing -->

## Remediation

<!-- begin generated remediation: type/excessive-word-spacing -->
Justified text stretches the word gaps of this block past the uncalibrated threshold. Set the text left aligned ('text-align: left;'): that removes the stretched gaps. A wider text area or other wording only makes them rarer. Hyphenation narrows the gaps too, but Paged.js 0.4.3 can drop text where a page ends inside a hyphenated word — a letter, a word or a whole line — and the run can still end clean. Automatic hyphenation ('hyphens: auto', which needs an HTML 'lang' attribute and a browser dictionary for that language) and soft hyphens ('&shy;') both lost text in tests. With either, compare the printed text at every page break with the source. This rule owns the block-level 'hyphens' setting and the soft hyphens of justified text; 'layout/hyphen-across-page' changes only the word at a page boundary.

**Precedence.** `hyphens` in justified blocks: this rule owns the block-level setting, and [`layout/hyphen-across-page`](layout-hyphen-across-page.md) defers to it, acting only on the affected word.

**Precedence.** Soft hyphens (`&shy;`) in justified blocks: this rule owns where they are inserted, and [`layout/hyphen-across-page`](layout-hyphen-across-page.md) defers to it, acting only on the affected word.
<!-- end generated remediation: type/excessive-word-spacing -->

## Examples

### Firing case (trigger)

```html
<p style="width: 400px; font-size: 16px; text-align: justify; line-height: 1.4;">
  One Two PneumonoultramicroscopicsilicovolcanoconiosisIsAnExtremelyLongUnbrokenWordThatForcesALineBreak after two words.
</p>
```

### Non-firing case (remedied)

```html
<p style="width: 400px; font-size: 16px; text-align: left; line-height: 1.4;">
  One Two PneumonoultramicroscopicsilicovolcanoconiosisIsAnExtremelyLongUnbrokenWordThatForcesALineBreak after two words.
</p>
```

