/**
 * Whether a recorded block was printed on its page, and what a split block's printed chain is.
 *
 * THE MECHANISM, MEASURED. Paged.js lays a page out as a multi-column fragmentainer and moves what
 * lands past the first column onto the next page (`src/measure/fragmentainer.ts`). When it fails to
 * REMOVE what it moved, the element stays in the overflow column as well: a second copy, one column
 * pitch (more than 1000 px) to the right of the page, invisible because the sheet is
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
 *     a box in the page margin is on the page.
 *   - `overflow-residue`: the box lies entirely outside the page box AND another record of the same
 *     source element (same `sid`) lies on a page. That record is what printed; this one is the copy
 *     Paged.js left behind. It is excluded from every rule with the reason `rule/overflow-residue`
 *     and removed from the element's fragment chain, so the printed fragments are judged as the
 *     chain they are.
 *   - `outside-page`: entirely outside the page box and no record of the element is on a page.
 *     Nothing shows it printed anywhere, so nothing is judged on it: a rule's measured candidate
 *     becomes `not-measured` with `env/target-outside-page`, which counts against coverage. It is
 *     never dropped — a document whose content went missing must not come back clean.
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

import type { Rule, RuleResult } from "../core/rule.ts";
import type { BlockRecord, Box, FigureBodyFragment, NotMeasured, Snapshot, TableFragment, TargetEvaluation } from "../core/types.ts";
import { hasLayoutBox, isNotRendered, renderedBox } from "./shared.ts";

export type Placement = "page" | "overflow-residue" | "outside-page";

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
   * The placement of an evaluation or finding target, and how many printed records its element has:
   * a block record by its node key, an SVG by the node key its `svg-text` targets carry. An SVG
   * beside the page is a copy when one of its text source ids is in an SVG on a page. Null for any
   * other target (a page, a resource, generated content).
   */
  target(keyType: string, nodeKey: string): { placement: Placement; printed: number } | null;
}

/** Whether two boxes share no point. Touching counts as on the page: only clear separation is off. */
function disjoint(box: Box, page: Box): boolean {
  return box.x > page.x + page.width || box.x + box.width < page.x ||
    box.y > page.y + page.height || box.y + box.height < page.y;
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

/** Recorded page boxes by page number; a page without one (or with an empty one) is absent. */
function pageBoxesOf(snapshot: Pick<Snapshot, "pages">): Map<number, Box> {
  const pageBoxes = new Map<number, Box>();
  for (const page of snapshot.pages) {
    if (page.pageBox && page.pageBox.width > 0 && page.pageBox.height > 0) pageBoxes.set(page.pageNumber, page.pageBox);
  }
  return pageBoxes;
}

/**
 * Where a table fragment printed: its own box or, for a table without one (`display: contents`
 * lays out its cells but has a zero box at the origin), the union of its visible cell boxes. Null
 * when there is no position to judge — `nonRendered` (display: none), or a zero box without a
 * visible cell — and such a fragment is never judged by position: a zero box at the origin touches
 * the page box of page 1 and of no later page, so judging it decided the same table differently on
 * page 1 and on page 2.
 */
function tableGeometry(fragment: TableFragment): Box | null {
  if (fragment.nonRendered === true) return null;
  if (hasLayoutBox(fragment.box)) return fragment.box;
  const cells = fragment.rows.flatMap((row) => row.cells).filter((cell) => cell.visible && hasLayoutBox(cell.box));
  if (cells.length === 0) return null;
  const left = Math.min(...cells.map((cell) => cell.box.x));
  const top = Math.min(...cells.map((cell) => cell.box.y));
  const right = Math.max(...cells.map((cell) => cell.box.x + cell.box.width));
  const bottom = Math.max(...cells.map((cell) => cell.box.y + cell.box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Whether a table fragment paints anything: the table, or one of its cells with a box. */
function tablePaints(fragment: TableFragment): boolean {
  return fragment.visible || fragment.rows.some((row) => row.cells.some((cell) => cell.visible && hasLayoutBox(cell.box)));
}

/** A fragment's position and whether it lies off its page and whether it shows the body printed. */
interface Piece { page: number; off: boolean; witness: boolean }

function pieceOf(pageBoxes: Map<number, Box>, page: number, box: Box | null, paints: boolean): Piece | null {
  if (box === null) return null;
  const pageBox = pageBoxes.get(page);
  const off = pageBox !== undefined && disjoint(box, pageBox);
  return { page, off, witness: !off && paints };
}

/**
 * The fragments of a table (`Snapshot.tableIndex`) that printed. A fragment whose box lies entirely
 * outside its page box is a copy beside the page when another fragment of the table WITNESSES that
 * the table printed — lies on a page, has a position (`tableGeometry`) and paints (`tablePaints`) —
 * and is left out: it repeats rows the table printed elsewhere, and a table judged with it has
 * duplicated data rows (declined as unsupported) or a copy as its first fragment. A fragment
 * without a position (display: none, a zero box without a visible cell) is always kept, as for
 * figure bodies. A hidden fragment is no witness: a display:none or visibility:hidden fragment on
 * page 1 once made the only visible fragment, beside page 2, a copy, and a table that printed
 * nowhere left the coverage base. With no witness, every fragment is kept; the rules decline them.
 */
export function printedTableFragments(snapshot: Pick<Snapshot, "pages">, fragments: readonly TableFragment[]): TableFragment[] {
  const pageBoxes = pageBoxesOf(snapshot);
  const pieces = fragments.map((fragment) => pieceOf(pageBoxes, fragment.page, tableGeometry(fragment), tablePaints(fragment)));
  if (!pieces.some((piece) => piece?.witness === true)) return [...fragments];
  return fragments.filter((_, at) => pieces[at]?.off !== true);
}

/**
 * The image or SVG body fragments of a figure (`FigureIndex.figures[].bodyFragments`) that printed,
 * by the rule of `printedTableFragments`: a fragment entirely outside its page box is the copy a
 * figure moved whole leaves beside the page, and is left out when a witness shows the figure's
 * body printed — a visible body fragment with a box on its page, or a painting fragment of a table
 * the figure names as its body or a body candidate. The tables count: a responsive figure whose
 * printed body is a table and whose image alternative is display: none has no rendered image at
 * all. With no witness, every fragment is kept.
 *
 * A `nonRendered` fragment (display: none, no layout box) has no position of its own: it goes with
 * the figure fragment that holds it. The copy repeats every body of the figure, the hidden
 * alternatives of a responsive figure included, and the collector records a body on the page whose
 * area holds it. So a `nonRendered` fragment is left out with the copy when its page holds only a
 * copy of the figure: every rendered record of the figure (`figureSid`) on that page lies off the
 * page or, with no rendered record of the figure there, every positioned body or table fragment on
 * it does. On any other page it is kept.
 *
 * KNOWN LIMIT: a page holding both a printed fragment of the figure and a copy (a figure split
 * across the page whose copy sits beside the same page) cannot say which one holds a hidden
 * alternative, so both are kept and the figure is declined (`env/figure-body-unsupported`). Telling
 * them apart needs the node key of the figure fragment that holds each body, which the collector
 * does not record (docs/known-limits.md).
 */
export function printedFigureBodyFragments(snapshot: Snapshot, figureSid: string, fragments: readonly FigureBodyFragment[]): FigureBodyFragment[] {
  const pageBoxes = pageBoxesOf(snapshot);
  const bodyPiece = (fragment: FigureBodyFragment) =>
    pieceOf(pageBoxes, fragment.page, fragment.nonRendered === true || !hasLayoutBox(fragment.box) ? null : fragment.box, fragment.visible);
  const figure = snapshot.figureIndex?.figures.find((item) => item.sid === figureSid);
  const tableSids = new Set([figure?.body, ...(figure?.bodyCandidates ?? [])]
    .flatMap((candidate) => candidate?.tag === "table" && candidate.tableSid !== undefined ? [candidate.tableSid] : []));
  const tablePieces = (snapshot.tableIndex?.tables ?? []).filter((table) => tableSids.has(table.sid))
    .flatMap((table) => table.fragments.map((fragment) => pieceOf(pageBoxes, fragment.page, tableGeometry(fragment), tablePaints(fragment))));
  const bodyPieces = fragments.map(bodyPiece);
  const pieces = [...bodyPieces, ...tablePieces].filter((piece): piece is Piece => piece !== null);
  if (!pieces.some((piece) => piece.witness)) return [...fragments];
  const placement = pagePlacement(snapshot);
  // A record nothing printed from (display: none, a running element's in-flow original) says
  // nothing about which figure fragment is on the page.
  const records = snapshot.blocks.filter((block) => block.sid === figureSid && !isNotRendered(snapshot, block));
  const onlyCopies = (pageNumber: number) => {
    const here = records.filter((block) => block.page === pageNumber);
    if (here.length > 0) return here.every((block) => placement.of(block) !== "page");
    const positioned = pieces.filter((piece) => piece.page === pageNumber);
    return positioned.length > 0 && positioned.every((piece) => piece.off);
  };
  return fragments.filter((fragment, at) => bodyPieces[at]?.off !== true && (fragment.nonRendered !== true || !onlyCopies(fragment.page)));
}

const CACHE = new WeakMap<Snapshot, PagePlacement>();

export function pagePlacement(snapshot: Snapshot): PagePlacement {
  const cached = CACHE.get(snapshot);
  if (cached) return cached;

  const pageBoxes = pageBoxesOf(snapshot);
  const off = new Set<string>();
  for (const block of snapshot.blocks) {
    const pageBox = pageBoxes.get(block.page);
    if (!pageBox) continue;
    const box = renderedBox(snapshot, block);
    if (box !== null && disjoint(box, pageBox)) off.add(block.nodeKey);
  }

  // A witness is a record that shows the element printed: on its page, with a position to judge
  // (`renderedBox`: not display:none, not a running element's in-flow original), and painted —
  // not `visibility: hidden` without a visible line of its own. Only a witness makes another record
  // of the element a copy: a hidden record on page 1 once turned the only visible fragment of a
  // table, beside page 2, into residue, and strict coverage came back clean for a table that
  // printed nowhere.
  const witness = (block: BlockRecord): boolean => {
    if (off.has(block.nodeKey) || renderedBox(snapshot, block) === null) return false;
    const visibility = block.effectiveStyle?.visibility;
    if (visibility !== "hidden" && visibility !== "collapse") return true;
    return snapshot.textLines.some((line) => line.blockKey === block.nodeKey && line.visible);
  };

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
    witnessesByElement.set(element, group.filter(witness).sort((a, b) => a.fragmentIndex - b.fragmentIndex));
  }
  const witnessesOf = (block: BlockRecord): BlockRecord[] | null => {
    const element = elementOf(block);
    return element === null ? null : witnessesByElement.get(element)!;
  };

  const byKey = new Map(snapshot.blocks.map((block) => [block.nodeKey, block]));
  const placementByKey = new Map<string, Placement>();
  const offPage: BlockRecord[] = [];
  for (const block of snapshot.blocks) {
    if (!off.has(block.nodeKey)) {
      placementByKey.set(block.nodeKey, "page");
      continue;
    }
    const witnesses = witnessesOf(block)?.length ?? 0;
    placementByKey.set(block.nodeKey, witnesses > 0 ? "overflow-residue" : "outside-page");
    offPage.push(block);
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
  const offSvg = new Set<string>();
  for (const svg of snapshot.svg) {
    const pageBox = pageBoxes.get(svg.page);
    if (pageBox && disjoint(svg.viewportScreen, pageBox)) offSvg.add(svg.nodeKey);
  }
  const svgTextSids = (svg: Snapshot["svg"][number]) => svg.texts.map((text) => text.sourceAddressKey).filter((sid): sid is string => !!sid);
  const svgByKey = new Map<string, { placement: Placement; printed: number }>();
  for (const svg of snapshot.svg) {
    if (!offSvg.has(svg.nodeKey)) {
      svgByKey.set(svg.nodeKey, { placement: "page", printed: 1 });
      continue;
    }
    const sids = new Set(svgTextSids(svg));
    const printed = snapshot.svg.filter((other) => !offSvg.has(other.nodeKey) && svgTextSids(other).some((sid) => sids.has(sid))).length;
    svgByKey.set(svg.nodeKey, { placement: printed > 0 ? "overflow-residue" : "outside-page", printed });
  }

  const result: PagePlacement = {
    of: (block) => placementByKey.get(block.nodeKey) ?? "page",
    byNodeKey: (nodeKey) => placementByKey.get(nodeKey) ?? null,
    printedFragments(nodeKey) {
      const block = byKey.get(nodeKey);
      if (!block) return 0;
      const printed = printedOf(block);
      if (printed === null) return off.has(nodeKey) ? 0 : block.fragmentCount;
      return printed.filter((item) => !off.has(item.nodeKey)).length;
    },
    printedRecord(nodeKey) {
      if (placementByKey.get(nodeKey) !== "overflow-residue") return nodeKey;
      return witnessesOf(byKey.get(nodeKey)!)![0]!.nodeKey;
    },
    chain(block) {
      const raw = { index: block.fragmentIndex, count: block.fragmentCount };
      const element = elementOf(block);
      if (element === null || off.has(block.nodeKey)) return raw;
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
    target(keyType, nodeKey) {
      if (keyType === "svg-text") return svgByKey.get(nodeKey) ?? null;
      if (keyType !== "block") return null;
      const placement = placementByKey.get(nodeKey);
      if (placement === undefined) return null;
      // An off-page target counts the witnesses that decided its placement: none for a target
      // outside the page, however many hidden records of its element are on one.
      const witnesses = placement === "page" ? null : witnessesOf(byKey.get(nodeKey)!);
      return { placement, printed: witnesses === null ? result.printedFragments(nodeKey) : witnesses.length };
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
 *   - A target that is `outside-page` is not judged: a measured evaluation becomes `not-measured`
 *     (`env/target-outside-page`); counted, it moves from `measured` to the declines and stays in the
 *     coverage base. Any finding on it is withdrawn. Evaluations that already declined or excluded
 *     it keep their own reason.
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
  const evaluations: TargetEvaluation[] = result.evaluations.map((row) => {
    const located = placement.target(row.targetRef.keyType, row.targetRef.nodeKey);
    if (located === null || located.placement === "page") return row;
    const where = located.placement;
    offTargets.add(`${row.targetRef.keyType}\u0000${row.targetRef.nodeKey}`);
    const count = row.targetCount ?? 1;
    const counted = row.status !== "excluded" && row.countsTowardCoverage !== false;
    const measurements: TargetEvaluation["measurements"] = [
      { name: "target-on-page", value: false, unit: null, operator: "=", threshold: true },
      { name: "printed-fragments-of-element", value: located.printed, unit: "fragments", operator: ">", threshold: 0 },
    ];
    if (where === "overflow-residue") {
      if (counted) {
        candidates -= count;
        if (row.status === "measured") measured -= count;
        else if (row.reason !== null) withdrawn.push({ reason: row.reason, target: `${row.targetRef.keyType}\u0000${row.targetRef.nodeKey}`, count });
      }
      return {
        ...row, status: "excluded", countsTowardCoverage: false, reason: "rule/overflow-residue",
        measurements, predicate: { connective: "all", violated: null },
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
  if (offTargets.size === 0) return result;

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
