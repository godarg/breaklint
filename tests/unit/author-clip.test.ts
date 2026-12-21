/**
 * The collector's author clipping and atomic inlines (re-audit seven, Codex and Gemini on
 * e9a8a64..9156c9b). Each case was red on 9156c9b; the browser-geometry halves are live leaves in
 * tests/live/overflow-residue.test.ts (author-clip-inset.html, single-axis-clip.html,
 * clip-escape-positioned.html, svg-positioned-end.html) and tests/live/printed-lines.test.ts
 * (atomic-visible-overflow.html).
 *
 *   - K1: a clip-path inset() window, not the element's whole box, is its clip region;
 *   - G1: overflow-x / overflow-y clip their own axis only;
 *   - G3: an absolutely or fixed positioned element escapes the overflow of the ancestors below its
 *     containing block;
 *   - K4: an atomic inline's box stands in for its text only where the inline-block clips it;
 *   - G2: an inline-block in flow never joins a positioned line.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { RawSnapshot } from "../../src/measure/snapshot.ts";
import { SNAPSHOT_SOURCE } from "../../src/measure/snapshot.ts";
import { evaluatePayload, pagedDocument, pagedPage } from "../fixtures/paged-dom.ts";

function collect(content: string): RawSnapshot {
  return evaluatePayload<RawSnapshot>(SNAPSHOT_SOURCE, pagedDocument([pagedPage({ pageBox: [0, 0, 500, 700], contentBox: [20, 20, 460, 660], content })]));
}

const clippedOf = (raw: RawSnapshot, sid: string): boolean | undefined => raw.blocks.find((block) => block.sid === sid)?.clipped;
const linesOf = (raw: RawSnapshot, sid: string) => {
  const block = raw.blocks.find((item) => item.sid === sid)!;
  return raw.textLines.filter((line) => line.blockKey === block.nodeKey).map((line) => ({ x: line.box.x, y: line.box.y, width: line.box.width, clipped: line.clipped === true, outOfFlow: line.outOfFlow === true }));
};

describe("author clipping in the collector (re-audit seven)", () => {
  // A 1000 px track whose second card at x = 620 lies inside its box; the window is 20..420.
  const track = (clip: string, extra = "") =>
    `<div style="clip-path: ${clip}${extra}" data-test-box="20 20 1000 40">` +
    `<p data-bl-sid="shown" data-test-box="20 20 300 20">shown card</p>` +
    `<p data-bl-sid="hidden" data-test-box="620 20 300 20">hidden card</p></div>`;

  it("K1: clips to a clip-path inset() window in px, %, calc() and a named reference box", () => {
    for (const clip of ["inset(0px 600px 0px 0px)", "inset(0px 60% 0px 0px)", "inset(0px 60% 0px 0px round 8px)",
      "inset(0px calc(50% + 100px) 0px 0px)", "inset(0px calc(100% - 400px) calc(100% - 40px) 0px)"]) {
      const raw = collect(track(clip));
      assert.deepEqual([clippedOf(raw, "shown"), clippedOf(raw, "hidden")], [undefined, true], clip);
      assert.deepEqual(linesOf(raw, "hidden").map((line) => line.clipped), [true], clip);
    }
    // padding-box: the 10 px borders move the window's right edge 10 px in, to 410; a card at
    // 412 lies outside it, at 405 not.
    const bordered = (x: number) => collect(`<div style="clip-path: inset(0px 600px 0px 0px) padding-box; border-left-width: 10px; border-right-width: 10px" data-test-box="20 20 1000 40">` +
      `<p data-bl-sid="card" data-test-box="${x} 20 300 20">card</p></div>`);
    assert.equal(clippedOf(bordered(412), "card"), true);
    assert.equal(clippedOf(bordered(405), "card"), undefined);
    // A polygon that is an axis-aligned rectangle is a window too.
    const polygon = collect(track("polygon(0px 0px, 400px 0px, 400px 40px, 0px 40px)"));
    assert.deepEqual([clippedOf(polygon, "shown"), clippedOf(polygon, "hidden")], [undefined, true]);
  });

  it("K1: takes a clip-path it cannot compute for clipping everything under the element", () => {
    for (const clip of ["circle(40%)", "polygon(0px 0px, 100% 0px, 100% 85%, 0px 100%)", "url(\"#shape\")", "inset(0px 1em 0px 0px)"]) {
      const raw = collect(track(clip));
      assert.deepEqual([clippedOf(raw, "shown"), clippedOf(raw, "hidden")], [true, true], clip);
    }
    const transformed = collect(track("inset(0px 600px 0px 0px)", "; transform: matrix(0.5, 0, 0, 0.5, 0, 0)"));
    assert.equal(clippedOf(transformed, "shown"), true);
  });

  it("K1: clips a positioned element's content to its clip: rect()", () => {
    const raw = collect(`<div style="position: absolute; clip: rect(0px, 400px, auto, 0px)" data-test-box="20 20 1000 40">` +
      `<p data-bl-sid="shown" data-test-box="20 20 300 20">shown</p><p data-bl-sid="hidden" data-test-box="620 20 300 20">hidden</p></div>`);
    assert.deepEqual([clippedOf(raw, "shown"), clippedOf(raw, "hidden")], [undefined, true]);
  });

  it("G1: clips only the axis whose overflow is not visible", () => {
    // overflow-y: clip, overflow-x visible: a card beside the section, level with it, is not clipped.
    const yOnly = collect(`<section style="overflow-y: clip" data-test-box="20 20 400 40">` +
      `<p data-bl-sid="beside" data-test-box="620 20 300 20">beside</p><p data-bl-sid="below" data-test-box="20 80 300 20">below</p></section>`);
    assert.deepEqual([clippedOf(yOnly, "beside"), clippedOf(yOnly, "below")], [undefined, true]);
    // overflow-x: clip, overflow-y visible: lines running on below the section are not clipped.
    const xOnly = collect(`<section style="overflow-x: clip" data-test-box="20 20 400 40">` +
      `<p data-bl-sid="tall" data-test-box="20 20 400 80"><span style="display: inline" data-test-box="20 20 380 20">first line</span><span style="display: inline" data-test-box="20 70 380 20">a line below the section</span></p>` +
      `<p data-bl-sid="beside" data-test-box="620 20 300 20">beside</p></section>`);
    assert.deepEqual(linesOf(xOnly, "tall").map((line) => line.clipped), [false, false]);
    assert.equal(clippedOf(xOnly, "beside"), true);
    // Control: hidden on one axis computes the other to auto, so both clip.
    const both = collect(`<section style="overflow-x: hidden; overflow-y: auto" data-test-box="20 20 400 40">` +
      `<p data-bl-sid="beside" data-test-box="620 20 300 20">beside</p><p data-bl-sid="below" data-test-box="20 80 300 20">below</p></section>`);
    assert.deepEqual([clippedOf(both, "beside"), clippedOf(both, "below")], [true, true]);
  });

  it("G3: lets a positioned element escape the overflow of ancestors below its containing block", () => {
    const note = (box: string, position: string) =>
      `<div style="overflow-x: hidden; overflow-y: hidden${box}" data-test-box="20 20 400 80"><p data-bl-sid="inside" data-test-box="20 20 300 20">inside</p>` +
      `<aside data-bl-sid="note" style="position: ${position}" data-test-box="900 200 200 40"><p data-bl-sid="note-p" data-test-box="900 200 200 20">note text</p></aside></div>`;
    // A static box is not the absolute note's containing block: the note and its text escape it.
    const escaped = collect(note("", "absolute"));
    assert.deepEqual([clippedOf(escaped, "note"), clippedOf(escaped, "note-p")], [undefined, undefined]);
    assert.deepEqual(linesOf(escaped, "note-p").map((line) => line.clipped), [false]);
    // A positioned or transformed box is, and clips it.
    for (const box of ["; position: relative", "; transform: matrix(1, 0, 0, 1, 0, 0)"]) {
      const held = collect(note(box, "absolute"));
      assert.deepEqual([clippedOf(held, "note"), clippedOf(held, "note-p")], [true, true], box);
    }
    // A fixed note escapes a positioned box, not a transformed one.
    assert.equal(clippedOf(collect(note("; position: relative", "fixed")), "note"), undefined);
    assert.equal(clippedOf(collect(note("; transform: matrix(1, 0, 0, 1, 0, 0)", "fixed")), "note"), true);
    // A static wrapper inside the escaped note does not bring the box's clip back.
    const nested = collect(`<div style="overflow-x: hidden; overflow-y: hidden" data-test-box="20 20 400 80">` +
      `<div style="position: absolute" data-test-box="900 200 200 40"><div data-test-box="900 200 200 40"><p data-bl-sid="deep" data-test-box="900 200 200 20">deep</p></div></div></div>`);
    assert.equal(clippedOf(nested, "deep"), undefined);
    // A clip-path clips every descendant, positioned or not.
    const pathClip = collect(`<div style="clip-path: inset(0px 0px 0px 0px)" data-test-box="20 20 400 80">` +
      `<aside data-bl-sid="note" style="position: absolute" data-test-box="900 200 200 40">note</aside></div>`);
    assert.equal(clippedOf(pathClip, "note"), true);
  });

  it("K4: keeps the painted text of an atomic inline that lets it overflow, and stands its box in only where it clips", () => {
    // An 8 px inline-block alone on the closing line; its text, painted, starts 12 px into the
    // line and runs 120 px.
    const atom = (style: string) => collect(`<p data-bl-sid="p" data-test-box="20 20 400 40"><span style="display: inline" data-test-box="20 20 400 20">a full first line of text</span>` +
      `<span style="display: inline-block${style}" data-test-box="20 40 8 20"><span style="display: inline" data-test-box="32 40 120 20">overflowing label</span></span></p>`);
    assert.deepEqual(linesOf(atom(""), "p").map((line) => [line.x, line.width]), [[20, 400], [32, 120]]);
    // Control: an inline-block that clips its text (an image-replacement icon) stands in with its box.
    assert.deepEqual(linesOf(atom("; overflow-x: hidden; overflow-y: hidden"), "p").map((line) => [line.x, line.width]), [[20, 400], [20, 8]]);
  });

  it("G2: never lets an inline-block in flow join a positioned line on its baseline", () => {
    // Two positioned rectangles ahead of the flow (100..950) and an inline-block tail Paged.js left
    // in the overflow column, 889 px past them. Red before: one in-flow line 100..1939.
    const raw = collect(`<p data-bl-sid="ahead" data-test-box="20 220 300 20"><span style="display: inline; position: absolute" data-test-box="100 220 20 20">a</span>` +
      `<span style="display: inline; position: absolute" data-test-box="900 220 50 20">note</span>` +
      `<span style="display: inline-block" data-test-box="1839 220 100 20">lost tail</span></p>`);
    assert.deepEqual(linesOf(raw, "ahead").map((line) => ({ x: line.x, width: line.width, outOfFlow: line.outOfFlow })), [
      { x: 100, width: 850, outOfFlow: true },
      { x: 1839, width: 100, outOfFlow: false },
    ]);
  });
});
