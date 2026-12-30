# layout/table-column-drift

This warning compares the left and right edges of continued data cells with the column edges of the first fragment, each relative to its own fragment's origin. Header cells supply the edges, the finest header row before a grouped one; data rows of the first fragment fill only edges the header does not show. An edge never observed is one declined candidate (`env/table-structure-unsupported`); the table's other edges are still compared. The largest displacement is compared with `maxColumnDriftPx` (default 2 CSS px), a chosen tolerance.

The supported tables are those of [the missing-header check](layout-table-header-not-repeated.md): exact row and cell content, `rowSpan === 1`, regular `colspan` rows against an unspanned header row or a matching span layout, a visible initial header and single-column horizontal flow. Split data rows, irregular column spans, missing or unusable boxes, unsupported flow and source mismatch decline. A `rowspan` in the table header declines; the `detail` says `rowSpan > 1 in thead`. Legacy snapshots without the table inventory decline.

Cause and intent remain unknown, and a small difference can remain readable: inspect both page images.

On by default since 0.12.0 at coverage floor 0: declines are listed, never exit 4; strict: floor 1. `calibrated: false`. Repair advice is untested here.

## What the advice rests on

Largest drift in CSS px, generated tables, Paged.js 0.4.3. In the last three, a `colspan` row comes
first on a page:

| change | invoice | parts | plan | totals | subtotals | grouped header |
|---|---|---|---|---|---|---|
| none | 11 | 30 | 18 | 273 | 12 | 12 |
| fixed layout, `nth-child` widths | 0 | 0 | 0 | 489 | declined | 325 |
| advised widths | 0 | 0 | 0 | 0 | 0 | 0 |

"Declined" and 325 printed cells on top of each other. The parts list needed
`tr { break-inside: avoid; }`: without it a row split and the check declined the table. Text wider
than its column still widens it (51 px left in one test).

## Model panel

<!-- begin generated model panel: layout/table-column-drift -->
**Model panel** (0.12.0): supported; 32 of 35 confirmed (95 % interval 0.78–0.97), median impact 2 of 3. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/table-column-drift -->

## Remediation

<!-- begin generated remediation: layout/table-column-drift -->
The columns of this table have other widths on this page than under its header. Compare the pages first; the difference may be intended. To give the pages the same columns, set one percentage width per column on header and data cells, but not in rows with a 'colspan' cell: 'tr:not(:has(> [colspan])) > :nth-child(2) { width: 40%; }' for the second column. Give each spanning cell the sum of its columns, for example '[colspan="4"] { width: 83%; }'. Do not add 'table-layout: fixed' to a table with 'colspan' cells: the first row on each page then sets the columns, and a subtotal row or a grouped header there made cells print on top of each other in tests, with exit 0. Do not rely on a 'colgroup' or on widths on the header cells alone: Paged.js 0.4.3 repeats neither on later pages, and in tests both increased the drift. Then rerun. The finding also disappears when the table is no longer measured, for example because a row now splits across pages: look for this rule under 'Declined candidates' (JSON: 'documents[].notMeasured'). 'tr { break-inside: avoid; }' keeps rows whole that fit on a page. Check every cell for wrapping and overflow; rows can grow and add pages.
<!-- end generated remediation: layout/table-column-drift -->
