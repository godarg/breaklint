import { defineRule } from "../../core/rule.ts";
import { blockKey } from "../../core/fingerprint.ts";
import {
  declined, isBlockContainer, isNotRendered, layoutOutOfScope, lineOwnership, lineStateOf, makeFinding, notRenderedEvaluation, num,
  sourceOf, targetEvaluation,
} from "../shared.ts";

/**
 * type/excessive-word-spacing — justification has pulled the word gaps far apart.
 *
 * Only in justified blocks, and only where the author has not set `word-spacing` themselves —
 * there the width is a stated intention, not an accident of the algorithm. Table cells are out
 * for the same reason as narrow columns: a justified cell has no room to do better.
 *
 * Word boxes are held for every line of every justified block. An earlier version limited them
 * to a window around page boundaries, which contradicted the rule that needs them; the cost of
 * keeping them all was measured at 4 221 bytes per page, about 8 MiB over 2 000 pages, and that
 * is affordable. The limit was not a trade-off, it was an unmeasured assumption.
 *
 * The divisor is the block's NATURAL space: its own font's advance for one space, measured by the
 * collector (`spaceWidth`), never a space rendered on the page — a justified space is stretched,
 * and a space at a line end collapses to almost nothing, which once reported an ordinary gap as
 * 540 times the natural one. A block whose natural space could not be measured is declined as
 * `env/invalid-measurement`.
 *
 * This rule owns the block-level `hyphens` setting and the soft hyphens of justified blocks;
 * `layout/hyphen-across-page` defers to it on both and changes only the boundary word
 * (`remediation.interactions` on both rules).
 *
 * The advice names hyphenation only with its risk. Paged.js 0.4.3 cuts a page one letter too late
 * when the page ends inside a hyphenated word (`textBreak`, src/chunker/layout.js), and where that
 * letter no longer fits, the end of the word or the whole line leaves the page and is printed
 * nowhere. Soft hyphens lose text exactly like `hyphens: auto`.
 */
export const excessiveWordSpacing = defineRule(
  {
    id: "type/excessive-word-spacing",
    severity: "warn",
    proofSource: null,
    calibrated: false,
    experimental: false,
    unit: "× natural space",
    defaultOptions: { maxSpaceFactor: 3.0 },
    summary: "Word gaps in a justified block are far wider than the natural space.",
    declines: ["env/multicolumn", "env/vertical-writing", "env/invalid-measurement", "env/target-outside-page"],
    remediation: {
      advice:
        "Justified text stretches the word gaps of this block past the uncalibrated threshold. Set the text left aligned ('text-align: left;'): that removes the stretched gaps. A wider text area or other wording only makes them rarer. Hyphenation narrows the gaps too, but Paged.js 0.4.3 can drop text where a page ends inside a hyphenated word — a letter, a word or a whole line — and the run can still end clean. Automatic hyphenation ('hyphens: auto', which needs an HTML 'lang' attribute and a browser dictionary for that language) and soft hyphens ('&shy;') both lost text in tests. With either, compare the printed text at every page break with the source. This rule owns the block-level 'hyphens' setting and the soft hyphens of justified text; 'layout/hyphen-across-page' changes only the word at a page boundary.",
      interactions: [
        { ruleId: "layout/hyphen-across-page", lever: "hyphens", relation: "prevails", scope: "justified" },
        { ruleId: "layout/hyphen-across-page", lever: "soft-hyphen", relation: "prevails", scope: "justified" },
      ],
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
    const maxFactor = num(ctx.options.maxSpaceFactor, 3.0);
    // The text, not its container: a line's gaps are set in the font of the deepest record that
    // records it, and are that record's to judge. A justified wrapper records its paragraphs'
    // lines too; divided by the wrapper's own natural space they reported its paragraph's gaps a
    // second time, and in the wrapper's font (see `lineOwnership`).
    const ownership = lineOwnership(snapshot, { containers: false });
    // Whether a line is justified is the block CONTAINER's text-align, not the element's: a
    // `display: contents` paragraph with `text-align: left` inside a justified `<div>` prints
    // justified lines, and its gaps are real (L3). The container is the recorded block that holds
    // the record's lines; without one the record's own value is all there is.
    const containerOwnership = lineOwnership(snapshot, { containers: true });
    const byKey = new Map(snapshot.blocks.map((block) => [block.nodeKey, block]));
    const justifiedBy = (block: (typeof snapshot.blocks)[number]) => {
      if (isBlockContainer(snapshot, block)) return block;
      const enclosing = containerOwnership(block).enclosedBy;
      return (enclosing === null ? undefined : byKey.get(enclosing)) ?? block;
    };

    for (const block of snapshot.blocks) {
      if (!/justify/u.test(justifiedBy(block).effectiveStyle.textAlign)) continue;
      // An explicit word-spacing is a decision. Reporting it back is reporting the author.
      const ws = block.effectiveStyle.wordSpacing.trim();
      if (ws && ws !== "normal" && ws !== "0px") continue;
      if (block.tag.toLowerCase() === "td" || block.tag.toLowerCase() === "th") continue;
      // Nothing printed, no gaps: a justified running header's hidden in-flow original was counted
      // as measured with nothing in it. A `display: contents` block has no box but has lines, and
      // its gaps are printed; it is measured from them like any other block.
      if (isNotRendered(snapshot, block)) {
        evaluations.push(notRenderedEvaluation("type/excessive-word-spacing", block));
        continue;
      }
      // The gaps are read from the block's VISIBLE lines. A block with lines, none of them visible,
      // prints no gap (excluded, like any hidden target); a block with no line at all has no gap to
      // print (not applicable: an empty or image-only block). Neither is "measured at factor 0",
      // which is what both used to be: a result about gaps nobody could see.
      const lineState = lineStateOf(snapshot, block);
      if (lineState.recorded && lineState.visible === 0) {
        const hidden = lineState.total > 0;
        evaluations.push(targetEvaluation({
          ruleId: "type/excessive-word-spacing", keyType: "block", nodeKey: block.nodeKey, sid: block.sid,
          fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: hidden ? "excluded" : "not-applicable",
          countsTowardCoverage: false, reason: hidden ? "rule/target-not-visible" : "rule/no-text-lines",
          measurements: [
            { name: "line-count", value: lineState.total, unit: "lines", operator: null, threshold: null },
            { name: "visible-line-count", value: 0, unit: "lines", operator: ">", threshold: 0 },
          ],
          connective: "all", violated: null,
        }));
        continue;
      }
      candidates += 1;
      // Lines the snapshot did not measure: the gaps are unknown, and a factor of 0 would be a
      // claim. Declined, counted against coverage.
      if (!lineState.recorded) {
        notMeasured.push(declined({ scope: "block", ruleId: "type/excessive-word-spacing", reason: "env/invalid-measurement" }));
        evaluations.push(targetEvaluation({
          ruleId: "type/excessive-word-spacing", keyType: "block", nodeKey: block.nodeKey, sid: block.sid,
          fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "not-measured", reason: "env/invalid-measurement",
          measurements: [{ name: "visible-line-count", value: null, unit: "lines", operator: ">", threshold: 0 }],
          connective: "single", violated: null,
        }));
        continue;
      }

      const outOfScope = layoutOutOfScope(block.effectiveStyle);
      if (outOfScope) {
        notMeasured.push(declined({ scope: "block", ruleId: "type/excessive-word-spacing", reason: outOfScope }));
        evaluations.push(targetEvaluation({ ruleId: "type/excessive-word-spacing", keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "not-measured", reason: outOfScope }));
        continue;
      }
      // Every factor is divided by the natural space. Without one there is no factor, and a
      // guessed divisor is a guessed finding: the block is declined and counted, never skipped
      // (it used to leave the rule silently, outside the candidates).
      if (!(block.spaceWidth > 0)) {
        notMeasured.push(declined({ scope: "block", ruleId: "type/excessive-word-spacing", reason: "env/invalid-measurement" }));
        evaluations.push(targetEvaluation({
          ruleId: "type/excessive-word-spacing", keyType: "block", nodeKey: block.nodeKey, sid: block.sid,
          fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "not-measured", reason: "env/invalid-measurement",
          measurements: [{ name: "natural-space-width", value: block.spaceWidth, unit: "px", operator: ">", threshold: 0 }],
        }));
        continue;
      }
      measured += 1;

      let worst = 0;
      let worstLine = 0;
      const owned = ownership(block);
      for (const { line } of owned.lines.filter((entry) => entry.owned)) {
        const boxes = line.wordBoxes;
        if (!boxes || boxes.length < 2) continue;
        for (let i = 1; i < boxes.length; i += 1) {
          const prev = boxes[i - 1];
          const cur = boxes[i];
          if (!prev || !cur) continue;
          // In right-to-left text the next word stands to the left.
          const [left, right] = prev.x <= cur.x ? [prev, cur] : [cur, prev];
          const start = left.x + left.width;
          const gap = right.x - start;
          if (gap <= 0) continue;
          const factor = gap / block.spaceWidth;
          // Where the direction changes within a line, or a positioned word belongs to it, the next word
          // can stand beyond others. What lies between the two is then no space.
          if (factor > worst && !boxes.some((other) => other.x < right.x && other.x + other.width > start)) {
            worst = factor;
            worstLine = line.index;
          }
        }
      }
      evaluations.push(targetEvaluation({ ruleId: "type/excessive-word-spacing", keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex, boxScreen: block.box, status: "measured", measurements: [
        { name: "largest-word-gap-factor", value: worst, unit: "× natural space", operator: ">", threshold: maxFactor },
        { name: "lines-of-nested-blocks", value: owned.delegated, unit: "lines", operator: null, threshold: null },
      ], violated: worst > maxFactor }));
      if (worst <= maxFactor) continue;

      findings.push(
        makeFinding({
          ctx,
          ruleId: "type/excessive-word-spacing",
          severity: "warn",
          message:
            `Line ${worstLine} of this justified block has a word gap of ${worst.toFixed(2)}× the ` +
            `natural space; threshold ${maxFactor.toFixed(1)}×. Heuristic: the threshold is a ` +
            `chosen default. Left-aligned text has no stretched gaps.`,
          page: block.page,
          keyType: "block",
          key: blockKey({ authorId: block.authorId, blockSignature: block.blockSignature }),
          nodeKey: block.nodeKey,
          sid: block.sid,
          fragmentIndex: block.fragmentIndex,
          boxScreen: block.box,
          source: sourceOf(snapshot, block.sid),
          value: Number(worst.toFixed(4)),
          threshold: maxFactor,
          unit: "× natural space",
        }),
      );
    }
    return { findings, candidates, measured, notMeasured, evaluations };
  },
);
