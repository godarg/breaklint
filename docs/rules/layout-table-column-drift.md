# layout/table-column-drift

This warning compares continuation data-cell left and right edges with the column edges observed in the first fragment, relative to each table fragment's own origin. Header cells supply the edges first, the finest header row before a grouped one; data rows of the first fragment fill only edges the header does not show. Nothing is interpolated: an edge never observed is not compared, and each such continued edge is one declined candidate with `env/table-structure-unsupported`; the observed edges of the same table are still compared. Page stacking therefore does not create a displacement. The maximum measured displacement is compared with `maxColumnDriftPx` (default 2 CSS px). This is a chosen warning tolerance, not a calibrated proof threshold.

The supported source/fragment contract is the same as [the missing-header check](layout-table-header-not-repeated.md): exact row/cell membership and content, `rowSpan === 1` with uniform total column width per row (supporting simple regular `colspan` separator/grouped rows against an unspanned header row or matching span layout), a visible initial header and measured single-column horizontal flow. Split data rows, `rowSpan > 1`, irregular or unresolvable column-span tracks, missing or unusable boxes, unsupported flow and source mismatch decline. A `rowspan` in the table header, the common grouped header with a spanning first column, still declines; the decline's `detail` names it as `rowSpan > 1 in thead`. A wrapper's width cannot replace the concrete cell boxes. Legacy snapshots without the table inventory decline.

The warning proves changed measured tracks. Deliberate different continuation widths can be acceptable; cause and intent remain unknown. Inspect both pages before applying fixed widths, and check wrapping, cell overflow and row preservation afterward. Header and drift symptoms on one source table are related targets, not automatically proof of one cause.

A small difference can remain readable; inspect both page images.

On in the default profile since 0.12.0, at coverage floor 0: declines are listed, never exit 4; strict runs it at floor 1. `calibrated: false`; bounded geometry/PDF controls are separate from human evaluation and population calibration. Repair advice is untested here.

## What the advice rests on

Largest drift in CSS px on three generated tables without `colspan` (invoice, parts list, shift
plan), Paged.js 0.4.3:

| change | invoice | parts | plan |
|---|---|---|---|
| none, or `display: table-header-group` | 11 | 30 | 18 |
| `colgroup` with `table-layout: fixed` | 118 | 50 | 158 |
| widths on `th` only, with `table-layout: fixed` | 118 | 50 | 158 |
| widths on `th` and `td`, with `table-layout: fixed` | 0 | 0 | 0 |

The invoice grew from two to three pages.

## Model panel

<!-- begin generated model panel: layout/table-column-drift -->
**Model panel** (0.12.0): supported; 32 of 35 confirmed (95 % interval 0.78–0.97), median impact 2 of 3. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/table-column-drift -->

## Remediation

<!-- begin generated remediation: layout/table-column-drift -->
The columns of this table have other widths on this page than under its header. Compare them on the named pages first; the displacement does not say that the difference was unintended. To give every page the same columns, set one percentage width per column on both the 'th' and the 'td' cells of that column, for example 'th:nth-child(2), td:nth-child(2) { width: 40%; }', and add 'table-layout: fixed'. Do not rely on a 'colgroup' or on widths on the header cells alone: Paged.js 0.4.3 repeats neither on later pages, and in tests both increased the drift. Then rerun and check every cell for wrapping and overflow: fixed widths can make rows taller and add pages.
<!-- end generated remediation: layout/table-column-drift -->
