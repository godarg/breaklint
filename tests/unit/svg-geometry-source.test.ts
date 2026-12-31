import { strict as assert } from "node:assert";
import { it } from "node:test";

import { runDocument } from "../../src/core/engine.ts";
import { SNAPSHOT_SOURCE } from "../../src/measure/snapshot.ts";
import { textOverflowsViewport } from "../../src/rules/svg/text-overflows-viewport.ts";
import { loadCorpus } from "../fixtures/corpus.ts";

it("the injected SVG collector rejects transformed viewport ancestors", () => {
  assert.doesNotThrow(() => new Function(SNAPSHOT_SOURCE), "the emitted browser payload does not parse");
  for (const property of ["transform", "rotate", "scale", "translate", "perspective", "offsetPath"]) {
    assert.match(SNAPSHOT_SOURCE, new RegExp(`effect\\(style\\.${property}\\)`, "u"));
  }
  assert.match(SNAPSHOT_SOURCE, /let viewportAncestor = P\.parent\(el\)/u);
  assert.match(
    SNAPSHOT_SOURCE,
    /while \(!viewportUnsupported && viewportAncestor && P\.nodeType\(viewportAncestor\) === 1\)[\s\S]*transformedGeometry\(P\.style\(viewportAncestor, null\)\)/u,
  );
  assert.match(SNAPSHOT_SOURCE, /P\.nodeType\(ancestor\) === 1/u);
  assert.doesNotMatch(SNAPSHOT_SOURCE, /(?:viewportAncestor|ancestor)\.nodeType/u);
});

it("0.01 px past the viewport is rounding at every position", () => {
  // 70 + 200 + 0.01 - 270 is 0.010000000000019 in a double, so whether the same 0.01 px was an error
  // depended on where on the page the SVG stood. 0.02 px is more than two rounded numbers explain.
  const judge = (x: number, side: "left" | "right", overshoot: number) => {
    const snapshot = structuredClone(loadCorpus().find((entry) => entry.name === "svg-overflow-clean-inside")!.snapshot);
    const svg = snapshot.svg[0]!;
    svg.viewportScreen = { x, y: 48, width: 200, height: 200 };
    const at = side === "left" ? x - overshoot : x + 150 + overshoot;
    svg.texts[0]!.boxScreen = { x: Number(at.toFixed(2)), y: 100, width: 50, height: 12 };
    const report = runDocument({ path: "edge.html", snapshot, infrastructure: [] },
      { failOn: "error", activeRules: [textOverflowsViewport], optionsByRule: {}, coverageFloors: {} }).report;
    const [row] = report.evaluations;
    const [measured] = row!.measurements;
    assert.equal((measured!.value as number) > (measured!.threshold as number), row!.predicate.violated,
      `x = ${x}, ${side}: the recorded comparison says something else than the decision`);
    return report.findings.map((finding) => finding.measurement.value);
  };
  for (const x of [48, 56.69, 70, 100]) for (const side of ["left", "right"] as const) {
    assert.deepEqual(judge(x, side, 0.01), [], `0.01 px past the ${side} edge at x = ${x} is an error`);
    assert.deepEqual(judge(x, side, 0.02), [0.02], `0.02 px past the ${side} edge at x = ${x} is no error`);
  }
});
