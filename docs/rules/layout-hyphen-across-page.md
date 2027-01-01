# `layout/hyphen-across-page`

| | |
|---|---|
| severity | warn |
| threshold | occurrences: 0 permitted |
| proof source | — |
| calibrated | **no** |

## What is checked

A word is split by a hyphen across a page boundary.

## Why

Detected by the paginator's own class. Comparing characters would miss a document with another hyphen glyph and fire on a compound word that ends a line with its own hyphen.

<!-- begin generated basis: layout/hyphen-across-page -->
**Basis.** Typographic convention. The CSS Text 4 draft lets authors forbid it and allows it by default. No controlled reader experiment found. **Limit.** Zero is breaklint's choice; CSS and TeX permit the case. **Sources.** [CSS Text 4, §6.3.5](https://www.w3.org/TR/css-text-4/); [LaTeX kernel, ltplain](https://raw.githubusercontent.com/latex3/latex2e/develop/base/ltplain.dtx); [Chernoff 2022](https://www.tug.org/TUGboat/tb43-1/tb133chernoff-widows.pdf).
<!-- end generated basis: layout/hyphen-across-page -->

## Limits and known false alarms

- Paged.js 0.4.3 sets the class only when both sides of its split are ASCII word characters or
  soft hyphens, so a word split next to `ü` or `ß` is not reported.
- A split inside an inline element (`<em>`, `<a>`, `<span>`) is reported on the block that holds
  it. An author's own `pagedjs_hyphen` class on an element without a cut word is not a finding.
- **Text can be missing here.** Paged.js 0.4.3 cuts one letter too late in a hyphenated word. In 40
  generated German reports with `hyphens: auto`, 57 pages had this finding; 18 of them lost text.

## Model panel

<!-- begin generated model panel: layout/hyphen-across-page -->
**Model panel** (0.12.0): not observed; no finding in the panel corpus. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/hyphen-across-page -->

## Remediation

<!-- begin generated remediation: layout/hyphen-across-page -->
The last text line on a page ends in a hyphen that breaks a word across the page boundary. The rule reads the paginator's own hyphenation class, so it only reports a hyphen Paged.js introduced — a hard hyphen you typed is not reported. Check first that nothing is missing: Paged.js 0.4.3 can drop text at such a break, from a letter to a whole line, so compare the printed text on both sides with the source. Paged.js marks a page split that falls inside a word, and a split right after a soft hyphen counts as one: do not insert soft hyphens ('&shy;') to cure this finding, and do not rely on 'hyphens: manual', under which soft hyphens still break. In justified text 'type/excessive-word-spacing' owns the block-level 'hyphens' setting and where soft hyphens go, so change only the boundary word there: wrap it in '<span style="hyphens: none">' or 'white-space: nowrap', or reword slightly. In a block that is not justified, 'hyphens: none' on the paragraph is the direct fix.

**Precedence.** `hyphens` in justified blocks: [`type/excessive-word-spacing`](type-excessive-word-spacing.md) owns the block-level setting, and this rule defers to it, acting only on the affected word.

**Precedence.** Soft hyphens (`&shy;`) in justified blocks: [`type/excessive-word-spacing`](type-excessive-word-spacing.md) owns where they are inserted, and this rule defers to it, acting only on the affected word.
<!-- end generated remediation: layout/hyphen-across-page -->

## Examples

### Firing case (trigger)

```html
<p style="hyphens: auto;">
  ...text ending page 1 with a hyphenated word...
</p>
```

### Non-firing case (remedied), a block that is not justified

```html
<p style="hyphens: none;">
  ...text wraps whole words cleanly before the page break...
</p>
```

### Non-firing case (remedied), a justified block

```html
<!-- Justified: only the boundary word changes. Other page breaks can still fall inside a
     hyphenated word and lose text -->
<p style="text-align: justify; hyphens: auto;">
  ...text ending page 1 with <span style="hyphens: none">boundaryword</span> and more text...
</p>
```

