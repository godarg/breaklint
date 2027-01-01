import { defineRule } from "../../core/rule.ts";
import { pagePlacement } from "../placement.ts";
import { blockKey } from "../../core/fingerprint.ts";
import { SNAPSHOT_ROUNDING_PX } from "../../core/enums.ts";
import type { BlockRecord, TargetEvaluation } from "../../core/types.ts";
import {
  declined, footnoteEvaluation, fragmentContent, isNotRendered, layoutOutOfScope, makeFinding, notRenderedEvaluation, sourceOf,
  targetEvaluation,
} from "../shared.ts";

const RULE_ID = "layout/empty-box-fragment";

/**
 * layout/empty-box-fragment — a decorated box breaks at a page and leaves a fragment with nothing
 * in it: its border bar, background strip or shadow, and no line and no image.
 *
 * Found by a blind three-model panel on the maintainer's own products, unanimously and with impact 2–3, on 2 of
 * 30 random page pairs: a quotation box whose label and stamp were chained to its first paragraph
 * with `break-after: avoid`, so the paginator carried all three to the next page and left the box's
 * top padding, left bar and background behind. No rule saw it — the fragment has no line to split
 * and no text to judge.
 *
 * Categorical, so there is no threshold: a fragment is reported when the box paints something of
 * its own (`BlockPaint.decoration`), is split (`fragmentCount > 1`) and holds neither a visible line
 * nor a visible replaced, form or rule element on its page. The position does not matter — the
 * stub is usually the first fragment at a page end, but a box whose padding and border alone run
 * on to the next page leaves one at the top of it, and both print an empty frame.
 *
 * On by default since its first release, after the model panel judged its findings on the corpus
 * (src/rules/model-panel.ts).
 */
export const emptyBoxFragment = defineRule(
  {
    id: RULE_ID,
    severity: "warn",
    proofSource: null,
    calibrated: false,
    experimental: false,
    unit: "px",
    defaultOptions: {},
    summary: "A bordered or shaded box breaks at a page and leaves a fragment with no text or image in it.",
    declines: ["env/multicolumn", "env/vertical-writing", "env/block-paint-unavailable", "env/invalid-measurement", "env/target-outside-page"],
    remediation: {
      advice:
        "A box with a border, background or shadow breaks at a page and one of its fragments holds no line and no image: an empty bar or strip, while its content continues on the other page. Keep the box together with 'break-inside: avoid' on it if it fits on one page, or start it on the next page with 'break-before: page'. Where it must flow, let its first lines stay with it: a label or stamp chained to the first paragraph with 'break-after: avoid' is carried over together with that paragraph, so drop 'break-after: avoid' from the label or stamp.",
      // No trigger/remedied pair ships with this package and no gate re-runs one, so this
      // advice is untested in the sense the field defines.
      tested: false,
    },
  },
  (snapshot, ctx) => {
    const findings = [];
    const notMeasured = [];
    const evaluations: TargetEvaluation[] = [];
    let candidates = 0;
    let measured = 0;
    const empty: BlockRecord[] = [];

    const placement = pagePlacement(snapshot);
    const chainOf = new Map<string, { index: number; count: number }>();
    for (const block of snapshot.blocks) {
      if (block.fragmentCount < 2) continue;
      if (block.footnote === true) {
        evaluations.push(footnoteEvaluation(RULE_ID, block));
        continue;
      }
      // Split as printed, not as recorded: a box Paged.js moved whole to the next page leaves a copy
      // of its first fragment beside the page (overflow residue). That copy is not a fragment, so
      // the box that printed is one piece and leaves no stub. A record off the page is judged like
      // any other and settled by the engine, as for every rule: a copy is excluded
      // (`rule/overflow-residue`), a box nothing of which printed is declined
      // (`env/target-outside-page`, declared above).
      const chain = placement.chain(block);
      if (placement.of(block) === "page" && placement.printedFragments(block.nodeKey) < 2) continue;
      chainOf.set(block.nodeKey, chain);
      if (isNotRendered(snapshot, block)) {
        evaluations.push(notRenderedEvaluation(RULE_ID, block));
        continue;
      }
      if (block.paint === undefined) {
        // No paint facts (Snapshot 5–7, a hand-built snapshot). A fragment holding a visible line
        // is no stub, decorated or not, and stays outside the candidates like an undecorated box.
        // One without a line may be a stub, and whether its box paints is unknown: declined as a
        // capability of the measuring build (outside the coverage base, TOOL_CAPABILITY_ENV_IDS).
        const holdsLine = snapshot.textLines.some((line) => line.blockKey === block.nodeKey && line.visible);
        if (holdsLine) continue;
        candidates += 1;
        notMeasured.push(declined({ scope: "block", ruleId: RULE_ID, reason: "env/block-paint-unavailable" }));
        evaluations.push(targetEvaluation({
          ruleId: RULE_ID, keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex,
          boxScreen: block.box, status: "not-measured", reason: "env/block-paint-unavailable",
        }));
        continue;
      }
      // A box that paints nothing of its own leaves nothing visible behind: not a candidate.
      if (block.paint.decoration.length === 0) continue;
      candidates += 1;
      const outOfScope = layoutOutOfScope(block.effectiveStyle);
      if (outOfScope) {
        notMeasured.push(declined({ scope: "block", ruleId: RULE_ID, reason: outOfScope }));
        evaluations.push(targetEvaluation({
          ruleId: RULE_ID, keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex,
          boxScreen: block.box, status: "not-measured", reason: outOfScope,
        }));
        continue;
      }
      const content = fragmentContent(snapshot, block);
      // Paint is known but the fragment's lines are not (`lines: null`): whether it holds text is
      // unknown, so it is declined, not counted as a measured fragment with content.
      if (content === "unknown") {
        const reason = "env/invalid-measurement";
        notMeasured.push(declined({ scope: "block", ruleId: RULE_ID, reason }));
        evaluations.push(targetEvaluation({
          ruleId: RULE_ID, keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex,
          boxScreen: block.box, status: "not-measured", reason,
        }));
        continue;
      }
      measured += 1;
      const visibleLines = snapshot.textLines.filter((line) => line.blockKey === block.nodeKey && line.visible).length;
      // The stub must be drawn: a fragment of zero height paints no bar.
      const drawn = block.box.height > SNAPSHOT_ROUNDING_PX && block.box.width > SNAPSHOT_ROUNDING_PX;
      const violated = content === "empty" && drawn;
      evaluations.push(targetEvaluation({
        ruleId: RULE_ID, keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex,
        boxScreen: block.box, status: "measured",
        measurements: [
          { name: "visible-line-count", value: visibleLines, unit: "lines", operator: "=", threshold: 0 },
          { name: "ink-element-count", value: block.paint.inkElements, unit: "elements", operator: "=", threshold: 0 },
          { name: "fragment-height", value: block.box.height, unit: "px", operator: ">", threshold: 0 },
        ],
        connective: "all", violated,
      }));
      if (violated) empty.push(block);
    }

    // A stub nested in another stub on the same page is the same empty frame: one finding, on the
    // outermost box, whose 'break-inside' decides both. Two stubs with the same box (a wrapper and
    // the box it holds, without padding between them) are one frame as well: the one earlier in
    // the document, the outer element, is kept.
    const order = new Map(snapshot.blocks.map((block, index) => [block.nodeKey, index] as const));
    const encloses = (outer: BlockRecord, inner: BlockRecord): boolean => outer !== inner && outer.page === inner.page
      && contains(outer.box, inner.box)
      && (!contains(inner.box, outer.box) || order.get(outer.nodeKey)! < order.get(inner.nodeKey)!);
    const outermost = empty.filter((inner) => !empty.some((outer) => encloses(outer, inner)));
    for (const block of empty) {
      if (outermost.includes(block)) continue;
      const index = evaluations.findIndex((row) => row.targetRef.nodeKey === block.nodeKey && row.status === "measured");
      // Not a second target: excluded, outside the coverage base, with the reason named.
      evaluations[index] = targetEvaluation({
        ruleId: RULE_ID, keyType: "block", nodeKey: block.nodeKey, sid: block.sid, fragmentIndex: block.fragmentIndex,
        boxScreen: block.box, status: "excluded", countsTowardCoverage: false, reason: "rule/target-inside-empty-fragment",
        measurements: evaluations[index]!.measurements, connective: "all", violated: null,
      });
      candidates -= 1;
      measured -= 1;
    }
    for (const block of outermost) {
      const chain = chainOf.get(block.nodeKey) ?? { index: block.fragmentIndex, count: block.fragmentCount };
      const where = chain.index === 0
        ? `at the bottom of page ${block.page}; its content starts on the next page`
        : chain.index === chain.count - 1
          ? `at the top of page ${block.page}; its content ended on the page before`
          : `on page ${block.page}, between content on the pages before and after`;
      findings.push(makeFinding({
        ctx,
        ruleId: RULE_ID,
        severity: "warn",
        message:
          `This box leaves an empty fragment ${where}: ${block.box.height.toFixed(1)} px of ` +
          `${block.paint!.decoration.join(", ")} with no line and no image in it ` +
          `(fragment ${chain.index + 1} of ${chain.count}).`,
        page: block.page,
        keyType: "block",
        key: blockKey({ authorId: block.authorId, blockSignature: block.blockSignature }),
        nodeKey: block.nodeKey,
        sid: block.sid,
        fragmentIndex: block.fragmentIndex,
        boxScreen: block.box,
        source: sourceOf(snapshot, block.sid),
        value: block.box.height,
        threshold: 0,
        unit: "px",
      }));
    }
    return { findings, candidates, measured, notMeasured, evaluations };
  },
);

function contains(outer: BlockRecord["box"], inner: BlockRecord["box"]): boolean {
  const e = SNAPSHOT_ROUNDING_PX;
  return inner.x >= outer.x - e && inner.y >= outer.y - e
    && inner.x + inner.width <= outer.x + outer.width + e && inner.y + inner.height <= outer.y + outer.height + e;
}
