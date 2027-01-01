import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { runDocument } from "../../src/core/engine.ts";
import type { Snapshot } from "../../src/core/types.ts";
import { paginationApparatusSource } from "../../src/acquire/render-run.ts";
import { FREEZE_SOURCE } from "../../src/measure/freeze.ts";
import { PRIMITIVES_SOURCE, TEXT_INK_FACTORY_SOURCE } from "../../src/measure/primitives.ts";
import { CONTROL_SIGNATURE_SOURCE, SNAPSHOT_SOURCE, type RawSnapshot } from "../../src/measure/snapshot.ts";
import { COLLECTOR_SOURCE } from "../../src/paginate/collector.ts";
import { FOOTNOTE_PAIRS_SOURCE, footnoteRecorderSource } from "../../src/paginate/footnotes.ts";
import { OVERLAY_SOURCE } from "../../src/render/overlay.ts";
import { textOverflowsViewport } from "../../src/rules/svg/text-overflows-viewport.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { evaluatePayload, pagedDocument, pagedPage } from "../fixtures/paged-dom.ts";

it("every payload that runs in the page parses", () => {
  // They are strings, so the compiler says nothing: a name declared twice ends every run with exit 3.
  for (const [name, source] of Object.entries({ PRIMITIVES_SOURCE, SNAPSHOT_SOURCE, CONTROL_SIGNATURE_SOURCE, COLLECTOR_SOURCE, FREEZE_SOURCE,
    OVERLAY_SOURCE, FOOTNOTE_PAIRS_SOURCE, recorder: footnoteRecorderSource("test"), pagination: paginationApparatusSource("test", { figureTree: true }) })) {
    assert.doesNotThrow(() => new Function(source), `${name} does not parse`);
  }
});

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
    `<text style="font-family: unloaded-face; fill: black; stroke: none" data-test-box="210 50 ${width} 14">label</text></svg></svg>`;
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
    const away = collected('<svg style="overflow: hidden" data-test-box="20 20 100 100"><svg style="overflow: hidden" data-test-viewport="200 40 100 40" data-test-box="210 50 20 14"><text style="font-family: unloaded-face; fill: black; stroke: none" data-test-box="210 50 20 14">label</text></svg></svg>')[1]!;
    assert.deepEqual([away.raw.clipScreen, away.values], [{ x: 200, y: 40, width: 0, height: 40 }, [30]]);
  });

  it("and is declined when a viewport that clips has an edge its rectangle does not show", () => {
    const bordered = inner("visible", "hidden", 30, "border-top-width: 4px");
    assert.deepEqual([bordered.values, bordered.declined, bordered.exit], [[], ["env/svg-viewport-geometry-unsupported"], "insufficient-coverage"]);
    assert.deepEqual(inner("hidden", "visible", 30, "border-top-width: 4px").declined, [], "one that does not clip has no edge");
    const unreadable = collected(chart("hidden", "hidden", 30).replace('data-test-viewport="200 40 100 40"', 'data-test-viewport="unreadable"'))[1]!;
    assert.deepEqual(unreadable.declined, ["env/svg-viewport-geometry-unsupported"]);
  });

  it("a group between the two that only moves or scales them leaves the answer as it is", () => {
    const moved = (style: string, width: number, overflow = "visible") => collected(chart(overflow, "hidden", width).replace('<svg style="overflow: visible" data', `<g style="${style}"><svg style="overflow: visible" data`).replace("</svg></svg>", "</svg></g></svg>"))[1]!;
    for (const style of ["transform: matrix(1, 0, 0, 1, 5, 5)", "translate: 5px 5px"]) {
      assert.deepEqual([moved(style, 30).exit, moved(style, 30).declined, moved(style, 90).values], ["clean", [], [50]], style);
    }
    const icon = collected('<svg style="overflow: hidden" data-test-box="20 20 230 100"><g style="transform: matrix(1, 0, 0, 1, 5, 5)"><svg style="overflow: visible" data-test-box="25 25 16 16"><circle></circle></svg></g></svg>')[1]!;
    assert.deepEqual([icon.raw.measurable, icon.declined], [true, []], "and nothing to judge where there is no text");
    const page = collected(`<div style="transform: matrix(1, 0, 0, 1, 5, 5)">${chart("visible", "hidden", 30)}</div>`)[1]!;
    assert.deepEqual(page.declined, ["env/svg-viewport-geometry-unsupported"], "outside the outer SVG a transform still counts");
  });

  it("an outlined label is measured against the box that cuts it", () => {
    const outlined = (width: number) => collected(chart("visible", "hidden", width).replace('fill: black; stroke: none"', 'fill: none; stroke: black; stroke-width: 1px; stroke-miterlimit: 1; stroke-linejoin: round; stroke-linecap: butt"'))[1]!;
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

describe("the font box of an SVG text leaves the viewport, and its letters may not", () => {
  // An SVG at 20,20, `width` by `height`. In the fixture's font a glyph is half the size wide, with a tenth of the
  // size empty on either side; "TOTAL" ends on the baseline, 0.2 of the size above the lower edge of the font box.
  const label = (text: string, box: string, svg: string, { style = "", attrs = "" } = {}) =>
    collected(`<svg style="overflow: hidden" data-test-box="20 20 ${svg}"><text style="fill: black; stroke: none; font-size: 20px; ${style}" ${attrs} data-test-box="${box}">${text}</text></svg>`)[0]!;
  const said = (item: ReturnType<typeof label>) => [item.values, item.declined];
  const DECLINED = [[], ["env/svg-painted-bounds-unsupported"]];

  it("letters that print whole are no finding, cut ones are, by what is lost", () => {
    // The font box ends at 48, the viewport at 44: on the baseline.
    const whole = label("TOTAL", "22 28 50 20", "200 24");
    assert.deepEqual([said(whole), whole.exit, whole.raw.texts[0]!.inkScreen], [[[], []], "clean", { x: 24, y: 30, width: 46, height: 14 }]);
    assert.deepEqual(said(label("gypsy", "22 28 50 20", "200 24")), [[4], []], "descenders");
    assert.deepEqual(said(label("TOTAL", "22 28 50 20", "200 20")), [[4], []], "4 px of the letters, not the 8 px of the font box");
    assert.deepEqual(said(label("TOTAL", "22 28 50 20", "48 30")), [[2], []], "2 px of the last letter, not 4 px");
    assert.deepEqual([said(label("TOTAL", "22 28 50 20", "200 23.5")), said(label("TOTAL", "22 28 50 20", "200 23.49"))], [[[], []], [[0.51], []]], "the resolution of the canvas");
    assert.equal(label("TOTAL", "22 22 50 20", "200 24").raw.texts[0]!.inkScreen, undefined, "a font box inside the viewport asks no canvas");
  });

  it("text that one canvas run does not reproduce is an error where letters must be lost, and declined where they need not be", () => {
    const tspan = (text: string) => `<tspan style="fill: black; stroke: none; font-size: 20px">${text}</tspan>`;
    assert.deepEqual(said(label(tspan("TOTAL"), "22 28 50 20", "44 30")), [[6], []], "at the side, less the 2 px beside the last letter");
    assert.deepEqual(said(label(tspan("TOTAL"), "22 28 50 20", "50.5 30")), [[], []], "only the space beside the last letter");
    assert.deepEqual(said(label(tspan("TOTAL"), "22 28 50 20", "200 24")), DECLINED, "the whole descent");
    assert.deepEqual(said(label(tspan("TOTAL"), "22 28 50 20", "200 23")), [[5], []], "further than the descent");
    assert.deepEqual([said(label(tspan("TOTAL"), "22 12 50 20", "200 30")), said(label(tspan("TOTAL"), "22 11 50 20", "200 30"))], [DECLINED, [[9], []]], "above the height of an x, and into it");
    assert.deepEqual(said(label(tspan("i"), "22 28 10 20", "200 25")), DECLINED, "a narrow letter");
    assert.deepEqual([said(label(tspan("…"), "22 28 10 20", "200 14")), said(label(tspan("…"), "22 28 10 20", "5 30"))], [DECLINED, [[5], []]], "no letter: only the side is certain");
  });

  it("with letter-spacing, the space after the last letter is none of it", () => {
    // Five letters of 10 px, each followed by 6 px.
    const spaced = (width: number) => said(label("TOTAL", "22 28 80 20", `${width} 30`, { style: "letter-spacing: 6px" }));
    assert.deepEqual([spaced(75), spaced(70)], [[[], []], [[4], []]]);
  });

  it("negative letter-spacing takes from the space after the last letter", () => {
    // Five letters of 10 px, each with 2 px of space at its right, set closer by as much and by half of it.
    for (const [spacing, width, svg, cut] of [[-2, 40, 39, 1], [-1, 45, 43, 1], [-1, 45, 44.5, 0]] as const) {
      const spaced = { style: `letter-spacing: ${spacing}px` };
      for (const text of ["TOTAL", `<tspan style="fill: black; stroke: none; font-size: 20px; letter-spacing: ${spacing}px">TOTAL</tspan>`]) {
        assert.deepEqual(said(label(text, `22 28 ${width} 20`, `${svg + 2} 30`, spaced)), [cut ? [cut] : [], []], `${spacing}px: ${text}`);
      }
    }
  });

  it("the last letter is where the SVG put it, not where the canvas did", () => {
    // 504 px wide against 500 on the canvas, within the accepted 1 %. The last letter ends at 506, the SVG at 503.
    assert.deepEqual(said(label("TOTAL", "22 28 504 200", "483 300", { style: "font-size: 200px" })), [[3], []]);
  });

  it("only the ends were measured: half a pixel of a descender is not waved through", () => {
    assert.deepEqual(said(label("gypsy", "22 28 50 20", "200 27.7", { style: "word-spacing: 1px" })), DECLINED);
  });

  it("a letter proves nothing about a run on another baseline", () => {
    const run = (text: string, attrs = "") => `<tspan ${attrs} style="fill: black; stroke: none; font-size: 20px">${text}</tspan>`;
    const lines = (second: string) => said(label(run("A") + second, "22 0 50 48", "200 30"));
    assert.deepEqual([lines(run(".", 'y="8"')), lines(run(".", 'dy="-20"'))], [DECLINED, DECLINED]);
    assert.deepEqual(lines(run("B", 'y="8"')), [[20], []], "two lines of letters, one of them cut through");
    const sized = (size: number, attrs = "") => `<tspan ${attrs} style="fill: black; stroke: none; font-size: ${size}px">a</tspan>`;
    assert.deepEqual(lines(run("A") + sized(10, 'dy="-10"')), DECLINED, "a raised figure is smaller than the letters beside it");
    assert.deepEqual(said(label(sized(10) + sized(20), "22 14 15 20", "200 30")), DECLINED, "6 px off the top are below no x of the larger size");
  });

  it("a position on the only tspan is that of the text", () => {
    const run = (width: string, second = "") => said(label(`<tspan x="22" style="fill: black; stroke: none; font-size: 20px">TOTAL</tspan>${second}`, "22 28 50 20", width));
    assert.deepEqual([run("50.5 30"), run("44 30")], [[[], []], [[6], []]]);
  });

  it("nothing is taken from a font that cannot be measured", () => {
    const font = { style: "font-family: unloaded-face" };
    assert.deepEqual([said(label("TOTAL", "22 28 50 20", "48 30", font)), said(label("TOTAL", "22 28 50 20", "200 12", font))], [[[4], []], DECLINED]);
    assert.deepEqual(said(label("TOTAL", "22 28 50 20", "200 20", { style: "writing-mode: vertical-rl" })), [[8], []], "upright lines have other axes");
  });

  it("a glyph box widened to whole pixels is read at 250 px, if the font keeps its proportions", () => {
    // The descenders are 3.6 px deep, the viewport ends on the baseline.
    const cut = (family: string) => said(label("gypsy", "22 28 45 18", "200 22.4", { style: `font-size: 18px; font-family: ${family}` }));
    assert.deepEqual([cut("serif"), cut("whole-pixels"), cut("optical-size")], [[[3.6], []], [[3.6], []], [[4], []]]);
    // An overhang of 0.4 px to the left, for which the browser makes the font box a whole pixel wider.
    const italic = label("TOTAL", "21 28 51 20", "200 24", { style: "font-style: italic; font-family: whole-pixels", attrs: 'data-test-start="22"' });
    assert.deepEqual([said(italic), italic.raw.texts[0]!.inkScreen], [[[], []], { x: 21.6, y: 30, width: 48.4, height: 14 }]);
  });

  it("the canvas is believed only if it drew the same text", () => {
    for (const [name, over] of Object.entries({
      "text-transform": { style: "text-transform: uppercase" }, "old-style figures": { style: "font-variant-numeric: oldstyle-nums" }, "word-spacing": { style: "word-spacing: 3px" },
      "another baseline": { style: "dominant-baseline: middle" }, "a shifted baseline": { style: "baseline-shift: super" }, "right to left": { style: "direction: rtl" },
      textLength: { attrs: 'textLength="50"' }, rotate: { attrs: 'rotate="10"' }, "glyph positions": { attrs: 'x="2 14 26"' },
    })) assert.deepEqual(said(label("TOTAL", "22 28 50 20", "200 24", over)), DECLINED, name);
    assert.deepEqual(said(label("TOTAL", "22 28 53 20", "200 24")), DECLINED, "another width");
    // A viewBox of 20 units over 200 px: a tenth of a unit is a pixel.
    const scaled = (width: number) => said(label("TOTAL", `22 28 ${width * 10} 20`, "200 24", { style: "font-size: 2px", attrs: `data-test-bbox="0.2 0.8 ${width} 2"` }));
    assert.deepEqual([scaled(5), scaled(5.2)], [[[], []], DECLINED], "0.2 units are 2 px");
  });
});

it("the glyph measurement answers null, never a guess, when the canvas cannot be believed", () => {
  const SENTINEL = "7px __breaklint_space_sentinel__";
  const metrics = { width: 50, left: -1, right: 49, ascent: 14, descent: 0, fontAscent: 16, fontDescent: 4 };
  const factory = new Function(`return ${TEXT_INK_FACTORY_SOURCE};`)() as (deps: object) => (font: string, text: string) => object | null;
  const measured = (over: object) => {
    let font = "";
    const spacing: string[] = [];
    const ink = factory({ loaded: () => true, context: () => ({}), setFont: (_c: unknown, value: string) => { font = value; }, getFont: () => font,
      setLetterSpacing: (_c: unknown, value: string) => { spacing.push(value); }, measure: () => metrics, sentinel: SENTINEL, ...over })("normal normal 400 normal 20px serif", "TOTAL");
    return [ink, spacing];
  };
  assert.deepEqual(measured({}), [metrics, ["0px"]], "the canvas is shared with the space measurement, which sets a letter-spacing");
  assert.deepEqual(measured({ loaded: () => false }), [null, []]);
  assert.deepEqual(measured({ context: () => null }), [null, []]);
  assert.deepEqual(measured({ getFont: () => SENTINEL }), [null, []], "a rejected shorthand");
  for (const value of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(measured({ measure: () => ({ ...metrics, descent: value }) })[0], null, String(value));
  assert.equal(measured({ measure: () => { throw new Error("tainted"); } })[0], null);
  assert.ok(PRIMITIVES_SOURCE.includes(`textInk: (${TEXT_INK_FACTORY_SOURCE})(`), "the primitive is not the factory under test");
});
