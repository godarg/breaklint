# `layout/widow`

| | |
|---|---|
| severity | warn |
| threshold | the element's own `widows` value |
| proof source | — |
| calibrated | **no** |

## What is checked

The opening fragment of a block on a page carries fewer lines than the author asked for.

## Why

**`error` is permanently excluded.** CSS Fragmentation Level 3 §4.4 drops the widow/orphan rule when keeping it would leave too few break points. So `lines < widows` does not prove a defect: this version cannot tell a permitted relaxation from an unwarranted one.

At `widows: 6; orphans: 6` a 9-line paragraph with room for 8 lines splits 6+3, a permitted violation: widows+orphans = 12 exceeds the 9 lines, so no conforming split exists. The browser kept `orphans` and relaxed `widows`; `tests/live/fragmentation-levers.test.ts` pins this case.

<!-- begin generated basis: layout/widow -->
**Basis.** Specification: the line count the block's own CSS asks for. The reason behind it is a printing convention; no controlled reader experiment found. **Limit.** The block's CSS value; no source found shows that the default of 2 is best. **Sources.** [CSS Fragmentation 3, §4.4](https://www.w3.org/TR/css-break-3/); [GPO Style Manual, rule 2.6](https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf); [Mittelbach 2018](https://tug.org/TUGboat/tb39-3/tb123mitt-widows.pdf).
<!-- end generated basis: layout/widow -->

## Limits and known false alarms

- Skipped after a forced incoming break ([break cause](../known-limits.md#the-break-cause-of-a-page-boundary))
  and on blocks without a visible text line.
- Only the block's own lines and the run the break split count; a `<section>` is not judged
  by its paragraph's lines, and unrecorded elements (custom elements) are not judged.
- Nested inline layouts (a `<p>` in an `inline-block` span) can miscount lines; see the
  [measurement record](https://github.com/godarg/breaklint/blob/v0.12.1/maintainers/rule-notes/layout-widow.md).

## Model panel

<!-- begin generated model panel: layout/widow -->
**Model panel** (0.12.0): supported; 20 of 21 confirmed (95 % interval 0.77–0.99), median impact 2 of 3. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/widow -->

## Remediation

<!-- begin generated remediation: layout/widow -->
A block fragments across a page break and the fragment OPENING the next page carries fewer lines than the block's own 'widows' value (plus any configured extra lines) asks for. Chromium applies a paragraph's 'widows' and 'orphans' when Paged.js splits it; when the paragraph has too few lines at the break to satisfy both, the browser keeps 'orphans' and relaxes 'widows', as CSS Fragmentation Level 3 permits, so this rule is only a warning. Changing the block's 'widows' moves the threshold with it and is not a fix. For paragraphs, keep the block together with 'break-inside: avoid', force an earlier break with 'break-before: page', or reword/re-space the text. If this occurs inside a table row, keep the row together with 'tr { break-inside: avoid; }'.
<!-- end generated remediation: layout/widow -->

> [!NOTE]
> Chromium applies `widows` when Paged.js splits a paragraph. Paged.js 0.4.3 never reads the
> property, but it cuts every page where the browser's own column fragmentation broke, and the
> browser honours `widows` there: over one geometry, `widows` 1, the initial 2 and 5 split a
> 9-line paragraph 8+1, 7+2 and 4+5. The same test pins those splits. What is
> left to report is a split the browser had to relax.

## Examples

### Firing case (trigger)

```html
<p style="margin-top: 220mm;">
  This paragraph begins near the bottom of the page.<br>
  It continues for another line.<br>
  And leaves a lone third line on the second page.
</p>
```

### Non-firing case (remedied)

```html
<p style="margin-top: 220mm; break-inside: avoid;">
  This paragraph begins near the bottom of the page.<br>
  It continues for another line.<br>
  And moves entirely to the second page rather than leaving a widow.
</p>
```
