/**
 * Whether a recorded block was printed on its page, and what a split block's printed chain is.
 *
 * THE MECHANISM, MEASURED. Paged.js lays a page out as a multi-column fragmentainer and moves what
 * lands past the first column onto the next page (`src/measure/fragmentainer.ts`). When it fails to
 * REMOVE what it moved, the element stays in the overflow column as well: a second copy, one column
 * pitch (more than 1000 px) past the page on its inline-end side — to the right in `ltr`, to the
 * LEFT in `rtl` (`PageRecord.direction`) — invisible because the sheet is
 * `overflow: hidden`, and inside the page area, so the collector records it as a fragment of the
 * page it sits on. Measured on breaklint 0.11.1 over 579 findings of ten shipped print documents:
 * 39 findings pointed at such copies — 37 `layout/orphan` and 2 `layout/unbreakable-block-too-tall`
 * errors, all with a page-relative x of 1839 to 2542 px on a 794 px page — and 34 `layout/widow`
 * findings on the PRINTED copies, judged as continuations of the copy beside the page. The same
 * figure printed whole on the following pages; the page it was left beside shows empty space.
 *
 * Three placements, decided from geometry the snapshot already carries — the block's printed box
 * (`renderedBox`) against the outer page box of the page it was recorded on (`PageRecord.pageBox`):
 *   - `page`: the box touches the page box. Everything printed is here, full-bleed blocks included;
 *     a box in the page margin is on the page. A record without a position (no box of its own and
 *     no visible line) is placed here too: nothing can be decided about it, and the rules decline
 *     it themselves (`boxlessDeclined`, `notRenderedEvaluation`).
 *   - `overflow-residue`: the box lies entirely outside the page box AND the element (same `sid`)
 *     has a PRINT WITNESS (below) on a strictly LATER page (`copyWitnessed`). The witness is
 *     what printed; this record is the copy Paged.js left behind. It is excluded from every rule with the reason `rule/overflow-residue` and
 *     removed from the element's fragment chain, so the printed fragments are judged as the chain
 *     they are.
 *   - `outside-page`: entirely outside the page box and no witness on a later page.
 *     Nothing shows it printed anywhere, so nothing is judged on it: a rule's measured candidate becomes `not-measured` with
 *     `env/target-outside-page`, which counts against coverage. It is never dropped — a document
 *     whose content went missing must not come back clean.
 *
 * THE PRINT WITNESS — one predicate (`judgePrint`), used by `pagePlacement` (block records),
 * `printedTableFragments`, `printedFigureBodyFragments`, the table rules' fragment chain and the
 * table body of `figure/caption-separated` (`paintedCellsBox`), so that no two of them can disagree
 * about whether an element printed. A record or fragment is a witness only on POSITIVE evidence of
 * all three, and only when it printed whole (PRINTED WHOLE, below):
 *   1. rendered: not display: none, not a running element's in-flow original;
 *   2. positioned on its page with real geometry: its own box or, without one (display: contents),
 *      the union of its painted descendant boxes — visible line boxes for a block record, painted
 *      cell boxes for a table fragment — touching the page box of a page that recorded one;
 *   3. painted (`paintOf*`): a visible line, painted ink (`BlockRecord.paint`: an image, SVG, rule
 *      or other non-text descendant, or a decoration of its own box), or the browser's own answer
 *      that the element is painted (`BlockRecord.painted`, `TableFragment.visible`, a cell's or a
 *      body's `visible`: checkVisibility with visibility and opacity, an ancestor's opacity
 *      included). `visibility: hidden` without a visible line or ink, and `opacity: 0` on the
 *      element or an ancestor, are unpainted. A block record without `painted` (Snapshot 5–8
 *      written before the field, hand-built snapshots) is UNKNOWN unless a line or ink shows paint.
 *      Deliberately so for a stored Snapshot 5–7: its moved box without text (an image-only figure)
 *      has no witness, its copy is declined and the run can end with exit 4. Taking an on-page
 *      twin of unknown paint for the witness instead would reopen what the paint check closed (a
 *      record at opacity 0 on page 1 making the only visible fragment a copy); the limit is
 *      stated in CHANGELOG.md and docs/known-limits.md.
 * THE ORDER. Paged.js leaves its copy beside the page it moved the element FROM, before the page
 * the element printed on: measured, the copy lies beside page 2 and its printed twins on pages 3
 * and 4, or (a copy between printed fragments) beside page 1 with a printed fragment on page 2. A
 * record beside a page that no witness of its element FOLLOWS is no copy of anything printed: it
 * is the element's lost continuation, and it is declined like content that printed nowhere. A
 * witness on the same page does not count — when Paged.js stops mid-element on the last page, the
 * printed head is on that page and the unprinted tail beside it. The same order decides table
 * fragments, figure body fragments and SVG copies.
 *
 * KNOWN LIMIT: a lost MIDDLE (head printed on page 1, middle beside page 2, tail printed on page 3)
 * has a witness on a later page and is taken for a copy. Geometry cannot tell it from one; telling
 * them apart needs the text of the records compared (docs/known-limits.md).
 *
 * PRINTED WHOLE. A box that touches the page says only that something of it printed. Paged.js can
 * stop INSIDE an element on the last page and leave the rest in the overflow column: one record
 * (or one table fragment) whose box spans the page and the column beside it. So the parts a record
 * or fragment painted are judged one by one (`PrintEvidence.parts`: a block record's visible
 * lines, a table fragment's painted ROWS). One of them beside the page where Paged.js leaves
 * residue — entirely beyond the page box's inline-end edge, level with the page (`besidePage`) —
 * makes it `partlyOff`: no witness, and never measured as printed — a block record is placed
 * `outside-page`, a table with such a fragment is declined by the table rules
 * (`env/table-structure-unsupported`). A line of a block record that lies inside another record
 * entirely beside the same page belongs to that record (a copy or lost content nested in a
 * wrapper), which is placed and judged on its own; it does not make the wrapper partly off. Only a
 * record in the flow, unclipped and not known to paint nothing accounts for lines that way on a
 * Snapshot 8: a positioned or clipped record's own text is marked in the lines around it, a foreign
 * off-canvas panel beside the page excused the lost line of a paragraph straddling the edge under
 * it, and so did an empty or hidden box that holds no line (re-audit seven). Nor
 * does a line inside an SVG copy beside the page (an inline chart whose twin printed later), nor —
 * for any record but a table cell — a line inside a table row that touches the page: a table and
 * the records around it are judged by rows, and text clipped at the page edge is its cell's loss.
 * Nor does a line whose text sits under a positioned element (`TextLine.outOfFlow`) or lies outside
 * an element that clips it (`TextLine.clipped`, AUTHOR CLIPPING below), nor — when the
 * record's element has a witness on a strictly later page — any line outside the page box: the
 * copy of content without a record of its own (an inline SVG, a custom element), THE ORDER again.
 * A table fragment's rows are not excused that way: the table rules measure every row of it; a row
 * whose right-hand cells are clipped at the page edge has its other cells on the page and printed.
 * A part outside the page box in any other direction (an image-replacement heading's line at
 * -9999 px, a visually-hidden label at left: -10000px, which in `rtl` lie to the right) or of zero
 * size is not one: Paged.js puts nothing there, and taking it for lost content declined ordinary
 * documents. Nor is a line entirely to one side of its own record's box (`overlapsColumns`): a
 * record Paged.js fragmented into the overflow column has a box spanning that column, while an
 * `rtl` element's image-replacement line on an `ltr` page lies past the element's inline-start
 * edge, on the overflow column's side, far outside its box (precision hunt, 2026-12-21).
 *
 * LOST CONTENT (`PagePlacement.lost`). An `outside-page` record is declined rule by rule, and a
 * coverage floor of 0.5 absorbed eight paragraphs missing from a one-page PDF. So every record that
 * printed nowhere — in the flow (not absolutely or fixed positioned, no such ancestor:
 * `BlockRecord.outOfFlowAncestor`), not clipped by its author (`BlockRecord.clipped`), with ink (a
 * visible line, an ink element or a decoration: an empty box is no content), and either
 * `partlyOff` or entirely beyond its page box's inline-end edge, level with the page — is also
 * listed here, and the engine ends the run with exit 4 (`env/content-not-printed`), whatever the
 * floors say. That covers residue Paged.js stopped on and the columns of a table wider than the
 * page, clipped at its edge. Content moved to the inline-start side, above or below the page was
 * moved there on purpose and is not listed. A record lies in the overflow column when any part of
 * it beside the page does; `clipped` when every such part lies within one column gap of the edge.
 *
 * Only a snapshot that records where its author put things (`recordsAuthorPlacement`: Snapshot 8)
 * lists anything. A stored Snapshot 5–7 cannot tell a static paragraph inside an absolutely
 * positioned panel, or a card its author clipped, from content Paged.js lost; claimed lost, such a
 * paragraph ended a run with exit 4 where 0.11.1 was clean (sixth audit round). Its off-page
 * records are still declined rule by rule; the document-level gate stays silent on it.
 *
 * AUTHOR CLIPPING. An element whose overflow is anything but visible, or that has a clip-path, a
 * clip or paint containment, clips its content to its clip region. What lies entirely outside the
 * clip region of such an element inside the page's content area — a carousel card beyond the right
 * edge of an `overflow: hidden` track, or outside a `clip-path: inset()` window — is not painted
 * because its author clipped it, wherever it lies; the collector records it (`TextLine.clipped`,
 * `BlockRecord.clipped`, `SvgRecord.clipped`, Snapshot 8). The region is measured, not the box
 * (src/measure/snapshot.ts, re-audit seven): overflow clips each axis on its own (overflow-y: clip
 * leaves a paragraph beyond the page's right edge lost, not clipped); inset(), a box keyword, a
 * rectangular polygon() and clip: rect() clip to their window (the track's whole box took a card
 * outside the window for lost content); overflow and clip spare an absolutely or fixed positioned
 * element whose containing block lies above the clipping element (an escaped note beside the page
 * stays declined, not excluded). A clip-path the collector cannot compute (circle(), another
 * polygon(), url(), a transformed element) clips everything under it: nothing there is claimed lost.
 * Paged.js's overflow column is clipped by the sheet, outside the content area, and a clipping
 * element Paged.js fragmented into the column has a box spanning both columns (measured on Paged.js
 * 0.4.3: no residue record of the live fixtures is marked), so residue is never taken for clipped.
 * Taking a clipped card for lost content ended an ordinary dashboard with exit 4 (sixth audit round).
 *
 * POSITIONED OFF THE PAGE. An `outside-page` target that lies entirely outside its page box, out of
 * the flow — absolutely or fixed positioned, or under such an ancestor (`outOfFlowAncestor`); an
 * SVG whose root or ancestor is (`SvgRecord.outOfFlowAncestor`) or, on a snapshot without that
 * fact, inside such a record that holds its viewport — and not beside the page on its inline-end
 * side, where Paged.js leaves what it did not print, was moved there by its author: a screen-reader
 * data table or a screen-only chart copy at `left: -10000px`, in a 1 px visually-hidden wrapper
 * too. So, on any side, was a target its author clipped (`clipped`, AUTHOR CLIPPING), and an SVG
 * whose own record says its root or an ancestor is out of the flow (`SvgRecord.outOfFlowAncestor`):
 * a screen-only chart copy off the canvas to the right declined the SVG rule below its 1.0 floor
 * (re-audit seven). So, on any side, was an out-of-flow block whose in-flow anchor
 * (`BlockRecord.inFlowAnchor`: the record it hangs from, or the page's content area) printed whole
 * on its page: Paged.js leaves positioned content in its overflow column only with the in-flow
 * content it hangs from (a popover beside a printed card, hunt nine). Nothing printable is missing,
 * so `settlePlacement` excludes it (`rule/target-positioned-off-page`, outside coverage) instead of
 * declining it: declined, five such tables put a gating rule below its coverage floor and a clean
 * document ended with exit 4. Any other out-of-flow target beside the page on its inline-end side
 * stays declined.
 *
 * Unknown is never a witness. Where the evidence is missing or ambiguous — paint unknown, no
 * geometry, no page box, or two sources about one element that disagree (a table's block records
 * and its table fragments: when both exist, both must show a witness on the same page) — nothing is a copy: every
 * record stays a candidate and an off-page one is declined (`env/target-outside-page`, or the
 * table and figure rules' own `env/table-structure-unsupported` / `env/figure-body-unsupported`).
 * The direction is fixed: missing evidence costs coverage, never a clean run.
 *
 * "The same source element" is the record's source id or, without one (`--no-source-map`, content a
 * script built), the collector's own fragment identity, which the record's node key carries
 * (`bl:<identity>:<n>`; the identity is the paginator's `data-ref`, which a copy keeps). A record
 * with neither is its own element: its chain is the collector's `fragmentIndex`/`fragmentCount`.
 *
 * A page without a recorded page box (a snapshot written before the field existed) places every
 * block on the page: nothing can be decided, so nothing changes.
 *
 * Computed once per snapshot and shared by the engine and the rules that walk fragment chains.
 */

import { SNAPSHOT_ROUNDING_PX } from "../core/enums.ts";
import type { Rule, RuleResult } from "../core/rule.ts";
import type { BlockRecord, Box, FigureBodyFragment, NotMeasured, Snapshot, SvgRecord, TableFragment, TargetEvaluation } from "../core/types.ts";
import { hasLayoutBox, linesOfBlock, renderedBox } from "./shared.ts";

export type Placement = "page" | "overflow-residue" | "outside-page";

/**
 * How far past the page box's inline-end edge Paged.js's overflow column starts at the least: its
 * column gap is `margin-left + margin-right + bleed + 1000px` (src/measure/fragmentainer.ts). Only
 * used to say WHERE lost content lies; whether it is lost does not depend on it.
 */
export const OVERFLOW_COLUMN_MIN_GAP_PX = 1000;

/** One record of content that printed nowhere (`PagePlacement.lost`). */
export interface LostContent {
  block: BlockRecord;
  /**
   * `overflow-column`: it did not print whole, or lies at least one column gap past the page's
   * inline-end edge, where Paged.js leaves what it did not place. `clipped`: it lies just past that
   * edge, inside the gap — a column of a table or a box wider than the page, cut off by the sheet.
   */
  where: "overflow-column" | "clipped";
}

export interface PagePlacement {
  /** The placement of a block record of this snapshot; `page` for one it has not seen. */
  of(block: Pick<BlockRecord, "nodeKey">): Placement;
  /** The placement of the block record with this node key, or null when no block has it. */
  byNodeKey(nodeKey: string): Placement | null;
  /**
   * How many records of the source element of the block with this node key lie on a page. For a
   * record whose element cannot be told (no source id, no collector identity), the collector's own
   * `fragmentCount` when the record is on the page, 0 when it is not.
   */
  printedFragments(nodeKey: string): number;
  /**
   * The record a source-level fact about this record's element belongs to (a text run, a
   * reference, a caption): the record itself, unless it is overflow residue — then the first
   * printed record of the same element.
   */
  printedRecord(nodeKey: string): string;
  /**
   * The position of a record in its element's PRINTED chain: its rank among the records of its
   * element that lie on a page, and how many there are. A record whose element has no residue, an
   * off-page record, a record whose element cannot be told, and one whose element does not account
   * for exactly `fragmentCount` records keep the collector's own `fragmentIndex` and `fragmentCount`.
   */
  chain(block: BlockRecord): { index: number; count: number };
  /** Every block record placed off the page, in snapshot order. */
  readonly offPage: readonly BlockRecord[];
  /**
   * The CONTENT THAT PRINTED NOWHERE, in snapshot order (LOST CONTENT, header): every `outside-page`
   * record that sits in the flow, paints, and either did not print whole (`partlyOff`) or lies
   * entirely beyond its page box's inline-end edge, level with the page — residue Paged.js stopped
   * on, or a column of a table wider than the page, clipped at its edge. The engine turns any of
   * them into a document-level decline (`env/content-not-printed`) that ends the run with exit 4,
   * whatever the per-rule coverage floors say.
   */
  readonly lost: readonly LostContent[];
  /**
   * The placement of an evaluation or finding target, and how many printed records its element has:
   * a block record by its node key, an SVG by the node key its `svg-text` targets carry. An SVG
   * beside the page is a copy when one of its text source ids is in an SVG on a page. Null for any
   * other target (a page, a resource, generated content). `positioned` marks an `outside-page`
   * target its author moved off the page (POSITIONED OFF THE PAGE, header), `clipped` one of those
   * its author clipped (AUTHOR CLIPPING).
   */
  target(keyType: string, nodeKey: string): { placement: Placement; printed: number; positioned?: true; clipped?: true } | null;
}

/** Whether `inner` lies within `outer` (edges included). */
function contains(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/**
 * Whether `part` shares any of the horizontal extent of `outer` (1 px tolerance). A record Paged.js
 * fragmented between the page and its overflow column has a box spanning both — the browser's
 * bounding box of all its column fragments — so a line of it left beside the page lies within it
 * (measured on Paged.js 0.4.3: every residue line of every live fixture). A line entirely to one
 * side of its own record's box was moved there by the author (`text-indent: -9999px` in an `rtl`
 * element pushes it past the inline-START edge of the element, which on an `ltr` page is the side
 * where the overflow column lies).
 */
function overlapsColumns(outer: Box, part: Box): boolean {
  return part.x <= outer.x + outer.width + 1 && part.x + part.width >= outer.x - 1;
}

/** Whether two boxes share no point. Touching counts as on the page: only clear separation is off. */
function disjoint(box: Box, page: Box): boolean {
  return box.x > page.x + page.width || box.x + box.width < page.x ||
    box.y > page.y + page.height || box.y + box.height < page.y;
}

/**
 * A recorded page box with the inline direction of its fragmentainer (`PageRecord.direction`). A
 * plain `Box` (a snapshot written before the field, a hand-built map) is read as `ltr`.
 */
export type PageFrame = Box & { direction?: "ltr" | "rtl" };

/**
 * Whether a part a record or fragment painted lies where Paged.js leaves what it did not print: in
 * the overflow column, which starts one column pitch past the page on the fragmentainer's
 * INLINE-END side (1000 px and more past the page box's edge, `src/measure/fragmentainer.ts`) and
 * spans the page's own rows. Measured on Paged.js 0.4.3: to the right of the page in `ltr`, to the
 * LEFT of it in `rtl` (lost records at x = -1520, -3313 and -5107 px beside a page box at x = 198).
 * So only a part of positive size, entirely beyond the page box's inline-end edge and level with
 * the page box, is lost beside the page. Text an author moved off the screen on purpose — an
 * image-replacement heading (`text-indent: -9999px`), a visually-hidden label at `left: -10000px`
 * (in `rtl`, as RTLCSS flips it, `right: -10000px`) or `top: -9999px`, a line of zero size — lies
 * on the inline-START side, above or below the page, never in the overflow column: it says nothing
 * about whether the record printed whole.
 */
function besidePage(part: Box, page: PageFrame): boolean {
  const beyondEnd = page.direction === "rtl" ? part.x + part.width < page.x : part.x > page.x + page.width;
  return part.width > 0 && part.height > 0 && beyondEnd &&
    part.y <= page.y + page.height && part.y + part.height >= page.y;
}

/**
 * The source element a record is a fragment of: its source id or, without one, the collector's
 * fragment identity from its node key (`bl:<identity>:<n>`). Null when neither is there.
 */
function elementOf(block: Pick<BlockRecord, "sid" | "nodeKey">): string | null {
  if (block.sid !== null) return `sid\u0000${block.sid}`;
  const identity = /^bl:(.+):\d+$/u.exec(block.nodeKey)?.[1];
  return identity === undefined ? null : `key\u0000${identity}`;
}

/**
 * Recorded page boxes by page number, each with its fragmentainer's direction; a page without one
 * (or with an empty one) is absent.
 */
const PAGE_BOXES = new WeakMap<object, Map<number, PageFrame>>();
function pageBoxesOf(snapshot: Pick<Snapshot, "pages">): Map<number, PageFrame> {
  let pageBoxes = PAGE_BOXES.get(snapshot.pages);
  if (pageBoxes === undefined) {
    pageBoxes = new Map<number, PageFrame>();
    for (const page of snapshot.pages) {
      if (page.pageBox && page.pageBox.width > 0 && page.pageBox.height > 0) {
        pageBoxes.set(page.pageNumber, { ...page.pageBox, direction: page.direction === "rtl" ? "rtl" : "ltr" });
      }
    }
    PAGE_BOXES.set(snapshot.pages, pageBoxes);
  }
  return pageBoxes;
}

/** Positive evidence that something painted, positive evidence that nothing did, or neither. */
export type Paint = "painted" | "unpainted" | "unknown";

/** What one record or fragment shows about its element printing on its page. */
export interface PrintEvidence {
  page: number;
  /** Where it lies: its own box, or the union of its painted descendant boxes; null without one. */
  geometry: Box | null;
  paint: Paint;
  /**
   * What it painted, part by part (PRINTED WHOLE, header): a block record's visible lines that no
   * other record beside the page accounts for, a table fragment's painted cells. Absent: none known.
   */
  parts?: readonly Box[];
}

/** What `judgePrint` decides for one piece of evidence. */
export interface PrintJudgement {
  /** Positively off its page: a position entirely outside a recorded page box. */
  off: boolean;
  /** Touching its page while a part it painted lies beside it, in the overflow column: not printed whole. */
  partlyOff: boolean;
  /** Positively printed: rendered, positioned on a recorded page box, painted, and printed whole. */
  witness: boolean;
}

/**
 * THE print-witness predicate (see the header). Without geometry nothing is decided: neither off
 * nor a witness. Without a page box nothing is off and nothing is a witness.
 */
export function judgePrint(pageBoxes: ReadonlyMap<number, PageFrame>, evidence: PrintEvidence): PrintJudgement {
  const pageBox = pageBoxes.get(evidence.page);
  if (evidence.geometry === null || pageBox === undefined) return { off: false, partlyOff: false, witness: false };
  const off = disjoint(evidence.geometry, pageBox);
  const partlyOff = !off && (evidence.parts ?? []).some((part) => besidePage(part, pageBox));
  return { off, partlyOff, witness: !off && !partlyOff && evidence.paint === "painted" };
}

/**
 * Whether a record or fragment entirely outside page `page` is a copy of something printed: its
 * element has a witness on a STRICTLY LATER page (THE ORDER, header). A witness only on that page or
 * earlier ones makes it the element's lost continuation, not a copy: Paged.js moves what it moves
 * to a later page, and a tail it stopped on beside the last page has its head on that same page.
 */
export function copyWitnessed(page: number, witnessPages: Iterable<number>): boolean {
  for (const witnessPage of witnessPages) if (witnessPage > page) return true;
  return false;
}

/** The union of boxes, or null for none. */
function union(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Where a table fragment's cells painted: the union of its painted cell boxes (`visible`, which is
 * checkVisibility with an ancestor's opacity, and a box of positive area). Null when no cell
 * painted or the fragment is `nonRendered`. The table body `figure/caption-separated` measures, and
 * the position of a table fragment without a box of its own.
 */
export function paintedCellsBox(fragment: TableFragment): Box | null {
  return union(paintedCells(fragment));
}

/** The boxes of a table fragment's painted cells; none for a `nonRendered` fragment. */
function paintedCells(fragment: TableFragment): Box[] {
  return paintedRows(fragment).flat();
}

/** A table fragment's painted cell boxes, row by row (rows without one left out); none for a `nonRendered` fragment. */
function paintedRows(fragment: TableFragment): Box[][] {
  if (fragment.nonRendered === true) return [];
  return fragment.rows.map((row) => row.cells
    .filter((cell) => cell.visible && cell.box.width > 0 && cell.box.height > 0).map((cell) => cell.box))
    .filter((cells) => cells.length > 0);
}

/**
 * A table fragment's evidence: its own box or, for a table without one (`display: contents` lays
 * out its cells but has a zero box at the origin), its painted cells; painted when the table or one
 * of its cells is. A `nonRendered` fragment (display: none) has no position and paints nothing. A
 * zero box at the origin is never a position: it touches the page box of page 1 and of no later
 * page, and judging it decided the same table differently on page 1 and on page 2.
 *
 * Its parts are its ROWS — the union of each row's painted cells — not its cells. Paged.js leaves
 * residue as whole rows in the overflow column; a row of a table wider than the page whose right
 * (inline-end) columns are clipped at the page edge has its other cells on the page. That row
 * printed, and so did the table's other rows: taking a clipped cell for a lost part declined every
 * table rule on a wide data table whose header was really not repeated (seventh audit round). The clipping
 * is reported on its own, by the clipped cells' records (`PagePlacement.lost`).
 */
export function tableFragmentEvidence(fragment: TableFragment): PrintEvidence {
  if (fragment.nonRendered === true) return { page: fragment.page, geometry: null, paint: "unpainted" };
  const cells = paintedCellsBox(fragment);
  return {
    page: fragment.page,
    geometry: hasLayoutBox(fragment.box) ? fragment.box : cells,
    paint: fragment.visible || cells !== null ? "painted" : "unpainted",
    parts: paintedRows(fragment).map((row) => union(row)!),
  };
}

/**
 * The print judgement of one table fragment (`judgePrint` over `tableFragmentEvidence`). The table
 * rules decline a table with a `partlyOff` fragment: a painted cell of it lies beside the page.
 */
export function judgeTableFragment(snapshot: Pick<Snapshot, "pages">, fragment: TableFragment): PrintJudgement {
  return judgePrint(pageBoxesOf(snapshot), tableFragmentEvidence(fragment));
}

/** An image or SVG body fragment's evidence: its own box (a zero box is none), painted when visible. */
function bodyFragmentEvidence(fragment: FigureBodyFragment): PrintEvidence {
  const positioned = fragment.nonRendered !== true && hasLayoutBox(fragment.box);
  return { page: fragment.page, geometry: positioned ? fragment.box : null, paint: fragment.visible ? "painted" : "unpainted" };
}

const VISIBLE_LINE_KEYS = new WeakMap<object, Set<string>>();
/** The node keys of the records with a visible line, indexed once per snapshot. */
function visibleLineKeys(snapshot: Pick<Snapshot, "textLines">): Set<string> {
  let keys = VISIBLE_LINE_KEYS.get(snapshot.textLines);
  if (keys === undefined) {
    keys = new Set(snapshot.textLines.filter((line) => line.visible).map((line) => line.blockKey));
    VISIBLE_LINE_KEYS.set(snapshot.textLines, keys);
  }
  return keys;
}

/**
 * Whether a block record painted. A visible line or painted ink (`paint`) is positive evidence: both
 * are read on the descendants themselves, so a `visibility: hidden` wrapper with a visible image
 * paints, and neither survives `opacity: 0` on the record or an ancestor. Otherwise the browser's
 * own answer (`painted`) decides, `visibility: hidden` or `collapse` being unpainted whatever a
 * hand-built record claims. A record without `painted` is unknown.
 */
function blockPaint(snapshot: Pick<Snapshot, "textLines">, block: BlockRecord): Paint {
  if (visibleLineKeys(snapshot).has(block.nodeKey)) return "painted";
  if (block.paint !== undefined && (block.paint.inkElements > 0 || block.paint.decoration.length > 0)) return "painted";
  const visibility = block.effectiveStyle?.visibility;
  const hidden = visibility === "hidden" || visibility === "collapse";
  if (block.painted === true && !hidden) return "painted";
  return block.painted === false || hidden ? "unpainted" : "unknown";
}

const UNSEEN = new WeakMap<Snapshot, { blocks: Set<string>; svg: Map<string, SvgRecord> }>();
/**
 * Whether a target cannot be seen although its record or its SVG lies on the page. Unknown is not
 * unseen, nor is a running element: it is hidden where it stands and prints in the margin boxes.
 *
 * A block: it painted nothing (`blockPaint`), an ancestor's clip or its own takes all of it away, it is
 * the one-pixel box of a text meant for screen readers, or it shows neither ink nor a line that has a
 * size and lies inside its author's clips. What only a picture of the page could tell stays unknown:
 * transparent or background-coloured text, a filter, a mask, content lying over it.
 *
 * An SVG text is judged on its own box, and whole: the SVG can lie on the page while
 * `overflow: visible` lets the text run off the paper or under the edge of an element around the SVG,
 * which cuts it as the SVG's own viewport did.
 */
function unseenTarget(snapshot: Snapshot, target: TargetEvaluation["targetRef"]): boolean {
  let index = UNSEEN.get(snapshot);
  if (index === undefined) {
    const shownLines = new Set(snapshot.textLines.filter((line) => line.visible && line.clipped !== true && line.box.width > 0 && line.box.height > 0).map((line) => line.blockKey));
    const unseen = (block: BlockRecord): boolean => block.clipped === true || block.clippedAway === true || blockPaint(snapshot, block) === "unpainted" ||
      (hasLayoutBox(block.box) && block.box.width <= 1 && block.box.height <= 1) ||
      (block.paint !== undefined && block.paint.inkElements === 0 && block.paint.decoration.length === 0 && !shownLines.has(block.nodeKey));
    index = {
      blocks: new Set(snapshot.blocks.filter((block) => !(block.marginCopies > 0) && unseen(block)).map((block) => block.nodeKey)),
      svg: new Map(snapshot.svg.map((svg) => [svg.nodeKey, svg])),
    };
    UNSEEN.set(snapshot, index);
  }
  if (target.keyType === "block") return index.blocks.has(target.nodeKey);
  const svg = target.keyType === "svg-text" ? index.svg.get(target.nodeKey) : undefined;
  if (svg === undefined) return false;
  if (svg.clipped === true) return true;
  const text = target.boxScreen;
  if (!text) return false;
  const pageBox = pageBoxesOf(snapshot).get(svg.page);
  const paper = pageBox && { x: pageBox.x - SNAPSHOT_ROUNDING_PX, y: pageBox.y - SNAPSHOT_ROUNDING_PX, width: pageBox.width + 2 * SNAPSHOT_ROUNDING_PX, height: pageBox.height + 2 * SNAPSHOT_ROUNDING_PX };
  return (paper !== undefined && !contains(paper, text)) ||
    svg.texts.some(({ clipped, boxScreen: at }) => clipped === true && at.x === text.x && at.y === text.y && at.width === text.width && at.height === text.height);
}

/**
 * Whether a snapshot records where its author put text and records: Snapshot 8 marks text under a
 * positioned element (`TextLine.outOfFlow`), records under a positioned ancestor
 * (`outOfFlowAncestor`) and what an author's overflow or clip-path cuts off (`clipped`). A Snapshot
 * 5–7 was written before these facts: absent there, they are unknown, not "in flow, unclipped".
 */
export function recordsAuthorPlacement(snapshot: Pick<Snapshot, "schemaVersion">): boolean {
  return snapshot.schemaVersion >= 8;
}

/**
 * Whether a record shows ink: a visible line, an ink element or a decoration of its own box. The
 * browser's word that an empty box is visible (`painted`) is no ink.
 */
function inked(snapshot: Pick<Snapshot, "textLines">, block: BlockRecord): boolean {
  return visibleLineKeys(snapshot).has(block.nodeKey) ||
    (block.paint !== undefined && (block.paint.inkElements > 0 || block.paint.decoration.length > 0));
}

/** Whether a record is absolutely or fixed positioned, or under an ancestor that is. */
function outOfFlowRecord(block: BlockRecord): boolean {
  return block.position === "absolute" || block.position === "fixed" || block.outOfFlowAncestor === true;
}

const OFF_PAGE_BOXES = new WeakMap<Snapshot, Map<number, { nodeKey: string; box: Box }[]>>();
/**
 * The printed boxes of the records entirely outside their page box, by page; indexed once per
 * snapshot. Only records Paged.js can have left there count: on a snapshot that records author
 * placement (`recordsAuthorPlacement`), a record positioned out of the flow or clipped by its
 * author lies where its author put it, and its box accounts for no other record's line — its own
 * text in another record's lines is marked `outOfFlow` or `clipped` there. Counted, a foreign
 * off-canvas panel beside the page excused the lost line of an in-flow paragraph that straddled
 * the page edge under it (sixth audit round).
 */
function offPageBoxes(snapshot: Snapshot): Map<number, { nodeKey: string; box: Box }[]> {
  let byPage = OFF_PAGE_BOXES.get(snapshot);
  if (byPage === undefined) {
    byPage = new Map();
    const pageBoxes = pageBoxesOf(snapshot);
    const authorPlacement = recordsAuthorPlacement(snapshot);
    for (const block of snapshot.blocks) {
      if (authorPlacement && (outOfFlowRecord(block) || block.clipped === true)) continue;
      // A record known to paint nothing — unpainted, or with paint facts and no ink — holds no
      // line: an empty or visibility: hidden block beside the page excused the lost line of a
      // paragraph it did not hold, and neither was claimed lost (re-audit seven).
      if (authorPlacement && (blockPaint(snapshot, block) === "unpainted" || (block.paint !== undefined && !inked(snapshot, block)))) continue;
      const pageBox = pageBoxes.get(block.page);
      const at = renderedBox(snapshot, block);
      if (pageBox === undefined || at === null || !disjoint(at, pageBox)) continue;
      byPage.set(block.page, [...(byPage.get(block.page) ?? []), { nodeKey: block.nodeKey, box: at }]);
    }
    OFF_PAGE_BOXES.set(snapshot, byPage);
  }
  return byPage;
}

const SVG_PLACEMENTS = new WeakMap<Snapshot, Map<string, { placement: Placement; printed: number }>>();
/**
 * The placement of every SVG root, by its node key; computed once per snapshot. An SVG whose
 * viewport (a box of positive size) lies entirely outside its page box is a copy when an SVG on a
 * page of a strictly LATER page shares one of its text source ids (`sourceAddressKey`), and outside
 * the page otherwise. A zero viewport at the origin is no position: it touches the page box of
 * page 1 and of no later page.
 */
function svgPlacements(snapshot: Snapshot): Map<string, { placement: Placement; printed: number }> {
  let byKey = SVG_PLACEMENTS.get(snapshot);
  if (byKey === undefined) {
    const pageBoxes = pageBoxesOf(snapshot);
    const offSvg = new Set<string>();
    for (const svg of snapshot.svg) {
      const pageBox = pageBoxes.get(svg.page);
      if (pageBox && hasLayoutBox(svg.viewportScreen) && disjoint(svg.viewportScreen, pageBox)) offSvg.add(svg.nodeKey);
    }
    const svgTextSids = (svg: Snapshot["svg"][number]) => svg.texts.map((text) => text.sourceAddressKey).filter((sid): sid is string => !!sid);
    byKey = new Map();
    for (const svg of snapshot.svg) {
      if (!offSvg.has(svg.nodeKey)) {
        byKey.set(svg.nodeKey, { placement: "page", printed: 1 });
        continue;
      }
      const sids = new Set(svgTextSids(svg));
      // A witness is positioned on a page that recorded a page box: a 0 x 0 viewport or a page
      // without a box says nothing about where the SVG printed (sixth audit round). An SVG its
      // author clipped (`clipped`) printed nothing and witnesses nothing (re-audit seven).
      const printed = snapshot.svg.filter((other) => !offSvg.has(other.nodeKey) && other.clipped !== true && hasLayoutBox(other.viewportScreen) &&
        pageBoxes.has(other.page) && copyWitnessed(svg.page, [other.page]) &&
        svgTextSids(other).some((sid) => sids.has(sid))).length;
      byKey.set(svg.nodeKey, { placement: printed > 0 ? "overflow-residue" : "outside-page", printed });
    }
    SVG_PLACEMENTS.set(snapshot, byKey);
  }
  return byKey;
}

/** The tags of the records of a table's cells, which report text clipped at the page edge themselves. */
const CELL_TAGS = new Set(["td", "th"]);

const ON_PAGE_ROWS = new WeakMap<Snapshot, Map<number, Box[]>>();
/** The boxes of the table-row records that touch their page box, by page; indexed once per snapshot. */
function onPageRows(snapshot: Snapshot): Map<number, Box[]> {
  let byPage = ON_PAGE_ROWS.get(snapshot);
  if (byPage === undefined) {
    byPage = new Map();
    const pageBoxes = pageBoxesOf(snapshot);
    for (const block of snapshot.blocks) {
      const pageBox = pageBoxes.get(block.page);
      if (block.tag !== "tr" || pageBox === undefined || !hasLayoutBox(block.box) || disjoint(block.box, pageBox)) continue;
      byPage.set(block.page, [...(byPage.get(block.page) ?? []), block.box]);
    }
    ON_PAGE_ROWS.set(snapshot, byPage);
  }
  return byPage;
}

/**
 * A block record's evidence before the later-witness excuse: its printed box, its paint, and its
 * visible in-flow lines as its parts, less those inside another record entirely beside the page or
 * inside an SVG copy beside it (`svgPlacements`: an inline chart whose twin printed later, which
 * the SVG rules settle on their own), and — for any record but a table cell — less those inside a
 * table row that touches the page. A table and the records around it are judged by ROWS, like a
 * table fragment (`tableFragmentEvidence`): a row that touches the page printed, and text of it
 * clipped at the page edge (a right-aligned number in a cell wider than the space left) is lost by
 * its cell's record, not by the table, its body, its row or a wrapper. Judging the table by that
 * text placed a wide table's continuation outside the page and withdrew its true
 * `layout/table-header-not-repeated` and `layout/table-column-drift` findings.
 */
function ownBlockEvidence(snapshot: Snapshot, block: BlockRecord): PrintEvidence {
  const beside = (offPageBoxes(snapshot).get(block.page) ?? []).filter((other) => other.nodeKey !== block.nodeKey).map((other) => other.box);
  const svgPlacement = svgPlacements(snapshot);
  for (const svg of snapshot.svg) {
    if (svg.page === block.page && svgPlacement.get(svg.nodeKey)?.placement === "overflow-residue") beside.push(svg.viewportScreen);
  }
  const rows = CELL_TAGS.has(block.tag) ? [] : onPageRows(snapshot).get(block.page) ?? [];
  const own = hasLayoutBox(block.box) ? block.box : null;
  const parts = linesOfBlock(snapshot, block.nodeKey).filter((line) => line.outOfFlow !== true && line.clipped !== true).map((line) => line.box)
    .filter((part) => !beside.some((other) => !disjoint(part, other)) && !rows.some((row) => contains(row, part)) &&
      (own === null || overlapsColumns(own, part)));
  return { page: block.page, geometry: renderedBox(snapshot, block), paint: blockPaint(snapshot, block), parts };
}

const OWN_WITNESS_PAGES = new WeakMap<Snapshot, Map<string, number[]>>();
/**
 * The pages on which each element has a witness judged on ALL its parts (`ownBlockEvidence`, no
 * later-witness excuse); indexed once per snapshot.
 */
function ownWitnessPages(snapshot: Snapshot): Map<string, number[]> {
  let byElement = OWN_WITNESS_PAGES.get(snapshot);
  if (byElement === undefined) {
    byElement = new Map();
    const pageBoxes = pageBoxesOf(snapshot);
    for (const block of snapshot.blocks) {
      const element = elementOf(block);
      if (element === null || !judgePrint(pageBoxes, ownBlockEvidence(snapshot, block)).witness) continue;
      byElement.set(element, [...(byElement.get(element) ?? []), block.page]);
    }
    OWN_WITNESS_PAGES.set(snapshot, byElement);
  }
  return byElement;
}

/**
 * A block record's evidence: its printed box (`renderedBox`: its own box or the union of its visible
 * lines; null for a record nothing printed from and for one without either), its paint, and its
 * visible lines as its parts (PRINTED WHOLE, header), less:
 *   - a line whose text all sits under an absolutely or fixed positioned element inside the record
 *     (`TextLine.outOfFlow`): it lies where its author put it, never in an overflow column alone;
 *   - a line outside an element that clips it (`TextLine.clipped`): its author clipped it;
 *   - a line inside another record entirely beside the same page, which that record accounts for
 *     (`offPageBoxes`: in the flow, unclipped, and painting something);
 *   - when the record's element has a witness on a STRICTLY LATER page, every line outside the page
 *     box. Paged.js left a copy of something the record holds beside the page it moved it from, and
 *     printed it on the later page (THE ORDER): an inline SVG chart, a custom element, a
 *     `<span style="display: block">` — content the collector keeps no record of, whose copy no
 *     record accounts for. Taking its lines for a lost part placed a wrapper that printed its own
 *     heading outside the page (seventh audit round). A record whose element prints on no later page — the
 *     tail Paged.js stopped in on the last page — keeps every such line as a part.
 */
export function blockEvidence(snapshot: Snapshot, block: BlockRecord): PrintEvidence {
  const own = ownBlockEvidence(snapshot, block);
  const element = elementOf(block);
  const pageBox = pageBoxesOf(snapshot).get(block.page);
  if (element === null || pageBox === undefined || !copyWitnessed(block.page, ownWitnessPages(snapshot).get(element) ?? [])) return own;
  return { ...own, parts: (own.parts ?? []).filter((part) => !disjoint(part, pageBox)) };
}

/**
 * The pages on which the two sources about a table agree that it printed: a witness among its table
 * fragments on that page and, when the snapshot has block records of it, a witness among those on
 * the SAME page. Only these pages witness a copy of the table, in both inventories alike: a witness
 * in each on different pages let the block records and the table fragments decide one copy
 * differently. A table without such a page has no copy: every fragment and record of it stays a
 * candidate.
 */
function tableWitnessPages(snapshot: Snapshot, pageBoxes: ReadonlyMap<number, PageFrame>, sid: string, fragments: readonly TableFragment[]): Set<number> {
  const pages = new Set(fragments.filter((fragment) => judgePrint(pageBoxes, tableFragmentEvidence(fragment)).witness).map((fragment) => fragment.page));
  const records = snapshot.blocks.filter((block) => block.sid === sid);
  if (records.length === 0) return pages;
  const recordPages = new Set(records.filter((block) => judgePrint(pageBoxes, blockEvidence(snapshot, block)).witness).map((block) => block.page));
  return new Set([...pages].filter((page) => recordPages.has(page)));
}

/**
 * The fragments of a table (`Snapshot.tableIndex`) that printed. A fragment whose position lies
 * entirely outside its page box is a copy beside the page when a LATER page witnesses the table
 * (`tableWitnessPages`: a witness among its fragments and among its block records on that page;
 * `copyWitnessed`), and is left out:
 * it repeats rows the table printed elsewhere, and a table judged with it has duplicated data rows
 * (declined as unsupported) or a copy as its first fragment. A fragment without a position is
 * always kept. Without a witness every fragment is kept, and the rules decline the ones off the
 * page: a hidden fragment on page 1 once made the only visible fragment, beside page 2, a copy, and
 * a table that printed nowhere left the coverage base.
 */
export function printedTableFragments(snapshot: Snapshot, table: { sid: string; fragments: readonly TableFragment[] }): TableFragment[] {
  const pageBoxes = pageBoxesOf(snapshot);
  const witnessPages = tableWitnessPages(snapshot, pageBoxes, table.sid, table.fragments);
  if (witnessPages.size === 0) return [...table.fragments];
  return table.fragments.filter((fragment) => !(judgePrint(pageBoxes, tableFragmentEvidence(fragment)).off && copyWitnessed(fragment.page, witnessPages)));
}

/**
 * The image or SVG body fragments of a figure (`FigureIndex.figures[].bodyFragments`) that printed,
 * by the rule of `printedTableFragments`: a fragment entirely outside its page box is the copy a
 * figure moved whole leaves beside the page, and is left out when a witness shows the figure's
 * body printed on a later page (`copyWitnessed`) — a body fragment that witnesses, or a
 * fragment of a table witnessed on its page (`tableWitnessPages`) the figure names as its body or a body candidate. The tables count: a
 * responsive figure whose printed body is a table and whose image alternative is display: none has
 * no rendered image at all. With no witness, every fragment is kept.
 *
 * A `nonRendered` fragment (display: none, no layout box) has no position of its own: it goes with
 * the figure fragment that holds it. The copy repeats every body of the figure, the hidden
 * alternatives of a responsive figure included, and the collector records a body on the page whose
 * area holds it. So a `nonRendered` fragment is left out with the copy when its page holds only a
 * copy of the figure: every POSITIONED record of the figure (`figureSid`, with geometry) on that
 * page lies off the page or, with no positioned record of the figure there, every positioned body
 * or table fragment on it does. A record without a position (display: none, a running element's
 * original, a `display: contents` figure without a visible line) says nothing about which figure
 * fragment is on the page. On any other page the hidden fragment is kept.
 *
 * KNOWN LIMIT: a page holding both a printed fragment of the figure and a copy (a figure split
 * across the page whose copy sits beside the same page) cannot say which one holds a hidden
 * alternative, so both are kept and the figure is declined (`env/figure-body-unsupported`). Telling
 * them apart needs the node key of the figure fragment that holds each body, which the collector
 * does not record (docs/known-limits.md).
 */
export function printedFigureBodyFragments(snapshot: Snapshot, figureSid: string, fragments: readonly FigureBodyFragment[]): FigureBodyFragment[] {
  const pageBoxes = pageBoxesOf(snapshot);
  const figure = snapshot.figureIndex?.figures.find((item) => item.sid === figureSid);
  const tableSids = new Set([figure?.body, ...(figure?.bodyCandidates ?? [])]
    .flatMap((candidate) => candidate?.tag === "table" && candidate.tableSid !== undefined ? [candidate.tableSid] : []));
  const bodyPieces = fragments.map((fragment) => ({ page: fragment.page, ...judgePrint(pageBoxes, bodyFragmentEvidence(fragment)), positioned: bodyFragmentEvidence(fragment).geometry !== null }));
  const tablePieces = (snapshot.tableIndex?.tables ?? []).filter((table) => tableSids.has(table.sid)).flatMap((table) => {
    const witnessPages = tableWitnessPages(snapshot, pageBoxes, table.sid, table.fragments);
    return table.fragments.map((fragment) => {
      const evidence = tableFragmentEvidence(fragment);
      const judged = judgePrint(pageBoxes, evidence);
      return { page: fragment.page, off: judged.off, witness: judged.witness && witnessPages.has(fragment.page), positioned: evidence.geometry !== null };
    });
  });
  const pieces = [...bodyPieces, ...tablePieces].filter((piece) => piece.positioned);
  const witnessPages = pieces.filter((piece) => piece.witness).map((piece) => piece.page);
  if (witnessPages.length === 0) return [...fragments];
  const copy = (piece: { page: number; off: boolean }) => piece.off && copyWitnessed(piece.page, witnessPages);
  const placement = pagePlacement(snapshot);
  const records = snapshot.blocks.filter((block) => block.sid === figureSid && renderedBox(snapshot, block) !== null);
  const onlyCopies = (pageNumber: number) => {
    const here = records.filter((block) => block.page === pageNumber);
    if (here.length > 0) return here.every((block) => placement.of(block) === "overflow-residue");
    const positioned = pieces.filter((piece) => piece.page === pageNumber);
    return positioned.length > 0 && positioned.every(copy);
  };
  return fragments.filter((fragment, at) => !copy(bodyPieces[at]!) && (fragment.nonRendered !== true || !onlyCopies(fragment.page)));
}

const CACHE = new WeakMap<Snapshot, PagePlacement>();

export function pagePlacement(snapshot: Snapshot): PagePlacement {
  const cached = CACHE.get(snapshot);
  if (cached) return cached;

  const pageBoxes = pageBoxesOf(snapshot);
  const judged = new Map(snapshot.blocks.map((block) => [block.nodeKey, judgePrint(pageBoxes, blockEvidence(snapshot, block))]));
  const off = new Set(snapshot.blocks.filter((block) => judged.get(block.nodeKey)!.off).map((block) => block.nodeKey));
  // Not printed whole (PRINTED WHOLE, header): on the page with a part beside it. Never a copy.
  const partlyOff = new Set(snapshot.blocks.filter((block) => judged.get(block.nodeKey)!.partlyOff).map((block) => block.nodeKey));
  const notOnPage = (nodeKey: string) => off.has(nodeKey) || partlyOff.has(nodeKey);

  // Only a witness (`judgePrint`) makes another record of the element a copy: a hidden record on
  // page 1 once turned the only visible fragment of a table, beside page 2, into residue, and strict
  // coverage came back clean for a table that printed nowhere. A table is witnessed only when its
  // table fragments agree on the page (`tableWitnessPages`).
  const tables = new Map((snapshot.tableIndex?.tables ?? []).map((table) => [table.sid, table.fragments]));
  const byElement = new Map<string, BlockRecord[]>();
  for (const block of snapshot.blocks) {
    const element = elementOf(block);
    if (element === null) continue;
    const group = byElement.get(element) ?? [];
    group.push(block);
    byElement.set(element, group);
  }
  const witnessesByElement = new Map<string, BlockRecord[]>();
  for (const [element, group] of byElement) {
    const sid = group[0]!.sid;
    const fragments = sid === null ? undefined : tables.get(sid);
    const agreed = fragments === undefined || fragments.length === 0 ? null : tableWitnessPages(snapshot, pageBoxes, sid!, fragments);
    witnessesByElement.set(element, group.filter((block) => judged.get(block.nodeKey)!.witness && (agreed === null || agreed.has(block.page)))
      .sort((a, b) => a.fragmentIndex - b.fragmentIndex));
  }
  const witnessesOf = (block: BlockRecord): BlockRecord[] | null => {
    const element = elementOf(block);
    return element === null ? null : witnessesByElement.get(element)!;
  };
  // The witnesses that make this off-page record a copy: those on a later page.
  const copyWitnessesOf = (block: BlockRecord): BlockRecord[] | null =>
    witnessesOf(block)?.filter((witness) => copyWitnessed(block.page, [witness.page])) ?? null;

  const byKey = new Map(snapshot.blocks.map((block) => [block.nodeKey, block]));
  const placementByKey = new Map<string, Placement>();
  const offPage: BlockRecord[] = [];
  for (const block of snapshot.blocks) {
    if (!notOnPage(block.nodeKey)) {
      placementByKey.set(block.nodeKey, "page");
      continue;
    }
    if (partlyOff.has(block.nodeKey)) {
      placementByKey.set(block.nodeKey, "outside-page");
      offPage.push(block);
      continue;
    }
    const witnesses = copyWitnessesOf(block)?.length ?? 0;
    placementByKey.set(block.nodeKey, witnesses > 0 ? "overflow-residue" : "outside-page");
    offPage.push(block);
  }
  // LOST CONTENT (header): an outside-page record in the flow that shows ink and did not print
  // whole or lies beyond its page's inline-end edge. A record positioned out of the flow, or under
  // an ancestor that is (`outOfFlowAncestor`: an off-canvas panel, a visually-hidden block), lies
  // where its author put it; one entirely to the inline-start side, above or below the page was
  // moved there on purpose. Ink is positive evidence only — a visible line, an ink element or a
  // decoration: the browser's word that an empty box is visible (`painted`) is no content, and an
  // empty spacer beside the page ended ordinary documents with exit 4. Where the record lies is
  // told by the gap between the page box's inline-end edge and the nearest part of it beside the
  // page: one column gap or more is the overflow column, less is clipped at the edge.
  // POSITIONED OFF THE PAGE (header): entirely off the page and either out of the flow and not
  // beside it, or clipped by its author (`clipped`: outside the box of an ancestor that clips it),
  // wherever it lies. `clipped` names the second case, which no paginator causes.
  type AuthorPlaced = { clipped: boolean } | null;
  // `anySide`: an SVG whose own record says that it or an ancestor is out of the flow
  // (`SvgRecord.outOfFlowAncestor`) was placed by its author on either side of the page: a
  // screen-only chart copy off the canvas to the right declined the SVG rule below its 1.0 floor
  // (re-audit seven). Content Paged.js moved and lost with such an SVG is still reported by its
  // in-flow records (LOST CONTENT); a block out of the flow beside the page stays declined unless
  // its in-flow anchor printed whole (`anchoredInPrint`).
  const placedOff = (page: number, at: Box | null, outOfFlowHere: boolean, clippedHere: boolean, anySide = false): AuthorPlaced => {
    const pageBox = pageBoxes.get(page);
    if (pageBox === undefined || at === null || !disjoint(at, pageBox)) return null;
    if (clippedHere) return { clipped: true };
    return outOfFlowHere && (anySide || !besidePage(at, pageBox)) ? { clipped: false } : null;
  };
  // `anySide` for a block: an out-of-flow record whose in-flow anchor (`BlockRecord.inFlowAnchor`)
  // printed whole on its page — or that hangs from the page's content area itself (null) — lies
  // where its author put it on either side. Paged.js leaves positioned content in its overflow
  // column only with the in-flow content it hangs from, which is then outside the page or partly
  // off it, and that content is reported (LOST CONTENT). Declined, a popover beside the page whose
  // card printed and screen-only chart containers off the canvas to the right put floor-gated rules
  // below their floors and ended ordinary documents with exit 4 (hunt nine). An anchor that is itself
  // the copy Paged.js left of a box it printed on a later page (`overflow-residue`) proves the same:
  // the printed box carries its own popover. An anchor not recorded, on another page or not printed
  // whole proves nothing: the record stays declined.
  const anchoredInPrint = (block: BlockRecord): boolean => {
    if (!outOfFlowRecord(block) || block.inFlowAnchor === undefined) return false;
    if (block.inFlowAnchor === null) return true;
    const anchor = byKey.get(block.inFlowAnchor);
    if (anchor === undefined || anchor.page !== block.page) return false;
    const placement = placementByKey.get(anchor.nodeKey);
    return placement === "page" || placement === "overflow-residue";
  };
  const positionedBlocks = new Map<string, { clipped: boolean }>();
  for (const block of snapshot.blocks) {
    if (placementByKey.get(block.nodeKey) !== "outside-page" || partlyOff.has(block.nodeKey)) continue;
    const placed = placedOff(block.page, renderedBox(snapshot, block), outOfFlowRecord(block), block.clipped === true, anchoredInPrint(block));
    if (placed !== null) positionedBlocks.set(block.nodeKey, placed);
  }
  // An SVG whose root or an ancestor of it is out of the flow (`SvgRecord.outOfFlowAncestor`) or
  // that its author clipped (`SvgRecord.clipped`), by the same test; on a snapshot without those
  // facts, an SVG inside an out-of-flow record that holds its viewport. A visually-hidden 1 px
  // wrapper holds no chart's viewport: the containment test alone declined a screen-only chart
  // inside one (sixth audit round).
  const positionedSvgs = new Map<string, AuthorPlaced>();
  const positionedSvg = (nodeKey: string): AuthorPlaced => {
    let positioned = positionedSvgs.get(nodeKey);
    if (positioned === undefined) {
      const svg = snapshot.svg.find((item) => item.nodeKey === nodeKey);
      positioned = svg === undefined ? null
        : placedOff(svg.page, svg.viewportScreen, svg.outOfFlowAncestor === true, svg.clipped === true, svg.outOfFlowAncestor === true) ??
          (snapshot.blocks.some((block) => block.page === svg.page && hasLayoutBox(block.box) &&
            contains(block.box, svg.viewportScreen) && placedOff(block.page, svg.viewportScreen, outOfFlowRecord(block), false, anchoredInPrint(block)) !== null)
            ? { clipped: false } : null);
      positionedSvgs.set(nodeKey, positioned);
    }
    return positioned;
  };
  const gapPast = (part: Box, pageBox: PageFrame) =>
    pageBox.direction === "rtl" ? pageBox.x - (part.x + part.width) : part.x - (pageBox.x + pageBox.width);
  // A snapshot written before the facts of author placement (`recordsAuthorPlacement`: a stored
  // Snapshot 5–7) cannot tell a paragraph inside an absolutely positioned panel, or a card its
  // author clipped, from content Paged.js lost: the gate stays silent on it, and its off-page
  // records are declined rule by rule as before (docs/known-limits.md).
  const lost: LostContent[] = [];
  for (const block of recordsAuthorPlacement(snapshot) ? offPage : []) {
    if (placementByKey.get(block.nodeKey) !== "outside-page" || outOfFlowRecord(block) || block.clipped === true || !inked(snapshot, block)) continue;
    const pageBox = pageBoxes.get(block.page);
    const at = renderedBox(snapshot, block);
    if (pageBox === undefined || at === null) continue;
    const beside = partlyOff.has(block.nodeKey)
      ? (blockEvidence(snapshot, block).parts ?? []).filter((part) => besidePage(part, pageBox))
      : besidePage(at, pageBox) ? [at] : [];
    if (beside.length === 0) continue;
    // In the overflow column when any part of it is: a part clipped just past the edge does not
    // hide another part left a column further on.
    const column = beside.some((part) => gapPast(part, pageBox) >= OVERFLOW_COLUMN_MIN_GAP_PX - 1);
    lost.push({ block, where: column ? "overflow-column" : "clipped" });
  }

  // The element's chain without its residue, in collector order: what the rules judge as printed.
  const printedByElement = new Map<string, BlockRecord[]>();
  for (const [element, group] of byElement) {
    printedByElement.set(element, group.filter((block) => placementByKey.get(block.nodeKey) !== "overflow-residue")
      .sort((a, b) => a.fragmentIndex - b.fragmentIndex));
  }
  const printedOf = (block: BlockRecord): BlockRecord[] | null => {
    const element = elementOf(block);
    return element === null ? null : printedByElement.get(element)!;
  };

  // SVG roots, by their viewport. Their text targets carry source ids (`sourceAddressKey`); a copy
  // shares them with the SVG that printed.
  const svgByKey = svgPlacements(snapshot);

  const result: PagePlacement = {
    of: (block) => placementByKey.get(block.nodeKey) ?? "page",
    byNodeKey: (nodeKey) => placementByKey.get(nodeKey) ?? null,
    printedFragments(nodeKey) {
      const block = byKey.get(nodeKey);
      if (!block) return 0;
      const printed = printedOf(block);
      if (printed === null) return notOnPage(nodeKey) ? 0 : block.fragmentCount;
      return printed.filter((item) => !notOnPage(item.nodeKey)).length;
    },
    printedRecord(nodeKey) {
      if (placementByKey.get(nodeKey) !== "overflow-residue") return nodeKey;
      return witnessesOf(byKey.get(nodeKey)!)![0]!.nodeKey;
    },
    chain(block) {
      const raw = { index: block.fragmentIndex, count: block.fragmentCount };
      const element = elementOf(block);
      if (element === null || notOnPage(block.nodeKey)) return raw;
      const group = byElement.get(element)!;
      const printed = printedByElement.get(element)!;
      if (printed.length === group.length) return raw;
      // Only a chain the collector recorded completely can be renumbered: the same rule the rules'
      // own join (`fragmentNeighbours`) applies. Anything else keeps the collector's numbers.
      const indices = new Set(group.map((item) => item.fragmentIndex));
      const complete = group.length === block.fragmentCount && indices.size === group.length &&
        group.every((item) => item.fragmentCount === block.fragmentCount && item.fragmentIndex >= 0 && item.fragmentIndex < block.fragmentCount);
      if (!complete) return raw;
      return { index: printed.indexOf(block), count: printed.length };
    },
    offPage,
    lost,
    target(keyType, nodeKey) {
      if (keyType === "svg-text") {
        const svg = svgByKey.get(nodeKey);
        if (svg === undefined) return null;
        const placed = svg.placement === "outside-page" ? positionedSvg(nodeKey) : null;
        return placed === null ? svg : { ...svg, positioned: true, ...(placed.clipped ? { clipped: true as const } : {}) };
      }
      if (keyType !== "block") return null;
      const placement = placementByKey.get(nodeKey);
      if (placement === undefined) return null;
      // An off-page target counts the witnesses that decided its placement: none for a target
      // outside the page, however many hidden records of its element are on one. A record partly
      // off its page counts its element's other printed records.
      const witnesses = placement === "page" || partlyOff.has(nodeKey) ? null : copyWitnessesOf(byKey.get(nodeKey)!);
      const printed = witnesses === null ? result.printedFragments(nodeKey) : witnesses.length;
      const placed = positionedBlocks.get(nodeKey);
      return placed === undefined ? { placement, printed }
        : { placement, printed, positioned: true, ...(placed.clipped ? { clipped: true as const } : {}) };
    },
  };
  CACHE.set(snapshot, result);
  return result;
}

/**
 * The engine's half: settle one rule's result against the placement of its targets. Every rule gets
 * it, so no rule — present or future — can report on a copy beside the page or count it as judged.
 *
 *   - A target that is `overflow-residue` leaves the candidate set: every evaluation on it becomes
 *     `excluded` (`rule/overflow-residue`, outside coverage), whatever the rule decided, and any
 *     finding on it is withdrawn. A decline it had counted is withdrawn with it.
 *   - A target its author positioned off the page (`positioned`, POSITIONED OFF THE PAGE in the
 *     header) is excluded the same way, with `rule/target-positioned-off-page`.
 *   - Any other target that is `outside-page` is not judged: a measured evaluation becomes `not-measured`
 *     (`env/target-outside-page`); counted, it moves from `measured` to the declines and stays in the
 *     coverage base. Any finding on it is withdrawn. Evaluations that already declined or excluded
 *     it keep their own reason.
 *
 * It also writes `targetPainted: false` on the evaluation of every such target and of one that is on
 * its page and invisible (`unseenTarget`). Status and counts do not depend on it; `compare` reads it,
 * because a target that was hidden is not a target that was repaired.
 *
 * A target is matched by the node key of the block record or SVG it names; page, resource and
 * generated targets are left as they are. The result's own books are checked again afterwards: a
 * settlement that does not add up throws, which the engine turns into `checker-crashed`.
 */
export function settlePlacement(rule: Pick<Rule, "id" | "declines">, result: RuleResult, snapshot: Snapshot): RuleResult {
  if (result.evaluations === undefined) return result;
  const ruleId = rule.id;
  const placement = pagePlacement(snapshot);
  let candidates = result.candidates;
  let measured = result.measured;
  // A decline withdrawn with its target, by the target it named: the report's decline rows must go
  // on naming the printed element that was not judged, never the copy.
  const withdrawn: { reason: string; target: string; count: number }[] = [];
  const outside = new Map<NotMeasured["scope"], number>();
  const offTargets = new Set<string>();
  let marked = false;
  const evaluations: TargetEvaluation[] = result.evaluations.map((evaluation) => {
    const located = placement.target(evaluation.targetRef.keyType, evaluation.targetRef.nodeKey);
    const off = located !== null && located.placement !== "page";
    if (!off && !unseenTarget(snapshot, evaluation.targetRef)) return evaluation;
    const row: TargetEvaluation = { ...evaluation, targetPainted: false };
    marked = true;
    if (!off) return row;
    const where = located.placement;
    offTargets.add(`${row.targetRef.keyType}\u0000${row.targetRef.nodeKey}`);
    const count = row.targetCount ?? 1;
    const counted = row.status !== "excluded" && row.countsTowardCoverage !== false;
    const measurements: TargetEvaluation["measurements"] = [
      { name: "target-on-page", value: false, unit: null, operator: "=", threshold: true },
      { name: "printed-fragments-of-element", value: located.printed, unit: "fragments", operator: ">", threshold: 0 },
    ];
    if (where === "overflow-residue" || located.positioned === true) {
      if (counted) {
        candidates -= count;
        if (row.status === "measured") measured -= count;
        else if (row.reason !== null) withdrawn.push({ reason: row.reason, target: `${row.targetRef.keyType}\u0000${row.targetRef.nodeKey}`, count });
      }
      return {
        ...row, status: "excluded", countsTowardCoverage: false,
        reason: where === "overflow-residue" ? "rule/overflow-residue" : "rule/target-positioned-off-page",
        measurements: where === "overflow-residue" ? measurements
          : [...measurements, { name: located.clipped === true ? "target-clipped-by-author" : "target-positioned-out-of-flow", value: true, unit: null, operator: "=", threshold: true }],
        predicate: { connective: "all", violated: null },
      };
    }
    if (row.status !== "measured") return row;
    if (counted) {
      measured -= count;
      const scope: NotMeasured["scope"] = row.targetRef.keyType === "svg-text" ? "svgText" : "block";
      outside.set(scope, (outside.get(scope) ?? 0) + count);
    }
    return { ...row, status: "not-measured", reason: "env/target-outside-page", measurements, predicate: { connective: "all", violated: null } };
  });
  if (offTargets.size === 0) return marked ? { ...result, evaluations } : result;

  // Matched first to the row that names the same target, then to rows that name none (aggregated),
  // and only then, so that the books still balance, to any row with the same reason.
  const rows = result.notMeasured.map((row) => ({ row, left: row.count }));
  const settle = (matches: (row: NotMeasured, target: string) => boolean) => {
    for (const item of withdrawn) {
      for (const entry of rows) {
        if (item.count === 0) break;
        if (entry.left === 0 || entry.row.reason !== item.reason || !matches(entry.row, item.target)) continue;
        const take = Math.min(entry.left, item.count);
        entry.left -= take;
        item.count -= take;
      }
    }
  };
  settle((row, target) => row.target !== null && `${row.target.keyType}\u0000${row.target.nodeKey}` === target);
  settle((row) => row.target === null);
  settle(() => true);
  const notMeasured: NotMeasured[] = rows.filter((entry) => entry.left > 0)
    .map(({ row, left }) => ({ ...row, count: left, target: left > 1 ? null : row.target }));
  // The reason is declared by every rule it can reach, like any other decline: a rule that judges
  // block or SVG targets without declaring it has had nobody review what its coverage now means.
  if (outside.size > 0 && !rule.declines.includes("env/target-outside-page")) {
    throw new Error(`${ruleId}: a target outside its page must be declined with env/target-outside-page, which this rule does not declare`);
  }
  for (const [scope, count] of outside) {
    notMeasured.push({ scope, ruleId, reason: "env/target-outside-page", target: null, count });
  }
  const unsettled = withdrawn.reduce((sum, item) => sum + item.count, 0);
  const accounted = measured + notMeasured.reduce((sum, n) => sum + n.count, 0);
  if (unsettled !== 0 || accounted !== candidates || measured < 0 || candidates < 0) {
    throw new Error(
      `${ruleId}: settling targets outside their page does not add up — ${measured} measured plus ` +
        `${accounted - measured} declined for ${candidates} candidates, ${unsettled} declines unmatched`,
    );
  }
  return {
    ...result,
    candidates,
    measured,
    notMeasured,
    evaluations,
    findings: result.findings.filter((finding) => !offTargets.has(`${finding.target.keyType}\u0000${finding.target.nodeKey}`)),
  };
}
