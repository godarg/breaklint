# figure/caption-separated

| | |
|---|---|
| severity | warn (off by default) |
| threshold | page distance between caption and body > `maxPageDistance` (default 0) |
| proof source | — |
| calibrated | **no** |

## What is checked

A `<figure>` whose `<figcaption>` lands on a different page than its body. The body is one
authored `<img>`, root inline `<svg>` or `<table>`, measured on its own, never through the
wrapper box. A responsive figure with several variants is supported when **exactly one** body
renders and every other variant is `display: none`. The warning names both pages; it does not
establish the cause, author intent, or that a keep remedy would fit.

A table body may span pages. Its source row and cell IDs, order, content and spans must match the
printed fragments (`rowSpan === 1`; rows of different lengths are measured), and each page's body
box is the union of its visible cells. The authored caption order decides which body page counts:
the last for a caption after the table, the first for a caption before it.

<!-- begin generated basis: figure/caption-separated -->
**Basis.** Typographic convention. Learning studies, with mixed results, support text close to its picture; none found tested a page break. **Limit.** Zero pages apart is breaklint's choice. **Sources.** [ISO/IEC Directives 2 (2004), 6.6.5.4](https://open-std.org/Jtc1/sc34old/repository/0649.pdf); [Schroeder & Cenkci 2018 (abstract)](https://doi.org/10.1007/s10648-018-9435-9); [Beege et al. 2019](https://www.frontiersin.org/articles/10.3389/feduc.2019.00086/full).
<!-- end generated basis: figure/caption-separated -->

## Declined, not judged

Several rendered bodies or captions, split or repeated images, hidden, clipped, masked or
filtered bodies, unsupported flow, a source mismatch, duplicated or split data rows and
`rowSpan > 1` decline with their reason. An inline SVG needs a visible painted primitive.
Documents with executable scripts are measured only when the runtime DOM is verified unchanged
against the source; any DOM mutation, a `<base>` element or authored paginator attributes make the
figure inventory unavailable. A decline caused by a script names what was observed.

## Calibration

`calibrated: false`. Off in the default profile; `--profile strict` and explicit configuration run
it. A deliberately separated caption can be accepted with design context. For a table, a
whole-table keep is unsuitable when the body cannot fit one page; rerender every fragment and
check rows, columns and caption context after any change.

<!-- begin generated model panel: figure/caption-separated -->
**Model panel** (0.12.0): not observed; no finding in the panel corpus. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: figure/caption-separated -->

## Remediation

<!-- begin generated remediation: figure/caption-separated -->
Inspect the measured body boundary and caption on the named pages. Where both fit on one page, set 'break-inside: avoid' on the figure, or remove an unintended forced break on its caption. For a caption above a table that is longer than a page, set 'break-after: avoid' on the caption. Do not set 'break-before: avoid' on a caption below such a table: in a test Paged.js 0.4.3 then printed rows twice and left a page empty. Deliberate separation can be acceptable, and the rule does not prove the cause of the break.
<!-- end generated remediation: figure/caption-separated -->
