import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { runDocument } from "../../src/core/engine.ts";
import type { Snapshot } from "../../src/core/types.ts";
import { SNAPSHOT_SOURCE, type RawSnapshot } from "../../src/measure/snapshot.ts";
import { textOverflowsViewport } from "../../src/rules/svg/text-overflows-viewport.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { evaluatePayload, pagedDocument, pagedPage } from "../fixtures/paged-dom.ts";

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

/** What the real collector records of the SVGs in a page's content, judged by the rule one by one. */
function collected(content: string): { raw: RawSnapshot["svg"][number]; exit: string; values: number[]; declined: string[] }[] {
  const raw = evaluatePayload<RawSnapshot>(SNAPSHOT_SOURCE, pagedDocument([pagedPage({ pageBox: [0, 0, 500, 700], contentBox: [20, 20, 460, 660], content })]));
  return raw.svg.map((svg) => {
    const snapshot: Snapshot = structuredClone(loadCorpus().find((entry) => entry.name === "svg-overflow-clean-inside")!.snapshot);
    const { sourceIdentity: _id, outerHtml: _html, texts, ...rest } = svg;
    const [template] = snapshot.svg[0]!.texts;
    snapshot.svg = [{ ...snapshot.svg[0]!, ...rest, nodeKey: snapshot.svg[0]!.nodeKey,
      texts: texts.map(({ sourceIdentity: _textId, signature: _signature, ...text }) => ({ ...template!, ...text })) }];
    const report = runDocument({ path: "svg.html", snapshot, infrastructure: [] },
      { failOn: "error", activeRules: [textOverflowsViewport], optionsByRule: {}, coverageFloors: {} }).report;
    return { raw: svg, exit: report.verdict, values: report.findings.map((finding) => finding.measurement.value as number), declined: report.notMeasured.map((item) => item.reason) };
  });
}

describe("text of a nested SVG is cut by every SVG around it that clips", () => {
  // The inner SVG stands at 200..300 in a chart at 20..250, and its bounding rectangle is the box of its
  // label, as Chrome reports it. The label begins at 210.
  const chart = (inner: string, outer: string, width: number, extra = "") =>
    `<svg style="overflow: ${outer}; ${extra}" data-test-box="20 20 230 100"><svg style="overflow: ${inner}" data-test-viewport="200 40 100 40" data-test-box="210 50 ${width} 14">` +
    `<text style="fill: black; stroke: none" data-test-box="210 50 ${width} 14">label</text></svg></svg>`;
  const inner = (...args: Parameters<typeof chart>) => collected(chart(...args))[1]!;

  it("whichever of them it is, and by none when none clips", () => {
    assert.deepEqual([inner("visible", "hidden", 90).raw.clipScreen, inner("visible", "hidden", 90).values], [{ x: 20, y: 20, width: 230, height: 100 }, [50]], "the outer one cuts at 250");
    assert.deepEqual([inner("hidden", "visible", 120).raw.clipScreen, inner("hidden", "visible", 120).values], [{ x: 200, y: 40, width: 100, height: 40 }, [30]], "the inner one cuts at 300");
    assert.deepEqual([inner("hidden", "hidden", 120).raw.clipScreen, inner("hidden", "hidden", 120).values], [{ x: 200, y: 40, width: 50, height: 40 }, [80]], "both, at 250");
    assert.deepEqual([inner("hidden", "hidden", 30).values, inner("hidden", "hidden", 30).exit], [[], "clean"], "a label inside both");
    const open = inner("visible", "visible", 400);
    assert.deepEqual([open.raw.clipScreen, open.values, open.declined], [null, [], ["env/svg-overflow-visible"]]);
  });

  it("and by an inner viewport that lies outside the outer one, completely", () => {
    const away = collected('<svg style="overflow: hidden" data-test-box="20 20 100 100"><svg style="overflow: hidden" data-test-viewport="200 40 100 40" data-test-box="210 50 20 14"><text style="fill: black; stroke: none" data-test-box="210 50 20 14">label</text></svg></svg>')[1]!;
    assert.deepEqual([away.raw.clipScreen, away.values], [{ x: 200, y: 40, width: 0, height: 40 }, [30]]);
  });

  it("and is declined when a viewport that clips has an edge its rectangle does not show", () => {
    const bordered = inner("visible", "hidden", 30, "border-top-width: 4px");
    assert.deepEqual([bordered.values, bordered.declined, bordered.exit], [[], ["env/svg-viewport-geometry-unsupported"], "insufficient-coverage"]);
    assert.deepEqual(inner("hidden", "visible", 30, "border-top-width: 4px").declined, [], "one that does not clip has no edge");
    const unreadable = collected(chart("hidden", "hidden", 30).replace('data-test-viewport="200 40 100 40"', 'data-test-viewport="unreadable"'))[1]!;
    assert.deepEqual(unreadable.declined, ["env/svg-viewport-geometry-unsupported"]);
  });

  it("an outlined label is measured against the box that cuts it", () => {
    const outlined = (width: number) => collected(chart("visible", "hidden", width).replace('style="fill: black; stroke: none"', 'style="fill: none; stroke: black; stroke-width: 1px; stroke-miterlimit: 1; stroke-linejoin: round; stroke-linecap: butt"'))[1]!;
    assert.deepEqual([outlined(30).declined, outlined(30).exit], [[], "clean"]);
    assert.deepEqual(outlined(90).declined, ["env/svg-painted-bounds-unsupported"], "past the outer edge");
  });

  it("a snapshot without the box is judged by the SVG's own viewport, as before", () => {
    const before = (overflow: string) => {
      const snapshot = structuredClone(loadCorpus().find((entry) => entry.name === "svg-overflow-trigger")!.snapshot);
      snapshot.svg[0]!.overflow = overflow;
      assert.equal(snapshot.svg[0]!.clipScreen, undefined, "premise");
      return runDocument({ path: "svg.html", snapshot, infrastructure: [] }, { failOn: "error", activeRules: [textOverflowsViewport], optionsByRule: {}, coverageFloors: {} }).report;
    };
    assert.deepEqual([before("hidden").findings.length, before("visible").findings.length, before("visible").notMeasured[0]!.reason], [1, 0, "env/svg-overflow-visible"]);
  });
});
