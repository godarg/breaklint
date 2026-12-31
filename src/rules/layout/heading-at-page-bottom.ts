import { defineRule } from "../../core/rule.ts";
import { blockKey } from "../../core/fingerprint.ts";
import {
  boxlessDeclined, declined, hasLayoutBox, isEmptyLeadingFragment, isNotRendered, layoutOutOfScope, lineStateOf, makeFinding,
  notRenderedEvaluation, num, pageByNumber, paintsNothing, renderedBox, sourceOf, targetEvaluation,
} from "../shared.ts";
import { pagePlacement } from "../placement.ts";
import type { Box, TextLine } from "../../core/types.ts";

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

/**
 * With this many lines of text after it on its page, a heading introduces something there. Two is
 * the initial value of `orphans`, below which a break would leave too little of the paragraph.
 */
const LINES_THAT_START_A_SECTION = 2;

/**
 * How many printed lines a set of line boxes makes. The snapshot holds one box per record and
 * height: a section's copy of its paragraph's line, a superscript, the line of a second column.
 * Boxes that share at least half the height of the lower one stand on one line, as in the
 * collector; the letter boxes of two lines set solid overlap less.
 */
function printedLineCount(boxes: readonly Box[]): number {
  let count = 0;
  let top = 0;
  let bottom = 0;
  for (const box of [...boxes].sort((a, b) => a.y - b.y)) {
    const end = box.y + box.height;
    if (count > 0 && Math.min(bottom, end) - box.y >= 0.5 * Math.min(box.height, bottom - top)) {
      bottom = Math.max(bottom, end);
      continue;
    }
    count += 1;
    top = box.y;
    bottom = end;
  }
  return count;
}

/**
 * layout/heading-at-page-bottom — a heading sits at the foot of a page and its section starts
 * on the next one.
 *
 * The threshold is two of the heading's own line heights of remaining space. That number is
 * chosen, not derived, and the finding says so. Using the heading's own line height rather than
 * a fixed pixel count at least makes the rule scale with the typography instead of with the
 * page size.
 */
export const headingAtPageBottom = defineRule(
  {
    id: "layout/heading-at-page-bottom",
    severity: "warn",
    proofSource: null,
    calibrated: false,
    experimental: false,
    unit: "line heights",
    defaultOptions: { minTrailingLineHeights: 2 },
    summary: "A heading is the last thing on a page; what it introduces begins on the next.",
    declines: ["env/multicolumn", "env/vertical-writing", "env/invalid-measurement", "env/target-outside-page"],
    remediation: {
      advice:
        "A heading sits at the bottom of the page with less room than the uncalibrated threshold following it, or with only an empty fragment of the next box below it. Add 'break-after: avoid;' to the heading style rule so it advances with its following content, or insert an explicit 'break-before: page;' before the heading. If only an empty fragment follows, keep that box together with 'break-inside: avoid' instead.",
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
    const minLineHeights = num(ctx.options.minTrailingLineHeights, 2);

    // What a page holds is what printed on it: a copy Paged.js left beside the page (overflow
    // residue, src/rules/placement.ts) is recorded on that page and below the heading, but it is
    // neither content that follows the heading nor an empty fragment that strands it.
    const placement = pagePlacement(snapshot);
    const byPage = new Map<number, typeof snapshot.blocks>();
    for (const b of snapshot.blocks) {
      if (placement.of(b) !== "page") continue;
      const list = byPage.get(b.page) ?? [];
      list.push(b);
      byPage.set(b.page, list);
    }
    const pageOfKey = new Map([...byPage].flatMap(([page, blocks]) => blocks.map((b) => [b.nodeKey, page] as const)));
    const linesByPage = new Map<number, TextLine[]>();
    for (const line of snapshot.textLines) {
      const page = line.visible ? pageOfKey.get(line.blockKey) : undefined;
      if (page === undefined) continue;
      const list = linesByPage.get(page) ?? [];
      list.push(line);
      linesByPage.set(page, list);
    }

    for (const block of snapshot.blocks) {
      if (!HEADINGS.has(block.tag.toLowerCase())) continue;
      // A heading nothing was printed from does not end any page: it is not on one. The case is a
      // running heading, whose in-flow original Paged.js hides with `display: none`
      // (`rule/target-in-margin-box`); it was counted as a measured candidate that "had content
      // below it".
      if (isNotRendered(snapshot, block)) {
        evaluations.push(notRenderedEvaluation("layout/heading-at-page-bottom", block));
        continue;
      }
      // A heading with no box of its own whose recorded lines are all invisible prints nothing
      // either: excluded as not visible, like any other hidden target, not declined against
      // coverage — which turned a document with one hidden `display: contents` heading into exit 4.
      if (!hasLayoutBox(block.box)) {
        const lines = lineStateOf(snapshot, block);
        if (lines.recorded && lines.total > 0 && lines.visible === 0) {
          evaluations.push(targetEvaluation({
            ruleId: "layout/heading-at-page-bottom", keyType: "block", nodeKey: block.nodeKey, sid: block.sid,
            fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "excluded", countsTowardCoverage: false,
            reason: "rule/target-not-visible",
            measurements: [{ name: "visible-line-count", value: 0, unit: "lines", operator: ">", threshold: 0 }],
            connective: "single", violated: null,
          }));
          continue;
        }
      }
      candidates += 1;
      // Where the heading is printed. A `display: contents` heading has no box of its own — a zero
      // box at the origin, which said "content below it" about every heading — but its text has
      // line boxes, and the heading ends where its last line does. With neither, it is declined.
      const box = renderedBox(snapshot, block);
      if (box === null) {
        const decline = boxlessDeclined("layout/heading-at-page-bottom", snapshot, block);
        notMeasured.push(decline.notMeasured);
        evaluations.push(decline.evaluation);
        continue;
      }

      const outOfScope = layoutOutOfScope(block.effectiveStyle);
      if (outOfScope) {
        notMeasured.push(declined({ scope: "block", ruleId: "layout/heading-at-page-bottom", reason: outOfScope }));
        evaluations.push(targetEvaluation({ ruleId: "layout/heading-at-page-bottom", keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "not-measured", reason: outOfScope }));
        continue;
      }
      const page = pageByNumber(snapshot, block.page);
      if (!page) {
        notMeasured.push(
          declined({ scope: "block", ruleId: "layout/heading-at-page-bottom", reason: "env/multicolumn" }),
        );
        evaluations.push(targetEvaluation({ ruleId: "layout/heading-at-page-bottom", keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "not-measured", reason: "env/multicolumn" }));
        continue;
      }
      measured += 1;

      // The heading is only stranded if nothing else follows it on this page. A heading with
      // three lines of text under it is exactly what the author wanted.
      const onPage = byPage.get(block.page) ?? [];
      const following = onPage.filter((b) => {
        if (b.nodeKey === block.nodeKey) return false;
        const other = renderedBox(snapshot, b);
        return other !== null && other.y >= box.y + box.height - 0.5;
      });
      // An empty fragment of a box whose content continues on the next page is not content after
      // the heading: it is the frame of what the heading introduces, left behind when that moved
      // (Snapshot 8, `fragmentContent`). It also shows that the section began here and was carried
      // over, so the heading is stranded however much room is left below it. Without
      // `BlockRecord.paint` (Snapshot 5–7) a fragment's content is unknown and it counts, as before.
      const stubs = following.filter((b) => isEmptyLeadingFragment(snapshot, b));
      // Nor is a block that prints nothing at all: an empty anchor, a hidden element.
      const empty = following.filter((b) => !stubs.includes(b) && paintsNothing(snapshot, b));
      const below = following.filter((b) => !stubs.includes(b) && !empty.includes(b));
      const pageBottom = page.contentBox.y + page.contentBox.height;
      const remaining = pageBottom - (box.y + box.height);
      const lineHeight = block.lineHeight > 0 ? block.lineHeight : block.effectiveStyle.fontSize * 1.2;
      const remainingInLines = lineHeight > 0 ? remaining / lineHeight : 0;
      // Only when NOTHING printed between the heading and the stub: content without a record of its
      // own (a bare <img>, text in a custom element) is no following block, but it is content after
      // the heading. Read from the page: any visible line, of any record, starting below the
      // heading and above the first stub, and the page's ink (text and images, PageRecord.fill),
      // whose lowest band must end within the heading's own box.
      const headingBottom = box.y + box.height;
      const stubTop = Math.min(...stubs.map((b) => renderedBox(snapshot, b)?.y ?? pageBottom));
      const pageLines = linesByPage.get(block.page) ?? [];
      const linesBelow = pageLines.filter((line) => line.box.y >= headingBottom - 0.5);
      const lineBetween = linesBelow.some((line) => line.box.y < stubTop - 0.5);
      const inkBottom = page.contentBox.y + page.fill.vertical * page.contentBox.height;
      // fill.vertical is rounded to 1/100 of the content height.
      const inkBelow = page.fill.vertical > 0 && inkBottom > headingBottom + 0.005 * page.contentBox.height + 0.5;
      const strandedByStub = below.length === 0 && stubs.length > 0 && !lineBetween && !inkBelow;
      // Beside an empty block, content without a record of its own may be what follows.
      const contentBelow = empty.length > 0 && (inkBelow || linesBelow.some((line) => line.blockKey !== block.nodeKey));
      // The heading's box can reach below its letters (a tall line-height), and a paragraph pulled up
      // into it is no following block. So the lines after the heading's last own line are counted:
      // printed in the flow, on this page.
      const ownLines = pageLines.filter((line) => line.blockKey === block.nodeKey);
      const lettersBottom = ownLines.length > 0 ? Math.max(...ownLines.map((line) => line.box.y + line.box.height)) : headingBottom;
      const lineCount = printedLineCount(pageLines.filter((line) => line.blockKey !== block.nodeKey
        && line.outOfFlow !== true && line.clipped !== true
        && line.box.y >= lettersBottom - 0.5 && line.box.y < pageBottom).map((line) => line.box));
      const violated = below.length === 0 && lineCount < LINES_THAT_START_A_SECTION && !contentBelow
        && (strandedByStub || remainingInLines < minLineHeights);
      const followingEmpty = { name: "following-empty-fragment-count", value: stubs.length, unit: "blocks", operator: ">", threshold: 0 } as const;
      const followingContent = [
        { name: "following-block-count", value: below.length, unit: "blocks", operator: "=", threshold: 0 },
        { name: "following-line-count", value: lineCount, unit: "lines", operator: "<", threshold: LINES_THAT_START_A_SECTION },
        ...(empty.length === 0 ? [] : [
          { name: "following-empty-block-count", value: empty.length, unit: "blocks", operator: null, threshold: null },
          { name: "other-printed-content-below", value: contentBelow, unit: null, operator: "=", threshold: false },
        ] as const),
      ] as const;
      const measurements = strandedByStub
        ? [
          ...followingContent,
          followingEmpty,
          { name: "printed-content-before-empty-fragment", value: 0, unit: "items", operator: "=", threshold: 0 },
          { name: "remaining-line-heights", value: remainingInLines, unit: "line heights", operator: null, threshold: null },
        ] as const
        : [
          ...followingContent,
          { name: "remaining-line-heights", value: remainingInLines, unit: "line heights", operator: "<", threshold: minLineHeights },
        ] as const;
      if (below.length > 0) {
        evaluations.push(targetEvaluation({ ruleId: "layout/heading-at-page-bottom", keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "measured", measurements: [...measurements], connective: "all", violated }));
        continue;
      }

      evaluations.push(targetEvaluation({ ruleId: "layout/heading-at-page-bottom", keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "measured", measurements: [...measurements], connective: "all", violated }));
      if (!violated) continue;

      const ending = strandedByStub
        ? `This heading ends page ${block.page}: below it is only an empty fragment of the box that ` +
          `follows, whose content starts on the next page; the room left (${remainingInLines.toFixed(2)} ` +
          `of its own line heights) does not count. Keep that box together, or let its first lines stay ` +
          `with it (layout/empty-box-fragment). `
        : `This heading ends page ${block.page} with ${remainingInLines.toFixed(2)} of its own ` +
          `line heights left; the threshold is ${minLineHeights}. ` +
          (empty.length > 0 ? "Only empty elements follow it on this page. " : "") + `Heuristic: the threshold is a ` +
          `chosen default, not a calibrated one. `;
      findings.push(
        makeFinding({
          ctx,
          ruleId: "layout/heading-at-page-bottom",
          severity: "warn",
          message:
            ending +
            `Paginator ending: ${page.outgoingBreakCause.kind} ` +
            `(${page.outgoingBreakCause.determinedBy}). The cause and author intent are unknown; ` +
            `inspect the following page before applying a keep.`,
          page: block.page,
          keyType: "block",
          key: blockKey({ authorId: block.authorId, blockSignature: block.blockSignature }),
          nodeKey: block.nodeKey,
          sid: block.sid,
          fragmentIndex: block.fragmentIndex,
          boxScreen: block.box,
          source: sourceOf(snapshot, block.sid),
          // On the stub path the measured fact is the empty fragment, not the room: 1 > 0 of them.
          value: strandedByStub ? stubs.length : Number(remainingInLines.toFixed(4)),
          threshold: strandedByStub ? 0 : minLineHeights,
          unit: strandedByStub ? "empty fragments" : "line heights",
        }),
      );
    }
    return { findings, candidates, measured, notMeasured, evaluations };
  },
);
