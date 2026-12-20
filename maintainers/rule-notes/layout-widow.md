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

**`error` is permanently excluded.** CSS Fragmentation Level 3 §4.3 drops the widow/orphan rule when keeping it would leave too few break points. So `lines < widows` does not prove a defect — it may be exactly the relaxation the specification permits, and this version has no way to prove the relaxation was unwarranted.

The earlier justification for the downgrade was itself unmeasured: *in 230 runs no violation occurred*. At `widows: 6; orphans: 6` a 9-line paragraph with room for 8 lines splits 6+3, which **is** a violation — a permitted one, because widows+orphans = 12 exceeds the 9 lines and no conforming split exists. The browser kept `orphans` and relaxed `widows`. A run that fails to produce a case has not shown the case does not exist; this one is now pinned by `tests/live/fragmentation-levers.test.ts`.

## Limits and known false alarms

Skipped after a forced incoming break: the page was opened on purpose, and its first lines are the author's decision. A boundary counts as forced only where the paginator's own break decision forced it: a break declaration, or a change of named page (`page: <name>`) between the element the next page starts with and the one before it. A page is not forced open because a wrapper such as `<main>` continues onto it, nor because its page style changed. See [the break cause](../burden-of-proof.md#the-break-cause-of-a-page-boundary).

A block with no visible text line is skipped: there is no text to strand. Without that, a fragment carrying only a figure was reported as a widow with *0 lines* — found by the corpus cross-check, not by review.

Only the lines of the block's own container count, and only the run of them that the break split.
The collector records a block's lines from every text node beneath it, so a `<section>` or `<div>`
around a paragraph carries the paragraph's line boxes too. Such a wrapper used to be judged by its
own threshold against its paragraph's lines: a paragraph split exactly as it asked was reported as a
widow of the section around it, measured on patched Chromium 141 with Paged.js 0.4.3 and now pinned
by `tests/live/rule-targets.test.ts`. The paragraph is the one judged, and a wrapper only for a
break that splits text of its own:

- A line is the block's own when the collector saw the block's own text on it (`TextLine.ownText`):
  text whose nearest block container is this block. A line shared with a float on each side, the
  block's text between them, is its own although the floats' boxes together span it.
- The run opening the continuation ends at the first line of an in-flow nested block. The lines of
  a float, a positioned box or an inline-block beside the wrapper's text are passed over; they
  neither count nor end the run. Which is which comes from each block's recorded `display`, `float`
  and `position`, never from geometry: a full-line inline-block and a block child look the same.
- The run must continue on the other side. When the fragment before ends on a nested block's line —
  a paragraph ended the page and the wrapper's own text opens the next — the own text is a new run
  and is not reported. The fragments are joined by source id; without one, the continuation is
  judged on its own side, and the evaluation says so (`previous-fragment-closing-lines` is `null`).
- A `display: contents` or inline element is no block container: a line that a block around it
  holds is that block's. Where no recorded block holds its lines — a `display: contents` element
  directly in `<body>` — they belong to a container the snapshot does not record, and the element is
  declined as `env/invalid-measurement`, counted against coverage.

- Only elements the snapshot records are judged: the block-level HTML elements a source map
  addresses (`p`, `div`, `section`, `li`, `td`, ...). A custom element or a
  `<span style="display: block">` is a block container nobody records: its own splits are not
  judged, and its lines are not counted for the block around it either.

Known limits, found by an independent verification and not fixed in this release:

- A recorded block inside an UNRECORDED inline-level box — a `<p>` in a
  `<span style="display: inline-block">` or `inline-flex` — is taken for an in-flow block: its lines
  end the surrounding block's run, which can report a false `layout/orphan` or `layout/widow`
  there. The pass-over above holds for inline-level boxes the snapshot records, not for this case.
- Text in an unrecorded absolutely positioned or floated box (a `<span style="float: right">`)
  counts as the surrounding block's own lines, so the run can be counted longer than the block's
  own line boxes are.
- Lines are grouped by the top edge of their text rectangles, within 0.5 px. An inline `<code>`,
  `<sup>` or badge whose text sits at another height than the rest of its line forms a line of its
  own, and a fragment's line count includes it.

The ground truth these rules were checked against is a probe of the same documents with plain
Paged.js and Range rectangles.

## Calibration

`calibrated: false`. The threshold has not been fitted to a corpus of real documents with
human-checked truth; no such corpus exists for this project. Every finding says so, and the
report says so in `measurement.calibrated`. That is the honest state, not a defect — but it is
also why this rule ships with the severity it has.

## Remediation

<!-- begin generated remediation: layout/widow -->
A block fragments across a page break and the fragment OPENING the next page carries fewer lines than the block's own 'widows' value (plus any configured extra lines) asks for. Chromium applies a paragraph's 'widows' and 'orphans' when Paged.js splits it; when the paragraph has too few lines at the break to satisfy both, the browser keeps 'orphans' and relaxes 'widows', as CSS Fragmentation Level 3 permits, so this rule is only a warning. Changing the block's 'widows' moves the threshold with it and is not a fix. For paragraphs, keep the block together with 'break-inside: avoid', force an earlier break with 'break-before: page', or reword/re-space the text. If this occurs inside a table row, keep the row together with 'tr { break-inside: avoid; }'.
<!-- end generated remediation: layout/widow -->

> [!NOTE]
> Chromium applies `widows` when Paged.js splits a paragraph. Paged.js 0.4.3 never reads the
> property, but it cuts every page where the browser's own column fragmentation broke, and the
> browser honours `widows` there: over one geometry, `widows` 1, the initial 2 and 5 split a
> 9-line paragraph 8+1, 7+2 and 4+5. `tests/live/fragmentation-levers.test.ts` pins those splits
> and goes red when the browser stops producing them. Earlier versions of this page and of the
> advice said the opposite without having asked the browser.
>
> The value is also this rule's threshold, so changing it moves the threshold and is not a fix.
> What is left for this rule to report is a split the browser had to relax.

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


## History moved from the rule page (0.12.0)

- The earlier justification for the warning-only severity was itself unmeasured: *in 230 runs no
  violation occurred*. A run that fails to produce a case has not shown the case does not exist; the
  6+3 split is now pinned by `tests/live/fragmentation-levers.test.ts`.
- Earlier versions of the rule page and of the advice said Chromium ignores `widows` under Paged.js
  without having asked the browser.
