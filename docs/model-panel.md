# Model panel

Every rule says `calibrated: false`, and that stays true: no threshold here was fitted against
human judgements on a corpus of real documents. That statement alone does not answer the question
a user has about a warning: when this rule fires on a document like mine, is it usually right?

The model panel is a second, independent reading of breaklint's findings by three language models
from three vendors. It measures how often they agree that a reported finding is a visible defect.
It is evidence about precision on one corpus. It is not ground truth, not a calibration, and not a
promise about your documents.

## Results

<!-- begin generated model panel table -->
Run of 2026-12-20 on the findings of 0.12.0. Corpus: ten print editions of the maintainers' own guides and books, German and English, Paged.js 0.4.3, Chrome 159, 920 pages, plus 30 pairs of probe pages without findings. Judges: OpenAI gpt-6.2-sol, Google gemini-helium-high, Anthropic Claude Opus 5.5; tie-break: Google gemini-4-neon-xhigh, OpenAI gpt-6.3-astra. Gold items answered correctly by the panel majority: 8 of 8. False "yes" on 45 decoys, per judge: 2, 3, 3.

| Rule | Panel | Confirmed / decided | Median impact | Missed on probes |
|---|---|---:|---:|---:|
| [`layout/widow`](rules/layout-widow.md) | supported | 20 / 21 | 2 | 0 |
| [`layout/orphan`](rules/layout-orphan.md) | too few findings to judge | 0 / 1 | – | 1 |
| [`layout/unbreakable-block-too-tall`](rules/layout-unbreakable-block-too-tall.md) | too few findings to judge | 0 / 2 | – | 3 |
| [`layout/heading-at-page-bottom`](rules/layout-heading-at-page-bottom.md) | supported | 25 / 25 | 2 | 2 |
| [`layout/half-empty-page`](rules/layout-half-empty-page.md) | not supported | 12 / 39 (+1 undecided) | 2 | 1 |
| [`layout/orphaned-continuation-page`](rules/layout-orphaned-continuation-page.md) | too few findings to judge | 2 / 2 | 3 | 1 |
| [`layout/hyphen-across-page`](rules/layout-hyphen-across-page.md) | not observed | – | – | 0 |
| [`svg/text-overflows-viewport`](rules/svg-text-overflows-viewport.md) | not observed | – | – | 0 |
| [`type/spaced-hyphen`](rules/type-spaced-hyphen.md) | not observed | – | – | 0 |
| [`type/straight-quotes`](rules/type-straight-quotes.md) | too few findings to judge | 2 / 3 | 1 | 0 |
| [`type/short-last-line`](rules/type-short-last-line.md) | supported | 22 / 23 | 2 | 21 |
| [`type/excessive-word-spacing`](rules/type-excessive-word-spacing.md) | not observed | – | – | 0 |
| [`artifact/local-uri`](rules/artifact-local-uri.md) | not observed | – | – | 0 |
| [`figure/caption-separated`](rules/figure-caption-separated.md) | not observed | – | – | 0 |
| [`figure/dangling-reference`](rules/figure-dangling-reference.md) | not observed | – | – | 0 |
| [`layout/table-header-not-repeated`](rules/layout-table-header-not-repeated.md) | supported | 44 / 44 | 2 | 0 |
| [`layout/table-column-drift`](rules/layout-table-column-drift.md) | supported | 32 / 35 | 2 | 0 |
| [`layout/empty-box-fragment`](rules/layout-empty-box-fragment.md) | supported | 20 / 20 | 2 | 0 |
<!-- end generated model panel table -->

The same numbers appear on each rule page and in `breaklint rules`. All three render from
`src/rules/model-panel.ts`; the unit suite recomputes every interval and verdict from the counts.

## How a verdict is read

- **supported**: at least 10 decided findings and the lower bound of the 95 % Wilson interval of
  the confirmed share is 0.70 or more.
- **mixed**: enough findings, at least half confirmed, but the interval reaches below 0.70.
- **not supported**: fewer than half confirmed.
- **too few findings to judge**: fewer than 10 decided findings.
- **not observed**: the rule reported nothing in the corpus, so the panel had nothing to judge.

Impact is each judge's rating of a confirmed defect: 1 cosmetic, 2 a reader notices, 3 a reader
loses meaning. *Missed on probes* counts defects of the rule's kind that at least two judges saw on
pages where breaklint reported nothing; it is a hint about recall, not a measure of it.

## Method

1. **Items.** Every finding is judged, except two late ones (below) and `layout/half-empty-page`:
   a sample of 40 of its 354, picked by hash. Each becomes one image: the page and, where the defect spans a break, its
   neighbour, with the target outlined. Typographic findings are shown at twice the size.
2. **Blind question.** Each batch asks one plain-language question about one kind of defect. The
   judges never see a rule id, message, severity, threshold or measured value.
3. **Three judges.** Each model answers every item on its own: yes, no or unsure, an impact, and
   whether a fix is worth it. The panel's answer is the majority.
4. **Tie-break.** Where the three split, two further models answer; their votes join the count.
   What is still split is reported as undecided.
5. **Controls.** Gold items, whose answer a person fixed before the run, are mixed in blind. Decoys
   show a finding of one rule under another rule's question; a "yes" there is a false alarm. Probe
   pages without findings ask for any defect from a fixed list.

## What changed because of it

The first round judged findings of 0.11.1 and found three causes of wrong findings, each fixed at
its root in 0.12.0: content Paged.js left beside the page was measured as if printed, `<script>`
text counted as running text, and inline badges were read as short last lines. On the corpus the
three fixes together removed 34 `layout/widow`, 37 `layout/orphan`, 2
`layout/unbreakable-block-too-tall` (on copies), 5 `type/short-last-line` and 3 `type/straight-quotes`
findings; the panel had rejected all but one of these 81 (a short last line it confirmed). They
also added 3 `type/straight-quotes` findings, 2 of them confirmed. The first round also saw a
defect no rule reported, an empty piece of a box carried onto a page, now
`layout/empty-box-fragment`. A second round judged the findings 0.12.0 added. Two later
`layout/unbreakable-block-too-tall` findings, on the printed fragments of those two blocks, were not
judged. The table rules and the new rule were confirmed often enough to run by default.

## Limits

- **One corpus.** Print editions of the maintainers' own guides and books, German and English, Paged.js 0.4.3.
  A rule can behave differently on your layouts.
- **Models are not readers.** They see a raster image. They miss fine typographic detail and can
  share a blind spot; agreement between them is not truth.
- **Precision, not recall.** The panel judges what breaklint reported. Probe pages are few.
- **Not reproducible from this repository.** The corpus is private, so the harness is not shipped;
  this page describes it completely enough to repeat on your own documents.
