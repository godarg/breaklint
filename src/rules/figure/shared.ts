import type { Snapshot, BlockRecord } from "../../core/types.ts";
import { declined, targetEvaluation } from "../shared.ts";
import { pagePlacement } from "../placement.ts";
export function unavailable(ruleId: string, detail?: string | null) {
  const reason = "env/figure-index-unavailable" as const;
  return { findings: [], candidates: 1, measured: 0,
    notMeasured: [declined({ scope: "document", ruleId, reason, detail })],
    evaluations: [targetEvaluation({ ruleId, keyType: "generated", nodeKey: "figure-inventory", sid: null,
      status: "not-measured", reason, occurrenceKey: "unaddressable-rest:figure-inventory" })] };
}
/**
 * The records of a source element, without the copies Paged.js left beside a page (overflow
 * residue, src/rules/placement.ts). A copy is recorded before the record that printed, so taking the
 * first record judged the copy, which the engine then excluded with the finding; and a caption
 * with a copy counted as two captions. A record off the page with no printed twin stays: the
 * engine declines it (`env/target-outside-page`).
 */
export function blocksFor(snapshot: Snapshot, sid: string): BlockRecord[] {
  const placement = pagePlacement(snapshot);
  return snapshot.blocks.filter(block => block.sid === sid && placement.of(block) !== "overflow-residue");
}
