/**
 * P4 (CDX-20, CODE-PRINT-4/5): the post-PDF out-of-flow coordinate tolerance as a decision over the
 * samples before and after one page.pdf(). Hand-authored geometry; nothing here is produced by the
 * function under test.
 */
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { movedByPageOffset as shiftsOf, onlyStaleCoordinates, type PageOrigin } from "../../src/acquire/render-run.ts";

const movedByPageOffset = (before: string, after: string, pages: readonly PageOrigin[]): boolean => shiftsOf(before, after, pages) !== null;

describe("boxes that lost the offset of their page, seen on the boxes alone", () => {
  // Three pages of 794 px; on each a paragraph and a footer with two children that stand on the paper's edge.
  const pages = [0, 1, 2].map((page) => ({ boxes: 4, replaced: Number(page === 1), canvas: Number(page === 1), svgGeometry: Number(page === 1), x: 40, y: page * 794, height: 794 }));
  const rows = (shift: (page: number, box: number) => { dx?: number; dy?: number; width?: number }, tag = "B") => pages.flatMap(({ y }, page) => [
    `P:40,${y + 20},400,60`, ...["FOOTER", "SPAN", tag].map((name, box) => {
      const { dx = 0, dy = 0, width = 100 } = shift(page, box);
      return `${name}:${80 + box * 10 - dx},${y + 744 - dy},${width},19`;
    })]).join(";");
  const still = rows(() => ({}));
  const stale = (page: number) => ({ dx: 40, dy: page * 794 });

  it("accepts a positioned element together with everything inside it", () => {
    assert.equal(movedByPageOffset(still, rows((page) => (page === 0 ? {} : stale(page))), pages), true);
  });
  it("accepts a size that rounds to the next hundredth at the other place, and not two", () => {
    const size = (width: number) => rows((page, box) => (page === 0 ? {} : { ...stale(page), width: box === 2 ? width : 100 }));
    assert.equal(movedByPageOffset(still, size(99.99), pages), true);
    assert.equal(movedByPageOffset(still, size(99.98), pages), false);
  });
  it("bounds the tolerance by the actual rounding of the preceding page heights", () => {
    // Forty-one pages with one positioned box each; A4 is 1122.52 CSS px and prints as 1123, Letter is 1056.
    const long = (height: number, off: number): boolean => {
      const many = Array.from({ length: 41 }, (_, page) => ({ boxes: 1, x: 75.59, y: page * (height + 8) + 75.59, height }));
      const at = (shift: (page: { x: number; y: number }, index: number) => [number, number]) => many.map((page, index) => {
        const [dx, dy] = shift(page, index);
        return `SPAN:${page.x - dx},${page.y + 20 - dy},5,14.5`;
      }).join(";");
      const rounding = Math.round(height) - height;
      return movedByPageOffset(at(() => [0, 0]), at(({ x, y }, index) => [x, y - index * rounding + (index === 40 ? off : 0)]), many);
    };
    assert.equal(long(1122.52, 0), true);
    assert.equal(long(1122.52, -30), false, "19.2 px of rounding on page 41, not 49");
    assert.equal(long(1056, 0), true);
    assert.equal(long(1056, 6), false, "whole heights round nothing");
  });
  it("accepts nothing else", () => {
    assert.equal(movedByPageOffset(still, still, pages), false, "nothing moved");
    for (const [why, after, origins = pages] of [
      ["another distance", rows((page) => (page === 0 ? {} : { dx: 40, dy: page * 794 + 4 }))],
      ["the offset of another page", rows((page) => (page === 1 ? { dx: 40, dy: 2 * 794 } : {}))],
      ["only upwards", rows((page) => (page === 0 ? {} : { dy: page * 794 }))],
      ["one of them grew", rows((page, box) => (page === 1 ? { ...stale(page), width: box === 2 ? 101 : 100 } : {}))],
      ["not all by the same distance", rows((page, box) => (page === 1 ? (box === 2 ? { dx: 40, dy: 792 } : { dx: 40, dy: 796 }) : {}))],
      ["on a page without an offset", rows((page) => (page === 0 ? { dy: 2 } : {})), pages.map((page, index) => (index === 0 ? { ...page, x: 0, y: 0 } : page))],
      ["one that stayed and changed its size", rows((page, box) => (page === 0 ? {} : box === 2 ? { width: 99.99 } : stale(page)))],
      ["one of them moved elsewhere", rows((page, box) => (page === 1 ? (box === 2 ? { dx: 41.6, dy: 794 } : stale(1)) : {}))],
      ["another element", rows((page) => (page === 0 ? {} : stale(page)), "I")],
      ["a box less", rows((page) => (page === 0 ? {} : stale(page))).split(";").slice(1).join(";")],
      ["", ""],
    ] as [string, string, typeof pages?][]) assert.equal(movedByPageOffset(still, after, origins), false, why);
    assert.equal(movedByPageOffset(still, rows((page) => (page === 0 ? {} : stale(page))), pages.slice(1)), false, "boxes that belong to no page");
  });

  it("excuses a run only for that: nothing beside its page, nothing else that changed, and all in place after a new layout", async () => {
    const parts = (over: object = {}) => ({ pageCount: "3", boxes: still, pseudo: "", svgGeometry: "", replaced: "IMG:4:/a.svg:80x40:IMG:80,814,80,40", canvas: "80x40:CANVAS:80,814,80,40:0", marginBoxes: "Seite 1", canvasInkReadable: false, ...over });
    const moved = { boxes: rows((page) => (page === 0 ? {} : stale(page))), replaced: "IMG:4:/a.svg:80x40:IMG:40,20,80,40", canvas: "80x40:CANVAS:40,20,80,40:0" };
    const residue = (count: number) => ({ count }) as Parameters<typeof onlyStaleCoordinates>[3];
    const judged = (after: object, count = 0, again: object = {}, before: object = {}) => {
      const page = { evaluate: async (source: string) => (source.includes("__blFreezeParts") ? parts({ ...before, ...again }) : source.includes("content.x") ? pages : undefined) };
      return onlyStaleCoordinates(page as unknown as Parameters<typeof onlyStaleCoordinates>[0], parts(before), parts(after), residue(count));
    };
    assert.equal(await judged(moved), true);
    assert.equal(await judged(moved, 1), false, "content in an overflow column");
    assert.equal(await judged({ ...moved, marginBoxes: "Seite 2" }), false, "a margin box");
    assert.equal(await judged({ ...moved, pseudo: "neu" }), false, "generated text");
    assert.equal(await judged({ ...moved, pageCount: "4" }), false, "a page more");
    assert.equal(await judged({ ...moved, canvas: "80x40:CANVAS:40,20,80,40:12" }), false, "a drawing");
    assert.equal(await judged({ ...moved, replaced: "IMG:4:/b.svg:80x40:IMG:40,20,80,40" }), false, "another image");
    assert.equal(await judged(moved, 0, moved), false, "still elsewhere after a new layout");
    assert.equal(await judged({ ...moved, replaced: "IMG:4:/a.svg:80x40:IMG:40,24,80,40" }), false, "an image that moved by another distance");
    assert.equal(await judged({ ...moved, canvas: "80x40:CANVAS:40,20,70,40:0" }), false, "a canvas that got narrower");
    const drawn = (corners: string) => judged({ ...moved, svgGeometry: corners }, 0, {}, { svgGeometry: "path:80,820:100,840" });
    assert.equal(await drawn("path:40,26:60,46"), true, "a shape that moved with its box");
    assert.equal(await drawn("path:60,26:40,46"), false, "a shape mirrored in its moved box");
  });
});
