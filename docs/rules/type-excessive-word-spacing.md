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

The threshold is chosen. The natural space it multiplies is the block's own font's advance for one
space, plus its `letter-spacing`, times its effective CSS `zoom`, measured with an off-document
canvas once the font is loaded. A rendered space cannot serve: justification stretches it, and at a
line end it collapses.

A font a canvas cannot reproduce (`font-variation-settings`, `font-size-adjust`, a numeric
`font-stretch`, synthesised caps other than `small-caps`, a font not loaded yet) is measured from
the word gaps on the unjustified last lines of justified blocks with the same font settings: their
median, if all agree within 0.1 px or 3 %. Otherwise the block is declined.

## Limits and known false alarms

- Blocks with an explicit `word-spacing`, and table cells, are out.
- A block whose natural space can be read neither way is declined as `env/invalid-measurement`.
  Where more than half of a document's justified blocks are declined, the run ends with exit 4.
- Right-to-left text is not judged.
- A gap set in an inline element in another font or size is measured against the block's natural
  space (a monospace `<span>` in a serif paragraph read 2.41×).
- A wrapper is measured on its own text only.
- Hidden blocks and margin-box content are excluded; a block whose lines were not recorded is
  declined.
- **Hyphenation can cost text.** Of 40 generated German reports under Paged.js 0.4.3, 14 lost text
  with `hyphens: auto`, 14 with `&shy;` at the same positions, 8 with `&shy;` only in words of 12
  or more letters, none without hyphenation.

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
  One Two PneumonoultramicroscopicsilicovolcanoconiosisIsAnExtremelyLongUnbrokenWordThatForcesALineBreak right after two words so that line one has a massive gap.
</p>
```

### Non-firing case (remedied)

```html
<p style="width: 400px; font-size: 16px; text-align: left; line-height: 1.4;">
  One Two PneumonoultramicroscopicsilicovolcanoconiosisIsAnExtremelyLongUnbrokenWordThatForcesALineBreak right after two words so that line one has a massive gap.
</p>
```

