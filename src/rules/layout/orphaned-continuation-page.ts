import { defineRule } from "../../core/rule.ts";
import { pageKey } from "../../core/fingerprint.ts";
import type { BlockRecord, Box, PageRecord, Snapshot, TextLine } from "../../core/types.ts";
import { declined, holdsOnlyFootnotes, makeFinding, num, renderedBox, targetEvaluation } from "../shared.ts";
import { pagePlacement } from "../placement.ts";

/** Box-coordinate slack for rounded geometry, in CSS px. A tolerance, not a threshold. */
const EDGE_TOLERANCE_PX = 1;

/**
 * The blocks of a page's flow, in document order, each with where it is printed: its own box or,
 * for a block with no box of its own (`display: contents`), the union of its line boxes — the
 * shared `renderedBox`. A block printed nowhere (a `display: none` original of a running element,
 * an empty positioned marker, anything with neither a box nor lines) is not part of the flow, and
 * neither is one that lies wholly above or below the content box, nor a copy beside the page
 * (`pagePlacement`). Each carries its index in the element's printed chain.
 */
type FlowBlock = { block: BlockRecord; box: Box; fragmentIndex: number };
const VISIBLE_LINE_KEYS = new WeakMap<object, Set<string>>();
/**
 * Whether a record paints nothing: no visible line and no ink (an ink element or a decoration of
 * its own box), whatever its height. Such a fragment does not OPEN a page by being renumbered
 * first in its element's printed chain: Paged.js left a figure's copy beside page 18, a 0 px
 * fragment of it on page 19 and the figure on page 20, and page 19 — blank — is a continuation
 * page (measured on a fuzzed document, 2026-12-21; 0.11.1 reported it). A fragment of 1 px — a
 * padding or border edge left at the split, nothing painted in it — is as empty (sixth audit
 * round). Without paint facts (`paint`, absent on Snapshot 5–7) or without measured lines
 * (`lines: null`, as `fragmentContent` reads it: unmeasured lines are no evidence of emptiness,
 * re-audit seven) only a fragment of no height is known to paint nothing.
 */
function paintsNothing(snapshot: Snapshot, block: BlockRecord): boolean {
  let visible = VISIBLE_LINE_KEYS.get(snapshot.textLines);
  if (visible === undefined) {
    visible = new Set(snapshot.textLines.filter((line) => line.visible).map((line) => line.blockKey));
    VISIBLE_LINE_KEYS.set(snapshot.textLines, visible);
  }
  const ink = block.paint !== undefined && (block.paint.inkElements > 0 || block.paint.decoration.length > 0);
  return !visible.has(block.nodeKey) && !ink && ((block.paint !== undefined && block.lines !== null) || block.box.height === 0);
}

function flowBlocks(snapshot: Snapshot, page: PageRecord): FlowBlock[] {
  const top = page.contentBox.y;
  const bottom = page.contentBox.y + page.contentBox.height;
  const placement = pagePlacement(snapshot);
  const flow: FlowBlock[] = [];
  for (const block of snapshot.blocks) {
    if (block.page !== page.pageNumber) continue;
    // A copy Paged.js left beside the page (overflow residue) lies in the content box's band but
    // did not print, and the record that printed is numbered in the element's PRINTED chain: an
    // element moved whole opens the page it printed on, whatever its copy's recorded index. A
    // fragment that paints nothing keeps its own index (`paintsNothing`).
    if (placement.of(block) !== "page") continue;
    const box = renderedBox(snapshot, block);
    const index = placement.chain(block).index;
    const fragmentIndex = index === 0 && block.fragmentIndex > 0 && paintsNothing(snapshot, block) ? block.fragmentIndex : index;
    if (box !== null && box.y < bottom && box.y + box.height > top) flow.push({ block, box, fragmentIndex });
  }
  return flow;
}

/**
 * The records of a page with no block of its flow on it (`flowBlocks` empty): every record laid
 * out there that touches the content box's band, wherever it lies horizontally, at its own
 * collector index. A trailing page Paged.js made only for the continuation of an element positioned
 * off the page prints blank; judged from these records it is the continuation page it is, as 0.11.1
 * judged it, instead of an empty page that carries no continuation.
 */
function offFlowRecords(snapshot: Snapshot, page: PageRecord): FlowBlock[] {
  const top = page.contentBox.y;
  const bottom = page.contentBox.y + page.contentBox.height;
  const records: FlowBlock[] = [];
  for (const block of snapshot.blocks) {
    if (block.page !== page.pageNumber) continue;
    const box = renderedBox(snapshot, block);
    if (box !== null && box.y < bottom && box.y + box.height > top) records.push({ block, box, fragmentIndex: block.fragmentIndex });
  }
  return records;
}

/** Whether the centre of a line's box lies inside a block's box (within the tolerance). */
function centreInside(line: Box, block: Box): boolean {
  const cx = line.x + line.width / 2;
  const cy = line.y + line.height / 2;
  return cx >= block.x - EDGE_TOLERANCE_PX && cx <= block.x + block.width + EDGE_TOLERANCE_PX &&
    cy >= block.y - EDGE_TOLERANCE_PX && cy <= block.y + block.height + EDGE_TOLERANCE_PX;
}

/**
 * Whether a text line opens the page whose content starts at `top`, given the SVGs laid out on
 * that page. A line opens the page when its glyph box starts within one of its block's line
 * heights of `top` (strictly). When an SVG shares the line — it overlaps the glyph box vertically,
 * so its bottom lies below the glyph top, and it lies across the line's block horizontally, not
 * beside it — and that SVG starts within one line height of `top`, the line is as tall as the SVG
 * makes it and opens the page with it: the window then reaches one line height past the SVG's
 * bottom, which the vertical overlap already implies. Measured under 48 px lines: 70-100 px inline
 * SVGs on the baseline, glyph boxes starting 56-86 px down. Text that resumes BELOW a block-level
 * SVG or image shares no line with it and keeps the one-line window. Only SVGs are recorded with a
 * box: an inline img, canvas or video on the line is not, so such a line keeps the one-line window
 * and the full page before it is reported. The window uses the line height of the recorded block
 * the line belongs to, not the line's own.
 */
function opensPage(glyph: Box, top: number, lineHeight: number, svgs: readonly Box[], block: Box): boolean {
  if (glyph.y < top + lineHeight) return true;
  return svgs.some((svg) =>
    svg.y < glyph.y + glyph.height && svg.y + svg.height > glyph.y &&
    svg.x < block.x + block.width && svg.x + svg.width > block.x &&
    svg.y < top + lineHeight);
}

/**
 * Whether the page after `page` opens with text running on: a text line of a continuing block
 * that opens that page (see `opensPage`). The top of the page's content is the higher of the first
 * fill band and the first block that starts on that page. A line whose centre lies inside a block
 * that starts there AND follows the continuing block in document order belongs to that block (a
 * wrapper's lines include its children's), so it is not running text of the continuation.
 * Visibility plays no part: hidden text that ran on filled the page as much as visible text. A
 * parity blank page next carries no text, so the page before it — which a forced break ended — is
 * judged.
 */
function nextPageOpensWithRunningText(
  snapshot: Snapshot,
  page: PageRecord,
  linesByBlock: ReadonlyMap<string, readonly TextLine[]>,
): boolean {
  const next = snapshot.pages.find((p) => p.pageNumber === page.pageNumber + 1);
  if (!next) return false;
  const blocks = flowBlocks(snapshot, next);
  const fresh = blocks.filter((f) => f.fragmentIndex === 0);
  const firstBand = next.contentBox.y + next.fill.topGap * next.contentBox.height;
  const top = Math.min(firstBand, ...fresh.map((f) => f.box.y));
  const svgs = snapshot.svg.filter((svg) => svg.page === next.pageNumber).map((svg) => svg.viewportScreen);
  return blocks.some(({ block: continuing, box: continuingBox, fragmentIndex }, at) => {
    if (fragmentIndex === 0) return false;
    const ownedByLater = blocks.slice(at + 1).filter((f) => f.fragmentIndex === 0);
    return (linesByBlock.get(continuing.nodeKey) ?? []).some((line) =>
      !ownedByLater.some((f) => centreInside(line.box, f.box)) &&
      opensPage(line.box, top, continuing.lineHeight, svgs, continuingBox));
  });
}

/**
 * layout/orphaned-continuation-page — a page whose only content is the tail of a block.
 *
 * The trap here is the forced break, and it is worth naming because reading it the obvious way
 * is verifiably wrong. `break-before: page` set from a stylesheet reads back as `auto` after
 * pagination; the same declaration written inline survives as `page` — and is measured *not*
 * to take effect. So a rule that asks `getComputedStyle` for the break reason gets it backwards
 * in both directions. The cause comes from the collector, which reads what the paginator itself
 * wrote into the tree.
 *
 * The second trap is the middle of a long block. "Every block here is a continuation" is also
 * true of every page between the first and the last fragment of a block that spans three pages
 * or more. When what goes on to the next page is running text, such a page is full: the text
 * stopped because its next line did not fit. Net fill counts glyph boxes, not line boxes, so a
 * full page reads far below 1 — measured 0.34–0.36 at `line-height: 3` — and the rule reported
 * every middle page of a long paragraph set with generous leading.
 *
 * So a page is judged only when what it carries ENDS on it (`ends-on-page`): the next page does
 * not open with text running on from it. "Running on" is a text line of a block that continues
 * onto the next page, whose glyph box starts within one of that block's line heights of the top
 * of the next page's content — or, when an inline SVG shares the line, within one line height of
 * that SVG's bottom — and that does not lie inside a block that starts there and follows it in
 * document order (a wrapper's lines include its children's). Everything else ends the page: a block that starts
 * on the next page and opens it (a wrapper — `<section>`, `<article>` — whose next child was
 * carried over), an image or SVG that did not fit, a forced break, the end of the document. The
 * decision needs no threshold, and it reads no box of the wrapper, so a border kept at the split
 * or a full-bleed child changes nothing. It also ignores which block closes the page: a nested
 * child that ends there while its wrapper's own text runs on leaves the page full.
 *
 * What it does not see: a block that starts on the next page and covers the running text (the
 * line's centre inside it) takes that text for its own, so the page before it is judged; the
 * rule page says so.
 *
 * Only blocks of the page's flow count, on this page and on the next: a block printed somewhere —
 * its own box, or for `display: contents` its line boxes (`renderedBox`) — that lies at least
 * partly inside the content box vertically. The `display: none` original of a running element and
 * an empty positioned marker are printed nowhere; the footnote area lies below the content box.
 * Horizontal position is not tested, so a full-bleed block stays in — and so would a running
 * element's clone in a side margin box: this rule relies on the collector excluding margin-box
 * content from the snapshot (WP-F1's collector change). SVG records are not filtered that way —
 * the collector records SVGs in margin boxes too — so an SVG only counts where it shares a line
 * vertically and lies across that line's block horizontally, which a margin-box SVG does not.
 *
 * It rests on one invariant of the snapshot, stated here because the rule reads it and nothing
 * else in the type says so: `snapshot.blocks` is in collection order — page by page, and within
 * a page in document (pre-)order of the paginated tree. The collector walks `querySelectorAll`
 * once per `.pagedjs_page` (document order by specification) and assembly maps without
 * reordering; `fragmentIndex` is itself counted in that order. A wrapper precedes its children,
 * so on the next page a continuation comes before any child of it that starts there, and only
 * such a later block can own the continuation's lines. The invariant is pinned from both sides:
 * the live suite checks the order the real collector produces, and the unit suite checks that
 * this rule reads that order.
 */
export const orphanedContinuationPage = defineRule(
  {
    id: "layout/orphaned-continuation-page",
    severity: "warn",
    proofSource: null,
    calibrated: false,
    experimental: false,
    unit: "fill ratio",
    defaultOptions: { maxNetFill: 0.5 },
    summary: "A page holds nothing but the tail of a block that began earlier.",
    declines: ["env/parity-blank-page", "env/forced-break", "env/footnote-area"],
    remediation: {
      advice:
        "A continuation page holds only a tiny trailing fragment of an earlier block. Tighten preceding vertical margins, padding, or line-height on earlier pages to pull the remaining lines back, or insert 'break-before: page' earlier to balance content across pages.",
      // No trigger/remedied pair ships with this package and no gate re-runs one, so this
      // advice is untested in the sense the field defines.
      tested: false,
    },
  },
  (snapshot, ctx) => {
    const findings = [];
    const notMeasured = [];
    const evaluations = [];
    let candidates = 0;
    let measured = 0;
    const maxNetFill = num(ctx.options.maxNetFill, 0.5);
    const linesByBlock = new Map<string, TextLine[]>();
    for (const line of snapshot.textLines) {
      const list = linesByBlock.get(line.blockKey);
      if (list) list.push(line);
      else linesByBlock.set(line.blockKey, [line]);
    }

    for (const page of snapshot.pages) {
      candidates += 1;
      if (page.blank) {
        notMeasured.push(
          declined({ scope: "page", ruleId: "layout/orphaned-continuation-page", reason: "env/parity-blank-page" }),
        );
        evaluations.push(targetEvaluation({ ruleId: "layout/orphaned-continuation-page", keyType: "page", nodeKey: page.nodeKey, sid: null, boxScreen: page.contentBox, status: "not-measured", reason: "env/parity-blank-page" }));
        continue;
      }
      if (holdsOnlyFootnotes(page)) {
        notMeasured.push(declined({ scope: "page", ruleId: "layout/orphaned-continuation-page", reason: "env/footnote-area" }));
        evaluations.push(targetEvaluation({ ruleId: "layout/orphaned-continuation-page", keyType: "page", nodeKey: page.nodeKey, sid: null, boxScreen: page.contentBox, status: "not-measured", reason: "env/footnote-area" }));
        continue;
      }
      // Paged observed a forced opening. Its rationale is unknown; a forced transition alone
      // does not establish avoidable continuation or author intent.
      if (page.incomingBreakCause.kind === "forced") {
        notMeasured.push(
          declined({ scope: "page", ruleId: "layout/orphaned-continuation-page", reason: "env/forced-break" }),
        );
        evaluations.push(targetEvaluation({ ruleId: "layout/orphaned-continuation-page", keyType: "page", nodeKey: page.nodeKey, sid: null, boxScreen: page.contentBox, status: "not-measured", reason: "env/forced-break" }));
        continue;
      }
      measured += 1;

      // Collection order: within a page, document order (see the invariant above).
      const flow = flowBlocks(snapshot, page);
      const onPage = flow.length > 0 ? flow : offFlowRecords(snapshot, page);
      const continuationOnly = onPage.length > 0 && onPage.every((f) => f.fragmentIndex > 0);
      const endsOnPage = onPage.length > 0 && !nextPageOpensWithRunningText(snapshot, page, linesByBlock);
      const violated = continuationOnly && endsOnPage && page.fill.net < maxNetFill;
      evaluations.push(targetEvaluation({ ruleId: "layout/orphaned-continuation-page", keyType: "page", nodeKey: page.nodeKey, sid: null, boxScreen: page.contentBox, status: "measured", measurements: [{ name: "continuation-only", value: continuationOnly, unit: null, operator: "=", threshold: true }, { name: "ends-on-page", value: endsOnPage, unit: null, operator: "=", threshold: true }, { name: "net-fill", value: page.fill.net, unit: "fill ratio", operator: "<", threshold: maxNetFill }], connective: "all", violated }));
      if (!violated) continue;

      const key = pageKey({
        firstSemanticBlockKey: page.firstSemanticBlockKey,
        pageOrdinal: page.pageNumber,
      });
      findings.push(
        makeFinding({
          ctx,
          ruleId: "layout/orphaned-continuation-page",
          severity: "warn",
          message:
            `Page ${page.pageNumber} carries only content continued from an earlier page, which ends ` +
            `there, and its net fill is ${(page.fill.net * 100).toFixed(1)} %; threshold ` +
            `${(maxNetFill * 100).toFixed(0)} %. Paginator opening: ${page.incomingBreakCause.kind} ` +
            `(${page.incomingBreakCause.determinedBy}). The avoidable cause and author intent are unknown.`,
          page: page.pageNumber,
          keyType: "page",
          key: key.key,
          nodeKey: page.nodeKey,
          sid: null,
          boxScreen: page.contentBox,
          source: null,
          value: page.fill.net,
          threshold: maxNetFill,
          unit: "fill ratio",
          ambiguity: key.ambiguous ? { groupSize: 2, resolvable: false } : null,
        }),
      );
    }
    return { findings, candidates, measured, notMeasured, evaluations };
  },
);
