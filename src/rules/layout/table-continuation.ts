import { sourceTableMatches, tableGridColumns } from "../../source/table-index.ts";
import { defineRule } from "../../core/rule.ts";
import { blockKey } from "../../core/fingerprint.ts";
import type { BlockRecord, Box, Snapshot, TableFragment, TableIndex } from "../../core/types.ts";
import { SNAPSHOT_ROUNDING_PX } from "../../core/enums.ts";
import { judgeTableFragment, pagePlacement, printedTableFragments, tableFragmentEvidence } from "../placement.ts";
import { declined, hasLayoutBox, isNotRendered, layoutOutOfScope, makeFinding, renderedBox, sourceOf, targetEvaluation } from "../shared.ts";

type Table = TableIndex["tables"][number];
const HEADER = "layout/table-header-not-repeated";
const COLUMNS = "layout/table-column-drift";
function visibleHeader(table: Table, fragment: TableFragment): boolean {
  return table.headerRowSids.length > 0 && table.headerRowSids.every(sid => fragment.rows.some(row => row.sid === sid
    && row.cells.length > 0 && row.cells.every(cell => cell.visible && cell.box.width > 0 && cell.box.height > 0)));
}
type FragmentRow = TableFragment["rows"][number];
/** Inclusive grid column span [start, end] of each cell, in authored order. */
function spans(row: Pick<FragmentRow, "cells">): [number, number][] {
  let at = 0;
  return row.cells.map(cell => { const span: [number, number] = [at, at + cell.colSpan - 1]; at += cell.colSpan; return span; });
}
function referenceEdges(lead: TableFragment, headerRows: FragmentRow[], headerSids: string[], columns: number) {
  const left: (number | undefined)[] = new Array(columns).fill(undefined);
  const right: (number | undefined)[] = new Array(columns).fill(undefined);
  const observe = (row: FragmentRow) => {
    if (!row.cells.every(cell => cell.visible && cell.box.width > 0 && cell.box.height > 0)) return;
    for (const [i, [start, end]] of spans(row).entries()) {
      const cell = row.cells[i]!;
      left[start] ??= cell.box.x - lead.box.x;
      right[end] ??= cell.box.x + cell.box.width - lead.box.x;
    }
  };
  for (const row of [...headerRows].reverse()) observe(row);
  for (const row of lead.rows.filter(row => !headerSids.includes(row.sid!))) observe(row);
  return { left, right };
}
function check(snapshot: Snapshot, ctx: Parameters<typeof makeFinding>[0]["ctx"], id: string) {
  const findings = []; const notMeasured = []; const evaluations = [];
  let candidates = 0; let measured = 0;
  const index = snapshot.tableIndex;
  if (!index?.complete) {
    const reason = "env/table-index-unavailable" as const;
    return { findings: [], candidates: 1, measured: 0, notMeasured: [declined({ scope: "document", ruleId: id, reason })],
      evaluations: [targetEvaluation({ ruleId: id, keyType: "generated", nodeKey: "table-inventory", sid: null,
        occurrenceKey: "unaddressable-rest:table-inventory", status: "not-measured", reason })] };
  }
  // Each table fragment is matched to its own collector record. Both come from the same element on
  // the same page and carry the same box (src/measure/snapshot.ts measures both with one `box()`),
  // so the record with the fragment's box is its record. Without one, the record of the page that
  // printed stands in: a copy Paged.js left beside the page (overflow residue) is recorded on the
  // same page as a printed fragment could be, and must not stand in for it — not even as the last
  // resort, which takes a record beside the page only when nothing of the table printed (outside
  // the page: declined, never dropped). No record serves two
  // fragments — two fragments beside one page, nothing of the table printed, once shared one record,
  // and the duplicate evaluation crashed both table rules (exit 3). A fragment left without a record
  // is declined on its own, below.
  const placement = pagePlacement(snapshot);
  const recordsOf = (sid: string) => snapshot.blocks.filter(block => block.sid === sid);
  const sameBox = (a: Box, b: Box) => Math.abs(a.x - b.x) <= SNAPSHOT_ROUNDING_PX && Math.abs(a.y - b.y) <= SNAPSHOT_ROUNDING_PX
    && Math.abs(a.width - b.width) <= SNAPSHOT_ROUNDING_PX && Math.abs(a.height - b.height) <= SNAPSHOT_ROUNDING_PX;
  const matchRecords = (sid: string, fragments: readonly TableFragment[]): (BlockRecord | undefined)[] => {
    const records = recordsOf(sid);
    const used = new Set<BlockRecord>();
    const take = (block: BlockRecord | undefined) => { if (block) used.add(block); return block; };
    // A copy's record never stands in for a printed fragment, not even by its box: two box-less
    // records ({0,0,0,0}) once matched each other.
    const byBox = fragments.map(fragment => take(records.find(block => !used.has(block) && block.page === fragment.page
      && placement.of(block) !== "overflow-residue" && sameBox(block.box, fragment.box))));
    return fragments.map((fragment, at) => byBox[at] ?? take(
      records.find(block => !used.has(block) && block.page === fragment.page && placement.of(block) === "page")
        ?? records.find(block => !used.has(block) && block.page === fragment.page && placement.of(block) !== "overflow-residue")));
  };
  for (const authored of index.tables) {
    // Row membership, the lead fragment and the continuations are read from the fragments that
    // printed: a copy repeats rows printed elsewhere, which declined the whole table as
    // structurally unsupported, and a copy on an earlier page became its first fragment.
    // The chain is every printed fragment that painted (`tableFragmentEvidence`, the paint half of
    // the print witness): the table or a cell of it. Not the table's own `visible`: a
    // display: contents continuation paints its cells and has no visible wrapper, and filtering on
    // the wrapper dropped it — the table then looked complete on one page and came back clean.
    const table = { ...authored, fragments: printedTableFragments(snapshot, authored) };
    const fragments = [...table.fragments].filter(fragment => tableFragmentEvidence(fragment).paint === "painted").sort((a, b) => a.page - b.page);
    const lead = fragments[0];
    if (!fragments.length) {
      const authored = snapshot.blocks.filter(block => block.sid === table.sid);
      const hidden = authored.length > 0 && authored.every(block => isNotRendered(snapshot, block));
      const reason = "env/table-structure-unsupported" as const;
      const target = { ruleId: id, keyType: "generated" as const, nodeKey: `table-inventory:${table.sid}`, sid: table.sid };
      evaluations.push(targetEvaluation({ ...target, status: hidden ? "excluded" : "not-measured",
        countsTowardCoverage: !hidden, reason: hidden ? "rule/target-not-visible" : reason }));
      if (!hidden) { candidates += 1; notMeasured.push(declined({ scope: "block", ruleId: id, reason,
        detail: table.unsupportedSpans ? `a cell uses rowspan="0" or an unusable span` : "no visible rendered table fragment" })); }
      continue;
    }
    const gridColumns = tableGridColumns(table);
    const leadDataRows = lead?.rows.filter(row => !table.headerRowSids.includes(row.sid!)).length ?? 0;
    const firstDataPage = fragments.find(f => f.rows.some(row => !table.headerRowSids.includes(row.sid!)))?.page;
    const leadHeaderRows = lead ? lead.rows.filter(row => table.headerRowSids.includes(row.sid!)) : [];
    // Reference column edges from the first fragment. Observed header edges win (finest header row
    // first); data rows on the first fragment only add edges the header does not observe, e.g. the
    // inner edges under a grouped [2,2] header over [1,1,1,1] data. Nothing is interpolated.
    const refEdges = gridColumns !== null && lead ? referenceEdges(lead, leadHeaderRows, table.headerRowSids, gridColumns) : null;
    // A continued edge without a reference (a grouped header alone on the first page) is not
    // compared; each one is its own declined candidate below. It once declined the whole table, so
    // a real displacement of an edge the header DID show was reported only as a coverage gap.
    const missingEdges = new Set<string>();
    if (id === COLUMNS && refEdges !== null) {
      for (const f of fragments.slice(1)) for (const row of f.rows.filter(row => !table.headerRowSids.includes(row.sid!))) {
        for (const [start, end] of spans(row)) {
          if (refEdges.left[start] === undefined) missingEdges.add(`left-${start}`);
          if (refEdges.right[end] === undefined) missingEdges.add(`right-${end}`);
        }
      }
    }
    const columnTracksUnavailable = id === COLUMNS && refEdges === null;
    const hiddenDataCell = fragments.some(f => f.rows.filter(row => !table.headerRowSids.includes(row.sid!))
      .some(row => row.cells.some(cell => !cell.visible || cell.box.width <= 0 || cell.box.height <= 0)));
    // Header presence and column edges are read against each fragment's own box; a fragment without
    // one (display: contents) gives no geometry to compare, and the table is declined.
    const boxless = fragments.some(f => !hasLayoutBox(f.box));
    // A fragment whose box touches its page while a painted cell of it lies entirely beside the page
    // did not print whole (src/rules/placement.ts, PRINTED WHOLE): Paged.js stopped inside the table
    // and left rows in the overflow column. Measuring its rows would judge rows no reader sees.
    const partlyOff = fragments.some(f => judgeTableFragment(snapshot, f).partlyOff);
    const unsupported = !sourceTableMatches(table) || gridColumns === null || !lead || !table.headerRowSids.length
      || !visibleHeader(table, lead) || columnTracksUnavailable || hiddenDataCell || boxless || partlyOff;
    // The first observed condition behind the decline, for the report (the code stays the same).
    const rowSpanned = (header: boolean) => table.rows.some(row => table.headerRowSids.includes(row.sid ?? "") === header
      && row.cells.some(cell => cell.rowSpan !== 1));
    const unsupportedDetail = !unsupported ? null
      : partlyOff ? "a painted cell of a fragment lies beside its page (not printed)"
      : rowSpanned(true) ? "rowSpan > 1 in thead"
      : rowSpanned(false) ? "rowSpan > 1 in a data row"
      : !sourceTableMatches(table) ? "rendered rows or cells differ from the source (membership, order, text or span)"
      : gridColumns === null ? "rows have unequal column counts (no regular column grid)"
      : !table.headerRowSids.length ? "no header row"
      : !lead || !visibleHeader(table, lead) ? "header row not visible on the first fragment"
      : columnTracksUnavailable ? "no observed reference edge for a continued column on the first fragment"
      : boxless ? "a table fragment has no box of its own (display: contents)"
      : "a data cell is invisible or has an empty box";
    if (!unsupported) {
      for (const edge of [...missingEdges].sort()) {
        candidates += 1;
        const reason = "env/table-structure-unsupported" as const;
        const nodeKey = `table-column-edge:${table.sid}:${edge}`;
        notMeasured.push(declined({ scope: "block", ruleId: id, reason,
          detail: `continued column ${edge.replace("-", " edge ")} has no observed reference edge on the first fragment`,
          target: { keyType: "generated", nodeKey, sid: table.sid } }));
        evaluations.push(targetEvaluation({ ruleId: id, keyType: "generated", nodeKey, sid: table.sid, occurrenceKey: `column-edge:${edge}`,
          status: "not-measured", reason }));
      }
    }
    const records = matchRecords(table.sid, fragments);
    const recordedIndices = new Set(records.flatMap(block => block ? [block.fragmentIndex] : []));
    for (const [at, fragment] of fragments.entries()) {
      const block = records[at];
      // A fragment without a record is addressed by its position; should that collide with the
      // fragment index of a record of the same table, its position also names the occurrence.
      const occurrence = !block && recordedIndices.has(at) ? { occurrenceKey: `table-fragment:${at}` } : {};
      const target = { ruleId: id, keyType: "block" as const, nodeKey: block?.nodeKey ?? `table:${table.sid}:${fragment.page}`,
        sid: table.sid, fragmentIndex: block?.fragmentIndex ?? at, boxScreen: block ? renderedBox(snapshot, block) : fragment.box, ...occurrence };
      candidates += 1;
      const reason = fragment.flowReason || (block ? layoutOutOfScope(block.effectiveStyle) : null)
        || (!block || unsupported ? "env/table-structure-unsupported" as const : null);
      if (reason) {
        const detail = reason !== "env/table-structure-unsupported" ? null
          : unsupportedDetail ?? "no rendered table block on this page";
        notMeasured.push(declined({ scope: "block", ruleId: id, reason, detail, target: { keyType: "block", nodeKey: target.nodeKey, sid: table.sid } }));
        evaluations.push(targetEvaluation({ ...target, status: "not-measured", reason })); continue;
      }
      measured += 1;
      const dataRows = fragment.rows.filter(row => !table.headerRowSids.includes(row.sid!));
      const headPresent = visibleHeader(table, fragment);
      // Local tracks survive page stacking. Compare both edges, never font or wrapper width.
      let maxDelta = 0;
      if (id === COLUMNS) {
        for (const row of dataRows) for (const [i, [start, end]] of spans(row).entries()) {
          const cell = row.cells[i]!;
          // Only observed reference edges are compared; a missing one is a declined candidate above.
          const leftRef = refEdges!.left[start]; const rightRef = refEdges!.right[end];
          if (leftRef !== undefined) maxDelta = Math.max(maxDelta, Math.abs((cell.box.x - fragment.box.x) - leftRef));
          if (rightRef !== undefined) maxDelta = Math.max(maxDelta, Math.abs((cell.box.x + cell.box.width - fragment.box.x) - rightRef));
        }
      }
      const threshold = id === COLUMNS ? Number(ctx.options.maxColumnDriftPx ?? 2) : 0;
      const violated = at > 0 && dataRows.length > 0 && (id === HEADER ? !headPresent : maxDelta > threshold);
      evaluations.push(targetEvaluation({ ...target, status: "measured", violated, measurements: [
        { name: "continuation-fragment", value: at > 0, unit: null, operator: "=", threshold: true },
        { name: "visible-data-rows", value: dataRows.length, unit: "rows", operator: ">", threshold: 0 },
        id === HEADER ? { name: "visible-existing-header", value: headPresent, unit: null, operator: "=", threshold: false }
          : { name: "maximum-column-edge-displacement", value: maxDelta, unit: "CSS px", operator: ">", threshold },
      ], connective: "all" }));
      if (!violated) continue;
      findings.push(makeFinding({ ctx, ruleId: id, severity: "warn", page: fragment.page,
        keyType: "block", key: blockKey(block!), nodeKey: target.nodeKey, sid: table.sid, fragmentIndex: block!.fragmentIndex,
        boxScreen: target.boxScreen, source: sourceOf(snapshot, table.sid), value: id === HEADER ? table.headerRowSids.length : maxDelta,
        threshold, unit: id === HEADER ? "missing header rows" : "CSS px",
        message: id === HEADER
          ? `Table continues on page ${fragment.page} with ${dataRows.length} visible data row(s), but its existing ${table.headerRowSids.length} header row(s), visible on page ${lead!.page}, are absent here.${leadDataRows === 0 ? ` The first fragment on page ${lead!.page} contains only the header; the first data row appears on page ${firstDataPage}. Check keeping the header with that row before considering repeated headers.` : ""} Source row membership and cell content match. This establishes lost column context; pagination cause and author intent are unknown.`
          : `Table continues on page ${fragment.page}; its column edges differ by up to ${maxDelta.toFixed(2)} CSS px from the visible header on page ${lead!.page} (threshold ${threshold} CSS px). Source cell membership and content match. This measures changed tracks; the displacement alone does not establish material reader impact. Compare both pages before trying explicit column widths; cause and author intent are unknown.`,
      }));
    }
  }
  return { findings, candidates, measured, notMeasured, evaluations };
}
const declines = ["env/table-index-unavailable", "env/table-structure-unsupported", "env/multicolumn", "env/vertical-writing", "env/target-outside-page"] as const;
export const tableHeaderNotRepeated = defineRule({ id: HEADER, severity: "warn", proofSource: null, calibrated: false,
  experimental: false, unit: "missing header rows", defaultOptions: {}, declines,
  summary: "An existing visible table header is absent from a measured continuation with data rows.",
  remediation: { advice: "Compare the named header and continuation pages. If the first fragment contains only the header, first try keeping that header with the first data row. Paged.js 0.4.3 does not repeat a table header, and 'display: table-header-group' does not change that in tests; try a Paged.js handler that repeats the existing header. Confirm that every data row remains exactly once, column edges stay aligned and page fill remains acceptable. A whole-table keep is unsuitable when the table cannot fit. This is an untested suggestion, not proof of the break cause.", tested: false },
}, (snapshot, ctx) => check(snapshot, ctx, HEADER));
export const tableColumnDrift = defineRule({ id: COLUMNS, severity: "warn", proofSource: null, calibrated: false,
  experimental: false, unit: "CSS px", defaultOptions: { maxColumnDriftPx: 2 }, declines,
  summary: "Continuation data-cell edges differ from the first visible header's measured column tracks.",
  // One pair per suggestion: tests/fixtures/advice, judged by tests/live/advice-pairs.test.ts.
  remediation: { advice: "The columns of this table have other widths on this page than under its header. Compare the pages first; the difference may be intended. Set one percentage width per column in every row without a 'colspan' cell: 'tr:not(:has(> [colspan])) > :nth-child(2) { width: 40%; }' for the second column. Give each spanning cell the sum of its columns, for example '[colspan=\"4\"] { width: 83%; }'. Do not add 'table-layout: fixed' to a table with 'colspan' cells: the first row on each page then sets the columns, and a subtotal row or a grouped header there made cells print on top of each other in tests, with exit 0. Do not rely on a 'colgroup' or on widths on the header cells alone: Paged.js 0.4.3 repeats neither on later pages, and in tests both increased the drift. Then rerun. The finding also disappears when the table is no longer measured, for example because a row now splits across pages: look for this rule under 'Declined candidates' (JSON: 'documents[].notMeasured'). 'tr { break-inside: avoid; }' keeps rows whole that fit on a page. Check every cell for wrapping and overflow; rows can grow and add pages.", tested: true },
}, (snapshot, ctx) => check(snapshot, ctx, COLUMNS));
