# layout/table-header-not-repeated

This warning checks a table's existing authored header against its actual printed continuation fragments. It does not invent a header from the first data row. An explicit `thead`, or the initial contiguous all-`th` rows of an older table, supplies the reference. The first visible fragment must contain that header. Each continuation with visible data is checked for the same visible header cells.

The snapshot binds source row/cell identities, order, content and regular column spans (`rowSpan === 1` with uniform total column width per row) to measured cells. Repeated header clones and simple full-width or grouped `colspan` rows are allowed; duplicated or partly split data rows, `rowSpan > 1`, irregular column totals, missing source membership and changed content decline. A `rowspan` in the table header, the common grouped header with a spanning first column, still declines (`detail`: `rowSpan > 1 in thead`). A `rowspan="0"` or an unusable span declines that table alone. Headerless tables decline rather than receive an invented missing-header warning. Table and ancestor multicolumn/vertical flow decline. A missing inventory in a stored snapshot is an explicit nonmeasurement. A wholly hidden authored table is excluded only with an observed hidden block witness.

The finding identifies the continued table, reference page, missing header count, visible data rows and source location when available. It establishes a loss of column labels. It does not prove that the author dislikes this treatment or that a particular CSS declaration caused it. Header and column drift findings may concern the same table; a shared rule ID alone never establishes a shared cause.

When the initial fragment contains only the header, the finding also names that page and the
first data-row page. Check a local header/first-row keep before addressing later repeated
headers. This is measured context, not proof of the break cause.

On in the default profile since 0.12.0, at coverage floor 0: declines are listed; exit 4 only if the rule was requested by name and measured nothing; strict runs it at floor 1. `calibrated: false`; source membership and PDF controls validate the bounded check, not population accuracy. Repair advice is untested.

<!-- begin generated basis: layout/table-header-not-repeated -->
**Basis.** Norm: the ISO/IEC drafting rules (2004 edition) repeat column headings on every page of a table. An experiment on phone screens points the same way; none found tested paper. **Limit.** No number. The CSS draft requires repetition only for a header that avoids breaks inside and takes at most a quarter of the page height. **Sources.** [ISO/IEC Directives 2 (2004), 6.6.6.5](https://open-std.org/Jtc1/sc34old/repository/0649.pdf); [CSS Tables 3 draft, §6.2](https://drafts.csswg.org/css-tables-3/); [Tensmeyer et al. 2023 (abstract)](https://doi.org/10.1145/3543507.3583506).
<!-- end generated basis: layout/table-header-not-repeated -->

## Model panel

<!-- begin generated model panel: layout/table-header-not-repeated -->
**Model panel** (0.12.0): supported; 44 of 44 confirmed (95 % interval 0.92–1.00), median impact 2 of 3. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: layout/table-header-not-repeated -->

## Remediation

<!-- begin generated remediation: layout/table-header-not-repeated -->
Compare the named header and continuation pages. If the first fragment contains only the header, first try keeping that header with the first data row. Paged.js 0.4.3 does not repeat a table header, and 'display: table-header-group' does not change that in tests; try a Paged.js handler that repeats the existing header. Confirm that every data row remains exactly once, column edges stay aligned and page fill remains acceptable. A whole-table keep is unsuitable when the table cannot fit. This is an untested suggestion, not proof of the break cause.
<!-- end generated remediation: layout/table-header-not-repeated -->
